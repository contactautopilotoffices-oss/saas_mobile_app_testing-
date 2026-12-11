import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { canManageProperty } from "@/lib/authorization";

const REMINDER_CHANNELS = ["push", "whatsapp", "email"];

/**
 * GET /api/checklist/settings?propertyId=...
 * Port of web GET /api/properties/[propertyId]/checklist-settings (same defaults when no row exists).
 * Any member of the property can read (the runner/detail screens need approver and mode).
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const propertyId = request.nextUrl.searchParams.get("propertyId");
    if (!propertyId) return NextResponse.json({ error: "Missing propertyId" }, { status: 400 });
    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const admin = createAdminClient();
    const { data: settings, error } = await admin
      .from("checklist_property_settings")
      .select("*, approver:users!approver_user_id(id, full_name, email)")
      .eq("property_id", propertyId)
      .maybeSingle();
    if (error) return NextResponse.json({ error: "Failed to load checklist settings" }, { status: 500 });

    if (!settings) {
      const { data: prop } = await admin
        .from("properties")
        .select("id, organization_id, checklist_mode")
        .eq("id", propertyId)
        .maybeSingle();
      return NextResponse.json({
        success: true,
        settings: {
          property_id: propertyId,
          organization_id: prop?.organization_id ?? null,
          checklist_mode: prop?.checklist_mode || "basic",
          reminder_enabled: true,
          reminder_lead_time_mins: 15,
          reminder_channels: ["push"],
          approver_required: false,
          approver_user_id: null,
          ai_scoring_enabled: false,
          ai_scoring_threshold: 70,
          cad_enabled: false,
          timezone: "Asia/Kolkata",
        },
      });
    }

    return NextResponse.json({ success: true, settings });
  } catch (error) {
    console.error("[saas-mobile-server] checklist settings GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/**
 * PUT /api/checklist/settings
 * Port of web PUT checklist-settings: upserts checklist_property_settings on property_id and
 * keeps properties.checklist_mode in sync. Web only checks sign-in; here the caller must be
 * able to manage the property (same gate as template edits), and values are validated.
 */
export async function PUT(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const body = await request.json().catch(() => ({}));
    const propertyId = body?.propertyId || body?.property_id;
    if (!propertyId) return NextResponse.json({ error: "Missing propertyId" }, { status: 400 });
    if (!(await canManageProperty(auth.user.id, propertyId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const admin = createAdminClient();
    const { data: prop } = await admin.from("properties").select("id, organization_id").eq("id", propertyId).maybeSingle();
    if (!prop) return NextResponse.json({ error: "Property not found" }, { status: 404 });

    const payload: Record<string, any> = {
      property_id: propertyId,
      organization_id: prop.organization_id,
      updated_at: new Date().toISOString(),
    };

    if (body.checklist_mode !== undefined) {
      if (!["basic", "advanced"].includes(body.checklist_mode)) {
        return NextResponse.json({ error: "Invalid checklist_mode" }, { status: 400 });
      }
      payload.checklist_mode = body.checklist_mode;
    }
    for (const key of ["reminder_enabled", "approver_required", "ai_scoring_enabled", "cad_enabled"]) {
      if (body[key] !== undefined) payload[key] = !!body[key];
    }
    if (body.reminder_lead_time_mins !== undefined) {
      const mins = Number(body.reminder_lead_time_mins);
      if (!Number.isInteger(mins) || mins < 1 || mins > 1440) {
        return NextResponse.json({ error: "Invalid reminder_lead_time_mins" }, { status: 400 });
      }
      payload.reminder_lead_time_mins = mins;
    }
    if (body.reminder_channels !== undefined) {
      if (!Array.isArray(body.reminder_channels)) return NextResponse.json({ error: "Invalid reminder_channels" }, { status: 400 });
      payload.reminder_channels = body.reminder_channels.filter((c: any) => REMINDER_CHANNELS.includes(c));
    }
    if (body.ai_scoring_threshold !== undefined) {
      const t = Number(body.ai_scoring_threshold);
      if (!Number.isFinite(t) || t < 0 || t > 100) return NextResponse.json({ error: "Invalid ai_scoring_threshold" }, { status: 400 });
      payload.ai_scoring_threshold = Math.round(t);
    }
    if (body.approver_user_id !== undefined) {
      if (body.approver_user_id) {
        // The approver must be an active member of this property
        const { data: member } = await admin
          .from("property_memberships")
          .select("user_id")
          .eq("property_id", propertyId)
          .eq("user_id", body.approver_user_id)
          .or("is_active.eq.true,is_active.is.null")
          .maybeSingle();
        if (!member) return NextResponse.json({ error: "Approver must be a member of this property" }, { status: 400 });
      }
      payload.approver_user_id = body.approver_user_id || null;
    }
    if (body.timezone !== undefined) payload.timezone = String(body.timezone);

    const { data: updated, error: upsertError } = await admin
      .from("checklist_property_settings")
      .upsert(payload, { onConflict: "property_id" })
      .select()
      .single();
    if (upsertError) {
      console.error("[saas-mobile-server] checklist settings upsert error:", upsertError);
      return NextResponse.json({ error: "Failed to save checklist settings" }, { status: 500 });
    }

    if (payload.checklist_mode) {
      const { error: propError } = await admin.from("properties").update({ checklist_mode: payload.checklist_mode }).eq("id", propertyId);
      if (propError) console.error("[saas-mobile-server] checklist_mode sync error:", propError);
    }

    return NextResponse.json({ success: true, settings: updated });
  } catch (error) {
    console.error("[saas-mobile-server] checklist settings PUT error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
