"""Smart voice routing — Deepgram for fast English STT/TTS, Sarvam for Hindi/Hinglish."""

import logging
import re

from app.services import deepgram, sarvam
from app.services.org_config import OrgConfig
from app.services.sarvam import speech_language_for

logger = logging.getLogger(__name__)


def _has_hindi(text: str) -> bool:
    return bool(re.search(r"[\u0900-\u097F]", text))


async def transcribe(
    audio_bytes: bytes,
    filename: str,
    cfg: OrgConfig,
    language_code: str = "en-IN",
) -> tuple[str, str]:
    """Return (transcript, provider_used)."""
    errors: list[str] = []
    has_dg = bool(cfg.deepgram_key())
    has_sv = bool(cfg.sarvam_key())

    if not has_dg and not has_sv:
        raise ValueError("Add Deepgram or Sarvam API key in Settings → Voice.")

    # Deepgram first — low latency, strong English + multilingual
    if has_dg:
        for lang in dict.fromkeys([language_code, "en-IN", "hi-IN"]):
            try:
                text = await deepgram.speech_to_text(audio_bytes, filename, cfg, language_code=lang)
                if text:
                    return text, "deepgram"
            except ValueError as exc:
                errors.append(f"deepgram/{lang}: {exc}")

    if has_sv:
        try:
            text = await sarvam.speech_to_text(audio_bytes, filename, cfg, language_code=language_code)
            if text:
                return text, "sarvam"
        except ValueError as exc:
            errors.append(f"sarvam: {exc}")

    logger.warning("Voice STT failed: %s", "; ".join(errors))
    raise ValueError(
        "Could not transcribe your voice. Check mic permissions and voice API keys in Settings."
    )


async def synthesize(
    text: str,
    speaker: str,
    cfg: OrgConfig,
    *,
    gender: str = "female",
) -> tuple[str | None, str]:
    """Return (audio_data_url, provider_used)."""
    if not text.strip():
        return None, "none"

    lang = speech_language_for(text, "en-IN")
    hindi = lang == "hi-IN" or _has_hindi(text)
    has_dg = bool(cfg.deepgram_key())
    has_sv = bool(cfg.sarvam_key())

    if not has_dg and not has_sv:
        return None, "none"

    # Hindi / Hinglish — Sarvam has natural Indian voices and slang-friendly delivery
    if hindi and has_sv:
        audio = await sarvam.text_to_speech(text, speaker, cfg, gender=gender)
        if audio:
            return audio, "sarvam"

    # English — Deepgram Aura is crisp and fast
    if not hindi and has_dg:
        audio = await deepgram.text_to_speech(text, cfg, gender=gender)
        if audio:
            return audio, "deepgram"

    # Fallback chain
    if has_sv:
        audio = await sarvam.text_to_speech(text, speaker, cfg, gender=gender)
        if audio:
            return audio, "sarvam"
    if has_dg:
        audio = await deepgram.text_to_speech(text, cfg, gender=gender)
        if audio:
            return audio, "deepgram"

    return None, "none"
