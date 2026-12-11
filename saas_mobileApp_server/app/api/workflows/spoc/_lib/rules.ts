import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * workflow_spoc_rules reads — port of saas_one backend/lib/workflow/resolveSpoc.ts
 * (SPOC_DOMAINS, isSpocDomain, listSpocRules). Only the read half is ported; the
 * mobile app never asks for a resolved notify list.
 *
 * `_lib` is a private folder, so nothing here is routed.
 */

export const SPOC_DOMAINS = ["procurement", "petty_cash", "payment", "ticket"] as const;
export type SpocDomain = (typeof SPOC_DOMAINS)[number];

export const isSpocDomain = (x: unknown): x is SpocDomain =>
  typeof x === "string" && (SPOC_DOMAINS as readonly string[]).includes(x);

export interface SpocRule {
  id: string;
  organization_id: string;
  property_id: string | null;
  domain: SpocDomain;
  stage: string;
  level: number;
  spoc_user_id: string | null;
  spoc_role: string | null;
  sla_hours: number | null;
  is_active: boolean;
}

const RULE_COLUMNS =
  "id, organization_id, property_id, domain, stage, level, spoc_user_id, spoc_role, sla_hours, is_active";

// PostgREST truncates a response at 1000 rows, so every list read pages explicitly.
const PAGE = 1000;

// A property id reaches an .or() filter string, which PostgREST does not parameterise.
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type PageResult<T> = { data: T[] | null; error: { message: string } | null };

async function fetchAllRows<T>(run: (from: number, to: number) => PromiseLike<PageResult<T>>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await run(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const rows = data || [];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

export interface ListSpocRulesInput {
  organizationId: string;
  domain?: SpocDomain | null;
  stage?: string | null;
  /**
   * null/undefined -> org-wide rules only.
   * A uuid -> that property's rules PLUS the org-wide layer it inherits, unless
   * exactScope is set, which returns only rows stored at that exact scope.
   */
  propertyId?: string | null;
  exactScope?: boolean;
  includeInactive?: boolean;
  /** extra PostgREST embed appended to the column list, e.g. the spoc user join */
  embed?: string;
}

export async function listSpocRules<T = SpocRule>(admin: SupabaseClient, input: ListSpocRulesInput): Promise<T[]> {
  const { organizationId, domain, stage, propertyId, exactScope, includeInactive, embed } = input;
  if (propertyId && !UUID_RE.test(propertyId)) throw new Error("propertyId must be a uuid");
  const columns = embed ? `${RULE_COLUMNS}, ${embed}` : RULE_COLUMNS;

  return fetchAllRows<T>((from, to) => {
    let q = admin.from("workflow_spoc_rules").select(columns).eq("organization_id", organizationId);

    if (exactScope || !propertyId) {
      q = propertyId ? q.eq("property_id", propertyId) : q.is("property_id", null);
    } else {
      q = q.or(`property_id.eq.${propertyId},property_id.is.null`);
    }
    if (domain) q = q.eq("domain", domain);
    if (stage) q = q.eq("stage", stage);
    if (!includeInactive) q = q.eq("is_active", true);

    // Ordering must be total, otherwise .range() paging can repeat or skip rows.
    return q
      .order("stage", { ascending: true })
      .order("level", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to) as unknown as PromiseLike<PageResult<T>>;
  });
}
