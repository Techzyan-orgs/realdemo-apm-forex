-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "amount_paid_inr" DECIMAL(65,30),
ADD COLUMN     "refund_due_at" TIMESTAMP(3);
