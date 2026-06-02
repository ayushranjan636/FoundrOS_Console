import fs from "fs";
import path from "path";

const DATA_DIR = path.join(process.cwd(), "data");
const SETTINGS_FILE = path.join(DATA_DIR, "settings.json");

export interface SavedSettings {
  openaiApiKey?: string;
  openaiModel?: string;
  anthropicApiKey?: string;
  anthropicModel?: string;
  geminiApiKey?: string;
  geminiModel?: string;
  sarvamApiKey?: string;
  sarvamSttModel?: string;
  sarvamTtsModel?: string;
  sarvamLanguage?: string;
  companyName?: string;
  companyDescription?: string;
  /** Generate visuals for posts (costs per image). Defaults to true. */
  enableVisuals?: boolean;
}

let cache: SavedSettings | null = null;

export function loadSettings(): SavedSettings {
  if (cache) return cache;
  try {
    if (fs.existsSync(SETTINGS_FILE)) {
      cache = JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8")) as SavedSettings;
      return cache;
    }
  } catch {
    /* fall through */
  }
  cache = {};
  return cache;
}

export function saveSettings(partial: SavedSettings): SavedSettings {
  const current = loadSettings();
  // Only overwrite keys that are explicitly provided (non-undefined).
  const next: SavedSettings = { ...current };
  for (const [k, v] of Object.entries(partial)) {
    if (v !== undefined && v !== null) {
      (next as Record<string, unknown>)[k] = typeof v === "string" ? v.trim() : v;
    }
  }
  cache = next;
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(next, null, 2), "utf8");
  } catch (err) {
    console.error("settings persist failed", err);
  }
  return next;
}
