import { NextRequest, NextResponse } from "next/server";
import { canManageOrg } from "@/lib/org";
import { prisma } from "@/lib/db";
import { requireOrg } from "@/lib/session";

export async function POST(req: NextRequest) {
  try {
    const { orgId, role } = await requireOrg();
    if (!canManageOrg(role)) {
      return NextResponse.json({ error: "Only owners/admins can configure providers." }, { status: 403 });
    }

    const { providers } = await req.json();
    if (!Array.isArray(providers)) {
      return NextResponse.json({ error: "Invalid providers." }, { status: 400 });
    }

    await prisma.orgProvider.deleteMany({ where: { orgId } });

    for (const p of providers) {
      if (!p.type || !p.provider) continue;
      await prisma.orgProvider.create({
        data: {
          orgId,
          type: p.type,
          provider: p.provider,
          model: p.model || null,
          apiKey: p.apiKey?.trim() || null,
          employeeId: p.employeeId || null,
          isDefault: Boolean(p.isDefault),
        },
      });
    }

    await prisma.organization.update({
      where: { id: orgId },
      data: { onboardingStep: 3 },
    });

    return NextResponse.json({ ok: true });
  } catch (e: any) {
    if (e.message === "UNAUTHORIZED") return NextResponse.json({ error: "Login required." }, { status: 401 });
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
