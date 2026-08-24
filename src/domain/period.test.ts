import { describe, expect, test } from "vitest";
import {
  addDays,
  dayAfterPeriodEnd,
  daysBetween,
  nextPeriodKey,
  periodEnd,
  periodKeyOf,
  periodStart,
  startOfDay,
} from "./period";

const utc = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe("periodKeyOf", () => {
  test("derives the key in UTC", () => {
    expect(periodKeyOf(utc("2026-08-24"))).toBe("2026-08");
  });

  test("does not drift across a period boundary", () => {
    expect(periodKeyOf(new Date("2026-08-31T23:59:59.999Z"))).toBe("2026-08");
    expect(periodKeyOf(new Date("2026-09-01T00:00:00.000Z"))).toBe("2026-09");
  });
});

describe("boundaries", () => {
  test("start and end bracket the month", () => {
    expect(periodStart("2026-02")).toEqual(utc("2026-02-01"));
    expect(periodEnd("2026-02")).toEqual(utc("2026-02-28"));
  });

  test("handles a leap February", () => {
    expect(periodEnd("2024-02")).toEqual(utc("2024-02-29"));
  });

  test("rolls the year", () => {
    expect(nextPeriodKey("2026-12")).toBe("2027-01");
  });

  test("rejects a malformed key", () => {
    expect(() => periodStart("2026-13")).toThrow(/period key/);
    expect(() => periodStart("Aug-2026")).toThrow(/period key/);
  });
});

describe("dayAfterPeriodEnd", () => {
  test("is the reversal date for an ESTIMATE accrual", () => {
    expect(dayAfterPeriodEnd("2026-08")).toEqual(utc("2026-09-01"));
    expect(dayAfterPeriodEnd("2026-12")).toEqual(utc("2027-01-01"));
  });
});

describe("day arithmetic", () => {
  test("adds days across a month end", () => {
    expect(addDays(utc("2026-08-28"), 15)).toEqual(utc("2026-09-12"));
  });

  test("counts days between dates, signed", () => {
    expect(daysBetween(utc("2026-08-28"), utc("2026-09-12"))).toBe(15);
    expect(daysBetween(utc("2026-09-12"), utc("2026-08-28"))).toBe(-15);
  });

  test("strips the time component", () => {
    expect(startOfDay(new Date("2026-08-24T18:30:00.000Z"))).toEqual(utc("2026-08-24"));
  });
});
