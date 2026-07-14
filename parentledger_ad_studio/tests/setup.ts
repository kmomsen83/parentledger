import { config } from "dotenv";
config({ path: ".env" });

process.env.DATABASE_URL ??=
  "postgresql://adstudio:adstudio@localhost:5432/parentledger_ad_studio?schema=public";
process.env.AUTH_SECRET ??= "test-parentledger-ad-studio-secret-32chars";
process.env.APP_URL ??= "http://localhost:3000";
process.env.MOCK_AI ??= "true";
process.env.MOCK_TTS ??= "true";
process.env.MAX_UPLOAD_SIZE_MB ??= "50";
