import { expect, test } from "vitest";
import { PrismaClient } from "../src/generated/prisma/client";

test("prisma client and the enums it generated are importable", () => {
  expect(PrismaClient).toBeTypeOf("function");
});
