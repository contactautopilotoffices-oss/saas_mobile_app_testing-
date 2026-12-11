/**
 * Ticket card for the Requests and Snag reports, laid out like web's report cards
 * (requests/page.tsx:1716-1792): header with number, category and status, then
 * SPOC / assignee / floor / location / reported + closure date and time, then the
 * before and after photos. Optional selection tick for "Download selected".
 */
import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { Image } from 'expo-image';
import { Check } from 'lucide-react-native';
import type { SnagTicket } from '@/utils/api/mobileApi';
import { formatReportDate, formatReportTime } from '@/services/reportsService';
import { R, useReportColors } from './ReportUi';
import { resolveStorageUrl } from '@/lib/storageUrl';

const VIDEO_RE = /\.(mp4|mov|m4v|webm|3gp)(\?|$)/i;

function Photo({ uri, label, emptyText, after, isDark }: { uri: string | null; label: string; emptyText: string; after?: boolean; isDark: boolean }) {
  const c = useReportColors(isDark);
  const isVideo = !!uri && VIDEO_RE.test(uri);
  return (
    <View style={[styles.photo, { borderColor: c.border, backgroundColor: isDark ? '#273042' : '#F3F4F6' }]}>
      {uri && !isVideo ? (
        <Image source={{ uri: resolveStorageUrl(uri) }} style={StyleSheet.absoluteFill} contentFit="cover" transition={150} />
      ) : (
        <View style={styles.photoEmpty}>
          <Text style={[styles.photoEmptyText, { color: c.muted }]}>{isVideo ? 'Video' : emptyText}</Text>
        </View>
      )}
      <View style={[styles.photoTag, { backgroundColor: after ? '#27AE60' : 'rgba(0,0,0,0.7)' }]}>
        <Text style={styles.photoTagText}>{label}</Text>
      </View>
    </View>
  );
}

export default function ReportTicketCard({ ticket, isDark, selectable, selected, onToggle }: {
  ticket: SnagTicket; isDark: boolean; selectable?: boolean; selected?: boolean; onToggle?: () => void;
}) {
  const c = useReportColors(isDark);
  const isOpen = ticket.status === 'open' || ticket.status === 'in_progress' || ticket.status === 'waitlist';
  const closed = ticket.status === 'closed' || ticket.status === 'resolved';
  const head = isOpen ? R.gold : R.brandFill;

  const field = (k: string, v: string) => (
    <View style={styles.field}>
      <Text style={[styles.fieldKey, !isDark && { color: '#8A6D45' }]}>{k}</Text>
      <Text style={[styles.fieldVal, { color: c.text }]} numberOfLines={2}>{v}</Text>
    </View>
  );

  return (
    <View style={[styles.card, { backgroundColor: c.card, borderColor: selected ? head : c.border }]}>
      <TouchableOpacity
        activeOpacity={selectable ? 0.7 : 1}
        disabled={!selectable}
        onPress={onToggle}
        style={[styles.head, { backgroundColor: head }]}
      >
        <View style={styles.headLeft}>
          {selectable && (
            <View style={[styles.tick, { backgroundColor: selected ? '#FFFFFF' : 'transparent' }]}>
              {selected && <Check size={12} color={head} strokeWidth={3} />}
            </View>
          )}
          <Text style={styles.headNum}>{ticket.ticketNumberDisplay}</Text>
          <Text style={styles.headCat} numberOfLines={1}>{ticket.category}</Text>
        </View>
        <View style={[styles.statusPill, { backgroundColor: isOpen ? head : '#FFFFFF', borderColor: '#FFFFFF' }]}>
          <Text style={[styles.statusText, { color: isOpen ? '#FFFFFF' : R.brand }]}>{ticket.status.replace(/_/g, ' ')}</Text>
        </View>
      </TouchableOpacity>
      <View style={styles.body}>
        <Text style={[styles.title, { color: c.text }]}>{ticket.title || ticket.description?.slice(0, 80) || 'Untitled'}</Text>
        <View style={[styles.grid, { backgroundColor: isDark ? '#192132' : '#F9FAFB' }]}>
          {field('SPOC', ticket.spocName || '-')}
          {field('Assigned To', ticket.assigneeName || 'Unassigned')}
          {field('Floor', ticket.floorLabel || '-')}
          {field('Location', ticket.location || '-')}
          {field('Reported Date', formatReportDate(ticket.reportedDate))}
          {field('Closure Date', formatReportDate(ticket.closedDate))}
          {field('Reported Time', formatReportTime(ticket.reportedDate))}
          {field('Closure Time', formatReportTime(ticket.closedDate))}
        </View>
        <View style={styles.photos}>
          <Photo uri={ticket.beforePhoto} label="before" emptyText="No Photo" isDark={isDark} />
          <Photo uri={ticket.afterPhoto} label="after" after emptyText={closed ? 'No Photo' : 'In Progress'} isDark={isDark} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 12, borderWidth: 1, overflow: 'hidden', marginBottom: 12 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 10, gap: 8 },
  headLeft: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 },
  tick: { width: 18, height: 18, borderRadius: 4, borderWidth: 1.5, borderColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
  headNum: { color: '#FFFFFF', fontFamily: 'Poppins-SemiBold', fontSize: 12, backgroundColor: 'rgba(255,255,255,0.2)', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 },
  headCat: { color: 'rgba(255,255,255,0.9)', fontFamily: 'Urbanist-Medium', fontSize: 12, flex: 1 },
  statusPill: { borderRadius: 999, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 2 },
  statusText: { fontFamily: 'Poppins-SemiBold', fontSize: 10, textTransform: 'capitalize' },
  body: { padding: 12 },
  title: { fontFamily: 'Poppins-Medium', fontSize: 14, marginBottom: 10 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', borderRadius: 8, padding: 10, marginBottom: 10 },
  field: { width: '50%', paddingVertical: 4, paddingRight: 6 },
  fieldKey: { color: R.gold, fontFamily: 'Poppins-SemiBold', fontSize: 10, letterSpacing: 0.6, textTransform: 'uppercase', marginBottom: 1 },
  fieldVal: { fontFamily: 'Urbanist-Medium', fontSize: 12 },
  photos: { flexDirection: 'row', gap: 8 },
  photo: { flex: 1, height: 130, borderRadius: 8, borderWidth: 1, overflow: 'hidden' },
  photoEmpty: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  photoEmptyText: { fontFamily: 'Urbanist-Medium', fontSize: 11 },
  photoTag: { position: 'absolute', top: 6, left: 6, borderRadius: 4, paddingHorizontal: 6, paddingVertical: 2 },
  photoTagText: { color: '#FFFFFF', fontFamily: 'Urbanist-Bold', fontSize: 10 },
});
