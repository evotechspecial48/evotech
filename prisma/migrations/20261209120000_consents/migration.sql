-- Факты согласий пользователей (152-ФЗ, 63-ФЗ, оферта)
CREATE TABLE "Consent" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "userId" TEXT,
    "leadId" TEXT,
    "contractId" TEXT,
    "ip" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Consent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Consent_userId_idx" ON "Consent"("userId");
