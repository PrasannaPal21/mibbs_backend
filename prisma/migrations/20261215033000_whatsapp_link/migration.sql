-- Durable WhatsApp sender ↔ user binding. A sender id alone never authorizes access;
-- linking requires OTP / account verification via the bot flow.
CREATE TABLE "WhatsAppLink" (
    "id" TEXT NOT NULL,
    "waSenderId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "phoneE164" TEXT NOT NULL,
    "locale" "Locale" NOT NULL DEFAULT 'EN',
    "optedOutAt" TIMESTAMP(3),
    "verifiedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WhatsAppLink_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "WhatsAppLink_waSenderId_key" ON "WhatsAppLink"("waSenderId");
CREATE INDEX "WhatsAppLink_userId_idx" ON "WhatsAppLink"("userId");
CREATE INDEX "WhatsAppLink_phoneE164_idx" ON "WhatsAppLink"("phoneE164");

ALTER TABLE "WhatsAppLink" ADD CONSTRAINT "WhatsAppLink_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
