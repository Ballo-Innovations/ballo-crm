-- A person in a campaign may get a message written for them (Brutus, compose step).
ALTER TABLE "CampaignSend" ADD COLUMN "subject" TEXT, ADD COLUMN "body" TEXT;
