import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireOrg } from "@/lib/session";

export async function GET() {
  try {
    const { orgId } = await requireOrg();
    const tasks = await prisma.task.findMany({
      where: { orgId },
      include: { user: true, aiEmployee: true },
      orderBy: { updatedAt: "desc" },
    });
    return NextResponse.json({ tasks });
  } catch (e: any) {
    if (e.message === "UNAUTHORIZED") return NextResponse.json({ error: "Login required." }, { status: 401 });
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const { orgId, userId } = await requireOrg();
    const body = await req.json();
    const task = await prisma.task.create({
      data: {
        orgId,
        title: body.title,
        description: body.description || null,
        status: body.status || "todo",
        priority: body.priority || "medium",
        assigneeType: body.assigneeType || "ai",
        userId: body.assigneeType === "user" ? body.assigneeId || userId : null,
        aiEmployeeId: body.assigneeType === "ai" ? body.assigneeId : null,
        kpiTag: body.kpiTag || null,
      },
      include: { user: true, aiEmployee: true },
    });
    return NextResponse.json({ task });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
