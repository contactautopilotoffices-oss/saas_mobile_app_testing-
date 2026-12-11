import React, { useState, useEffect, useMemo, useRef } from 'react';
import { View, Text, StyleSheet, TextInput, TouchableOpacity, ActivityIndicator } from 'react-native';
import { Save, Store, Clock, ChevronDown, AlertTriangle } from 'lucide-react-native';
import { Colors } from '@/constants/Colors';
import { CafeteriaVendor, CafeteriaRevenue } from '@/services/cafeteriaService';
import { CustomDatePicker } from '@/components/shared/CustomDatePicker';
import { toast } from '@/lib/toast';
import * as haptics from '@/lib/haptics';

// Short, human text for a failed save. Adds the server's own `error` string only when it is readable
// (never a raw status line, JSON body, or JS exception text).
function saveErrorText(err: any): string {
  const raw = typeof err?.message === 'string' ? err.message : typeof err === 'string' ? err : '';
  if (/network|internet|timed? ?out|failed to fetch|aborted/i.test(raw)) {
    return "Couldn't save the revenue entry. Check your connection and try again.";
  }
  let reason = raw;
  const m = raw.match(/^Server error \d+:\s*([\s\S]*)$/);
  if (m) {
    reason = '';
    try {
      const parsed = JSON.parse(m[1]);
      if (typeof parsed?.error === 'string') reason = parsed.error;
    } catch { /* not JSON: no readable reason */ }
  }
  reason = reason.trim();
  const readable = !!reason && reason.length <= 140 && !/[\n{}<>[\]]/.test(reason)
    && !/^(save failed|failed to save|unknown error|request failed)/i.test(reason)
    && !/(TypeError|SyntaxError|ReferenceError|JSON|undefined|\[object)/i.test(reason);
  return readable ? `Couldn't save the revenue entry: ${reason}` : "Couldn't save the revenue entry. Please try again.";
}

interface CafeteriaRevenueCardProps {
  vendor: CafeteriaVendor;
  revenues: CafeteriaRevenue[];
  onSaveRevenue: (payload: { vendor_id: string; revenue_date: string; revenue_amount: number }) => Promise<void>;
  colors: typeof Colors.light;
  isDark?: boolean;
}

// IST calendar-date helpers (device-timezone independent).
const istToday = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
const addDays = (dateStr: string, days: number) => {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

export function CafeteriaRevenueCard({
  vendor,
  revenues,
  onSaveRevenue,
  colors,
  isDark
}: CafeteriaRevenueCardProps) {
  const todayStr = istToday();
  const yesterdayStr = addDays(todayStr, -1);
  const twoDaysAgoStr = addDays(todayStr, -2);
  const [revenueDateStr, setRevenueDateStr] = useState(todayStr);
  const [showDatePickerDropdown, setShowDatePickerDropdown] = useState(false);
  const [showCustomDatePicker, setShowCustomDatePicker] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [amount, setAmount] = useState('');
  // Inline error for a failed save; cleared on edit or retry
  const [saveError, setSaveError] = useState<string | null>(null);

  const commissionRate = vendor.commission_rate || 0;

  const vendorRevenues = useMemo(() =>
    revenues.filter(r => r.vendor_id === vendor.id),
    [revenues, vendor.id]
  );

  const mtdRevenue = useMemo(() =>
    vendorRevenues.reduce((sum, r) => sum + (r.revenue_amount || 0), 0),
    [vendorRevenues]
  );

  const mtdCommission = useMemo(() =>
    Math.round(mtdRevenue * (commissionRate / 100) * 100) / 100,
    [mtdRevenue, commissionRate]
  );

  // Pre-fill if current date already has revenue
  useEffect(() => {
    const existing = revenues.find(r => r.vendor_id === vendor.id && r.revenue_date === revenueDateStr);
    if (existing) {
      setAmount(String(existing.revenue_amount));
    } else {
      setAmount('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revenueDateStr, vendor.id]);

  const nAmount = amount === '' ? NaN : parseFloat(amount);
  const commissionPreview = !isNaN(nAmount) && nAmount > 0
    ? Math.round(nAmount * (commissionRate / 100) * 100) / 100
    : 0;

  // Web requires a revenue amount greater than 0.
  const hasValidAmount = !isNaN(nAmount) && nAmount > 0;

  const handleSaveEntry = async () => {
    if (!hasValidAmount || submittingRef.current) return;
    submittingRef.current = true;
    setIsSubmitting(true);
    setSaveError(null);
    try {
      await onSaveRevenue({
        vendor_id: vendor.id,
        revenue_date: revenueDateStr,
        revenue_amount: nAmount,
      });
      setAmount('');
      toast.success('Revenue saved');
      // Next calendar day (pure date arithmetic, so it really moves on in IST),
      // never past today — the old local-midnight + toISOString gave the same day
      // back on IST devices, so the next save overwrote this one.
      const nextDate = addDays(revenueDateStr, 1);
      setRevenueDateStr(nextDate > todayStr ? todayStr : nextDate);
    } catch (e) {
      // Keep the typed amount and date so the user can retry
      console.error(e);
      setSaveError(saveErrorText(e));
      haptics.error();
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const dateOptions = [
    { label: "Today", value: todayStr },
    { label: "Yesterday", value: yesterdayStr },
    { label: "2 days ago", value: twoDaysAgoStr },
    { label: "Custom Date...", value: "__custom__" },
  ];

  return (
    <View style={styles.container}>
      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <View style={[styles.statusStrip, { backgroundColor: hasValidAmount ? '#F59E0B' : colors.border }]} />

        <View style={styles.cardContent}>
          {/* Header */}
          <View style={styles.headerRow}>
            <View style={styles.headerTitleContainer}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Store size={18} color="#F59E0B" />
                <Text style={[styles.vendorName, { color: colors.text }]} numberOfLines={1}>{vendor.shop_name}</Text>
              </View>
              <Text style={[styles.vendorMeta, { color: isDark ? colors.textTertiary : colors.textSecondary }]} numberOfLines={1}>
                {(vendor as { vendor_name?: string }).vendor_name || 'Food Vendor'} · Commission {commissionRate}%
              </Text>
            </View>
          </View>

          {/* Commission Info */}
          <View style={[styles.infoBox, { backgroundColor: isDark ? 'rgba(245,158,11,0.08)' : '#fffbeb' }]}>
            <Text style={[styles.infoLabel, { color: colors.textSecondary }]}>COMMISSION RATE</Text>
            <Text style={[styles.infoValue, { color: (isDark ? '#F59E0B' : '#B45309') }]}>{commissionRate}%</Text>
          </View>

          {/* Revenue Date */}
          <View style={styles.fieldSection}>
            <Text style={[styles.fieldLabel, { color: colors.textSecondary, marginBottom: 8 }]}>Revenue Date</Text>
            <TouchableOpacity
              style={[styles.picker, { backgroundColor: colors.background, borderColor: colors.border }]}
              onPress={() => setShowDatePickerDropdown(!showDatePickerDropdown)}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Clock size={16} color={colors.textSecondary} />
                <Text style={[styles.pickerText, { color: colors.text }]}>
                  {revenueDateStr === todayStr
                    ? "Today"
                    : revenueDateStr === yesterdayStr
                      ? "Yesterday"
                      : revenueDateStr === twoDaysAgoStr
                        ? "2 days ago"
                        : new Date(revenueDateStr + "T00:00:00").toLocaleDateString(
                            "en-GB",
                            { day: "2-digit", month: "short", year: "numeric" }
                          )}
                </Text>
              </View>
              <ChevronDown size={16} color={colors.textSecondary} />
            </TouchableOpacity>

            {showDatePickerDropdown && (
              <View style={[styles.pickerDropdown, { backgroundColor: colors.background, borderColor: colors.border }]}>
                {dateOptions.map((opt) =>
                  opt.value === "__custom__" ? (
                    <TouchableOpacity
                      key={opt.value}
                      style={[styles.pickerOption, { borderTopWidth: 1, borderTopColor: colors.border }]}
                      onPress={() => {
                        setShowDatePickerDropdown(false);
                        setShowCustomDatePicker(true);
                      }}
                    >
                      <Text style={[styles.pickerOptionText, { color: colors.text }]}>Custom Date...</Text>
                    </TouchableOpacity>
                  ) : (
                    <TouchableOpacity
                      key={opt.value}
                      style={[
                        styles.pickerOption,
                        opt.value === revenueDateStr && { backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.05)' },
                      ]}
                      onPress={() => {
                        setRevenueDateStr(opt.value);
                        setShowDatePickerDropdown(false);
                        setSaveError(null);
                      }}
                    >
                      <Text style={[styles.pickerOptionText, { color: colors.text }]}>{opt.label}</Text>
                    </TouchableOpacity>
                  )
                )}
              </View>
            )}
          </View>
          <CustomDatePicker
            visible={showCustomDatePicker}
            selectedDate={revenueDateStr}
            onSelect={(date) => {
              setRevenueDateStr(date > todayStr ? todayStr : date);
              setShowCustomDatePicker(false);
              setSaveError(null);
            }}
            onClose={() => setShowCustomDatePicker(false)}
            colors={colors}
          />

          {/* Revenue Amount */}
          <View style={styles.sectionDivider} />
          <View style={styles.fieldRow}>
             <Text style={[styles.fieldLabel, { color: colors.textSecondary, flex: 1 }]}>DAILY REVENUE (₹)</Text>
             <View style={styles.mtdBadge}>
               <Text style={styles.mtdBadgeText}>MTD: ₹{Math.round(mtdRevenue).toLocaleString()}</Text>
             </View>
          </View>
          <View style={styles.inputWithUnit}>
            <TextInput
              style={[styles.textInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.text }]}
              placeholder="Enter revenue amount"
              placeholderTextColor={colors.textTertiary}
              keyboardType="decimal-pad"
              value={amount}
              onChangeText={(t) => { setAmount(t); setSaveError(null); }}
            />
            <Text style={[styles.unitLabel, { color: colors.textSecondary }]}>₹</Text>
          </View>

          {/* Commission Preview */}
          {hasValidAmount && (
            <View style={[styles.previewBox, { backgroundColor: isDark ? 'rgba(245,158,11,0.08)' : '#fffbeb' }]}>
              <Text style={[styles.previewLabel, { color: colors.textSecondary }]}>COMMISSION PREVIEW ({commissionRate}%)</Text>
              <Text style={[styles.previewValue, { color: (isDark ? '#F59E0B' : '#B45309') }]}>₹{commissionPreview.toLocaleString()}</Text>
            </View>
          )}

          {/* MTD Commission */}
          <View style={[styles.mtdRow, { marginTop: 12 }]}>
            <Text style={[styles.mtdLabel, { color: colors.textSecondary }]}>MTD COMMISSION</Text>
            <Text style={[styles.mtdValue, { color: colors.text }]}>₹{mtdCommission.toLocaleString()}</Text>
          </View>

          {saveError && (
            <View style={[styles.saveErrorBox, { backgroundColor: isDark ? 'rgba(239,68,68,0.1)' : '#fef2f2', borderColor: isDark ? 'rgba(239,68,68,0.25)' : '#fecaca' }]}>
              <AlertTriangle size={14} color="#ef4444" />
              <Text style={styles.saveErrorText}>{saveError}</Text>
            </View>
          )}

          {/* Submit Button */}
          <TouchableOpacity
            style={[
              styles.submitBtn,
              { backgroundColor: hasValidAmount ? '#F59E0B' : colors.border }
            ]}
            disabled={!hasValidAmount || isSubmitting}
            onPress={handleSaveEntry}
            activeOpacity={0.8}
          >
            {isSubmitting ? (
              <ActivityIndicator color="#fff" size="small" />
            ) : (
              <>
                <Save size={18} color={hasValidAmount ? '#fff' : colors.textTertiary} style={{ marginRight: 8 }} />
                <Text style={[styles.submitBtnText, { color: hasValidAmount ? '#fff' : colors.textTertiary }]}>
                  LOG REVENUE ENTRY
                </Text>
              </>
            )}
          </TouchableOpacity>

        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginBottom: 16,
  },
  card: {
    borderRadius: 20,
    borderWidth: 1,
    flexDirection: 'row',
    overflow: 'hidden',
  },
  statusStrip: {
    width: 6,
    height: '100%',
  },
  cardContent: {
    flex: 1,
    padding: 16,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 16,
  },
  headerTitleContainer: {
    flex: 1,
  },
  vendorName: {
    fontFamily: 'Poppins-SemiBold', fontSize: 18,
    marginBottom: 4,
  },
  vendorMeta: {
    fontFamily: 'Urbanist-Bold', fontSize: 11,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  infoBox: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 12,
    borderRadius: 12,
    marginBottom: 16,
  },
  infoLabel: {
    fontFamily: 'Urbanist-Bold', fontSize: 11,
    letterSpacing: 0.5,
  },
  infoValue: {
    fontFamily: 'Urbanist-Bold', fontSize: 15,
  },
  fieldSection: {
    marginBottom: 16,
  },
  sectionDivider: {
    height: 1,
    backgroundColor: 'rgba(0,0,0,0.05)',
    marginVertical: 16,
  },
  fieldRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  fieldLabel: {
    fontFamily: 'Urbanist-Bold', fontSize: 11,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  mtdBadge: {
    backgroundColor: 'rgba(0,0,0,0.05)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 99,
  },
  mtdBadgeText: {
    fontFamily: 'Urbanist-Bold', fontSize: 11,
    color: '#64748b',
  },
  picker: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
  },
  pickerText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 15,
  },
  pickerDropdown: {
    borderRadius: 12,
    borderWidth: 1,
    marginTop: 4,
    overflow: 'hidden',
  },
  pickerOption: {
    padding: 12,
    paddingHorizontal: 16,
  },
  pickerOptionText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 14,
  },
  inputWithUnit: {
    position: 'relative',
    justifyContent: 'center',
  },
  textInput: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    paddingRight: 60,
    fontFamily: 'Urbanist-SemiBold', fontSize: 16,
  },
  unitLabel: {
    position: 'absolute',
    right: 14,
    fontFamily: 'Urbanist-Bold', fontSize: 14,
  },
  previewBox: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 12,
    borderRadius: 12,
    marginTop: 12,
  },
  previewLabel: {
    fontFamily: 'Urbanist-Bold', fontSize: 11,
    letterSpacing: 0.5,
  },
  previewValue: {
    fontFamily: 'Urbanist-Bold', fontSize: 16,
  },
  mtdRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 4,
  },
  mtdLabel: {
    fontFamily: 'Urbanist-Bold', fontSize: 11,
    letterSpacing: 0.5,
  },
  mtdValue: {
    fontFamily: 'Urbanist-Bold', fontSize: 15,
  },
  saveErrorBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    marginTop: 16,
  },
  saveErrorText: {
    flex: 1,
    fontFamily: 'Urbanist-Bold', fontSize: 12,
    color: '#ef4444',
  },
  submitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
    borderRadius: 16,
    marginTop: 16,
  },
  submitBtnText: {
    fontFamily: 'Urbanist-Bold', fontSize: 13,
    letterSpacing: 0.5,
  },
});
