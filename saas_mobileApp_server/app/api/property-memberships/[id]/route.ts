import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createAnonClient } from "@/lib/supabase/client";

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user || !auth.token) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id: membershipId } = await context.params;
    if (!membershipId) {
      return NextResponse.json({ error: "Membership id is required" }, { status: 400 });
    }

    const supabase = createAnonClient(auth.token);

    const { data: membership, error } = await supabase
      .from("property_memberships")
      .select("*, users!user_id(full_name, email, phone)")
      .eq("id", membershipId)
      .maybeSingle();

    if (error || !membership) {
      return NextResponse.json({ error: "Membership not found" }, { status: 404 });
    }

    return NextResponse.json({ success: true, data: membership });
  } catch (error) {
    console.error("[property-memberships/[id]] GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/**
 * PATCH /api/property-memberships/[id]
 * Role changes are refused: they go through POST /api/users/update-role (web has no direct
 * membership role write). No app screen calls this route.
 */
export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await getAuthenticatedUser(request);
  if (auth.response || !auth.user) {
    return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  await context.params;
  return NextResponse.json(
    {
      error:
        "Not supported. Use POST /api/users/update-role for role changes and PATCH /api/property-memberships (userId, propertyId) to deactivate.",
    },
    { status: 400 }
  );
}
