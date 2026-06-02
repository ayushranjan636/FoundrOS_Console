import { NextRequest, NextResponse } from "next/server";
import { handleDirectMessage } from "@/lib/agents";
import { aiReady } from "@/lib/config";
import { getEmployee } from "@/lib/employees";
import { speechToText, textToSpeech } from "@/lib/sarvam";
import { logActivity } from "@/lib/store";

export async function POST(req: NextRequest) {
  if (!aiReady()) {
    return NextResponse.json(
      { error: "No AI provider is configured. Add a key on the Settings page." },
      { status: 400 }
    );
  }

  let userText = "";
  let employeeId = "";
  try {
    const form = await req.formData();
    employeeId = String(form.get("employeeId") || "");
    const typed = form.get("text");
    const audio = form.get("audio");
    if (typeof typed === "string" && typed.trim()) {
      userText = typed.trim();
    } else if (audio && audio instanceof File) {
      userText = await speechToText(audio);
    }
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Could not read your audio." },
      { status: 400 }
    );
  }

  const emp = getEmployee(employeeId as any);
  if (!emp) {
    return NextResponse.json({ error: "Employee not found." }, { status: 404 });
  }

  if (!userText) {
    return NextResponse.json(
      { error: "I couldn't hear anything. Try again, or type your message." },
      { status: 400 }
    );
  }

  logActivity("message", "You", userText, emp.name);

  let replyText: string;
  try {
    replyText = await handleDirectMessage(employeeId, userText);
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Could not get a response." },
      { status: 500 }
    );
  }

  const audio = await textToSpeech(replyText, emp.voice);

  return NextResponse.json({
    userText,
    reply: {
      id: emp.id,
      name: emp.name,
      role: emp.role,
      avatar: emp.avatar,
      color: emp.color,
      gender: emp.gender,
      text: replyText,
      audio,
    },
  });
}
