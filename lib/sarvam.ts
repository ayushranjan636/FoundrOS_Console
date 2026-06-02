import { config } from "./config";
import { prepareSpeechText, speechLanguageFor } from "./speech";

const BASE = "https://api.sarvam.ai";

/** Transcribe a user's spoken audio to text using Sarvam Speech-to-Text. */
export async function speechToText(audio: File): Promise<string> {
  if (!config.sarvamApiKey) {
    throw new Error("SARVAM_API_KEY is not set.");
  }

  const form = new FormData();
  form.append("file", audio, audio.name || "speech.webm");
  form.append("model", config.sarvamSttModel);
  // hi-IN gives best Hindi transcription for our fully-Hindi app.
  form.append("language_code", "hi-IN");

  const res = await fetch(`${BASE}/speech-to-text`, {
    method: "POST",
    headers: { "api-subscription-key": config.sarvamApiKey },
    body: form,
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => res.statusText);
    throw new Error(`Sarvam STT failed (${res.status}): ${detail}`);
  }

  const data = (await res.json()) as { transcript?: string };
  return (data.transcript || "").trim();
}

/**
 * Convert text to speech with Sarvam TTS.
 * Uses bulbul:v3 + hi-IN + Hindi-native speakers for natural pronunciation.
 */
export async function textToSpeech(
  text: string,
  speaker: string
): Promise<string | null> {
  if (!config.sarvamApiKey) return null;

  const clean = prepareSpeechText(text);
  if (!clean) return null;

  const model = config.sarvamTtsModel.includes("bulbul")
    ? config.sarvamTtsModel
    : "bulbul:v3";
  const lang = speechLanguageFor(clean, "hi-IN");
  const maxLen = model.includes("v3") ? 2500 : 1400;

  const body: Record<string, unknown> = {
    text: clean.slice(0, maxLen),
    target_language_code: lang,
    model,
    speaker: speaker.toLowerCase(),
  };

  // v3 tuning — slightly slower pace = clearer Hindi pronunciation.
  if (model.includes("v3")) {
    body.pace = 0.95;
    body.speech_sample_rate = "24000";
  }

  try {
    const res = await fetch(`${BASE}/text-to-speech`, {
      method: "POST",
      headers: {
        "api-subscription-key": config.sarvamApiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      console.error("Sarvam TTS failed", res.status, await res.text().catch(() => ""));
      return null;
    }

    const data = (await res.json()) as { audios?: string[] };
    const b64 = data.audios?.[0];
    if (!b64) return null;
    return `data:audio/wav;base64,${b64}`;
  } catch (err) {
    console.error("Sarvam TTS error", err);
    return null;
  }
}
