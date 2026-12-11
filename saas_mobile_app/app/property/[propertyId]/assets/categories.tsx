/**
 * Asset categories — port of web AssetCategoriesPanel: the org's categories
 * (org rows override the platform defaults), add an org category, remove an
 * org category (platform defaults are locked). Managers only for add/remove;
 * the server enforces the same rules (POST/DELETE /api/assets/categories).
 */

import React, { useRef, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, TextInput, Switch, Alert, ScrollView, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { useTheme } from '@/context';
import { useAuth } from '@/hooks/useAuth';
import { useServerQuery } from '@/hooks/useServerQuery';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { ErrorState, LoadingState } from '@/components/ui/StateViews';
import AppSheet from '@/components/ui/AppSheet';
import IconButton from '@/components/ui/IconButton';
import { haptics } from '@/lib/haptics';
import { toast } from '@/lib/toast';
import { assetService, assetCaps, type AssetCategory } from '@/services/assetService';

const SWATCHES = ['#708F96', '#0EA5E9', '#F59E0B', '#EF4444', '#7C3AED', '#2563EB', '#10B981', '#6366F1', '#A16207', '#EA580C'];

export default function AssetCategoriesScreen() {
  const { colors, isDark } = useTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { membership } = useAuth();
  const { canManage } = assetCaps(membership);

  const { data, isLoading, isError, error, refetch } = useServerQuery(['assets', 'categories'], () =>
    assetService.getCategories()
  );
  const categories: AssetCategory[] = data?.categories || [];
  const { refreshing, onRefresh } = usePullToRefresh(refetch);

  const [showAdd, setShowAdd] = useState(false);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [color, setColor] = useState(SWATCHES[0]);
  const [lifecycle, setLifecycle] = useState('5');
  const [amcDefault, setAmcDefault] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  const resetForm = () => {
    setName('');
    setCode('');
    setColor(SWATCHES[0]);
    setLifecycle('5');
    setAmcDefault(false);
  };

  const handleAdd = async () => {
    if (savingRef.current) return;
    if (!name.trim() || !code.trim()) {
      toast.warning('Name and code are required');
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      await assetService.createCategory({
        name: name.trim(),
        code: code.trim(),
        color,
        default_lifecycle_years: Number(lifecycle) || 5,
        amc_required_by_default: amcDefault,
      });
      toast.success('Category added');
      resetForm();
      setShowAdd(false);
      await queryClient.invalidateQueries({ queryKey: ['assets'] });
    } catch (err) {
      toast.fromError(err, "Couldn't add the category.");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleRemove = (c: AssetCategory) => {
    Alert.alert('Remove category', `Remove "${c.name}"? Existing assets keep it until reassigned.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          try {
            await assetService.removeCategory(c.id);
            toast.success('Category removed');
            await queryClient.invalidateQueries({ queryKey: ['assets'] });
          } catch (err) {
            toast.fromError(err, "Couldn't remove the category.");
          }
        },
      },
    ]);
  };

  const cardStyle = { backgroundColor: isDark ? colors.surface : '#FFFFFF', borderColor: isDark ? colors.border : '#E5E7EB' };
  const inputStyle = [
    styles.input,
    {
      color: colors.textPrimary,
      backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : '#F9FAFB',
      borderColor: isDark ? colors.border : '#E5E7EB',
    },
  ];

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>
      <View style={styles.header}>
        <IconButton accessibilityLabel="Back" icon="arrow-back" onPress={() => router.back()} color={colors.textPrimary} />
        <View style={styles.headerTextWrap}>
          <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>Asset Categories</Text>
          <Text style={[styles.headerSub, { color: colors.textSecondary }]}>Drive labels, import and filters</Text>
        </View>
        {canManage && (
          <TouchableOpacity
            onPress={() => {
              haptics.select();
              setShowAdd(true);
            }}
            style={[styles.addBtn, { backgroundColor: colors.primary }]}
            accessibilityRole="button"
          >
            <Ionicons name="add" size={18} color="#FFFFFF" />
            <Text style={styles.addBtnText}>Add</Text>
          </TouchableOpacity>
        )}
      </View>

      {isLoading && !data ? (
        <LoadingState variant="list" />
      ) : isError && !data ? (
        <ErrorState error={error instanceof Error ? error.message : 'Could not load categories'} onRetry={refetch} />
      ) : (
        <ScrollView
          contentContainerStyle={styles.content}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />}
        >
          <Text style={[styles.intro, { color: colors.textSecondary }]}>
            Categories drive the QR label, the import template, and floor/usage filters — HVAC, IT, laptops, whatever
            this org tags.
          </Text>
          <View style={[styles.listCard, cardStyle]}>
            {categories.map((c, i) => (
              <View
                key={c.id}
                style={[styles.row, i > 0 && { borderTopWidth: 1, borderTopColor: isDark ? colors.border : '#F1F5F9' }]}
              >
                <View style={[styles.dot, { backgroundColor: c.color || '#708F96' }]} />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.rowTitle, { color: colors.textPrimary }]}>{c.name}</Text>
                  <Text style={[styles.rowSub, { color: colors.textSecondary }]}>
                    {c.code} · {c.default_lifecycle_years || 5}-year default lifecycle
                    {c.amc_required_by_default ? ' · AMC by default' : ''}
                  </Text>
                </View>
                {c.organization_id === null || c.organization_id === undefined ? (
                  <Ionicons
                    name="lock-closed-outline"
                    size={16}
                    color={colors.textSecondary}
                    accessibilityLabel="Platform default — cannot be removed"
                  />
                ) : (
                  canManage && (
                    <IconButton
                      accessibilityLabel={`Remove ${c.name}`}
                      icon="trash-outline"
                      size={18}
                      color="#EF4444"
                      onPress={() => handleRemove(c)}
                    />
                  )
                )}
              </View>
            ))}
            {categories.length === 0 && (
              <Text style={[styles.rowSub, { color: colors.textSecondary, padding: 16 }]}>No categories yet</Text>
            )}
          </View>
        </ScrollView>
      )}

      <AppSheet
        visible={showAdd}
        onClose={() => setShowAdd(false)}
        title="Add category"
        footer={
          <TouchableOpacity
            onPress={handleAdd}
            disabled={saving}
            style={[styles.saveBtn, { backgroundColor: colors.primary, opacity: saving ? 0.5 : 1 }]}
          >
            <Text style={styles.saveBtnText}>{saving ? 'Saving…' : 'Add Category'}</Text>
          </TouchableOpacity>
        }
      >
        <View style={{ gap: 12 }}>
          <TextInput
            placeholder="Name (e.g. Laptops)"
            placeholderTextColor={colors.textSecondary}
            value={name}
            onChangeText={setName}
            style={inputStyle}
          />
          <TextInput
            placeholder="Code (e.g. IT)"
            placeholderTextColor={colors.textSecondary}
            value={code}
            onChangeText={(t) => setCode(t.toUpperCase())}
            autoCapitalize="characters"
            style={inputStyle}
          />
          <TextInput
            placeholder="Default lifecycle (years)"
            placeholderTextColor={colors.textSecondary}
            value={lifecycle}
            onChangeText={setLifecycle}
            keyboardType="numeric"
            style={inputStyle}
          />
          <View style={styles.switchRow}>
            <Text style={[styles.rowTitle, { color: colors.textPrimary, flex: 1 }]}>AMC required by default</Text>
            <Switch value={amcDefault} onValueChange={setAmcDefault} trackColor={{ false: '#767577', true: colors.primary }} />
          </View>
          <View style={styles.swatches}>
            {SWATCHES.map((s) => (
              <TouchableOpacity
                key={s}
                onPress={() => {
                  haptics.select();
                  setColor(s);
                }}
                accessibilityLabel={`Colour ${s}`}
                style={[
                  styles.swatch,
                  { backgroundColor: s },
                  color === s && { borderWidth: 3, borderColor: isDark ? '#FFFFFF' : '#94A3B8' },
                ]}
              />
            ))}
          </View>
        </View>
      </AppSheet>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8 },
  headerTextWrap: { flex: 1, marginLeft: 4 },
  headerTitle: { fontFamily: 'Poppins-SemiBold', fontSize: 18, letterSpacing: -0.3 },
  headerSub: { fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 1 },
  addBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 18 },
  addBtnText: { color: '#FFFFFF', fontFamily: 'Urbanist-SemiBold', fontSize: 13 },
  content: { padding: 16, gap: 12, paddingBottom: 40 },
  intro: { fontFamily: 'Urbanist-Regular', fontSize: 13, lineHeight: 19 },
  listCard: { borderRadius: 14, borderWidth: 1, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 10, minHeight: 56 },
  dot: { width: 12, height: 12, borderRadius: 6 },
  rowTitle: { fontFamily: 'Urbanist-SemiBold', fontSize: 14 },
  rowSub: { fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 2 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontFamily: 'Urbanist-Regular', fontSize: 14 },
  switchRow: { flexDirection: 'row', alignItems: 'center' },
  swatches: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  swatch: { width: 30, height: 30, borderRadius: 15 },
  saveBtn: { alignItems: 'center', justifyContent: 'center', paddingVertical: 14, borderRadius: 14 },
  saveBtnText: { color: '#FFFFFF', fontFamily: 'Urbanist-Bold', fontSize: 15 },
});
