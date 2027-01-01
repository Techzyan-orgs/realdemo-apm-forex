-- AlterTable
ALTER TABLE "settings" ALTER COLUMN "gst_rate_percent" SET DEFAULT 0.18;

-- The rate is now a percent of the currency amount (0.18), no longer of its 1% taxable value (18).
-- A row that already holds 0.18 stays as it is.
UPDATE "settings" SET "gst_rate_percent" = "gst_rate_percent" / 100 WHERE "gst_rate_percent" > 1;
