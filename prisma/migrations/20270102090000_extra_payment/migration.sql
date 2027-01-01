-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "payment_attempt" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "payment_late_report" TEXT;

-- CreateTable
CREATE TABLE "extra_payments" (
    "id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "amount_inr" DECIMAL(65,30) NOT NULL,
    "reference" TEXT NOT NULL,
    "payer_name" TEXT,
    "received_at" TIMESTAMP(3) NOT NULL,
    "received_by" TEXT NOT NULL,
    "returned_at" TIMESTAMP(3),
    "return_reference" TEXT,
    "returned_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "extra_payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "extra_payments_order_id_idx" ON "extra_payments"("order_id");

-- CreateIndex
CREATE INDEX "extra_payments_reference_idx" ON "extra_payments"("reference");

-- AddForeignKey
ALTER TABLE "extra_payments" ADD CONSTRAINT "extra_payments_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Reports that staff have already answered belong to the first try. Without this, pressing "Done" again in an old
-- tab would look like another payment.
UPDATE "orders" SET "payment_attempt" = 2 WHERE "payment_reported_at" IS NOT NULL AND ("payment_not_found_at" IS NOT NULL OR "payment_status" = 'PAID');
