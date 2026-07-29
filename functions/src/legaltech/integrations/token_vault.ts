/**
 * Encrypted-at-rest token vault abstraction (Phase 7).
 *
 * Tokens are never returned to clients. When
 * LEGAL_INTEGRATION_TOKEN_KEK is missing, the vault is disabled and
 * store/load operations fail closed.
 */

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "crypto";

import {
  EncryptedTokenBlob,
  OAuthTokenSet,
} from "./integration_models";

export const TOKEN_VAULT_KEY_ENV = "LEGAL_INTEGRATION_TOKEN_KEK";
export const TOKEN_VAULT_KEY_VERSION_ENV = "LEGAL_INTEGRATION_TOKEN_KEK_VERSION";

export interface TokenVault {
  readonly configured: boolean;
  encrypt(tokens: OAuthTokenSet): EncryptedTokenBlob;
  decrypt(blob: EncryptedTokenBlob): OAuthTokenSet;
}

function deriveKeyMaterial(rawKek: string): Buffer {
  // Accept raw 32-byte base64 or arbitrary passphrase (hashed).
  const trimmed = rawKek.trim();
  try {
    const b64 = Buffer.from(trimmed, "base64");
    if (b64.length === 32) return b64;
  } catch {
    // fall through
  }
  return createHash("sha256").update(trimmed, "utf8").digest();
}

export class AesGcmTokenVault implements TokenVault {
  readonly configured: boolean;
  private readonly key: Buffer | null;
  private readonly keyVersion: string;

  constructor(opts?: { kek?: string | null; keyVersion?: string | null }) {
    const kek = String(
      opts?.kek ?? process.env[TOKEN_VAULT_KEY_ENV] ?? ""
    ).trim();
    this.keyVersion = String(
      opts?.keyVersion ?? process.env[TOKEN_VAULT_KEY_VERSION_ENV] ?? "v1"
    ).trim() || "v1";
    if (!kek) {
      this.configured = false;
      this.key = null;
      return;
    }
    this.configured = true;
    this.key = deriveKeyMaterial(kek);
  }

  encrypt(tokens: OAuthTokenSet): EncryptedTokenBlob {
    if (!this.configured || !this.key) {
      throw new Error("Token vault is not configured.");
    }
    const access = String(tokens.accessToken ?? "").trim();
    if (!access) throw new Error("accessToken is required.");
    const payload = JSON.stringify({
      accessToken: access,
      refreshToken: tokens.refreshToken ?? null,
      expiresAtMs: tokens.expiresAtMs ?? null,
      tokenType: tokens.tokenType ?? "Bearer",
      scopes: Array.isArray(tokens.scopes) ? tokens.scopes : [],
    });
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    const ciphertext = Buffer.concat([
      cipher.update(payload, "utf8"),
      cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();
    return {
      ciphertextB64: ciphertext.toString("base64"),
      ivB64: iv.toString("base64"),
      authTagB64: authTag.toString("base64"),
      keyVersion: this.keyVersion,
      algorithm: "aes-256-gcm",
      updatedAtMs: Date.now(),
    };
  }

  decrypt(blob: EncryptedTokenBlob): OAuthTokenSet {
    if (!this.configured || !this.key) {
      throw new Error("Token vault is not configured.");
    }
    if (!blob || blob.algorithm !== "aes-256-gcm") {
      throw new Error("Unsupported token blob.");
    }
    const iv = Buffer.from(blob.ivB64, "base64");
    const ciphertext = Buffer.from(blob.ciphertextB64, "base64");
    const authTag = Buffer.from(blob.authTagB64, "base64");
    const decipher = createDecipheriv("aes-256-gcm", this.key, iv);
    decipher.setAuthTag(authTag);
    const plain = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString("utf8");
    const parsed = JSON.parse(plain) as Record<string, unknown>;
    return {
      accessToken: String(parsed["accessToken"] ?? ""),
      refreshToken:
        parsed["refreshToken"] == null
          ? null
          : String(parsed["refreshToken"]),
      expiresAtMs:
        typeof parsed["expiresAtMs"] === "number"
          ? parsed["expiresAtMs"]
          : null,
      tokenType: String(parsed["tokenType"] ?? "Bearer"),
      scopes: Array.isArray(parsed["scopes"])
        ? parsed["scopes"].map((s) => String(s))
        : [],
    };
  }
}

/** Fail-closed vault used when KEK is absent. */
export class DisabledTokenVault implements TokenVault {
  readonly configured = false;

  encrypt(_tokens: OAuthTokenSet): EncryptedTokenBlob {
    throw new Error("Token vault is not configured.");
  }

  decrypt(_blob: EncryptedTokenBlob): OAuthTokenSet {
    throw new Error("Token vault is not configured.");
  }
}

export function createTokenVaultFromEnv(): TokenVault {
  const kek = String(process.env[TOKEN_VAULT_KEY_ENV] ?? "").trim();
  if (!kek) return new DisabledTokenVault();
  return new AesGcmTokenVault();
}
