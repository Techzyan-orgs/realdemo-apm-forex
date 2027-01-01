-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "payment_not_found_at" TIMESTAMP(3),
ADD COLUMN     "payment_not_found_reason" TEXT,
ADD COLUMN     "payment_report_name" TEXT,
ADD COLUMN     "payment_report_ref" TEXT,
ADD COLUMN     "payment_reported_at" TIMESTAMP(3),
ADD COLUMN     "payment_reported_inr" DECIMAL(65,30);
