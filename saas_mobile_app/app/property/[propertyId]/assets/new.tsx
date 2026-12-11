import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  Alert,
  Switch,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { useTheme } from '@/context';
import { useServerQuery } from '@/hooks/useServerQuery';
import { haptics } from '@/lib/haptics';
import { useAuth } from '@/hooks/useAuth';
import { toast } from '@/lib/toast';
import { EmptyState } from '@/components/ui/StateViews';
import { assetService, assetCaps, AssetCategory } from '@/services/assetService';
import { DateField, SelectField } from '@/components/ops/Select';

/**
 * Register Equipment / Edit Asset — port of web AssetFormModal. With an
 * `assetId` param the screen edits that asset (PATCH /api/assets/[id]; the
 * asset code is fixed once registered, as on web). Name and Category are
 * required, as on web. Managers only (server: canManage).
 */
export default function NewAssetScreen() {
  const { colors, isDark } = useTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const params = useLocalSearchParams<{ propertyId: string; assetId?: string }>();
  const propertyId = params.propertyId as string;
  const editId = params.assetId ? String(params.assetId) : '';
  const isEdit = !!editId;
  const { membership } = useAuth();
  const { canManage } = assetCaps(membership);

  const [name, setName] = useState('');
  const [assetCode, setAssetCode] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('');
  const [make, setMake] = useState('');
  const [model, setModel] = useState('');
  const [serialNumber, setSerialNumber] = useState('');
  const [floor, setFloor] = useState('');
  const [location, setLocation] = useState('');
  const [installationDate, setInstallationDate] = useState(
    new Date().toISOString().split('T')[0]
  );
  const [purchaseCost, setPurchaseCost] = useState('');
  // web: blank = the category's default lifecycle
  const [lifecycleYears, setLifecycleYears] = useState('');
  const [warrantyEnd, setWarrantyEnd] = useState('');
  const [amcRequired, setAmcRequired] = useState(false);
  const [assetType, setAssetType] = useState('');
  const [vendorName, setVendorName] = useState('');
  const [warrantyStart, setWarrantyStart] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);

  // Edit mode: load the asset (shares the detail screen's cache entry) and prefill once.
  const { data: editData } = useServerQuery(['assets', 'detail', editId], () => assetService.get(editId), {
    enabled: isEdit,
  });
  const prefilled = useRef(false);
  useEffect(() => {
    const a = editData?.asset;
    if (!a || prefilled.current) return;
    prefilled.current = true;
    setName(a.name);
    setAssetCode(a.asset_code);
    setSelectedCategoryId(a.category_id || '');
    setAssetType(a.asset_type || '');
    setMake(a.make || '');
    setModel(a.model || '');
    setSerialNumber(a.serial_number || '');
    setFloor(a.floor || '');
    setLocation(a.location || '');
    setInstallationDate(a.installation_date || '');
    setPurchaseCost(a.purchase_cost != null ? String(a.purchase_cost) : '');
    setVendorName(a.vendor_name || '');
    setLifecycleYears(a.lifecycle_years != null ? String(a.lifecycle_years) : '');
    setWarrantyStart(a.warranty_start || '');
    setWarrantyEnd(a.warranty_end || '');
    setAmcRequired(!!a.amc_required);
    setNotes(a.notes || '');
  }, [editData]);

  // Fetch categories
  const categoriesKey = ['assets', 'categories'] as const;
  const { data: catData } = useServerQuery(categoriesKey, () => assetService.getCategories());
  const categories: AssetCategory[] = catData?.categories || [];

  const handleSubmit = async () => {
    if (submittingRef.current) return;
    // web AssetFormModal: Asset Name and Category are required
    if (!name.trim() || !selectedCategoryId) {
      Alert.alert('Missing details', 'Asset Name and Category are required.');
      return;
    }

    submittingRef.current = true;
    try {
      setSubmitting(true);
      haptics.tap();

      const costNum = parseFloat(purchaseCost.trim());
      const lifeNum = parseInt(lifecycleYears.trim(), 10);

      if (isEdit) {
        // Same payload as web's edit (empty → null; the server keeps only editable fields).
        await assetService.update(editId, {
          name: name.trim(),
          category_id: selectedCategoryId,
          asset_type: assetType.trim() || null,
          make: make.trim() || null,
          model: model.trim() || null,
          serial_number: serialNumber.trim() || null,
          floor: floor.trim() || null,
          location: location.trim() || null,
          installation_date: installationDate.trim() || null,
          purchase_cost: purchaseCost.trim() && !isNaN(costNum) ? costNum : null,
          vendor_name: vendorName.trim() || null,
          lifecycle_years: lifecycleYears.trim() && !isNaN(lifeNum) ? lifeNum : null,
          warranty_start: warrantyStart.trim() || null,
          warranty_end: warrantyEnd.trim() || null,
          amc_required: amcRequired,
          notes: notes.trim() || null,
        });
        await queryClient.invalidateQueries({ queryKey: ['assets'] });
        toast.success('Asset updated');
        router.back();
        return;
      }

      const { asset } = await assetService.create({
        property_id: propertyId,
        category_id: selectedCategoryId || undefined,
        name: name.trim(),
        asset_code: assetCode.trim() || undefined,
        asset_type: assetType.trim() || undefined,
        make: make.trim() || undefined,
        model: model.trim() || undefined,
        serial_number: serialNumber.trim() || undefined,
        floor: floor.trim() || undefined,
        location: location.trim() || undefined,
        installation_date: installationDate || undefined,
        purchase_cost: !isNaN(costNum) && costNum > 0 ? costNum : undefined,
        vendor_name: vendorName.trim() || undefined,
        lifecycle_years: !isNaN(lifeNum) && lifeNum > 0 ? lifeNum : undefined,
        warranty_start: warrantyStart.trim() || undefined,
        warranty_end: warrantyEnd.trim() || undefined,
        amc_required: amcRequired,
        notes: notes.trim() || undefined,
      });

      await queryClient.invalidateQueries({ queryKey: ['assets'] });
      haptics.success();

      Alert.alert(
        'Asset Registered',
        `${asset.name} registered successfully with code ${asset.asset_code}.`,
        [
          {
            text: 'View Equipment',
            onPress: () => {
              router.replace({
                pathname: '/property/[propertyId]/assets/[id]',
                params: { propertyId, id: asset.id },
              } as any);
            },
          },
        ]
      );
    } catch (err) {
      toast.fromError(err, isEdit ? "Couldn't save the asset." : "Couldn't register the asset.");
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  if (!canManage) {
    return (
      <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.background }]}>
        <EmptyState
          icon="lock-closed-outline"
          title="Not available"
          message={isEdit ? 'You cannot edit assets.' : 'You cannot add assets.'}
          actionLabel="Go back"
          onAction={() => router.back()}
        />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView
      style={[styles.safeArea, { backgroundColor: colors.background }]}
      edges={['top', 'bottom', 'left', 'right']}
    >
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => router.back()}
          style={[
            styles.iconBtn,
            { backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)' },
          ]}
        >
          <Ionicons name="close" size={20} color={colors.textPrimary} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>
          {isEdit ? 'Edit Asset' : 'Register Equipment'}
        </Text>
        <View style={{ width: 36 }} />
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {/* Core Info */}
        <View
          style={[
            styles.formCard,
            {
              backgroundColor: isDark ? colors.surface : '#FFFFFF',
              borderColor: isDark ? colors.border : '#E5E7EB',
            },
          ]}
        >
          <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>Equipment Information</Text>

          <View style={styles.inputGroup}>
            <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>
              Asset Name <Text style={{ color: '#EF4444' }}>*</Text>
            </Text>
            <TextInput
              placeholder="e.g. 500kVA Cummins DG Set 1, BlueStar Chiller 2"
              placeholderTextColor={colors.textSecondary}
              value={name}
              onChangeText={setName}
              style={[
                styles.input,
                {
                  color: colors.textPrimary,
                  backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : '#F9FAFB',
                  borderColor: isDark ? colors.border : '#E5E7EB',
                },
              ]}
            />
          </View>

          {/* Category Chips */}
          <View style={styles.inputGroup}>
            <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>
              Asset Category <Text style={{ color: '#EF4444' }}>*</Text>
            </Text>
            {/* Dropdown, not a sideways chip row: the row hid most categories off-screen (2026-11-21). */}
            <SelectField
              title="Asset category"
              placeholder={categories.length ? 'Pick a category' : 'Loading categories…'}
              value={selectedCategoryId ?? ''}
              onChange={(v) => setSelectedCategoryId(v)}
              options={categories.map((c) => ({ value: c.id, label: c.name, sub: c.default_lifecycle_years ? `Life about ${c.default_lifecycle_years} yrs` : undefined }))}
              style={{ marginBottom: 0 }}
            />
          </View>

          <View style={styles.inputGroup}>
            <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>
              {isEdit ? 'Asset Code' : 'Asset Code (leave blank to auto-generate)'}
            </Text>
            <TextInput
              placeholder="e.g. DG-001, HVAC-CH-02"
              placeholderTextColor={colors.textSecondary}
              value={assetCode}
              onChangeText={setAssetCode}
              editable={!isEdit}
              autoCapitalize="characters"
              style={[
                styles.input,
                {
                  color: isEdit ? colors.textSecondary : colors.textPrimary,
                  backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : '#F9FAFB',
                  borderColor: isDark ? colors.border : '#E5E7EB',
                },
              ]}
            />
          </View>

          <View style={styles.inputGroup}>
            <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>Type / Capacity</Text>
            <TextInput
              placeholder="e.g. Split AC 1.5 TR"
              placeholderTextColor={colors.textSecondary}
              value={assetType}
              onChangeText={setAssetType}
              style={[
                styles.input,
                {
                  color: colors.textPrimary,
                  backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : '#F9FAFB',
                  borderColor: isDark ? colors.border : '#E5E7EB',
                },
              ]}
            />
          </View>
        </View>

        {/* Technical Specs */}
        <View
          style={[
            styles.formCard,
            {
              backgroundColor: isDark ? colors.surface : '#FFFFFF',
              borderColor: isDark ? colors.border : '#E5E7EB',
            },
          ]}
        >
          <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>Technical Specs & Location</Text>

          <View style={styles.rowInputs}>
            <View style={[styles.inputGroup, { flex: 1 }]}>
              <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>Make / Brand</Text>
              <TextInput
                placeholder="e.g. Cummins, Daikin"
                placeholderTextColor={colors.textSecondary}
                value={make}
                onChangeText={setMake}
                style={[
                  styles.input,
                  {
                    color: colors.textPrimary,
                    backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : '#F9FAFB',
                    borderColor: isDark ? colors.border : '#E5E7EB',
                  },
                ]}
              />
            </View>

            <View style={[styles.inputGroup, { flex: 1 }]}>
              <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>Model</Text>
              <TextInput
                placeholder="e.g. QSK19-G4"
                placeholderTextColor={colors.textSecondary}
                value={model}
                onChangeText={setModel}
                style={[
                  styles.input,
                  {
                    color: colors.textPrimary,
                    backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : '#F9FAFB',
                    borderColor: isDark ? colors.border : '#E5E7EB',
                  },
                ]}
              />
            </View>
          </View>

          <View style={styles.inputGroup}>
            <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>Serial Number</Text>
            <TextInput
              placeholder="e.g. SN-9847291038"
              placeholderTextColor={colors.textSecondary}
              value={serialNumber}
              onChangeText={setSerialNumber}
              style={[
                styles.input,
                {
                  color: colors.textPrimary,
                  backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : '#F9FAFB',
                  borderColor: isDark ? colors.border : '#E5E7EB',
                },
              ]}
            />
          </View>

          <View style={styles.rowInputs}>
            <View style={[styles.inputGroup, { flex: 1 }]}>
              <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>Floor / Level</Text>
              <TextInput
                placeholder="e.g. Basement 1, Terrace"
                placeholderTextColor={colors.textSecondary}
                value={floor}
                onChangeText={setFloor}
                style={[
                  styles.input,
                  {
                    color: colors.textPrimary,
                    backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : '#F9FAFB',
                    borderColor: isDark ? colors.border : '#E5E7EB',
                  },
                ]}
              />
            </View>

            <View style={[styles.inputGroup, { flex: 1 }]}>
              <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>Location / Room</Text>
              <TextInput
                placeholder="e.g. DG Room, AHU 3"
                placeholderTextColor={colors.textSecondary}
                value={location}
                onChangeText={setLocation}
                style={[
                  styles.input,
                  {
                    color: colors.textPrimary,
                    backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : '#F9FAFB',
                    borderColor: isDark ? colors.border : '#E5E7EB',
                  },
                ]}
              />
            </View>
          </View>
        </View>

        {/* Lifecycle & Warranty */}
        <View
          style={[
            styles.formCard,
            {
              backgroundColor: isDark ? colors.surface : '#FFFFFF',
              borderColor: isDark ? colors.border : '#E5E7EB',
            },
          ]}
        >
          <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>Lifecycle & Warranty</Text>

          <View style={styles.rowInputs}>
            <View style={[styles.inputGroup, { flex: 1 }]}>
              <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>Installation Date</Text>
              <DateField value={installationDate} onChange={setInstallationDate} style={{ marginBottom: 0 }} />
            </View>

            <View style={[styles.inputGroup, { flex: 1 }]}>
              <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>Expected Life (Years)</Text>
              <TextInput
                placeholder="Category default"
                placeholderTextColor={colors.textSecondary}
                value={lifecycleYears}
                onChangeText={setLifecycleYears}
                keyboardType="numeric"
                style={[
                  styles.input,
                  {
                    color: colors.textPrimary,
                    backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : '#F9FAFB',
                    borderColor: isDark ? colors.border : '#E5E7EB',
                  },
                ]}
              />
            </View>
          </View>

          <View style={styles.rowInputs}>
            <View style={[styles.inputGroup, { flex: 1 }]}>
              <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>Warranty Start</Text>
              <DateField value={warrantyStart} onChange={setWarrantyStart} style={{ marginBottom: 0 }} />
            </View>

            <View style={[styles.inputGroup, { flex: 1 }]}>
              <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>Warranty End Date</Text>
              <DateField value={warrantyEnd} onChange={setWarrantyEnd} style={{ marginBottom: 0 }} />
            </View>
          </View>

          <View style={styles.rowInputs}>
            <View style={[styles.inputGroup, { flex: 1 }]}>
              <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>Vendor</Text>
              <TextInput
                placeholder="Supplier / installer"
                placeholderTextColor={colors.textSecondary}
                value={vendorName}
                onChangeText={setVendorName}
                style={[
                  styles.input,
                  {
                    color: colors.textPrimary,
                    backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : '#F9FAFB',
                    borderColor: isDark ? colors.border : '#E5E7EB',
                  },
                ]}
              />
            </View>

            <View style={[styles.inputGroup, { flex: 1 }]}>
              <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>Purchase Cost (₹)</Text>
              <TextInput
                placeholder="Optional"
                placeholderTextColor={colors.textSecondary}
                value={purchaseCost}
                onChangeText={setPurchaseCost}
                keyboardType="numeric"
                style={[
                  styles.input,
                  {
                    color: colors.textPrimary,
                    backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : '#F9FAFB',
                    borderColor: isDark ? colors.border : '#E5E7EB',
                  },
                ]}
              />
            </View>
          </View>

          <View style={styles.switchRow}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.switchTitle, { color: colors.textPrimary }]}>Requires AMC Contract</Text>
              <Text style={[styles.switchSub, { color: colors.textSecondary }]}>
                Alert if annual maintenance contract is missing
              </Text>
            </View>
            <Switch
              value={amcRequired}
              onValueChange={setAmcRequired}
              trackColor={{ false: '#767577', true: colors.primary }}
            />
          </View>

          <View style={styles.inputGroup}>
            <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>Notes</Text>
            <TextInput
              placeholder="Optional"
              placeholderTextColor={colors.textSecondary}
              value={notes}
              onChangeText={setNotes}
              multiline
              numberOfLines={3}
              textAlignVertical="top"
              style={[
                styles.input,
                {
                  minHeight: 72,
                  color: colors.textPrimary,
                  backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : '#F9FAFB',
                  borderColor: isDark ? colors.border : '#E5E7EB',
                },
              ]}
            />
          </View>
        </View>

        {/* Submit Button */}
        <TouchableOpacity
          onPress={handleSubmit}
          disabled={submitting}
          style={[styles.submitButton, { backgroundColor: colors.primary }]}
        >
          {submitting ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <>
              <Ionicons name="checkmark-circle-outline" size={18} color="#FFFFFF" />
              <Text style={styles.submitButtonText}>{isEdit ? 'Save Changes' : 'Register Equipment'}</Text>
            </>
          )}
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontFamily: 'Urbanist-Bold', fontSize: 17,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingBottom: 40,
    gap: 14,
  },
  formCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 16,
    gap: 14,
  },
  sectionTitle: {
    fontFamily: 'Urbanist-Bold', fontSize: 15,
  },
  inputGroup: {
    gap: 6,
  },
  rowInputs: {
    flexDirection: 'row',
    gap: 12,
  },
  inputLabel: {
    fontFamily: 'Urbanist-Medium', fontSize: 12,
  },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontFamily: 'Urbanist-Regular', fontSize: 14,
  },
  catChips: {
    gap: 8,
    paddingVertical: 2,
  },
  catChip: {
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  catChipText: {
    fontFamily: 'Urbanist-Medium', fontSize: 12,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 6,
  },
  switchTitle: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 14,
  },
  switchSub: {
    fontFamily: 'Urbanist-Regular', fontSize: 11,
    marginTop: 2,
  },
  submitButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    borderRadius: 12,
    gap: 8,
    marginTop: 4,
  },
  submitButtonText: {
    fontFamily: 'Urbanist-Bold', fontSize: 15,
    color: '#FFFFFF',
  },
});
