import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { isChecklistAdminRole } from "../_lib";

/**
 * GET /api/checklist/report?propertyId=...&date=YYYY-MM-DD[&templateId=...]
 *
 * Port of web GET /api/properties/[propertyId]/sop/report: the same CSV matrix
 * (items × time slots, "✓ value (name)" / "✗", "Completed By" footer, consolidated when
 * no templateId). Web's `format=pdf|excel` links ignore the format and always return this CSV.
 *
 * The app cannot easily read a raw CSV body through its JSON client, so this returns
 * { success, filename, csv } and the app writes the file and opens the share sheet.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const sp = request.nextUrl.searchParams;
    const propertyId = sp.get("propertyId");
    const templateId = sp.get("templateId");
    const date = sp.get("date");
    if (!propertyId) return NextResponse.json({ error: "Missing propertyId" }, { status: 400 });
    if (!date) return NextResponse.json({ error: "date is required" }, { status: 400 });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return NextResponse.json({ error: "date must be YYYY-MM-DD" }, { status: 400 });

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized || !isChecklistAdminRole(access.role)) {
      return NextResponse.json({ error: "Forbidden: Admin access required" }, { status: 403 });
    }

    const admin = createAdminClient();
    let targetTemplates: any[] = [];
    if (templateId) {
      const { data: tpl } = await admin
        .from("sop_templates")
        .select("id, title, frequency, start_time, end_time, category")
        .eq("id", templateId)
        .eq("property_id", propertyId)
        .maybeSingle();
      if (!tpl) return NextResponse.json({ error: "Template not found" }, { status: 404 });
      targetTemplates = [tpl];
    } else {
      const { data: tpls, error } = await admin
        .from("sop_templates")
        .select("id, title, frequency, start_time, end_time, category")
        .eq("property_id", propertyId)
        .eq("is_active", true);
      if (error) return NextResponse.json({ error: "Failed to load templates" }, { status: 500 });
      targetTemplates = tpls || [];
    }
    if (targetTemplates.length === 0) return NextResponse.json({ error: "No active templates found" }, { status: 404 });

    const { data: property } = await admin.from("properties").select("name").eq("id", propertyId).maybeSingle();

    const lines: string[] = [];
    const dateFormatted = new Date(`${date}T00:00:00+05:30`).toLocaleDateString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      timeZone: "Asia/Kolkata",
    });
    lines.push(`CONSOLIDATED CHECKLIST REPORT - ${escCsv(property?.name || "N/A")}`);
    lines.push(`Date:,${escCsv(dateFormatted)}`);
    lines.push("");

    for (const template of targetTemplates) {
      const { data: items } = await admin
        .from("sop_checklist_items")
        .select("id, title, order_index, section_title")
        .eq("template_id", template.id)
        .order("section_title", { ascending: true, nullsFirst: true })
        .order("order_index", { ascending: true });
      const checklistItems = items || [];

      const hourlyMatch = template.frequency?.match(/^every_(\d+)_hours?$/);
      const slots: { label: string; slotTime: string }[] = [];
      if (hourlyMatch && template.start_time && template.end_time) {
        const intervalH = parseInt(hourlyMatch[1], 10);
        const [sH, sM] = template.start_time.slice(0, 5).split(":").map(Number);
        const [eH, eM] = template.end_time.slice(0, 5).split(":").map(Number);
        const startMins = sH * 60 + sM;
        const endRaw = eH * 60 + eM;
        const endMins = endRaw <= startMins ? endRaw + 1440 : endRaw;
        for (let t = startMins; t + intervalH * 60 <= endMins; t += intervalH * 60) {
          const h = Math.floor(t / 60) % 24;
          const m = t % 60;
          const slotEnd = t + intervalH * 60;
          slots.push({
            label: `${fmt12h(h, m)} - ${fmt12h(Math.floor(slotEnd / 60) % 24, slotEnd % 60)}`,
            slotTime: `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`,
          });
        }
      } else {
        slots.push({ label: frequencyLabel(template.frequency), slotTime: "" });
      }

      const { data: completions } = await admin
        .from("sop_completions")
        .select("id, slot_time, status, completed_by, user:users!completed_by(full_name), items:sop_completion_items(checklist_item_id, is_checked, value)")
        .eq("template_id", template.id)
        .eq("completion_date", date);
      const all = completions || [];
      const findFor = (slot: { slotTime: string }) =>
        all.find((c: any) => (slot.slotTime ? c.slot_time?.startsWith(slot.slotTime) : true));
      const nameOf = (c: any) => (Array.isArray(c?.user) ? c.user[0]?.full_name : c?.user?.full_name);

      lines.push("================================================================================");
      lines.push(`${escCsv(String(template.title || "").toUpperCase())} (${escCsv(template.category || "General")})`);
      if (template.start_time && template.end_time) {
        lines.push(`Window:,${fmt12hStr(template.start_time)} - ${fmt12hStr(template.end_time)}`);
      }
      lines.push("");
      lines.push(["Sl No", "Checklist Item", ...slots.map((s) => s.label)].map(escCsv).join(","));

      let currentSection: string | null = null;
      checklistItems.forEach((item: any, i: number) => {
        if (item.section_title !== currentSection) {
          currentSection = item.section_title;
          lines.push(["", escCsv(`>> ${String(currentSection || "General").toUpperCase()} <<`), ...slots.map(() => "")].join(","));
        }
        const cols = [String(i + 1), escCsv(item.title)];
        for (const slot of slots) {
          const completion: any = findFor(slot);
          if (completion && completion.status === "completed") {
            const ci = completion.items?.find((x: any) => x.checklist_item_id === item.id);
            const mark = ci?.value ? `✓ ${ci.value}` : ci?.is_checked ? "✓" : "✗";
            const fullName = nameOf(completion);
            cols.push(escCsv(fullName ? `${mark} (${fullName})` : mark));
          } else {
            cols.push("✗");
          }
        }
        lines.push(cols.join(","));
      });

      const byRow = ["", "Completed By"];
      for (const slot of slots) byRow.push(escCsv(nameOf(findFor(slot)) || "-"));
      lines.push(byRow.join(","));
      lines.push("");
      lines.push("");
    }

    const csv = "﻿" + lines.join("\r\n");
    const filename = templateId
      ? `Checklist_${String(targetTemplates[0].title || "").replace(/[^a-zA-Z0-9]/g, "")}_${date}.csv`
      : `Consolidated_Checklists_${date}.csv`;
    return NextResponse.json({ success: true, filename, csv });
  } catch (error) {
    console.error("[saas-mobile-server] checklist report GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

function frequencyLabel(f: string): string {
  if (f === "daily") return "Daily";
  if (f === "weekly") return "Weekly";
  if (f === "monthly") return "Monthly";
  if (f === "on_demand") return "On Demand";
  if (f?.startsWith("every_")) return "Hourly";
  return f || "";
}

function fmt12h(h: number, m: number): string {
  const ampm = h >= 12 ? "PM" : "AM";
  const h12 = h === 0 ? 12 : h > 12 ? h - 12 : h;
  return `${h12}:${String(m).padStart(2, "0")} ${ampm}`;
}

function fmt12hStr(timeStr: string): string {
  const [h, m] = timeStr.slice(0, 5).split(":").map(Number);
  return fmt12h(h, m);
}

function escCsv(val: string): string {
  if (!val) return "";
  if (val.includes(",") || val.includes('"') || val.includes("\n")) return `"${val.replace(/"/g, '""')}"`;
  return val;
}
