// Shared helpers for the checklist (SOP) routes. Not a route file.

/** Roles web treats as checklist admins (rate route, report route, SOPCompletionDetail isAdmin). */
// Web (origin/main rate, report, checklistAiReview) includes ops_super_admin.
export const CHECKLIST_ADMIN_ROLES = ["property_admin", "org_admin", "org_super_admin", "master_admin", "ops_super_admin"];

export function isChecklistAdminRole(role: string | undefined | null): boolean {
  return !!role && CHECKLIST_ADMIN_ROLES.includes(role.toLowerCase());
}

/** Same sanitizer as web PUT sop/templates/[templateId] (sanitizeParams). */
export function sanitizeStepParams(raw: unknown): { id: string; name: string; type: string; is_required: boolean }[] {
  if (!raw) return [];
  let arr: unknown = raw;
  if (typeof raw === "string") {
    try {
      arr = JSON.parse(raw);
    } catch {
      arr = [];
    }
  }
  if (!Array.isArray(arr)) return [];
  return arr.map((p: any, idx: number) => ({
    id: p?.id || `param_${idx}_${Date.now()}`,
    name: typeof p === "string" ? p : p?.name || p?.title || `Param ${idx + 1}`,
    type: p?.type || "yes_no",
    is_required: p?.is_required !== false,
  }));
}
