export {
  CANONICALIZATION_VERSION,
  INTEGRITY_EVENT_SCHEMA_VERSION,
  INTEGRITY_CHECKPOINT_SCHEMA_VERSION,
  EVIDENCE_MANIFEST_SCHEMA_VERSION,
  canonicalize,
  canonicalJson,
  sha256Hex,
  sha256Prefixed,
  hashCanonicalPayload,
  merkleRootHex,
  merkleRootPrefixed,
} from "./canonicalize";

export {
  computeIntegrityEventHash,
  verifyIntegrityEventRows,
  merkleRootForEventHashes,
  type IntegrityEventSealFields,
  type IntegrityChainVerifyResult,
} from "./integrity_chain";

export {
  integritySigningKey,
  INTEGRITY_SIGNING_KEY_VERSION,
  INTEGRITY_SIGNATURE_ALGORITHM,
  buildCheckpointSigningPayload,
  signCheckpointHmac,
  verifyCheckpointHmac,
} from "./signing";

export {
  verifyCaseEvidenceIntegrity,
  createEvidenceIntegritySnapshot,
  createIntegrityCheckpoint,
  verifyIntegrityCheckpoint,
  generateEvidenceManifest,
} from "./integrity_callables";
