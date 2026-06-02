import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireOrg } from "@/lib/session";

export async function GET() {
  try {
    const { orgId, userId } = await requireOrg();
    const rows = await prisma.orgMember.findMany({
      where: { orgId },
      include: { user: { select: { id: true, name: true, email: true } } },
      orderBy: { joinedAt: "asc" },
    });
    return NextResponse.json({
      members: rows.map((m) => ({
        id: m.user.id,
        name: m.user.name,
        email: m.user.email,
        role: m.role,
        isYou: m.user.id === userId,
      })),
    });
  } catch (e: any) {
    if (e.message === "UNAUTHORIZED") return NextResponse.json({ error: "Login required." }, { status: 401 });
    if (e.message === "NO_ORG") return NextResponse.json({ error: "No organization." }, { status: 404 });
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
