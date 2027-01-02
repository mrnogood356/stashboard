-- After you pick a match, send the scene's fingerprints to that stash-box.
ALTER TABLE "OrganizerSettings" ADD COLUMN "submitFingerprints" BOOLEAN NOT NULL DEFAULT false;
