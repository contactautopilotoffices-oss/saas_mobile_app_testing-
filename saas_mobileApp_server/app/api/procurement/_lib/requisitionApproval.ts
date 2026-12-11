import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Monthly requisition helpers, ported from web
 * saas_one/backend/lib/procurement/requisition-approval.mjs (same rules and shapes),
 * plus the role checks the mobile requisition routes share.
 *
 * The requisition's structured data lives as JSON in the `notes` column, as on web.
 */

type AnyRecord = Record<string, any>;
type Admin = ReturnType<typeof createAdminClient>;

export const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

export const REQUISITION_BUCKET = "procurement_requisitions";

/** Org roles allowed to submit quotations / send requisitions for approval (web PATCH + bulk-approval). */
export const SUBMITTER_ROLES = [
  "procurement", "purchase_manager", "purchase_executive",
  "org_super_admin", "ops_super_admin", "master_admin",
];

/** Org roles that can be picked as a requisition approver (web approvers route). */
export const APPROVER_ROLES = ["org_super_admin", "ops_super_admin"];

/**
 * Statuses a single requisition may be sent for approval from (web [id] PATCH, PR #174).
 * A quote already sent (pending / rejected / approved) is replaced through the re-approval
 * route instead, which flags the change for the approver.
 */
export const ELIGIBLE_FOR_APPROVAL = ["submitted", "uploaded", "acknowledged"];

/**
 * Statuses a multi-site upload may include (web bulk-approval eligibleStatuses, PR #174).
 * Sites already pending are corrected with "Replace Comparison File", so a second upload can
 * never silently overwrite the file the approver is reviewing.
 */
export const BULK_ELIGIBLE_FOR_APPROVAL = ["submitted", "uploaded", "acknowledged", "rejected"];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isValidUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

/** Same test as web catalogAccess.isMissingSchemaError. */
export function isMissingSchemaError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (["42703", "42P01", "PGRST204", "PGRST205"].includes(error.code || "")) return true;
  return /column .* does not exist|relation .* does not exist|could not find the .* column/i.test(error.message || "");
}

// ── Notes JSON helpers (web requisition-approval.mjs) ─────────────────────────

export function requisitionNotes(record: AnyRecord | null | undefined): AnyRecord {
  if (record?.notes && typeof record.notes === "object" && !Array.isArray(record.notes)) return record.notes;
  try {
    const parsed = JSON.parse(record?.notes || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return { site_notes: record?.notes || "" };
  }
}

export function siteEstimatedAmount(record: AnyRecord): number {
  const notes = requisitionNotes(record);
  const value = notes.total_estimated_amount ?? record?.total_estimated_amount ?? 0;
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) throw new Error("Invalid site estimated amount");
  return Math.round(amount * 100) / 100;
}

export function siteVendorQuotation(record: AnyRecord): AnyRecord | null {
  const quote = record?.vendor_quotation ?? requisitionNotes(record).vendor_quotation;
  if (!quote) return null;
  if (quote.is_bulk && quote.amount_scope !== "requisition") {
    // Old uploads copied the batch total onto every record. Keep that total
    // as batch metadata; display the site's estimate without rewriting history.
    return {
      ...quote,
      batch_total_amount: quote.batch_total_amount ?? quote.total_quoted_amount,
      total_quoted_amount: siteEstimatedAmount(record),
      amount_scope: "requisition",
      amount_source: "site_estimate",
    };
  }
  return quote;
}

export function prepareBulkApproval(records: AnyRecord[], quote: AnyRecord) {
  return records.map((record) => ({
    id: record.id as string,
    vendor_quotation: {
      ...quote,
      total_quoted_amount: siteEstimatedAmount(record),
      amount_scope: "requisition",
      amount_source: "site_estimate",
      approval_notification_mode: "batch_summary",
      is_bulk: true,
    },
  }));
}

export function approvalBatchSummary(records: AnyRecord[]) {
  const entries = records.map((record) => {
    const floor = record.floor_tag && record.floor_tag !== "All Floors" ? " (" + record.floor_tag + ")" : "";
    return (record.property?.name || "Property") + floor + " — " +
      MONTH_NAMES[record.requisition_month - 1] + " " + record.requisition_year +
      ": ₹" + siteEstimatedAmount(record).toLocaleString("en-IN");
  });
  const total = Math.round(records.reduce((sum, record) => sum + siteEstimatedAmount(record), 0) * 100) / 100;
  const periodMonths = [...new Set(records.map((record) => MONTH_NAMES[record.requisition_month - 1]))];
  const periodYears = [...new Set(records.map((record) => String(record.requisition_year)))];
  return { entries, total, month: periodMonths.join(", "), year: periodYears.join(", ") };
}

/**
 * Site / creator notes shown with a requisition (web list + detail GET, PR #155):
 * notes JSON site_notes, else creator_notes, else plain-text (non-JSON) notes.
 */
export function siteNotesOf(parsedData: AnyRecord, req: AnyRecord): string {
  const plain = typeof req?.notes === "string" && !req.notes.trim().startsWith("{") ? req.notes : "";
  return parsedData?.site_notes || parsedData?.creator_notes || plain || "";
}

/** Web list GET enrichment: notes JSON flattened onto the row. */
export function enrichRequisition(req: AnyRecord): AnyRecord {
  let parsedData: AnyRecord = {};
  try {
    if (req.notes && typeof req.notes === "string" && req.notes.trim().startsWith("{")) {
      parsedData = JSON.parse(req.notes);
    }
  } catch {
    parsedData = {};
  }

  const isOverBudget = req.is_over_budget !== undefined ? req.is_over_budget : (parsedData.is_over_budget || false);
  const budgetLimit = req.budget_limit !== undefined ? req.budget_limit : (parsedData.budget_limit || 0);
  const overBudgetAmount = req.over_budget_amount !== undefined ? req.over_budget_amount : (parsedData.over_budget_amount || 0);

  return {
    ...req,
    floor_tag: req.floor_tag || parsedData.floor_tag || "All Floors",
    items: parsedData.items || [],
    categories: parsedData.categories || [],
    total_estimated_amount: parsedData.total_estimated_amount || req.total_estimated_amount || 0,
    total_items_count: parsedData.items?.length || 0,
    site_notes: siteNotesOf(parsedData, req),
    vendor_quotation: siteVendorQuotation({ ...req, vendor_quotation: parsedData.vendor_quotation }),
    approver_info: parsedData.approver_info || null,
    is_over_budget: Boolean(isOverBudget),
    budget_limit: Number(budgetLimit) || 0,
    over_budget_amount: Number(overBudgetAmount) || 0,
    budget_breakdown: parsedData.budget_breakdown || null,
  };
}

// ── Re-approval (web requisition-approval.mjs, PR #174) ──────────────────────
// Procurement replaces the comparison file after sending it. The batch keeps its id;
// only the file revision goes up. Earlier files stay listed in
// vendor_quotation.previous_files so the approver can still open them.

/** Statuses whose comparison file procurement may replace. */
export const REPLACEABLE_STATUSES = ["pending_approval", "rejected", "approved"];

function currentQuote(record: AnyRecord | null | undefined): AnyRecord | null {
  return record?.vendor_quotation ?? requisitionNotes(record).vendor_quotation ?? null;
}

/** File revision of the quote now attached; 1 for anything uploaded before re-approval existed. */
export function fileRevision(record: AnyRecord | null | undefined): number {
  const revision = Number(currentQuote(record)?.revision);
  return Number.isInteger(revision) && revision > 0 ? revision : 1;
}

/** Batch the current quote was uploaded in, or null for a single-site upload. */
export function quoteBatchId(record: AnyRecord | null | undefined): string | null {
  return currentQuote(record)?.batch_id || null;
}

/** Why this site cannot take a replaced file, or "" when it can. */
export function replacementBlock(record: AnyRecord, hasConfirmedDelivery: boolean): string {
  if (record?.status === "ordered" || record?.status === "po_issued") return "PO already issued";
  if (record?.status === "approved" && hasConfirmedDelivery) return "Delivery already received";
  if (!REPLACEABLE_STATUSES.includes(record?.status)) return "Not sent for approval yet";
  return "";
}

export interface FileReplacement {
  file_url: string;
  file_name: string;
  note?: string;
  revision: number;
  revision_id: string;
  approver_info: AnyRecord;
  actor_id: string;
  actor_name: string;
  timestamp: string;
}

/**
 * Notes for one site after its comparison file is replaced. The site goes back to
 * pending_approval; an earlier approval or rejection is kept as previous_decision.
 */
export function prepareFileReplacement(record: AnyRecord, change: FileReplacement): AnyRecord {
  const notes = requisitionNotes(record);
  const quote = siteVendorQuotation(record) || {};
  const earlier = Array.isArray(quote.previous_files) ? quote.previous_files : [];
  const previous_files = quote.file_url
    ? [...earlier, {
        revision: fileRevision(record), file_url: quote.file_url, file_name: quote.file_name || "",
        uploaded_at: quote.replaced_at || quote.uploaded_at || null,
      }]
    : earlier;
  const decided = record.status === "approved" || record.status === "rejected";
  const note = String(change.note || "").trim();
  const vendor_quotation = {
    ...quote,
    total_quoted_amount: quote.total_quoted_amount ?? siteEstimatedAmount(record),
    file_url: change.file_url,
    file_name: change.file_name,
    revision: change.revision,
    revision_id: change.revision_id,
    is_reapproval: true,
    reapproval_note: note,
    replaced_at: change.timestamp,
    replaced_by_id: change.actor_id,
    replaced_by_name: change.actor_name,
    previous_files,
    previous_decision: decided ? {
      status: record.status,
      by_name: notes.approver_info?.name || "Approver",
      remarks: notes.approver_info?.remarks || "",
      at: notes.approver_info?.action_at || null,
    } : null,
    // One summary per replacement; the per-site outbox handler stays quiet.
    approval_notification_mode: "batch_summary",
  };
  return {
    ...notes,
    vendor_quotation,
    approver_info: change.approver_info,
    updated_at: change.timestamp,
    status_history: [...(Array.isArray(notes.status_history) ? notes.status_history : []), {
      status: "pending_approval", type: "file_replaced", previous_status: record.status,
      revision: change.revision, by_id: change.actor_id, by_name: change.actor_name,
      remarks: "Comparison file replaced (Rev " + change.revision + ")" + (note ? ": " + note : ""),
      timestamp: change.timestamp,
    }],
  };
}

/** True when this site had been approved before its file was replaced. */
export function wasApprovedBeforeReplacement(record: AnyRecord): boolean {
  return currentQuote(record)?.previous_decision?.status === "approved";
}

// ── Actor / role checks ───────────────────────────────────────────────────────

export interface RequisitionActor {
  userId: string;
  isMasterAdmin: boolean;
  deleted: boolean;
  fullName: string;
  email: string;
  /** Active organization_memberships roles in the given organization (lower-cased). */
  orgRoles: string[];
}

/** Profile + active org roles, read with the admin client (web reads the same tables). */
export async function getRequisitionActor(admin: Admin, userId: string, organizationId: string | null): Promise<RequisitionActor> {
  const [{ data: profile, error: profileError }, membershipsRes] = await Promise.all([
    admin.from("users").select("id, full_name, email, is_master_admin, deleted_at").eq("id", userId).maybeSingle(),
    organizationId
      ? admin.from("organization_memberships").select("role")
          .eq("organization_id", organizationId).eq("user_id", userId).eq("is_active", true)
      : Promise.resolve({ data: [] as { role: string }[], error: null }),
  ]);
  if (profileError) throw profileError;
  if (membershipsRes.error) throw membershipsRes.error;
  return {
    userId,
    isMasterAdmin: Boolean(profile?.is_master_admin),
    deleted: !profile || Boolean(profile.deleted_at),
    fullName: profile?.full_name || "",
    email: profile?.email || "",
    orgRoles: (membershipsRes.data || []).map((m: { role: string }) => String(m.role || "").toLowerCase()),
  };
}

/** Web PATCH / bulk-approval gate: master admin, or an active procurement / admin org role. */
export function isRequisitionSubmitter(actor: RequisitionActor): boolean {
  return actor.isMasterAdmin || actor.orgRoles.some((role) => SUBMITTER_ROLES.includes(role));
}

/** Active property_memberships roles for one property (lower-cased). */
export async function getActivePropertyRoles(admin: Admin, userId: string, propertyId: string): Promise<string[]> {
  const { data, error } = await admin.from("property_memberships").select("role")
    .eq("user_id", userId).eq("property_id", propertyId).eq("is_active", true);
  if (error) throw error;
  return (data || []).map((m: { role: string }) => String(m.role || "").toLowerCase());
}

/** Error JSON shape the mobile routes return for a NextResponse-free helper. */
export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String((err as AnyRecord)?.message || "Unknown error");
}
