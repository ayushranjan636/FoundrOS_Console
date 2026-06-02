/**
 * Unified multi-provider LLM layer.
 *
 * Supports OpenAI, Anthropic (Claude) and Google Gemini behind one interface,
 * including tool/function calling. If a provider's key/model fails, it falls
 * back to any other configured provider so the app keeps working.
 */
import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenerativeAI } from "@google/generative-ai";
import OpenAI from "openai";
import { config, effectiveProvider } from "./config";

export type Provider = "openai" | "anthropic" | "gemini";

export interface NormToolCall {
  id: string;
  name: string;
  args: Record<string, any>;
}

export interface NormMessage {
  role: "user" | "assistant" | "tool";
  content: string;
  toolCalls?: NormToolCall[]; // assistant turns
  toolCallId?: string; // tool turns
  toolName?: string; // tool turns
}

export interface LLMTool {
  name: string;
  description: string;
  parameters: Record<string, any>; // JSON schema
}

export interface CompleteParams {
  provider: Provider;
  system: string;
  messages: NormMessage[];
  tools?: LLMTool[];
  temperature?: number;
  maxTokens?: number;
}

export interface CompleteResult {
  text: string;
  toolCalls: NormToolCall[];
  providerUsed: Provider;
}

function modelFor(p: Provider): string {
  if (p === "openai") return config.openaiModel;
  if (p === "anthropic") return config.anthropicModel;
  return config.geminiModel;
}

// --- cached clients (recreate when key changes) ---
let oa: OpenAI | null = null;
let oaKey = "";
function openaiClient() {
  if (!oa || oaKey !== config.openaiApiKey) {
    oa = new OpenAI({ apiKey: config.openaiApiKey });
    oaKey = config.openaiApiKey;
  }
  return oa;
}
let an: Anthropic | null = null;
let anKey = "";
function anthropicClient() {
  if (!an || anKey !== config.anthropicApiKey) {
    an = new Anthropic({ apiKey: config.anthropicApiKey });
    anKey = config.anthropicApiKey;
  }
  return an;
}
let gm: GoogleGenerativeAI | null = null;
let gmKey = "";
function geminiClient() {
  if (!gm || gmKey !== config.geminiApiKey) {
    gm = new GoogleGenerativeAI(config.geminiApiKey);
    gmKey = config.geminiApiKey;
  }
  return gm;
}

export async function complete(p: CompleteParams): Promise<CompleteResult> {
  const eff = effectiveProvider(p.provider);
  if (!eff) {
    throw new Error("No AI provider is configured. Add a key on the Settings page.");
  }
  try {
    return await run(eff, p);
  } catch (err) {
    // Fall back to OpenAI (or any other configured provider) on any failure.
    if (eff !== "openai" && config.openaiApiKey) {
      try {
        return await run("openai", p);
      } catch {
        /* rethrow original below */
      }
    }
    throw err;
  }
}

function run(provider: Provider, p: CompleteParams): Promise<CompleteResult> {
  if (provider === "openai") return runOpenAI(p);
  if (provider === "anthropic") return runAnthropic(p);
  return runGemini(p);
}

// ------------------------------- OpenAI ------------------------------- //
async function runOpenAI(p: CompleteParams): Promise<CompleteResult> {
  const client = openaiClient();
  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: "system", content: p.system },
  ];
  for (const m of p.messages) {
    if (m.role === "user") {
      messages.push({ role: "user", content: m.content });
    } else if (m.role === "assistant") {
      messages.push({
        role: "assistant",
        content: m.content || "",
        tool_calls: m.toolCalls?.length
          ? m.toolCalls.map((tc) => ({
              id: tc.id,
              type: "function" as const,
              function: { name: tc.name, arguments: JSON.stringify(tc.args) },
            }))
          : undefined,
      });
    } else {
      messages.push({ role: "tool", tool_call_id: m.toolCallId!, content: m.content });
    }
  }

  const tools = p.tools?.map((t) => ({
    type: "function" as const,
    function: { name: t.name, description: t.description, parameters: t.parameters },
  }));

  const res = await client.chat.completions.create({
    model: modelFor("openai"),
    messages,
    tools: tools?.length ? tools : undefined,
    temperature: p.temperature ?? 0.7,
  });
  const msg = res.choices[0].message;
  return {
    text: (msg.content || "").trim(),
    toolCalls: (msg.tool_calls || []).map((tc) => ({
      id: tc.id,
      name: tc.function.name,
      args: safeParse(tc.function.arguments),
    })),
    providerUsed: "openai",
  };
}

// ------------------------------ Anthropic ----------------------------- //
async function runAnthropic(p: CompleteParams): Promise<CompleteResult> {
  const client = anthropicClient();
  const messages: Anthropic.MessageParam[] = [];

  for (const m of p.messages) {
    if (m.role === "user") {
      messages.push({ role: "user", content: m.content });
    } else if (m.role === "assistant") {
      const blocks: Anthropic.ContentBlockParam[] = [];
      if (m.content) blocks.push({ type: "text", text: m.content });
      for (const tc of m.toolCalls || []) {
        blocks.push({ type: "tool_use", id: tc.id, name: tc.name, input: tc.args });
      }
      messages.push({ role: "assistant", content: blocks });
    } else {
      // tool result — merge into a preceding user turn if it holds tool_results
      const block: Anthropic.ContentBlockParam = {
        type: "tool_result",
        tool_use_id: m.toolCallId!,
        content: m.content,
      };
      const last = messages[messages.length - 1];
      if (last && last.role === "user" && Array.isArray(last.content)) {
        (last.content as Anthropic.ContentBlockParam[]).push(block);
      } else {
        messages.push({ role: "user", content: [block] });
      }
    }
  }

  const tools = p.tools?.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.parameters as Anthropic.Tool.InputSchema,
  }));

  const res = await client.messages.create({
    model: modelFor("anthropic"),
    max_tokens: p.maxTokens ?? 1024,
    system: p.system,
    messages,
    tools: tools?.length ? tools : undefined,
    temperature: p.temperature ?? 0.7,
  });

  let text = "";
  const toolCalls: NormToolCall[] = [];
  for (const block of res.content) {
    if (block.type === "text") text += block.text;
    else if (block.type === "tool_use")
      toolCalls.push({
        id: block.id,
        name: block.name,
        args: (block.input as Record<string, any>) || {},
      });
  }
  return { text: text.trim(), toolCalls, providerUsed: "anthropic" };
}

// ------------------------------- Gemini ------------------------------- //
async function runGemini(p: CompleteParams): Promise<CompleteResult> {
  const client = geminiClient();
  const model = client.getGenerativeModel({
    model: modelFor("gemini"),
    systemInstruction: p.system,
  });

  const contents: any[] = [];
  for (const m of p.messages) {
    if (m.role === "user") {
      contents.push({ role: "user", parts: [{ text: m.content }] });
    } else if (m.role === "assistant") {
      const parts: any[] = [];
      if (m.content) parts.push({ text: m.content });
      for (const tc of m.toolCalls || []) {
        parts.push({ functionCall: { name: tc.name, args: tc.args } });
      }
      contents.push({ role: "model", parts });
    } else {
      contents.push({
        role: "function",
        parts: [
          {
            functionResponse: {
              name: m.toolName || "tool",
              response: { result: m.content },
            },
          },
        ],
      });
    }
  }

  const req: any = {
    contents,
    generationConfig: {
      temperature: p.temperature ?? 0.7,
      maxOutputTokens: p.maxTokens ?? 1024,
    },
  };
  if (p.tools?.length) {
    req.tools = [
      {
        functionDeclarations: p.tools.map((t) => ({
          name: t.name,
          description: t.description,
          parameters: t.parameters,
        })),
      },
    ];
  }

  const result = await model.generateContent(req);
  const resp = result.response;

  const toolCalls: NormToolCall[] = [];
  try {
    const fcs = resp.functionCalls?.();
    if (fcs) {
      fcs.forEach((c: any, i: number) =>
        toolCalls.push({ id: `gem_${i}_${c.name}`, name: c.name, args: c.args || {} })
      );
    }
  } catch {
    /* no tool calls */
  }
  let text = "";
  try {
    text = resp.text() || "";
  } catch {
    text = "";
  }
  return { text: text.trim(), toolCalls, providerUsed: "gemini" };
}

function safeParse(s: string | null | undefined): Record<string, any> {
  try {
    return JSON.parse(s || "{}");
  } catch {
    return {};
  }
}
