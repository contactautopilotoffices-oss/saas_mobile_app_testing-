/**
 * KPI widgets under the hero carousel (Figma 02_01, reworked after the owner's device review):
 * every tile shows the flow an Ops Super Admin works with, e.g. petty cash given → spent → utilised,
 * PPM planned → done, plus the one number that needs action (to approve, overdue, waiting).
 */
import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Check, Wallet, Wrench, UserRound, Package, Users, Briefcase, TriangleAlert } from 'lucide-react-native';
import { OC, OF, formatINR, pct } from './theme';
import { CountUpText, GrowBar, AnimatedBar } from './Motion';
import { OCard, IconChip, OBar, Hairline } from './primitives';
import type { AttendanceSummary, ChecklistsSummary, MaterialSummary, PettyCashSummary, PpmSummary, VisitorsSummary, StockSummary, RoomsSummary } from './types';

const NA = '—';

export function ChecklistsWidget({ c, onPress }: { c: ChecklistsSummary; onPress: () => void }) {
  const p = pct(c.done, c.total);
  const total = Math.max(1, c.total);
  return (
    <OCard onPress={onPress} style={s.full} testID="ops-widget-checklists">
      <View style={s.rowCenter}>
        <IconChip icon={Check} tint="green" size={44} radius={14} />
        <View style={{ flex: 1, marginLeft: 12 }}>
          <Text style={s.title}>Checklists today</Text>
          <View style={s.numRow}>
            <CountUpText style={s.num} text={c.available ? c.done : NA} />
            {c.available ? (
              <Text style={s.numSub}>
                {' '}/ {c.total} <Text style={s.numSubSmall}>done · {p}%</Text>
              </Text>
            ) : null}
          </View>
        </View>
        <Split label="Pending" value={c.available ? c.pending : NA} color={OC.warningText} />
        <Split label="Missed" value={c.available ? c.missed : NA} color={c.missed > 0 ? OC.errorText : OC.text} />
      </View>
      <OBar
        style={{ marginTop: 12 }}
        segments={[
          { value: (c.done / total) * 100, color: OC.success },
          { value: (c.pending / total) * 100, color: OC.warning },
          { value: (c.missed / total) * 100, color: OC.error },
        ]}
      />
      {c.byTeam.length > 0 ? (
        <Text style={[s.foot, { marginTop: 8 }]} numberOfLines={1}>
          {c.byTeam.map((t) => `${t.team} ${t.done}/${t.total}`).join(' · ')}
        </Text>
      ) : null}
    </OCard>
  );
}

/** Petty cash, half tile (Figma 02_01): money with staff, then this month's given / spent / used and what waits on you. */
export function PettyCashWidget({ p, onPress }: { p: PettyCashSummary; onPress: () => void }) {
  const given = p.givenMonth ?? 0;
  const spent = p.spentMonth ?? 0;
  const used = p.utilisedPct ?? pct(spent, given);
  const orgPending = p.orgToApprove ?? p.toApprove;
  const orgAmt = p.orgToApproveAmount ?? p.toApproveAmount;
  return (
    <Tile onPress={onPress} icon={Wallet} tint="slate" title={p.limit ? 'Petty Cash Wallet' : 'Petty Cash Wallets'} testID="ops-widget-petty-cash">
      <CountUpText style={s.tileNum} text={p.available ? formatINR(p.balance) : NA} />
      <Text style={s.sub} numberOfLines={1}>
        {p.available ? `with staff · ${p.wallets} ${p.wallets === 1 ? 'wallet' : 'wallets'}` : 'No wallets yet'}
      </Text>
      {p.available ? (
        <>
          <View style={s.miniRow}>
            <Text style={s.mini} numberOfLines={1}>
              Given <Text style={s.miniValue}>{formatINR(given)}</Text>
            </Text>
            <Text style={s.mini} numberOfLines={1}>
              Spent <Text style={s.miniValue}>{formatINR(spent)}</Text>
            </Text>
          </View>
          <OBar value={used} color={used > 90 ? OC.warning : OC.primary} style={{ marginTop: 6 }} />
          <Text style={[s.mini, { marginTop: 4 }]}>{used}% used this month</Text>
        </>
      ) : null}
      <Hairline />
      <FootRow
        left={p.toApprove > 0 ? `${p.toApprove} on you` : '0 on you'}
        leftColor={p.toApprove > 0 ? OC.approveText : OC.textMuted}
        right={p.toApprove > 0 ? formatINR(p.toApproveAmount, { compact: false }) : orgPending > 0 ? `${orgPending} org (${formatINR(orgAmt)})` : ''}
        rightColor={p.toApprove > 0 ? OC.textMuted : OC.approveText}
      />
    </Tile>
  );
}

/** PPM, half tile: this month's schedules done out of planned, then this month's overdue + due today. */
export function PpmWidget({ p, onPress }: { p: PpmSummary; onPress: () => void }) {
  const planned = p.monthPlanned ?? 0;
  const done = p.monthDone ?? 0;
  const monthPct = p.monthPct ?? pct(done, planned);
  // 2026-12-01: on the first days of a month "0 overdue (mo) · 0 today" hid a backlog of hundreds of overdue
  // schedules from earlier months. This month's overdue when there is any, else the older backlog; and the next
  // 7 days when nothing is due today.
  const monthOver = p.monthOverdue ?? 0;
  const overdueShown = monthOver > 0 ? monthOver : p.overdue;
  const overdueLabel = monthOver > 0 ? `${monthOver} overdue (mo)` : p.overdue > 0 ? `${p.overdue} overdue` : '0 overdue';
  const rightLabel = p.dueToday > 0 ? `${p.dueToday} today` : `${p.next7 ?? 0} next 7d`;
  return (
    <Tile onPress={onPress} icon={Wrench} tint="orange" title="PPM · this month" testID="ops-widget-ppm">
      <View style={s.numRow}>
        <CountUpText style={s.tileNum} text={p.available ? done : NA} />
        {p.available ? <Text style={s.numSub}> / {planned}</Text> : null}
      </View>
      <Text style={s.sub}>{p.available ? `done · ${monthPct}%` : 'No schedule'}</Text>
      <OBar value={monthPct} color={OC.ppm} style={{ marginTop: 10 }} />
      <Hairline />
      <FootRow left={overdueLabel} leftColor={overdueShown > 0 ? OC.errorText : OC.successText} right={rightLabel} />
    </Tile>
  );
}

/** Attendance, half tile: who is on site right now as per the roster (not check-ins). */
export function AttendanceWidget({ a, onPress }: { a: AttendanceSummary; onPress: () => void }) {
  const cov = pct(a.present, a.total);
  const ended = a.ended ?? 0;
  const rest = Math.max(0, a.total - a.present - (a.later ?? 0));
  const extraLabel = ended > 0 ? ` · ${ended} ended` : rest > 0 ? ` · ${rest} flex` : '';
  return (
    <Tile onPress={onPress} icon={UserRound} tint="green" title="On site now" testID="ops-widget-attendance">
      <View style={s.numRow}>
        <CountUpText style={s.tileNum} text={a.available ? a.present : NA} />
        {a.available ? <Text style={s.numSub}> / {a.total}</Text> : null}
      </View>
      <Text style={s.sub} numberOfLines={1}>
        {a.available ? `on shift as per roster${a.nowTime ? ` · ${a.nowTime}` : ''}` : 'Roster not entered for today'}
      </Text>
      <OBar value={cov} color={OC.success} style={{ marginTop: 10 }} />
      <Hairline />
      <FootRow
        left={`${a.later ?? 0} later${extraLabel}`}
        leftColor={OC.warningText}
        right={`${a.off ?? 0} off / leave`}
      />
    </Tile>
  );
}

/** Material requests, half tile: open requests by stage (quote → decide → order → ordered), money committed, delivered this month. */
export function MaterialWidget({ m, onPress }: { m: MaterialSummary; onPress: () => void }) {
  const toOrder = m.approved ?? 0;
  const ordered = m.ordered ?? 0;
  const decide = m.waiting ?? 0;
  const open = m.open ?? m.needQuote + decide + toOrder + ordered;
  const old = m.oldestDays ?? 0;
  return (
    <Tile onPress={onPress} icon={Package} tint="purple" title="Material requests" testID="ops-widget-material">
      <CountUpText style={s.tileNum} text={m.available ? open : NA} />
      <Text style={s.sub} numberOfLines={1}>
        {m.committedValue ? `open · ${formatINR(m.committedValue)} committed` : 'open requests'}
      </Text>
      <OBar
        style={{ marginTop: 10 }}
        segments={[
          { value: m.needQuote, color: '#CBD5DC' },
          { value: toOrder, color: OC.success },
          { value: ordered, color: '#3B82F6' },
        ]}
      />
      <View style={s.miniRow}>
        <Text style={s.mini}>Need quote <Text style={s.miniValue}>{m.needQuote}</Text></Text>
        <Text style={s.mini}>To order <Text style={s.miniValue}>{toOrder}</Text></Text>
      </View>
      <View style={[s.miniRow, { marginTop: 4 }]}>
        {/* Owner 2026-11-24: no "Decide" on the tile (still counted in the total). */}
        <Text style={s.mini}>Ordered <Text style={s.miniValue}>{ordered}</Text></Text>
      </View>
      <Hairline />
      <FootRow
        // Delivered counts this month only (lib/ops/materialFlow deliveredMonth), so say which month.
        left={`${m.deliveredMonth ?? 0} delivered · ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][new Date(Date.now() + 330 * 60_000).getUTCMonth()]}`}
        leftColor={(m.deliveredMonth ?? 0) > 0 ? OC.successText : OC.textMuted}
        right={m.oldestDays != null ? `Oldest ${old}d` : ''}
        rightColor={old > 30 ? OC.errorText : OC.textMuted}
      />
    </Tile>
  );
}

export function VisitorsWidget({ v, onPress }: { v: VisitorsSummary; onPress: () => void }) {
  return (
    <OCard onPress={onPress} style={s.full} testID="ops-widget-visitors">
      <View style={s.rowCenter}>
        <IconChip icon={Users} tint="blue" size={44} radius={14} />
        <View style={{ flex: 1, marginLeft: 12 }}>
          <Text style={s.title}>Visitors today</Text>
          <View style={s.numRow}>
            <CountUpText style={s.num} text={v.available ? v.checkedIn : NA} />
            <Text style={s.numSubSmall}> checked in</Text>
          </View>
        </View>
        <Split label="On site now" value={v.available ? v.onSite : NA} color={OC.successText} />
        <Split label="Checked out" value={v.available ? v.checkedOut : NA} color={OC.text} />
      </View>
    </OCard>
  );
}

/** Stock, half tile (03_01): items below their minimum at this property, then open requests. */
export function StockWidget({ st, onPress }: { st: StockSummary; onPress: () => void }) {
  return (
    <Tile onPress={onPress} icon={Package} tint="purple" title="Stock" testID="ops-widget-stock">
      <View style={s.numRow}>
        <CountUpText style={[s.tileNum, st.low > 0 && { color: OC.warningText }]} text={st.available ? st.low : NA} />
        {st.available ? <Text style={s.numSub}> low</Text> : null}
      </View>
      <Text style={s.sub} numberOfLines={1}>
        {!st.available || st.tracked === 0 ? 'No stock items yet' : `${st.tracked} items tracked${st.out ? ` · ${st.out} out` : ''}`}
      </Text>
      <OBar value={st.tracked ? pct(st.tracked - st.low, st.tracked) : 0} color={st.out > 0 ? OC.error : OC.success} style={{ marginTop: 10 }} />
      <Hairline />
      <FootRow left={`${st.requests} ${st.requests === 1 ? 'request' : 'requests'}`} right={st.oldestDays != null ? `Oldest ${st.oldestDays}d` : ''} rightColor={(st.oldestDays ?? 0) > 7 ? OC.errorText : OC.textMuted} />
    </Tile>
  );
}

/** Small tile (03_01): icon, label, one line. */
function MiniTile({ icon, tint, label, value, color, onPress, testID }: { icon: any; tint: any; label: string; value: string; color?: string; onPress: () => void; testID?: string }) {
  return (
    <OCard onPress={onPress} style={s.mini2} testID={testID}>
      <IconChip icon={icon} tint={tint} size={40} radius={12} />
      <View style={{ flex: 1, marginLeft: 12 }}>
        <Text style={s.miniLabel} numberOfLines={1}>
          {label}
        </Text>
        <Text style={[s.miniBig, color ? { color } : null]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
          {value}
        </Text>
      </View>
    </OCard>
  );
}

/** Petty cash with no wallets (audit 2026-11-20): a slim row at the bottom instead of a big "—" tile. */
export function PettyCashEmptyRow({ onPress }: { onPress: () => void }) {
  return <MiniTile icon={Wallet} tint="slate" label="Petty cash" value="No wallets yet" color={OC.textMuted} onPress={onPress} testID="ops-widget-petty-cash" />;
}

export function RoomsWidget({ r, onPress }: { r: RoomsSummary; onPress: () => void }) {
  const value = !r.available ? NA : r.rooms === 0 ? 'No rooms' : `${r.bookedToday} of ${r.rooms} booked`;
  return <MiniTile icon={Briefcase} tint="purple" label={r.available && r.occupiedNow ? `Meeting rooms · ${r.occupiedNow} in use` : 'Meeting rooms'} value={value} onPress={onPress} testID="ops-widget-rooms" />;
}

/** Grievances (03_01): open grievances the viewer can see, counted with the web HR desk rules. */
export function GrievancesWidget({ open, loading, onPress }: { open: number | null; loading?: boolean; onPress: () => void }) {
  const value = open == null ? (loading ? '…' : NA) : `${open} open`;
  return <MiniTile icon={TriangleAlert} tint="red" label="Grievances" value={value} color={open ? OC.errorText : undefined} onPress={onPress} testID="ops-widget-grievances" />;
}

function Tile({ icon, tint, title, children, onPress, testID }: { icon: any; tint: any; title: string; children: React.ReactNode; onPress: () => void; testID?: string }) {
  return (
    <OCard onPress={onPress} style={s.tile} testID={testID}>
      <View style={s.rowCenter}>
        <IconChip icon={icon} tint={tint} size={30} radius={9} />
        <Text style={[s.title, { marginLeft: 10, flex: 1 }]} numberOfLines={1}>
          {title}
        </Text>
      </View>
      <View style={{ marginTop: 12 }}>{children}</View>
    </OCard>
  );
}

function Split({ label, value, color }: { label: string; value: number | string; color: string }) {
  return (
    <View style={s.split}>
      <Text style={s.splitLabel}>{label}</Text>
      <CountUpText style={[s.splitValue, { color }]} text={value} />
    </View>
  );
}

function FootRow({ left, right, leftColor = OC.textMuted, rightColor = OC.textMuted }: { left: string; right: string; leftColor?: string; rightColor?: string }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
      <Text style={[s.foot, { color: leftColor, flexShrink: 1 }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>
        {left}
      </Text>
      <Text style={[s.foot, { color: rightColor, flexShrink: 0 }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>
        {right}
      </Text>
    </View>
  );
}

export function WidgetGrid({ children }: { children: React.ReactNode }) {
  return <View style={s.grid}>{children}</View>;
}

const s = StyleSheet.create({
  full: { padding: 16 },
  tile: { flex: 1, padding: 14, minHeight: 150 },
  grid: { flexDirection: 'row', gap: 12 },
  rowCenter: { flexDirection: 'row', alignItems: 'center' },
  title: { fontFamily: OF.body, fontSize: 14, color: OC.text },
  numRow: { flexDirection: 'row', alignItems: 'baseline' },
  num: { fontFamily: OF.display, fontSize: 22, color: OC.text, lineHeight: 28 },
  numSub: { fontFamily: OF.body, fontSize: 14, color: OC.textMuted },
  numSubSmall: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted },
  tileNum: { fontFamily: OF.display, fontSize: 22, color: OC.text, lineHeight: 27 },
  sub: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted, marginTop: 2 },
  foot: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted },
  split: { alignItems: 'center', paddingLeft: 12, marginLeft: 12, borderLeftWidth: 1, borderLeftColor: OC.hairline },
  splitLabel: { fontFamily: OF.body, fontSize: 11, color: OC.textMuted },
  splitValue: { fontFamily: OF.display, fontSize: 18, marginTop: 2 },
  miniRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 10, gap: 6 },
  mini: { fontFamily: OF.body, fontSize: 11, color: OC.textMuted },
  miniValue: { fontFamily: OF.display, fontSize: 12, color: OC.text },
  mini2: { flex: 1, flexDirection: 'row', alignItems: 'center', padding: 14 },
  miniLabel: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted },
  miniBig: { fontFamily: OF.display, fontSize: 16, color: OC.text, marginTop: 2 },
});
