import { loadSettings } from "./settings";

/**
 * Resolve a config value with priority:
 *   1. value saved via the in-app Settings page (data/settings.json)
 *   2. environment variable (.env.local)
 *   3. default
 */
function resolve(
  savedKey: keyof ReturnType<typeof loadSettings> | string,
  envKey: string,
  def = ""
): string {
  const saved = (loadSettings() as Record<string, string | undefined>)[savedKey];
  if (saved && saved.trim()) return saved.trim();
  const env = process.env[envKey];
  if (env && env.trim()) return env.trim();
  return def;
}

export const config = {
  get openaiApiKey() {
    return resolve("openaiApiKey", "OPENAI_API_KEY");
  },
  get openaiModel() {
    return resolve("openaiModel", "OPENAI_MODEL", "gpt-4o-mini");
  },
  get anthropicApiKey() {
    return resolve("anthropicApiKey", "ANTHROPIC_API_KEY");
  },
  get anthropicModel() {
    return resolve("anthropicModel", "ANTHROPIC_MODEL", "claude-3-5-sonnet-latest");
  },
  get geminiApiKey() {
    return resolve("geminiApiKey", "GEMINI_API_KEY");
  },
  get geminiModel() {
    return resolve("geminiModel", "GEMINI_MODEL", "gemini-1.5-flash");
  },
  get sarvamApiKey() {
    return resolve("sarvamApiKey", "SARVAM_API_KEY");
  },
  get sarvamSttModel() {
    return resolve("sarvamSttModel", "SARVAM_STT_MODEL", "saarika:v2.5");
  },
  get sarvamTtsModel() {
    return resolve("sarvamTtsModel", "SARVAM_TTS_MODEL", "bulbul:v3");
  },
  get sarvamLanguage() {
    return resolve("sarvamLanguage", "SARVAM_LANGUAGE", "hi-IN");
  },
  get enableVisuals(): boolean {
    const saved = loadSettings().enableVisuals;
    if (typeof saved === "boolean") return saved;
    const env = process.env.ENABLE_VISUALS;
    if (env) return env.toLowerCase() !== "false" && env !== "0";
    return true;
  },
  get companyName() {
    return resolve("companyName", "COMPANY_NAME", "FoundrOS");
  },
  get companyDescription() {
    return resolve(
      "companyDescription",
      "COMPANY_DESCRIPTION",
      "Child Digital Safety and wellbeing"
    );
  },
};

export const aiReady = () =>
  Boolean(config.openaiApiKey || config.anthropicApiKey || config.geminiApiKey);
export const voiceReady = () => Boolean(config.sarvamApiKey);

export function providerReady(provider: "openai" | "anthropic" | "gemini"): boolean {
  if (provider === "openai") return Boolean(config.openaiApiKey);
  if (provider === "anthropic") return Boolean(config.anthropicApiKey);
  return Boolean(config.geminiApiKey);
}

/** Pick the first configured provider, preferring the requested one. */
export function effectiveProvider(
  preferred: "openai" | "anthropic" | "gemini"
): "openai" | "anthropic" | "gemini" | null {
  if (providerReady(preferred)) return preferred;
  for (const p of ["openai", "anthropic", "gemini"] as const) {
    if (providerReady(p)) return p;
  }
  return null;
}
