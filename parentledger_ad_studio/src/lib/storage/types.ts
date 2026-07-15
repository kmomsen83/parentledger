export type StorageProviderName = "local" | "supabase";

export type FileMetadata = {
  objectPath: string;
  bucketName: string;
  mimeType?: string;
  sizeBytes?: number;
  lastModified?: Date;
  exists: boolean;
};

export type UploadResult = {
  storageProvider: StorageProviderName;
  bucketName: string;
  objectPath: string;
  mimeType: string;
  sizeBytes: number;
  /** @deprecated Use objectPath — kept for existing DB column `storageKey`. */
  storageKey: string;
};

export interface StorageProvider {
  readonly name: StorageProviderName;
  readonly bucketName: string;

  uploadFile(
    objectPath: string,
    data: Buffer,
    contentType: string,
  ): Promise<UploadResult>;

  downloadFile(objectPath: string): Promise<Buffer>;

  deleteFile(objectPath: string): Promise<void>;

  createSignedDownloadUrl(
    objectPath: string,
    expiresInSeconds?: number,
  ): Promise<string>;

  fileExists(objectPath: string): Promise<boolean>;

  getFileMetadata(objectPath: string): Promise<FileMetadata>;

  /** @deprecated Prefer uploadFile */
  putObject(key: string, data: Buffer, contentType: string): Promise<{ storageKey: string; absolutePath?: string }>;
  /** @deprecated Prefer downloadFile */
  getObject(key: string): Promise<Buffer>;
  /** @deprecated Prefer deleteFile */
  deleteObject(key: string): Promise<void>;
  /** @deprecated Prefer createSignedDownloadUrl */
  getSignedUrl(key: string, expiresInSeconds?: number): Promise<string>;
}
