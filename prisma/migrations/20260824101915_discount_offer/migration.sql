-- CreateTable
CREATE TABLE "DiscountOffer" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "invoiceId" TEXT NOT NULL,
    "discountBps" INTEGER NOT NULL,
    "payWithinDays" INTEGER NOT NULL,
    "expiresOn" DATETIME NOT NULL,
    CONSTRAINT "DiscountOffer_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "DiscountOffer_invoiceId_key" ON "DiscountOffer"("invoiceId");
