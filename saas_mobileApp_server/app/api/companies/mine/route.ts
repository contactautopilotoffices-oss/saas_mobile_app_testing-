import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser } from "@/lib/auth";

/**
 * GET /api/companies/mine?propertyId=… — the signed-in client's own company and its members (owner 2026-12-08:
 * "client can see their company employees"). Read-only and narrow on purpose: the caller must be a member of the
 * company (company_members), and only that company's members are returned, never other companies at the property.
 * With propertyId, the company at that property is used; otherwise the caller's first company.
 * 200 { success, company: null, members: [] } when the caller belongs to no company.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const propertyId = request.nextUrl.searchParams.get("propertyId");
    const admin = createAdminClient();

    const { data: memberships, error: memberError } = await admin
      .from("company_members")
      .select("company_id, role, company:companies(id, name, logo_url, property_id, contact_email, contact_phone)")
      .eq("user_id", auth.user.id);
    if (memberError) {
      console.error("[saas-mobile-server] companies/mine membership error:", memberError);
      return NextResponse.json({ error: "Could not load your company" }, { status: 500 });
    }

    const rows = (memberships ?? []).filter((m: any) => m.company);
    const mine: any =
      (propertyId ? rows.find((m: any) => m.company?.property_id === propertyId) : null) ?? (propertyId ? null : rows[0]) ?? null;
    if (!mine) {
      return NextResponse.json({ success: true, company: null, members: [] });
    }

    const { data: members, error: listError } = await admin
      .from("company_members")
      .select("user_id, role, created_at, user:users(id, full_name, email, phone, user_photo_url)")
      .eq("company_id", mine.company_id);
    if (listError) {
      console.error("[saas-mobile-server] companies/mine members error:", listError);
      return NextResponse.json({ error: "Could not load your company's people" }, { status: 500 });
    }

    const list = (members ?? [])
      .filter((m: any) => m.user)
      .map((m: any) => ({
        userId: m.user_id,
        role: String(m.role || "member"),
        joinedAt: m.created_at,
        name: m.user.full_name || m.user.email || "Member",
        email: m.user.email || null,
        phone: m.user.phone || null,
        photoUrl: m.user.user_photo_url || null,
        isMe: m.user_id === auth.user!.id,
      }))
      .sort((a, b) => Number(b.isMe) - Number(a.isMe) || (a.role === "admin" ? -1 : 0) - (b.role === "admin" ? -1 : 0) || a.name.localeCompare(b.name));

    const c = mine.company;
    return NextResponse.json({
      success: true,
      company: {
        id: c.id,
        name: c.name,
        logoUrl: c.logo_url ?? null,
        propertyId: c.property_id,
        contactEmail: c.contact_email ?? null,
        contactPhone: c.contact_phone ?? null,
        myRole: String(mine.role || "member"),
      },
      members: list,
    });
  } catch (error) {
    console.error("[saas-mobile-server] companies/mine GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
