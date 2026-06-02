import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireOrg } from "@/lib/session";

export async function GET() {
  try {
    const { org, role, userId } = await requireOrg();
    const [members, aiEmployees, providers] = await Promise.all([
      prisma.orgMember.count({ where: { orgId: org.id } }),
      prisma.orgAIEmployee.findMany({ where: { orgId: org.id, enabled: true } }),
      prisma.orgProvider.findMany({ where: { orgId: org.id } }),
    ]);
    return NextResponse.json({
      org: {
        id: org.id,
        orgCode: org.orgCode,
        name: org.name,
        logo: org.logo,
        website: org.website,
        description: org.description,
        product: org.product,
        whatWeDo: org.whatWeDo,
        onboardingDone: org.onboardingDone,
        onboardingStep: org.onboardingStep,
      },
      role,
      userId,
      memberCount: members,
      aiEmployees,
      providers: providers.map((p) => ({
        id: p.id,
        type: p.type,
        provider: p.provider,
        model: p.model,
        employeeId: p.employeeId,
        isDefault: p.isDefault,
        keySet: Boolean(p.apiKey),
      })),
    });
  } catch (e: any) {
    if (e.message === "UNAUTHORIZED") return NextResponse.json({ error: "Login required." }, { status: 401 });
    if (e.message === "NO_ORG") return NextResponse.json({ error: "No organization." }, { status: 404 });
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
