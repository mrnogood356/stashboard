-- Scenes Whisparr has but isn't monitoring: shown as such, never searched for.
ALTER TYPE "SceneLifecycle" ADD VALUE 'UNMONITORED';

ALTER TABLE "SceneIndex" ADD COLUMN "whisparrMonitored" BOOLEAN;
