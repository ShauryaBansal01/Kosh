import { describe, expect, test } from "vitest";
import { isCovered, statutoryDueDate, type StatutoryVendor } from "./statutory";

const utc = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

const vendor = (over: Partial<StatutoryVendor> = {}): StatutoryVendor => ({
  msmeStatus: true,
  msmeCategory: "MICRO",
  hasWrittenAgreement: false,
  ...over,
});

describe("isCovered", () => {
  test("covers registered micro and small enterprises", () => {
    expect(isCovered(vendor({ msmeCategory: "MICRO" }))).toBe(true);
    expect(isCovered(vendor({ msmeCategory: "SMALL" }))).toBe(true);
  });

  test("does not reach medium enterprises", () => {
    expect(isCovered(vendor({ msmeCategory: "MEDIUM" }))).toBe(false);
  });

  test("does not reach traders", () => {
    expect(isCovered(vendor({ msmeCategory: "TRADER" }))).toBe(false);
  });

  test("requires registration, not just size", () => {
    expect(isCovered(vendor({ msmeStatus: false, msmeCategory: "MICRO" }))).toBe(false);
  });
});

describe("statutoryDueDate", () => {
  test("is 15 days from acceptance without a written agreement", () => {
    expect(statutoryDueDate(utc("2026-08-28"), vendor())).toEqual(utc("2026-09-12"));
  });

  test("is 45 days from acceptance with a written agreement", () => {
    expect(statutoryDueDate(utc("2026-08-28"), vendor({ hasWrittenAgreement: true }))).toEqual(
      utc("2026-10-12"),
    );
  });

  test("returns null when not applicable, which is not the same as due today", () => {
    expect(statutoryDueDate(utc("2026-08-28"), vendor({ msmeCategory: "NONE" }))).toBeNull();
  });

  test("ignores the time of day on the acceptance timestamp", () => {
    expect(statutoryDueDate(new Date("2026-08-28T18:30:00.000Z"), vendor())).toEqual(
      utc("2026-09-12"),
    );
  });
});
