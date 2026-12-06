// The two image-model types that editorAiReview.ts reads, copied from Nodus
// Research's shared/types.ts (which describes the whole desktop app).
export type ImageProvider = 'google' | 'openai' | 'openrouter' | 'nodus' | 'codex';

export interface ImageModelInfo {
  provider: ImageProvider;
  id: string;
  name: string;
  /** Standard USD prices per one million tokens. Null means not published. */
  inputPriceUsdPerMillion: number | null;
  outputPriceUsdPerMillion: number | null;
  /** Direct per-generation price, only when published; compared within a provider. */
  imagePriceUsd: number | null;
  /** Provider-native pricing detail, e.g. resolution/quality or per-image variants. */
  imagePriceLabel: string | null;
  sourceUrl: string;
}
