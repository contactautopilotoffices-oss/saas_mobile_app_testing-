import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createAnonClient } from "@/lib/supabase/client";
import { createAdminClient } from "@/lib/supabase/admin";
import { deleteCache } from "@/lib/cache";
import { resolveImportRows } from "@/lib/ticketing/resolver";
import { slaHoursFrom } from "@/lib/ticketing/categorySla";
import { processIntelligentAssignment } from "@/lib/ticketing/assignment";
import { formatTicketNumber, getTicketNumberBase } from "@/lib/ticketing/ticketNumber";
import {
  extractFloorNumber,
  extractLocation,
  getSnagIntakeAccess,
  parseSnagFile,
} from "@/app/api/snags/_lib/intake";

/**
 * Port of web POST /api/tickets/bulk-import (Snag Intake).
 *
 *   GET  ?propertyId=            → { canImport, organizationId }  (display only; POST re-checks)
 *   POST multipart: file, propertyId, confirmImport ('true' | 'false')
 *     confirmImport false → preview: { preview, totalRows, validRows, invalidRows, rows, errors }
 *     confirmImport true  → snag_imports batch + one ticket per valid row, then the
 *                           intelligent assignment engine; { success, importBatchId,
 *                           ticketsCreated, assignmentSummary, tickets }
 *
 * Same as web: column mapping (issue_description, issue_date; headers lower-cased,
 * spaces → "_"), DD-MM-YYYY validation, AI sorting of the valid rows (resolveImportRows; the
 * keyword rules for a row the AI gave no usable answer for — web c9b88976), category / skill
 * group lookup, floor + location extraction, ticket fields, snag_imports status
 * (processing → completed / failed, batch optional when RLS blocks it), inserts with
 * the caller's token (RLS like web), then processIntelligentAssignment on the new
 * 'open' tickets, which sends the assignee + team push / in-app notifications
 * (WhatsApp / email go through the tickets outbox trigger).
 *
 * Differences from web, on purpose:
 *  - web only needs a signed-in user; here the caller needs property access and an
 *    admin role (see getSnagIntakeAccess), and organization_id comes from the
 *    property, not the form.
 *  - .xlsx is read without SheetJS: date cells (serials) become DD-MM-YYYY text;
 *    legacy .xls is rejected with a "save as .xlsx / .csv" message.
 *  - rows that are completely blank are skipped; 5 MB / 2000 row limit.
 *  - the response's tickets carry ticket_number, priority, skill_group_code, issue_date
 *    and the assignee so the app can draw the dashboard without guessing.
 */

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_ROWS = 2000;

function badPropertyId(id: string | null): boolean {
  return !id || id === "undefined" || id === "null";
}

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const propertyId = new URL(request.url).searchParams.get("propertyId");
    if (badPropertyId(propertyId)) {
      return NextResponse.json({ error: "propertyId is required" }, { status: 400 });
    }
    const access = await getSnagIntakeAccess(auth.user.id, propertyId!);
    if (!access.allowed && access.error === "Forbidden") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    return NextResponse.json({ canImport: access.allowed, organizationId: access.organizationId ?? null });
  } catch (error) {
    console.error("[tickets/bulk-import] capability error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user || !auth.token) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = auth.user.id;

    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return NextResponse.json({ error: "Expected a multipart upload" }, { status: 400 });
    }
    const file = formData.get("file") as File | null;
    const propertyId = String(formData.get("propertyId") || formData.get("property_id") || "");
    const confirmImport = formData.get("confirmImport") === "true";

    if (!file || typeof (file as any).arrayBuffer !== "function") {
      return NextResponse.json({ error: "No file provided" }, { status: 400 });
    }
    if (badPropertyId(propertyId)) {
      return NextResponse.json({ error: "Missing propertyId or organizationId" }, { status: 400 });
    }
    if (file.size > MAX_BYTES) {
      return NextResponse.json({ error: "File is too large (max 5 MB)" }, { status: 400 });
    }

    const access = await getSnagIntakeAccess(userId, propertyId);
    if (!access.allowed) {
      return NextResponse.json({ error: access.error }, { status: access.status });
    }
    const organizationId = access.organizationId;
    if (!organizationId) {
      return NextResponse.json({ error: "Missing propertyId or organizationId" }, { status: 400 });
    }

    const fileName = file.name || "upload";
    const parsed = parseSnagFile(fileName, Buffer.from(await file.arrayBuffer()));
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });

    const { rows, errors } = parsed.data;
    if (rows.length > MAX_ROWS) {
      return NextResponse.json({ error: `Too many rows (max ${MAX_ROWS} per file)` }, { status: 400 });
    }

    // Owner 2026-11-15 (web c9b88976): the AI sorts the rows (several per call) from this property's categories. A row
    // it gives no usable answer for keeps the keyword rules' sorting made while reading the file. Rows with errors are
    // not imported, so they are not sent to the AI either.
    const sortable = rows.filter((r) => r.isValid && r.issue_description);
    const sorted = await resolveImportRows(sortable.map((r) => r.issue_description), { propertyId, organizationId });
    sortable.forEach((row, i) => {
      const s = sorted[i];
      row.skill_group = s.skill_group;
      row.issue_code = s.issue_code;
      row.confidence = s.confidence;
      row.priority = s.priority;
      row.risk_flag = s.risk_flag;
      row.llm_reasoning = s.reasoning;
      row.confidence_score = s.confidenceScore;
      row.classification_source = s.source;
    });

    const validRows = rows.filter((r) => r.isValid);
    const invalidRows = rows.filter((r) => !r.isValid);

    if (!confirmImport) {
      return NextResponse.json({
        preview: true,
        totalRows: rows.length,
        validRows: validRows.length,
        invalidRows: invalidRows.length,
        rows,
        errors,
      });
    }

    if (validRows.length === 0) {
      return NextResponse.json({ error: "No valid rows to import" }, { status: 400 });
    }

    // Caller-scoped client for the writes web makes with the user's session (RLS applies)
    const supabase = createAnonClient(auth.token);
    const admin = createAdminClient();

    // Import batch record (optional, like web: skip if RLS blocks it)
    let importBatchId: string | null = null;
    try {
      const { data: importBatch, error: batchError } = await supabase
        .from("snag_imports")
        .insert({
          property_id: propertyId,
          organization_id: organizationId,
          imported_by: userId,
          filename: fileName,
          total_rows: rows.length,
          valid_rows: validRows.length,
          error_rows: invalidRows.length,
          status: "processing",
        })
        .select("id")
        .single();
      if (batchError) {
        console.warn("[tickets/bulk-import] could not create import batch:", batchError.message);
      } else {
        importBatchId = importBatch.id;
      }
    } catch (err) {
      console.warn("[tickets/bulk-import] snag_imports error:", err);
    }

    // Categories + skill groups for lookup
    const [{ data: allCategories }, { data: allSkillGroups }] = await Promise.all([
      admin.from("issue_categories").select("id, code, skill_group_id, priority, sla_hours, property_id"),
      admin.from("skill_groups").select("id, code"),
    ]);
    // One row per code: this property's own first, then the shared one, then any other (as before).
    const categoryRank = (c: any) => (c.property_id === propertyId ? 2 : !c.property_id ? 1 : 0);
    const categoryMap = new Map<string, any>(
      [...(allCategories || [])].sort((a: any, b: any) => categoryRank(a) - categoryRank(b)).map((c: any) => [c.code, c])
    );
    const priorityRank: Record<string, number> = { low: 0, medium: 1, high: 2, urgent: 3, critical: 3 };
    const skillGroupMap = new Map<string, string>((allSkillGroups || []).map((sg: any) => [sg.code, sg.id]));

    // Web e340307e: per-priority SLAs (Brain → Categories & SLAs). Read apart, so a missing column changes nothing.
    const slaPlans = new Map<string, unknown>();
    try {
      const plans = await admin.from("issue_categories").select("id, sla_by_priority");
      if (!plans.error) for (const p of (plans.data ?? []) as any[]) if (p.sla_by_priority) slaPlans.set(String(p.id), p.sla_by_priority);
    } catch { /* as before */ }

    // Sequential ORG-PROP-NNN numbers, same as web bulk import (lib/ticketing/ticketNumber.ts).
    // Web's bulk import derives property initials from the bare name (fallback 'PRP').
    const { orgInit, propInit, maxSeq } = await getTicketNumberBase(admin, propertyId, organizationId, null);

    const ticketsToInsert = validRows.map((row, index) => {
      // The sorting done above (AI, or the keyword rules for a row the AI could not answer)
      const issue_code = row.issue_code ?? null;
      const skill_group = row.skill_group || "technical";
      const confidence = row.confidence || "low";
      const cat = issue_code ? categoryMap.get(issue_code) : null;
      const skillGroupId = cat?.skill_group_id || skillGroupMap.get(skill_group);
      // The AI may only raise the category's usual priority.
      const catPriority = cat?.priority || "medium";
      const aiPriority = row.priority || "";
      const finalPriority = (priorityRank[aiPriority] ?? -1) > (priorityRank[catPriority] ?? -1) ? aiPriority : catPriority;
      const floorNumber = extractFloorNumber(row.issue_description);
      const location = extractLocation(row.issue_description);
      const ticketNumber = formatTicketNumber(orgInit, propInit, maxSeq + index + 1);

      return {
        property_id: propertyId,
        organization_id: organizationId,
        ticket_number: ticketNumber,
        title: row.issue_description.slice(0, 100),
        description: row.issue_description,
        category: issue_code || "general",
        category_id: cat?.id || null,
        skill_group_id: skillGroupId || null,
        priority: finalPriority,
        status: "open",
        raised_by: userId,
        import_batch_id: importBatchId,
        issue_code,
        skill_group_code: skill_group,
        confidence,
        risk_flag: row.risk_flag ?? null,
        llm_reasoning: row.llm_reasoning ?? null,
        classification_source: row.classification_source || "rule",
        ...(row.confidence_score != null ? { confidence_score: row.confidence_score } : {}),
        sla_hours: slaHoursFrom(cat ? slaPlans.get(String(cat.id)) : null, finalPriority, cat?.sla_hours, 24),
        floor_number: floorNumber,
        location,
        internal: false,
        is_internal: false,
      };
    });

    const { data: insertedTickets, error: insertError } = await supabase
      .from("tickets")
      .insert(ticketsToInsert)
      .select("id, status, title, ticket_number");

    if (insertError || !insertedTickets) {
      if (importBatchId) {
        await supabase.from("snag_imports").update({ status: "failed" }).eq("id", importBatchId);
      }
      console.error("[tickets/bulk-import] insert error:", insertError);
      return NextResponse.json({ error: "Failed to insert tickets" }, { status: 500 });
    }

    if (importBatchId) {
      await supabase
        .from("snag_imports")
        .update({ status: "completed", completed_at: new Date().toISOString() })
        .eq("id", importBatchId);
    }

    const insertedIds = insertedTickets.map((t: any) => t.id);

    // issue_date per inserted ticket, keyed by ticket id. A multi-row insert returns rows in
    // insert order; the number we generated confirms the pairing, and is the fallback key.
    const issueDateByNumber = new Map<string, string>(
      ticketsToInsert.map((t, i) => [t.ticket_number, validRows[i].issue_date])
    );
    const issueDateById = new Map<string, string>();
    insertedTickets.forEach((t: any, i: number) => {
      const date =
        (t.ticket_number && issueDateByNumber.get(t.ticket_number)) ||
        (insertedTickets.length === validRows.length ? validRows[i].issue_date : undefined);
      if (date) issueDateById.set(t.id, date);
    });

    // Automatic assignment (rule-based + round robin) for tickets still open
    let assignmentSummary: any = null;
    const { data: ticketsToAssign } = await admin
      .from("tickets")
      .select("id, property_id, skill_group_code, status")
      .in("id", insertedIds)
      .eq("status", "open");
    if (ticketsToAssign && ticketsToAssign.length > 0) {
      try {
        const assignmentResult = await processIntelligentAssignment(admin, ticketsToAssign, propertyId);
        assignmentSummary = assignmentResult.summary;
      } catch (assignErr) {
        console.error("[tickets/bulk-import] auto-assignment error:", assignErr);
      }
    }

    const { data: finalTickets } = await admin
      .from("tickets")
      .select("id, ticket_number, title, description, status, priority, skill_group_code, assigned_to, assignee:users!assigned_to(full_name)")
      .in("id", insertedIds);
    const byId = new Map<string, any>((finalTickets || []).map((t: any) => [t.id, t]));
    const tickets = insertedIds.map((id: string) => {
      const t = byId.get(id) || insertedTickets.find((x: any) => x.id === id);
      return {
        id,
        ticket_number: t?.ticket_number ?? null,
        title: t?.title ?? "",
        description: t?.description ?? t?.title ?? "",
        status: t?.status ?? "open",
        priority: t?.priority ?? "medium",
        skill_group_code: t?.skill_group_code ?? null,
        assigned_to: t?.assigned_to ?? null,
        assignee_name: t?.assignee?.full_name ?? null,
        issue_date: issueDateById.get(id) || null,
      };
    });

    await deleteCache(`dashboard:${propertyId}:${userId}`);

    return NextResponse.json(
      {
        success: true,
        importBatchId,
        ticketsCreated: insertedTickets.length,
        assignmentSummary,
        tickets,
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("[tickets/bulk-import] error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
