-- CreateTable
CREATE TABLE "FindMissingSettings" (
    "key" TEXT NOT NULL DEFAULT 'GLOBAL',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "autoGrab" BOOLEAN NOT NULL DEFAULT false,
    "scenesPerHour" INTEGER NOT NULL DEFAULT 6,
    "maxOnTheWay" INTEGER NOT NULL DEFAULT 2,
    "activeFromHour" INTEGER,
    "activeToHour" INTEGER,
    "timeZone" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FindMissingSettings_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "FindMissingAttempt" (
    "sceneId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "detail" TEXT,
    "releaseTitle" TEXT,
    "releaseGuid" TEXT,
    "indexerId" INTEGER,
    "releaseSize" DOUBLE PRECISION,
    "handoffId" TEXT,
    "skippedTitles" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "misses" INTEGER NOT NULL DEFAULT 0,
    "searchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "retryAfter" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FindMissingAttempt_pkey" PRIMARY KEY ("sceneId")
);

-- CreateIndex
CREATE INDEX "FindMissingAttempt_retryAfter_idx" ON "FindMissingAttempt"("retryAfter");

-- CreateIndex
CREATE INDEX "FindMissingAttempt_outcome_idx" ON "FindMissingAttempt"("outcome");
