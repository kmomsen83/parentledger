export interface TTSGenerateInput {
  text: string;
  voiceId: string;
  modelId: string;
  stability?: number;
  similarity?: number;
  style?: number;
  speakerBoost?: boolean;
}

export interface TTSGenerateResult {
  audioBuffer: Buffer;
  durationMs: number;
  mock: boolean;
  estimatedCost?: number;
  contentType: string;
}

export interface TTSProvider {
  generate(input: TTSGenerateInput): Promise<TTSGenerateResult>;
  listVoices(): Promise<Array<{ id: string; name: string; previewUrl?: string }>>;
}
