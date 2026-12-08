-- WhatsApp Business Embedded Signup: the number a connected business account sends from.
ALTER TABLE "ChannelConnection" ADD COLUMN "phoneNumberId" TEXT;
ALTER TABLE "ChannelConnection" ADD COLUMN "displayPhoneNumber" TEXT;
ALTER TABLE "ChannelConnection" ADD COLUMN "verifiedName" TEXT;

-- The WhatsApp auto-reply bot's settings.
ALTER TABLE "Organisation" ADD COLUMN "whatsappBot" JSONB;
