import { NextRequest, NextResponse } from "next/server";
import { getCatalogItem } from "@/lib/catalog";
import { canManageOrg } from "@/lib/org";
import { prisma } from "@/lib/db";
import { requireOrg } from "@/lib/session";

export async function POST(req: NextRequest) {
  try {
    const { orgId, role } = await requireOrg();
    if (!canManageOrg(role)) {
      return NextResponse.json({ error: "Only owners/admins can configure the team." }, { status: 403 });
    }

    const { templateIds } = await req.json();
    if (!Array.isArray(templateIds) || !templateIds.length) {
      return NextResponse.json({ error: "Select at least one AI teammate." }, { status: 400 });
    }

    // Must include a manager
    const hasManager = templateIds.some((id: string) => getCatalogItem(id)?.isManager);
    if (!hasManager) {
      return NextResponse.json({ error: "Select at least one manager (Maya)." }, { status: 400 });
    }

    await prisma.orgAIEmployee.deleteMany({ where: { orgId } });

    for (const tid of templateIds) {
      const c = getCatalogItem(tid);
      if (!c) continue;
      await prisma.orgAIEmployee.create({
        data: {
          orgId,
          templateId: c.templateId,
          name: c.name,
          role: c.role,
          department: c.department,
          roleDetail: c.roleDescription,
          gender: c.gender,
          provider: c.defaultProvider,
          voice: c.defaultVoice,
          avatar: c.avatar,
          color: c.color,
          isManager: c.isManager,
          tools: JSON.stringify(c.tools),
        },
      });
    }

    await prisma.organization.update({
      where: { id: orgId },
      data: { onboardingStep: 2 },
    });

    return NextResponse.json({ ok: true, count: templateIds.length });
  } catch (e: any) {
    if (e.message === "UNAUTHORIZED") return NextResponse.json({ error: "Login required." }, { status: 401 });
    if (e.message === "NO_ORG") return NextResponse.json({ error: "No organization." }, { status: 404 });
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
