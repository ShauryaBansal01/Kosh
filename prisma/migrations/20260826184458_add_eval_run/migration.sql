-- CreateTable
CREATE TABLE "EvalRun" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "router" TEXT NOT NULL,
    "questions" INTEGER NOT NULL,
    "toolCorrect" INTEGER NOT NULL,
    "paramsCorrect" INTEGER NOT NULL,
    "answered" INTEGER,
    "suppressed" INTEGER,
    "measuredAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateIndex
CREATE UNIQUE INDEX "EvalRun_router_key" ON "EvalRun"("router");
