export const QUICK_START_CAMPAIGNS = [
  { id: "missed-schedule", title: "Missed Schedule Change", painPoint: "Confusing schedule changes", icon: "CalendarClock" },
  { id: "unpaid-expense", title: "Unpaid Child Expense", painPoint: "Unpaid shared expenses", icon: "Receipt" },
  { id: "never-said-that", title: "“I Never Said That”", painPoint: "Arguments buried in text messages", icon: "MessageSquareWarning" },
  { id: "custody-confusion", title: "Custody Calendar Confusion", painPoint: "Shared custody calendar", icon: "CalendarDays" },
  { id: "documenting-exchanges", title: "Documenting Exchanges", painPoint: "Documenting pickup and drop-off", icon: "MapPin" },
  { id: "court-records", title: "Keeping Court Records Organized", painPoint: "Preparing records for an attorney", icon: "FolderOpen" },
  { id: "message-conflict", title: "Message Conflict", painPoint: "Arguments buried in text messages", icon: "MessagesSquare" },
  { id: "attorney-export", title: "Attorney-Ready Export", painPoint: "Court export", icon: "FileDown" },
  { id: "new-feature", title: "New ParentLedger Feature", painPoint: "Custom pain point", icon: "Sparkles" },
  { id: "general-intro", title: "General App Introduction", painPoint: "I needed one place for all of it", icon: "AppWindow" },
] as const;

export const CAMPAIGN_GOALS = [
  { value: "APP_DOWNLOADS", label: "App downloads" },
  { value: "FREE_TRIAL_STARTS", label: "Free-trial starts" },
  { value: "FEATURE_AWARENESS", label: "Feature awareness" },
  { value: "PROBLEM_AWARENESS", label: "Problem awareness" },
  { value: "RETARGETING", label: "Retargeting" },
  { value: "ORGANIC_SOCIAL", label: "Organic social post" },
  { value: "APP_STORE_PROMO", label: "App Store or Google Play promotion" },
] as const;

export const PLATFORMS = [
  { value: "TIKTOK", label: "TikTok" },
  { value: "INSTAGRAM_REELS", label: "Instagram Reels" },
  { value: "FACEBOOK_REELS", label: "Facebook Reels" },
  { value: "YOUTUBE_SHORTS", label: "YouTube Shorts" },
  { value: "UNIVERSAL_VERTICAL", label: "Universal vertical video" },
] as const;

export const AD_LENGTHS = [10, 15, 20, 30] as const;

export const AUDIENCE_PRESETS = [
  "Newly separated parents",
  "Divorced co-parents",
  "High-conflict co-parents",
  "Parents tracking shared expenses",
  "Parents preparing court documentation",
  "Parents using a custody schedule",
  "Parents working with an attorney",
  "General co-parenting audience",
] as const;

export const PAIN_POINTS = [
  "“We agreed on a day, but now they deny it.”",
  "Missed custody exchanges",
  "Confusing schedule changes",
  "Unpaid shared expenses",
  "Lost receipts",
  "Arguments buried in text messages",
  "No organized legal timeline",
  "Documenting pickup and drop-off",
  "Preparing records for an attorney",
  "Keeping conversations child-focused",
  "Shared custody calendar",
  "Expense tracking",
  "Receipt uploads",
  "Exchange check-in",
  "Document storage",
  "Legal narrative generation",
  "Court export",
  "Attorney dashboard",
  "Custom pain point",
] as const;

export const CREATIVE_FORMATS = [
  { value: "REAL_USER_STORY", label: "Real User Story" },
  { value: "PROBLEM_SOLUTION", label: "Problem → Solution" },
  { value: "TEXT_MESSAGE_SCENARIO", label: "Text Message Scenario" },
  { value: "SCREEN_RECORDING_WALKTHROUGH", label: "Screen Recording Walkthrough" },
  { value: "WISH_I_HAD_THIS", label: "“I Wish I Had This Earlier”" },
  { value: "THREE_REASONS", label: "Three Reasons" },
  { value: "BEFORE_AFTER", label: "Before ParentLedger / After ParentLedger" },
  { value: "PARENT_POV", label: "Parent POV" },
  { value: "ATTORNEY_POV", label: "Attorney POV" },
  { value: "FEATURE_DEMONSTRATION", label: "Feature Demonstration" },
  { value: "MYTH_VS_REALITY", label: "Myth vs. Reality" },
  { value: "COMMENT_REPLY", label: "Comment Reply" },
  { value: "APP_DISCOVERY", label: "App Discovery" },
  { value: "QUIET_EMOTIONAL_STORY", label: "Quiet Emotional Story" },
  { value: "DIRECT_RESPONSE", label: "Direct Response Ad" },
] as const;

export const TONES = [
  { value: "AUTHENTIC", label: "Authentic" },
  { value: "CALM", label: "Calm" },
  { value: "RELATABLE", label: "Relatable" },
  { value: "FRUSTRATED_CONTROLLED", label: "Frustrated but controlled" },
  { value: "REASSURING", label: "Reassuring" },
  { value: "SERIOUS", label: "Serious" },
  { value: "EMOTIONAL", label: "Emotional" },
  { value: "CONFIDENT", label: "Confident" },
  { value: "EDUCATIONAL", label: "Educational" },
  { value: "URGENT", label: "Urgent" },
  { value: "LIGHT_HUMOR", label: "Light humor" },
] as const;

export const DEFAULT_FEATURES = [
  { key: "messaging", label: "Messaging" },
  { key: "custody_calendar", label: "Custody calendar" },
  { key: "expenses", label: "Expenses" },
  { key: "receipt_uploads", label: "Receipt uploads" },
  { key: "documents", label: "Documents" },
  { key: "exchange_check_in", label: "Exchange check-in" },
  { key: "legal_narrative", label: "Legal narrative" },
  { key: "court_export", label: "Court export" },
  { key: "attorney_dashboard", label: "Attorney dashboard" },
  { key: "proposals", label: "Proposals" },
] as const;

export const TEMPLATE_DEFS = [
  {
    key: "real-user-story",
    name: "Real User Story",
    compositionId: "RealUserStory",
    description: "Large hook, phone-framed screenshots, timed captions, soft CTA.",
  },
  {
    key: "message-conflict",
    name: "Message Conflict",
    compositionId: "MessageConflict",
    description: "Generic text bubbles into organized ParentLedger messaging.",
  },
  {
    key: "expense-receipt",
    name: "Expense and Receipt",
    compositionId: "ExpenseReceipt",
    description: "Receipt problem into tracked shared expense.",
  },
  {
    key: "custody-calendar",
    name: "Custody Calendar",
    compositionId: "CustodyCalendar",
    description: "Calendar confusion into organized custody blocks.",
  },
  {
    key: "legal-organization",
    name: "Legal Organization",
    compositionId: "LegalOrganization",
    description: "Scattered records into one organized interface with disclaimer.",
  },
  {
    key: "feature-montage",
    name: "Fast Feature Montage",
    compositionId: "FeatureMontage",
    description: "Rapid overview of calendar, messages, expenses, documents, check-in.",
  },
] as const;

export function templateKeyForFormat(format: string): string {
  switch (format) {
    case "TEXT_MESSAGE_SCENARIO":
      return "message-conflict";
    case "FEATURE_DEMONSTRATION":
      return "feature-montage";
    case "ATTORNEY_POV":
      return "legal-organization";
    default:
      if (/expense|receipt/i.test(format)) return "expense-receipt";
      if (/calendar/i.test(format)) return "custody-calendar";
      return "real-user-story";
  }
}
