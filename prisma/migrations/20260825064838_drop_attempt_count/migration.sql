/*
  Warnings:

  - You are about to drop the column `attemptCount` on the `PaymentAttempt` table. All the data in the column will be lost.

*/
-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_PaymentAttempt" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "payableId" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "providerRef" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PaymentAttempt_payableId_fkey" FOREIGN KEY ("payableId") REFERENCES "Payable" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_PaymentAttempt" ("createdAt", "id", "idempotencyKey", "payableId", "providerRef", "status") SELECT "createdAt", "id", "idempotencyKey", "payableId", "providerRef", "status" FROM "PaymentAttempt";
DROP TABLE "PaymentAttempt";
ALTER TABLE "new_PaymentAttempt" RENAME TO "PaymentAttempt";
CREATE UNIQUE INDEX "PaymentAttempt_idempotencyKey_key" ON "PaymentAttempt"("idempotencyKey");
CREATE INDEX "PaymentAttempt_payableId_idx" ON "PaymentAttempt"("payableId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- Re-created by hand. `DROP COLUMN` on SQLite rebuilds the table, and Prisma
-- only restores the indexes it knows about — this one is not in the schema
-- language, so a column change silently removes the guarantee that at most one
-- payment attempt per payable can be live. Any future rebuild of this table must
-- do the same. A test asserts it exists.
CREATE UNIQUE INDEX "PaymentAttempt_one_live_per_payable"
    ON "PaymentAttempt" ("payableId")
    WHERE "status" IN ('CREATED', 'SUBMITTED', 'INDETERMINATE', 'CONFIRMED');
