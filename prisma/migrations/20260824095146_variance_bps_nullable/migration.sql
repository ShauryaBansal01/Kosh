-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_GrIrResidual" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "poLineId" TEXT NOT NULL,
    "expectedPaise" INTEGER NOT NULL,
    "invoicedPaise" INTEGER NOT NULL,
    "residualPaise" INTEGER NOT NULL,
    "varianceBps" INTEGER,
    "status" TEXT NOT NULL,
    "firstStrandedAt" DATETIME,
    CONSTRAINT "GrIrResidual_poLineId_fkey" FOREIGN KEY ("poLineId") REFERENCES "POLine" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_GrIrResidual" ("expectedPaise", "firstStrandedAt", "id", "invoicedPaise", "poLineId", "residualPaise", "status", "varianceBps") SELECT "expectedPaise", "firstStrandedAt", "id", "invoicedPaise", "poLineId", "residualPaise", "status", "varianceBps" FROM "GrIrResidual";
DROP TABLE "GrIrResidual";
ALTER TABLE "new_GrIrResidual" RENAME TO "GrIrResidual";
CREATE UNIQUE INDEX "GrIrResidual_poLineId_key" ON "GrIrResidual"("poLineId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
