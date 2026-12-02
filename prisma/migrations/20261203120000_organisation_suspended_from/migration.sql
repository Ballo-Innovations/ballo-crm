-- E12-14, platform admin console: remember what an organisation was when it was suspended, so
-- reactivating gives that status back (a trial stays a trial, an active one stays active).
-- Nullable with no default: existing organisations, including any already suspended by hand,
-- keep NULL, and one reactivated with NULL becomes ACTIVE.
ALTER TABLE "Organisation" ADD COLUMN "suspendedFrom" "OrganisationStatus";
