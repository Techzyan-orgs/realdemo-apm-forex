-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "orders" (
    "id" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "side" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "fulfilment" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "destination_country" TEXT,
    "mobile" TEXT NOT NULL,
    "travel_date" TIMESTAMP(3),
    "gross_inr" DECIMAL(65,30) NOT NULL,
    "service_charge_inr" DECIMAL(65,30) NOT NULL,
    "gst_taxable_value_inr" DECIMAL(65,30) NOT NULL,
    "gst_inr" DECIMAL(65,30) NOT NULL,
    "tcs_inr" DECIMAL(65,30) NOT NULL,
    "total_inr" DECIMAL(65,30) NOT NULL,
    "usd_equivalent" DECIMAL(65,30) NOT NULL,
    "quote_snapshot" JSONB NOT NULL,
    "settings_snapshot" JSONB NOT NULL,
    "payment_mode" TEXT,
    "payment_status" TEXT NOT NULL DEFAULT 'NOT_DUE',
    "payment_reference" TEXT,
    "payer_name" TEXT,
    "payer_account" TEXT,
    "payer_matches_applicant" BOOLEAN NOT NULL DEFAULT false,
    "paid_at" TIMESTAMP(3),
    "kyc_submitted_at" TIMESTAMP(3),
    "kyc_approved_at" TIMESTAMP(3),
    "dispatched_at" TIMESTAMP(3),
    "handed_over_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "courier_name" TEXT,
    "courier_awb" TEXT,
    "is_high_value" BOOLEAN NOT NULL DEFAULT false,
    "flags" JSONB NOT NULL,
    "pan" TEXT,
    "passport_number" TEXT,
    "customer_name" TEXT,
    "store_id" TEXT,
    "pickup_date" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_lines" (
    "id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "forex_amount" DECIMAL(65,30) NOT NULL,
    "rate" DECIMAL(65,30) NOT NULL,
    "inr_amount" DECIMAL(65,30) NOT NULL,
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "order_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kyc_records" (
    "id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'NOT_SUBMITTED',
    "entered_by" TEXT NOT NULL DEFAULT 'CUSTOMER',
    "full_name" TEXT,
    "date_of_birth" TIMESTAMP(3),
    "gender" TEXT,
    "nationality" TEXT,
    "residential_status" TEXT,
    "mobile" TEXT,
    "email" TEXT,
    "pan" TEXT,
    "passport_number" TEXT,
    "passport_issue_date" TIMESTAMP(3),
    "passport_expiry_date" TIMESTAMP(3),
    "passport_place_of_issue" TEXT,
    "address_line1" TEXT,
    "address_line2" TEXT,
    "city" TEXT,
    "state" TEXT,
    "pincode" TEXT,
    "address_differs_from_passport" BOOLEAN NOT NULL DEFAULT false,
    "destination_country" TEXT,
    "travel_date" TIMESTAMP(3),
    "return_date" TIMESTAMP(3),
    "ticket_pnr_or_number" TEXT,
    "visa_status" TEXT,
    "occupation" TEXT,
    "source_of_funds" TEXT,
    "prior_lrs_inr" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "funded_by_education_loan" BOOLEAN NOT NULL DEFAULT false,
    "payout_mode" TEXT,
    "payout_bank_account_name" TEXT,
    "payout_account_number" TEXT,
    "payout_ifsc" TEXT,
    "declaration_name" TEXT,
    "declaration_at" TIMESTAMP(3),
    "declaration_ip" TEXT,
    "declaration_user_agent" TEXT,
    "self_use_declared_at" TIMESTAMP(3),
    "privacy_consent_at" TIMESTAMP(3),
    "rejection_reason" TEXT,
    "originals_sighted" BOOLEAN NOT NULL DEFAULT false,
    "submitted_at" TIMESTAMP(3),
    "reviewed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "kyc_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kyc_documents" (
    "id" TEXT NOT NULL,
    "kyc_id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "original_filename" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "storage_key" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "superseded" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "kyc_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_events" (
    "id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "meta" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "order_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "gst_rate_percent" DECIMAL(65,30) NOT NULL DEFAULT 18,
    "gst_slabs" JSONB NOT NULL,
    "service_charge_type" TEXT NOT NULL DEFAULT 'FLAT',
    "service_charge_value" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "buy_margin_percent" DECIMAL(65,30) NOT NULL DEFAULT 1.5,
    "sell_margin_percent" DECIMAL(65,30) NOT NULL DEFAULT 1.5,
    "high_value_threshold_inr" DECIMAL(65,30) NOT NULL DEFAULT 200000,
    "tcs_threshold_inr" DECIMAL(65,30) NOT NULL DEFAULT 1000000,
    "tcs_rates" JSONB NOT NULL,
    "rates_updated_at" TIMESTAMP(3),
    "charges_updated_at" TIMESTAMP(3),
    "charges_updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "business_profile" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "rbi_licence_no" TEXT NOT NULL,
    "cin" TEXT NOT NULL,
    "gstin" TEXT NOT NULL,
    "updated_by" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "business_profile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "currencies" (
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "symbol" TEXT NOT NULL,
    "countries" JSONB NOT NULL,
    "image_path" TEXT NOT NULL,
    "ref_rate" DECIMAL(65,30) NOT NULL,
    "buy_rate" DECIMAL(65,30) NOT NULL,
    "sell_rate" DECIMAL(65,30) NOT NULL,
    "manual_override" BOOLEAN NOT NULL DEFAULT false,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "currencies_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "banners" (
    "id" TEXT NOT NULL,
    "image_path" TEXT NOT NULL,
    "alt" TEXT NOT NULL,
    "headline" TEXT,
    "subline" TEXT,
    "link_url" TEXT,
    "position" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "banners_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reviews" (
    "id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "external_id" TEXT,
    "author_name" TEXT NOT NULL,
    "author_photo_url" TEXT,
    "author_uri" TEXT,
    "rating" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "relative_time" TEXT NOT NULL,
    "published_at" TIMESTAMP(3),
    "visible" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "reviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "review_summary" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "rating" DECIMAL(65,30) NOT NULL,
    "total_ratings" INTEGER NOT NULL,
    "maps_uri" TEXT,
    "fetched_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "review_summary_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "callback_requests" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "mobile" TEXT NOT NULL,
    "preferred_time" TEXT,
    "note" TEXT,
    "source" TEXT NOT NULL DEFAULT 'CALLBACK',
    "handled" BOOLEAN NOT NULL DEFAULT false,
    "handled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "callback_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stores" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "phone" TEXT NOT NULL,
    "hours" TEXT NOT NULL,
    "maps_url" TEXT NOT NULL,
    "embed_url" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stores_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entity_id" TEXT NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "ip" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_sequences" (
    "day" TEXT NOT NULL,
    "value" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "order_sequences_pkey" PRIMARY KEY ("day")
);

-- CreateIndex
CREATE UNIQUE INDEX "orders_ref_key" ON "orders"("ref");

-- CreateIndex
CREATE INDEX "orders_status_idx" ON "orders"("status");

-- CreateIndex
CREATE INDEX "orders_created_at_idx" ON "orders"("created_at");

-- CreateIndex
CREATE INDEX "orders_mobile_idx" ON "orders"("mobile");

-- CreateIndex
CREATE INDEX "orders_pan_idx" ON "orders"("pan");

-- CreateIndex
CREATE INDEX "orders_passport_number_idx" ON "orders"("passport_number");

-- CreateIndex
CREATE INDEX "order_lines_order_id_idx" ON "order_lines"("order_id");

-- CreateIndex
CREATE UNIQUE INDEX "kyc_records_order_id_key" ON "kyc_records"("order_id");

-- CreateIndex
CREATE INDEX "kyc_documents_kyc_id_idx" ON "kyc_documents"("kyc_id");

-- CreateIndex
CREATE INDEX "order_events_order_id_idx" ON "order_events"("order_id");

-- CreateIndex
CREATE UNIQUE INDEX "reviews_external_id_key" ON "reviews"("external_id");

-- CreateIndex
CREATE INDEX "audit_logs_entity_entity_id_idx" ON "audit_logs"("entity", "entity_id");

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_lines" ADD CONSTRAINT "order_lines_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kyc_records" ADD CONSTRAINT "kyc_records_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kyc_documents" ADD CONSTRAINT "kyc_documents_kyc_id_fkey" FOREIGN KEY ("kyc_id") REFERENCES "kyc_records"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

