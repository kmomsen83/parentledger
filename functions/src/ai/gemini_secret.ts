/**
 * Gemini API key for Google AI Studio (Generative Language API).
 * Bound to Cloud Functions via Secret Manager — required for 2nd gen runtimes
 * where functions.config() is unavailable.
 */
import { defineSecret } from "firebase-functions/params";

export const geminiApiKey = defineSecret("GEMINI_API_KEY");
