/**
 * API usage cost estimator — rough rates for dashboard billing calculator.
 * Update these as provider pricing changes.
 */
export const RATES = {
  llm: {
    openai: { "gpt-4o-mini": { in: 0.15 / 1e6, out: 0.6 / 1e6, currency: "USD" } },
    anthropic: { "claude-3-5-sonnet-latest": { in: 3 / 1e6, out: 15 / 1e6, currency: "USD" } },
    gemini: { "gemini-1.5-flash": { in: 0.075 / 1e6, out: 0.3 / 1e6, currency: "USD" } },
  },
  tts: {
    sarvam: { perChar: 30 / 10000, currency: "INR" },
  },
  stt: {
    sarvam: { perMinute: 30 / 60, currency: "INR" },
  },
  image: {
    openai: { "gpt-image-1": { perImage: 0.04, currency: "USD" } },
  },
} as const;

const USD_TO_INR = 84;

export function estimateLlmCostUsd(
  provider: string,
  model: string,
  inputTokens: number,
  outputTokens: number
): number {
  const p = (RATES.llm as any)[provider]?.[model] || (RATES.llm as any)[provider]?.[Object.keys((RATES.llm as any)[provider] || {})[0]];
  if (!p) return 0;
  return inputTokens * p.in + outputTokens * p.out;
}

export function estimateTtsCostInr(chars: number): number {
  return chars * RATES.tts.sarvam.perChar;
}

export function estimateSttCostInr(minutes: number): number {
  return minutes * RATES.stt.sarvam.perMinute;
}

export function inrToUsd(inr: number) {
  return inr / USD_TO_INR;
}

export function usdToInr(usd: number) {
  return usd * USD_TO_INR;
}

import { prisma } from "./db";

export async function logUsage(opts: {
  orgId: string;
  service: "llm" | "tts" | "stt" | "image";
  provider: string;
  model?: string;
  units: number;
  unitType: "tokens" | "chars" | "seconds" | "images";
  costUsd?: number;
  costInr?: number;
  meta?: Record<string, unknown>;
}) {
  let costUsd = opts.costUsd ?? 0;
  let costInr = opts.costInr ?? 0;

  if (!costUsd && !costInr) {
    if (opts.service === "llm" && opts.unitType === "tokens") {
      costUsd = estimateLlmCostUsd(opts.provider, opts.model || "", opts.units * 0.7, opts.units * 0.3);
      costInr = usdToInr(costUsd);
    } else if (opts.service === "tts" && opts.unitType === "chars") {
      costInr = estimateTtsCostInr(opts.units);
      costUsd = inrToUsd(costInr);
    } else if (opts.service === "stt" && opts.unitType === "seconds") {
      costInr = estimateSttCostInr(opts.units / 60);
      costUsd = inrToUsd(costInr);
    } else if (opts.service === "image") {
      costUsd = RATES.image.openai["gpt-image-1"].perImage;
      costInr = usdToInr(costUsd);
    }
  }

  return prisma.usageEvent.create({
    data: {
      orgId: opts.orgId,
      service: opts.service,
      provider: opts.provider,
      model: opts.model,
      units: opts.units,
      unitType: opts.unitType,
      costUsd,
      costInr,
      meta: opts.meta ? JSON.stringify(opts.meta) : null,
    },
  });
}

export async function getOrgUsageSummary(orgId: string) {
  const events = await prisma.usageEvent.findMany({
    where: { orgId },
    orderBy: { createdAt: "desc" },
  });

  const byService: Record<string, { costUsd: number; costInr: number; count: number }> = {};
  let totalUsd = 0;
  let totalInr = 0;

  for (const e of events) {
    if (!byService[e.service]) byService[e.service] = { costUsd: 0, costInr: 0, count: 0 };
    byService[e.service].costUsd += e.costUsd;
    byService[e.service].costInr += e.costInr;
    byService[e.service].count += 1;
    totalUsd += e.costUsd;
    totalInr += e.costInr;
  }

  return { events: events.slice(0, 100), byService, totalUsd, totalInr };
}
