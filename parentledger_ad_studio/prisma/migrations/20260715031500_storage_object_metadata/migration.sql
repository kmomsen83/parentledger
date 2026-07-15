-- AlterTable
ALTER TABLE "MediaAsset" ADD COLUMN IF NOT EXISTS "durationSeconds" DOUBLE PRECISION;
ALTER TABLE "MediaAsset" ADD COLUMN IF NOT EXISTS "objectPath" TEXT;
ALTER TABLE "MediaAsset" ADD COLUMN IF NOT EXISTS "storageProvider" "StorageProvider" NOT NULL DEFAULT 'LOCAL';
ALTER TABLE "MediaAsset" ADD COLUMN IF NOT EXISTS "bucketName" TEXT;

-- AlterTable
ALTER TABLE "VideoGenerationJob" ADD COLUMN IF NOT EXISTS "objectPath" TEXT;
ALTER TABLE "VideoGenerationJob" ADD COLUMN IF NOT EXISTS "storageProvider" "StorageProvider";
ALTER TABLE "VideoGenerationJob" ADD COLUMN IF NOT EXISTS "bucketName" TEXT;

-- AlterTable
ALTER TABLE "Voiceover" ADD COLUMN IF NOT EXISTS "objectPath" TEXT;
ALTER TABLE "Voiceover" ADD COLUMN IF NOT EXISTS "storageProvider" "StorageProvider" NOT NULL DEFAULT 'LOCAL';
ALTER TABLE "Voiceover" ADD COLUMN IF NOT EXISTS "bucketName" TEXT;
ALTER TABLE "Voiceover" ADD COLUMN IF NOT EXISTS "durationSeconds" DOUBLE PRECISION;
ALTER TABLE "Voiceover" ADD COLUMN IF NOT EXISTS "mimeType" TEXT NOT NULL DEFAULT 'audio/mpeg';
ALTER TABLE "Voiceover" ADD COLUMN IF NOT EXISTS "sizeBytes" INTEGER;

-- AlterTable
ALTER TABLE "RenderOutput" ADD COLUMN IF NOT EXISTS "objectPath" TEXT;
ALTER TABLE "RenderOutput" ADD COLUMN IF NOT EXISTS "storageProvider" "StorageProvider" NOT NULL DEFAULT 'LOCAL';
ALTER TABLE "RenderOutput" ADD COLUMN IF NOT EXISTS "bucketName" TEXT;
ALTER TABLE "RenderOutput" ADD COLUMN IF NOT EXISTS "sizeBytes" INTEGER;
ALTER TABLE "RenderOutput" ADD COLUMN IF NOT EXISTS "durationSeconds" DOUBLE PRECISION;

-- Backfill objectPath from storageKey where missing
UPDATE "MediaAsset" SET "objectPath" = "storageKey" WHERE "objectPath" IS NULL;
UPDATE "Voiceover" SET "objectPath" = "storageKey" WHERE "objectPath" IS NULL;
UPDATE "RenderOutput" SET "objectPath" = "storageKey" WHERE "objectPath" IS NULL;
UPDATE "VideoGenerationJob" SET "objectPath" = "storageKey" WHERE "objectPath" IS NULL AND "storageKey" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "MediaAsset_objectPath_idx" ON "MediaAsset"("objectPath");
