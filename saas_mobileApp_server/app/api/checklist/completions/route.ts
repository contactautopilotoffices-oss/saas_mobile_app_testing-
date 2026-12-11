import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { canManageProperty } from "@/lib/authorization";

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const propertyId = request.nextUrl.searchParams.get("propertyId");
    const templateId = request.nextUrl.searchParams.get("templateId");
    if (!propertyId) return NextResponse.json({ error: "Missing propertyId" }, { status: 400 });
    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const admin = createAdminClient();
    let query = admin
      .from("sop_completions")
      .select("*, user:users!completed_by(id, full_name), items:sop_completion_items(*)")
      .eq("property_id", propertyId)
      .order("completed_at", { ascending: false })
      .limit(50);

    if (templateId) {
      query = query.eq("template_id", templateId);
    }

    const { data, error } = await query;
    if (error) return NextResponse.json({ error: "Failed to fetch completions" }, { status: 500 });
    return NextResponse.json({ completions: data ?? [] });
  } catch (error) {
    console.error("[saas-mobile-server] checklist completions GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const body = await request.json();
    const propertyId = body.propertyId || body.property_id;
    if (!propertyId || !body.template_id) return NextResponse.json({ error: "Missing checklist fields" }, { status: 400 });

    if (!(await canManageProperty(auth.user.id, propertyId))) {
      const access = await getPropertyAccess(auth.user.id, propertyId);
      const accessAllowed = access.authorized && body.completed_by === auth.user.id;
      if (!accessAllowed) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const admin = createAdminClient();
    const templateId = body.template_id;
    const completionSelect = "*, user:users!completed_by(id, full_name), items:sop_completion_items(*)";

    // Mirrors web POST /api/properties/[propertyId]/sop/completions: the server works out the
    // slot and due_at in IST, resumes the pre-generated slot if one exists, and only creates one
    // as a fallback. Items are cloned by the fn_clone_sop_checklist_items trigger; we only self-heal.
    const [{ data: property }, { data: template }] = await Promise.all([
      admin.from("properties").select("organization_id").eq("id", propertyId).maybeSingle(),
      admin
        .from("sop_templates")
        .select("id, frequency, start_time, end_time, items:sop_checklist_items(id)")
        .eq("id", templateId)
        .eq("property_id", propertyId)
        .maybeSingle(),
    ]);
    if (!property) return NextResponse.json({ error: "Property not found" }, { status: 404 });
    if (!template) return NextResponse.json({ error: "Template not found" }, { status: 404 });

    const now = new Date();
    const istNow = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
    const nowMins = istNow.getUTCHours() * 60 + istNow.getUTCMinutes();
    const istDate = (d: Date) => new Date(d.getTime() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);

    const startTime: string | null = (template as any).start_time;
    const endTime: string | null = (template as any).end_time;

    // Overnight shifts: before the end time, the run belongs to yesterday's date
    let effectiveDate = istDate(now);
    if (startTime && endTime) {
      const [sH, sM] = startTime.slice(0, 5).split(":").map(Number);
      const [eH, eM] = endTime.slice(0, 5).split(":").map(Number);
      if (eH * 60 + eM < sH * 60 + sM && nowMins < eH * 60 + eM) {
        effectiveDate = istDate(new Date(now.getTime() - 86400000));
      }
    }
    const finalCompletionDate: string = body.completion_date || effectiveDate;

    let slotTime: string;
    let dueAt: string;
    const hourlyMatch = (template as any).frequency?.match(/^every_(\d+)_hours?$/);
    if (hourlyMatch && startTime) {
      const intervalH = parseInt(hourlyMatch[1]);
      const [sH, sM] = startTime.slice(0, 5).split(":").map(Number);
      const startMins = sH * 60 + sM;
      const [eH, eM] = (endTime || "23:59").slice(0, 5).split(":").map(Number);
      const endMins = eH * 60 + eM;
      let adjustedNowMins = nowMins;
      if (endMins < startMins && nowMins < startMins) adjustedNowMins += 1440;
      const slotStartTotalMins = startMins + Math.floor((adjustedNowMins - startMins) / (intervalH * 60)) * intervalH * 60;
      const slotH = Math.floor(slotStartTotalMins / 60) % 24;
      const slotM = slotStartTotalMins % 60;
      let slotDateStr = finalCompletionDate;
      if (slotStartTotalMins >= 1440) {
        const d = new Date(finalCompletionDate);
        d.setDate(d.getDate() + 1);
        slotDateStr = d.toISOString().split("T")[0];
      }
      slotTime = `${String(slotH).padStart(2, "0")}:${String(slotM).padStart(2, "0")}:00`;
      dueAt = new Date(`${slotDateStr}T${slotTime}+05:30`).toISOString();
    } else {
      slotTime = startTime ? (startTime.length === 5 ? `${startTime}:00` : startTime) : "00:00:00";
      dueAt = new Date(`${finalCompletionDate}T${slotTime}+05:30`).toISOString();
    }

    // Resume: exact slot by due_at, then any pending/in-progress run for the date, then any run for the date
    let { data: existingCompletion } = await admin
      .from("sop_completions")
      .select(completionSelect)
      .eq("template_id", templateId)
      .eq("due_at", dueAt)
      .maybeSingle();

    if (!existingCompletion) {
      const { data: pendingData } = await admin
        .from("sop_completions")
        .select(completionSelect)
        .eq("template_id", templateId)
        .eq("property_id", propertyId)
        .eq("completion_date", finalCompletionDate)
        .in("status", ["pending", "in_progress"])
        .order("created_at", { ascending: false })
        .limit(1);
      existingCompletion = pendingData?.[0] ?? null;
      if (!existingCompletion) {
        const { data } = await admin
          .from("sop_completions")
          .select(completionSelect)
          .eq("template_id", templateId)
          .eq("property_id", propertyId)
          .eq("completion_date", finalCompletionDate)
          .order("created_at", { ascending: false })
          .limit(1);
        existingCompletion = data?.[0] ?? null;
      }
    }

    if (!existingCompletion) {
      // Fallback for a slot the scheduler did not pre-generate
      const { data: newCompletion, error: insertError } = await admin
        .from("sop_completions")
        .insert({
          template_id: templateId,
          property_id: propertyId,
          organization_id: property.organization_id,
          due_at: dueAt,
          completion_date: finalCompletionDate,
          slot_time: slotTime,
          status: "pending",
        })
        .select("id")
        .single();
      // A unique-constraint error means another device just created it
      const lookupId = newCompletion?.id;
      const { data: created } = lookupId
        ? await admin.from("sop_completions").select(completionSelect).eq("id", lookupId).single()
        : await admin.from("sop_completions").select(completionSelect).eq("template_id", templateId).eq("due_at", dueAt).maybeSingle();
      if (!created) {
        console.error("[saas-mobile-server] checklist start insert error:", insertError);
        return NextResponse.json({ error: "Failed to start checklist" }, { status: 500 });
      }
      existingCompletion = created;
    }

    // Self-heal: add completion items for any template item that has none
    const existingItemIds = new Set((existingCompletion.items || []).map((i: any) => i.checklist_item_id));
    const missing = ((template as any).items || []).filter((ti: any) => !existingItemIds.has(ti.id));
    if (missing.length > 0) {
      await admin.from("sop_completion_items").insert(
        missing.map((ti: any) => ({ completion_id: existingCompletion.id, checklist_item_id: ti.id, is_checked: false })),
      );
      const { data: healed } = await admin.from("sop_completions").select(completionSelect).eq("id", existingCompletion.id).single();
      if (healed) existingCompletion = healed;
    }

    if (existingCompletion.status === "pending" || existingCompletion.status === "missed") {
      const [sH, sM] = (startTime ?? "00:00").slice(0, 5).split(":").map(Number);
      const [eH, eM] = (endTime ?? "23:59").slice(0, 5).split(":").map(Number);
      const startM = sH * 60 + sM;
      const endM = eH * 60 + eM;
      const isAfterWindow = endM <= startM ? nowMins >= endM && nowMins < startM : nowMins >= endM;
      const isLate = existingCompletion.status === "missed" || isAfterWindow;
      const startedAt = new Date().toISOString();
      await admin
        .from("sop_completions")
        .update({ status: "in_progress", started_at: startedAt, completed_by: auth.user.id, is_late: isLate })
        .eq("id", existingCompletion.id);
      existingCompletion = { ...existingCompletion, status: "in_progress", started_at: startedAt, completed_by: auth.user.id, is_late: isLate };
    }

    return NextResponse.json({ completion: existingCompletion });
  } catch (error) {
    console.error("[saas-mobile-server] checklist completions POST error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
