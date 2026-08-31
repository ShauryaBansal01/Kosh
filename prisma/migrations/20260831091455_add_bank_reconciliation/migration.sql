-- CreateTable
CREATE TABLE "BankLine" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "statementRef" TEXT NOT NULL,
    "valueDate" DATETIME NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "narration" TEXT NOT NULL,
    "settlementId" TEXT,
    "status" TEXT NOT NULL,
    CONSTRAINT "BankLine_settlementId_fkey" FOREIGN KEY ("settlementId") REFERENCES "Settlement" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "BankException" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "bankLineId" TEXT,
    "settlementId" TEXT,
    "type" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "resolution" TEXT NOT NULL DEFAULT 'UNRESOLVED',
    CONSTRAINT "BankException_bankLineId_fkey" FOREIGN KEY ("bankLineId") REFERENCES "BankLine" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "BankGroundTruth" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "statementRef" TEXT,
    "settlementId" TEXT,
    "plantedType" TEXT NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "BankLine_statementRef_key" ON "BankLine"("statementRef");

-- CreateIndex
CREATE UNIQUE INDEX "BankLine_settlementId_key" ON "BankLine"("settlementId");

-- CreateIndex
CREATE INDEX "BankLine_valueDate_idx" ON "BankLine"("valueDate");

-- CreateIndex
CREATE INDEX "BankException_type_idx" ON "BankException"("type");
