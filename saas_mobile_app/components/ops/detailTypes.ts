/**
 * Contract for GET /api/dashboard/ops-detail?orgId=&section=<Section>[&propertyId=][&period=]
 * (server: saas_mobileApp_server/app/api/dashboard/ops-detail/route.ts).
 * One response shape per drill-down screen (Figma 02_09 – 02_20). Every response has
 * `available: boolean`; when false the screen shows an empty state, never invented numbers.
 * Money is in rupees (number), dates are ISO strings, ids are the real row ids.
 */

export type DetailSection =
  | 'tickets' | 'electricity' | 'diesel' | 'water' | 'purchases' | 'checklists'
  | 'petty_cash' | 'ppm' | 'attendance' | 'material' | 'visitors' | 'approvals';

export type TicketPeriod = 'today' | 'month' | 'all';

/** 02_09 Tickets by property (period = today | month | all). */
export interface TicketsDetail {
  /** Single property only (Figma 03_08). */
  review?: number;
  avgResolveHours?: number | null;
  byCategory?: { key: string; name: string; total: number; open: number }[];
  byAssignee?: { userId: string; name: string; closed: number; open: number; avgHours: number | null }[];
  available: boolean;
  raised: number;
  resolved: number;
  working: number; // assigned / in progress statuses
  open: number; // open / waitlist / blocked
  critical: number; // urgent|high|critical priority, not resolved
  liveOpen?: number; // live open + working across all dates
  liveCritical?: number; // live critical across all dates
  resolvedPct: number;
  properties: {
    propertyId: string;
    name: string;
    raised: number;
    resolved: number;
    open: number; // open + working
    critical: number;
    resolvedPct: number;
    avgResolveHours: number | null;
  }[];
}

export interface SeriesPoint {
  label: string; // "1","5"… day of month, or "Mon"…
  value: number;
}

/** 02_10 Electricity (this month). */
export interface ElectricityDetail {
  available: boolean;
  projected: number; // ₹ projected month bill
  totalKwh?: number;
  costLabel?: string;
  dataNote?: string | null;
  lastMonth: number | null;
  saving: number | null;
  spikes: number;
  daily: SeriesPoint[]; // ₹ per day of this month, label = day number
  spike: { propertyName: string; meterName: string | null; pctAbove: number | null; date: string; summary?: string } | null;
  properties: { propertyId: string; name: string; amount: number; valueLabel?: string | null; kwh: number; sharePct: number; deltaPct: number | null }[];
}

/** 02_11 Diesel & DG (this month). */
export interface DieselDetail {
  available: boolean;
  running: number | null; // null when generator status is not recorded
  standby: number | null;
  fault: number | null;
  litres: number;
  cost: number;
  week: SeriesPoint[]; // litres per day, last 7 days, label = Mon…Sun
  lastReadingDate?: string | null;
  dataNote?: string | null;
  lowTank: { propertyName: string; generatorName: string; pctLeft: number; daysLeft: number | null } | null;
  sets: { generatorId: string; propertyId: string; propertyName: string; name: string; status: string | null; runHours: number | null; litres: number }[];
}

/** 02_12 Water (this week). */
export interface WaterDetail {
  available: boolean;
  expected: number; // ₹ this week (projected to 7 days)
  lastWeek: number | null;
  saving: number | null;
  tanksLow: number;
  week: SeriesPoint[]; // ₹ per day, Mon…Sun
  tanks: { propertyId: string; name: string; pct: number }[]; // empty when tank levels are not recorded
  properties: { propertyId: string; name: string; kl: number; cost: number; sources: number }[];
}

export interface ApprovalItem {
  kind: 'po' | 'petty_cash' | 'material' | 'requisition';
  id: string; // po id / petty cash request id / material request id
  ref: string; // "PO-1182" / request_no / "MR-311"
  title: string;
  propertyId: string | null;
  propertyName: string | null;
  party: string | null; // vendor or requester
  amount: number | null;
  meta: string | null; // "3 receipts" / "L1 quote" / "12 items"
  createdAt: string | null;
  canAct: boolean; // the caller may approve/reject this item
  /** What the approve/reject call needs besides `id`:
   *  material → the pending comparative id (PATCH /api/procurement/requests/[id]/comparatives { comparative_id, status, approver_comment });
   *  petty_cash → null (the app reads the request's current version before acting); po → null. */
  actionId?: string | null;
  /** petty_cash: 'pending_approval' (approve) or 'submitted' (allocation — needs an amount, opened in the petty cash screen). */
  status?: string | null;
  organizationId?: string | null;
}

/** 02_13 Purchases & bills (this month). */
export interface PurchasesDetail {
  available: boolean;
  totalValue: number;
  poCount: number;
  completedValue: number;
  awaitingUtrCount: number;
  atRiskValue: number;
  toApprove: ApprovalItem[]; // kind 'po'
  awaitingUtr: { id: string; ref: string; title: string; propertyName: string | null; party: string | null; amount: number }[];
  billsAtRisk: { id: string; ref: string; title: string; propertyName: string | null; amount: number; dueDate: string | null; urgency: string }[];
}

/** 02_14 Checklists (today). */
export interface ChecklistsDetail {
  available: boolean;
  done: number;
  total: number;
  pending: number;
  missed: number;
  teams: number;
  properties: { propertyId: string; name: string; done: number; total: number; missed: number }[];
  missedToday: { id: string; title: string; propertyName: string; team: string; dueAt: string | null; assignee: string | null }[];
}

/** 02_15 Petty cash wallets (now). */
export interface PettyCashDetail {
  available: boolean;
  balance: number;
  wallets: number;
  toApproveAmount: number;
  spentThisMonth: number;
  lowWallets: number; // wallets with < 20% left
  waiting: ApprovalItem[]; // kind 'petty_cash', waiting for the caller
  properties: { propertyId: string; name: string; left: number; of: number; pending: number }[];
}

/** 02_16 PPM. */
export interface PpmTask {
  id: string;
  title: string; // "Chiller 1 · quarterly service"
  propertyId: string;
  propertyName: string;
  plannedDate: string;
  daysLate: number; // 0 when not late
  vendor: string | null;
}
export interface PpmDetail {
  available: boolean;
  compliancePct: number;
  dueToday: PpmTask[];
  overdue: PpmTask[];
  thisWeek: PpmTask[];
  mostOverdueSystem: { name: string; tasks: number; properties: number } | null;
}

/** 02_17 Attendance (today). */
export interface AttendanceDetail {
  available: boolean;
  present: number;
  total: number;
  onTime: number;
  late: number;
  absent: number;
  onLeave: number | null; // null when leave is not recorded
  properties: { propertyId: string; name: string; present: number; total: number; absent: number; later?: number }[];
  absentToday: { userId: string; name: string; role: string | null; propertyName: string; phone: string | null }[];
  /** Roster view (owner 2026-11-19): present = on shift now as per roster, total = rostered today. */
  later?: number; // shifts that have not started yet
  ended?: number; // shifts already over today
  nowTime?: string; // HH:MM IST used for the calculation
  onShiftNow?: { userId: string; name: string; role: string | null; propertyName: string; phone: string | null; shift: string | null }[];
}

/** 02_18 Material requests (now). */
export interface MaterialItem {
  id: string;
  ref: string; // "MR-311"
  title: string;
  propertyName: string | null;
  status: string;
  bucket: 'needs_quote' | 'needs_decision' | 'in_flight' | 'other';
  quotes: number;
  l1Amount: number | null;
  ageDays: number;
  /** procurement user the request is assigned to (material_requests.assignee_uid) */
  assignedTo?: string | null;
  raisedBy?: string | null;
}
export interface MaterialDetail {
  available: boolean;
  waiting: number; // needs_decision
  needQuote: number;
  approved: number;
  oldestDays: number | null;
  ordered?: number;
  decideValue?: number | null;
  committedValue?: number | null; // approved + ordered, at the approved quote
  deliveredMonth?: number;
  deliveredMonthValue?: number | null;
  waitingItems: MaterialItem[]; // needs_decision + needs_quote, oldest first
  approvedItems: MaterialItem[];
  orderedItems: MaterialItem[];
}

/** 02_19 Visitors (today). */
export interface VisitorsDetail {
  available: boolean;
  checkedIn: number;
  onSite: number;
  left: number;
  expected: number; // pre-registered for today, not yet arrived
  walkIn: number;
  properties: { propertyId: string; name: string; checkedIn: number; onSite: number }[];
}

/** 02_20 Approvals inbox. */
export interface ApprovalsDetail {
  available: boolean;
  items: ApprovalItem[];
  counts: { all: number; po: number; petty_cash: number; material: number; requisition?: number };
}

export interface DetailMap {
  tickets: TicketsDetail;
  electricity: ElectricityDetail;
  diesel: DieselDetail;
  water: WaterDetail;
  purchases: PurchasesDetail;
  checklists: ChecklistsDetail;
  petty_cash: PettyCashDetail;
  ppm: PpmDetail;
  attendance: AttendanceDetail;
  material: MaterialDetail;
  visitors: VisitorsDetail;
  approvals: ApprovalsDetail;
}
