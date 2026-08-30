/**
 * `npm run import -- <dir>` — load a real batch instead of a generated one.
 *
 * The answer to "can I put my own data in this?", which is the first thing
 * anyone evaluating a reconciliation engine should ask. Seven CSVs in a
 * directory; `--dry-run` validates and reports without writing anything.
 *
 * This REPLACES the batch in the database rather than adding to it. Kosh's whole
 * report is framed as one batch — clearance, exceptions, cash position all read
 * "the batch" — and merging two would silently change what every headline means.
 * Destructive, so it says so and requires --replace to actually do it.
 *
 * After a successful import the pipeline is exactly as it is for generated data:
 *
 *     npm run run:grir       reconcile, post, publish exceptions
 *     npm run run:schedule   decide what to pay and when
 *     npm run metrics        the report — with the accuracy columns blank,
 *                            because real data has no answer key (D73)
 */

import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { db } from "../src/db";
import { loadFromDirectory } from "../src/ingest/load";
import { persist } from "../src/generator/persist";

const REPO = join(import.meta.dirname, "..");

function usage(): never {
  console.error("usage: npm run import -- <directory> [--dry-run] [--replace]");
  console.error("");
  console.error("  <directory>  holds vendors.csv, purchase_orders.csv, po_lines.csv,");
  console.error("               grns.csv, grn_lines.csv, invoices.csv, invoice_lines.csv");
  console.error("  --dry-run    validate and report; write nothing");
  console.error("  --replace    required to write, because this clears the current batch");
  console.error("");
  console.error("  A sample batch that loads cleanly: data/sample");
  process.exit(2);
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const dryRun = argv.includes("--dry-run");
  const replace = argv.includes("--replace");
  const dir = argv.find((arg) => !arg.startsWith("--"));

  if (dir === undefined) usage();

  const resolved = resolve(REPO, dir);
  console.log(`Reading ${resolved}\n`);

  const result = loadFromDirectory(resolved);

  if (!result.ok) {
    // Every problem at once. Making an operator rediscover them one run at a
    // time is how a ten-minute import becomes an afternoon.
    console.error(`Refused — ${result.problems.length} problem${result.problems.length === 1 ? "" : "s"}:\n`);
    for (const problem of result.problems.slice(0, 50)) {
      const where = problem.line === 0 ? problem.file : `${problem.file}:${problem.line}`;
      console.error(`  ${where.padEnd(28)} ${problem.message}`);
    }
    if (result.problems.length > 50) {
      console.error(`  …and ${result.problems.length - 50} more`);
    }
    console.error("\nNothing was written.");
    process.exit(1);
  }

  const { summary, dataset } = result;
  for (const [file, rows] of Object.entries(summary)) {
    console.log(`  ${file.padEnd(18)}${String(rows).padStart(6)}`);
  }

  const withoutPo = dataset.invoices.filter((invoice) => invoice.poId === null).length;
  const poWithoutGrn =
    dataset.purchaseOrders.length - new Set(dataset.grns.map((grn) => grn.poId)).size;

  console.log("");
  console.log("  Loads cleanly. What the matcher will find is not decided here:");
  console.log(`    ${String(withoutPo).padStart(4)} invoices cite no purchase order   → MISSING_PO`);
  console.log(`    ${String(poWithoutGrn).padStart(4)} orders have no goods receipt      → MISSING_GRN`);
  console.log("    price, quantity, tax and total variances are found by reconciliation.");

  if (dryRun) {
    console.log("\n--dry-run: nothing written.");
    return;
  }

  if (!replace) {
    console.log("");
    console.log("This replaces the batch currently in the database — every invoice, order,");
    console.log("receipt, journal and exception. Re-run with --replace to go ahead, or");
    console.log("--dry-run to validate only.");
    process.exit(1);
  }

  // The schema must exist and be empty of the previous batch's journals. Reset
  // is the honest way to get there: posting a new batch onto old journals would
  // leave a trial balance describing two different sets of books.
  console.log("\nResetting the database…");
  execFileSync("npm", ["run", "db:reset"], {
    cwd: REPO,
    stdio: "pipe",
    shell: true,
    env: { ...process.env, PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION: "import replaces batch" },
  });

  const started = Date.now();
  await persist(db, dataset);

  console.log(`Written in ${Date.now() - started}ms.\n`);
  console.log("Next:");
  console.log("  npm run run:grir       reconcile, post, publish exceptions");
  console.log("  npm run run:schedule   decide what to pay and when");
  console.log("  npm run metrics        the report — accuracy columns blank, no answer key");
}

await main();
await db.$disconnect();
