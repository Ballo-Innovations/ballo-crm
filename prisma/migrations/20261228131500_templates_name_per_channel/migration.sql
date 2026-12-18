-- Template names are unique per channel, not across the organisation, so the channel no longer
-- has to be typed into the name ("First hello" can be an SMS and a WhatsApp template). Every
-- existing row stays valid: names that were unique across the organisation are unique per channel.

-- DropIndex
DROP INDEX "MessageTemplate_organisationId_name_key";

-- CreateIndex
CREATE UNIQUE INDEX "MessageTemplate_organisationId_channel_name_key" ON "MessageTemplate"("organisationId", "channel", "name");
