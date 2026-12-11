import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendWhatsAppMessage } from "@/lib/whatsapp/whatsappService";
import { WHATSAPP_SUMMARY_ROLES } from "../_lib/appUsage";

/**
 * POST /api/reports/send-whatsapp-summary
 * Body: { organizationId?: string, propertyId?: string }  (one of them is required)
 *
 * Port of web saas_one app/api/reports/send-whatsapp-summary/route.ts: builds the same
 * open-tickets summary and sends it to every org_super_admin / owner / admin / org_admin
 * of the organization. Same caller rule as web: master admin, or one of those org roles.
 *
 * Provider: web hands the text to WhatsAppService.sendToUsers (AiSensy) without a
 * templateName, and that service skips every send that has no template. This server's
 * sender is the Wasender text API (lib/whatsapp/whatsappService.sendWhatsAppMessage),
 * which delivers free text, so the message is sent as-is. Delivery counts are returned
 * so the app can say how many admins were actually reached.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const user = auth.user;

    const body = await request.json().catch(() => null) as { organizationId?: string; propertyId?: string } | null;
    if (!body) return NextResponse.json({ error: "Invalid request body" }, { status: 400 });

    const admin = createAdminClient();
    let organizationId = typeof body.organizationId === "string" ? body.organizationId : null;
    const propertyId = typeof body.propertyId === "string" && body.propertyId ? body.propertyId : null;

    if (propertyId) {
      const { data: prop } = await admin.from("properties").select("organization_id").eq("id", propertyId).maybeSingle();
      if (!prop) return NextResponse.json({ error: "Property not found" }, { status: 404 });
      if (organizationId && prop.organization_id !== organizationId) {
        return NextResponse.json({ error: "Property does not belong to this organization" }, { status: 400 });
      }
      organizationId = prop.organization_id;
    }

    if (!organizationId) {
      return NextResponse.json({ error: "organizationId is required" }, { status: 400 });
    }

    // Only org_super_admin / master_admin (and web's owner/admin/org_admin) may trigger this
    const [{ data: membership }, { data: profile }] = await Promise.all([
      admin
        .from("organization_memberships")
        .select("role")
        .eq("organization_id", organizationId)
        .eq("user_id", user.id)
        .or("is_active.eq.true,is_active.is.null")
        .maybeSingle(),
      admin.from("users").select("is_master_admin").eq("id", user.id).maybeSingle(),
    ]);

    const memberRole = (membership?.role || "").toLowerCase();
    const allowed = profile?.is_master_admin === true || WHATSAPP_SUMMARY_ROLES.includes(memberRole);
    if (!allowed) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // ── 1. Org name + all properties ─────────────────────────────────────────
    const [{ data: org }, { data: allProperties }] = await Promise.all([
      admin.from("organizations").select("name").eq("id", organizationId).maybeSingle(),
      admin.from("properties").select("id, name").eq("organization_id", organizationId),
    ]);

    // ── 2. All non-closed tickets for this org ────────────────────────────────
    let ticketQuery = admin
      .from("tickets")
      .select("id, status, priority, assigned_to, property_id")
      .eq("organization_id", organizationId)
      .not("status", "in", "(resolved,closed)");
    if (propertyId) ticketQuery = ticketQuery.eq("property_id", propertyId);

    const { data: tickets, error: ticketsErr } = await ticketQuery;
    if (ticketsErr) {
      console.error("[saas-mobile-server] whatsapp summary tickets error:", ticketsErr);
      return NextResponse.json({ error: "Failed to fetch tickets" }, { status: 500 });
    }

    const allTickets = (tickets || []) as { id: string; status: string | null; priority: string | null; assigned_to: string | null; property_id: string | null }[];

    // Split: active (our side) vs awaiting tenant sign-off
    const ACTIVE_STATUSES = ["open", "waitlist", "assigned", "in_progress", "paused", "blocked"];
    const activeTickets = allTickets.filter(t => ACTIVE_STATUSES.includes(t.status ?? ""));
    const pendingValidation = allTickets.filter(t => t.status === "pending_validation");

    // ── 3. Aggregate stats keyed by property_id ───────────────────────────────
    const priorityCounts: Record<string, number> = { critical: 0, high: 0, medium: 0, low: 0 };
    const propertyActive: Record<string, number> = {};
    const propertyPending: Record<string, number> = {};
    let unassignedCount = 0;

    for (const t of activeTickets) {
      const p = (t.priority || "medium").toLowerCase();
      if (p in priorityCounts) priorityCounts[p]++;
      const pid = t.property_id || "unknown";
      propertyActive[pid] = (propertyActive[pid] || 0) + 1;
      if (!t.assigned_to) unassignedCount++;
    }
    for (const t of pendingValidation) {
      const pid = t.property_id || "unknown";
      propertyPending[pid] = (propertyPending[pid] || 0) + 1;
    }

    // ── 4. Format the message (same text as web) ─────────────────────────────
    const now = new Date();
    const dateLabel = now.toLocaleDateString("en-IN", {
      timeZone: "Asia/Kolkata", weekday: "long", day: "2-digit", month: "short", year: "numeric",
    });
    const timeLabel = now.toLocaleTimeString("en-IN", {
      timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: true,
    });

    const sortedProperties = ((allProperties || []) as { id: string; name: string }[]).sort((a, b) => {
      const totalA = (propertyActive[a.id] || 0) + (propertyPending[a.id] || 0);
      const totalB = (propertyActive[b.id] || 0) + (propertyPending[b.id] || 0);
      return totalB - totalA;
    });

    const propertyLines = sortedProperties
      .map(prop => {
        const active = propertyActive[prop.id] || 0;
        const pending = propertyPending[prop.id] || 0;
        const parts: string[] = [];
        if (active > 0) parts.push(`${active} open`);
        if (pending > 0) parts.push(`${pending} awaiting sign-off`);
        const detail = parts.length > 0 ? parts.join(" | ") : "No open tickets";
        return `• ${prop.name}  →  ${detail}`;
      })
      .join("\n");

    const message =
      `🏢 *${org?.name ?? "Organisation"} — Ticket Report*\n` +
      `📅 ${dateLabel} | ${timeLabel}\n\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `📊 *OPEN TICKETS SUMMARY*\n` +
      `━━━━━━━━━━━━━━━━━━\n\n` +
      `🔴 Critical    →  ${priorityCounts.critical}\n` +
      `🟠 High        →  ${priorityCounts.high}\n` +
      `🟡 Medium      →  ${priorityCounts.medium}\n` +
      `🟢 Low         →  ${priorityCounts.low}\n\n` +
      `📌 *Active Open:* ${activeTickets.length}\n` +
      `✅ *Awaiting Tenant Sign-off:* ${pendingValidation.length}\n` +
      `👤 *Unassigned:* ${unassignedCount}\n\n` +
      (propertyLines
        ? `━━━━━━━━━━━━━━━━━━\n🏠 *BY PROPERTY*\n━━━━━━━━━━━━━━━━━━\n${propertyLines}\n\n`
        : "") +
      `_Sent from AutoPilot Property Management_`;

    // ── 5. Recipients: the org's super admins ────────────────────────────────
    const { data: admins } = await admin
      .from("organization_memberships")
      .select("user_id, role")
      .eq("organization_id", organizationId)
      .or("is_active.eq.true,is_active.is.null");

    const recipientIds = ((admins || []) as { user_id: string; role: string | null }[])
      .filter(a => WHATSAPP_SUMMARY_ROLES.includes((a.role ?? "").toLowerCase()))
      .map(a => a.user_id);

    if (recipientIds.length === 0) {
      return NextResponse.json({ error: "No org super admins found to notify" }, { status: 404 });
    }

    // ── 6. Send, one by one (web waits 200 ms between sends) ─────────────────
    const { data: users } = await admin.from("users").select("id, phone").in("id", recipientIds);
    let sent = 0;
    let failed = 0;
    let noPhone = 0;
    for (const u of (users || []) as { id: string; phone: string | null }[]) {
      if (!u.phone) { noPhone++; continue; }
      const res = await sendWhatsAppMessage(u.phone, message);
      if (res.success) sent++; else failed++;
      await new Promise(r => setTimeout(r, 200));
    }

    const result = {
      recipients: recipientIds.length,
      sent,
      failed,
      no_phone: noPhone,
      active_tickets: activeTickets.length,
      open_tickets: activeTickets.length,
      pending_validation: pendingValidation.length,
    };

    if (sent === 0) {
      return NextResponse.json(
        { error: noPhone === recipientIds.length ? "None of the org super admins has a phone number" : "WhatsApp could not be delivered to any recipient", ...result },
        { status: 502 },
      );
    }

    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    console.error("[saas-mobile-server] send whatsapp summary error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
