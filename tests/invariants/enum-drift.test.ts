/**
 * L0 imports nothing (ARCHITECTURE §3), so `statutory.ts` declares its own
 * MsmeCategory union rather than importing the generated Prisma enum. That is
 * the right layering, and it is also two declarations of one fact.
 *
 * This test is the seam. It lives in /tests, which may import both, and it
 * fails the moment the schema grows a category the domain has not been taught
 * how to treat — rather than at the point where an uncovered vendor silently
 * gets no statutory deadline.
 */

import { expect, test } from "vitest";
import { MsmeCategory } from "../../src/generated/prisma/enums";
import type { MsmeCategory as DomainMsmeCategory } from "../../src/domain/statutory";

// Fails to compile if the two unions diverge in either direction.
const _domainCoversSchema: Record<MsmeCategory, DomainMsmeCategory> = {
  MICRO: "MICRO",
  SMALL: "SMALL",
  MEDIUM: "MEDIUM",
  NONE: "NONE",
  TRADER: "TRADER",
};

const _schemaCoversDomain: Record<DomainMsmeCategory, MsmeCategory> = _domainCoversSchema;

test("the domain MsmeCategory union matches the schema enum", () => {
  expect(Object.keys(_schemaCoversDomain).sort()).toEqual(Object.values(MsmeCategory).sort());
});
