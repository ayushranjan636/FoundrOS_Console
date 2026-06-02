import { NextRequest, NextResponse } from "next/server";
import { canManageOrg } from "@/lib/org";
import { prisma } from "@/lib/db";
import { requireOrg } from "@/lib/session";

export async function POST(req: NextRequest) {
  try {
    const { orgId, role } = await requireOrg();
    if (!canManageOrg(role)) {
      return NextResponse.json({ error: "Only owners/admins can update company profile." }, { status: 403 });
    }

    const body = await req.json();
    await prisma.organization.update({
      where: { id: orgId },
      data: {
        name: body.name?.trim() || undefined,
        logo: body.logo?.trim() || null,
        website: body.website?.trim() || null,
        description: body.description?.trim() || null,
        product: body.product?.trim() || null,
        whatWeDo: body.whatWeDo?.trim() || null,
        onboardingStep: 4,
        onboardingDone: true,
      },
    });

    return NextResponse.json({ ok: true, onboardingDone: true });
  } catch (e: any) {
    if (e.message === "UNAUTHORIZED") return NextResponse.json({ error: "Login required." }, { status: 401 });
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
