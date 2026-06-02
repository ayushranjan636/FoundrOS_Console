import { ALL_EMPLOYEES } from "./employees";
import { snapshot } from "./store";

export interface EmployeeStat {
  id: string;
  name: string;
  role: string;
  avatar: string;
  color: string;
  tasksDone: number;
  drafts: number;
  messages: number;
  lastActive: string | null;
}

export interface Analytics {
  totals: {
    tasks: number;
    tasksDone: number;
    drafts: number;
    meetings: number;
    messages: number;
  };
  draftsByKind: { name: string; value: number }[];
  perEmployee: EmployeeStat[];
  activityByDay: { day: string; events: number }[];
}

const KIND_LABELS: Record<string, string> = {
  social_post: "Social posts",
  email: "Emails",
  marketing_plan: "Marketing plans",
  sales_pitch: "Sales pitches",
};

export function computeAnalytics(): Analytics {
  const s = snapshot();

  const draftsByKindMap = new Map<string, number>();
  for (const d of s.drafts) {
    draftsByKindMap.set(d.kind, (draftsByKindMap.get(d.kind) || 0) + 1);
  }
  const draftsByKind = Array.from(draftsByKindMap.entries()).map(([kind, value]) => ({
    name: KIND_LABELS[kind] || kind,
    value,
  }));

  const perEmployee: EmployeeStat[] = ALL_EMPLOYEES.map((e) => {
    const tasksDone = s.tasks.filter(
      (t) => t.assignedTo === e.name && t.status === "done"
    ).length;
    const drafts = s.drafts.filter((d) => d.author === e.name).length;
    const acts = s.activity.filter((a) => a.actor === e.name);
    const messages = acts.length;
    const lastActive = acts.length ? acts[acts.length - 1].ts : null;
    return {
      id: e.id,
      name: e.name,
      role: e.role,
      avatar: e.avatar,
      color: e.color,
      tasksDone,
      drafts,
      messages,
      lastActive,
    };
  });

  // events per day (last 7 days)
  const byDay = new Map<string, number>();
  for (const a of s.activity) {
    const day = a.ts.slice(0, 10);
    byDay.set(day, (byDay.get(day) || 0) + 1);
  }
  const days: { day: string; events: number }[] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const key = d.toISOString().slice(0, 10);
    days.push({
      day: d.toLocaleDateString(undefined, { weekday: "short" }),
      events: byDay.get(key) || 0,
    });
  }

  return {
    totals: {
      tasks: s.tasks.length,
      tasksDone: s.tasks.filter((t) => t.status === "done").length,
      drafts: s.drafts.length,
      meetings: s.meeting.length,
      messages: s.activity.filter((a) => a.kind === "message").length,
    },
    draftsByKind,
    perEmployee,
    activityByDay: days,
  };
}
