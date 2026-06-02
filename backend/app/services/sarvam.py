import json
import re

import httpx

from app.config import settings
from app.services.org_config import OrgConfig


def prepare_speech_text(text: str) -> str:
    t = re.sub(r"\*\*|__|\*|_|`|#+\s", "", text)
    t = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", t)
    return t.strip()


async def speech_to_text(audio_bytes: bytes, filename: str, cfg: OrgConfig) -> str:
    key = cfg.sarvam_key()
    if not key:
        raise ValueError("Sarvam API key not configured for this organization.")
    async with httpx.AsyncClient(timeout=60) as client:
        res = await client.post(
            "https://api.sarvam.ai/speech-to-text",
            headers={"api-subscription-key": key},
            files={"file": (filename or "speech.webm", audio_bytes, "audio/webm")},
            data={"model": "saarika:v2.5", "language_code": "hi-IN"},
        )
    if res.status_code >= 400:
        raise ValueError(f"Sarvam STT failed: {res.text}")
    data = res.json()
    return (data.get("transcript") or "").strip()


async def text_to_speech(text: str, speaker: str, cfg: OrgConfig) -> str | None:
    key = cfg.sarvam_key()
    if not key:
        return None
    clean = prepare_speech_text(text)
    if not clean:
        return None
    body = {
        "text": clean[:2500],
        "target_language_code": "hi-IN",
        "model": "bulbul:v3",
        "speaker": speaker.lower(),
        "pace": 0.95,
        "speech_sample_rate": "24000",
    }
    try:
        async with httpx.AsyncClient(timeout=60) as client:
            res = await client.post(
                "https://api.sarvam.ai/text-to-speech",
                headers={"api-subscription-key": key, "Content-Type": "application/json"},
                content=json.dumps(body),
            )
        if res.status_code >= 400:
            return None
        data = res.json()
        b64 = (data.get("audios") or [None])[0]
        return f"data:audio/wav;base64,{b64}" if b64 else None
    except Exception:
        return None
