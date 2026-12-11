/**
 * Material request pipeline for the Ops screens (home tile + 02_18): how many requests sit at each
 * stage, what is committed in rupees, and what was delivered this month.
 *
 * Stages use web material-requests-summary's buckets:
 *   need quote  pending_quotation | pending | requested
 *   decide      pending_approval | quoted | negotiating
 *   to order    approved
 *   ordered     ordered (not delivered yet)
 * Money (only when the caller may see prices, lib/procurement createPriceVisibilityChecker):
 *   decide value     lowest live quote (L1) of each request waiting for a decision
 *   committed value  approved + ordered: the approved quote's total_cost, else total_amount, else L1
 *   delivered        delivered_at in this IST month (count + value)
 */
import { createPriceVisibilityChecker } from "@/lib/procurement";

type Admin = { from: (table: string) => any };

const NEEDS_QUOTE = ["pending_quotation", "pending", "requested"];
const NEEDS_DECISION = ["pending_approval", "quoted", "negotiating"];

const num = (v: unknown) => Number(v ?? 0) || 0;
const istMonth = (iso: string | null | undefined) => (iso ? new Date(new Date(iso).getTime() + 330 * 60_000).toISOString().slice(0, 7) : "");

export interface MaterialFlow {
  available: boolean;
  open: number;
  needQuote: number;
  decide: number;
  toOrder: number;
  ordered: number;
  pricesVisible: boolean;
  decideValue: number | null;
  committedValue: number | null;
  deliveredMonth: number;
  deliveredMonthValue: number | null;
  oldestDays: number | null;
}

export async function materialFlow(admin: Admin, opts: { orgId: string; propertyId: string | null; userId: string }): Promise<MaterialFlow> {
  let q = admin
    .from("material_requests")
    .select("id, status, property_id, created_at, delivered_at, total_amount, comparatives:material_request_comparatives(status, total_cost)")
    .eq("organization_id", opts.orgId)
    .order("created_at", { ascending: false })
    .range(0, 1999);
  if (opts.propertyId) q = q.eq("property_id", opts.propertyId);
  const { data, error } = await q;
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
  const list: any[] = data || [];

  // One price check per property, as ops-detail does per request.
  const canSee = createPriceVisibilityChecker(opts.userId);
  const props = [...new Set(list.map((r) => r.property_id).filter(Boolean))] as string[];
  const visible = new Map<string, boolean>();
  await Promise.all(props.map(async (p) => visible.set(p, await canSee(opts.orgId, p))));
  const priced = (r: any) => (r.property_id ? visible.get(r.property_id) === true : props.length === 0);
  const pricesVisible = props.length === 0 || [...visible.values()].some(Boolean);

  const quotes = (r: any) => (Array.isArray(r.comparatives) ? r.comparatives : []).filter((c: any) => c.status !== "rejected");
  const l1 = (r: any) => {
    const costs = quotes(r).map((c: any) => num(c.total_cost)).filter((n: number) => n > 0);
    return costs.length ? Math.min(...costs) : 0;
  };
  const committed = (r: any) => {
    const approved = quotes(r).find((c: any) => c.status === "approved" && num(c.total_cost) > 0);
    return approved ? num(approved.total_cost) : num(r.total_amount) > 0 ? num(r.total_amount) : l1(r);
  };

  const st = (r: any) => String(r.status || "");
  const needQuote = list.filter((r) => NEEDS_QUOTE.includes(st(r)));
  const decide = list.filter((r) => NEEDS_DECISION.includes(st(r)));
  const toOrder = list.filter((r) => st(r) === "approved");
  const ordered = list.filter((r) => st(r) === "ordered");
  const open = [...needQuote, ...decide, ...toOrder, ...ordered];
  const thisMonth = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 7);
  const delivered = list.filter((r) => st(r) === "delivered" && istMonth(r.delivered_at) === thisMonth);
  const ages = open.map((r) => Math.max(0, Math.floor((Date.now() - new Date(r.created_at).getTime()) / 86_400_000)));
  const sum = (rs: any[], f: (r: any) => number) => Math.round(rs.filter(priced).reduce((s, r) => s + f(r), 0));

  return {
    available: list.length > 0,
    open: open.length,
    needQuote: needQuote.length,
    decide: decide.length,
    toOrder: toOrder.length,
    ordered: ordered.length,
    pricesVisible,
    decideValue: pricesVisible ? sum(decide, l1) : null,
    committedValue: pricesVisible ? sum([...toOrder, ...ordered], committed) : null,
    deliveredMonth: delivered.length,
    deliveredMonthValue: pricesVisible ? sum(delivered, committed) : null,
    oldestDays: ages.length ? Math.max(...ages) : null,
  };
}
