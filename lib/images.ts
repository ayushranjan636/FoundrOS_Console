/** Visual generation for social posts (OpenAI image models). */
import OpenAI from "openai";
import { config } from "./config";

let oa: OpenAI | null = null;
let oaKey = "";
function client() {
  if (!oa || oaKey !== config.openaiApiKey) {
    oa = new OpenAI({ apiKey: config.openaiApiKey });
    oaKey = config.openaiApiKey;
  }
  return oa;
}

/**
 * Generate a single visual for a post. Returns raw base64 + extension (or null
 * if no key / on failure) so callers can persist it to disk.
 */
export async function generateVisual(
  prompt: string
): Promise<{ b64: string; ext: string } | null> {
  if (!config.openaiApiKey) return null;
  const fullPrompt = `Clean, modern, friendly social media graphic for a child digital-safety brand. ${prompt}. Soft palette, simple shapes, no text overlays, no watermarks.`.slice(
    0,
    950
  );

  // Per-model params (gpt-image-1 supports fast low-quality webp; dall-e returns URLs).
  const paramsByModel: Record<string, any> = {
    "gpt-image-1": {
      model: "gpt-image-1",
      prompt: fullPrompt,
      size: "1024x1024",
      quality: "low",
      output_format: "webp",
      output_compression: 60,
      n: 1,
    },
    "dall-e-3": { model: "dall-e-3", prompt: fullPrompt, size: "1024x1024", n: 1 },
    "dall-e-2": { model: "dall-e-2", prompt: fullPrompt, size: "512x512", n: 1 },
  };

  // Try the modern image model first, then fall back to older ones.
  for (const model of ["gpt-image-1", "dall-e-3", "dall-e-2"]) {
    try {
      const res = await client().images.generate(paramsByModel[model]);
      const item = res.data?.[0];
      if (!item) continue;
      if (item.b64_json) {
        const ext = model === "gpt-image-1" ? "webp" : "png";
        return { b64: item.b64_json, ext };
      }
      if (item.url) {
        const img = await fetch(item.url);
        const buf = Buffer.from(await img.arrayBuffer());
        return { b64: buf.toString("base64"), ext: "png" };
      }
    } catch (err: any) {
      const msg = err?.message || String(err);
      // Model not available for this account → try the next one.
      if (/does not exist|invalid_value|not allowed|must be verified|unsupported/i.test(msg)) {
        continue;
      }
      console.error("image generation failed", msg);
      return null;
    }
  }
  return null;
}
