-- Browse and Library filters saved under a name.
CREATE TABLE "SavedFilter" (
    "id" TEXT NOT NULL,
    "page" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "query" JSONB NOT NULL,
    "position" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SavedFilter_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SavedFilter_page_name_key" ON "SavedFilter"("page", "name");

CREATE INDEX "SavedFilter_page_position_idx" ON "SavedFilter"("page", "position");
