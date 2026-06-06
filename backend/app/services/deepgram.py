import base64
import logging

import httpx

from app.services.org_config import OrgConfig

logger = logging.getLogger(__name__)

DEEPGRAM_STT_MODEL = "nova-2"
DEEPGRAM_TTS_FEMALE = "aura-asteria-en"
DEEPGRAM_TTS_MALE = "aura-orion-en"


def _auth(cfg: OrgConfig) -> str:
    key = cfg.deepgram_key()
    if not key:
        raise ValueError("Deepgram API key not configured.")
    return key


async def speech_to_text(
    audio_bytes: bytes,
    filename: str,
    cfg: OrgConfig,
    language_code: str = "en-IN",
) -> str:
    key = _auth(cfg)
    if not audio_bytes or len(audio_bytes) < 100:
        raise ValueError("Recording too short — speak clearly and try again.")

    lang = "hi" if language_code.startswith("hi") else "en-IN"
    params = {"model": DEEPGRAM_STT_MODEL, "language": lang, "smart_format": "true", "punctuate": "true"}
    headers = {"Authorization": f"Token {key}", "Content-Type": "audio/webm"}

    async with httpx.AsyncClient(timeout=60) as client:
        res = await client.post(
            "https://api.deepgram.com/v1/listen",
            params=params,
            headers=headers,
            content=audio_bytes,
        )
    if res.status_code >= 400:
        logger.warning("Deepgram STT failed (%s): %s", res.status_code, res.text[:200])
        raise ValueError(f"Deepgram STT error ({res.status_code})")

    data = res.json()
    alt = (data.get("results") or {}).get("channels", [{}])[0].get("alternatives", [{}])
    transcript = (alt[0].get("transcript") if alt else "") or ""
    transcript = transcript.strip()
    if not transcript:
        raise ValueError("Deepgram could not transcribe audio.")
    return transcript


async def text_to_speech(text: str, cfg: OrgConfig, *, gender: str = "female") -> str | None:
    key = cfg.deepgram_key()
    if not key:
        return None
    clean = text.strip()
    if not clean:
        return None

    model = cfg.tts_model() if cfg.tts_provider() == "deepgram" else ""
    if not model or not model.startswith("aura-"):
        model = DEEPGRAM_TTS_MALE if gender == "male" else DEEPGRAM_TTS_FEMALE

    try:
        async with httpx.AsyncClient(timeout=90) as client:
            res = await client.post(
                f"https://api.deepgram.com/v1/speak?model={model}",
                headers={"Authorization": f"Token {key}", "Content-Type": "application/json"},
                json={"text": clean[:2000]},
            )
        if res.status_code >= 400:
            logger.warning("Deepgram TTS failed (%s): %s", res.status_code, res.text[:200])
            return None
        b64 = base64.b64encode(res.content).decode("ascii")
        logger.info("Deepgram TTS ok model=%s b64len=%s", model, len(b64))
        return f"data:audio/mpeg;base64,{b64}"
    except Exception as exc:
        logger.exception("Deepgram TTS error: %s", exc)
        return None
