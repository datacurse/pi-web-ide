export const DICTATION_COMPARISON_SECONDS = 60;
// Keep in step with the local speech-to-text service's file size limit.
export const DICTATION_MAX_BYTES = 25 * 1024 * 1024;

export type DictationVariant = {
  pauseMs: number;
  segments: number;
  elapsedMs: number;
  text: string;
};
