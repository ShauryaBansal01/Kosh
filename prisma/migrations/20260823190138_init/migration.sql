-- CreateTable
CREATE TABLE "Vendor" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "gstin" TEXT NOT NULL,
    "creditDays" INTEGER NOT NULL,
    "msmeStatus" BOOLEAN NOT NULL,
    "msmeCategory" TEXT NOT NULL,
    "hasWrittenAgreement" BOOLEAN NOT NULL,
    "hurdleOverrideBps" INTEGER
);

-- CreateTable
CREATE TABLE "PurchaseOrder" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "poNumber" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "orderDate" DATETIME NOT NULL,
    "validUntil" DATETIME NOT NULL,
    "status" TEXT NOT NULL,
    CONSTRAINT "PurchaseOrder_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "POLine" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "poId" TEXT NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "sku" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "commodity" TEXT NOT NULL,
    "qty" INTEGER NOT NULL,
    "ratePaise" INTEGER NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    CONSTRAINT "POLine_poId_fkey" FOREIGN KEY ("poId") REFERENCES "PurchaseOrder" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Grn" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "grnNumber" TEXT NOT NULL,
    "poId" TEXT NOT NULL,
    "acceptanceDate" DATETIME NOT NULL,
    "partialDelivery" BOOLEAN NOT NULL,
    CONSTRAINT "Grn_poId_fkey" FOREIGN KEY ("poId") REFERENCES "PurchaseOrder" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "GrnLine" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "grnId" TEXT NOT NULL,
    "poLineId" TEXT NOT NULL,
    "qtyReceived" INTEGER NOT NULL,
    "qtyDamaged" INTEGER NOT NULL,
    CONSTRAINT "GrnLine_grnId_fkey" FOREIGN KEY ("grnId") REFERENCES "Grn" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "GrnLine_poLineId_fkey" FOREIGN KEY ("poLineId") REFERENCES "POLine" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Invoice" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "invoiceNumber" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "poId" TEXT,
    "invoiceDate" DATETIME NOT NULL,
    "creditDays" INTEGER NOT NULL,
    "subtotalPaise" INTEGER NOT NULL,
    "taxPaise" INTEGER NOT NULL,
    "totalPaise" INTEGER NOT NULL,
    CONSTRAINT "Invoice_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Invoice_poId_fkey" FOREIGN KEY ("poId") REFERENCES "PurchaseOrder" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "InvoiceLine" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "invoiceId" TEXT NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "sku" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "qty" INTEGER NOT NULL,
    "ratePaise" INTEGER NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "poLineId" TEXT,
    CONSTRAINT "InvoiceLine_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "InvoiceLine_poLineId_fkey" FOREIGN KEY ("poLineId") REFERENCES "POLine" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Period" (
    "periodKey" TEXT NOT NULL PRIMARY KEY,
    "status" TEXT NOT NULL,
    "closedAt" DATETIME
);

-- CreateTable
CREATE TABLE "JournalEntry" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "entryDate" DATETIME NOT NULL,
    "periodKey" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "accrualClass" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "journalRef" TEXT,
    "reversalOfId" TEXT,
    "reversesOnDate" DATETIME,
    "lateDiscovered" BOOLEAN NOT NULL DEFAULT false,
    "memo" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "JournalEntry_reversalOfId_fkey" FOREIGN KEY ("reversalOfId") REFERENCES "JournalEntry" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "JournalLine" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "entryId" TEXT NOT NULL,
    "accountCode" TEXT NOT NULL,
    "debitPaise" INTEGER NOT NULL,
    "creditPaise" INTEGER NOT NULL,
    "vendorId" TEXT,
    "poLineId" TEXT,
    CONSTRAINT "JournalLine_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "JournalEntry" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "GrIrResidual" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "poLineId" TEXT NOT NULL,
    "expectedPaise" INTEGER NOT NULL,
    "invoicedPaise" INTEGER NOT NULL,
    "residualPaise" INTEGER NOT NULL,
    "varianceBps" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "firstStrandedAt" DATETIME,
    CONSTRAINT "GrIrResidual_poLineId_fkey" FOREIGN KEY ("poLineId") REFERENCES "POLine" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ExceptionRecord" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "grIrResidualId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "aiProposedType" TEXT,
    "aiConfidenceBps" INTEGER,
    "verifierResult" TEXT NOT NULL DEFAULT 'NOT_RUN',
    "resolution" TEXT NOT NULL DEFAULT 'UNRESOLVED',
    "reason" TEXT NOT NULL,
    "evidenceHash" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ExceptionRecord_grIrResidualId_fkey" FOREIGN KEY ("grIrResidualId") REFERENCES "GrIrResidual" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AccrualWatermark" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sourceType" TEXT NOT NULL,
    "cadence" TEXT NOT NULL,
    "accruedThrough" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "Payable" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "invoiceId" TEXT NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "creditDueDate" DATETIME NOT NULL,
    "statutoryDueDate" DATETIME,
    "scheduledPayDate" DATETIME,
    "netAmountPaise" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    CONSTRAINT "Payable_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PaymentAttempt" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "payableId" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "attemptCount" INTEGER NOT NULL DEFAULT 1,
    "providerRef" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PaymentAttempt_payableId_fkey" FOREIGN KEY ("payableId") REFERENCES "Payable" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "DebitNote" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "vendorId" TEXT NOT NULL,
    "sourcePaymentId" TEXT,
    "facePaise" INTEGER NOT NULL,
    "appliedPaise" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DebitNote_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "DebitNoteApplication" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "debitNoteId" TEXT NOT NULL,
    "payableId" TEXT NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    CONSTRAINT "DebitNoteApplication_debitNoteId_fkey" FOREIGN KEY ("debitNoteId") REFERENCES "DebitNote" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "DebitNoteApplication_payableId_fkey" FOREIGN KEY ("payableId") REFERENCES "Payable" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AuditEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "inputHash" TEXT NOT NULL,
    "payload" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "GroundTruth" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "invoiceId" TEXT NOT NULL,
    "plantedDiscrepancies" TEXT NOT NULL,
    CONSTRAINT "GroundTruth_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "Vendor_gstin_key" ON "Vendor"("gstin");

-- CreateIndex
CREATE UNIQUE INDEX "PurchaseOrder_poNumber_key" ON "PurchaseOrder"("poNumber");

-- CreateIndex
CREATE UNIQUE INDEX "POLine_poId_lineNo_key" ON "POLine"("poId", "lineNo");

-- CreateIndex
CREATE UNIQUE INDEX "Grn_grnNumber_key" ON "Grn"("grnNumber");

-- CreateIndex
CREATE UNIQUE INDEX "GrnLine_grnId_poLineId_key" ON "GrnLine"("grnId", "poLineId");

-- CreateIndex
CREATE UNIQUE INDEX "Invoice_vendorId_invoiceNumber_key" ON "Invoice"("vendorId", "invoiceNumber");

-- CreateIndex
CREATE UNIQUE INDEX "InvoiceLine_invoiceId_lineNo_key" ON "InvoiceLine"("invoiceId", "lineNo");

-- CreateIndex
CREATE UNIQUE INDEX "JournalEntry_idempotencyKey_key" ON "JournalEntry"("idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "JournalEntry_journalRef_key" ON "JournalEntry"("journalRef");

-- CreateIndex
CREATE UNIQUE INDEX "JournalEntry_reversalOfId_key" ON "JournalEntry"("reversalOfId");

-- CreateIndex
CREATE INDEX "JournalEntry_periodKey_idx" ON "JournalEntry"("periodKey");

-- CreateIndex
CREATE INDEX "JournalEntry_entryDate_idx" ON "JournalEntry"("entryDate");

-- CreateIndex
CREATE INDEX "JournalLine_entryId_idx" ON "JournalLine"("entryId");

-- CreateIndex
CREATE INDEX "JournalLine_accountCode_idx" ON "JournalLine"("accountCode");

-- CreateIndex
CREATE UNIQUE INDEX "GrIrResidual_poLineId_key" ON "GrIrResidual"("poLineId");

-- CreateIndex
CREATE INDEX "ExceptionRecord_grIrResidualId_idx" ON "ExceptionRecord"("grIrResidualId");

-- CreateIndex
CREATE UNIQUE INDEX "AccrualWatermark_sourceType_cadence_key" ON "AccrualWatermark"("sourceType", "cadence");

-- CreateIndex
CREATE UNIQUE INDEX "Payable_invoiceId_key" ON "Payable"("invoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentAttempt_idempotencyKey_key" ON "PaymentAttempt"("idempotencyKey");

-- CreateIndex
CREATE INDEX "PaymentAttempt_payableId_idx" ON "PaymentAttempt"("payableId");

-- CreateIndex
CREATE UNIQUE INDEX "DebitNoteApplication_debitNoteId_payableId_key" ON "DebitNoteApplication"("debitNoteId", "payableId");

-- CreateIndex
CREATE INDEX "AuditEvent_entityType_entityId_idx" ON "AuditEvent"("entityType", "entityId");

-- CreateIndex
CREATE UNIQUE INDEX "GroundTruth_invoiceId_key" ON "GroundTruth"("invoiceId");

-- Partial unique index — ARCHITECTURE.md §6, §8.
-- At most one live payment attempt per payable. Not expressible in the Prisma schema,
-- so it is enforced here at the DB. This is the guard that survives an application bug.
CREATE UNIQUE INDEX "PaymentAttempt_one_live_per_payable"
    ON "PaymentAttempt" ("payableId")
    WHERE "status" IN ('CREATED', 'SUBMITTED', 'INDETERMINATE', 'CONFIRMED');
