-- Found matches you said were wrong, so they aren't offered for that scene again.
CREATE TABLE "DismissedMatch" (
    "sceneId" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DismissedMatch_pkey" PRIMARY KEY ("sceneId","candidateId")
);
