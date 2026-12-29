-- Find missing: which releases it takes by the scene's Whisparr quality profile.
ALTER TABLE "FindMissingSettings" ADD COLUMN "quality" TEXT NOT NULL DEFAULT 'any';

-- Scenes grabbed below their profile's cutoff, for Better copies to upgrade.
CREATE TABLE "QualityUpgrade" (
    "sceneId" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "QualityUpgrade_pkey" PRIMARY KEY ("sceneId")
);

-- A replacement's own target, when Find missing asked for the upgrade.
ALTER TABLE "DownloadHandoff" ADD COLUMN "upgradeTo" TEXT;
