-- Whether a download is the scene it was grabbed for, checked before linking.
ALTER TABLE "DownloadHandoff" ADD COLUMN "verdict" TEXT;
ALTER TABLE "DownloadHandoff" ADD COLUMN "verdictDetail" TEXT;
ALTER TABLE "DownloadHandoff" ADD COLUMN "actualSceneId" TEXT;
ALTER TABLE "DownloadHandoff" ADD COLUMN "actualTitle" TEXT;
ALTER TABLE "DownloadHandoff" ADD COLUMN "reviewedAt" TIMESTAMP(3);
