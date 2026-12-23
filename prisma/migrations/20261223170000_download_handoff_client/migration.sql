-- The download client each download was sent to (all SABnzbd until now).
ALTER TABLE "DownloadHandoff" ADD COLUMN "client" TEXT NOT NULL DEFAULT 'SABNZBD';
