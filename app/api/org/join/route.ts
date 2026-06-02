import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/session";

export async function POST(req: NextRequest) {
  try {
    const { userId } = await requireUser();
    const { orgCode } = await req.json();
    if (!orgCode?.trim()) {
      return NextResponse.json({ error: "Organization ID is required." }, { status: 400 });
    }

    const org = await prisma.organization.findUnique({
      where: { orgCode: orgCode.trim().toUpperCase() },
    });
    if (!org) {
      return NextResponse.json({ error: "Organization not found. Check the ID." }, { status: 404 });
    }

    const existing = await prisma.orgMember.findUnique({
      where: { orgId_userId: { orgId: org.id, userId } },
    });
    if (existing) {
      return NextResponse.json({ orgId: org.id, orgCode: org.orgCode, alreadyMember: true });
    }

    await prisma.orgMember.create({
      data: { orgId: org.id, userId, role: "member" },
    });

    return NextResponse.json({
      orgId: org.id,
      orgCode: org.orgCode,
      name: org.name,
      onboardingDone: org.onboardingDone,
    });
  } catch (e: any) {
    if (e.message === "UNAUTHORIZED") return NextResponse.json({ error: "Login required." }, { status: 401 });
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
