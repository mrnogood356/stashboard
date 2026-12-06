-- The release's size, kept with the download (Find missing adds up the space its grabs added).
ALTER TABLE "DownloadHandoff" ADD COLUMN "releaseSize" DOUBLE PRECISION;

-- Find missing's grabs so far: the size it noted when it sent each one.
UPDATE "DownloadHandoff" AS h
SET "releaseSize" = a."releaseSize"
FROM "FindMissingAttempt" AS a
WHERE a."handoffId" = h."id" AND a."releaseSize" IS NOT NULL AND h."releaseSize" IS NULL;
