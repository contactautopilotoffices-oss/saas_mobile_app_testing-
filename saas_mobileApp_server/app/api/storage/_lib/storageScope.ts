import { getPropertyAccess } from "@/lib/auth";

/**
 * Bucket + path rules shared by /api/storage/upload and /api/storage/remove.
 *
 * Both routes use the service-role client, so storage RLS does not apply. Only the
 * buckets the mobile app uploads to through these routes are allowed, and every path
 * must follow the bucket's layout, which always includes the caller's own user id
 * (and, where the object belongs to a property, a property the caller can access).
 * A caller can therefore only write or delete objects under their own prefix.
 *
 * Callers (saas_mobile_app):
 *   ticket_photos      components/cassandra/CassandraSessionModal.tsx  before-photos/<propertyId>/<userId>/<file>
 *   meeting-rooms      services/meetingRoomService.ts                  <userId>/<file>   (same layout as web /api/meeting-rooms/photos)
 *   procurement-items  components/procurement/ProcurementCatalogModal.tsx <propertyId>/<userId>/<file>
 */

type Segment = { literal: string } | "property" | "user";

interface BucketRule {
  /** Directory segments before the file name, in order. */
  segments: Segment[];
  /** Overwrite an existing object. No current caller needs it (all file names are timestamped). */
  upsert: boolean;
}

const BUCKET_RULES: Record<string, BucketRule> = {
  ticket_photos: { segments: [{ literal: "before-photos" }, "property", "user"], upsert: false },
  "meeting-rooms": { segments: ["user"], upsert: false },
  "procurement-items": { segments: ["property", "user"], upsert: false },
  "hr-ticket-attachments": { segments: ["user"], upsert: true },
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FILE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
const MAX_PATH_LENGTH = 512;

export type ScopeResult =
  | { ok: true; upsert: boolean }
  | { ok: false; status: number; error: string };

function deny(status: number, error: string): ScopeResult {
  return { ok: false, status, error };
}

/**
 * Validate that `path` in `bucket` is inside the caller's own scope.
 * Rejects unknown buckets, `..`, leading `/`, backslashes, empty segments and any
 * path that does not match the bucket's layout.
 */
export async function checkStoragePath(userId: string, bucket: unknown, path: unknown): Promise<ScopeResult> {
  if (typeof bucket !== "string" || !Object.prototype.hasOwnProperty.call(BUCKET_RULES, bucket)) {
    return deny(403, "Storage bucket not allowed");
  }
  if (typeof path !== "string" || path.length === 0 || path.length > MAX_PATH_LENGTH) {
    return deny(400, "Invalid storage path");
  }
  if (path.startsWith("/") || path.includes("\\") || path.includes("..")) {
    return deny(400, "Invalid storage path");
  }

  const parts = path.split("/");
  if (parts.some((p) => p.length === 0)) return deny(400, "Invalid storage path");

  const rule = BUCKET_RULES[bucket];
  if (parts.length !== rule.segments.length + 1) {
    return deny(403, "Storage path is outside your scope");
  }

  const fileName = parts[parts.length - 1];
  if (!FILE_NAME_RE.test(fileName)) return deny(400, "Invalid file name");

  for (let i = 0; i < rule.segments.length; i++) {
    const seg = rule.segments[i];
    const value = parts[i];
    if (seg === "user") {
      if (value !== userId) return deny(403, "Storage path is outside your scope");
    } else if (seg === "property") {
      if (!UUID_RE.test(value)) return deny(403, "Storage path is outside your scope");
      const access = await getPropertyAccess(userId, value);
      if (!access.authorized) return deny(403, "Access denied to this property");
    } else if (value !== seg.literal) {
      return deny(403, "Storage path is outside your scope");
    }
  }

  return { ok: true, upsert: rule.upsert };
}
