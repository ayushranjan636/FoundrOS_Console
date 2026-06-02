import { NextRequest, NextResponse } from "next/server";
import { getActivity } from "@/lib/store";

export async function GET(req: NextRequest) {
  const since = Number(req.nextUrl.searchParams.get("since") || "0");
  return NextResponse.json({ items: getActivity(since) });
}
