import { NextResponse } from "next/server";
import { EMPLOYEE_CATALOG } from "@/lib/catalog";

export async function GET() {
  return NextResponse.json({ catalog: EMPLOYEE_CATALOG });
}
