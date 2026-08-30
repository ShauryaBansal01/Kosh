-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_POLine" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "poId" TEXT NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "sku" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "commodity" TEXT NOT NULL,
    "gstBps" INTEGER NOT NULL DEFAULT 0,
    "qty" INTEGER NOT NULL,
    "ratePaise" INTEGER NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    CONSTRAINT "POLine_poId_fkey" FOREIGN KEY ("poId") REFERENCES "PurchaseOrder" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_POLine" ("amountPaise", "commodity", "description", "id", "lineNo", "poId", "qty", "ratePaise", "sku") SELECT "amountPaise", "commodity", "description", "id", "lineNo", "poId", "qty", "ratePaise", "sku" FROM "POLine";
DROP TABLE "POLine";
ALTER TABLE "new_POLine" RENAME TO "POLine";
CREATE UNIQUE INDEX "POLine_poId_lineNo_key" ON "POLine"("poId", "lineNo");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
