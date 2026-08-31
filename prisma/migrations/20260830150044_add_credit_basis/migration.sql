-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Payable" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "invoiceId" TEXT NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "creditDueDate" DATETIME,
    "statutoryDueDate" DATETIME,
    "scheduledPayDate" DATETIME,
    "netAmountPaise" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    CONSTRAINT "Payable_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_Payable" ("amountPaise", "creditDueDate", "id", "invoiceId", "netAmountPaise", "scheduledPayDate", "status", "statutoryDueDate") SELECT "amountPaise", "creditDueDate", "id", "invoiceId", "netAmountPaise", "scheduledPayDate", "status", "statutoryDueDate" FROM "Payable";
DROP TABLE "Payable";
ALTER TABLE "new_Payable" RENAME TO "Payable";
CREATE UNIQUE INDEX "Payable_invoiceId_key" ON "Payable"("invoiceId");
CREATE TABLE "new_Vendor" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "gstin" TEXT NOT NULL,
    "creditDays" INTEGER NOT NULL,
    "creditBasis" TEXT NOT NULL DEFAULT 'INVOICE_DATE',
    "msmeStatus" BOOLEAN NOT NULL,
    "msmeCategory" TEXT NOT NULL,
    "hasWrittenAgreement" BOOLEAN NOT NULL,
    "hurdleOverrideBps" INTEGER
);
INSERT INTO "new_Vendor" ("creditDays", "gstin", "hasWrittenAgreement", "hurdleOverrideBps", "id", "msmeCategory", "msmeStatus", "name") SELECT "creditDays", "gstin", "hasWrittenAgreement", "hurdleOverrideBps", "id", "msmeCategory", "msmeStatus", "name" FROM "Vendor";
DROP TABLE "Vendor";
ALTER TABLE "new_Vendor" RENAME TO "Vendor";
CREATE UNIQUE INDEX "Vendor_gstin_key" ON "Vendor"("gstin");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
