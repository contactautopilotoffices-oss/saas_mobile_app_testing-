// Port of web ReliabilityBadge ('card' variant, saas_one/frontend/components/dashboard/ReliabilityBadge.tsx)
// as shown in UserDirectory's user profile for org/ops super admins. Reads GET /api/users/[id]/reliability,
// which runs web's two reads (employee_reliability_scores + the last 20 strikes) under the caller's RLS.
// Web's "Contest" action (StrikeRow) is offered only on the viewer's own record: the server reports
// is_own_record and, only then, the viewer's own contests. It opens ReliabilityContestSheet.
// Each strike shows its contest state as on web: Overturned / Under review / Upheld (+ reviewer note).
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { ShieldCheck, AlertTriangle, Check, MessageSquareWarning } from 'lucide-react-native';
import Skeleton from '@/components/ui/Skeleton';
import PressableScale from '@/components/ui/PressableScale';
import ReliabilityContestSheet from '@/components/users/ReliabilityContestSheet';
import {
  fetchReliability,
  type ReliabilityContest,
  type ReliabilityScore,
  type ReliabilityStrike,
} from '@/services/userService';

import { useThemedPalette, createThemedStyles, type ThemedPalette } from '@/components/shared/themedPalette';
const TONES = {
  emerald: { fg: '#10B981', bg: 'rgba(16,185,129,0.15)' },
  amber: { fg: '#F59E0B', bg: 'rgba(245,158,11,0.15)' },
  rose: { fg: '#F43F5E', bg: 'rgba(244,63,94,0.15)' },
};

export default function ReliabilityPanel({ userId }: { userId: string }) {
  const styles = useStyles();
  const [score, setScore] = useState<ReliabilityScore | null>(null);
  const [strikes, setStrikes] = useState<ReliabilityStrike[]>([]);
  const [contests, setContests] = useState<ReliabilityContest[]>([]);
  const [isOwnRecord, setIsOwnRecord] = useState(false);
  const [loading, setLoading] = useState(true);
  const [contesting, setContesting] = useState<ReliabilityStrike | null>(null);
  const requestRef = useRef(0);

  const load = useCallback(async (showSkeleton: boolean) => {
    const req = ++requestRef.current;
    if (showSkeleton) {
      setLoading(true);
      setScore(null);
      setStrikes([]);
      setContests([]);
      setIsOwnRecord(false);
    }
    const res = await fetchReliability(userId);
    if (req !== requestRef.current) return;
    // Web fails quiet: an unavailable score renders as a clean 100.
    setScore(res.score);
    setStrikes(res.strikes);
    setContests(res.contests);
    setIsOwnRecord(res.isOwnRecord);
    setLoading(false);
  }, [userId]);

  useEffect(() => {
    void load(true);
    return () => {
      // Drop any in-flight response for the previous user.
      requestRef.current += 1;
    };
  }, [load]);

  if (loading) return <Skeleton height={80} borderRadius={16} />;

  // No events yet → clean 100 with zero strikes (web).
  const value = score?.score ?? 100;
  const strikeCount = score?.strike_count ?? 0;
  const tone = TONES[value >= 90 ? 'emerald' : value >= 70 ? 'amber' : 'rose'];
  const Icon = strikeCount > 0 ? AlertTriangle : ShieldCheck;

  return (
    <View style={styles.card}>
      <View style={styles.row}>
        <View style={styles.left}>
          <View style={[styles.iconWrap, { backgroundColor: tone.bg }]}>
            <Icon size={20} color={tone.fg} />
          </View>
          <View>
            <Text style={styles.label}>Reliability Score</Text>
            <Text style={styles.value}>
              {value}
              <Text style={styles.outOf}>/100</Text>
            </Text>
          </View>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={styles.label}>Strikes (12m)</Text>
          <Text style={[styles.value, strikeCount > 0 && { color: '#F43F5E' }]}>{strikeCount}</Text>
        </View>
      </View>

      {score?.last_strike_at ? (
        <Text style={styles.meta}>Last strike {new Date(score.last_strike_at).toLocaleDateString()}</Text>
      ) : null}

      {strikes.length > 0 && (
        <View style={styles.strikes}>
          <Text style={styles.label}>{isOwnRecord ? 'Your strikes' : 'Strike history'}</Text>
          {strikes.map((s) => (
            <StrikeRow
              key={s.id}
              strike={s}
              contest={contests.find((c) => c.event_id === s.id)}
              canContest={isOwnRecord}
              onContest={() => setContesting(s)}
            />
          ))}
          {isOwnRecord ? (
            <Text style={styles.help}>
              If a strike is wrong — you were on leave, the site had no power, or the task was never yours — contest
              it. A super admin reviews it, and an overturned strike stops counting against your score.
            </Text>
          ) : null}
        </View>
      )}

      <ReliabilityContestSheet
        strike={contesting}
        onClose={() => setContesting(null)}
        onFiled={() => void load(false)}
      />
    </View>
  );
}

/** One strike with its contest state and, on the viewer's own record, the action to challenge it (web StrikeRow). */
function StrikeRow({
  strike,
  contest,
  canContest,
  onContest,
}: {
  strike: ReliabilityStrike;
  contest?: ReliabilityContest;
  canContest: boolean;
  onContest: () => void;
}) {
  const styles = useStyles();
  const tp = useThemedPalette();
  const overturned = strike.is_overturned || contest?.status === 'overturned';

  let status: React.ReactNode = null;
  if (overturned) {
    status = (
      <View style={styles.badge}>
        <Check size={12} color={tp.accent('#10B981')} />
        <Text style={styles.overturnedText}>Overturned</Text>
      </View>
    );
  } else if (contest) {
    const open = contest.status === 'open';
    status = (
      <Text style={[styles.statusText, { color: open ? tp.accent('#F59E0B') : tp.accent('#94A3B8') }]}>
        {open ? 'Under review' : 'Upheld'}
      </Text>
    );
  } else if (canContest) {
    status = (
      <PressableScale
        onPress={onContest}
        accessibilityRole="button"
        accessibilityLabel="Contest this strike"
        hitSlop={12}
        style={styles.contestBtn}
      >
        <MessageSquareWarning size={12} color={tp.accent('#60A5FA')} />
        <Text style={[styles.contestText, { color: tp.accent('#60A5FA') }]}>Contest</Text>
      </PressableScale>
    );
  }

  return (
    <View style={[styles.strike, overturned && styles.strikeOverturned]}>
      <View style={styles.strikeTop}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.strikeNote, overturned && styles.strikeNoteOverturned]}>
            {strike.note || 'Reliability strike'}
          </Text>
          <Text style={styles.meta}>{new Date(strike.created_at).toLocaleDateString()}</Text>
        </View>
        {status}
      </View>
      {contest?.resolution_note ? (
        <Text style={styles.reviewerNote}>Reviewer: {contest.resolution_note}</Text>
      ) : null}
    </View>
  );
}

const makeStyles = (tp: ThemedPalette) => StyleSheet.create({
  card: {
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: tp.line(0.08),
    backgroundColor: tp.fill(0.04),
  },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  left: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  iconWrap: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  label: { color: tp.accent('#94A3B8'), fontFamily: 'Urbanist-Bold', fontSize: 10, letterSpacing: 1, textTransform: 'uppercase' },
  value: { color: tp.text, fontFamily: 'Poppins-SemiBold', fontSize: 22 },
  outOf: { color: tp.accent('#94A3B8'), fontFamily: 'Urbanist-Bold', fontSize: 13 },
  meta: { color: tp.accent('#94A3B8'), fontFamily: 'Urbanist-Regular', fontSize: 11, marginTop: 4 },
  strikes: { marginTop: 14, paddingTop: 12, borderTopWidth: 1, borderTopColor: tp.line(0.08), gap: 8 },
  strike: {
    padding: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: tp.line(0.08),
    backgroundColor: tp.fill(0.03),
  },
  strikeTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  strikeOverturned: { borderColor: 'rgba(16,185,129,0.25)', backgroundColor: 'rgba(16,185,129,0.06)' },
  strikeNote: { color: tp.accent('#E2E8F0'), fontFamily: 'Urbanist-Bold', fontSize: 12 },
  strikeNoteOverturned: { color: tp.accent('#10B981'), textDecorationLine: 'line-through' },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  overturnedText: { color: tp.accent('#10B981'), fontFamily: 'Urbanist-Bold', fontSize: 10 },
  statusText: { fontFamily: 'Urbanist-Bold', fontSize: 10 },
  contestBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 2 },
  contestText: { fontFamily: 'Urbanist-Bold', fontSize: 11 },
  reviewerNote: { color: tp.accent('#94A3B8'), fontFamily: 'Urbanist-Regular', fontSize: 11, fontStyle: 'italic', marginTop: 8 },
  help: { color: tp.accent('#94A3B8'), fontFamily: 'Urbanist-Regular', fontSize: 10, lineHeight: 15, paddingTop: 2 },
});
const useStyles = createThemedStyles(makeStyles);
