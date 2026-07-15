import { AppError } from "@/lib/api";

export class StorageError extends AppError {
  constructor(message: string, code: string, status = 500) {
    super(message, status, code);
    this.name = "StorageError";
  }
}

export const STORAGE_ERROR_CODES = {
  STORAGE_NOT_CONFIGURED: "STORAGE_NOT_CONFIGURED",
  STORAGE_BUCKET_NOT_FOUND: "STORAGE_BUCKET_NOT_FOUND",
  STORAGE_UPLOAD_FAILED: "STORAGE_UPLOAD_FAILED",
  STORAGE_DOWNLOAD_FAILED: "STORAGE_DOWNLOAD_FAILED",
  STORAGE_SIGNED_URL_FAILED: "STORAGE_SIGNED_URL_FAILED",
  STORAGE_DELETE_FAILED: "STORAGE_DELETE_FAILED",
  STORAGE_LOCAL_FORBIDDEN: "STORAGE_LOCAL_FORBIDDEN",
} as const;
