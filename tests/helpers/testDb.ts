/**
 * A throwaway database per test suite.
 *
 * Migrations are applied by the real Prisma CLI into a template file once per
 * worker process, then copied. Hand-executing the migration SQL would be faster
 * to write and would let the test schema drift from the one that ships.
 */

import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrismaClient } from "../../src/generated/prisma/client";

const REPO_ROOT = join(import.meta.dirname, "../..");

const sqliteUrl = (file: string) => `file:${file.replaceAll("\\", "/")}`;

let templateFile: string | null = null;
const scratchDirs: string[] = [];

function ensureTemplate(): string {
  if (templateFile !== null) return templateFile;

  const dir = mkdtempSync(join(tmpdir(), "kosh-template-"));
  scratchDirs.push(dir);
  const file = join(dir, "template.db");

  execFileSync("npx", ["prisma", "migrate", "deploy"], {
    cwd: REPO_ROOT,
    env: { ...process.env, DATABASE_URL: sqliteUrl(file) },
    stdio: "pipe",
    shell: true,
  });

  templateFile = file;
  return file;
}

export type TestDb = {
  readonly db: PrismaClient;
  readonly cleanup: () => Promise<void>;
};

export function makeTestDb(): TestDb {
  const template = ensureTemplate();

  const dir = mkdtempSync(join(tmpdir(), "kosh-db-"));
  scratchDirs.push(dir);
  const file = join(dir, "test.db");
  copyFileSync(template, file);

  const db = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: sqliteUrl(file) }) });

  return {
    db,
    cleanup: async () => {
      await db.$disconnect();
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    },
  };
}

process.on("exit", () => {
  for (const dir of scratchDirs) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 1 });
  }
});
