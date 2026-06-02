import fs from "fs";
import path from "path";
import type {
  ActivityItem,
  Draft,
  DraftKind,
  MeetingLine,
  Task,
} from "./types";

const DATA_DIR = path.join(process.cwd(), "data");
const DATA_FILE = path.join(DATA_DIR, "store.json");

interface StoreShape {
  seq: number;
  activity: ActivityItem[];
  tasks: Task[];
  drafts: Draft[];
  meeting: MeetingLine[];
}

const empty: StoreShape = {
  seq: 0,
  activity: [],
  tasks: [],
  drafts: [],
  meeting: [],
};

// Cache in module scope so concurrent requests in the same process share state.
let cache: StoreShape | null = null;

function load(): StoreShape {
  if (cache) return cache;
  try {
    if (fs.existsSync(DATA_FILE)) {
      cache = JSON.parse(fs.readFileSync(DATA_FILE, "utf8")) as StoreShape;
      return cache;
    }
  } catch {
    /* fall through to empty */
  }
  cache = structuredClone(empty);
  return cache;
}

function persist() {
  if (!cache) return;
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(DATA_FILE, JSON.stringify(cache, null, 2), "utf8");
  } catch (err) {
    console.error("store persist failed", err);
  }
}

function nextId(): number {
  const s = load();
  s.seq += 1;
  return s.seq;
}

const now = () => new Date().toISOString();

// ----------------------------- activity ----------------------------- //
export function logActivity(
  kind: ActivityItem["kind"],
  actor: string,
  content: string,
  target?: string
): ActivityItem {
  const s = load();
  const item: ActivityItem = { id: nextId(), ts: now(), kind, actor, content, target };
  s.activity.push(item);
  persist();
  return item;
}

export function getActivity(sinceId = 0, limit = 300): ActivityItem[] {
  return load()
    .activity.filter((a) => a.id > sinceId)
    .slice(-limit);
}

// ------------------------------- tasks ------------------------------- //
export function createTask(assignedTo: string, description: string): Task {
  const s = load();
  const task: Task = {
    id: nextId(),
    ts: now(),
    assignedTo,
    description,
    status: "in_progress",
  };
  s.tasks.push(task);
  persist();
  return task;
}

export function completeTask(id: number, result: string) {
  const s = load();
  const t = s.tasks.find((x) => x.id === id);
  if (t) {
    t.status = "done";
    t.result = result;
    persist();
  }
}

export function getTasks(): Task[] {
  return [...load().tasks].reverse();
}

// ------------------------------ drafts ------------------------------- //
export function createDraft(
  author: string,
  kind: DraftKind,
  title: string,
  body: string,
  meta: Record<string, unknown> = {},
  image: string | null = null
): Draft {
  const s = load();
  const draft: Draft = {
    id: nextId(),
    ts: now(),
    author,
    kind,
    title,
    body,
    image,
    meta,
    status: "pending",
  };
  s.drafts.push(draft);
  persist();
  return draft;
}

export function getDrafts(): Draft[] {
  return [...load().drafts].reverse();
}

/** Fill in a draft's visual once async generation completes. */
export function updateDraftImage(id: number, image: string | null): Draft | undefined {
  const s = load();
  const d = s.drafts.find((x) => x.id === id);
  if (d) {
    d.image = image;
    if (d.meta) delete (d.meta as Record<string, unknown>).visualPending;
    persist();
  }
  return d;
}

export function setDraftStatus(id: number, status: Draft["status"]): Draft | undefined {
  const s = load();
  const d = s.drafts.find((x) => x.id === id);
  if (d) {
    d.status = status;
    persist();
  }
  return d;
}

// ------------------------------ meeting ------------------------------ //
export function addMeetingLine(
  speakerId: string,
  speaker: string,
  text: string
): MeetingLine {
  const s = load();
  const line: MeetingLine = { id: nextId(), ts: now(), speakerId, speaker, text };
  s.meeting.push(line);
  persist();
  return line;
}

export function getMeeting(limit = 50): MeetingLine[] {
  return load().meeting.slice(-limit);
}

export function recentMeetingContext(limit = 10): string {
  return getMeeting(limit)
    .map((m) => `${m.speaker}: ${m.text}`)
    .join("\n");
}

// ----------------------------- analytics ----------------------------- //
export function snapshot(): StoreShape {
  return load();
}
