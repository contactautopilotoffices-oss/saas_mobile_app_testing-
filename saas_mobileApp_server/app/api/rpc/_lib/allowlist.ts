import { getPropertyAccess } from "@/lib/auth";
import { getUserProfile } from "@/lib/authorization";

/**
 * Explicit allow-list for the generic /api/rpc proxy.
 *
 * The proxy runs functions with the service-role client, so every entry must be a
 * read-only function that the mobile app actually calls, and each entry decides who
 * may call it and builds the exact parameter object that is sent (unknown keys from
 * the request body are dropped). Anything not listed here is rejected with 403.
 *
 * Callers (saas_mobile_app):
 *   get_usage_metrics         components/dashboard/AnalyticsTab.tsx (super-admin dashboard)
 *   get_property_health_score hooks/useOrgData.ts
 *   get_attention_items       hooks/useOrgData.ts
 *
 * Write functions such as create_user_with_membership are intentionally absent:
 * use the permission-checked routes (e.g. POST /api/users/create) instead.
 */

export type RpcCheck =
  | { ok: true; params: Record<string, unknown> }
  | { ok: false; status: number; error: string };

type RpcHandler = (userId: string, params: Record<string, unknown>) => Promise<RpcCheck>;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readPropertyId(params: Record<string, unknown>): string | null {
  // useOrgData sends `property_id` for the health score; the SQL argument is p_property_id.
  const raw = params.p_property_id ?? params.property_id;
  return typeof raw === "string" && UUID_RE.test(raw) ? raw : null;
}

async function requirePropertyAccess(userId: string, propertyId: string | null): Promise<RpcCheck | null> {
  if (!propertyId) return { ok: false, status: 400, error: "A valid p_property_id is required" };
  const access = await getPropertyAccess(userId, propertyId);
  if (!access.authorized) return { ok: false, status: 403, error: "Access denied to this property" };
  return null;
}

function readLimit(params: Record<string, unknown>, fallback: number, max: number): number {
  const n = Number(params.p_limit);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(Math.floor(n), max);
}

const RPC_ALLOWLIST: Record<string, RpcHandler> = {
  // Takes no arguments and returns platform-wide engagement metrics for every user.
  // Web serves the same data from /api/admin/usage-metrics, which (without an orgId
  // filter) is master-admin only, and the mobile caller is the super-admin dashboard.
  async get_usage_metrics(userId) {
    const profile = await getUserProfile(userId);
    if (profile?.is_master_admin !== true) {
      return { ok: false, status: 403, error: "Only master admins can view usage metrics" };
    }
    return { ok: true, params: {} };
  },

  async get_property_health_score(userId, params) {
    const propertyId = readPropertyId(params);
    const denied = await requirePropertyAccess(userId, propertyId);
    if (denied) return denied;
    return { ok: true, params: { p_property_id: propertyId } };
  },

  async get_attention_items(userId, params) {
    const propertyId = readPropertyId(params);
    const denied = await requirePropertyAccess(userId, propertyId);
    if (denied) return denied;
    return { ok: true, params: { p_property_id: propertyId, p_limit: readLimit(params, 10, 50) } };
  },
};

export async function authorizeRpc(fn: string, userId: string, rawParams: unknown): Promise<RpcCheck> {
  if (!Object.prototype.hasOwnProperty.call(RPC_ALLOWLIST, fn)) {
    return { ok: false, status: 403, error: "This function is not available" };
  }
  const params =
    rawParams && typeof rawParams === "object" && !Array.isArray(rawParams)
      ? (rawParams as Record<string, unknown>)
      : {};
  return RPC_ALLOWLIST[fn](userId, params);
}
