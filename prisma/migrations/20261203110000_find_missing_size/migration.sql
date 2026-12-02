-- Find missing: size limits for the release it takes, in GB.
ALTER TABLE "FindMissingSettings" ADD COLUMN "maxGb" DOUBLE PRECISION;
ALTER TABLE "FindMissingSettings" ADD COLUMN "minGb" DOUBLE PRECISION;
