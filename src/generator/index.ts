/**
 * `npm run gen` — generate the batch, write it, print the distribution table.
 *
 * Seed is fixed by default so the numbers in the README are reproducible from a
 * clean clone. `npm run gen -- --seed 43` to vary it.
 */

import { db } from "../db";
import { generate } from "./generate";
import { persist } from "./persist";
import { formatDistribution, summarise } from "./report";

const DEFAULT_SEED = 42;

function parseSeed(argv: readonly string[]): number {
  const flag = argv.indexOf("--seed");
  if (flag === -1) return DEFAULT_SEED;

  const raw = argv[flag + 1];
  const seed = Number(raw);
  if (raw === undefined || !Number.isInteger(seed)) {
    throw new Error(`gen: --seed needs an integer, got "${raw ?? ""}"`);
  }
  return seed;
}

async function main(): Promise<void> {
  const seed = parseSeed(process.argv.slice(2));

  const started = Date.now();
  const dataset = generate(seed);
  const generatedIn = Date.now() - started;

  await persist(db, dataset);
  const persistedIn = Date.now() - started - generatedIn;

  console.log(formatDistribution(summarise(dataset)));
  console.log("");
  console.log(`  seed ${seed} · generated in ${generatedIn}ms · written in ${persistedIn}ms`);
}

main()
  .then(() => db.$disconnect())
  .catch(async (error: unknown) => {
    await db.$disconnect();
    console.error(error);
    process.exitCode = 1;
  });
