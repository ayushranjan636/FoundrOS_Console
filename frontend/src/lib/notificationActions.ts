import { api } from "../api/client";

export type QuickNotif = {
  id: string;
  requiresAction?: boolean;
  actionType?: string;
};

export async function runNotificationAction(id: string, action: string, actionType?: string) {
  if (actionType === "standup_start") {
    return api(`/workspace/automation/notifications/${id}/action`, {
      method: "POST",
      body: JSON.stringify({ action }),
    });
  }
  return api(`/workspace/notifications/${id}/action`, {
    method: "POST",
    body: JSON.stringify({ action }),
  });
}

export function quickActionButtons(n: QuickNotif): { action: string; label: string; primary?: boolean }[] {
  if (!n.requiresAction) return [];
  if (n.actionType === "draft_review") {
    return [
      { action: "approve", label: "Approve draft", primary: true },
      { action: "send", label: "Send email" },
    ];
  }
  if (n.actionType === "task_done") {
    return [{ action: "done", label: "Mark done", primary: true }];
  }
  if (n.actionType === "standup_start") {
    return [
      { action: "approve", label: "Start without me", primary: true },
      { action: "dismiss", label: "Dismiss" },
    ];
  }
  return [];
}
