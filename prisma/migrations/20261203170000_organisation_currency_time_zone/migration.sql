-- E12-16: each organisation's currency (ISO 4217) and time zone (IANA). Existing organisations
-- keep what they had: Zambian kwacha and Africa/Lusaka. No amount changes.
ALTER TABLE "Organisation" ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'ZMW';
ALTER TABLE "Organisation" ADD COLUMN "timeZone" TEXT NOT NULL DEFAULT 'Africa/Lusaka';
