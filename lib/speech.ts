/** Clean text so TTS reads Hindi clearly (no markdown/emojis clutter). */
export function prepareSpeechText(text: string): string {
  return text
    .replace(/[*_#`~[\]()]/g, "")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Detect Devanagari — force hi-IN for proper Hindi pronunciation. */
export function speechLanguageFor(text: string, fallback = "hi-IN"): string {
  if (/[\u0900-\u097F]/.test(text)) return "hi-IN";
  return fallback || "hi-IN";
}
