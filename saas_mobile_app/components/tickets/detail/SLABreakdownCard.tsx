/**
 * SLA breakdown — mobile version of web SLABreachDetailsCard
 * (frontend/components/tickets/SLABreachDetailsCard.tsx): status, target hours,
 * overdue-by, time paused (+ reason), and the created → clock started (assigned)
 * → paused → deadline → resolved timeline.
 */
import React from 'react';
import { Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

interface Props {
  ticket: {
    status: string;
    priority?: string | null;
    created_at: string;
    assigned_at?: string | null;
    resolved_at?: string | null;
    sla_deadline?: string | null;
    sla_breached?: boolean | null;
    sla_hours?: number | null;
    total_paused_minutes?: number | null;
    sla_pause_reason?: string | null;
  };
  isDark: boolean;
  cardBg: string;
  borderColor: string;
  textPrimary: string;
  textSecondary: string;
}

const RED = '#F43F5E';
const GREEN = '#10B981';
const BLUE = '#3B82F6';
const AMBER = '#F59E0B';
const GREY = '#94A3B8';

/** Same output as web frontend/utils/date formatDuration. */
function formatDuration(ms: number): string {
  if (ms <= 0) return '0m';
  const totalMinutes = Math.floor(ms / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
}

function fmt(d: string | Date): string {
  return new Date(d).toLocaleString('en-US', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true,
  });
}

export default function SLABreakdownCard({ ticket, isDark, cardBg, borderColor, textPrimary, textSecondary }: Props) {
  if (!ticket.sla_deadline && !ticket.sla_breached) return null;

  const slaDeadline = ticket.sla_deadline ? new Date(ticket.sla_deadline) : null;
  const resolvedAt = ticket.resolved_at ? new Date(ticket.resolved_at) : null;
  const isDone = ['resolved', 'closed'].includes(ticket.status);
  // Web measures against "now"; once a ticket is finished we measure against its
  // resolution time so a ticket closed on time does not keep turning red.
  const isPendingValidation = ticket.status === 'pending_validation';
  // Work finished (closed, or fixed and waiting for the client's check): measure against the fix time.
  const workDone = (isDone || isPendingValidation) && !!resolvedAt;
  const referenceTime = workDone ? resolvedAt! : new Date();

  const isSLABreached = Boolean(ticket.sla_breached) ||
    (slaDeadline !== null && slaDeadline < referenceTime && !isPendingValidation);
  const breachMs = slaDeadline && isSLABreached ? referenceTime.getTime() - slaDeadline.getTime() : 0;
  const pausedMinutes = ticket.total_paused_minutes || 0;
  const targetHours = ticket.sla_hours || 24;
  const tone = isSLABreached ? RED : GREEN;
  // Owner 2026-12-14: a finished job read "ON TRACK · progressing within target SLA window".
  const statusWord = isSLABreached ? 'BREACHED' : workDone ? 'MET' : 'ON TRACK';
  const fixedIn = workDone ? formatDuration(resolvedAt!.getTime() - new Date(ticket.created_at).getTime()) : '';
  const spare = workDone && slaDeadline && !isSLABreached ? formatDuration(slaDeadline.getTime() - resolvedAt!.getTime()) : '';
  const left = !workDone && slaDeadline && !isSLABreached ? formatDuration(slaDeadline.getTime() - Date.now()) : '';
  const subline = isSLABreached
    ? `Resolution target (${targetHours}h ${ticket.priority ? String(ticket.priority).toUpperCase() : ''} Priority) was missed.`
    : workDone
      ? `Fixed in ${fixedIn}${spare ? `, ${spare} before the deadline` : ''}.`
      : left
        ? `${left} left to fix it within the target.`
        : 'Ticket is progressing within target SLA window.';

  const Pill = ({ value, label, color, bg }: { value: string; label: string; color: string; bg: string }) => (
    <View style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10, backgroundColor: bg, alignItems: 'center', minWidth: 64 }}>
      <Text style={{ fontFamily: 'Urbanist-Bold', fontSize: 14, color }}>{value}</Text>
      <Text style={{ fontFamily: 'Urbanist-Regular', fontSize: 10, color: textSecondary, textTransform: 'uppercase', letterSpacing: 0.5, marginTop: 1 }}>{label}</Text>
    </View>
  );

  const Row = ({ dot, label, value, color, bold, highlight }: {
    dot: string; label: React.ReactNode; value: string; color?: string; bold?: boolean; highlight?: string;
  }) => (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingVertical: 6,
        paddingHorizontal: highlight ? 8 : 0,
        marginHorizontal: highlight ? -8 : 0,
        borderRadius: 8,
        backgroundColor: highlight,
      }}
    >
      <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: dot, borderWidth: 2, borderColor: cardBg }} />
      <Text style={{ flex: 1, fontFamily: bold ? 'Urbanist-Bold' : 'Urbanist-Medium', fontSize: 12, color: color ?? textSecondary }}>{label}</Text>
      <Text style={{ fontFamily: bold ? 'Urbanist-Bold' : 'Urbanist-Medium', fontSize: 11, color: color ?? textSecondary, textAlign: 'right', maxWidth: '50%' }}>
        {value}
      </Text>
    </View>
  );

  return (
    <View style={{ borderRadius: 16, padding: 20, borderWidth: 1, backgroundColor: cardBg, borderColor }}>
      {/* Header */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View
          style={{
            width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center',
            backgroundColor: `${tone}1A`, borderWidth: 1, borderColor: `${tone}33`,
          }}
        >
          <Ionicons name={isSLABreached ? 'alert-circle' : 'time-outline'} size={20} color={tone} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={{ fontFamily: 'Urbanist-Bold', fontSize: 14, color: textPrimary }}>
            SLA Status: <Text style={{ color: tone }}>{statusWord}</Text>
          </Text>
          <Text style={{ fontFamily: 'Urbanist-Regular', fontSize: 12, color: textSecondary, marginTop: 2 }}>
            {subline}
          </Text>
        </View>
      </View>

      {/* Stats */}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
        <Pill value={`${targetHours}h`} label="Target" color={textPrimary} bg={isDark ? 'rgba(255,255,255,0.05)' : '#F1F5F9'} />
        {workDone && <Pill value={fixedIn} label="Fixed in" color={isSLABreached ? RED : GREEN} bg={isSLABreached ? 'rgba(244,63,94,0.12)' : 'rgba(16,185,129,0.12)'} />}
        {isSLABreached && <Pill value={formatDuration(breachMs)} label="Overdue By" color={RED} bg="rgba(244,63,94,0.12)" />}
      </View>

      <View style={{ height: 1, backgroundColor: borderColor, marginVertical: 14 }} />

      {/* Why: timeline */}
      <View style={{ position: 'relative' }}>
        <View style={{ position: 'absolute', left: 5, top: 10, bottom: 10, width: 1, backgroundColor: borderColor }} />
        <Row dot={GREY} label="Ticket Created" value={fmt(ticket.created_at)} />
        {!!ticket.assigned_at && (
          <Row
            dot={BLUE}
            label={<Text style={{ fontFamily: 'Urbanist-Regular' }}>SLA Clock Started <Text style={{ color: GREY }}>(Assigned)</Text></Text>}
            value={fmt(ticket.assigned_at)}
          />
        )}
        {resolvedAt && slaDeadline && resolvedAt < slaDeadline ? (
          <>
        {(
          <Row
            dot={GREEN}
            color={GREEN}
            label={
              <Text style={{ fontFamily: 'Urbanist-Regular' }}>
                {isPendingValidation ? 'Fixed · waiting for check' : 'Resolved'}
                {isSLABreached && <Text style={{ color: RED }}>{`  (+${formatDuration(breachMs)} late)`}</Text>}
              </Text>
            }
            value={fmt(resolvedAt)}
          />
        )}
        <Row
          dot={tone}
          color={tone}
          bold
          highlight={`${tone}1A`}
          label={`SLA Deadline${isSLABreached ? ' — Missed' : workDone ? ' — Met' : ''}`}
          value={slaDeadline ? fmt(slaDeadline) : 'Missed Deadline'}
        />
          </>
        ) : (
          <>
        <Row
          dot={tone}
          color={tone}
          bold
          highlight={`${tone}1A`}
          label={`SLA Deadline${isSLABreached ? ' — Missed' : workDone ? ' — Met' : ''}`}
          value={slaDeadline ? fmt(slaDeadline) : 'Missed Deadline'}
        />
        {resolvedAt && (
          <Row
            dot={GREEN}
            color={GREEN}
            label={
              <Text style={{ fontFamily: 'Urbanist-Regular' }}>
                {isPendingValidation ? 'Fixed · waiting for check' : 'Resolved'}
                {isSLABreached && <Text style={{ color: RED }}>{`  (+${formatDuration(breachMs)} late)`}</Text>}
              </Text>
            }
            value={fmt(resolvedAt)}
          />
        )}
          </>
        )}
      </View>
    </View>
  );
}
