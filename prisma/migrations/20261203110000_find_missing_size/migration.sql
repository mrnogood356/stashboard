-- Find missing: size limits for the release it takes, in GB per hour.
ALTER TABLE "FindMissingSettings" ADD COLUMN "maxGbPerHour" DOUBLE PRECISION;
ALTER TABLE "FindMissingSettings" ADD COLUMN "minGbPerHour" DOUBLE PRECISION;
