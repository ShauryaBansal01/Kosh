/*
  Warnings:

  - Added the required column `invoiceId` to the `ExceptionRecord` table without a default value. This is not possible if the table is not empty.

*/
-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_ExceptionRecord" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "grIrResidualId" TEXT,
    "invoiceId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "aiProposedType" TEXT,
    "aiConfidenceBps" INTEGER,
    "verifierResult" TEXT NOT NULL DEFAULT 'NOT_RUN',
    "resolution" TEXT NOT NULL DEFAULT 'UNRESOLVED',
    "reason" TEXT NOT NULL,
    "evidenceHash" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ExceptionRecord_grIrResidualId_fkey" FOREIGN KEY ("grIrResidualId") REFERENCES "GrIrResidual" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "ExceptionRecord_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_ExceptionRecord" ("aiConfidenceBps", "aiProposedType", "createdAt", "evidenceHash", "grIrResidualId", "id", "reason", "resolution", "severity", "type", "verifierResult") SELECT "aiConfidenceBps", "aiProposedType", "createdAt", "evidenceHash", "grIrResidualId", "id", "reason", "resolution", "severity", "type", "verifierResult" FROM "ExceptionRecord";
DROP TABLE "ExceptionRecord";
ALTER TABLE "new_ExceptionRecord" RENAME TO "ExceptionRecord";
CREATE INDEX "ExceptionRecord_grIrResidualId_idx" ON "ExceptionRecord"("grIrResidualId");
CREATE INDEX "ExceptionRecord_invoiceId_idx" ON "ExceptionRecord"("invoiceId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
