"""Self-hosted Google Meet bot — Playwright join, caption listen, TTS speak."""

from __future__ import annotations

import asyncio
import logging
import re
from typing import Callable, Awaitable

from app.config import settings

logger = logging.getLogger(__name__)

MIC_HOOK_JS = """
(() => {
  if (window.__mayaMicHooked) return;
  window.__mayaMicHooked = true;
  window.__mayaAudioCtx = null;
  window.__mayaMicDest = null;
  const orig = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (constraints) => {
    if (constraints && constraints.audio) {
      window.__mayaAudioCtx = window.__mayaAudioCtx || new AudioContext();
      window.__mayaMicDest = window.__mayaAudioCtx.createMediaStreamDestination();
      return window.__mayaMicDest.stream;
    }
    return orig(constraints);
  };
  window.__mayaPlayTts = async (dataUrl) => {
    const ctx = window.__mayaAudioCtx || new AudioContext();
    window.__mayaAudioCtx = ctx;
    const res = await fetch(dataUrl);
    const buf = await res.arrayBuffer();
    const decoded = await ctx.decodeAudioData(buf);
    const src = ctx.createBufferSource();
    src.buffer = decoded;
    if (window.__mayaMicDest) {
      src.connect(window.__mayaMicDest);
    }
    src.connect(ctx.destination);
    src.start(0);
    await new Promise((resolve) => { src.onended = resolve; });
    return true;
  };
})();
"""

CAPTION_POLL_JS = """
(() => {
  const selectors = [
    '[data-self-name]',
    '.iOzk7',
    '.a4cQT',
    '.CNusK',
    '[jsname="tgaKEf"]',
    '[aria-live="polite"]',
    '[aria-live="assertive"]',
  ];
  const seen = new Set();
  const lines = [];
  for (const sel of selectors) {
    for (const el of document.querySelectorAll(sel)) {
      const t = (el.textContent || '').trim();
      if (!t || t.length < 3 || seen.has(t)) continue;
      seen.add(t);
      lines.push(t);
    }
  }
  return lines.slice(-6);
})();
"""


class GoogleMeetBot:
    def __init__(
        self,
        meet_url: str,
        display_name: str,
        *,
        on_caption: Callable[[str, str, bool], Awaitable[None]],
        on_speak: Callable[[dict], Awaitable[None]] | None = None,
        on_joined: Callable[[], Awaitable[None]] | None = None,
        headless: bool | None = None,
    ):
        self.meet_url = meet_url
        self.display_name = display_name
        self.on_caption = on_caption
        self.on_speak = on_speak
        self.on_joined = on_joined
        self.headless = settings.meet_bot_headless if headless is None else headless
        self._stop = asyncio.Event()
        self._seen_captions: set[str] = set()
        self._page = None

    def stop(self):
        self._stop.set()

    async def run(self) -> None:
        try:
            from playwright.async_api import async_playwright
        except ImportError as exc:
            raise RuntimeError(
                "Playwright not installed. Run: pip install playwright && playwright install chromium"
            ) from exc

        async with async_playwright() as pw:
            browser = await pw.chromium.launch(
                headless=self.headless,
                args=[
                    "--use-fake-ui-for-media-stream",
                    "--use-fake-device-for-media-stream",
                    "--autoplay-policy=no-user-gesture-required",
                    "--no-sandbox",
                ],
            )
            context = await browser.new_context(
                permissions=["microphone", "camera"],
                viewport={"width": 1280, "height": 720},
            )
            await context.add_init_script(MIC_HOOK_JS)
            page = await context.new_page()
            self._page = page

            await page.goto(self.meet_url, wait_until="domcontentloaded", timeout=60000)
            await page.wait_for_timeout(2500)
            await self._dismiss_popups(page)
            await self._prefill_name(page)
            await self._toggle_av_off(page)
            await self._click_join(page)
            await page.wait_for_timeout(5000)
            if self.on_joined:
                await self.on_joined()
            await self._try_enable_captions(page)

            logger.info("Maya bot in Google Meet: %s", self.meet_url)
            while not self._stop.is_set():
                try:
                    lines = await page.evaluate(CAPTION_POLL_JS)
                    for line in lines or []:
                        await self._handle_caption_line(line)
                except Exception as exc:
                    logger.debug("Caption poll: %s", exc)
                await asyncio.sleep(1.2)

            await browser.close()

    async def speak(self, audio_data_url: str) -> None:
        if not self._page or not audio_data_url:
            return
        try:
            await self._page.evaluate("(url) => window.__mayaPlayTts(url)", audio_data_url)
        except Exception as exc:
            logger.warning("TTS inject failed: %s", exc)

    async def _handle_caption_line(self, line: str) -> None:
        if line in self._seen_captions:
            return
        self._seen_captions.add(line)
        if len(self._seen_captions) > 400:
            self._seen_captions = set(list(self._seen_captions)[-200:])

        speaker, text, is_host = self._parse_caption(line)
        if len(text.strip()) < 3:
            return
        await self.on_caption(speaker, text, is_host)

    @staticmethod
    def _parse_caption(line: str) -> tuple[str, str, bool]:
        m = re.match(r"^([^:–—-]{2,40})\s*[:–—-]\s*(.+)$", line.strip())
        if m:
            return m.group(1).strip(), m.group(2).strip(), False
        return "Participant", line.strip(), False

    async def _dismiss_popups(self, page) -> None:
        for label in ("Got it", "Dismiss", "Continue", "Accept all", "Not now", "Close"):
            try:
                btn = page.get_by_role("button", name=re.compile(label, re.I))
                if await btn.count():
                    await btn.first.click(timeout=1500)
            except Exception:
                pass

    async def _prefill_name(self, page) -> None:
        selectors = [
            'input[placeholder*="name" i]',
            'input[aria-label*="name" i]',
            'input[type="text"]',
        ]
        for sel in selectors:
            loc = page.locator(sel)
            if await loc.count():
                try:
                    await loc.first.fill(self.display_name, timeout=3000)
                    return
                except Exception:
                    pass

    async def _toggle_av_off(self, page) -> None:
        for label in ("Turn off camera", "Turn off microphone", "Camera off", "Mic off"):
            try:
                btn = page.get_by_role("button", name=re.compile(label, re.I))
                if await btn.count():
                    await btn.first.click(timeout=1500)
            except Exception:
                pass

    async def _click_join(self, page) -> None:
        for label in ("Join now", "Ask to join", "Join", "Switch here"):
            try:
                btn = page.get_by_role("button", name=re.compile(f"^{label}$", re.I))
                if await btn.count():
                    await btn.first.click(timeout=20000)
                    return
            except Exception:
                pass
        raise RuntimeError("Could not find Join button on Google Meet page.")

    async def _try_enable_captions(self, page) -> None:
        try:
            await page.keyboard.press("c")
            await page.wait_for_timeout(800)
        except Exception:
            pass
        for label in ("Turn on captions", "Captions", "CC"):
            try:
                btn = page.get_by_role("button", name=re.compile(label, re.I))
                if await btn.count():
                    await btn.first.click(timeout=2000)
                    return
            except Exception:
                pass
