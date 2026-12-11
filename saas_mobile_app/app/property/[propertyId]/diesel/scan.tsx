import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, ActivityIndicator } from 'react-native';
import { haptics } from '@/lib/haptics';
import { LoadingState } from '@/components/ui/StateViews';
import { Stack, useGlobalSearchParams } from 'expo-router';
import { ScanLine, QrCode, CheckCircle2, Fuel, ArrowRight } from 'lucide-react-native';
import { useTheme, useAuth } from '@/context';
import { Colors } from '@/constants/Colors';
import { useServerQuery } from '@/hooks/useServerQuery';
import { queryKeys } from '@/utils/queryKeys';
import {
  dieselService, computeConsumedLitres, computeDieselAlertStatus,
  type Generator, type DieselReading, type DGTariff,
} from '@/services/dieselService';
import QRScannerModal from '@/components/shared/QRScannerModal';
import { DieselLoggerCard } from '@/components/diesel/DieselLoggerCard';
import DieselScreenHeader from '@/components/diesel/DieselScreenHeader';
import GeneratorQRModal, { parseGeneratorTag } from '@/components/diesel/GeneratorQRModal';
import { canManageDiesel } from '@/components/diesel/dieselRoles';


interface ScanTarget {
  generator: Generator;
  property: { id: string; name: string; code?: string | null } | null;
  readings: DieselReading[];
  tariffs: DGTariff[];
}

/**
 * Generator tag quick-log — port of web app/scan/[generatorId] + ScanQuickLog: scan the DG's
 * tag (or open with ?generatorId=), show the generator and its property, log the day's
 * reading with the normal logger card (previous closing carried forward, tariff active on
 * the date) and save it through the batch POST { readings } like web. Unknown or foreign
 * tags show "Tag not recognized". The generator list below prints each DG's tag.
 */
export default function DieselScanScreen() {
  const { propertyId, generatorId: initialGeneratorId } = useGlobalSearchParams<{ propertyId: string; generatorId?: string }>();
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const colors = Colors[theme];
  const { membership } = useAuth();
  // Same role set as the diesel logger (web staff / mst / security dashboards + admins).
  const canManage = canManageDiesel(membership, propertyId);

  const [showScanner, setShowScanner] = useState(false);
  const [target, setTarget] = useState<ScanTarget | null>(null);
  const [loadingTag, setLoadingTag] = useState(false);
  const [tagError, setTagError] = useState<string | null>(null);
  const [justLogged, setJustLogged] = useState(false);
  const [qrGenerator, setQrGenerator] = useState<Generator | null>(null);

  const fetchAll = useCallback(async () => {
    const res = await dieselService.fetchAll(propertyId as string);
    if (!res.success) throw new Error(String(res.error || 'Failed to load diesel data'));
    return res.data;
  }, [propertyId]);
  const { data, refetch } = useServerQuery(queryKeys.property.diesel(propertyId as string), fetchAll, { staleTime: 1000 * 60 * 5 });
  const generators = (data?.generators ?? []).filter((g: Generator) => g.status !== 'inactive');

  const openGenerator = useCallback(async (generatorId: string) => {
    setLoadingTag(true);
    setTagError(null);
    setJustLogged(false);
    const res = await dieselService.fetchGeneratorForScan(generatorId);
    if (!res.success || !res.data?.generator) {
      setTarget(null);
      setTagError(/forbidden/i.test(String(res.error)) ? 'You are not a member of the property this generator belongs to.' : "This tag isn't linked to a generator in the system. Check the tag or contact your admin.");
      setLoadingTag(false);
      return;
    }
    const gen = res.data.generator;
    const [readingsRes, tariffsRes] = await Promise.all([
      dieselService.fetchReadings(gen.property_id, { generatorId: gen.id }),
      dieselService.fetchTariffs(gen.id),
    ]);
    setTarget({
      generator: gen,
      property: res.data.property,
      readings: readingsRes.data || [],
      tariffs: tariffsRes.data || [],
    });
    setLoadingTag(false);
  }, []);

  useEffect(() => {
    if (initialGeneratorId) openGenerator(String(initialGeneratorId));
  }, [initialGeneratorId, openGenerator]);

  const handleScan = (raw: string) => {
    setShowScanner(false);
    const id = parseGeneratorTag(raw);
    if (!id) {
      haptics.error();
      setTarget(null);
      setTagError('Tag not recognized — this QR code is not a generator tag.');
      return;
    }
    haptics.success();
    openGenerator(id);
  };

  const handleSave = async (payload: any) => {
    if (!target) return;
    const litres = computeConsumedLitres(payload.opening_diesel_level, payload.diesel_added_litres, payload.closing_diesel_level);
    const avg = target.generator.property_id === propertyId ? data?.averages?.[target.generator.id] : undefined;
    const res = await dieselService.submitBatch(target.generator.property_id, [{
      ...payload,
      computed_consumed_litres: litres,
      alert_status: computeDieselAlertStatus(litres, avg),
    }]);
    if (!res.success || res.data.saved === 0) {
      // The logger card shows this inline (keeps the typed values) and fires the error haptic.
      throw new Error(String(res.error || res.data?.errors?.[0]?.error || 'Failed to save reading'));
    }
    setJustLogged(true);
    if (target.generator.property_id === propertyId) refetch();
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Stack.Screen options={{ headerShown: false }} />
      <DieselScreenHeader
        title="DG Quick Log"
        subtitle="Scan a generator tag to log its reading"
        colors={colors}
        right={(
          <TouchableOpacity onPress={() => setShowScanner(true)} style={[styles.scanIcon, { backgroundColor: colors.primaryFill }]}>
            <ScanLine size={18} color="#FFF" />
          </TouchableOpacity>
        )}
      />

      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
        {loadingTag ? (
          <LoadingState variant="detail" />
        ) : tagError ? (
          <View style={[styles.notice, { borderColor: colors.border, backgroundColor: colors.card }]}>
            <Text style={[styles.noticeTitle, { color: colors.text }]}>Tag not recognized</Text>
            <Text style={[styles.noticeBody, { color: colors.textSecondary }]}>{tagError}</Text>
            <TouchableOpacity style={[styles.primaryBtn, { backgroundColor: colors.primaryFill }]} onPress={() => setShowScanner(true)}>
              <ScanLine size={16} color="#FFF" /><Text style={styles.primaryText}>Scan again</Text>
            </TouchableOpacity>
          </View>
        ) : target ? (
          <View>
            <View style={[styles.propBadge, { borderColor: colors.border }]}>
              <Fuel size={14} color={colors.primary} />
              <Text style={[styles.propText, { color: colors.text }]} numberOfLines={1}>
                {target.generator.name}{target.property ? ` · ${target.property.name}${target.property.code ? ` (${target.property.code})` : ''}` : ''}
              </Text>
            </View>
            {justLogged ? (
              <View style={[styles.notice, { borderColor: '#10B98155', backgroundColor: colors.card }]}>
                <CheckCircle2 size={36} color="#10B981" />
                <Text style={[styles.noticeTitle, { color: colors.text }]}>Reading logged</Text>
                <Text style={[styles.noticeBody, { color: colors.textSecondary }]}>{target.generator.name} is up to date.</Text>
                <View style={{ flexDirection: 'row', gap: 10 }}>
                  <TouchableOpacity style={[styles.secondaryBtn, { borderColor: colors.border }]} onPress={() => openGenerator(target.generator.id)}>
                    <Text style={[styles.secondaryText, { color: colors.text }]}>Log again</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[styles.primaryBtn, { backgroundColor: colors.primaryFill }]} onPress={() => setShowScanner(true)}>
                    <ScanLine size={16} color="#FFF" /><Text style={styles.primaryText}>Next tag</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : (
              <DieselLoggerCard
                generator={target.generator}
                readings={target.readings}
                tariffs={target.tariffs}
                onSaveReading={handleSave}
                colors={colors}
                isDark={isDark}
              />
            )}
          </View>
        ) : (
          <TouchableOpacity style={[styles.scanHero, { borderColor: colors.primary }]} onPress={() => setShowScanner(true)} activeOpacity={0.8}>
            <ScanLine size={42} color={colors.primary} />
            <Text style={[styles.noticeTitle, { color: colors.text }]}>Scan generator tag</Text>
            <Text style={[styles.noticeBody, { color: colors.textSecondary }]}>Point the camera at the QR tag on the DG set.</Text>
          </TouchableOpacity>
        )}

        <Text style={[styles.section, { color: colors.textSecondary }]}>GENERATORS</Text>
        {generators.length === 0 && <Text style={{ color: colors.textTertiary }}>No generators configured</Text>}
        {generators.map((g: Generator) => (
          <View key={g.id} style={[styles.genRow, { borderColor: colors.border, backgroundColor: colors.card }]}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.genName, { color: colors.text }]}>{g.name}</Text>
              <Text style={[styles.genSub, { color: colors.textTertiary }]}>
                {[g.make, g.capacity_kva ? `${g.capacity_kva} kVA` : null, g.tank_capacity_litres ? `${g.tank_capacity_litres} L tank` : null].filter(Boolean).join(' · ') || 'DG set'}
              </Text>
            </View>
            {canManage && (
              <TouchableOpacity onPress={() => setQrGenerator(g)} style={styles.rowBtn}>
                <QrCode size={18} color={colors.textSecondary} />
              </TouchableOpacity>
            )}
            <TouchableOpacity onPress={() => openGenerator(g.id)} style={styles.rowBtn}>
              <ArrowRight size={18} color={colors.primary} />
            </TouchableOpacity>
          </View>
        ))}
      </ScrollView>

      <QRScannerModal
        isOpen={showScanner}
        onClose={() => setShowScanner(false)}
        onScan={handleScan}
        title="Scan DG Tag"
        instruction="Align the generator's QR tag within the frame"
      />
      <GeneratorQRModal visible={!!qrGenerator} generator={qrGenerator} colors={colors} onClose={() => setQrGenerator(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  center: { padding: 40, alignItems: 'center' },
  scanIcon: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  scanHero: { alignItems: 'center', gap: 8, borderWidth: 1.5, borderStyle: 'dashed', borderRadius: 18, paddingVertical: 32, paddingHorizontal: 16 },
  notice: { alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 18, padding: 20 },
  noticeTitle: { fontSize: 17, fontFamily: 'Poppins-SemiBold' },
  noticeBody: { fontSize: 13, fontFamily: 'Urbanist-Medium', textAlign: 'center' },
  primaryBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 10, marginTop: 6 },
  primaryText: { color: '#FFF', fontFamily: 'Urbanist-Bold', fontSize: 13 },
  secondaryBtn: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 10, marginTop: 6 },
  secondaryText: { fontFamily: 'Urbanist-Bold', fontSize: 13 },
  propBadge: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8, marginBottom: 12 },
  propText: { flex: 1, fontSize: 13, fontFamily: 'Urbanist-Bold' },
  section: { fontSize: 11, fontFamily: 'Urbanist-Bold', letterSpacing: 0.5, marginTop: 24, marginBottom: 8 },
  genRow: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 14, padding: 12, marginBottom: 8 },
  genName: { fontSize: 14, fontFamily: 'Poppins-SemiBold' },
  genSub: { fontSize: 11, fontFamily: 'Urbanist-Medium' },
  rowBtn: { padding: 8 },
});
