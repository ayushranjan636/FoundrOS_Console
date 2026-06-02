import { NextRequest, NextResponse } from "next/server";
import { setDraftStatus } from "@/lib/store";

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  const id = Number(params.id);
  const { action } = await req.json().catch(() => ({ action: "" }));
  const status = action === "approve" ? "approved" : action === "reject" ? "rejected" : null;
  if (!status) {
    return NextResponse.json({ error: "Invalid action." }, { status: 400 });
  }
  const draft = setDraftStatus(id, status);
  if (!draft) {
    return NextResponse.json({ error: "Draft not found." }, { status: 404 });
  }
  return NextResponse.json({ status });
}
