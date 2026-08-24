-- CreateTable
CREATE TABLE "PrepaidItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "description" TEXT NOT NULL,
    "vendorId" TEXT,
    "expenseCode" TEXT NOT NULL,
    "totalPaise" INTEGER NOT NULL,
    "startDate" DATETIME NOT NULL,
    "endDate" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "JobRun" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "job" TEXT NOT NULL,
    "runKey" TEXT NOT NULL,
    "asOf" DATETIME NOT NULL,
    "startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" DATETIME,
    "entriesPosted" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL
);

-- CreateIndex
CREATE INDEX "PrepaidItem_startDate_idx" ON "PrepaidItem"("startDate");

-- CreateIndex
CREATE UNIQUE INDEX "JobRun_runKey_key" ON "JobRun"("runKey");

-- CreateIndex
CREATE INDEX "JobRun_job_asOf_idx" ON "JobRun"("job", "asOf");
