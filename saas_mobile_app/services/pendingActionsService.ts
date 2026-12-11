/**
 * Pending actions inbox ("Needs your action") — mobile side of web NotificationBell's Pending tab
 * (saas_one origin/main frontend/components/dashboard/NotificationBell.tsx:278-330, 541-597).
 *
 *   GET   /api/pending-actions                 your open rows, newest first (server: recipient_id = you)
 *   PATCH /api/pending-actions { id, status, action }   close one of your rows ('done' | 'dismissed')
 *   GET   /api/petty-cash/pending-actions      petty cash steps waiting on you (web merges these in too)
 *
 * The inbox only records the verb; domain work stays on each module's own routes. Web links point
 * at web pages, so routeForPendingAction maps them to the app screens that hold the same data.
 */
import { serverApi } from '@/lib/serverApi';
import { pettyCashService, type PettyCashPendingAction } from '@/services/pettyCashService';
import { electricityPipelineService, type UploadFile } from '@/services/electricityPipelineService';

export interface PendingAction {
  id: string;
  organization_id?: string | null;
  recipient_id?: string;
  domain: string;
  entity_type: string;
  entity_id: string;
  title: string;
  description?: string | null;
  actions: string[] | null;
  deep_link?: string | null;
  status?: string;
  created_at: string;
}

/** One button. `kind` decides what a tap does (web handleExecuteAction). */
export interface InboxButton {
  key: string;
  label: string;
  kind: 'approve' | 'reject' | 'respond' | 'open';
}

export interface InboxItem {
  id: string;
  source: 'system_action' | 'petty_cash';
  title: string;
  description?: string;
  module: string;
  created_at: string;
  buttons: InboxButton[];
  /** Dismiss is offered for inbox rows only (web PendingActionsBell); petty cash steps close at the source. */
  canDismiss: boolean;
  raw: PendingAction | PettyCashPendingAction;
}

const MODULE_LABEL: Record<string, string> = {
  electricity_dispute: 'Electricity dispute',
  electricity_payment: 'Electricity payment',
  po_approval: 'Purchase order',
  invoice_control: 'Invoice check',
  aop_bounty: 'AOP bounty',
};

export function moduleLabel(domain?: string | null): string {
  if (!domain) return 'Action';
  if (MODULE_LABEL[domain]) return MODULE_LABEL[domain];
  const s = domain.replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * Web NotificationBell.tsx:285-290: approve → Approve, reject → Reject, respond → Respond, anything
 * else (view, mark_paid, …) → View. Duplicate View buttons are folded into one.
 */
function buttonsFor(verbs: string[] | null | undefined): InboxButton[] {
  const out: InboxButton[] = [];
  const seen = new Set<string>();
  for (const v of verbs && verbs.length ? verbs : ['view']) {
    const b: InboxButton =
      v === 'approve' ? { key: 'approve', label: 'Approve', kind: 'approve' }
      : v === 'reject' ? { key: 'reject', label: 'Reject', kind: 'reject' }
      : v === 'respond' ? { key: 'respond', label: 'Respond', kind: 'respond' }
      : { key: 'view', label: 'View', kind: 'open' };
    if (seen.has(b.key)) continue;
    seen.add(b.key);
    out.push(b);
  }
  return out;
}

function fromSystem(a: PendingAction): InboxItem {
  return {
    id: `sys-${a.id}`,
    source: 'system_action',
    title: a.title || 'Action needed',
    description: a.description || undefined,
    module: moduleLabel(a.domain),
    created_at: a.created_at,
    buttons: buttonsFor(a.actions),
    canDismiss: true,
    raw: a,
  };
}

/** Web: every petty cash button opens the request (handleExecuteAction, source === 'petty_cash'). */
function fromPettyCash(a: PettyCashPendingAction): InboxItem {
  const seen = new Set<string>();
  const buttons: InboxButton[] = [];
  for (const b of a.actions || []) {
    if (seen.has(b.label)) continue;
    seen.add(b.label);
    buttons.push({ key: b.actionKey, label: b.label, kind: 'open' });
  }
  return {
    id: a.id,
    source: 'petty_cash',
    title: a.title,
    description: [a.subtitle, a.description].filter(Boolean).join(' · ') || undefined,
    module: a.badgeLabel || 'Petty cash',
    created_at: a.created_at,
    buttons: buttons.length ? buttons : [{ key: 'view', label: 'View', kind: 'open' }],
    canDismiss: false,
    raw: a,
  };
}

const time = (iso: string) => {
  const t = new Date(iso && !/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? `${iso}Z` : iso).getTime();
  return Number.isFinite(t) ? t : 0;
};

async function listSystem(): Promise<PendingAction[]> {
  const res = await serverApi.get<{ provisioned?: boolean; actions?: PendingAction[] }>('/api/pending-actions');
  if (res.error) throw new Error(res.error.message || 'Could not load pending actions');
  return res.data?.actions ?? [];
}

async function patch(id: string, status: 'done' | 'dismissed', action?: string) {
  const res = await serverApi.patch<{ action?: PendingAction; provisioned?: boolean }>('/api/pending-actions', {
    id,
    status,
    ...(action ? { action } : {}),
  });
  if (res.error) throw new Error(res.error.message || 'Could not update this action');
  return res.data;
}

export const pendingActionsService = {
  /**
   * Both feeds, newest first (web NotificationBell.tsx:278-327). A failing feed is skipped, as on web,
   * unless both fail.
   */
  async listInbox(orgId?: string | null): Promise<InboxItem[]> {
    const [sys, pc] = await Promise.allSettled([
      listSystem(),
      orgId ? pettyCashService.getPendingActions(orgId) : Promise.resolve({ actions: [] as PettyCashPendingAction[] }),
    ]);
    if (sys.status === 'rejected' && pc.status === 'rejected') throw sys.reason;
    const items: InboxItem[] = [
      ...(sys.status === 'fulfilled' ? sys.value.map(fromSystem) : []),
      ...(pc.status === 'fulfilled' ? (pc.value.actions || []).map(fromPettyCash) : []),
    ];
    return items.sort((a, b) => time(b.created_at) - time(a.created_at));
  },

  /** Close the row with the verb picked (web: status 'done', action = verb). */
  act(actionId: string, verb: string) {
    return patch(actionId, 'done', verb);
  },

  /** Hide the row without acting (web PendingActionsBell Dismiss). */
  dismiss(actionId: string) {
    return patch(actionId, 'dismissed');
  },

  /**
   * Electricity dispute answer — the same route the bill tracker uses
   * (POST /api/electricity/disputes/:id/respond, multipart { body, files[] }).
   */
  respondToDispute(disputeId: string, body: string, files: UploadFile[]) {
    return electricityPipelineService.respondToDispute(disputeId, body, files);
  },

  ago(iso: string): string {
    const ms = Date.now() - time(iso);
    const m = Math.floor(ms / 60000);
    if (m < 1) return 'Just now';
    if (m < 60) return `${m}m ago`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h}h ago`;
    const d = Math.floor(h / 24);
    if (d === 1) return 'Yesterday';
    return `${d}d ago`;
  },
};

/**
 * Web link → app route. Returns null when the app has no screen for it (caller says so).
 *   electricity disputes  /dashboard/procurement/electricity?tab=disputes  → electricity bills (Disputes tab)
 *   electricity payments  /dashboard/accounts?tab=electricity-payments     → procurement Payment tracker
 *   invoice checks        /{org}/accounts?tab=invoices&invoice=…            → procurement Invoice control
 *   PO decisions          /{org}/accounts?po=…                              → procurement Payment tracker
 *   petty cash            /{org}/petty-cash?request_id=…                    → /petty-cash/{id}
 *   AOP bounty            /{org}/dashboard?tab=bounty                       → none yet
 */
export function routeForInboxItem(
  item: InboxItem,
  ctx: { propertyId?: string | null; canSeeElectricityBills: boolean },
): string | null {
  const pid = ctx.propertyId || null;
  if (item.source === 'petty_cash') {
    const rid = (item.raw as PettyCashPendingAction).request_id;
    return rid ? `/petty-cash/${rid}` : '/petty-cash';
  }
  const a = item.raw as PendingAction;
  const link = a.deep_link || '';
  const domain = a.domain || '';
  if (domain === 'electricity_dispute' || /electricity\?tab=disputes/i.test(link)) {
    return pid && ctx.canSeeElectricityBills ? `/property/${pid}/electricity/bills` : null;
  }
  if (domain === 'electricity_payment' || /tab=electricity-payments/i.test(link)) {
    return pid ? `/property/${pid}/procurement?tab=payment-tracker` : null;
  }
  if (domain === 'invoice_control' || /accounts\?tab=invoices/i.test(link)) {
    return pid ? `/property/${pid}/procurement?tab=invoices` : null;
  }
  if (domain === 'po_approval' || /\/accounts\?po=/i.test(link)) {
    return pid ? `/property/${pid}/procurement?tab=payment-tracker` : null;
  }
  const pc = /petty-cash\?request_id=([0-9a-f-]{36})/i.exec(link);
  if (pc) return `/petty-cash/${pc[1]}`;
  return null;
}

export default pendingActionsService;
