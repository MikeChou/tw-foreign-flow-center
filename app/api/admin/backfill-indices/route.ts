import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * One-off official market-index history backfill has completed.
 * The writer endpoint is intentionally retired to prevent further writes.
 */
export async function GET() {
  return NextResponse.json(
    { error: "This one-time historical backfill endpoint has been retired." },
    { status: 410, headers: { "Cache-Control": "no-store" } },
  );
}
