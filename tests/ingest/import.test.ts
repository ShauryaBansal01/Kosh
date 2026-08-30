import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { parseCsv } from "../../src/ingest/csv";
import { rupeesToPaise, type Sink } from "../../src/ingest/parse";
import { loadFromDirectory } from "../../src/ingest/load";

const sink = (): Sink => ({ file: "t.csv", line: 1, problems: [] });

describe("the CSV reader", () => {
  test("keeps commas and newlines that live inside a quoted field", () => {
    const parsed = parseCsv('a,b\n"Sharma, Sons","line one\nline two"\n', ["a", "b"]);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.records[0]?.fields["a"]).toBe("Sharma, Sons");
    expect(parsed.records[0]?.fields["b"]).toBe("line one\nline two");
  });

  test("a doubled quote is one literal quote", () => {
    const parsed = parseCsv('a\n"25"" pipe"\n', ["a"]);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.records[0]?.fields["a"]).toBe('25" pipe');
  });

  test("survives what Excel actually writes: a BOM and CRLF", () => {
    // Without the BOM strip the first column is named "﻿name" and every
    // lookup for "name" silently returns blank.
    const parsed = parseCsv("﻿name,qty\r\nrice,5\r\n", ["name", "qty"]);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.records[0]?.fields["name"]).toBe("rice");
    expect(parsed.records[0]?.fields["qty"]).toBe("5");
  });

  test("names the columns it needs rather than failing later on a blank", () => {
    const parsed = parseCsv("name\nrice\n", ["name", "qty", "rate"]);
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.error).toContain("qty");
    expect(parsed.error).toContain("rate");
  });

  test("extra columns are kept, not refused", () => {
    const parsed = parseCsv("name,qty,notes\nrice,5,urgent\n", ["name", "qty"]);
    expect(parsed.ok).toBe(true);
  });
});

describe("rupees to paise", () => {
  test("does not go through a float", () => {
    // Math.round(parseFloat("8.115") * 100) is 811. The whole point of doing
    // this as string arithmetic is that the last paisa is not a rounding guess.
    expect(rupeesToPaise(sink(), "rate", "8.115")).toBeNull();
    expect(rupeesToPaise(sink(), "rate", "8.11")).toBe(811);
    expect(rupeesToPaise(sink(), "rate", "8.12")).toBe(812);
  });

  test("reads what a spreadsheet writes", () => {
    expect(rupeesToPaise(sink(), "amount", "1,23,456.78")).toBe(12345678);
    expect(rupeesToPaise(sink(), "amount", "₹450")).toBe(45000);
    expect(rupeesToPaise(sink(), "amount", "42.5")).toBe(4250);
    expect(rupeesToPaise(sink(), "amount", "-12.05")).toBe(-1205);
  });

  test("refuses what it cannot represent exactly", () => {
    const s = sink();
    expect(rupeesToPaise(s, "amount", "")).toBeNull();
    expect(rupeesToPaise(s, "amount", "abc")).toBeNull();
    expect(rupeesToPaise(s, "amount", "1.2.3")).toBeNull();
    expect(s.problems).toHaveLength(3);
  });

  test("refuses an amount past what the column holds", () => {
    // MAX_PAISE is Int32, about ₹2.14 crore in one column.
    const s = sink();
    expect(rupeesToPaise(s, "amount", "30000000.00")).toBeNull();
    expect(s.problems[0]?.message).toContain("money column");
  });
});

const HEADERS: Record<string, string> = {
  vendors: "name,gstin,credit_days,msme_status,msme_category,has_written_agreement",
  purchase_orders: "po_number,vendor_gstin,order_date,valid_until,status",
  po_lines: "po_number,line_no,sku,description,commodity,qty,rate",
  grns: "grn_number,po_number,acceptance_date",
  grn_lines: "grn_number,po_line_no,qty_received,qty_damaged",
  invoices:
    "invoice_number,vendor_gstin,po_number,invoice_date,credit_days,subtotal,tax,total",
  invoice_lines: "invoice_number,line_no,sku,description,qty,rate",
};

const MINIMAL: Record<string, string[]> = {
  vendors: ["Acme Foods,27AAAAA0000A1Z5,30,yes,MICRO,yes"],
  purchase_orders: ["PO-1,27AAAAA0000A1Z5,2026-06-01,2026-08-31,OPEN"],
  po_lines: ["PO-1,1,RICE-1,Rice 25kg,RICE,10,100.00"],
  grns: ["GRN-1,PO-1,2026-06-10"],
  grn_lines: ["GRN-1,1,10,0"],
  invoices: ["INV-1,27AAAAA0000A1Z5,PO-1,2026-06-15,30,1000.00,50.00,1050.00"],
  invoice_lines: ["INV-1,1,RICE-1,Rice 25kg,10,100.00"],
};

const dirs: string[] = [];

function batch(
  overrides: Record<string, string[]> = {},
  headers: Record<string, string> = {},
): string {
  const dir = mkdtempSync(join(tmpdir(), "kosh-import-"));
  dirs.push(dir);
  for (const name of Object.keys(HEADERS)) {
    const rows = overrides[name] ?? MINIMAL[name] ?? [];
    const head = headers[name] ?? HEADERS[name];
    writeFileSync(join(dir, `${name}.csv`), `${head}\n${rows.join("\n")}\n`, "utf8");
  }
  return dir;
}

/** po_lines declaring the optional rate column. */
const PO_LINES_WITH_RATE = { po_lines: `${HEADERS["po_lines"]},gst_bps` };

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

describe("loading a batch", () => {
  test("a well-formed batch loads and carries no answer key", () => {
    const result = loadFromDirectory(batch());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.summary.invoices).toBe(1);
    // Real data has no labels. Everything downstream must see that and blank
    // its accuracy columns rather than score against an empty set (D73).
    expect(result.dataset.groundTruth).toHaveLength(0);
    expect(result.dataset.settlements).toHaveLength(0);
  });

  test("a missing file is named, not swallowed", () => {
    const dir = mkdtempSync(join(tmpdir(), "kosh-import-"));
    dirs.push(dir);
    const result = loadFromDirectory(dir);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.problems.some((p) => p.file === "vendors.csv")).toBe(true);
  });

  test("an off-table commodity loads when it declares its own GST rate", () => {
    // The built-in table is ten grocery commodities. Steel, textiles and a
    // consulting line are all legitimate; refusing them made this importer
    // useless to anyone who is not a grocery wholesaler (D75).
    const result = loadFromDirectory(
      batch(
        { po_lines: ["PO-1,1,STL-1,Steel angle 40mm,STEEL,10,100.00,1800"] },
        PO_LINES_WITH_RATE,
      ),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.dataset.poLines[0]?.commodity).toBe("STEEL");
    expect(result.dataset.poLines[0]?.gstBps).toBe(1800);
  });

  test("an off-table commodity with no rate says exactly what to add", () => {
    const result = loadFromDirectory(
      batch({ po_lines: ["PO-1,1,X-1,Mystery goods,UNOBTAINIUM,10,100.00"] }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.problems[0]?.message).toContain("gst_bps");
  });

  test("a known commodity still gets its rate from the table", () => {
    const result = loadFromDirectory(batch());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.dataset.poLines[0]?.gstBps).toBe(500); // RICE
  });

  test("a declared rate that contradicts the table is a contradiction, not a preference", () => {
    const result = loadFromDirectory(
      batch(
        { po_lines: ["PO-1,1,RICE-1,Rice 25kg,RICE,10,100.00,1800"] },
        PO_LINES_WITH_RATE,
      ),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.problems[0]?.message).toContain("contradicts");
  });

  test("a rate over 100% is caught, because 18 does not mean 18 percent", () => {
    const result = loadFromDirectory(
      batch(
        { po_lines: ["PO-1,1,STL-1,Steel angle,STEEL,10,100.00,99999"] },
        PO_LINES_WITH_RATE,
      ),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.problems[0]?.message).toContain("over 100%");
  });

  test("a reference to a row that is not in the file is reported with its line", () => {
    const result = loadFromDirectory(
      batch({ purchase_orders: ["PO-1,27ZZZZZ9999Z9Z9,2026-06-01,2026-08-31,OPEN"] }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.problems[0]?.message).toContain("not in vendors.csv");
    expect(result.problems[0]?.line).toBe(2);
  });

  test("a date that does not exist is refused", () => {
    const result = loadFromDirectory(
      batch({ grns: ["GRN-1,PO-1,2026-02-31"] }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.problems[0]?.message).toContain("not a real date");
  });

  test("duplicate keys within a file are refused", () => {
    const result = loadFromDirectory(
      batch({
        po_lines: [
          "PO-1,1,RICE-1,Rice 25kg,RICE,10,100.00",
          "PO-1,1,RICE-2,Rice 50kg,RICE,10,100.00",
        ],
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.problems[0]?.message).toContain("appears twice");
  });

  test("an invoice that fails its own arithmetic LOADS — finding it is the point", () => {
    // subtotal 1000 + tax 50 is 1050, and this says 9999. Refusing it here
    // would reject exactly the rows this system exists to catch; the matcher
    // raises TOTAL_MISMATCH and quarantines it instead.
    const result = loadFromDirectory(
      batch({
        invoices: ["INV-1,27AAAAA0000A1Z5,PO-1,2026-06-15,30,1000.00,50.00,9999.00"],
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.dataset.invoices[0]?.totalPaise).toBe(999900);
  });

  test("an invoice with no purchase order LOADS — that is MISSING_PO, not a bad file", () => {
    const result = loadFromDirectory(
      batch({ invoices: ["INV-1,27AAAAA0000A1Z5,,2026-06-15,30,1000.00,50.00,1050.00"] }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.dataset.invoices[0]?.poId).toBeNull();
  });

  test("partial delivery is derived from the quantities, not taken on trust", () => {
    const short = loadFromDirectory(batch({ grn_lines: ["GRN-1,1,4,0"] }));
    expect(short.ok).toBe(true);
    if (!short.ok) return;
    expect(short.dataset.grns[0]?.partialDelivery).toBe(true);

    const full = loadFromDirectory(batch());
    expect(full.ok).toBe(true);
    if (!full.ok) return;
    expect(full.dataset.grns[0]?.partialDelivery).toBe(false);
  });

  test("every problem in the batch is reported in one pass", () => {
    // An operator should not have to rediscover these one run at a time.
    const result = loadFromDirectory(
      batch({
        vendors: [
          "Acme Foods,27AAAAA0000A1Z5,30,yes,MICRO,yes",
          "Beta Foods,27BBBBB0000B1Z5,thirty,maybe,GOLD,yes",
        ],
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.problems.length).toBeGreaterThanOrEqual(3);
  });
});

describe("the sample batch shipped with the repo", () => {
  test("loads cleanly, so the documented command actually works", () => {
    const result = loadFromDirectory(join(import.meta.dirname, "..", "..", "data", "sample"));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.summary.invoices).toBe(13);
    expect(result.summary.vendors).toBe(6);
    expect(result.dataset.groundTruth).toHaveLength(0);
    // One line is FREIGHT, which the built-in table has never heard of. It
    // carries its own rate, and that is the whole point of shipping it.
    const freight = result.dataset.poLines.find((line) => line.commodity === "FREIGHT");
    expect(freight?.gstBps).toBe(1800);
  });
});
