import { NextRequest, NextResponse } from "next/server";
import { generateOrgCode } from "@/lib/org";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/session";

export async function POST(req: NextRequest) {
  try {
    const { userId } = await requireUser();
    const { name } = await req.json();
    if (!name?.trim()) {
      return NextResponse.json({ error: "Organization name is required." }, { status: 400 });
    }

    let orgCode = generateOrgCode();
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const org = await prisma.organization.create({
          data: {
            orgCode,
            name: name.trim(),
            onboardingStep: 1,
            members: { create: { userId, role: "owner" } },
          },
        });

        return NextResponse.json({ orgId: org.id, orgCode: org.orgCode, name: org.name });
      } catch (e: any) {
        if (e.code === "P2002" && attempt < 4) {
          orgCode = generateOrgCode();
          continue;
        }
        throw e;
      }
    }
  } catch (e: any) {
    if (e.message === "UNAUTHORIZED") return NextResponse.json({ error: "Login required." }, { status: 401 });
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
