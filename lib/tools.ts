import OpenAI from "openai";
import { createDraft, logActivity } from "./store";
import type { DraftKind } from "./types";

type ToolImpl = (author: string, args: Record<string, any>) => string;

function draftSocialPost(author: string, a: Record<string, any>): string {
  const platform = a.platform || "Social";
  let body = String(a.content || "").trim();
  if (a.hashtags) body += `\n\n${String(a.hashtags).trim()}`;
  const d = createDraft(author, "social_post", `${platform} post`, body, {
    platform,
  });
  logActivity("tool", author, `Drafted a ${platform} post (draft #${d.id}).`);
  return `Saved ${platform} post as draft #${d.id} for review.`;
}

function draftEmail(author: string, a: Record<string, any>): string {
  const to = a.to || "";
  const subject = a.subject || "(no subject)";
  const d = createDraft(author, "email", subject, String(a.body || ""), {
    to,
    subject,
  });
  logActivity("tool", author, `Drafted an email to ${to || "TBD"} (draft #${d.id}).`);
  return `Saved email as draft #${d.id} (to: ${to || "unspecified"}).`;
}

function draftMarketingPlan(author: string, a: Record<string, any>): string {
  let body = `GOAL\n${a.goal}\n\nTARGET AUDIENCE\n${a.audience}\n\nCHANNELS\n${a.channels}\n\nKEY MESSAGES\n${a.key_messages}\n`;
  if (a.timeline) body += `\nTIMELINE\n${a.timeline}\n`;
  if (a.metrics) body += `\nSUCCESS METRICS\n${a.metrics}\n`;
  const d = createDraft(author, "marketing_plan", a.title || "Marketing plan", body);
  logActivity("tool", author, `Drafted a marketing plan: ${a.title} (draft #${d.id}).`);
  return `Saved marketing plan '${a.title}' as draft #${d.id}.`;
}

function draftSalesPitch(author: string, a: Record<string, any>): string {
  const body = `TARGET\n${a.target}\n\nPITCH\n${a.pitch}\n`;
  const d = createDraft(author, "sales_pitch", a.title || "Sales pitch", body, {
    target: a.target,
  });
  logActivity("tool", author, `Drafted a sales pitch: ${a.title} (draft #${d.id}).`);
  return `Saved sales pitch '${a.title}' as draft #${d.id}.`;
}

export const TOOL_IMPLS: Record<string, ToolImpl> = {
  draft_social_post: draftSocialPost,
  draft_email: draftEmail,
  draft_marketing_plan: draftMarketingPlan,
  draft_sales_pitch: draftSalesPitch,
};

export const TOOL_SCHEMAS: Record<string, OpenAI.Chat.Completions.ChatCompletionTool> = {
  draft_social_post: {
    type: "function",
    function: {
      name: "draft_social_post",
      description: "Save a social media post draft for the founder to review.",
      parameters: {
        type: "object",
        properties: {
          platform: { type: "string", description: "e.g. Instagram, LinkedIn, X" },
          content: { type: "string", description: "The post copy." },
          hashtags: { type: "string", description: "Space-separated hashtags (optional)." },
        },
        required: ["platform", "content"],
      },
    },
  },
  draft_email: {
    type: "function",
    function: {
      name: "draft_email",
      description: "Save an email draft (outreach, sales, etc.) for review.",
      parameters: {
        type: "object",
        properties: {
          to: { type: "string", description: "Recipient (optional)." },
          subject: { type: "string" },
          body: { type: "string" },
        },
        required: ["subject", "body"],
      },
    },
  },
  draft_marketing_plan: {
    type: "function",
    function: {
      name: "draft_marketing_plan",
      description: "Save a structured marketing plan for review.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          goal: { type: "string" },
          audience: { type: "string" },
          channels: { type: "string" },
          key_messages: { type: "string" },
          timeline: { type: "string" },
          metrics: { type: "string" },
        },
        required: ["title", "goal", "audience", "channels", "key_messages"],
      },
    },
  },
  draft_sales_pitch: {
    type: "function",
    function: {
      name: "draft_sales_pitch",
      description: "Save a sales pitch / cold outreach draft for review.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          target: { type: "string", description: "Who the pitch targets." },
          pitch: { type: "string" },
        },
        required: ["title", "target", "pitch"],
      },
    },
  },
};

export function schemasFor(
  names: string[]
): OpenAI.Chat.Completions.ChatCompletionTool[] {
  return names.map((n) => TOOL_SCHEMAS[n]).filter(Boolean);
}

import type { LLMTool } from "./llm";

/** Provider-agnostic tool schemas for the unified LLM layer. */
export function llmSchemasFor(names: string[]): LLMTool[] {
  return names
    .map((n) => TOOL_SCHEMAS[n])
    .filter(Boolean)
    .map((s) => ({
      name: s.function.name,
      description: s.function.description || "",
      parameters: (s.function.parameters as Record<string, any>) || {
        type: "object",
        properties: {},
      },
    }));
}
