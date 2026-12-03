-- E13-46: an organisation's own retention periods for lead data, in days per kind.
ALTER TABLE "Organisation" ADD COLUMN "leadRetention" JSONB;
