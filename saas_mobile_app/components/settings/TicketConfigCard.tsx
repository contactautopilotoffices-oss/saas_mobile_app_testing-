import React, { useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useServerQuery } from '@/hooks/useServerQuery';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator, Alert } from 'react-native';
import { toast } from '@/lib/toast';
import { ChevronDown, ChevronUp, Layers, Tags } from 'lucide-react-native';
import { useTheme } from '@/context';
import { Colors } from '@/constants/Colors';
import { getTicketConfig, seedTicketConfig, type TicketConfig } from '@/services/settingsService';

const PRIORITY_COLORS: Record<string, string> = {
  urgent: '#EF4444',
  high: '#F97316',
  medium: '#F59E0B',
  low: '#22C55E',
};

/**
 * Web /api/properties/[id]/ticket-config: the property's skill groups and active issue
 * categories (with SLA hours and priority). Managers can load the default set, which is the
 * web POST seed (an upsert on property_id + code, so it never duplicates rows).
 */
export default function TicketConfigCard({ propertyId }: { propertyId: string }) {
  const { theme } = useTheme();
  const colors = Colors[theme];
  const isDark = theme === 'dark';

  const queryClient = useQueryClient();
  const [seeding, setSeeding] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);

  const configKey = ['settings', propertyId, 'ticket-config'] as const;
  const { data: config = null, isLoading: loading, error: loadError } = useServerQuery<TicketConfig | null>(
    configKey,
    async () => {
      try {
        return await getTicketConfig(propertyId);
      } catch (e) {
        console.error('[TicketConfigCard] load error:', e);
        throw e;
      }
    },
    { enabled: !!propertyId }
  );
  // Cached config stays on screen if a background refresh fails.
  const error = loadError && !config ? 'Could not load ticket configuration' : '';

  const categoriesByGroup = useMemo(() => {
    const map: Record<string, TicketConfig['issue_categories']> = {};
    for (const cat of config?.issue_categories ?? []) {
      const key = cat.skill_group?.id || cat.skill_group_id || 'none';
      (map[key] ||= []).push(cat);
    }
    return map;
  }, [config]);

  const seedingRef = useRef(false);
  const runSeed = async () => {
    if (seedingRef.current) return;
    seedingRef.current = true;
    setSeeding(true);
    try {
      await seedTicketConfig(propertyId);
      await queryClient.invalidateQueries({ queryKey: configKey });
      toast.success('Default categories set up', 'Skill groups and issue categories are ready.');
    } catch (e: any) {
      console.error('[TicketConfigCard] seed error:', e);
      toast.fromError(e, "Couldn't set up the default categories.");
    } finally {
      seedingRef.current = false;
      setSeeding(false);
    }
  };

  const confirmSeed = () => {
    Alert.alert(
      'Load default categories',
      'Adds the standard skill groups (MST Technical, MST Plumbing, Soft Services, Vendor) and their issue categories. Existing ones with the same code are reset to the defaults.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Continue', onPress: runSeed },
      ]
    );
  };

  if (loading) return <ActivityIndicator color="#708F96" style={{ paddingVertical: 12 }} />;
  if (error) return <Text style={[styles.empty, { color: colors.textSecondary }]}>{error}</Text>;

  const groups = config?.skill_groups ?? [];
  const ungrouped = categoriesByGroup['none'] ?? [];
  const divider = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)';

  return (
    <View>
      <Text style={[styles.summary, { color: colors.textSecondary }]}>
        {groups.length} skill group{groups.length === 1 ? '' : 's'} · {config?.issue_categories.length ?? 0} active issue categor
        {(config?.issue_categories.length ?? 0) === 1 ? 'y' : 'ies'}
      </Text>

      {groups.length === 0 && ungrouped.length === 0 && (
        <Text style={[styles.empty, { color: colors.textSecondary }]}>No skill groups or issue categories set up for this property yet.</Text>
      )}

      {groups.map((g) => {
        const cats = categoriesByGroup[g.id] ?? [];
        const open = expanded === g.id;
        return (
          <View key={g.id} style={[styles.group, { borderTopColor: divider }]}>
            <TouchableOpacity style={styles.groupHeader} onPress={() => setExpanded(open ? null : g.id)} activeOpacity={0.7}>
              <View style={styles.iconWrap}>
                <Layers size={18} color="#708F96" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.groupName, { color: colors.text }]}>{g.name}</Text>
                <Text style={[styles.groupMeta, { color: colors.textSecondary }]}>
                  {cats.length} categor{cats.length === 1 ? 'y' : 'ies'}
                  {g.is_manual_assign ? ' · Manual assignment' : ' · Auto assignment'}
                </Text>
              </View>
              {open ? <ChevronUp size={18} color={colors.textTertiary} /> : <ChevronDown size={18} color={colors.textTertiary} />}
            </TouchableOpacity>
            {open && <CategoryList cats={cats} colors={colors} />}
          </View>
        );
      })}

      {ungrouped.length > 0 && (
        <View style={[styles.group, { borderTopColor: divider }]}>
          <TouchableOpacity style={styles.groupHeader} onPress={() => setExpanded(expanded === 'none' ? null : 'none')} activeOpacity={0.7}>
            <View style={styles.iconWrap}>
              <Tags size={18} color="#708F96" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.groupName, { color: colors.text }]}>No skill group</Text>
              <Text style={[styles.groupMeta, { color: colors.textSecondary }]}>{ungrouped.length} categories</Text>
            </View>
          </TouchableOpacity>
          {expanded === 'none' && <CategoryList cats={ungrouped} colors={colors} />}
        </View>
      )}

      {config?.can_manage && (
        <TouchableOpacity style={[styles.seedBtn, seeding && { opacity: 0.6 }]} onPress={confirmSeed} disabled={seeding} activeOpacity={0.8}>
          {seeding ? <ActivityIndicator size="small" color="#fff" /> : <Text style={styles.seedText}>Load default categories</Text>}
        </TouchableOpacity>
      )}
    </View>
  );
}

function CategoryList({ cats, colors }: { cats: TicketConfig['issue_categories']; colors: any }) {
  if (!cats.length) return <Text style={[styles.empty, { color: colors.textSecondary, marginLeft: 54 }]}>No active categories</Text>;
  return (
    <View style={{ marginLeft: 54, marginBottom: 8 }}>
      {cats.map((c) => {
        const p = (c.priority || '').toLowerCase();
        return (
          <View key={c.id} style={styles.catRow}>
            <Text style={[styles.catName, { color: colors.text }]} numberOfLines={1}>
              {c.name}
            </Text>
            {c.sla_hours != null && <Text style={[styles.catMeta, { color: colors.textSecondary }]}>{c.sla_hours}h SLA</Text>}
            {!!p && (
              <View style={[styles.pill, { backgroundColor: `${PRIORITY_COLORS[p] || '#64748B'}22` }]}>
                <Text style={[styles.pillText, { color: PRIORITY_COLORS[p] || '#64748B' }]}>{p}</Text>
              </View>
            )}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  summary: { fontSize: 12, fontFamily: 'Urbanist-SemiBold', marginBottom: 8 },
  empty: { fontSize: 13, fontFamily: 'Urbanist-Regular', paddingVertical: 8 },
  group: { borderTopWidth: 1 },
  groupHeader: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12 },
  iconWrap: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: 'rgba(112,143,150,0.1)',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  groupName: { fontSize: 15, fontFamily: 'Poppins-SemiBold' },
  groupMeta: { fontSize: 12, fontFamily: 'Urbanist-Regular', marginTop: 1 },
  catRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 6, gap: 8 },
  catName: { flex: 1, fontSize: 13, fontFamily: 'Urbanist-SemiBold' },
  catMeta: { fontSize: 12, fontFamily: 'Urbanist-Regular' },
  pill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 8 },
  pillText: { fontSize: 10, fontFamily: 'Urbanist-Bold', textTransform: 'uppercase' },
  seedBtn: {
    marginTop: 12,
    paddingVertical: 12,
    borderRadius: 14,
    backgroundColor: '#4F6E75',
    alignItems: 'center',
    justifyContent: 'center',
  },
  seedText: { fontFamily: 'Urbanist-Bold', fontSize: 14, color: '#fff' },
});
