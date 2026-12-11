// @ts-nocheck
/**
 * Grid tariff + "Add meter" modals for the Electricity screen.
 * Moved unchanged out of app/property/[propertyId]/electricity/index.tsx when that screen was
 * rebuilt on the Figma 05 Electricity design (2026-11-20). Web sources: GridTariffModal.tsx,
 * ElectricityMeterConfigModal.tsx. Logic and server calls are as before.
 */
import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  RefreshControl,
  TextInput,
  Alert,
  Modal,
  KeyboardAvoidingView,
  Platform,
  Dimensions,
} from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import IconButton from "@/components/ui/IconButton";
import { toast } from "@/lib/toast";
import { haptics } from "@/lib/haptics";
import { AppToast } from "@/components/ui/AppToast";
import { LoadingState } from "@/components/ui/StateViews";
import { cleanServerError } from "@/components/water/serverFile";

const { width: SCREEN_WIDTH } = Dimensions.get("window");

import { useGlobalSearchParams, useRouter, Stack } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme, useAuth } from "@/context";
import { Colors } from "@/constants/Colors";

import { electricityService, istToday, addDaysYmd, computeAlertStatus } from "@/services/electricityService";
import { serverApi } from "@/lib/serverApi";

import SafeBlurView from "@/components/ui/SafeBlurView";
import { LinearGradient } from "expo-linear-gradient";
import {
  Zap,
  ChevronDown,
  X,
  Clock,
  TrendingUp,
  Trash2,
  CalendarDays,
  ArrowRight,
} from "lucide-react-native";
import { Calendar } from "react-native-calendars";

// ─── Types ────────────────────────────────────────────────────────────────────

// ─── Tariff Modal ────────────────────────────────────────────────────────────

interface TariffModalProps {
  visible: boolean;
  onClose: () => void;
  propertyId: string;
  colors: any;
  onTariffChange: () => void;
}

interface StoredTariff {
  id: string;
  rate_per_unit: number;
  utility_provider?: string;
  effective_from: string;
  effective_to?: string | null;
  created_at?: string;
}

function TariffModal({
  visible,
  onClose,
  propertyId,
  colors,
  onTariffChange,
}: TariffModalProps) {
  const { isDark } = useTheme();
  const styles = STYLES[isDark ? "dark" : "light"];
  const { user: authUser } = useAuth();
  const insets = useSafeAreaInsets();
  const [rate, setRate] = useState("");
  const [provider, setProvider] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState(istToday());
  const [tariffs, setTariffs] = useState<StoredTariff[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showDatePicker, setShowDatePicker] = useState(false);
  // Optional end date of the new version (web grid-tariffs POST stores effective_to)
  const [effectiveTo, setEffectiveTo] = useState<string | null>(null);
  const [pickerTarget, setPickerTarget] = useState<'from' | 'to'>('from');

  const fetchTariffs = async () => {
    setIsLoading(true);
    try {
      const { data, error: fetchErr } = await serverApi.query<StoredTariff[]>({
        table: 'grid_tariffs',
        action: 'select',
        select: '*',
        filters: [{ op: 'eq', column: 'property_id', value: propertyId }],
        orders: [{ column: 'effective_from', ascending: false }],
      });

      if (fetchErr) throw fetchErr;
      setTariffs(data || []);
    } catch (e: any) {
      console.error("Error fetching tariffs:", e);
      toast.fromError(e, "Couldn't load tariffs.");
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (visible) fetchTariffs();
  }, [visible]);

  const handleSubmit = async () => {
    if (!rate) {
      setError("Rate is required");
      return;
    }
    if (isSubmitting) return;
    setIsSubmitting(true);
    setError(null);
    try {
      const rateVal = parseFloat(rate);
      const res = await electricityService.createTariff({
        property_id: propertyId,
        rate_per_unit: rateVal,
        utility_provider: provider || null,
        unit_type: 'kVAh',
        effective_from: effectiveFrom,
        effective_to: effectiveTo && effectiveTo >= effectiveFrom ? effectiveTo : null,
        created_by: authUser?.id,
      });
      if (!res.success) throw new Error(cleanServerError(res.error?.message) || 'Failed to save tariff');

      setRate("");
      setProvider("");
      setEffectiveTo(null);
      toast.success("Tariff updated");
      await fetchTariffs();
      await onTariffChange();
    } catch (e: any) {
      setError(e.message || "Failed to save tariff");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async (id: string) => {
    Alert.alert(
      "Delete Tariff",
      "Are you sure? This will clear cost calculations for readings in this period.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            setDeletingId(id);
            try {
              const delRes = await electricityService.deleteTariff(id, propertyId);
              if (!delRes.success) throw new Error(String(delRes.error || 'Could not delete tariff'));

              await fetchTariffs();
              await onTariffChange();
            } catch (e: any) {
              toast.fromError(e, "Couldn't delete the tariff.");
            } finally {
              setDeletingId(null);
            }
          },
        },
      ],
    );
  };

  const today = istToday();

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View
        style={[
          styles.tariffModalContainer,
          { backgroundColor: colors.background },
        ]}
      >
        <View
          style={[
            styles.tariffModalHeader,
            {
              backgroundColor: colors.surface,
              borderBottomColor: colors.border,
              paddingTop: insets.top + 12,
            },
          ]}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <Zap size={20} color={colors.primary} />
            <Text style={[styles.tariffModalTitle, { color: colors.text }]}>
              Grid Tariff
            </Text>
          </View>
          <IconButton accessibilityLabel="Close" onPress={onClose} color={colors.textSecondary} />
        </View>

        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 24 }} keyboardShouldPersistTaps="handled">
          {/* Add Tariff Form */}
          <View
            style={[
              styles.tariffForm,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}
          >
            <Text style={[styles.tariffFormTitle, { color: colors.text }]}>
              Update Tariff Rate
            </Text>
            {error && (
              <View style={styles.tariffError}>
                <Text style={styles.tariffErrorText}>{error}</Text>
              </View>
            )}
            <Text
              style={[styles.tariffFieldLabel, { color: colors.textSecondary }]}
            >
              Rate per kVAh
            </Text>
            <TextInput
              style={[
                styles.tariffInput,
                {
                  backgroundColor: colors.background,
                  color: colors.text,
                  borderColor: colors.border,
                },
              ]}
              value={rate}
              onChangeText={setRate}
              placeholder="e.g. 8.50"
              placeholderTextColor={colors.textTertiary}
              keyboardType="decimal-pad"
            />
            <Text
              style={[styles.tariffFieldLabel, { color: colors.textSecondary }]}
            >
              Utility Provider (Optional)
            </Text>
            <TextInput
              style={[
                styles.tariffInput,
                {
                  backgroundColor: colors.background,
                  color: colors.text,
                  borderColor: colors.border,
                },
              ]}
              value={provider}
              onChangeText={setProvider}
              placeholder="e.g. Tata Power"
              placeholderTextColor={colors.textTertiary}
            />
            <Text
              style={[styles.tariffFieldLabel, { color: colors.textSecondary }]}
            >
              Effective From
            </Text>
            <TouchableOpacity
              style={[
                styles.tariffInput,
                {
                  backgroundColor: colors.background,
                  borderColor: colors.border,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                },
              ]}
              onPress={() => { setPickerTarget('from'); setShowDatePicker(true); }}
            >
              <Text
                style={{
                  color: colors.text,
                  fontFamily: 'Urbanist-Regular',
                  fontSize: 15,
                }}
              >
                {new Date(effectiveFrom + "T00:00:00").toLocaleDateString(
                  "en-US",
                  { day: "2-digit", month: "long", year: "numeric" },
                )}
              </Text>
              <CalendarDays size={18} color={colors.textSecondary} />
            </TouchableOpacity>
            <Text style={[styles.tariffFieldLabel, { color: colors.textSecondary }]}>
              Effective To (optional)
            </Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <TouchableOpacity
                style={[
                  styles.tariffInput,
                  {
                    flex: 1,
                    backgroundColor: colors.background,
                    borderColor: colors.border,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                  },
                ]}
                onPress={() => { setPickerTarget('to'); setShowDatePicker(true); }}
              >
                <Text style={{ color: effectiveTo ? colors.text : colors.textTertiary, fontFamily: 'Urbanist-Regular', fontSize: 15 }}>
                  {effectiveTo
                    ? new Date(effectiveTo + "T00:00:00").toLocaleDateString("en-US", { day: "2-digit", month: "long", year: "numeric" })
                    : "Open-ended"}
                </Text>
                <CalendarDays size={18} color={colors.textSecondary} />
              </TouchableOpacity>
              {effectiveTo && (
                <IconButton accessibilityLabel="Clear end date" onPress={() => setEffectiveTo(null)} size={18} color={colors.textSecondary} />
              )}
            </View>
            <TouchableOpacity
              style={[
                styles.tariffSubmitBtn,
                { backgroundColor: colors.primaryFill },
              ]}
              onPress={handleSubmit}
              disabled={isSubmitting || !rate}
            >
              {isSubmitting ? (
                <ActivityIndicator size="small" color="#FFF" />
              ) : (
                <Text style={styles.tariffSubmitBtnText}>Update Rate</Text>
              )}
            </TouchableOpacity>
          </View>

          {/* Tariff History */}
          <Text style={[styles.tariffHistoryTitle, { color: colors.text }]}>
            Tariff History
          </Text>
          {isLoading && tariffs.length === 0 ? (
            <LoadingState variant="list" count={3} />
          ) : tariffs.length === 0 ? (
            <View style={{ alignItems: "center", paddingTop: 40, gap: 8 }}>
              <Zap size={36} color={colors.textTertiary} />
              <Text style={{ color: colors.textSecondary, fontSize: 14 }}>
                No tariffs configured
              </Text>
            </View>
          ) : (
            tariffs.map((tariff, idx) => {
              const isActive =
                tariff.effective_from <= today && (!tariff.effective_to || tariff.effective_to >= today);
              return (
                <View
                  key={tariff.id}
                  style={[
                    styles.tariffHistoryRow,
                    {
                      backgroundColor: colors.card,
                      borderColor: isActive ? colors.primary : colors.border,
                    },
                  ]}
                >
                  <View style={{ flex: 1 }}>
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 8,
                      }}
                    >
                      <Text
                        style={[styles.tariffRateText, { color: colors.text }]}
                      >
                        ₹{tariff.rate_per_unit.toFixed(2)}
                      </Text>
                      {isActive && (
                        <View
                          style={[
                            styles.tariffActiveBadge,
                            { backgroundColor: "#10B981" },
                          ]}
                        >
                          <Text style={styles.tariffActiveBadgeText}>
                            Active
                          </Text>
                        </View>
                      )}
                    </View>
                    {tariff.utility_provider && (
                      <Text
                        style={[
                          styles.tariffProvider,
                          { color: colors.textSecondary },
                        ]}
                      >
                        {tariff.utility_provider}
                      </Text>
                    )}
                    <Text
                      style={[
                        styles.tariffDateRange,
                        { color: colors.textTertiary },
                      ]}
                    >
                      From:{" "}
                      {new Date(tariff.effective_from).toLocaleDateString(
                        "en-US",
                        { day: "2-digit", month: "short", year: "numeric" },
                      )}
                      {tariff.effective_to
                        ? ` · To: ${new Date(tariff.effective_to).toLocaleDateString("en-US", { day: "2-digit", month: "short", year: "numeric" })}`
                        : ""}
                    </Text>
                  </View>
                  <TouchableOpacity
                    style={{ padding: 8 }}
                    onPress={() => handleDelete(tariff.id)}
                    disabled={deletingId === tariff.id}
                  >
                    {deletingId === tariff.id ? (
                      <ActivityIndicator size={16} color="#EF4444" />
                    ) : (
                      <Trash2 size={16} color="#EF4444" />
                    )}
                  </TouchableOpacity>
                </View>
              );
            })
          )}
        </ScrollView>
      </View>

      {/* Calendar Date Picker Modal */}
      <Modal
        visible={showDatePicker}
        transparent
        animationType="fade"
        onRequestClose={() => setShowDatePicker(false)}
      >
        <TouchableOpacity
          style={{
            flex: 1,
            backgroundColor: "rgba(0,0,0,0.5)",
            justifyContent: "center",
            alignItems: "center",
          }}
          activeOpacity={1}
          onPress={() => setShowDatePicker(false)}
        >
          <TouchableOpacity
            activeOpacity={1}
            onPress={() => {}}
            style={[
              styles.calendarModalContent,
              { backgroundColor: colors.card },
            ]}
          >
            <View
              style={[
                styles.calendarModalHeader,
                { borderBottomColor: colors.border },
              ]}
            >
              <Text style={[styles.calendarModalTitle, { color: colors.text }]}>
                Select Date
              </Text>
              <TouchableOpacity onPress={() => setShowDatePicker(false)}>
                <X size={20} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>
            <Calendar
              current={pickerTarget === 'to' ? (effectiveTo || effectiveFrom) : effectiveFrom}
              minDate={pickerTarget === 'to' ? effectiveFrom : undefined}
              onDayPress={(day: any) => {
                if (pickerTarget === 'to') {
                  setEffectiveTo(day.dateString);
                } else {
                  setEffectiveFrom(day.dateString);
                  if (effectiveTo && effectiveTo < day.dateString) setEffectiveTo(null);
                }
                setShowDatePicker(false);
              }}
              markedDates={{
                [pickerTarget === 'to' ? (effectiveTo || effectiveFrom) : effectiveFrom]: {
                  selected: true,
                  selectedColor: colors.primary,
                },
              }}
              theme={{
                backgroundColor: colors.card,
                calendarBackground: colors.card,
                textSectionTitleColor: colors.textSecondary,
                selectedDayBackgroundColor: colors.primary,
                selectedDayTextColor: "#ffffff",
                todayTextColor: colors.primary,
                dayTextColor: colors.text,
                textDisabledColor: colors.textTertiary,
                arrowColor: colors.primary,
                monthTextColor: colors.text,
                textMonthFontFamily: "Poppins-Bold",
                textDayFontFamily: "Urbanist-Regular",
              }}
              style={{ borderRadius: 12 }}
            />
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>
      <AppToast />
    </Modal>
  );
}

// ─── Meter Config Modal ──────────────────────────────────────────────────────

interface MeterConfigModalProps {
  visible: boolean;
  onClose: () => void;
  propertyId: string;
  colors: any;
  onSuccess: () => void;
}

const METER_TYPES = [
  { label: "Main Grid", value: "main" },
  { label: "Generator", value: "generator" },
  { label: "Solar", value: "solar" },
  { label: "Sub Meter", value: "sub" },
];

function MeterConfigModal({
  visible,
  onClose,
  propertyId,
  colors,
  onSuccess,
}: MeterConfigModalProps) {
  const { isDark } = useTheme();
  const styles = STYLES[isDark ? "dark" : "light"];
  const { user: authUser } = useAuth();
  const insets = useSafeAreaInsets();
  const [name, setName] = useState("");
  const [meterNumber, setMeterNumber] = useState("");
  const [meterType, setMeterType] = useState("main");
  const [lastReading, setLastReading] = useState("0");
  const [ctPrimary, setCtPrimary] = useState("200");
  const [ctSecondary, setCtSecondary] = useState("5");
  const [ptPrimary, setPtPrimary] = useState("11000");
  const [ptSecondary, setPtSecondary] = useState("110");
  const [meterConstant, setMeterConstant] = useState("1");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showMultiplier, setShowMultiplier] = useState(false);

  const computedMultiplier = () => {
    const cP = parseFloat(ctPrimary) || 0;
    const cS = parseFloat(ctSecondary) || 1;
    const pP = parseFloat(ptPrimary) || 0;
    const pS = parseFloat(ptSecondary) || 1;
    const mC = parseFloat(meterConstant) || 0;
    const ct = cP / (cS || 1);
    const pt = pP / (pS || 1);
    return ct * pt * mC;
  };

  useEffect(() => {
    if (!visible) {
      setName("");
      setMeterNumber("");
      setMeterType("main");
      setLastReading("0");
      setCtPrimary("200");
      setCtSecondary("5");
      setPtPrimary("11000");
      setPtSecondary("110");
      setMeterConstant("1");
      setError(null);
      setShowMultiplier(false);
    }
  }, [visible]);

  const handleSubmit = async () => {
    if (!name.trim()) {
      setError("Meter name is required");
      return;
    }
    if (isSubmitting) return;
    setIsSubmitting(true);
    setError(null);
    try {
      const res = await electricityService.createMeter({
        property_id: propertyId,
        name: name.trim(),
        meter_number: meterNumber.trim() || null,
        meter_type: meterType,
        last_reading: parseFloat(lastReading) || 0,
        status: 'active',
        initial_multiplier: {
          ct_ratio_primary: parseFloat(ctPrimary) || 0,
          ct_ratio_secondary: parseFloat(ctSecondary) || 0,
          pt_ratio_primary: parseFloat(ptPrimary) || 0,
          pt_ratio_secondary: parseFloat(ptSecondary) || 0,
          meter_constant: parseFloat(meterConstant) || 0,
          effective_from: istToday(),
        },
        } as any);
      if (!res.success) {
        console.error(
          "[MeterConfig] Meter creation failed:",
          String(res.error || 'Unknown error'),
        );
        setError(String(res.error || "Failed to add meter"));
      } else {
        haptics.success();
        await onSuccess();
      }
    } catch (e: any) {
      setError(e.message || "Failed to add meter");
    } finally {
      setIsSubmitting(false);
    }
  };

  const numInput = (val: string, setter: (v: string) => void) => (
    <TextInput
      style={[
        styles.tariffInput,
        {
          backgroundColor: colors.background,
          color: colors.text,
          borderColor: colors.border,
        },
      ]}
      value={val}
      onChangeText={setter}
      placeholder="0"
      placeholderTextColor={colors.textTertiary}
      keyboardType="numeric"
    />
  );

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View
        style={[
          styles.tariffModalContainer,
          { backgroundColor: colors.background },
        ]}
      >
        <View
          style={[
            styles.tariffModalHeader,
            {
              backgroundColor: colors.surface,
              borderBottomColor: colors.border,
              paddingTop: insets.top + 12,
            },
          ]}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <Zap size={20} color={colors.primary} />
            <Text style={[styles.tariffModalTitle, { color: colors.text }]}>
              Add Meter
            </Text>
          </View>
          <IconButton accessibilityLabel="Close" onPress={onClose} color={colors.textSecondary} />
        </View>

        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 24 }} keyboardShouldPersistTaps="handled">
          {error && (
            <View style={[styles.tariffError, { marginBottom: 12 }]}>
              <Text style={styles.tariffErrorText}>{error}</Text>
            </View>
          )}

          {/* Basic Info */}
          <Text
            style={[styles.tariffFieldLabel, { color: colors.textSecondary }]}
          >
            Meter Name *
          </Text>
          <TextInput
            style={[
              styles.tariffInput,
              {
                backgroundColor: colors.background,
                color: colors.text,
                borderColor: colors.border,
              },
            ]}
            value={name}
            onChangeText={setName}
            placeholder="e.g. Main Grid Meter"
            placeholderTextColor={colors.textTertiary}
          />
          <Text
            style={[styles.tariffFieldLabel, { color: colors.textSecondary }]}
          >
            Meter Number (Optional)
          </Text>
          <TextInput
            style={[
              styles.tariffInput,
              {
                backgroundColor: colors.background,
                color: colors.text,
                borderColor: colors.border,
              },
            ]}
            value={meterNumber}
            onChangeText={setMeterNumber}
            placeholder="e.g. MTR-001"
            placeholderTextColor={colors.textTertiary}
          />
          <Text
            style={[styles.tariffFieldLabel, { color: colors.textSecondary }]}
          >
            Meter Type
          </Text>
          <View style={styles.meterTypeRow}>
            {METER_TYPES.map((t) => (
              <TouchableOpacity
                key={t.value}
                style={[
                  styles.meterTypeBtn,
                  meterType === t.value && { backgroundColor: colors.primaryFill },
                ]}
                onPress={() => setMeterType(t.value)}
              >
                <Text
                  style={[
                    styles.meterTypeBtnText,
                    meterType === t.value && { color: "#FFF" },
                  ]}
                >
                  {t.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
          <Text
            style={[styles.tariffFieldLabel, { color: colors.textSecondary }]}
          >
            Starting Reading
          </Text>
          {numInput(lastReading, setLastReading)}

          {/* Multiplier Toggle */}
          <TouchableOpacity
            style={[
              styles.tariffForm,
              {
                marginTop: 16,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                backgroundColor: colors.card,
                borderColor: colors.border,
              },
            ]}
            onPress={() => setShowMultiplier(!showMultiplier)}
          >
            <View>
              <Text
                style={{
                  fontSize: 15,
                  fontFamily: 'Poppins-SemiBold',
                  color: colors.text,
                }}
              >
                CT/PT Multiplier
              </Text>
              <Text
                style={{
                  fontSize: 12,
                  color: colors.textSecondary,
                  marginTop: 2,
                }}
              >
                Current: {computedMultiplier().toFixed(0)}x
              </Text>
            </View>
            <Ionicons
              name={showMultiplier ? "chevron-up" : "chevron-down"}
              size={20}
              color={colors.textSecondary}
            />
          </TouchableOpacity>

          {showMultiplier && (
            <View
              style={[
                styles.tariffForm,
                {
                  backgroundColor: colors.card,
                  borderColor: colors.border,
                  marginTop: 8,
                },
              ]}
            >
              <View style={styles.multiplierGrid}>
                <View style={styles.multiplierField}>
                  <Text
                    style={[
                      styles.tariffFieldLabel,
                      { color: colors.textSecondary },
                    ]}
                  >
                    CT Primary
                  </Text>
                  {numInput(ctPrimary, setCtPrimary)}
                </View>
                <View style={styles.multiplierField}>
                  <Text
                    style={[
                      styles.tariffFieldLabel,
                      { color: colors.textSecondary },
                    ]}
                  >
                    CT Secondary
                  </Text>
                  {numInput(ctSecondary, setCtSecondary)}
                </View>
                <View style={styles.multiplierField}>
                  <Text
                    style={[
                      styles.tariffFieldLabel,
                      { color: colors.textSecondary },
                    ]}
                  >
                    PT Primary
                  </Text>
                  {numInput(ptPrimary, setPtPrimary)}
                </View>
                <View style={styles.multiplierField}>
                  <Text
                    style={[
                      styles.tariffFieldLabel,
                      { color: colors.textSecondary },
                    ]}
                  >
                    PT Secondary
                  </Text>
                  {numInput(ptSecondary, setPtSecondary)}
                </View>
              </View>
              <Text
                style={[
                  styles.tariffFieldLabel,
                  { color: colors.textSecondary },
                ]}
              >
                Meter Constant
              </Text>
              {numInput(meterConstant, setMeterConstant)}
            </View>
          )}

          <TouchableOpacity
            style={[
              styles.tariffSubmitBtn,
              { backgroundColor: colors.primaryFill, marginTop: 20 },
            ]}
            onPress={handleSubmit}
            disabled={isSubmitting}
          >
            {isSubmitting ? (
              <ActivityIndicator size="small" color="#FFF" />
            ) : (
              <Text style={styles.tariffSubmitBtnText}>Add Meter</Text>
            )}
          </TouchableOpacity>
        </ScrollView>
      </View>
      <AppToast />
    </Modal>
  );
}


// Built per theme: dark values are the original look, light values keep text readable on white.
const makeStyles = (isDark: boolean) => StyleSheet.create({
  toolChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 18,
    borderWidth: 1,
  },
  toolChipText: {
    fontSize: 12,
    fontFamily: 'Urbanist-Bold',
  },
  container: { flex: 1 },
  loadingContainer: { flex: 1, justifyContent: "center", alignItems: "center" },
  scrollContent: { padding: 16 },

  // Header
  header: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 16,
  },
  headerTitle: {
    fontSize: 26,
    fontFamily: 'Poppins-SemiBold',
    color: "#FFFFFF",
    letterSpacing: -0.3,
  },
  headerSubtitle: {
    fontSize: 13,
    fontFamily: 'Urbanist-Medium',
    color: "rgba(255,255,255,0.65)",
    marginTop: 2,
  },
  periodRow: { flexDirection: "row", gap: 8, marginTop: 14 },
  periodBtn: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 20,
    backgroundColor: "rgba(255,255,255,0.15)",
  },
  periodBtnActive: { backgroundColor: "rgba(255,255,255,0.9)" },
  periodBtnText: {
    fontSize: 13,
    fontFamily: 'Urbanist-Bold',
    color: "rgba(255,255,255,0.8)",
  },
  periodBtnTextActive: { color: "#1A2332" },
  quickStatsRow: {
    flexDirection: "row",
    gap: 16,
    marginTop: 12,
    alignItems: "center",
  },
  quickStat: { flexDirection: "row", alignItems: "center", gap: 5 },
  quickStatText: {
    fontSize: 12,
    fontFamily: 'Urbanist-Medium',
    color: "rgba(255,255,255,0.75)",
  },
  analyticsBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    marginLeft: "auto",
  },
  analyticsBtnText: {
    fontSize: 12,
    fontFamily: 'Urbanist-Bold',
    color: "rgba(255,255,255,0.9)",
  },
  tariffInfo: {
    fontSize: 11,
    fontFamily: 'Urbanist-Medium',
    color: "rgba(255,255,255,0.6)",
    marginTop: 6,
  },
  actionRow: { flexDirection: "row", gap: 8, marginTop: 14 },
  actionBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    backgroundColor: "rgba(255,255,255,0.15)",
    borderRadius: 20,
  },
  actionBtnText: {
    fontSize: 12,
    fontFamily: 'Urbanist-Bold',
    color: "rgba(255,255,255,0.9)",
  },

  // Log FAB
  logFab: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 14,
    borderRadius: 14,
    marginBottom: 20,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.2,
    shadowRadius: 6,
    elevation: 5,
  },
  logFabText: { fontSize: 16, fontFamily: 'Poppins-SemiBold', color: "#FFFFFF" },

  // Section
  sectionTitle: { fontSize: 16, fontFamily: 'Poppins-SemiBold', marginBottom: 12 },

  // Meter Cards
  genCardsList: { gap: 12 },
  meterCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 1,
    shadowRadius: 8,
    elevation: 2,
  },
  meterCardHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    marginBottom: 14,
  },
  meterCardName: { fontSize: 16, fontFamily: 'Poppins-SemiBold' },
  meterCardMeta: { fontSize: 12, fontFamily: 'Urbanist-Medium', marginTop: 2 },
  meterStatusBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
  },
  meterStatusDot: { width: 6, height: 6, borderRadius: 3 },
  meterStatusText: { fontSize: 11, fontFamily: 'Urbanist-Bold' },

  // Readings row
  readingsRow: { flexDirection: "row", alignItems: "center", marginBottom: 12 },
  readingItem: { flex: 1, alignItems: "center" },
  readingDivider: { width: 1, height: 40 },
  readingLabel: {
    fontSize: 10,
    fontFamily: 'Urbanist-Bold',
    textTransform: "uppercase",
    letterSpacing: 0.3,
  },
  readingValue: { fontSize: 18, fontFamily: 'Poppins-SemiBold', marginTop: 4 },
  readingUnit: { fontSize: 10, fontFamily: 'Urbanist-Medium' },

  // Cost row
  costRow: { flexDirection: "row", borderRadius: 10, padding: 10 },
  costItem: { flex: 1, alignItems: "center" },
  costLabel: {
    fontSize: 10,
    fontFamily: 'Urbanist-Bold',
    textTransform: "uppercase",
  },
  costValue: { fontSize: 15, fontFamily: 'Poppins-SemiBold', marginTop: 2 },

  // Recent
  recentSection: { marginTop: 24 },
  recentSectionTitle: {
    fontSize: 16,
    fontFamily: 'Poppins-SemiBold',
    marginBottom: 12,
  },
  readingRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  readingRowLeft: { flex: 1 },
  readingGenName: { fontSize: 14, fontFamily: 'Poppins-SemiBold' },
  readingTime: { fontSize: 11, fontFamily: 'Urbanist-Medium', marginTop: 2 },
  readingRowRight: { alignItems: "flex-end" },
  recentReadingValue: { fontSize: 14, fontFamily: 'Poppins-SemiBold' },
  readingSub: { fontSize: 11, fontFamily: 'Urbanist-Medium', marginTop: 2 },

  // Empty
  emptyCard: {
    borderRadius: 16,
    borderWidth: 1,
    borderStyle: "dashed",
    padding: 32,
    alignItems: "center",
    gap: 8,
  },
  emptyText: { fontSize: 15, fontFamily: 'Urbanist-Medium' },
  emptySubtext: { fontSize: 12, fontFamily: 'Urbanist-Regular' },

  // Tariff Modal
  tariffModalContainer: { flex: 1 },
  tariffModalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    padding: 16,
    borderBottomWidth: 1,
  },
  tariffModalTitle: { fontSize: 18, fontFamily: 'Poppins-SemiBold' },
  tariffForm: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    marginBottom: 16,
  },
  tariffFormTitle: {
    fontSize: 16,
    fontFamily: 'Poppins-SemiBold',
    marginBottom: 12,
  },
  tariffFieldLabel: {
    fontSize: 11,
    fontFamily: 'Urbanist-Bold',
    textTransform: "uppercase",
    letterSpacing: 0.5,
    marginBottom: 6,
    marginTop: 10,
  },
  tariffInput: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    fontSize: 15,
    fontFamily: 'Urbanist-Medium',
    marginBottom: 4,
  },
  tariffError: {
    backgroundColor: "rgba(239,68,68,0.08)",
    borderRadius: 10,
    padding: 10,
    marginBottom: 8,
  },
  tariffErrorText: {
    color: isDark ? "#EF4444" : "#DC2626",
    fontSize: 12,
    fontFamily: 'Urbanist-Bold',
  },
  tariffSubmitBtn: {
    borderRadius: 12,
    padding: 14,
    alignItems: "center",
    marginTop: 8,
  },
  tariffSubmitBtnText: {
    color: "#FFF",
    fontSize: 15,
    fontFamily: 'Poppins-SemiBold',
  },
  tariffHistoryTitle: {
    fontSize: 16,
    fontFamily: 'Poppins-SemiBold',
    marginBottom: 12,
  },
  tariffHistoryRow: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 12,
    borderWidth: 1,
    padding: 14,
    marginBottom: 8,
  },
  tariffRateText: { fontSize: 20, fontFamily: 'Poppins-SemiBold' },
  tariffActiveBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
  },
  tariffActiveBadgeText: {
    color: "#FFF",
    fontSize: 10,
    fontFamily: 'Urbanist-Bold',
    textTransform: "uppercase",
  },
  tariffProvider: { fontSize: 12, fontFamily: 'Urbanist-Medium', marginTop: 2 },
  tariffDateRange: {
    fontSize: 11,
    fontFamily: 'Urbanist-Medium',
    marginTop: 4,
  },

  // Calendar modal
  calendarModalContent: {
    width: SCREEN_WIDTH - 48,
    borderRadius: 16,
    overflow: "hidden",
    maxHeight: 460,
  },
  calendarModalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    padding: 16,
    borderBottomWidth: 1,
  },
  calendarModalTitle: { fontSize: 16, fontFamily: 'Poppins-SemiBold' },

  // Meter Config
  meterTypeRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 12,
  },
  meterTypeBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  meterTypeBtnText: {
    fontSize: 12,
    fontFamily: 'Urbanist-Bold',
    color: "#64748B",
  },
  multiplierGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 8,
  },
  multiplierField: { flex: 1, minWidth: "45%" },

  // Bottom Sheet
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.5)",
    justifyContent: "flex-end",
  },
  sheetContent: {
    backgroundColor: "#FFF",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    maxHeight: "90%",
  },
  sheetHeaderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderBottomColor: "#E2E8F0",
  },
  sheetHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 20,
  },
  sheetTitle: { fontSize: 20, fontFamily: 'Poppins-SemiBold' },
  fieldLabel: {
    fontSize: 12,
    fontFamily: 'Urbanist-Bold',
    textTransform: "uppercase",
    letterSpacing: 0.5,
    marginBottom: 6,
    marginTop: 14,
  },
  picker: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
  },
  pickerText: { fontSize: 15, fontFamily: 'Urbanist-Medium' },
  pickerDropdown: {
    borderRadius: 12,
    borderWidth: 1,
    marginTop: 4,
    overflow: "hidden",
  },
  pickerOption: { padding: 12, paddingHorizontal: 16 },
  pickerOptionText: { fontSize: 14, fontFamily: 'Urbanist-Medium' },
  pickerOptionSub: {
    fontSize: 11,
    fontFamily: 'Urbanist-Regular',
    marginTop: 1,
  },
  openingInfo: {
    flexDirection: "row",
    gap: 16,
    padding: 12,
    borderRadius: 10,
    marginTop: 14,
  },
  openingItem: { flex: 1 },
  openingLabel: { fontSize: 11, fontFamily: 'Urbanist-Medium' },
  openingValue: { fontSize: 18, fontFamily: 'Poppins-SemiBold', marginTop: 2 },
  input: {
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    fontSize: 15,
    fontFamily: 'Urbanist-Medium',
  },
  notesInput: { height: 80, textAlignVertical: "top" },
  unitsPreview: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    padding: 12,
    borderRadius: 10,
    marginTop: 14,
  },
  unitsPreviewText: { fontSize: 14, fontFamily: 'Urbanist-Bold' },
  submitBtn: {
    padding: 16,
    borderRadius: 14,
    alignItems: "center",
    marginTop: 20,
  },
  submitBtnText: { fontSize: 16, fontFamily: 'Poppins-SemiBold', color: "#FFFFFF" },
  topNav: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingBottom: 16,
    borderBottomWidth: 1,
    zIndex: 10,
  },
  backCircleBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(15,23,42,0.05)",
    borderWidth: 1,
    borderColor: isDark ? "rgba(255, 255, 255, 0.1)" : "rgba(15,23,42,0.10)",
    justifyContent: "center",
    alignItems: "center",
  },
  headerTitleContainer: {
    flex: 1,
    flexShrink: 1,
    marginLeft: 12,
    marginRight: 8,
    justifyContent: "center",
    overflow: "hidden",
  },
  headerTitleLine1: {
    fontSize: 14,
    fontFamily: 'Urbanist-Bold',
    color: isDark ? "rgba(255, 255, 255, 0.5)" : "#6B7280",
    textTransform: "uppercase",
    letterSpacing: 0.8,
  },
  headerTitleLine2: {
    fontSize: 22,
    fontFamily: 'Poppins-SemiBold',
    color: isDark ? "#FFFFFF" : "#1D1D1F",
    letterSpacing: -0.5,
    marginTop: -2,
  },
  headerCircularBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(15,23,42,0.05)",
    borderWidth: 1,
    borderColor: isDark ? "rgba(255, 255, 255, 0.1)" : "rgba(15,23,42,0.10)",
    justifyContent: "center",
    alignItems: "center",
    marginLeft: 6,
  },
  paramCard: {
    borderRadius: 16,
    padding: 16,
    marginHorizontal: 16,
    marginTop: 16,
    marginBottom: 10,
  },
  paramHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginBottom: 12,
  },
  paramTitle: {
    fontSize: 12,
    fontFamily: 'Urbanist-Bold',
    color: isDark ? "rgba(255, 255, 255, 0.5)" : "#6B7280",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  // ── Tab Strip ────────────────────────────────────────────────────────────────
  tabStripWrapper: {
    marginTop: 4,
    marginBottom: 12,
    paddingHorizontal: 16,
  },
  tabStripScrollContent: {
    flexDirection: 'row',
    gap: 4,
    alignItems: 'stretch',
  },
  tabStripBtn: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(15,23,42,0.04)',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)',
    position: 'relative',
    overflow: 'hidden',
  },
  tabStripBtnActive: {
    backgroundColor: 'rgba(99,102,241,0.18)',
    borderColor: 'rgba(99,102,241,0.45)',
  },
  tabStripBtnInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  tabStripBtnText: {
    fontSize: 13,
    fontFamily: 'Urbanist-Bold',
    color: isDark ? 'rgba(255,255,255,0.45)' : '#6B7280',
    letterSpacing: 0.1,
  },
  tabStripBtnTextActive: {
    color: isDark ? '#FFFFFF' : '#3730A3',
  },
  tabStripBadge: {
    backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.06)',
    borderRadius: 20,
    paddingHorizontal: 7,
    paddingVertical: 2,
    minWidth: 20,
    alignItems: 'center',
  },
  tabStripBadgeActive: {
    backgroundColor: 'rgba(99,102,241,0.35)',
  },
  tabStripBadgeText: {
    fontSize: 11,
    fontFamily: 'Urbanist-Bold',
    color: isDark ? 'rgba(255,255,255,0.4)' : '#6B7280',
  },
  tabStripBadgeTextActive: {
    color: isDark ? '#FFFFFF' : '#3730A3',
  },
  tabStripActiveBar: {
    position: 'absolute',
    bottom: 0,
    left: 8,
    right: 8,
    height: 2.5,
    borderRadius: 2,
    backgroundColor: 'rgba(99,102,241,0.9)',
  },
  // ── Param Selector (kept for other uses) ────────────────────────────────────
  oilUsedRow: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 8,
  },
  oilUsedLabel: {
    fontSize: 14,
    fontFamily: 'Urbanist-Medium',
    color: isDark ? "rgba(255, 255, 255, 0.5)" : "#6B7280",
  },
  oilUsedValue: {
    fontSize: 14,
    fontFamily: 'Urbanist-Bold',
    color: isDark ? "#FFFFFF" : "#1D1D1F",
    marginLeft: 8,
  },
  liveRankRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 4,
  },
  liveRankText: {
    fontSize: 13,
    fontFamily: 'Urbanist-Medium',
    color: isDark ? "#FBBF24" : "#B45309",
  },
  genCardFuel: {
    marginTop: 14,
    marginBottom: 14,
  },
  genCardFuelHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  genCardFuelLabel: {
    fontSize: 12,
    fontFamily: 'Urbanist-Bold',
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  gaugeTrack: {},
  gaugeLabel: {},
  genCardFooter: {
    flexDirection: "row",
    alignItems: "center",
    borderTopWidth: 1,
    borderColor: isDark ? "rgba(255, 255, 255, 0.05)" : "rgba(15,23,42,0.08)",
    paddingTop: 12,
    marginTop: 4,
  },
  genCardFooterItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  genCardFooterText: {
    fontSize: 12,
  },
  bottomNav: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingTop: 12,
    borderTopWidth: 1,
  },
  navItem: {
    alignItems: "center",
    justifyContent: "center",
    width: 60,
  },
  navItemCenter: {
    alignItems: "center",
    justifyContent: "center",
    width: 60,
  },
  navIconWrapper: {
    width: 44,
    height: 32,
    borderRadius: 16,
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 4,
  },
  centerFab: {
    width: 56,
    height: 56,
    borderRadius: 28,
    justifyContent: "center",
    alignItems: "center",
    shadowColor: "#3B82F6",
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.3,
    shadowRadius: 12,
    elevation: 8,
  },
  navText: {
    fontFamily: 'Urbanist-Bold', fontSize: 10,
    letterSpacing: 0.5,
  },

  // History modal
  historyModalContainer: { flex: 1 },
  historyModalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    padding: 20,
    paddingTop: Math.max(60, 20),
    borderBottomWidth: 1,
  },
  historyModalTitle: { fontSize: 20, fontFamily: 'Poppins-SemiBold' },
  historyRow: {
    flexDirection: "row",
    alignItems: "center",
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 8,
    gap: 8,
  },
  historyRowLeft: { flex: 1 },
  historyRowName: { fontSize: 14, fontFamily: 'Poppins-SemiBold', marginBottom: 2 },
  historyRowDate: { fontSize: 11, fontFamily: 'Urbanist-Medium' },
  historyRowNotes: {
    fontSize: 11,
    fontFamily: 'Urbanist-Regular',
    marginTop: 2,
  },
  historyRowRight: { alignItems: "flex-end" },
  historyRowUnits: { fontSize: 15, fontFamily: 'Poppins-SemiBold' },
  historyRowClosing: {
    fontSize: 11,
    fontFamily: 'Urbanist-Medium',
    marginTop: 2,
  },
  viewHistoryBtn: {
    alignItems: "center",
    paddingVertical: 12,
    marginTop: 4,
  },
  viewHistoryBtnText: {
    fontSize: 13,
    fontFamily: 'Poppins-SemiBold',
  },
  recentReadingsBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderRadius: 14,
    borderWidth: 1,
    marginTop: 16,
  },
  recentReadingsBtnLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  recentReadingsBtnText: {
    fontSize: 14,
    fontFamily: 'Poppins-SemiBold',
  },
  recentReadingsBtnBadge: {
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 2,
    minWidth: 28,
    alignItems: "center",
    marginRight: 4,
  },
  recentReadingsBtnBadgeText: {
    fontSize: 12,
    fontFamily: 'Poppins-SemiBold',
  },

  // Custom Date Picker
  customDatePickerContainer: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    marginTop: 12,
  },
  customDateHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
  },
  customDateNavBtn: {
    padding: 6,
  },
  customDateTitle: {
    fontSize: 16,
    fontFamily: 'Poppins-SemiBold',
  },
  customDateGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
  },
  customDateCell: {
    width: "14.28%",
    aspectRatio: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  customDateDayLabel: {
    fontSize: 11,
    fontFamily: 'Urbanist-Bold',
  },
  customDateDayBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    justifyContent: "center",
    alignItems: "center",
  },
  customDateDayText: {
    fontSize: 14,
    fontFamily: 'Urbanist-Bold',
  },

  // History modal styles
  historyModalSub: {
    fontSize: 13,
    fontFamily: 'Urbanist-Medium',
    marginTop: 2,
  },
  historyCloseBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: isDark ? "rgba(255,255,255,0.06)" : "rgba(15,23,42,0.05)",
    justifyContent: "center",
    alignItems: "center",
  },
  timelineDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    marginTop: 14,
  },
  timelineLine: {
    width: 2,
    flex: 1,
    marginTop: 4,
    marginBottom: 4,
  },
  historyCard: {
    flex: 1,
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
    marginLeft: 10,
    marginBottom: 10,
    overflow: "hidden",
  },
});
const STYLES = { dark: makeStyles(true), light: makeStyles(false) };

export { TariffModal, MeterConfigModal };
