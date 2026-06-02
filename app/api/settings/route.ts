import { NextRequest, NextResponse } from "next/server";
import { config } from "@/lib/config";
import { loadSettings, saveSettings } from "@/lib/settings";

function mask(key: string): string {
  if (!key) return "";
  if (key.length <= 8) return "••••";
  return `${key.slice(0, 3)}••••${key.slice(-4)}`;
}

export async function GET() {
  const saved = loadSettings();
  return NextResponse.json({
    // booleans + masked previews (never expose full keys to the browser)
    openaiKeySet: Boolean(config.openaiApiKey),
    openaiKeyMasked: mask(config.openaiApiKey),
    anthropicKeySet: Boolean(config.anthropicApiKey),
    anthropicKeyMasked: mask(config.anthropicApiKey),
    geminiKeySet: Boolean(config.geminiApiKey),
    geminiKeyMasked: mask(config.geminiApiKey),
    sarvamKeySet: Boolean(config.sarvamApiKey),
    sarvamKeyMasked: mask(config.sarvamApiKey),
    // non-secret values can be shown
    openaiModel: config.openaiModel,
    anthropicModel: config.anthropicModel,
    geminiModel: config.geminiModel,
    sarvamSttModel: config.sarvamSttModel,
    sarvamTtsModel: config.sarvamTtsModel,
    sarvamLanguage: config.sarvamLanguage,
    companyName: config.companyName,
    companyDescription: config.companyDescription,
    enableVisuals: config.enableVisuals,
    openaiFromSettings: Boolean(saved.openaiApiKey),
    sarvamFromSettings: Boolean(saved.sarvamApiKey),
  });
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const patch: Record<string, string | boolean> = {};

  // Only update keys when a non-empty value is provided (so blanks don't wipe existing keys).
  const stringFields = [
    "openaiApiKey",
    "anthropicApiKey",
    "geminiApiKey",
    "sarvamApiKey",
    "openaiModel",
    "anthropicModel",
    "geminiModel",
    "sarvamSttModel",
    "sarvamTtsModel",
    "sarvamLanguage",
    "companyName",
    "companyDescription",
  ];

  for (const f of stringFields) {
    if (typeof body[f] === "string" && body[f].trim()) {
      patch[f] = body[f].trim();
    }
  }

  if (typeof body.enableVisuals === "boolean") {
    patch.enableVisuals = body.enableVisuals;
  }

  saveSettings(patch);
  return NextResponse.json({ ok: true });
}
