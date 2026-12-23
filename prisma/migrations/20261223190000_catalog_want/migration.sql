-- Scenes wanted from a catalog Whisparr doesn't know, searched by Find missing.
CREATE TABLE "CatalogWant" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "sceneId" TEXT NOT NULL,
    "otherIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "title" TEXT,
    "imageUrl" TEXT,
    "studioName" TEXT,
    "releaseDate" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CatalogWant_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CatalogWant_provider_sceneId_key" ON "CatalogWant"("provider", "sceneId");
CREATE INDEX "CatalogWant_createdAt_idx" ON "CatalogWant"("createdAt");

-- Which catalog a Find missing search was for, when not the instance's.
ALTER TABLE "FindMissingAttempt" ADD COLUMN "provider" TEXT;
