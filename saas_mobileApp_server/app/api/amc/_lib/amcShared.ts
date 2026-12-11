/**
 * Shared AMC (annual maintenance contract) helpers for the mobile server.
 * Mirrors saas_one app/api/amc/contracts/**.
 *
 * `_lib` is a private folder, so nothing here is routed.
 */

import { todayIST } from "@/app/api/ppm/_lib/ppmShared";

export const AMC_STATUSES = ["active", "expired", "expiring_soon", "renewed"] as const;
export const AMC_DOC_TYPES = ["contract", "invoice", "renewal", "certificate"] as const;
export const AMC_PAYMENT_TERMS = ["monthly", "quarterly", "annual", "one_time"] as const;
export const AMC_BUCKET = "amc-documents";

export const AMC_SELECT = "*, amc_documents(id, doc_type, file_url, file_name, uploaded_at)";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Same rule as web: expired < 0 days, expiring_soon <= 30 days, else active (IST "today"). */
export function computeAmcStatus(endDate: string): "active" | "expired" | "expiring_soon" {
  const today = Date.parse(todayIST() + "T00:00:00Z");
  const end = Date.parse(endDate.slice(0, 10) + "T00:00:00Z");
  const days = Math.round((end - today) / 86400000);
  if (days < 0) return "expired";
  if (days <= 30) return "expiring_soon";
  return "active";
}

type FieldResult = { ok: true; values: Record<string, unknown> } | { ok: false; error: string };

/**
 * Validate the editable contract fields (web form: system_name, vendor_name,
 * vendor_contact, start/end dates, contract_value, payment_terms,
 * scope_of_work, notes; PATCH may also set status). Only keys present in the
 * body are returned, so the same function serves create and partial update.
 * property_id / organization_id are never taken from the body.
 */
export function pickAmcFields(body: any): FieldResult {
  const values: Record<string, unknown> = {};
  const str = (k: string, required = false) => {
    if (!(k in body)) return null;
    const v = body[k];
    if (v === null || v === undefined || v === "") {
      if (required) return `${k} is required`;
      values[k] = null;
      return null;
    }
    if (typeof v !== "string") return `${k} must be a string`;
    const t = v.trim();
    if (required && !t) return `${k} is required`;
    values[k] = t || null;
    return null;
  };

  for (const [k, req] of [
    ["system_name", true],
    ["vendor_name", true],
    ["vendor_contact", false],
    ["scope_of_work", false],
    ["notes", false],
  ] as const) {
    const err = str(k, req);
    if (err) return { ok: false, error: err };
  }

  for (const k of ["contract_start_date", "contract_end_date"]) {
    if (!(k in body)) continue;
    if (typeof body[k] !== "string" || !DATE_RE.test(body[k])) {
      return { ok: false, error: `${k} must be YYYY-MM-DD` };
    }
    values[k] = body[k];
  }

  if ("contract_value" in body) {
    const v = body.contract_value;
    if (v === null || v === "" || v === undefined) values.contract_value = null;
    else {
      const n = typeof v === "number" ? v : parseFloat(String(v));
      if (!Number.isFinite(n) || n < 0) return { ok: false, error: "contract_value must be a number" };
      values.contract_value = n;
    }
  }

  if ("payment_terms" in body) {
    const v = body.payment_terms;
    if (v === null || v === "" || v === undefined) values.payment_terms = null;
    else if (!(AMC_PAYMENT_TERMS as readonly string[]).includes(v)) {
      return { ok: false, error: `payment_terms must be one of: ${AMC_PAYMENT_TERMS.join(", ")}` };
    } else values.payment_terms = v;
  }

  if ("status" in body && body.status !== undefined && body.status !== null && body.status !== "") {
    if (!(AMC_STATUSES as readonly string[]).includes(body.status)) {
      return { ok: false, error: `status must be one of: ${AMC_STATUSES.join(", ")}` };
    }
    values.status = body.status;
  }

  return { ok: true, values };
}
