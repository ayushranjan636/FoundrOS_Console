/** Persist generated media to disk and serve it as a static URL. */
import { randomUUID } from "crypto";
import fs from "fs";
import path from "path";

const PUBLIC_DIR = path.join(process.cwd(), "public", "generated");

/** Write a base64 image to public/generated and return its public URL path. */
export function saveBase64Image(b64: string, ext = "webp"): string | null {
  try {
    if (!fs.existsSync(PUBLIC_DIR)) fs.mkdirSync(PUBLIC_DIR, { recursive: true });
    const name = `${randomUUID()}.${ext}`;
    fs.writeFileSync(path.join(PUBLIC_DIR, name), Buffer.from(b64, "base64"));
    return `/generated/${name}`;
  } catch (err) {
    console.error("saveBase64Image failed", err);
    return null;
  }
}
