-- AlterTable
ALTER TABLE "kyc_documents" ADD COLUMN     "reused_from_id" TEXT;

-- AlterTable
ALTER TABLE "kyc_records" ADD COLUMN     "saved_from_order_id" TEXT;

-- AddForeignKey
ALTER TABLE "kyc_records" ADD CONSTRAINT "kyc_records_saved_from_order_id_fkey" FOREIGN KEY ("saved_from_order_id") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kyc_documents" ADD CONSTRAINT "kyc_documents_reused_from_id_fkey" FOREIGN KEY ("reused_from_id") REFERENCES "kyc_documents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

