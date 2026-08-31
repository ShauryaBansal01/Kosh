/**
 * Reading a real batch off disk.
 *
 * Seven CSVs in, one `Dataset` out — the same structure `npm run gen` produces,
 * so the existing write path persists it and nothing downstream learns where the
 * rows came from. The arrays for settlements, discounts and prepaids come back
 * empty, and so does `groundTruth`: real data has no answer key, which is the
 * whole reason the scorer had to stop pretending otherwise (D73).
 *
 * WHAT THIS REFUSES, AND WHAT IT DELIBERATELY DOES NOT.
 *
 * It refuses what would break the pipeline: a line pointing at an order that is
 * not in the file, an amount too large for the column, a date that does not
 * exist, a GST rate that cannot be established.
 *
 * That last one is deliberately not a closed list. The built-in commodity table
 * covers the ten this project's own batches use; a real batch will carry others,
 * and those simply have to declare a `gst_bps` column. Refusing an unrecognised
 * commodity outright — which this did at first — made the importer useless to
 * anyone who is not a grocery wholesaler (D75).
 *
 * It does not refuse bad accounting. An invoice whose total disagrees with its
 * own subtotal and tax loads happily, because detecting that is the system's
 * job — TOTAL_MISMATCH, quarantined, never posted. Validating it here would
 * reject exactly the rows Kosh exists to catch, and an importer that only
 * accepts clean data proves nothing about a reconciliation engine.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { COMMODITY_GST, gstBpsFor } from "../domain/gst";
import { MAX_PAISE } from "../domain/money";
import { parseCsv, type CsvRecord } from "./csv";
import {
  basisPoints,
  boolean,
  count,
  isoDate,
  oneOf,
  rupeesToPaise,
  text,
  type Problem,
  type Sink,
} from "./parse";
import type { Dataset } from "../generator/types";
import type { CreditBasis, MsmeCategory, PoStatus } from "../generated/prisma/enums";

const MSME: readonly MsmeCategory[] = ["MICRO", "SMALL", "MEDIUM", "NONE", "TRADER"];
const CREDIT_BASIS: readonly CreditBasis[] = ["INVOICE_DATE", "GRN_ACCEPTANCE"];
const PO_STATUS: readonly PoStatus[] = ["OPEN", "CLOSED", "EXPIRED", "CANCELLED"];
const COMMODITIES = COMMODITY_GST.map((entry) => entry.commodity);

const FILES = {
  vendors: ["name", "gstin", "credit_days", "msme_status", "msme_category", "has_written_agreement"],
  purchase_orders: ["po_number", "vendor_gstin", "order_date", "valid_until", "status"],
  po_lines: ["po_number", "line_no", "sku", "description", "commodity", "qty", "rate"],
  grns: ["grn_number", "po_number", "acceptance_date"],
  grn_lines: ["grn_number", "po_line_no", "qty_received"],
  invoices: [
    "invoice_number",
    "vendor_gstin",
    "po_number",
    "invoice_date",
    "credit_days",
    "subtotal",
    "tax",
    "total",
  ],
  invoice_lines: ["invoice_number", "line_no", "sku", "description", "qty", "rate"],
} as const;

export type FileName = keyof typeof FILES;

export type ImportSummary = Readonly<Record<FileName, number>>;

export type ImportResult =
  | { readonly ok: true; readonly dataset: Dataset; readonly summary: ImportSummary }
  | { readonly ok: false; readonly problems: readonly Problem[] };

const id = (prefix: string, index: number) => `${prefix}${String(index + 1).padStart(4, "0")}`;

function readFile(dir: string, name: FileName, problems: Problem[]): readonly CsvRecord[] {
  const path = join(dir, `${name}.csv`);
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    problems.push({ file: `${name}.csv`, line: 0, message: `not found in ${dir}` });
    return [];
  }

  const parsed = parseCsv(raw, FILES[name]);
  if (!parsed.ok) {
    problems.push({ file: `${name}.csv`, line: 1, message: parsed.error });
    return [];
  }
  return parsed.records;
}

export function loadFromDirectory(dir: string): ImportResult {
  const problems: Problem[] = [];
  const read = (name: FileName) => readFile(dir, name, problems);

  const raw = {
    vendors: read("vendors"),
    purchase_orders: read("purchase_orders"),
    po_lines: read("po_lines"),
    grns: read("grns"),
    grn_lines: read("grn_lines"),
    invoices: read("invoices"),
    invoice_lines: read("invoice_lines"),
  };

  // A missing or unreadable file makes every reference check below meaningless,
  // so stop here rather than bury the real error under a hundred consequences.
  if (problems.length > 0) return { ok: false, problems };

  const sink = (file: FileName, line: number): Sink => ({ file: `${file}.csv`, line, problems });
  const note = (file: FileName, line: number, message: string) => {
    problems.push({ file: `${file}.csv`, line, message });
  };

  // ── vendors, keyed by GSTIN because that is what every other file cites ──
  const vendorIdByGstin = new Map<string, string>();
  const vendors = raw.vendors.flatMap((record, index) => {
    const s = sink("vendors", record.line);
    const f = record.fields;
    const gstin = text(s, "gstin", f["gstin"] ?? "");
    const name = text(s, "name", f["name"] ?? "");
    const creditDays = count(s, "credit_days", f["credit_days"] ?? "");
    const msmeStatus = boolean(s, "msme_status", f["msme_status"] ?? "");
    const msmeCategory = oneOf(s, "msme_category", f["msme_category"] ?? "", MSME);
    const agreement = boolean(s, "has_written_agreement", f["has_written_agreement"] ?? "");
    // Optional, because most exports will not have the column and the common
    // convention is the invoice date. Naming it explicitly is what buys a vendor
    // whose term runs from delivery (D76).
    const basisRaw = f["credit_basis"] ?? "";
    const creditBasis =
      basisRaw === "" ? "INVOICE_DATE" : oneOf(s, "credit_basis", basisRaw, CREDIT_BASIS);
    if (
      gstin === null ||
      name === null ||
      creditDays === null ||
      msmeStatus === null ||
      msmeCategory === null ||
      agreement === null ||
      creditBasis === null
    ) {
      return [];
    }

    if (vendorIdByGstin.has(gstin)) {
      note("vendors", record.line, `gstin ${gstin} appears twice`);
      return [];
    }
    const vendorId = id("ven", index);
    vendorIdByGstin.set(gstin, vendorId);
    return [
      {
        id: vendorId,
        name,
        gstin,
        creditDays,
        creditBasis,
        msmeStatus,
        msmeCategory,
        hasWrittenAgreement: agreement,
      },
    ];
  });

  // ── purchase orders ──
  const poIdByNumber = new Map<string, string>();
  const purchaseOrders = raw.purchase_orders.flatMap((record, index) => {
    const s = sink("purchase_orders", record.line);
    const f = record.fields;
    const poNumber = text(s, "po_number", f["po_number"] ?? "");
    const gstin = text(s, "vendor_gstin", f["vendor_gstin"] ?? "");
    const orderDate = isoDate(s, "order_date", f["order_date"] ?? "");
    const validUntil = isoDate(s, "valid_until", f["valid_until"] ?? "");
    const status = oneOf(s, "status", f["status"] ?? "", PO_STATUS);
    if (
      poNumber === null ||
      gstin === null ||
      orderDate === null ||
      validUntil === null ||
      status === null
    ) {
      return [];
    }

    const vendorId = vendorIdByGstin.get(gstin);
    if (vendorId === undefined) {
      note("purchase_orders", record.line, `vendor_gstin ${gstin} is not in vendors.csv`);
      return [];
    }
    if (poIdByNumber.has(poNumber)) {
      note("purchase_orders", record.line, `po_number ${poNumber} appears twice`);
      return [];
    }
    const poId = id("po", index);
    poIdByNumber.set(poNumber, poId);
    return [{ id: poId, poNumber, vendorId, orderDate, validUntil, status }];
  });

  // ── PO lines, keyed by (po_number, line_no) so GRN lines can find them ──
  const poLineIdByKey = new Map<string, string>();
  const orderedQtyByPoLine = new Map<string, number>();
  const poLines = raw.po_lines.flatMap((record, index) => {
    const s = sink("po_lines", record.line);
    const f = record.fields;
    const poNumber = text(s, "po_number", f["po_number"] ?? "");
    const lineNo = count(s, "line_no", f["line_no"] ?? "");
    const sku = text(s, "sku", f["sku"] ?? "");
    const description = text(s, "description", f["description"] ?? "");
    const qty = count(s, "qty", f["qty"] ?? "");
    const ratePaise = rupeesToPaise(s, "rate", f["rate"] ?? "");
    const commodity = text(s, "commodity", f["commodity"] ?? "");
    if (
      poNumber === null ||
      lineNo === null ||
      sku === null ||
      description === null ||
      qty === null ||
      ratePaise === null ||
      commodity === null
    ) {
      return [];
    }

    // A GST rate has to come from somewhere. The built-in table covers the ten
    // commodities this project's own batches use; anything else — steel,
    // textiles, a consulting line — is perfectly legitimate and simply has to
    // say its own rate. Refusing it outright made the importer useless to
    // anyone outside a grocery wholesaler, which is most people (D75).
    const known = COMMODITIES.includes(commodity.toUpperCase());
    const declared = f["gst_bps"] ?? "";
    let gstBps: number | null;

    if (declared !== "") {
      gstBps = basisPoints(s, "gst_bps", declared);
      // Both given and disagreeing is a contradiction, not a preference. Which
      // one is right is not for the importer to guess.
      if (gstBps !== null && known && gstBps !== gstBpsFor(commodity.toUpperCase())) {
        note(
          "po_lines",
          record.line,
          `gst_bps ${gstBps} contradicts the ${gstBpsFor(commodity.toUpperCase())} on file for ${commodity.toUpperCase()}`,
        );
        return [];
      }
    } else if (known) {
      gstBps = gstBpsFor(commodity.toUpperCase());
    } else {
      note(
        "po_lines",
        record.line,
        `commodity "${commodity}" is not one of ${COMMODITIES.join(", ")} — add a gst_bps column giving its rate in basis points (1800 for 18%)`,
      );
      return [];
    }
    if (gstBps === null) return [];
    const poId = poIdByNumber.get(poNumber);
    if (poId === undefined) {
      note("po_lines", record.line, `po_number ${poNumber} is not in purchase_orders.csv`);
      return [];
    }
    const key = `${poNumber}|${lineNo}`;
    if (poLineIdByKey.has(key)) {
      note("po_lines", record.line, `line_no ${lineNo} appears twice on ${poNumber}`);
      return [];
    }
    const amountPaise = qty * ratePaise;
    if (amountPaise > MAX_PAISE) {
      note(
        "po_lines",
        record.line,
        `qty × rate is ₹${(amountPaise / 100).toLocaleString("en-IN")}, past what a money column holds`,
      );
      return [];
    }
    const poLineId = id("pol", index);
    poLineIdByKey.set(key, poLineId);
    orderedQtyByPoLine.set(poLineId, qty);
    return [
      {
        id: poLineId,
        poId,
        lineNo,
        sku,
        description,
        commodity: commodity.toUpperCase(),
        gstBps,
        qty,
        ratePaise,
        amountPaise,
      },
    ];
  });

  // ── goods receipts ──
  const grnIdByNumber = new Map<string, string>();
  const poNumberByGrn = new Map<string, string>();
  const receipts = raw.grns.flatMap((record, index) => {
    const s = sink("grns", record.line);
    const f = record.fields;
    const grnNumber = text(s, "grn_number", f["grn_number"] ?? "");
    const poNumber = text(s, "po_number", f["po_number"] ?? "");
    const acceptanceDate = isoDate(s, "acceptance_date", f["acceptance_date"] ?? "");
    if (grnNumber === null || poNumber === null || acceptanceDate === null) return [];

    const poId = poIdByNumber.get(poNumber);
    if (poId === undefined) {
      note("grns", record.line, `po_number ${poNumber} is not in purchase_orders.csv`);
      return [];
    }
    if (grnIdByNumber.has(grnNumber)) {
      note("grns", record.line, `grn_number ${grnNumber} appears twice`);
      return [];
    }
    const grnId = id("grn", index);
    grnIdByNumber.set(grnNumber, grnId);
    poNumberByGrn.set(grnNumber, poNumber);
    return [{ id: grnId, grnNumber, poId, acceptanceDate }];
  });

  // ── GRN lines. `partialDelivery` is derived, not asked for: it is knowable
  //    from the quantities, and a field the operator can contradict is a field
  //    that will eventually be wrong. ──
  const shortByGrn = new Set<string>();
  const grnLineKeys = new Set<string>();
  const grnLines = raw.grn_lines.flatMap((record, index) => {
    const s = sink("grn_lines", record.line);
    const f = record.fields;
    const grnNumber = text(s, "grn_number", f["grn_number"] ?? "");
    const poLineNo = count(s, "po_line_no", f["po_line_no"] ?? "");
    const qtyReceived = count(s, "qty_received", f["qty_received"] ?? "");
    const damagedRaw = f["qty_damaged"] ?? "";
    const qtyDamaged = damagedRaw === "" ? 0 : count(s, "qty_damaged", damagedRaw);
    if (grnNumber === null || poLineNo === null || qtyReceived === null || qtyDamaged === null) {
      return [];
    }

    const grnId = grnIdByNumber.get(grnNumber);
    const poNumber = poNumberByGrn.get(grnNumber);
    if (grnId === undefined || poNumber === undefined) {
      note("grn_lines", record.line, `grn_number ${grnNumber} is not in grns.csv`);
      return [];
    }
    const poLineId = poLineIdByKey.get(`${poNumber}|${poLineNo}`);
    if (poLineId === undefined) {
      note("grn_lines", record.line, `${poNumber} has no line ${poLineNo} in po_lines.csv`);
      return [];
    }
    const key = `${grnId}|${poLineId}`;
    if (grnLineKeys.has(key)) {
      note("grn_lines", record.line, `line ${poLineNo} of ${poNumber} is received twice on ${grnNumber}`);
      return [];
    }
    grnLineKeys.add(key);
    if (qtyReceived < (orderedQtyByPoLine.get(poLineId) ?? 0)) shortByGrn.add(grnId);
    return [{ id: id("grl", index), grnId, poLineId, qtyReceived, qtyDamaged }];
  });

  const grns = receipts.map((grn) => ({ ...grn, partialDelivery: shortByGrn.has(grn.id) }));

  // ── invoices. A blank po_number is allowed and becomes MISSING_PO, which is
  //    a finding rather than an import error. ──
  const invoiceIdByNumber = new Map<string, string>();
  const invoiceKeys = new Set<string>();
  const invoices = raw.invoices.flatMap((record, index) => {
    const s = sink("invoices", record.line);
    const f = record.fields;
    const invoiceNumber = text(s, "invoice_number", f["invoice_number"] ?? "");
    const gstin = text(s, "vendor_gstin", f["vendor_gstin"] ?? "");
    const invoiceDate = isoDate(s, "invoice_date", f["invoice_date"] ?? "");
    const creditDays = count(s, "credit_days", f["credit_days"] ?? "");
    const subtotalPaise = rupeesToPaise(s, "subtotal", f["subtotal"] ?? "");
    const taxPaise = rupeesToPaise(s, "tax", f["tax"] ?? "");
    const totalPaise = rupeesToPaise(s, "total", f["total"] ?? "");
    if (
      invoiceNumber === null ||
      gstin === null ||
      invoiceDate === null ||
      creditDays === null ||
      subtotalPaise === null ||
      taxPaise === null ||
      totalPaise === null
    ) {
      return [];
    }

    const vendorId = vendorIdByGstin.get(gstin);
    if (vendorId === undefined) {
      note("invoices", record.line, `vendor_gstin ${gstin} is not in vendors.csv`);
      return [];
    }
    const poNumber = f["po_number"] ?? "";
    let poId: string | null = null;
    if (poNumber !== "") {
      poId = poIdByNumber.get(poNumber) ?? null;
      if (poId === null) {
        note(
          "invoices",
          record.line,
          `po_number ${poNumber} is not in purchase_orders.csv — leave it blank to import as MISSING_PO`,
        );
        return [];
      }
    }
    // The schema is unique on (vendorId, invoiceNumber), so a genuine duplicate
    // invoice — the fraud case this system detects — still arrives under its own
    // number. Two rows sharing one number from one vendor are a broken export.
    const key = `${vendorId}|${invoiceNumber}`;
    if (invoiceKeys.has(key)) {
      note("invoices", record.line, `${invoiceNumber} appears twice for the same vendor`);
      return [];
    }
    invoiceKeys.add(key);
    const invoiceId = id("inv", index);
    invoiceIdByNumber.set(invoiceNumber, invoiceId);
    return [
      {
        id: invoiceId,
        invoiceNumber,
        vendorId,
        poId,
        invoiceDate,
        creditDays,
        subtotalPaise,
        taxPaise,
        totalPaise,
      },
    ];
  });

  const invoiceLineKeys = new Set<string>();
  const invoiceLines = raw.invoice_lines.flatMap((record, index) => {
    const s = sink("invoice_lines", record.line);
    const f = record.fields;
    const invoiceNumber = text(s, "invoice_number", f["invoice_number"] ?? "");
    const lineNo = count(s, "line_no", f["line_no"] ?? "");
    const sku = text(s, "sku", f["sku"] ?? "");
    const description = text(s, "description", f["description"] ?? "");
    const qty = count(s, "qty", f["qty"] ?? "");
    const ratePaise = rupeesToPaise(s, "rate", f["rate"] ?? "");
    if (
      invoiceNumber === null ||
      lineNo === null ||
      sku === null ||
      description === null ||
      qty === null ||
      ratePaise === null
    ) {
      return [];
    }

    const invoiceId = invoiceIdByNumber.get(invoiceNumber);
    if (invoiceId === undefined) {
      note("invoice_lines", record.line, `invoice_number ${invoiceNumber} is not in invoices.csv`);
      return [];
    }
    const key = `${invoiceId}|${lineNo}`;
    if (invoiceLineKeys.has(key)) {
      note("invoice_lines", record.line, `line_no ${lineNo} appears twice on ${invoiceNumber}`);
      return [];
    }
    invoiceLineKeys.add(key);
    const amountPaise = qty * ratePaise;
    if (amountPaise > MAX_PAISE) {
      note(
        "invoice_lines",
        record.line,
        `qty × rate is ₹${(amountPaise / 100).toLocaleString("en-IN")}, past what a money column holds`,
      );
      return [];
    }
    return [
      {
        id: id("invl", index),
        invoiceId,
        lineNo,
        sku,
        description,
        qty,
        ratePaise,
        amountPaise,
        poLineId: null,
      },
    ];
  });

  if (problems.length > 0) return { ok: false, problems };

  return {
    ok: true,
    dataset: {
      // Names nothing here: there is no generator run behind these rows. Present
      // because Dataset is shared with the generator, and unread by persist().
      seed: 0,
      vendors,
      purchaseOrders,
      poLines,
      grns,
      grnLines,
      invoices,
      invoiceLines,
      // Real data brings no answer key and no simulated payment history. A bank
      // statement is imported separately when there is one, because it arrives
      // on its own cycle rather than with the purchase ledger.
      discountOffers: [],
      prepaidItems: [],
      settlements: [],
      bankLines: [],
      groundTruth: [],
      bankGroundTruth: [],
    },
    summary: {
      vendors: vendors.length,
      purchase_orders: purchaseOrders.length,
      po_lines: poLines.length,
      grns: grns.length,
      grn_lines: grnLines.length,
      invoices: invoices.length,
      invoice_lines: invoiceLines.length,
    },
  };
}
