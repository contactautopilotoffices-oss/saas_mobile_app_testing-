import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveClassification } from "@/lib/ticketing";
import { processIntelligentAssignment } from "@/lib/ticketing/assignment";
import { getPropertyOrgId, isTicketStaff, loadTicketCaller } from "@/lib/ticketing/staffAccess";

/**
 * POST /api/tickets/[id]/reclassify
 * Re-run the classification engine on the ticket's text, then smart-assign it.
 *
 * Mirrors web saas_one app/api/tickets/[id]/reclassify/route.ts:
 *   - resolveClassification(title + description) (mobile's lib/ticketing resolver, used as-is)
 *   - category by issue code (this property's own row first, then the shared one, as mobile ticket
 *     creation does), skill group from it or by the skill_group code
 *   - writes category_id, skill_group_id, confidence, classification_source (the resolver's decisionSource:
 *     'llm' or 'rule'), confidence_score + llm_reasoning when the AI gave a score, is_vague (confidence 'low'),
 *     status 'open'
 *   - 'reclassified' activity row (old confidence_score → new confidence)
 *   - processIntelligentAssignment on the ticket; a failure there is silent, as on web
 *
 * Who: web relies on tickets UPDATE RLS (property staff/admins, org admins, master admin) and only
 * shows the action in the admin consoles; here that is the staff test (web canUseProperty).
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = auth.user.id;
    const { id: ticketId } = await context.params;

    const admin = createAdminClient();
    const { data: ticket } = await admin
      .from("tickets")
      .select("id, title, description, property_id, organization_id, category_id, confidence_score")
      .eq("id", ticketId)
      .maybeSingle();

    if (!ticket) {
      return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
    }

    const orgId: string | null = ticket.organization_id ?? (await getPropertyOrgId(ticket.property_id));
    const caller = await loadTicketCaller(userId);
    if (!isTicketStaff(caller, ticket.property_id, orgId)) {
      return NextResponse.json({ error: "Only staff can re-run AI classification" }, { status: 403 });
    }

    const text = ticket.title ? `${ticket.title} ${ticket.description}` : ticket.description;
    const classification = await resolveClassification(String(text ?? ""), {
      propertyId: ticket.property_id,
      organizationId: orgId,
    });

    let categoryId: string | null = null;
    let skillGroupId: string | null = null;

    if (classification.issue_code) {
      const { data: catRows } = await admin
        .from("issue_categories")
        .select("id, skill_group_id, property_id")
        .eq("code", classification.issue_code)
        .limit(50);
      const rows = (catRows ?? []) as Array<{ id: string; skill_group_id: string | null; property_id: string | null }>;
      const category =
        rows.find((c) => c.property_id === ticket.property_id) ?? rows.find((c) => !c.property_id) ?? rows[0];
      if (category) {
        categoryId = category.id;
        skillGroupId = category.skill_group_id;
      }
    }

    if (!skillGroupId && classification.skill_group) {
      const { data: sg } = await admin
        .from("skill_groups")
        .select("id")
        .eq("code", classification.skill_group)
        .limit(1)
        .maybeSingle();
      if (sg) skillGroupId = sg.id;
    }

    const isVague = classification.confidence === "low";

    const { data: updated, error } = await admin
      .from("tickets")
      .update({
        category_id: categoryId,
        skill_group_id: skillGroupId,
        confidence: classification.confidence,
        // Web (saas_one app/api/tickets/[id]/reclassify/route.ts:76-78): 'llm' when the AI sorted it, 'rule' when
        // every model failed and the keyword rules did; the AI's score and reasoning only when it gave one.
        classification_source: classification.decisionSource,
        ...(classification.confidenceScore !== undefined
          ? { confidence_score: classification.confidenceScore, llm_reasoning: classification.llm_reasoning ?? null }
          : {}),
        is_vague: isVague,
        status: "open",
        updated_at: new Date().toISOString(),
      })
      .eq("id", ticketId)
      .select(`*, category:issue_categories(id, code, name)`)
      .single();

    if (error || !updated) {
      console.error("[tickets/[id]/reclassify] update error:", error);
      return NextResponse.json({ error: "Failed to reclassify" }, { status: 500 });
    }

    await admin.from("ticket_activity_log").insert({
      ticket_id: ticketId,
      user_id: userId,
      action: "reclassified",
      old_value: String(ticket.confidence_score),
      new_value: String(classification.confidence),
    });

    // Auto-assign ticket to resolver (silent on failure, as web)
    try {
      await processIntelligentAssignment(
        admin,
        [{ id: ticketId, property_id: ticket.property_id, skill_group_code: classification.skill_group }],
        ticket.property_id,
      );
      const { data: assignedTicket } = await admin
        .from("tickets")
        .select("status, assigned_to")
        .eq("id", ticketId)
        .single();
      if (assignedTicket) {
        (updated as any).status = assignedTicket.status;
        (updated as any).assigned_to = assignedTicket.assigned_to;
      }
    } catch (assignErr) {
      console.error("[tickets/[id]/reclassify] assignment error:", assignErr);
    }

    return NextResponse.json({
      success: true,
      ticket: updated,
      classification: {
        category: classification.issue_code,
        confidence: classification.confidence,
        isVague,
      },
    });
  } catch (error) {
    console.error("Reclassify error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
