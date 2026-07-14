-- CreateEnum
CREATE TYPE "CampaignGoal" AS ENUM ('APP_DOWNLOADS', 'FREE_TRIAL_STARTS', 'FEATURE_AWARENESS', 'PROBLEM_AWARENESS', 'RETARGETING', 'ORGANIC_SOCIAL', 'APP_STORE_PROMO');

-- CreateEnum
CREATE TYPE "Platform" AS ENUM ('TIKTOK', 'INSTAGRAM_REELS', 'FACEBOOK_REELS', 'YOUTUBE_SHORTS', 'UNIVERSAL_VERTICAL');

-- CreateEnum
CREATE TYPE "CreativeFormat" AS ENUM ('REAL_USER_STORY', 'PROBLEM_SOLUTION', 'TEXT_MESSAGE_SCENARIO', 'SCREEN_RECORDING_WALKTHROUGH', 'WISH_I_HAD_THIS', 'THREE_REASONS', 'BEFORE_AFTER', 'PARENT_POV', 'ATTORNEY_POV', 'FEATURE_DEMONSTRATION', 'MYTH_VS_REALITY', 'COMMENT_REPLY', 'APP_DISCOVERY', 'QUIET_EMOTIONAL_STORY', 'DIRECT_RESPONSE');

-- CreateEnum
CREATE TYPE "Tone" AS ENUM ('AUTHENTIC', 'CALM', 'RELATABLE', 'FRUSTRATED_CONTROLLED', 'REASSURING', 'SERIOUS', 'EMOTIONAL', 'CONFIDENT', 'EDUCATIONAL', 'URGENT', 'LIGHT_HUMOR');

-- CreateEnum
CREATE TYPE "ProjectStatus" AS ENUM ('DRAFT', 'READY', 'RENDERING', 'COMPLETE', 'FAILED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "RenderJobStatus" AS ENUM ('QUEUED', 'PREPARING', 'RENDERING', 'UPLOADING', 'COMPLETED', 'FAILED', 'CANCELED');

-- CreateEnum
CREATE TYPE "SceneType" AS ENUM ('HOOK', 'SCREENSHOT', 'SCREEN_RECORDING', 'TEXT_MESSAGE', 'EXPENSE', 'RECEIPT', 'CALENDAR', 'FEATURE_CARD', 'TESTIMONIAL_STYLE', 'DISCLAIMER', 'CTA');

-- CreateEnum
CREATE TYPE "MediaCategory" AS ENUM ('APP_SCREENSHOTS', 'SCREEN_RECORDINGS', 'LOGOS', 'ICONS', 'BACKGROUNDS', 'RECEIPTS', 'CALENDAR', 'MESSAGES', 'EXPENSES', 'DOCUMENTS', 'EXCHANGE_CHECK_IN', 'OTHER');

-- CreateEnum
CREATE TYPE "CaptionStyle" AS ENUM ('CLEAN_WHITE', 'PARENTLEDGER_BLUE', 'BOLD_CREATOR', 'MINIMAL_LOWER_THIRD', 'HIGHLIGHTED_KEYWORDS', 'TEXT_MESSAGE_STYLE');

-- CreateEnum
CREATE TYPE "TransitionType" AS ENUM ('FADE', 'CUT', 'SLIDE', 'ZOOM', 'SOFT_DISSOLVE');

-- CreateEnum
CREATE TYPE "PublishingStatus" AS ENUM ('DRAFT', 'READY', 'MANUALLY_POSTED', 'SCHEDULED', 'FAILED');

-- CreateEnum
CREATE TYPE "ComplianceSeverity" AS ENUM ('BLOCKING', 'WARNING', 'SUGGESTION');

-- CreateEnum
CREATE TYPE "StorageProvider" AS ENUM ('LOCAL', 'SUPABASE');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT,
    "passwordHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BrandSettings" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "brandName" TEXT NOT NULL DEFAULT 'ParentLedger',
    "productDescription" TEXT NOT NULL DEFAULT 'Keep your co-parenting schedule, messages, expenses, documents, and important events organized in one place.',
    "website" TEXT NOT NULL DEFAULT 'https://parentledger.app',
    "appStoreUrl" TEXT NOT NULL DEFAULT 'https://apps.apple.com/app/parentledger',
    "googlePlayUrl" TEXT NOT NULL DEFAULT 'https://play.google.com/store/apps/details?id=com.parentledger.app',
    "primaryCta" TEXT NOT NULL DEFAULT 'Download ParentLedger on the App Store or Google Play.',
    "primaryColor" TEXT NOT NULL DEFAULT '#1B4F72',
    "secondaryColor" TEXT NOT NULL DEFAULT '#148F77',
    "accentColor" TEXT NOT NULL DEFAULT '#5DADE2',
    "fontFamily" TEXT NOT NULL DEFAULT 'Inter',
    "appIconAssetId" TEXT,
    "logoAssetId" TEXT,
    "defaultDisclaimer" TEXT NOT NULL DEFAULT 'ParentLedger helps organize information and is not a substitute for legal advice.',
    "defaultVoiceId" TEXT,
    "defaultDuration" INTEGER NOT NULL DEFAULT 15,
    "defaultPlatform" "Platform" NOT NULL DEFAULT 'UNIVERSAL_VERTICAL',
    "defaultCaptionStyle" "CaptionStyle" NOT NULL DEFAULT 'CLEAN_WHITE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BrandSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeatureFlag" (
    "id" TEXT NOT NULL,
    "brandSettingsId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FeatureFlag_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MediaAsset" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "originalName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "extension" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "durationMs" INTEGER,
    "storageKey" TEXT NOT NULL,
    "thumbnailKey" TEXT,
    "category" "MediaCategory" NOT NULL DEFAULT 'OTHER',
    "isBrandAsset" BOOLEAN NOT NULL DEFAULT false,
    "isFavorite" BOOLEAN NOT NULL DEFAULT false,
    "redacted" BOOLEAN NOT NULL DEFAULT false,
    "description" TEXT,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MediaAsset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MediaTag" (
    "id" TEXT NOT NULL,
    "mediaId" TEXT NOT NULL,
    "tag" TEXT NOT NULL,

    CONSTRAINT "MediaTag_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdProject" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "campaignGoal" "CampaignGoal" NOT NULL,
    "platform" "Platform" NOT NULL DEFAULT 'UNIVERSAL_VERTICAL',
    "durationSeconds" INTEGER NOT NULL DEFAULT 15,
    "audience" TEXT NOT NULL,
    "customAudience" TEXT,
    "painPoint" TEXT NOT NULL,
    "creativeFormat" "CreativeFormat" NOT NULL DEFAULT 'REAL_USER_STORY',
    "tone" "Tone" NOT NULL DEFAULT 'AUTHENTIC',
    "templateKey" TEXT NOT NULL DEFAULT 'real-user-story',
    "status" "ProjectStatus" NOT NULL DEFAULT 'DRAFT',
    "hook" TEXT,
    "voiceoverScript" TEXT,
    "onScreenCaptions" JSONB,
    "cta" TEXT,
    "socialCaption" TEXT,
    "hashtags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "selectedMediaIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "captionStyle" "CaptionStyle" NOT NULL DEFAULT 'CLEAN_WHITE',
    "captionPosition" TEXT NOT NULL DEFAULT 'bottom',
    "fontSize" INTEGER NOT NULL DEFAULT 48,
    "logoVisible" BOOLEAN NOT NULL DEFAULT true,
    "voiceVolume" DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    "musicVolume" DOUBLE PRECISION NOT NULL DEFAULT 0.15,
    "thumbnailKey" TEXT,
    "selectedConceptId" TEXT,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdProject_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdConcept" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "firstScreenHook" TEXT NOT NULL,
    "voiceoverScript" TEXT NOT NULL,
    "scenePlan" JSONB NOT NULL,
    "onScreenTextByScene" JSONB NOT NULL,
    "recommendedScreenshots" JSONB NOT NULL,
    "visualMovement" JSONB NOT NULL,
    "cta" TEXT NOT NULL,
    "socialCaption" TEXT NOT NULL,
    "hashtags" TEXT[],
    "estimatedSpokenDuration" DOUBLE PRECISION NOT NULL,
    "emotionalAngle" TEXT NOT NULL,
    "whyItMayPerform" TEXT NOT NULL,
    "complianceWarnings" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "selected" BOOLEAN NOT NULL DEFAULT false,
    "rawJson" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdConcept_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScriptVersion" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "hook" TEXT,
    "script" TEXT NOT NULL,
    "captions" JSONB,
    "cta" TEXT,
    "caption" TEXT,
    "hashtags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ScriptVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Scene" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "orderIndex" INTEGER NOT NULL,
    "type" "SceneType" NOT NULL,
    "startFrame" INTEGER NOT NULL DEFAULT 0,
    "durationFrames" INTEGER NOT NULL DEFAULT 90,
    "mediaAssetId" TEXT,
    "cropSettings" JSONB,
    "background" TEXT,
    "voiceoverPhrase" TEXT,
    "captionText" TEXT,
    "headline" TEXT,
    "supportingText" TEXT,
    "animation" TEXT,
    "transition" "TransitionType" NOT NULL DEFAULT 'FADE',
    "deviceFrame" BOOLEAN NOT NULL DEFAULT true,
    "logoVisible" BOOLEAN NOT NULL DEFAULT true,
    "disclaimer" TEXT,
    "cta" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Scene_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Voiceover" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "text" TEXT NOT NULL,
    "voiceId" TEXT NOT NULL,
    "modelId" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "durationMs" INTEGER NOT NULL,
    "estimatedCost" DOUBLE PRECISION,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "mock" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Voiceover_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CaptionSegment" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "orderIndex" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "startMs" INTEGER NOT NULL,
    "endMs" INTEGER NOT NULL,
    "emphasisWords" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CaptionSegment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RenderJob" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "status" "RenderJobStatus" NOT NULL DEFAULT 'QUEUED',
    "progress" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "errorMessage" TEXT,
    "compositionId" TEXT NOT NULL DEFAULT 'RealUserStory',
    "width" INTEGER NOT NULL DEFAULT 1080,
    "height" INTEGER NOT NULL DEFAULT 1920,
    "fps" INTEGER NOT NULL DEFAULT 30,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RenderJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RenderOutput" (
    "id" TEXT NOT NULL,
    "renderJobId" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "fileSize" INTEGER,
    "durationMs" INTEGER,
    "mimeType" TEXT NOT NULL DEFAULT 'video/mp4',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RenderOutput_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PromptVersion" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "content" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PromptVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AIUsageLog" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "projectId" TEXT,
    "operation" TEXT NOT NULL,
    "promptVersion" TEXT,
    "model" TEXT NOT NULL,
    "input" JSONB NOT NULL,
    "output" JSONB,
    "tokenUsage" JSONB,
    "estimatedCost" DOUBLE PRECISION,
    "errorState" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AIUsageLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PublishingRecord" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "platform" "Platform" NOT NULL,
    "caption" TEXT,
    "hashtags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "scheduledDate" TIMESTAMP(3),
    "status" "PublishingStatus" NOT NULL DEFAULT 'DRAFT',
    "externalPostId" TEXT,
    "postUrl" TEXT,
    "errorDetails" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PublishingRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "action" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entityId" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TemplateDefinition" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "compositionId" TEXT NOT NULL,
    "previewNotes" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TemplateDefinition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CaptionStyleDefinition" (
    "id" TEXT NOT NULL,
    "key" "CaptionStyle" NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "previewCss" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CaptionStyleDefinition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ComplianceRule" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "pattern" TEXT NOT NULL,
    "severity" "ComplianceSeverity" NOT NULL,
    "message" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ComplianceRule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "BrandSettings_userId_key" ON "BrandSettings"("userId");

-- CreateIndex
CREATE INDEX "FeatureFlag_brandSettingsId_idx" ON "FeatureFlag"("brandSettingsId");

-- CreateIndex
CREATE UNIQUE INDEX "FeatureFlag_brandSettingsId_key_key" ON "FeatureFlag"("brandSettingsId", "key");

-- CreateIndex
CREATE INDEX "MediaAsset_userId_category_idx" ON "MediaAsset"("userId", "category");

-- CreateIndex
CREATE INDEX "MediaAsset_userId_deletedAt_idx" ON "MediaAsset"("userId", "deletedAt");

-- CreateIndex
CREATE INDEX "MediaAsset_isBrandAsset_idx" ON "MediaAsset"("isBrandAsset");

-- CreateIndex
CREATE INDEX "MediaTag_tag_idx" ON "MediaTag"("tag");

-- CreateIndex
CREATE UNIQUE INDEX "MediaTag_mediaId_tag_key" ON "MediaTag"("mediaId", "tag");

-- CreateIndex
CREATE INDEX "AdProject_userId_status_idx" ON "AdProject"("userId", "status");

-- CreateIndex
CREATE INDEX "AdProject_userId_deletedAt_idx" ON "AdProject"("userId", "deletedAt");

-- CreateIndex
CREATE INDEX "AdProject_updatedAt_idx" ON "AdProject"("updatedAt");

-- CreateIndex
CREATE INDEX "AdConcept_projectId_idx" ON "AdConcept"("projectId");

-- CreateIndex
CREATE INDEX "ScriptVersion_projectId_createdAt_idx" ON "ScriptVersion"("projectId", "createdAt");

-- CreateIndex
CREATE INDEX "Scene_projectId_orderIndex_idx" ON "Scene"("projectId", "orderIndex");

-- CreateIndex
CREATE INDEX "Voiceover_projectId_isActive_idx" ON "Voiceover"("projectId", "isActive");

-- CreateIndex
CREATE INDEX "CaptionSegment_projectId_orderIndex_idx" ON "CaptionSegment"("projectId", "orderIndex");

-- CreateIndex
CREATE INDEX "RenderJob_status_createdAt_idx" ON "RenderJob"("status", "createdAt");

-- CreateIndex
CREATE INDEX "RenderJob_projectId_idx" ON "RenderJob"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "RenderOutput_renderJobId_key" ON "RenderOutput"("renderJobId");

-- CreateIndex
CREATE INDEX "PromptVersion_key_active_idx" ON "PromptVersion"("key", "active");

-- CreateIndex
CREATE UNIQUE INDEX "PromptVersion_key_version_key" ON "PromptVersion"("key", "version");

-- CreateIndex
CREATE INDEX "AIUsageLog_userId_createdAt_idx" ON "AIUsageLog"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "AIUsageLog_operation_idx" ON "AIUsageLog"("operation");

-- CreateIndex
CREATE INDEX "PublishingRecord_projectId_idx" ON "PublishingRecord"("projectId");

-- CreateIndex
CREATE INDEX "PublishingRecord_userId_status_idx" ON "PublishingRecord"("userId", "status");

-- CreateIndex
CREATE INDEX "AuditLog_userId_createdAt_idx" ON "AuditLog"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_entity_entityId_idx" ON "AuditLog"("entity", "entityId");

-- CreateIndex
CREATE UNIQUE INDEX "TemplateDefinition_key_key" ON "TemplateDefinition"("key");

-- CreateIndex
CREATE UNIQUE INDEX "CaptionStyleDefinition_key_key" ON "CaptionStyleDefinition"("key");

-- CreateIndex
CREATE UNIQUE INDEX "ComplianceRule_key_key" ON "ComplianceRule"("key");

-- AddForeignKey
ALTER TABLE "BrandSettings" ADD CONSTRAINT "BrandSettings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeatureFlag" ADD CONSTRAINT "FeatureFlag_brandSettingsId_fkey" FOREIGN KEY ("brandSettingsId") REFERENCES "BrandSettings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaAsset" ADD CONSTRAINT "MediaAsset_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaTag" ADD CONSTRAINT "MediaTag_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "MediaAsset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdProject" ADD CONSTRAINT "AdProject_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdConcept" ADD CONSTRAINT "AdConcept_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "AdProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScriptVersion" ADD CONSTRAINT "ScriptVersion_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "AdProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Scene" ADD CONSTRAINT "Scene_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "AdProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Scene" ADD CONSTRAINT "Scene_mediaAssetId_fkey" FOREIGN KEY ("mediaAssetId") REFERENCES "MediaAsset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Voiceover" ADD CONSTRAINT "Voiceover_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "AdProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Voiceover" ADD CONSTRAINT "Voiceover_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CaptionSegment" ADD CONSTRAINT "CaptionSegment_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "AdProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RenderJob" ADD CONSTRAINT "RenderJob_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "AdProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RenderJob" ADD CONSTRAINT "RenderJob_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RenderOutput" ADD CONSTRAINT "RenderOutput_renderJobId_fkey" FOREIGN KEY ("renderJobId") REFERENCES "RenderJob"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AIUsageLog" ADD CONSTRAINT "AIUsageLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PublishingRecord" ADD CONSTRAINT "PublishingRecord_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "AdProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PublishingRecord" ADD CONSTRAINT "PublishingRecord_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
