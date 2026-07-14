import { generateSecret, generateURI, verifySync } from "otplib";

export function generateTwoFactorSecret(): string {
  return generateSecret();
}

export function buildOtpauthUrl(email: string, secret: string): string {
  return generateURI({
    issuer: "ParentLedger Ad Studio",
    label: email,
    secret,
  });
}

export function verifyTwoFactorToken(secret: string, token: string): boolean {
  try {
    const result = verifySync({
      token: token.replace(/\s/g, ""),
      secret,
    });
    return Boolean(result?.valid);
  } catch {
    return false;
  }
}
