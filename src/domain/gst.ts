/**
 * GST rates by commodity.
 *
 * Pure reference data. It lives in L0 because both the generator that writes
 * invoices and the reconciliation that checks them need the same table, and the
 * alternative — a service reaching into the generator for it — would point a
 * dependency outward.
 */

export type CommodityGst = {
  readonly commodity: string;
  readonly gstBps: number;
};

export const COMMODITY_GST: readonly CommodityGst[] = [
  { commodity: "TOMATO", gstBps: 0 },
  { commodity: "ONION", gstBps: 0 },
  { commodity: "POTATO", gstBps: 0 },
  { commodity: "RICE", gstBps: 500 },
  { commodity: "WHEAT_FLOUR", gstBps: 500 },
  { commodity: "EDIBLE_OIL", gstBps: 500 },
  { commodity: "SUGAR", gstBps: 500 },
  { commodity: "TEA", gstBps: 1_200 },
  { commodity: "SPICES", gstBps: 1_200 },
  { commodity: "PACKAGING", gstBps: 1_800 },
];

/** Services and charges carry the standard rate. */
export const SERVICE_GST_BPS = 1_800;

export function gstBpsFor(commodity: string): number {
  const spec = COMMODITY_GST.find((entry) => entry.commodity === commodity);
  if (spec === undefined) {
    throw new Error(`gst: no rate for commodity "${commodity}"`);
  }
  return spec.gstBps;
}
