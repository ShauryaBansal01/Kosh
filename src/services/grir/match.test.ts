import { describe, expect, test } from "vitest";
import { descriptionSimilarity, matchLines, tokenise } from "./match";

const po = (id: string, sku: string, description: string, qty = 10, ratePaise = 50_000) => ({
  id,
  sku,
  description,
  qty,
  ratePaise,
});

const inv = (id: string, sku: string, description: string, qty = 10, ratePaise = 50_000) => ({
  id,
  sku,
  description,
  qty,
  ratePaise,
});

describe("tokenise", () => {
  test("drops units, packaging words and bare numbers", () => {
    expect([...tokenise("Tomatoes – A grade")]).toEqual(["tomato"]);
    expect([...tokenise("Tomato Hybrid Grd-A 10kg crate")].sort()).toEqual(["hybrid", "tomato"]);
  });

  test("folds plurals so an order and an invoice agree on the noun", () => {
    expect(tokenise("Tomatoes").has("tomato")).toBe(true);
    expect(tokenise("Onions – red, 25kg bag").has("onion")).toBe(true);
  });
});

describe("descriptionSimilarity", () => {
  test("sees through the vendor's wording of the same item", () => {
    expect(
      descriptionSimilarity("Basmati rice – premium, 25kg", "RICE BASMATI PREMIUM 25KG"),
    ).toBe(1);
  });

  test("resolves the CONTEXT.md example once packaging noise is stripped", () => {
    expect(descriptionSimilarity("Tomatoes – A grade", "Tomato Hybrid Grd-A 10kg crate")).toBe(1);
  });

  test("KNOWN LIMIT: it cannot tell A grade from B grade", () => {
    // "grade" and "grd" are stripped as packaging noise, and the bare letter is
    // below the minimum token length, so both descriptions reduce to {tomato}.
    // Rate corroboration currently separates them — A and B grade are priced
    // ~50% apart — but nothing in the *description* does, and a vendor pricing
    // them alike would match either way. Genuine semantic matching is what
    // closes this, which is Phase 5's subject rather than a rule to hand-write.
    expect(descriptionSimilarity("Tomatoes – A grade", "Tomatoes – B grade")).toBe(1);
  });

  test("gives nothing to two unrelated items", () => {
    expect(descriptionSimilarity("Turmeric powder, 10kg", "PP woven bags, bundle of 500")).toBe(0);
  });

  test("is symmetric", () => {
    const a = "Sona Masoori rice, 25kg";
    const b = "Sonamasoori Rice 25kg bag";
    expect(descriptionSimilarity(a, b)).toBe(descriptionSimilarity(b, a));
  });
});

describe("matchLines · EXACT_SKU", () => {
  test("pairs identical SKUs regardless of order", () => {
    const result = matchLines(
      [po("p1", "TOM-A-10", "Tomatoes – A grade"), po("p2", "RIC-BAS-25", "Basmati rice")],
      [inv("i1", "RIC-BAS-25", "whatever"), inv("i2", "TOM-A-10", "whatever")],
      "EXACT_SKU",
    );
    expect(result.pairs.get("i1")).toBe("p2");
    expect(result.pairs.get("i2")).toBe("p1");
  });

  test("matches nothing when the vendor uses its own codes", () => {
    const result = matchLines(
      [po("p1", "TOM-A-10", "Tomatoes – A grade")],
      [inv("i1", "AFP-1183", "Tomato Hybrid Grd-A 10kg crate")],
      "EXACT_SKU",
    );
    expect(result.pairs.size).toBe(0);
    expect(result.unmatchedInvoiceLineIds).toEqual(["i1"]);
  });
});

describe("matchLines · SCORED", () => {
  test("matches a reworded line the SKU cannot", () => {
    const result = matchLines(
      [po("p1", "RIC-BAS-25", "Basmati rice – premium, 25kg")],
      [inv("i1", "JRT-8821", "RICE BASMATI PREMIUM 25KG")],
      "SCORED",
    );
    expect(result.pairs.get("i1")).toBe("p1");
  });

  test("survives a price variance — the line still matches its own order line", () => {
    // The whole point: a line that stops matching cannot be reported as a
    // variance, so identity must outweigh the figures.
    const result = matchLines(
      [po("p1", "TOM-A-10", "Tomatoes – A grade", 10, 50_000)],
      [inv("i1", "TOM-A-10", "Tomatoes – A grade", 10, 57_500)],
      "SCORED",
    );
    expect(result.pairs.get("i1")).toBe("p1");
  });

  test("survives a quantity variance too", () => {
    const result = matchLines(
      [po("p1", "TOM-A-10", "Tomatoes – A grade", 10, 50_000)],
      [inv("i1", "TOM-A-10", "Tomatoes – A grade", 4, 50_000)],
      "SCORED",
    );
    expect(result.pairs.get("i1")).toBe("p1");
  });

  test("leaves a genuinely unordered charge unmatched", () => {
    const result = matchLines(
      [po("p1", "TOM-A-10", "Tomatoes – A grade")],
      [
        inv("i1", "TOM-A-10", "Tomatoes – A grade"),
        inv("i2", "MISC", "Weighbridge charges", 1, 35_000),
      ],
      "SCORED",
    );
    expect(result.pairs.get("i1")).toBe("p1");
    expect(result.unmatchedInvoiceLineIds).toEqual(["i2"]);
  });

  test("never gives one order line to two invoice lines", () => {
    const result = matchLines(
      [po("p1", "TOM-A-10", "Tomatoes – A grade")],
      [inv("i1", "TOM-A-10", "Tomatoes – A grade"), inv("i2", "TOM-A-10", "Tomatoes – A grade")],
      "SCORED",
    );
    expect([...result.pairs.values()]).toEqual(["p1"]);
    expect(result.unmatchedInvoiceLineIds).toHaveLength(1);
  });

  test("is deterministic under ambiguity", () => {
    const poLines = [
      po("p1", "TOM-A-10", "Tomatoes – A grade"),
      po("p2", "TOM-B-10", "Tomatoes – B grade"),
    ];
    const invoiceLines = [inv("i1", "XXX", "Tomatoes"), inv("i2", "YYY", "Tomatoes")];

    const first = matchLines(poLines, invoiceLines, "SCORED");
    const second = matchLines(poLines, invoiceLines, "SCORED");
    expect([...first.pairs.entries()]).toEqual([...second.pairs.entries()]);
  });
});

describe("matchLines · ACCEPT_ALL", () => {
  test("pairs positionally and questions nothing", () => {
    const result = matchLines(
      [po("p1", "A", "one"), po("p2", "B", "two")],
      [inv("i1", "Z", "utterly unrelated"), inv("i2", "Y", "also unrelated")],
      "ACCEPT_ALL",
    );
    expect(result.pairs.get("i1")).toBe("p1");
    expect(result.pairs.get("i2")).toBe("p2");
  });
});
