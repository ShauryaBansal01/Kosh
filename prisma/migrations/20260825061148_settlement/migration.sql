-- CreateTable
CREATE TABLE "Settlement" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "payableId" TEXT NOT NULL,
    "paidPaise" INTEGER NOT NULL,
    "settledOn" DATETIME NOT NULL,
    "providerRef" TEXT NOT NULL,
    CONSTRAINT "Settlement_payableId_fkey" FOREIGN KEY ("payableId") REFERENCES "Payable" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "Settlement_providerRef_key" ON "Settlement"("providerRef");

-- CreateIndex
CREATE INDEX "Settlement_payableId_idx" ON "Settlement"("payableId");
