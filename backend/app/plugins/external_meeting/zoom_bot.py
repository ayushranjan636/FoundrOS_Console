"""Zoom web-client bot — reuses Playwright caption + TTS pipeline."""

from __future__ import annotations

import asyncio
import logging
import re
from typing import Awaitable, Callable

from app.config import settings
from app.plugins.external_meeting.google_meet_bot import MIC_HOOK_JS, GoogleMeetBot

logger = logging.getLogger(__name__)


def normalize_zoom_url(url: str) -> str:
    """Prefer Zoom web client join URL."""
    m = re.search(r"zoom\.(?:us|com)/j/(\d+)", url, re.I)
    if m:
        pwd = re.search(r"[?&]pwd=([\w.-]+)", url, re.I)
        base = f"https://zoom.us/wc/join/{m.group(1)}"
        return f"{base}?pwd={pwd.group(1)}" if pwd else base
    return url


class ZoomMeetBot(GoogleMeetBot):
    """Zoom WC join flow — same caption poll + TTS inject as GMeet."""

    async def run(self) -> None:
        self.meet_url = normalize_zoom_url(self.meet_url)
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
            await page.wait_for_timeout(3000)
            await self._dismiss_popups(page)

            name_input = page.locator('input[id="input-for-name"], input[placeholder*="name" i]')
            if await name_input.count():
                await name_input.first.fill(self.display_name, timeout=5000)

            for label in ("Join", "Join Audio", "Join with Computer Audio"):
                try:
                    btn = page.get_by_role("button", name=re.compile(label, re.I))
                    if await btn.count():
                        await btn.first.click(timeout=15000)
                        break
                except Exception:
                    pass

            await page.wait_for_timeout(5000)
            if self.on_joined:
                await self.on_joined()
            logger.info("Maya bot in Zoom: %s", self.meet_url)

            while not self._stop.is_set():
                try:
                    lines = await page.evaluate(
                        """(() => {
                          const out = [];
                          for (const el of document.querySelectorAll('[aria-live], .caption, .live-transcription-subtitle__item')) {
                            const t = (el.textContent || '').trim();
                            if (t.length > 2) out.push(t);
                          }
                          return out.slice(-6);
                        })()"""
                    )
                    for line in lines or []:
                        await self._handle_caption_line(line)
                except Exception as exc:
                    logger.debug("Zoom caption poll: %s", exc)
                await asyncio.sleep(1.2)

            await browser.close()
