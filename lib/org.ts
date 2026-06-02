import { customAlphabet } from "nanoid";

const gen = customAlphabet("ABCDEFGHJKLMNPQRSTUVWXYZ23456789", 6);

export function generateOrgCode() {
  return `SLATE-${gen()}`;
}

export type OrgRole = "owner" | "admin" | "member";

export function canManageOrg(role: string) {
  return role === "owner" || role === "admin";
}
