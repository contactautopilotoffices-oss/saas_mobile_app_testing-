/** Data model the Ops home renders. Filled by hooks/useOpsDashboard.ts from existing server routes. */

export type Period = 'today' | 'month';

export interface OpsProperty {
  id: string;
  name: string;
  imageUrl?: string | null;
  code?: string | null;
  shortName: string; // chip label, e.g. "Tower A"
  initials: string; // "TA"
  /** Property admin bar (03_01): "code · city · seats" from properties (no floors / occupancy data exists). */
  details?: string | null;
}

export interface TicketsByProperty {
  propertyId: string;
  name: string;
  raised: number;
  open: number;
  resolved: number;
  critical: number;
  resolvedPct: number;
}

export interface TicketItem {
  id: string;
  title: string;
  priority: string; // critical | high | medium | low
  status: string;
  assignee?: string | null;
  propertyId: string;
  createdAt?: string | null;
}

export interface TicketsSummary {
  /** Raised / resolved in the period (today or this month). */
  raised: number;
  resolved: number;
  /** Waiting right now, whatever day raised (includes in progress). Server 2026-11-22; older servers sent the period count. */
  open: number;
  /** Urgent / high / critical tickets still open right now (web "urgent_open" rule). */
  critical: number;
  inProgress: number;
  review: number;
  /** Still active and past the SLA deadline (or flagged breached). */
  pastSla?: number;
  resolvedPct: number;
  avgResolveHours: number | null;
  byProperty: TicketsByProperty[];
  topOpen: TicketItem[]; // used on the single-property hero
}

export interface MoneyRow {
  propertyId: string;
  name: string;
  amount: number; // ₹
  qty: number; // kWh / litres / KL / POs
  qtyLabel: string; // "52.1K kWh", "14 POs"
  valueLabel?: string | null; // "No tariff" / "Check tariff" when ₹ cannot be trusted
  highlight?: 'warn' | 'good' | null;
}

export interface UtilitySummary {
  available: boolean;
  total: number; // ₹ this month (projected for electricity)
  lastMonth: number | null;
  saving: number | null;
  alerts: number;
  rows: MoneyRow[];
  footnote?: string | null; // "Top consumer: BKC One · 31%"
  /** Electricity: money spent on readings so far this month (the bill is projected from it). */
  spentSoFar?: number | null;
  /** Diesel / water / electricity: quantity used this month; diesel also litres added (refills). */
  usedQty?: number | null;
  addedQty?: number | null;
  unit?: string | null;
  unitLabel?: string | null;
}

export interface PurchasesSummary {
  available: boolean;
  totalValue: number;
  poCount: number;
  completedValue: number; // paid to vendors
  outstandingValue?: number; // still owed on this month's POs
  awaitingUtr: number;
  billsAtRiskValue: number;
  waitingApproval: number;
  rows: MoneyRow[];
}

export interface ChecklistsSummary {
  available: boolean;
  done: number;
  total: number;
  pending: number;
  missed: number;
  byTeam: { team: string; done: number; total: number }[];
}

export interface PettyCashSummary {
  available: boolean;
  balance: number;
  wallets: number;
  toApprove: number;
  toApproveAmount: number;
  /** This month: money given to staff, spent by them, and spent / given. */
  givenMonth?: number;
  spentMonth?: number;
  utilisedPct?: number;
  /** Bills / receipts uploaded and not yet checked. */
  billsToCheck?: number;
  /** Org-wide pending petty cash requests (when different from what is assigned to the signed-in user). */
  orgToApprove?: number;
  orgToApproveAmount?: number;
  /** Single-property view (02_04): wallet limit, shown as "Left of ₹25,000" with a bar. */
  limit?: number | null;
}

export interface PpmSummary {
  available: boolean;
  dueToday: number;
  compliancePct: number;
  overdue: number;
  /** Overdue schedules planned in the current month (pending only, excludes postponed/skipped/cancelled). */
  monthOverdue?: number;
  next7: number;
  /** This month: schedules planned, done, and done / planned. */
  monthPlanned?: number;
  monthDone?: number;
  monthPct?: number;
}

export interface AttendanceSummary {
  available: boolean;
  present: number;
  total: number;
  late: number;
  absent: number;
  /** Roster view: present = on shift now, total = rostered today. */
  later?: number; // shifts not started yet
  ended?: number; // shifts already over
  off?: number; // weekly off / leave
  nowTime?: string; // HH:MM IST
}

export interface MaterialSummary {
  available: boolean;
  waiting: number;
  needQuote: number;
  approved?: number; // approved, not ordered yet ("to order")
  ordered?: number; // ordered, not delivered yet
  open?: number; // all four stages
  /** Rupees waiting for a decision: lowest quote of each request. */
  waitingValue?: number;
  /** Approved + ordered, at the approved quote (null when the caller may not see prices). */
  committedValue?: number | null;
  deliveredMonth?: number;
  deliveredMonthValue?: number | null;
  oldestDays: number | null;
}

export interface VisitorsSummary {
  available: boolean;
  checkedIn: number;
  onSite: number;
  checkedOut: number;
}

/** Property admin (03_01 / 03_12): vendor revenue this month at one property. */
export interface VendorRevenueSummary {
  available: boolean;
  revenue: number;
  commission: number;
  vendors: number;
  pending: number; // ₹ still to collect
  pendingCount: number;
  rows: { id: string; name: string; amount: number; countLabel: string | null }[];
}

/** Property admin (03_01 / 03_15): stock at one property. */
export interface StockSummary {
  available: boolean;
  low: number; // includes out of stock
  out: number;
  tracked: number;
  requests: number; // open stock / material requests
  oldestDays: number | null;
}

/** Property admin (03_01): meeting rooms today at one property. */
export interface RoomsSummary {
  available: boolean;
  rooms: number;
  bookedToday: number; // rooms with a confirmed booking today
  occupiedNow: number;
}

export interface OpsDashboardData {
  tickets: TicketsSummary;
  electricity: UtilitySummary;
  diesel: UtilitySummary;
  water: UtilitySummary;
  purchases: PurchasesSummary;
  checklists: ChecklistsSummary;
  pettyCash: PettyCashSummary;
  ppm: PpmSummary;
  attendance: AttendanceSummary;
  material: MaterialSummary;
  visitors: VisitorsSummary;
  /** Only in single-property (property admin) mode. */
  vendor?: VendorRevenueSummary;
  stock?: StockSummary;
  rooms?: RoomsSummary;
}
