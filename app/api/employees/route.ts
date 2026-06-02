import { NextResponse } from "next/server";
import { ALL_EMPLOYEES } from "@/lib/employees";

export async function GET() {
  const employees = ALL_EMPLOYEES.map((e) => ({
    id: e.id,
    name: e.name,
    role: e.role,
    department: e.department,
    emoji: e.emoji,
    gender: e.gender,
    provider: e.provider,
    avatar: e.avatar,
    color: e.color,
    isManager: e.isManager,
  }));
  return NextResponse.json({ employees });
}
