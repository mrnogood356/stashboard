-- The Whisparr quality profile a request starts from (issue #194).
CREATE TABLE "RequestSettings" (
    "key" TEXT NOT NULL DEFAULT 'GLOBAL',
    "defaultQualityProfileId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RequestSettings_pkey" PRIMARY KEY ("key")
);
