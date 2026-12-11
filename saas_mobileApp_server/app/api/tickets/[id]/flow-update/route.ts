import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";

/**
 * PATCH /api/tickets/[id]/flow-update — RETIRED.
 *
 * This route wrote `status` / `assigned_to` straight to the tickets table with none of
 * web's side effects (work_started_at / resolved_at, validation reset, activity log,
 * the validation step, notifications). The Flow Map now calls the same routes the
 * rest of the app uses:
 *   - start work      → POST  /api/tickets/[id]/start-work
 *   - complete        → POST  /api/tickets/[id]/resolve
 *   - other status    → PATCH /api/tickets/[id]  { status }
 *   - (un)assign      → POST  /api/tickets/reassign
 * It no longer writes anything; old app builds get a clear error instead.
 */
export async function PATCH(request: NextRequest) {
  const auth = await getAuthenticatedUser(request);
  if (auth.response || !auth.user) {
    return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return NextResponse.json(
    { error: "This app version can't move tickets from the Flow Map. Please update the app or change the status from the ticket screen." },
    { status: 410 }
  );
}
