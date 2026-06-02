import { NextResponse } from "next/server";
import { requireOrg } from "@/lib/session";
import { getOrgUsageSummary } from "@/lib/usage";

export async function GET() {
  try {
    const { orgId } = await requireOrg();
    const summary = await getOrgUsageSummary(orgId);
    return NextResponse.json(summary);
  } catch (e: any) {
    if (e.message === "UNAUTHORIZED") return NextResponse.json({ error: "Login required." }, { status: 401 });
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
