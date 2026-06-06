export interface MeetingTemplate {
  id: string;
  label: string;
  description: string;
  agents: string[];
  inviteHumans?: boolean;
}

export const MEETING_TEMPLATES: MeetingTemplate[] = [
  {
    id: "weekly-standup",
    label: "Weekly standup",
    description: "Manager + full AI team — yesterday, today, blockers.",
    agents: ["maitri", "riya", "tara", "veer", "kabir", "maya"],
  },
  {
    id: "launch-week",
    label: "Launch week",
    description: "Riya + Tara + Maya for post, strategy, and review.",
    agents: ["maitri", "riya", "tara", "maya"],
  },
  {
    id: "outreach-sprint",
    label: "Outreach sprint",
    description: "Veer leads sheet + Kabir email follow-ups.",
    agents: ["maitri", "veer", "kabir"],
  },
];
