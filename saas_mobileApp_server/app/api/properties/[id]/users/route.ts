import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkPropertyUserManager } from "@/app/api/users/_lib/managementRoles";

/**
 * GET /api/properties/[id]/users
 * Lightweight active-member list used by pickers (ticket @mentions, meeting-room credits).
 * Any property member may read names/roles; contact details (email, phone) are only returned
 * to user managers, matching who can read the web user directory (web users/list:73-76).
 * The Users screen itself reads GET /api/users/list (manager-only, includes pending users).
 */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id: propertyId } = await context.params;
    if (!propertyId) {
      return NextResponse.json({ error: "Property id is required" }, { status: 400 });
    }

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const manager = await checkPropertyUserManager(auth.user.id, propertyId);
    const includeContact = manager.ok;

    const admin = createAdminClient();

    const { data: members, error } = await admin
      .from("property_memberships")
      .select(`
        role,
        is_active,
        created_at,
        user:users!user_id(
          id,
          full_name,
          email,
          phone,
          user_photo_url,
          deleted_at
        )
      `)
      .eq("property_id", propertyId)
      .eq("is_active", true)
      .order("created_at", { ascending: false });

    if (error) {
      console.error("[properties/[id]/users] error:", error);
      return NextResponse.json({ error: "Failed to fetch users" }, { status: 500 });
    }

    // Flat structure; soft-deleted users are dropped like the web directory.
    const users = ((members ?? []) as any[])
      .filter((m) => m.user?.id && !m.user?.deleted_at)
      .map((m: any) => ({
        role: m.role,
        is_active: m.is_active,
        created_at: m.created_at,
        user_id: m.user.id,
        full_name: m.user.full_name,
        email: includeContact ? m.user.email : undefined,
        phone: includeContact ? m.user.phone : undefined,
        user_photo_url: m.user.user_photo_url,
      }));

    return NextResponse.json({
      success: true,
      data: users
    });
  } catch (error) {
    console.error("[properties/[id]/users] error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
