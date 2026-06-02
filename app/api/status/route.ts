import { NextResponse } from "next/server";
import { aiReady, config, providerReady, voiceReady } from "@/lib/config";

export async function GET() {
  return NextResponse.json({
    company: config.companyName,
    model: config.openaiModel,
    aiReady: aiReady(),
    voiceReady: voiceReady(),
    providers: {
      openai: providerReady("openai"),
      anthropic: providerReady("anthropic"),
      gemini: providerReady("gemini"),
    },
  });
}
