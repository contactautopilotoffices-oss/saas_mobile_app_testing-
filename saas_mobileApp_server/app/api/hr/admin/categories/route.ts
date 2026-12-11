/**
 * /api/hr/admin/categories — HR Admin Config categories (port of web saas_one app/api/hr/admin/categories).
 *
 * GET                       → { success, data: [category + scope ('org'|'global') + default_hr_owner] }
 *                             active rows employees see (org rows win over a global default with the same
 *                             type/name/sub-category, as /api/hr/categories does) + this org's inactive rows.
 * POST   { ticket_type, category_name, sub_category_name?, first_level_owner_type?, default_hr_owner_id?,
 *          l1_sla_days..l10_sla_days? } → { success, data } — always an org-owned row.
 * PATCH  { id, ...same fields, is_active? } → { success, data, message }
 * DELETE ?id=               → deactivates an org row (is_active=false). Web hard-deletes.
 *
 * Access: org super admin / HR of the caller's org (lib/hr/config.ts). Differences from web (not org-scoped,
 * no auth, GET seeds 36 defaults):
 *   - no seeding (hr.md HR23); every write is to the caller's org only.
 *   - a GLOBAL default row (organization_id NULL, shared by every org) is never modified. Changing its TAT / owner
 *     creates this org's own copy with the same name, and this org's open tickets on the shared row move to the
 *     copy. Renaming / changing the type / deactivating a shared default is refused (409).
 *   - SLA change → open tickets of the category IN THIS ORG get sla_due_at = created_at + l{current_level} days
 *     (web categories/route.ts:219-247, which recomputes every org).
 *   - web's hr_ticket_audit_trail write is skipped (no migration creates that table).
 */
import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { type Admin, HR_TICKET_TYPES, isCallerError, isUuid, jsonError, lower } from "@/lib/hr/core";
import {
  CATEGORY_L1_OWNER_TYPES,
  SLA_LEVEL_KEYS,
  cleanSlaDays,
  defaultLevelDays,
  isActiveMember,
  resolveHrAdmin,
} from "@/lib/hr/config";

export const dynamic = "force-dynamic";

const SELECT = "*, default_hr_owner:users!default_hr_owner_id(id, email, full_name)";
const SELECT_PLAIN = "*";
const OPEN_EXCLUDED = '("resolved","closed","cancelled")';

const keyOf = (r: any) => `${r.ticket_type}|${lower(r.category_name)}|${lower(r.sub_category_name)}`;

function out(row: any) {
  if (!row) return row;
  const owner = row.default_hr_owner;
  return {
    ...row,
    scope: row.organization_id ? "org" : "global",
    default_hr_owner: owner ? { id: owner.id, full_name: owner.full_name || owner.email || "User", email: owner.email ?? null } : null,
  };
}

async function selectRows(admin: Admin, build: (sel: string) => any): Promise<{ data: any[] | any; error: any }> {
  // The embedded owner join needs the FK name; fall back to plain rows if this DB names it differently.
  const first = await build(SELECT);
  if (!first.error) return first;
  console.warn("[hr/admin/categories] owner join failed, retrying without it:", first.error.message);
  return build(SELECT_PLAIN);
}

/** Type / name / sub / L1 owner / default owner / SLA fields from a body. Error string when invalid. */
async function readFields(
  admin: Admin,
  orgId: string,
  body: Record<string, any>,
  creating: boolean
): Promise<{ fields: Record<string, any> } | { error: string }> {
  const f: Record<string, any> = {};

  if (body.ticket_type !== undefined || creating) {
    if (!(HR_TICKET_TYPES as readonly string[]).includes(body.ticket_type)) return { error: "Choose a valid ticket type." };
    f.ticket_type = body.ticket_type;
    f.is_confidential = body.ticket_type === "confidential_feedback";
    f.is_anonymous = body.ticket_type === "anonymous_feedback";
  }
  if (body.category_name !== undefined || creating) {
    const name = typeof body.category_name === "string" ? body.category_name.trim() : "";
    if (!name) return { error: "Category name is required." };
    if (name.length > 120) return { error: "Category name is too long (max 120 characters)." };
    f.category_name = name;
  }
  if (body.sub_category_name !== undefined) {
    if (body.sub_category_name !== null && typeof body.sub_category_name !== "string") return { error: "Invalid sub-category." };
    const sub = String(body.sub_category_name ?? "").trim();
    if (sub.length > 120) return { error: "Sub-category is too long (max 120 characters)." };
    f.sub_category_name = sub || null;
  }
  if (body.first_level_owner_type !== undefined || creating) {
    const t =
      body.first_level_owner_type ??
      (f.ticket_type === "grievance" ? "reporting_manager" : f.ticket_type === "hr_query" ? "hr" : "director");
    if (!(CATEGORY_L1_OWNER_TYPES as readonly string[]).includes(t)) return { error: "Choose a valid Level 1 owner." };
    f.first_level_owner_type = t;
  }
  if (body.default_hr_owner_id !== undefined) {
    const id = body.default_hr_owner_id;
    if (id === null || id === "") f.default_hr_owner_id = null;
    else if (!(await isActiveMember(admin, orgId, id))) return { error: "The default HR owner must be an active member of this organization." };
    else f.default_hr_owner_id = id;
  }
  if (f.first_level_owner_type === "specific_user" && body.default_hr_owner_id !== undefined && !f.default_hr_owner_id) {
    return { error: "Pick the specific user who owns Level 1." };
  }
  for (let n = 1; n <= 10; n++) {
    const k = `l${n}_sla_days`;
    if (body[k] === undefined) {
      if (creating && n <= 4) f[k] = defaultLevelDays(n); // web POST defaults 3/7/10/12
      continue;
    }
    if (body[k] === null && n > 4) {
      f[k] = null;
      continue;
    }
    const v = cleanSlaDays(body[k]);
    if (v === null) return { error: `Level ${n} TAT must be more than 0 and at most 365 days.` };
    f[k] = v;
  }
  return { fields: f };
}

/** Web categories/route.ts:219-247, limited to this org's open tickets. */
async function recomputeOpenTicketSla(admin: Admin, orgId: string, categoryId: string, cat: any): Promise<number> {
  const { data: tickets, error } = await admin
    .from("hr_tickets")
    .select("id, created_at, current_level")
    .eq("organization_id", orgId)
    .eq("category_id", categoryId)
    .not("status", "in", OPEN_EXCLUDED)
    .limit(2000);
  if (error) {
    console.warn("[hr/admin/categories] open tickets lookup failed:", error.message);
    return 0;
  }
  let n = 0;
  const now = new Date().toISOString();
  for (const t of (tickets || []) as any[]) {
    const lvl = Number(t.current_level) || 1;
    const days = Number(cat[`l${lvl}_sla_days`]) || defaultLevelDays(lvl);
    const due = new Date(new Date(t.created_at).getTime() + days * 86400000).toISOString();
    const { error: uErr } = await admin.from("hr_tickets").update({ sla_due_at: due, updated_at: now }).eq("id", t.id).eq("organization_id", orgId);
    if (uErr) console.warn("[hr/admin/categories] SLA recompute failed for", t.id, uErr.message);
    else n++;
  }
  return n;
}

async function duplicateExists(admin: Admin, orgId: string, row: { ticket_type: string; category_name: string; sub_category_name?: string | null }, exceptId?: string) {
  const { data } = await admin
    .from("hr_ticket_categories")
    .select("id, ticket_type, category_name, sub_category_name")
    .eq("organization_id", orgId)
    .eq("ticket_type", row.ticket_type)
    .eq("is_active", true)
    .ilike("category_name", row.category_name.replace(/[%_\\]/g, "\\$&"));
  const k = keyOf(row);
  return (data || []).some((r: any) => r.id !== exceptId && keyOf(r) === k);
}

async function loadCategory(admin: Admin, id: string) {
  return selectRows(admin, (sel) => admin.from("hr_ticket_categories").select(sel).eq("id", id).maybeSingle());
}

// ── GET ─────────────────────────────────────────────────────────────────────

export async function GET(request: NextRequest) {
  try {
    const caller = await resolveHrAdmin(request, new URL(request.url).searchParams.get("orgId"));
    if (isCallerError(caller)) return caller;
    const admin = createAdminClient();

    const { data, error } = await selectRows(admin, (sel) =>
      admin
        .from("hr_ticket_categories")
        .select(sel)
        .or(`organization_id.eq.${caller.orgId},organization_id.is.null`)
        .order("ticket_type", { ascending: true })
        .order("category_name", { ascending: true })
    );
    if (error) {
      console.error("[hr/admin/categories GET] error:", error.message);
      return jsonError("Could not load the categories.", 500);
    }

    const rows = (data || []) as any[];
    const activeOrgKeys = new Set(rows.filter((r) => r.organization_id && r.is_active !== false).map(keyOf));
    const list = rows.filter((r) => {
      if (r.organization_id) return true; // this org's rows, active or not
      return r.is_active !== false && !activeOrgKeys.has(keyOf(r)); // shared defaults employees still see
    });
    return NextResponse.json({ success: true, data: list.map(out) });
  } catch (err) {
    console.error("[hr/admin/categories GET] unexpected error:", err);
    return jsonError("Could not load the categories.", 500);
  }
}

// ── POST (create) ───────────────────────────────────────────────────────────

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => null)) as Record<string, any> | null;
    if (!body || typeof body !== "object" || Array.isArray(body)) return jsonError("Invalid request body", 400);
    const caller = await resolveHrAdmin(request, body.organization_id);
    if (isCallerError(caller)) return caller;
    const admin = createAdminClient();

    const r = await readFields(admin, caller.orgId, body, true);
    if ("error" in r) return jsonError(r.error, 400);
    const fields = r.fields;
    if (await duplicateExists(admin, caller.orgId, fields as any)) {
      return jsonError(`"${fields.category_name}" already exists for this ticket type.`, 409);
    }

    const { data, error } = await selectRows(admin, (sel) =>
      admin
        .from("hr_ticket_categories")
        .insert({ ...fields, organization_id: caller.orgId, is_active: true })
        .select(sel)
        .single()
    );
    if (error) {
      console.error("[hr/admin/categories POST] error:", error.message);
      return jsonError("Could not create the category.", 500);
    }
    return NextResponse.json({ success: true, data: out(data), message: `Category "${fields.category_name}" added.` });
  } catch (err) {
    console.error("[hr/admin/categories POST] unexpected error:", err);
    return jsonError("Could not create the category.", 500);
  }
}

// ── PATCH (edit / reactivate) ───────────────────────────────────────────────

export async function PATCH(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => null)) as Record<string, any> | null;
    if (!body || typeof body !== "object" || Array.isArray(body)) return jsonError("Invalid request body", 400);
    if (!isUuid(body.id)) return jsonError("Category ID is required", 400);
    const caller = await resolveHrAdmin(request, body.organization_id);
    if (isCallerError(caller)) return caller;
    const orgId = caller.orgId;
    const admin = createAdminClient();

    const { data: existing, error: loadErr } = await loadCategory(admin, body.id);
    if (loadErr) return jsonError("Could not load the category.", 500);
    if (!existing || (existing.organization_id && existing.organization_id !== orgId)) return jsonError("Category not found", 404);

    const r = await readFields(admin, orgId, body, false);
    if ("error" in r) return jsonError(r.error, 400);
    const fields = r.fields;
    if (body.is_active !== undefined) {
      if (typeof body.is_active !== "boolean") return jsonError("is_active must be true or false.", 400);
      fields.is_active = body.is_active;
    }
    if (Object.keys(fields).length === 0) return jsonError("Nothing to update.", 400);

    const slaChanged = SLA_LEVEL_KEYS.some((k) => fields[k] !== undefined && Number(fields[k]) !== Number(existing[k]));
    const now = new Date().toISOString();
    let saved: any;
    let movedTickets = 0;

    if (!existing.organization_id) {
      // Shared default: never modified. Identity / active changes are refused; TAT / owner changes make an org copy.
      const identityChange =
        (fields.ticket_type !== undefined && fields.ticket_type !== existing.ticket_type) ||
        (fields.category_name !== undefined && lower(fields.category_name) !== lower(existing.category_name)) ||
        (fields.sub_category_name !== undefined && lower(fields.sub_category_name) !== lower(existing.sub_category_name)) ||
        fields.is_active === false;
      if (identityChange) {
        return jsonError(
          "This is a shared default category used by every organization. You can change its TAT and Level 1 owner for your organization, or add your own category instead of renaming or removing it.",
          409
        );
      }
      const { id: _id, created_at: _c, updated_at: _u, default_hr_owner: _o, scope: _s, organization_id: _org, ...base } = existing;
      const copy: Record<string, any> = { ...base, ...fields, organization_id: orgId, is_active: true, updated_at: now };
      const ins = await selectRows(admin, (sel) => admin.from("hr_ticket_categories").insert(copy).select(sel).single());
      if (ins.error) {
        console.error("[hr/admin/categories PATCH] org copy failed:", ins.error.message);
        return jsonError("Could not save the category for your organization.", 500);
      }
      saved = ins.data;
      // This org's open tickets on the shared row follow the org's own copy (escalation reads the ticket's category).
      const { data: moved, error: mvErr } = await admin
        .from("hr_tickets")
        .update({ category_id: saved.id, updated_at: now })
        .eq("organization_id", orgId)
        .eq("category_id", existing.id)
        .not("status", "in", OPEN_EXCLUDED)
        .select("id");
      if (mvErr) console.warn("[hr/admin/categories] moving open tickets to the org copy failed:", mvErr.message);
      movedTickets = (moved || []).length;
    } else {
      const next = { ...existing, ...fields };
      const identityChange =
        fields.ticket_type !== undefined || fields.category_name !== undefined || fields.sub_category_name !== undefined || fields.is_active === true;
      if (identityChange && next.is_active !== false && (await duplicateExists(admin, orgId, next, existing.id))) {
        return jsonError(`"${next.category_name}" already exists for this ticket type.`, 409);
      }
      const upd = await selectRows(admin, (sel) =>
        admin
          .from("hr_ticket_categories")
          .update({ ...fields, updated_at: now })
          .eq("id", existing.id)
          .eq("organization_id", orgId)
          .select(sel)
          .single()
      );
      if (upd.error) {
        console.error("[hr/admin/categories PATCH] update failed:", upd.error.message);
        return jsonError("Could not update the category.", 500);
      }
      saved = upd.data;
    }

    const recomputed = slaChanged ? await recomputeOpenTicketSla(admin, orgId, saved.id, saved) : 0;
    const parts = ["Category updated."];
    if (!existing.organization_id) parts.push("Saved as your organization's own copy of the shared default.");
    if (recomputed) parts.push(`TAT recalculated for ${recomputed} open ticket${recomputed === 1 ? "" : "s"}.`);
    return NextResponse.json({
      success: true,
      data: out(saved),
      message: parts.join(" "),
      meta: { replaced_global_id: existing.organization_id ? null : existing.id, moved_tickets: movedTickets, recomputed_tickets: recomputed },
    });
  } catch (err) {
    console.error("[hr/admin/categories PATCH] unexpected error:", err);
    return jsonError("Could not update the category.", 500);
  }
}

// ── DELETE (deactivate) ─────────────────────────────────────────────────────

export async function DELETE(request: NextRequest) {
  try {
    const url = new URL(request.url);
    const id = url.searchParams.get("id");
    if (!isUuid(id)) return jsonError("Category ID is required", 400);
    const caller = await resolveHrAdmin(request, url.searchParams.get("orgId"));
    if (isCallerError(caller)) return caller;
    const admin = createAdminClient();

    const { data: existing, error: loadErr } = await admin
      .from("hr_ticket_categories")
      .select("id, organization_id, category_name, is_active")
      .eq("id", id)
      .maybeSingle();
    if (loadErr) return jsonError("Could not load the category.", 500);
    if (!existing || (existing.organization_id && existing.organization_id !== caller.orgId)) return jsonError("Category not found", 404);
    if (!existing.organization_id) {
      return jsonError("Shared default categories are used by every organization and can't be removed here.", 409);
    }

    const { data, error } = await selectRows(admin, (sel) =>
      admin
        .from("hr_ticket_categories")
        .update({ is_active: false, updated_at: new Date().toISOString() })
        .eq("id", id)
        .eq("organization_id", caller.orgId)
        .select(sel)
        .single()
    );
    if (error) {
      console.error("[hr/admin/categories DELETE] error:", error.message);
      return jsonError("Could not deactivate the category.", 500);
    }
    return NextResponse.json({
      success: true,
      data: out(data),
      message: `Category "${existing.category_name}" deactivated. Existing tickets keep it; new tickets can't use it.`,
    });
  } catch (err) {
    console.error("[hr/admin/categories DELETE] unexpected error:", err);
    return jsonError("Could not deactivate the category.", 500);
  }
}
