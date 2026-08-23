import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "./generated/prisma/client";

const url = process.env["DATABASE_URL"] ?? "file:./dev.db";

export const db = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url }) });
