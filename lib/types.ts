export type EmployeeId =
  | "maya"
  | "riya"
  | "kabir"
  | "tara"
  | "veer";

export interface Employee {
  id: EmployeeId;
  name: string;
  role: string;
  department: string;
  emoji: string;
  gender: "female" | "male";
  /** Which LLM powers this employee's brain */
  provider: "openai" | "anthropic" | "gemini";
  /** DiceBear avatar URL */
  avatar: string;
  /** Sarvam TTS speaker voice (matched to gender) */
  voice: string;
  /** accent color for the UI */
  color: string;
  isManager: boolean;
  /** tool names this employee can use */
  tools: string[];
  systemPrompt: string;
}

export interface ActivityItem {
  id: number;
  ts: string;
  kind: "message" | "delegation" | "report" | "tool" | "meeting" | "system";
  actor: string;
  target?: string;
  content: string;
}

export interface Task {
  id: number;
  ts: string;
  assignedTo: string;
  description: string;
  status: "open" | "in_progress" | "done";
  result?: string;
}

export type DraftKind =
  | "social_post"
  | "email"
  | "marketing_plan"
  | "sales_pitch";

export interface Draft {
  id: number;
  ts: string;
  author: string;
  kind: DraftKind;
  title: string;
  body: string;
  /** data URL of a generated visual, if any */
  image?: string | null;
  meta: Record<string, unknown>;
  status: "pending" | "approved" | "rejected";
}

/** A deliverable produced live during a meeting. */
export interface MeetingArtifact {
  draftId: number;
  assignee: string;
  kind: DraftKind;
  title: string;
  body: string;
  image: string | null;
  /** true while a visual is still being generated in the background */
  imagePending?: boolean;
}

export interface MeetingLine {
  id: number;
  ts: string;
  speakerId: string;
  speaker: string;
  text: string;
}

export interface MeetingReply {
  id: string;
  name: string;
  role: string;
  avatar: string;
  color: string;
  gender: "female" | "male";
  text: string;
  /** data URL of the spoken audio (Sarvam TTS), if available */
  audio: string | null;
}
