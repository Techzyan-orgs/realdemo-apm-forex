-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "refund_reference" TEXT,
ADD COLUMN     "refund_sent_at" TIMESTAMP(3),
ADD COLUMN     "refund_sent_by" TEXT,
ADD COLUMN     "refund_sent_inr" DECIMAL(65,30);
