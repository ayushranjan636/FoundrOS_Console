/**
 * The AI workforce: a base employee runner + the org hierarchy with delegation,
 * plus the multi-agent meeting engine. All model calls go through the unified
 * multi-provider LLM layer (lib/llm.ts), so different employees can run on
 * different providers (Claude / Gemini / OpenAI).
 */
import { ALL_EMPLOYEES, MANAGER, SPECIALISTS, getEmployee } from "./employees";
import { HINDI_RULE } from "./language";
import { complete, type LLMTool, type NormMessage } from "./llm";
import { completeTask, createTask, logActivity, recentMeetingContext } from "./store";
import { TOOL_IMPLS, llmSchemasFor } from "./tools";
import type { Employee } from "./types";

const MAX_STEPS = 8;

/** Run a single employee on a task, handling its tool calls, returning final text. */
async function runAgent(
  emp: Employee,
  task: string,
  extraTools: LLMTool[] = [],
  extraImpls: Record<string, (author: string, args: any) => Promise<string> | string> = {},
  systemSuffix = ""
): Promise<string> {
  const tools = [...llmSchemasFor(emp.tools), ...extraTools];
  const messages: NormMessage[] = [{ role: "user", content: task }];

  for (let step = 0; step < MAX_STEPS; step++) {
    const res = await complete({
      provider: emp.provider,
      system: `${emp.systemPrompt}${systemSuffix ? `\n\n${systemSuffix}` : ""}`,
      messages,
      tools: tools.length ? tools : undefined,
      temperature: 0.7,
    });

    if (!res.toolCalls.length) {
      return res.text;
    }

    messages.push({ role: "assistant", content: res.text, toolCalls: res.toolCalls });

    for (const tc of res.toolCalls) {
      let result: string;
      try {
        if (extraImpls[tc.name]) result = await extraImpls[tc.name](emp.name, tc.args);
        else if (TOOL_IMPLS[tc.name]) result = TOOL_IMPLS[tc.name](emp.name, tc.args);
        else result = `Error: unknown tool '${tc.name}'.`;
      } catch (err: any) {
        result = `Error running '${tc.name}': ${err?.message || err}`;
      }
      messages.push({
        role: "tool",
        toolCallId: tc.id,
        toolName: tc.name,
        content: result,
      });
    }
  }

  return "I hit my step limit on this one — please refine the request.";
}

/** Build the manager's delegation tools (one per specialist). */
function delegationTools(): {
  tools: LLMTool[];
  impls: Record<string, (author: string, args: any) => Promise<string>>;
} {
  const tools: LLMTool[] = [];
  const impls: Record<string, (author: string, args: any) => Promise<string>> = {};

  for (const emp of SPECIALISTS) {
    const toolName = `delegate_to_${emp.id}`;
    tools.push({
      name: toolName,
      description: `Delegate a task to ${emp.name} (${emp.role}). Provide a clear, self-contained task.`,
      parameters: {
        type: "object",
        properties: {
          task: {
            type: "string",
            description: `The task for ${emp.name}, with all needed context.`,
          },
        },
        required: ["task"],
      },
    });
    impls[toolName] = async (_author: string, args: any) => {
      const task = String(args.task || "");
      logActivity("delegation", MANAGER.name, task, emp.name);
      const t = createTask(emp.name, task);
      const report = await runAgent(emp, task);
      completeTask(t.id, report);
      logActivity("report", emp.name, report, MANAGER.name);
      return report;
    };
  }

  return { tools, impls };
}

/** Founder → Manager (Maya), who delegates as needed. */
export async function handleMessage(message: string): Promise<string> {
  logActivity("message", "You", message, MANAGER.name);
  const { tools, impls } = delegationTools();
  const reply = await runAgent(MANAGER, message, tools, impls);
  logActivity("message", MANAGER.name, reply, "You");
  return reply;
}

/** Founder → single employee, 1:1 direct chat (no delegation). */
export async function handleDirectMessage(employeeId: string, message: string): Promise<string> {
  const emp = getEmployee(employeeId as any);
  if (!emp) throw new Error("Employee not found.");
  logActivity("message", "You", message, emp.name);
  const suffix =
    "You are speaking directly with the founder in a private 1:1 chat. Respond personally in your role. Handle the request yourself — do not delegate to others.";
  const reply = await runAgent(emp, message, [], {}, suffix);
  logActivity("message", emp.name, reply, "You");
  return reply;
}

// ------------------------------- MEETINGS ------------------------------- //
import { config } from "./config";
import { generateVisual } from "./images";
import { saveBase64Image } from "./media";
import { createDraft, updateDraftImage } from "./store";
import type { DraftKind, MeetingArtifact } from "./types";

export interface Utterance {
  id: string;
  text: string;
}

interface PlanAction {
  assignee: string;
  kind: DraftKind;
  brief: string;
  visual?: boolean;
  visualPrompt?: string;
}

export interface MeetingResult {
  conversation: Utterance[];
  confirmed: boolean;
  artifacts: MeetingArtifact[];
}

function parseJsonObject(s: string): any {
  try {
    const m = s.match(/\{[\s\S]*\}/);
    return m ? JSON.parse(m[0]) : {};
  } catch {
    return {};
  }
}

const VALID_KINDS: DraftKind[] = ["social_post", "email", "marketing_plan", "sales_pitch"];

/**
 * The live meeting "engine". The Chief (Maya / Claude) chairs a realistic
 * Hindi discussion where teammates talk TO each other, affirm each other and
 * push back, running as many turns as needed until the team confirms a concrete
 * plan. Once confirmed, work is auto-delegated and real deliverables (posts +
 * visuals) are produced and saved as drafts.
 */
export async function runMeeting(
  userText: string,
  participantIds?: string[]
): Promise<MeetingResult> {
  const idSet = new Set(
    (participantIds?.length ? participantIds : ALL_EMPLOYEES.map((e) => e.id)).filter((id) =>
      Boolean(getEmployee(id))
    )
  );
  const participants = ALL_EMPLOYEES.filter((e) => idSet.has(e.id));
  const active = participants.length ? participants : ALL_EMPLOYEES;

  const roster = active
    .map((e) => `${e.id} = ${e.name} (${e.role}, ${e.gender})`)
    .join("\n");
  const prior = recentMeetingContext(14);

  const system = `You are the meeting engine for ${config.companyName} — ${config.companyDescription}. It's a fast-moving Indian startup. You script a LIVE team standup.

${HINDI_RULE}

ONLY THESE TEAMMATES ARE IN THE ROOM TODAY (use the id field exactly — do NOT include anyone else):
${roster}

HARD RULES:
- Everyone speaks in fully Hindi (Devanagari script). No Hinglish, no English sentences. Only brand names like FoundrOS or Instagram may stay in English.
- Teammates talk TO EACH OTHER, not just to the founder. They affirm each other a lot ("बिल्कुल सही", "हाँ", "ज़रूर", "आप सही कह रहे हैं"), build on ideas, and sometimes raise a quick concern before agreeing.
- Keep each line short and spoken (1-2 sentences). No markdown, no emojis spam, no stage directions.
- The discussion must run as many turns as needed (can be 3 up to 8 turns) and DRIVE TO A CLEAR CONFIRMATION — Maya should restate the final plan and the team should confirm ("ठीक है, फाइनल!", "हो गया", "चलो लॉक करते हैं").
- Only set confirmed=true when there's a concrete, actionable plan everyone agreed on. If the founder's ask is vague, set confirmed=false, have the team ask sharp clarifying questions in Hindi, and leave actions empty.
- When confirmed, list the concrete deliverables to PRODUCE RIGHT NOW in "actions", each assigned to the best teammate. Use kind from: social_post, email, marketing_plan, sales_pitch. For social_post set visual=true and give a short visualPrompt describing the image (visualPrompt can be in English for the image model).

Return STRICT JSON only, no prose:
{
  "confirmed": boolean,
  "conversation": [ { "id": "<teammate id>", "text": "<hindi line in devanagari>" } ],
  "actions": [ { "assignee": "<id>", "kind": "social_post", "brief": "<what to make, in hindi>", "visual": true, "visualPrompt": "<image idea in english>" } ]
}`;

  const user = `${prior ? `Earlier in this meeting:\n${prior}\n\n` : ""}The founder just said: "${userText}"\n\nScript the next part of the meeting and return the JSON.`;

  let parsed: any = {};
  try {
    const res = await complete({
      provider: MANAGER.provider,
      system,
      messages: [{ role: "user", content: user }],
      temperature: 0.9,
      maxTokens: 1600,
    });
    parsed = parseJsonObject(res.text);
  } catch {
    parsed = {};
  }

  let conversation: Utterance[] = Array.isArray(parsed.conversation)
    ? parsed.conversation
        .filter((u: any) => u && getEmployee(u.id) && idSet.has(u.id) && u.text)
        .map((u: any) => ({ id: u.id, text: String(u.text).trim() }))
    : [];

  if (!conversation.length) {
    const chair = active.find((e) => e.isManager) || active[0] || MANAGER;
    conversation = [
      {
        id: chair.id,
        text: "क्षमा करें, क्या आप दोबारा बता सकते हैं? मैं ठीक से समझना चाहती/चाहता हूँ।",
      },
    ];
  }

  const confirmed = Boolean(parsed.confirmed);
  let artifacts: MeetingArtifact[] = [];

  if (confirmed && Array.isArray(parsed.actions) && parsed.actions.length) {
    const actions: PlanAction[] = parsed.actions
      .filter((a: any) => a && getEmployee(a.assignee) && a.brief)
      .map((a: any) => ({
        assignee: a.assignee,
        kind: VALID_KINDS.includes(a.kind) ? a.kind : "social_post",
        brief: String(a.brief),
        visual: Boolean(a.visual),
        visualPrompt: a.visualPrompt ? String(a.visualPrompt) : undefined,
      }))
      .slice(0, 4);
    artifacts = await executeActions(actions);
  }

  return { conversation, confirmed, artifacts };
}

/**
 * Produce all confirmed deliverables in parallel (each on the assignee's brain).
 * Text is generated synchronously (it's fast and needed for the reply); visuals
 * are generated in the BACKGROUND and saved to disk, so the meeting never waits
 * on image generation. Visuals are capped to 1 and can be disabled to save cost.
 */
async function executeActions(actions: PlanAction[]): Promise<MeetingArtifact[]> {
  let visualBudget = config.enableVisuals ? 1 : 0;
  const withVisual = actions.map((a) => {
    const ok = a.visual && visualBudget > 0;
    if (ok) visualBudget -= 1;
    return ok;
  });

  const results = await Promise.all(
    actions.map(async (a, i) => {
      const emp = getEmployee(a.assignee) || MANAGER;
      const t = createTask(emp.name, a.brief);
      logActivity("delegation", MANAGER.name, a.brief, emp.name);

      const content = await produceDeliverable(emp, a);
      const pending = withVisual[i];
      const draft = createDraft(
        emp.name,
        a.kind,
        content.title,
        content.body,
        { brief: a.brief, ...(pending ? { visualPending: true } : {}) },
        null
      );
      completeTask(t.id, content.title);
      logActivity("report", emp.name, `Created ${a.kind.replace(/_/g, " ")}: ${content.title}`, "You");

      if (pending) {
        // Fire-and-forget: generate + persist the visual without blocking the reply.
        void generateAndAttachVisual(draft.id, a.visualPrompt || a.brief);
      }

      return {
        draftId: draft.id,
        assignee: emp.name,
        kind: a.kind,
        title: content.title,
        body: content.body,
        image: null,
        imagePending: pending,
      } as MeetingArtifact;
    })
  );
  return results;
}

/** Background task: generate a visual, save to disk, attach URL to the draft. */
async function generateAndAttachVisual(draftId: number, prompt: string): Promise<void> {
  try {
    const result = await generateVisual(prompt);
    const url = result ? saveBase64Image(result.b64, result.ext) : null;
    updateDraftImage(draftId, url);
    if (url) logActivity("tool", "System", `Visual ready for draft #${draftId}`);
  } catch (err) {
    console.error("background visual failed", err);
    updateDraftImage(draftId, null);
  }
}

const KIND_GUIDE: Record<DraftKind, string> = {
  social_post: "a ready-to-publish social media caption in Hindi (hook + value + 1-2 emojis + 3-5 Hindi hashtags)",
  email: "a short, warm outreach email in Hindi (include a Subject line in Hindi then the body)",
  marketing_plan: "a crisp marketing plan in Hindi with clear bullet steps",
  sales_pitch: "a persuasive, concise sales pitch in Hindi",
};

async function produceDeliverable(
  emp: Employee,
  a: PlanAction
): Promise<{ title: string; body: string }> {
  try {
    const res = await complete({
      provider: emp.provider,
      system: `${emp.systemPrompt}\nYou create real, high-quality, on-brand deliverables for ${config.companyName} (${config.companyDescription}).`,
      messages: [
        {
          role: "user",
          content: `Create ${KIND_GUIDE[a.kind]} based on this brief:\n"${a.brief}"\n\nWrite title and body fully in Hindi (Devanagari). Return STRICT JSON only: {"title": "short hindi title", "body": "the full hindi content"}.`,
        },
      ],
      temperature: 0.8,
      maxTokens: 800,
    });
    const j = parseJsonObject(res.text);
    return {
      title: String(j.title || a.brief).slice(0, 120),
      body: String(j.body || res.text || "").trim(),
    };
  } catch (err: any) {
    return { title: a.brief.slice(0, 80), body: `(Could not generate: ${err?.message || err})` };
  }
}
