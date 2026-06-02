import { NextRequest, NextResponse } from "next/server";
import { runMeeting } from "@/lib/agents";
import { aiReady } from "@/lib/config";
import { getEmployee } from "@/lib/employees";
import { speechToText, textToSpeech } from "@/lib/sarvam";
import { addMeetingLine, logActivity } from "@/lib/store";
import type { MeetingReply } from "@/lib/types";

export async function POST(req: NextRequest) {
  if (!aiReady()) {
    return NextResponse.json(
      { error: "No AI provider is configured. Add a key on the Settings page." },
      { status: 400 }
    );
  }

  let userText = "";
  let participantIds: string[] | undefined;
  try {
    const form = await req.formData();
    const typed = form.get("text");
    const audio = form.get("audio");
    const rawParticipants = form.get("participantIds");
    if (typeof rawParticipants === "string" && rawParticipants.trim()) {
      try {
        const parsed = JSON.parse(rawParticipants);
        if (Array.isArray(parsed) && parsed.length) {
          participantIds = parsed.map(String).filter((id) => getEmployee(id));
        }
      } catch {
        /* ignore bad JSON */
      }
    }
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

  if (!userText) {
    return NextResponse.json(
      { error: "I couldn't hear anything. Try again, or type your message." },
      { status: 400 }
    );
  }

  addMeetingLine("you", "You", userText);
  logActivity("meeting", "You", userText);

  let result;
  try {
    result = await runMeeting(userText, participantIds);
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "The team couldn't respond." },
      { status: 500 }
    );
  }

  // Log the transcript in order, then synthesize all voices in parallel for speed.
  const allowed = participantIds?.length ? new Set(participantIds) : null;
  const speakers = result.conversation
    .map((u) => ({ emp: getEmployee(u.id), text: u.text }))
    .filter((x) => x.emp && (!allowed || allowed.has(x.emp.id)))
    .map((x) => ({ emp: x.emp!, text: x.text }));

  for (const s of speakers) {
    addMeetingLine(s.emp.id, s.emp.name, s.text);
    logActivity("meeting", s.emp.name, s.text, "You");
  }

  const replies: MeetingReply[] = await Promise.all(
    speakers.map(async (s) => ({
      id: s.emp.id,
      name: s.emp.name,
      role: s.emp.role,
      avatar: s.emp.avatar,
      color: s.emp.color,
      gender: s.emp.gender,
      text: s.text,
      audio: await textToSpeech(s.text, s.emp.voice),
    }))
  );

  return NextResponse.json({
    userText,
    replies,
    confirmed: result.confirmed,
    artifacts: result.artifacts,
  });
}
