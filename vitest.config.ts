import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts", "src/**/*.test.ts"],

    // Several suites drive a real SQLite database through `ledger.post`, one
    // transaction at a time. Under full parallelism they contend for the disk
    // and for the `prisma migrate deploy` that seeds each worker's template,
    // which put them well past the 5s default and made the suite flaky.
    // A determinate suite is worth more than a fast one.
    testTimeout: 60_000,
    hookTimeout: 120_000,
    poolOptions: { threads: { maxThreads: 4 } },
  },
});
