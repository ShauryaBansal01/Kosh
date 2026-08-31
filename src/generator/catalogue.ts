/**
 * Static reference data for the generator.
 *
 * The vendor-wording variants are the load-bearing part. CONTEXT.md: the PO says
 * "Tomatoes – A grade", the invoice says "Tomato Hybrid Grd-A 10kg crate". No
 * tolerance band matches those strings and no rule engine can tell that the two
 * lines refer to the same item — which is precisely why the AI is not decorative.
 */

import { COMMODITY_GST, gstBpsFor } from "../domain/gst";
import type { MsmeCategory } from "../domain/statutory";
import type { CreditBasis } from "../generated/prisma/enums";

export type SkuSpec = {
  readonly sku: string;
  readonly commodity: string;
  /** How the buyer's purchase order describes it. */
  readonly poDescription: string;
  /** How different vendors describe the same thing on their invoices. */
  readonly vendorWordings: readonly string[];
  readonly baseRatePaise: number;
};

export const SKUS: readonly SkuSpec[] = [
  {
    sku: "TOM-A-10",
    commodity: "TOMATO",
    poDescription: "Tomatoes – A grade",
    vendorWordings: [
      "Tomato Hybrid Grd-A 10kg crate",
      "TOMATO A-GRADE (10 KG)",
      "Fresh Tomato Gr.A 10 Kg Box",
    ],
    baseRatePaise: 32_000,
  },
  {
    sku: "TOM-B-10",
    commodity: "TOMATO",
    poDescription: "Tomatoes – B grade",
    vendorWordings: ["Tomato Local Grd-B 10kg", "TOMATO B GRADE 10KG CRT", "Tomato (B) 10 Kg"],
    baseRatePaise: 21_000,
  },
  {
    sku: "ONI-RED-25",
    commodity: "ONION",
    poDescription: "Onions – red, 25kg bag",
    vendorWordings: [
      "Red Onion Nashik 25 Kg Bag",
      "ONION RED (25KG SACK)",
      "Onion-Red 25kg jute bag",
    ],
    baseRatePaise: 48_000,
  },
  {
    sku: "ONI-WHT-25",
    commodity: "ONION",
    poDescription: "Onions – white, 25kg bag",
    vendorWordings: ["White Onion 25 Kg", "ONION WHITE 25KG BAG", "Onion (White) 25kg sack"],
    baseRatePaise: 54_000,
  },
  {
    sku: "POT-JYO-50",
    commodity: "POTATO",
    poDescription: "Potatoes – Jyoti, 50kg bag",
    vendorWordings: [
      "Potato Jyoti Var. 50Kg",
      "POTATO JYOTI 50 KG BORA",
      "Aloo Jyoti 50kg bag",
    ],
    baseRatePaise: 62_000,
  },
  {
    sku: "RIC-BAS-25",
    commodity: "RICE",
    poDescription: "Basmati rice – premium, 25kg",
    vendorWordings: [
      "Basmati Rice Prem. 25 Kg Bag",
      "RICE BASMATI PREMIUM 25KG",
      "Basmati (Premium Grade) 25kg",
    ],
    baseRatePaise: 118_000,
  },
  {
    sku: "RIC-SON-25",
    commodity: "RICE",
    poDescription: "Sona Masoori rice, 25kg",
    vendorWordings: ["Sona Masoori 25Kg", "RICE SONA MASURI 25 KG", "Sonamasoori Rice 25kg bag"],
    baseRatePaise: 72_000,
  },
  {
    sku: "FLR-ATT-50",
    commodity: "WHEAT_FLOUR",
    poDescription: "Wheat flour – chakki atta, 50kg",
    vendorWordings: ["Chakki Fresh Atta 50 Kg", "WHEAT FLOUR CHAKKI 50KG", "Atta (Chakki) 50kg"],
    baseRatePaise: 88_000,
  },
  {
    sku: "FLR-MAI-50",
    commodity: "WHEAT_FLOUR",
    poDescription: "Maida – refined flour, 50kg",
    vendorWordings: ["Maida Refined 50Kg Bag", "MAIDA 50 KG", "Refined Flour (Maida) 50kg"],
    baseRatePaise: 76_000,
  },
  {
    sku: "OIL-SUN-15",
    commodity: "EDIBLE_OIL",
    poDescription: "Sunflower oil – refined, 15L tin",
    vendorWordings: [
      "Refined Sunflower Oil 15 Ltr Tin",
      "SUNFLOWER OIL RFD 15L",
      "Sunflower Refined Oil (15 litre)",
    ],
    baseRatePaise: 165_000,
  },
  {
    sku: "OIL-GRO-15",
    commodity: "EDIBLE_OIL",
    poDescription: "Groundnut oil – filtered, 15L tin",
    vendorWordings: [
      "Filtered Groundnut Oil 15Ltr",
      "GROUNDNUT OIL FLTD 15 L TIN",
      "Mungfali Oil Filtered 15L",
    ],
    baseRatePaise: 218_000,
  },
  {
    sku: "SUG-S30-50",
    commodity: "SUGAR",
    poDescription: "Sugar – S30 grade, 50kg",
    vendorWordings: ["Sugar S-30 Grade 50 Kg", "SUGAR S30 50KG BAG", "Cane Sugar S30 50kg"],
    baseRatePaise: 214_000,
  },
  {
    sku: "TEA-CTC-20",
    commodity: "TEA",
    poDescription: "CTC tea – Assam blend, 20kg",
    vendorWordings: ["Assam CTC Tea Blend 20Kg", "TEA CTC ASSAM 20 KG", "CTC Leaf Tea Assam 20kg"],
    baseRatePaise: 196_000,
  },
  {
    sku: "TEA-DAR-10",
    commodity: "TEA",
    poDescription: "Darjeeling tea – whole leaf, 10kg",
    vendorWordings: [
      "Darjeeling Whole Leaf 10 Kg",
      "TEA DARJEELING WL 10KG",
      "Darjeeling Leaf Tea (10kg)",
    ],
    baseRatePaise: 245_000,
  },
  {
    sku: "SPI-TUR-10",
    commodity: "SPICES",
    poDescription: "Turmeric powder, 10kg",
    vendorWordings: ["Haldi Powder 10 Kg", "TURMERIC PWD 10KG", "Turmeric (Haldi) Powder 10kg"],
    baseRatePaise: 42_000,
  },
  {
    sku: "SPI-CHI-10",
    commodity: "SPICES",
    poDescription: "Red chilli powder, 10kg",
    vendorWordings: [
      "Lal Mirch Powder 10Kg",
      "CHILLI POWDER RED 10 KG",
      "Red Chilli Pwd. (10kg pack)",
    ],
    baseRatePaise: 58_000,
  },
  {
    sku: "SPI-CUM-05",
    commodity: "SPICES",
    poDescription: "Cumin seed – whole, 5kg",
    vendorWordings: ["Jeera Whole 5 Kg", "CUMIN SEED WHOLE 5KG", "Cumin (Jeera) Whole 5kg"],
    baseRatePaise: 96_000,
  },
  {
    sku: "PKG-CRT-100",
    commodity: "PACKAGING",
    poDescription: "Corrugated cartons – 5 ply, bundle of 100",
    vendorWordings: [
      "Corrugated Box 5Ply Bdl-100",
      "CARTON 5 PLY (100 NOS)",
      "5-Ply Corrugated Cartons x100",
    ],
    baseRatePaise: 38_000,
  },
  {
    sku: "PKG-BAG-500",
    commodity: "PACKAGING",
    poDescription: "PP woven bags, bundle of 500",
    vendorWordings: ["PP Woven Sack Bdl 500", "POLY WOVEN BAGS 500 NOS", "PP Bags (500 pcs)"],
    baseRatePaise: 27_000,
  },
  {
    sku: "PKG-STR-20",
    commodity: "PACKAGING",
    poDescription: "Stretch wrap film, 20kg roll",
    vendorWordings: [
      "Stretch Film Roll 20 Kg",
      "STRETCH WRAP 20KG ROLL",
      "Wrapping Film (Stretch) 20kg",
    ],
    baseRatePaise: 31_000,
  },
];

/** Lines a vendor adds that were never ordered — the UNAUTHORISED_LINE material. */
export const UNAUTHORISED_ITEMS: readonly { description: string; ratePaise: number }[] = [
  { description: "Freight & cartage", ratePaise: 185_000 },
  { description: "Loading / unloading charges", ratePaise: 62_000 },
  { description: "Packing & forwarding", ratePaise: 94_000 },
  { description: "Cold storage handling", ratePaise: 128_000 },
  { description: "Weighbridge charges", ratePaise: 35_000 },
];

/**
 * Paid up front and consumed over time. Account 6000 Operating Expenses unless
 * the cost belongs somewhere more specific — cold storage is 5100 Freight.
 */
export const PREPAID_TEMPLATES: readonly {
  description: string;
  expenseCode: string;
  totalPaise: number;
  months: number;
}[] = [
  { description: "Godown fire & burglary insurance", expenseCode: "6000", totalPaise: 4_80_000_00, months: 12 },
  { description: "Cold storage rental — Bhiwandi", expenseCode: "5100", totalPaise: 3_60_000_00, months: 6 },
  { description: "Transit insurance — annual policy", expenseCode: "5100", totalPaise: 1_44_000_00, months: 12 },
  { description: "Accounting software licence", expenseCode: "6000", totalPaise: 90_000_00, months: 12 },
  { description: "Warehouse lease — advance rent", expenseCode: "6000", totalPaise: 6_00_000_00, months: 6 },
  { description: "Weighbridge calibration contract", expenseCode: "6000", totalPaise: 36_000_00, months: 12 },
  { description: "FSSAI licence renewal", expenseCode: "6000", totalPaise: 24_000_00, months: 12 },
  { description: "Pest control — annual contract", expenseCode: "6000", totalPaise: 42_000_00, months: 12 },
  { description: "Fleet insurance — delivery vans", expenseCode: "5100", totalPaise: 2_16_000_00, months: 12 },
  { description: "Generator AMC", expenseCode: "6000", totalPaise: 54_000_00, months: 6 },
  { description: "Quality lab testing retainer", expenseCode: "6000", totalPaise: 72_000_00, months: 6 },
  { description: "Trade licence — municipal", expenseCode: "6000", totalPaise: 18_000_00, months: 12 },
];

export type VendorSpec = {
  readonly name: string;
  readonly stateCode: string;
  readonly creditDays: number;
  readonly creditBasis: CreditBasis;
  readonly msmeStatus: boolean;
  readonly msmeCategory: MsmeCategory;
  readonly hasWrittenAgreement: boolean;
};

/**
 * 25 vendors. The MSME mix is deliberate: enough registered MICRO/SMALL vendors
 * for the statutory clock to bind on a real fraction of the batch, plus MEDIUM
 * and TRADER entries that look covered but are not.
 *
 * `creditBasis` is deliberately mixed, and the pairings matter more than the
 * ratio: Anand and Deccan both run 30 days, Bharat and Eastern both 45, Chetana
 * and Himalaya both 60, Konkan and Sahyadri both 15 — and each pair disagrees on
 * the basis. Two vendors with identical terms and different due dates is the
 * whole point, and it is invisible unless the data contains the pair (D76).
 */
export const VENDORS: readonly VendorSpec[] = [
  { name: "Anand Fresh Produce", stateCode: "27", creditDays: 30, creditBasis: "INVOICE_DATE", msmeStatus: true, msmeCategory: "MICRO", hasWrittenAgreement: false },
  { name: "Bharat Agro Traders", stateCode: "27", creditDays: 45, creditBasis: "INVOICE_DATE", msmeStatus: true, msmeCategory: "TRADER", hasWrittenAgreement: true },
  { name: "Chetana Foods Pvt Ltd", stateCode: "29", creditDays: 60, creditBasis: "INVOICE_DATE", msmeStatus: false, msmeCategory: "NONE", hasWrittenAgreement: true },
  { name: "Deccan Grain Suppliers", stateCode: "36", creditDays: 30, creditBasis: "GRN_ACCEPTANCE", msmeStatus: true, msmeCategory: "SMALL", hasWrittenAgreement: true },
  { name: "Eastern Spice Company", stateCode: "19", creditDays: 45, creditBasis: "GRN_ACCEPTANCE", msmeStatus: true, msmeCategory: "SMALL", hasWrittenAgreement: false },
  { name: "Ganesh Oil Mills", stateCode: "24", creditDays: 30, creditBasis: "GRN_ACCEPTANCE", msmeStatus: true, msmeCategory: "MICRO", hasWrittenAgreement: true },
  { name: "Himalaya Tea Estates", stateCode: "19", creditDays: 60, creditBasis: "GRN_ACCEPTANCE", msmeStatus: false, msmeCategory: "NONE", hasWrittenAgreement: true },
  { name: "Indus Packaging Works", stateCode: "27", creditDays: 30, creditBasis: "INVOICE_DATE", msmeStatus: true, msmeCategory: "SMALL", hasWrittenAgreement: false },
  { name: "Jaya Rice Traders", stateCode: "33", creditDays: 45, creditBasis: "INVOICE_DATE", msmeStatus: true, msmeCategory: "TRADER", hasWrittenAgreement: false },
  { name: "Konkan Farm Collective", stateCode: "27", creditDays: 15, creditBasis: "INVOICE_DATE", msmeStatus: true, msmeCategory: "MICRO", hasWrittenAgreement: false },
  { name: "Laxmi Sugar Mills Ltd", stateCode: "09", creditDays: 60, creditBasis: "INVOICE_DATE", msmeStatus: false, msmeCategory: "NONE", hasWrittenAgreement: true },
  { name: "Malabar Coast Exports", stateCode: "32", creditDays: 45, creditBasis: "GRN_ACCEPTANCE", msmeStatus: true, msmeCategory: "MEDIUM", hasWrittenAgreement: true },
  { name: "Nashik Onion Growers", stateCode: "27", creditDays: 30, creditBasis: "INVOICE_DATE", msmeStatus: true, msmeCategory: "MICRO", hasWrittenAgreement: false },
  { name: "Orient Flour Mills", stateCode: "09", creditDays: 45, creditBasis: "INVOICE_DATE", msmeStatus: true, msmeCategory: "SMALL", hasWrittenAgreement: true },
  { name: "Punjab Wheat Syndicate", stateCode: "03", creditDays: 60, creditBasis: "INVOICE_DATE", msmeStatus: false, msmeCategory: "NONE", hasWrittenAgreement: false },
  { name: "Quality Cold Chain Pvt", stateCode: "29", creditDays: 30, creditBasis: "GRN_ACCEPTANCE", msmeStatus: true, msmeCategory: "MEDIUM", hasWrittenAgreement: true },
  { name: "Rajasthan Pulse House", stateCode: "08", creditDays: 45, creditBasis: "GRN_ACCEPTANCE", msmeStatus: true, msmeCategory: "SMALL", hasWrittenAgreement: false },
  { name: "Sahyadri Vegetables", stateCode: "27", creditDays: 15, creditBasis: "GRN_ACCEPTANCE", msmeStatus: true, msmeCategory: "MICRO", hasWrittenAgreement: true },
  { name: "Tamil Nadu Oil Traders", stateCode: "33", creditDays: 30, creditBasis: "INVOICE_DATE", msmeStatus: true, msmeCategory: "TRADER", hasWrittenAgreement: true },
  { name: "Uttam Packaging Solutions", stateCode: "24", creditDays: 45, creditBasis: "INVOICE_DATE", msmeStatus: true, msmeCategory: "SMALL", hasWrittenAgreement: false },
  { name: "Vidarbha Cotton & Grain", stateCode: "27", creditDays: 60, creditBasis: "INVOICE_DATE", msmeStatus: false, msmeCategory: "NONE", hasWrittenAgreement: true },
  { name: "Western Agro Logistics", stateCode: "24", creditDays: 30, creditBasis: "INVOICE_DATE", msmeStatus: true, msmeCategory: "MEDIUM", hasWrittenAgreement: false },
  { name: "Yamuna Fresh Foods", stateCode: "09", creditDays: 15, creditBasis: "INVOICE_DATE", msmeStatus: true, msmeCategory: "MICRO", hasWrittenAgreement: false },
  { name: "Zenith Commodity Traders", stateCode: "27", creditDays: 45, creditBasis: "INVOICE_DATE", msmeStatus: true, msmeCategory: "TRADER", hasWrittenAgreement: false },
  { name: "Aroma Spice Processors", stateCode: "32", creditDays: 30, creditBasis: "INVOICE_DATE", msmeStatus: true, msmeCategory: "SMALL", hasWrittenAgreement: true },
];

export function gstinFor(spec: VendorSpec, index: number): string {
  const serial = String(index + 1).padStart(4, "0");
  return `${spec.stateCode}AABCK${serial}L1Z5`;
}

export { gstBpsFor };

/** Commodities the generator draws from, with their GST rates. */
export const COMMODITIES = COMMODITY_GST;
