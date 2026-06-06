import json
import logging
import re

import httpx

from app.services.org_config import OrgConfig

logger = logging.getLogger(__name__)

BULBUL_V2_SPEAKERS = {"anushka", "manisha", "vidya", "arya", "abhilash", "karun", "hitesh"}

BULBUL_V3_SPEAKERS = {
    "aditya", "ritu", "priya", "neha", "rahul", "pooja", "rohan", "simran", "kavya",
    "amit", "dev", "ishita", "shreya", "ratan", "varun", "manan", "sumit", "roopa",
    "kabir", "aayan", "shubh", "ashutosh", "advait", "anand", "tanya", "tarun", "sunny",
    "mani", "gokul", "vijay", "shruti", "suhani", "mohit", "kavitha", "rehan", "soham", "rupali",
}

# Employee seed voices (mostly v3 names) → bulbul:v2 speakers
V3_TO_V2 = {
    "priya": "anushka",
    "suhani": "manisha",
    "ritu": "vidya",
    "kavya": "arya",
    "shruti": "anushka",
    "neha": "manisha",
    "ishita": "vidya",
    "shreya": "arya",
    "shubh": "abhilash",
    "ashutosh": "karun",
    "kabir": "hitesh",
    "rahul": "abhilash",
    "amit": "karun",
    "aditya": "hitesh",
    "maitri": "anushka",
    "anushka": "anushka",
    "manisha": "manisha",
    "vidya": "vidya",
    "arya": "arya",
    "abhilash": "abhilash",
    "karun": "karun",
    "hitesh": "hitesh",
}

SPEAKER_ALIASES = {
    "maitri": "shruti",
    "anushka": "anushka",
    "manisha": "manisha",
    "vidya": "vidya",
    "arya": "arya",
    "abhilash": "abhilash",
    "karun": "karun",
    "hitesh": "hitesh",
}


def prepare_speech_text(text: str) -> str:
    t = re.sub(r"\*\*|__|\*|_|`|#+\s", "", text)
    t = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", t)
    t = re.sub(r"[\U0001F300-\U0001FAFF\U00002600-\U000026FF]", "", t)
    return re.sub(r"\s+", " ", t).strip()


def speech_language_for(text: str, fallback: str = "en-IN") -> str:
    if re.search(r"[\u0900-\u097F]", text):
        return "hi-IN"
    return fallback


def tts_model_for(cfg: OrgConfig) -> str:
    model = (cfg.tts_model() or "bulbul:v2").strip()
    if model in ("bulbulv2", "bulbul_v2", "bulbul-v2"):
        return "bulbul:v2"
    if model in ("bulbulv3", "bulbul_v3", "bulbul-v3"):
        return "bulbul:v3"
    return model if model.startswith("bulbul:") else "bulbul:v2"


def normalize_speaker(speaker: str, model: str, gender: str = "female") -> str:
    raw = (speaker or "").strip().lower()
    mapped = SPEAKER_ALIASES.get(raw, raw)

    if model == "bulbul:v2":
        if mapped in BULBUL_V2_SPEAKERS:
            return mapped
        if mapped in V3_TO_V2:
            return V3_TO_V2[mapped]
        return "anushka" if gender == "female" else "abhilash"

    if mapped in BULBUL_V3_SPEAKERS:
        return mapped
    if mapped in V3_TO_V2 and V3_TO_V2[mapped] in BULBUL_V3_SPEAKERS:
        return V3_TO_V2[mapped]
    return "priya" if gender == "female" else "shubh"


async def speech_to_text(audio_bytes: bytes, filename: str, cfg: OrgConfig, language_code: str = "en-IN") -> str:
    key = cfg.sarvam_key()
    if not key:
        raise ValueError("Sarvam API key not configured. Add it in Settings → Voice.")
    if not audio_bytes or len(audio_bytes) < 100:
        raise ValueError("Recording too short — hold the AI button and speak clearly.")

    errors: list[str] = []
    for lang in dict.fromkeys([language_code, "en-IN", "hi-IN"]):
        try:
            async with httpx.AsyncClient(timeout=60) as client:
                res = await client.post(
                    "https://api.sarvam.ai/speech-to-text",
                    headers={"api-subscription-key": key},
                    files={"file": (filename or "speech.webm", audio_bytes, "audio/webm")},
                    data={"model": "saarika:v2.5", "language_code": lang},
                )
            if res.status_code >= 400:
                errors.append(f"{lang}: {res.text[:120]}")
                continue
            data = res.json()
            transcript = (data.get("transcript") or data.get("text") or "").strip()
            if transcript:
                return transcript
        except Exception as exc:
            errors.append(f"{lang}: {exc}")

    logger.warning("Sarvam STT failed: %s", "; ".join(errors))
    raise ValueError(
        "Could not transcribe your voice. Speak louder, check your mic, and confirm Sarvam key in Settings."
    )


async def text_to_speech(
    text: str,
    speaker: str,
    cfg: OrgConfig,
    *,
    gender: str = "female",
) -> str | None:
    key = cfg.sarvam_key()
    if not key:
        return None
    clean = prepare_speech_text(text)
    if not clean:
        return None

    model = tts_model_for(cfg)
    voice = normalize_speaker(speaker, model, gender)
    lang = speech_language_for(clean, "en-IN")
    max_chars = 1500 if model == "bulbul:v2" else 2500

    body: dict = {
        "text": clean[:max_chars],
        "target_language_code": lang,
        "model": model,
        "speaker": voice,
        "pace": 0.95,
        "speech_sample_rate": 24000,
        "output_audio_codec": "wav",
    }

    try:
        async with httpx.AsyncClient(timeout=90) as client:
            res = await client.post(
                "https://api.sarvam.ai/text-to-speech",
                headers={"api-subscription-key": key, "Content-Type": "application/json"},
                content=json.dumps(body),
            )
        if res.status_code >= 400:
            logger.warning(
                "Sarvam TTS failed (%s) model=%s speaker=%s: %s",
                res.status_code,
                model,
                voice,
                res.text[:400],
            )
            fallback = "anushka" if gender == "female" else "abhilash"
            if voice != fallback and model == "bulbul:v2":
                return await text_to_speech(text, fallback, cfg, gender=gender)
            if model != "bulbul:v2":
                return await _tts_with_model(text, speaker, cfg, gender, "bulbul:v2")
            return None

        data = res.json()
        b64 = (data.get("audios") or [None])[0]
        if not b64:
            logger.warning("Sarvam TTS empty audios: %s", str(data)[:200])
            return None
        logger.info("Sarvam TTS ok model=%s speaker=%s lang=%s b64len=%s", model, voice, lang, len(b64))
        return f"data:audio/wav;base64,{b64}"
    except Exception as exc:
        logger.exception("Sarvam TTS error model=%s speaker=%s: %s", model, voice, exc)
        return None


async def _tts_with_model(
    text: str,
    speaker: str,
    cfg: OrgConfig,
    gender: str,
    model: str,
) -> str | None:
    """Retry TTS with a specific model (fallback path)."""
    class _Cfg:
        def tts_model(self):
            return model

        def sarvam_key(self):
            return cfg.sarvam_key()

    return await text_to_speech(text, speaker, _Cfg(), gender=gender)  # type: ignore[arg-type]
