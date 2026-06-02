import { NextRequest, NextResponse } from "next/server";
import { handleDirectMessage, handleMessage } from "@/lib/agents";
import { aiReady } from "@/lib/config";
import { getEmployee } from "@/lib/employees";

export async function POST(req: NextRequest) {
  if (!aiReady()) {
    return NextResponse.json(
      { error: "OpenAI API key is not set. Add it on the Settings page." },
      { status: 400 }
    );
  }
  const { message, employeeId } = await req.json();
  if (!message || !String(message).trim()) {
    return NextResponse.json({ error: "Message is empty." }, { status: 400 });
  }
  if (employeeId && !getEmployee(employeeId)) {
    return NextResponse.json({ error: "Employee not found." }, { status: 404 });
  }
  try {
    const reply = employeeId
      ? await handleDirectMessage(String(employeeId), String(message).trim())
      : await handleMessage(String(message).trim());
    return NextResponse.json({ reply });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Failed" }, { status: 500 });
  }
}
