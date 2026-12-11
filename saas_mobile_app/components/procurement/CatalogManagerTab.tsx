// @ts-nocheck
/**
 * Manage Items Master — port of web CatalogManagerTable (ProcurementCatalogModal in management
 * mode) with its "Add Item" and "Upload Excel" actions, plus a bulk-add form (catalog/bulk).
 *
 * - Standard / Legacy sections, search (name, brand, category, code, notes, property name),
 *   category and property filters, list grouped by category in Sr. No. order.
 *   "More filters" (web column filters): Sr. No. ("12" or a range "10-25"), rate min / max
 *   (only when prices are visible) and the number of assigned properties (=, >=, <=).
 * - canManage: tap to edit (all template fields, photo, properties, Legacy/Standard, remove),
 *   long-press to multi-select and assign properties / make universal (web bulk actions).
 * - !canManage: read-only list.
 *
 * Renders inside a tab body: owns its SectionList with pull-to-refresh.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, SectionList, RefreshControl, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { friendlyError } from '@/lib/errors';
import { LoadingState } from '@/components/ui/StateViews';
import { Image } from 'expo-image';
import { resolveStorageUrl } from '@/lib/storageUrl';
import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { useServerQuery } from '@/hooks/useServerQuery';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { Chip, Btn, Banner, usePalette, ui, ACCENT, WARN, INFO, toneText } from './CatalogUi';
import CatalogItemFormSheet from './CatalogItemFormSheet';
import CatalogBulkAddSheet from './CatalogBulkAddSheet';
import CatalogTemplateImportSheet from './CatalogTemplateImportSheet';
import CatalogPropertyPicker from './CatalogPropertyPicker';
import {
  CATALOG_CATEGORIES,
  fetchCatalog,
  fetchOrgProperties,
  updateCatalogItem,
  priceOf,
  type CatalogItem,
  type PropertyOption,
} from '@/services/procurementCatalogService';

interface Props {
  organizationId: string;
  propertyId: string;
  canManage: boolean;
}

const UNCATEGORIZED = '__uncategorized__';

export default function CatalogManagerTab({ organizationId, propertyId, canManage }: Props) {
  const p = usePalette();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  // Action (save / assign) failures; load failures come from the query below.
  const [actionError, setActionError] = useState('');
  // The query error object the user closed; a new failure is a new object and shows again.
  const [dismissedError, setDismissedError] = useState<Error | null>(null);
  const [notice, setNotice] = useState('');

  const [section, setSection] = useState<'standard' | 'legacy'>('standard');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [propFilter, setPropFilter] = useState('all'); // all | universal | specific_only | this
  // Web CatalogManagerTable column filters.
  const [showMore, setShowMore] = useState(false);
  const [srNo, setSrNo] = useState('');
  const [minPrice, setMinPrice] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [countOp, setCountOp] = useState<'any' | 'exact' | 'gte' | 'lte'>('any');
  const [countValue, setCountValue] = useState('');

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<CatalogItem | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const [assigning, setAssigning] = useState(false);

  const catalogRoot = ['procurement', organizationId, 'catalog'];
  const catalogKey = [...catalogRoot, propertyId ?? 'all'];
  // organizationId undefined -> useServerQuery leaves the query disabled (old code returned early).
  const catalogQuery = useServerQuery<CatalogItem[]>(
    catalogKey,
    async () => {
      const catRes = await fetchCatalog(organizationId, propertyId);
      if (catRes.error) throw new Error(catRes.error);
      return Array.isArray(catRes.data) ? catRes.data : [];
    },
    { enabled: !!organizationId }
  );
  // Same key and fetcher as FeedbackTab's property chips, so they share one cache entry.
  const propertiesQuery = useServerQuery<PropertyOption[]>(
    ['procurement', organizationId ?? '', 'org-properties'],
    () => fetchOrgProperties(organizationId).catch(() => []),
    { enabled: !!organizationId }
  );
  const items = catalogQuery.data ?? [];
  const properties = propertiesQuery.data ?? [];
  const loading = catalogQuery.isLoading;
  const refetchAll = () => Promise.all([catalogQuery.refetch(), propertiesQuery.refetch()]);
  const { refreshing, onRefresh } = usePullToRefresh(refetchAll);
  const queryError = catalogQuery.error && catalogQuery.error !== dismissedError ? friendlyError(catalogQuery.error, 'Could not load the catalog.') : '';
  const error = actionError || queryError;
  const setError = (msg: string) => {
    setActionError(msg);
    if (!msg && catalogQuery.error) setDismissedError(catalogQuery.error);
  };

  // Local cache edit (kept from the old setItems updates), then a background refetch of every
  // catalog scope for this org so other property views pick the change up too.
  const setItems = (updater: (prev: CatalogItem[]) => CatalogItem[]) =>
    queryClient.setQueryData<CatalogItem[]>(catalogKey, (prev) => updater(prev || []));
  const invalidateCatalog = () => queryClient.invalidateQueries({ queryKey: catalogRoot });

  const showPrice = useMemo(() => items.some((i) => i.estimated_price !== null && i.estimated_price !== undefined), [items]);

  const propertyName = useMemo(() => {
    const m: Record<string, string> = {};
    properties.forEach((pr) => (m[pr.id] = pr.name));
    return m;
  }, [properties]);

  const counts = useMemo(
    () => ({
      standard: items.filter((i) => (i.lifecycle || 'standard') === 'standard').length,
      legacy: items.filter((i) => i.lifecycle === 'legacy').length,
    }),
    [items]
  );

  useEffect(() => {
    if (section === 'legacy' && counts.legacy === 0 && counts.standard > 0) setSection('standard');
  }, [counts.legacy, counts.standard, section]);

  const categoryOptions = useMemo(() => {
    const m: Record<string, number> = {};
    let uncategorized = 0;
    items.forEach((i) => {
      const c = (i.category || '').trim();
      if (c) m[c] = (m[c] || 0) + 1;
      else uncategorized++;
    });
    CATALOG_CATEGORIES.forEach((c) => {
      if (!(c in m)) m[c] = 0;
    });
    return { list: Object.entries(m).sort((a, b) => a[0].localeCompare(b[0])), uncategorized };
  }, [items]);

  const moreFilterCount =
    (srNo.trim() ? 1 : 0) +
    (showPrice && (minPrice.trim() || maxPrice.trim()) ? 1 : 0) +
    (countOp !== 'any' && countValue.trim() ? 1 : 0);
  const resetMoreFilters = () => {
    setSrNo('');
    setMinPrice('');
    setMaxPrice('');
    setCountOp('any');
    setCountValue('');
  };

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const fSr = srNo.trim();
    const min = parseFloat(minPrice);
    const max = parseFloat(maxPrice);
    const countTarget = parseInt(countValue, 10);
    return items
      .filter((i) => (i.lifecycle || 'standard') === section)
      .filter(
        (i) =>
          !q ||
          (i.name || '').toLowerCase().includes(q) ||
          (i.brand || '').toLowerCase().includes(q) ||
          (i.category || '').toLowerCase().includes(q) ||
          (i.item_code || '').toLowerCase().includes(q) ||
          (i.description || '').toLowerCase().includes(q) ||
          (i.assigned_property_ids || []).some((pid) => (propertyName[pid] || '').toLowerCase().includes(q))
      )
      .filter((i) => {
        if (category === 'all') return true;
        if (category === UNCATEGORIZED) return !(i.category || '').trim();
        return (i.category || '').trim().toLowerCase() === category.toLowerCase();
      })
      .filter((i) => {
        const assigned = i.assigned_property_ids || [];
        const isUniversal = assigned.length === 0 || assigned.includes('ALL');
        if (propFilter === 'universal') return isUniversal;
        if (propFilter === 'specific_only') return !isUniversal;
        if (propFilter === 'this') return isUniversal || assigned.includes(propertyId);
        return true;
      })
      // Sr. No. (web: exact number, "min-max" range, else partial match)
      .filter((i) => {
        if (!fSr) return true;
        const order = i.sort_order ?? 0;
        if (fSr.includes('-')) {
          const [a, b] = fSr.split('-');
          const lo = parseInt(a, 10);
          const hi = parseInt(b, 10);
          if (!isNaN(lo) && !isNaN(hi)) return order >= lo && order <= hi;
          if (!isNaN(lo)) return order >= lo;
          if (!isNaN(hi)) return order <= hi;
        }
        const num = parseInt(fSr, 10);
        if (!isNaN(num) && order === num) return true;
        return String(order).includes(fSr);
      })
      // Rate range (web priceRange 'custom'); only offered when prices are visible.
      .filter((i) => {
        if (!showPrice) return true;
        const price = priceOf(i);
        if (!isNaN(min) && price < min) return false;
        if (!isNaN(max) && price > max) return false;
        return true;
      })
      // Number of assigned properties (web propertyCountOp)
      .filter((i) => {
        if (countOp === 'any' || isNaN(countTarget)) return true;
        const n = (i.assigned_property_ids || []).filter((x) => x !== 'ALL').length;
        if (countOp === 'exact') return n === countTarget;
        if (countOp === 'gte') return n >= countTarget;
        return n <= countTarget;
      });
  }, [items, section, search, category, propFilter, propertyName, propertyId, srNo, minPrice, maxPrice, countOp, countValue, showPrice]);

  const sections = useMemo(() => {
    const groups: Record<string, CatalogItem[]> = {};
    visible.forEach((i) => {
      const key = (i.category || '').trim() || 'Uncategorized';
      (groups[key] = groups[key] || []).push(i);
    });
    const order = (i: CatalogItem) => (i.sort_order && i.sort_order > 0 ? i.sort_order : Number.MAX_SAFE_INTEGER);
    return Object.keys(groups)
      .sort((a, b) => (a === 'Uncategorized' ? 1 : b === 'Uncategorized' ? -1 : a.localeCompare(b)))
      .map((title) => ({
        title,
        data: groups[title].sort((a, b) => order(a) - order(b) || String(a.name).localeCompare(String(b.name))),
      }));
  }, [visible]);

  const onItemUpdated = (updated: CatalogItem) =>
    setItems((prev) => prev.map((i) => (i.id === updated.id ? { ...i, ...updated } : i)));

  const toggleSelect = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const selectionMode = selected.size > 0;

  // ─── Bulk property assignment (web handleSavePropertyAssignments / handleInstantMakeUniversal)
  const saveAssignments = async (ids: string[], strategy: 'replace' | 'append', targetIds = Array.from(selected)) => {
    if (targetIds.length === 0 || assigning) return;
    setAssigning(true);
    setError('');
    try {
      if (targetIds.length > 1 && strategy === 'append' && ids.length > 0) {
        const updates = targetIds.map((id) => {
          const current = items.find((i) => i.id === id)?.assigned_property_ids || [];
          return { id, assigned_property_ids: Array.from(new Set([...current.filter((x) => x !== 'ALL'), ...ids])) };
        });
        const results = await Promise.all(
          updates.map((u) => updateCatalogItem({ id: u.id, organization_id: organizationId, assigned_property_ids: u.assigned_property_ids }))
        );
        const failed = results.find((r) => r.error);
        if (failed) setError(failed.error);
        updates.forEach((u, idx) => {
          if (!results[idx].error) onItemUpdated({ ...(items.find((i) => i.id === u.id) as any), assigned_property_ids: u.assigned_property_ids });
        });
      } else {
        const res = await updateCatalogItem(
          targetIds.length > 1
            ? { item_ids: targetIds, organization_id: organizationId, assigned_property_ids: ids }
            : { id: targetIds[0], organization_id: organizationId, assigned_property_ids: ids }
        );
        if (res.error) {
          setError(res.error || 'Failed to update property assignment');
          return;
        }
        items.forEach((i) => {
          if (targetIds.includes(i.id)) onItemUpdated({ ...i, assigned_property_ids: ids });
        });
      }
      setNotice(ids.length === 0 ? 'Items are now available at all properties.' : 'Property assignment saved.');
      setSelected(new Set());
      setAssignOpen(false);
    } finally {
      invalidateCatalog();
      setAssigning(false);
    }
  };

  const renderItem = ({ item }) => {
    const assigned = (item.assigned_property_ids || []).filter((x) => x !== 'ALL');
    const isSelected = selected.has(item.id);
    const price = item.estimated_price === null && item.unit_price === null ? null : priceOf(item);
    return (
      <TouchableOpacity
        activeOpacity={0.8}
        onPress={() => {
          if (selectionMode && canManage) return toggleSelect(item.id);
          setEditing(item);
          setFormOpen(true);
        }}
        onLongPress={canManage ? () => toggleSelect(item.id) : undefined}
        style={[
          styles.row,
          { backgroundColor: p.card, borderColor: isSelected ? ACCENT : p.border },
          isSelected && { borderWidth: 2 },
        ]}
      >
        {canManage && selectionMode ? (
          <Ionicons name={isSelected ? 'checkbox' : 'square-outline'} size={20} color={isSelected ? ACCENT : p.subtext} style={{ marginRight: 10 }} />
        ) : null}
        <View style={[styles.thumb, { backgroundColor: p.input, borderColor: p.border }]}>
          {item.photo_url ? (
            <Image source={{ uri: resolveStorageUrl(item.photo_url) }} style={{ width: '100%', height: '100%' }} contentFit="cover" />
          ) : (
            <Ionicons name="cube-outline" size={20} color={p.muted} />
          )}
        </View>
        <View style={{ flex: 1, marginLeft: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            {item.sort_order ? <Text style={{ color: p.muted, fontFamily: 'Urbanist-Bold', fontSize: 11, marginRight: 6 }}>{item.sort_order}.</Text> : null}
            <Text style={{ fontFamily: 'Urbanist-Bold', color: p.text, flex: 1 }} numberOfLines={2}>
              {item.name}
            </Text>
          </View>
          <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 11, marginTop: 2 }} numberOfLines={1}>
            {[item.item_code, item.brand, item.unit || 'pcs', item.color_size_details].filter(Boolean).join(' · ')}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4 }}>
            <Ionicons name={assigned.length === 0 ? 'globe-outline' : 'business-outline'} size={11} color={assigned.length === 0 ? ACCENT : INFO} />
            <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 10, marginLeft: 4 }} numberOfLines={1}>
              {assigned.length === 0
                ? 'All properties'
                : assigned.length === 1
                  ? propertyName[assigned[0]] || '1 property'
                  : `${assigned.length} properties`}
            </Text>
          </View>
        </View>
        {showPrice && price !== null ? (
          <Text style={{ fontFamily: 'Urbanist-Bold', color: p.text, marginLeft: 8 }}>₹{Number(price).toLocaleString('en-IN')}</Text>
        ) : null}
      </TouchableOpacity>
    );
  };

  const header = (
    <View style={{ paddingBottom: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 12 }}>
        <View style={{ flex: 1 }}>
          <Text style={{ color: p.text, fontFamily: 'Poppins-SemiBold', fontSize: 20 }}>Manage Items</Text>
          <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12 }}>Standard requisition item master</Text>
        </View>
        {!canManage && (
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Ionicons name="lock-closed-outline" size={12} color={p.subtext} />
            <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 11, marginLeft: 4 }}>View only</Text>
          </View>
        )}
      </View>

      {canManage && (
        <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
          <Btn
            label="Add item"
            icon="add"
            onPress={() => {
              setEditing(null);
              setFormOpen(true);
            }}
            style={{ flex: 1, paddingHorizontal: 8 }}
          />
          <Btn label="Bulk add" icon="list-outline" outline onPress={() => setBulkOpen(true)} style={{ flex: 1, paddingHorizontal: 8 }} />
          <Btn label="Excel" icon="document-outline" outline onPress={() => setImportOpen(true)} style={{ flex: 1, paddingHorizontal: 8 }} />
        </View>
      )}

      <Banner text={error} onClose={() => setError('')} />
      <Banner text={notice} kind="success" onClose={() => setNotice('')} />

      <View style={{ flexDirection: 'row', marginBottom: 10 }}>
        <Chip label={`Standard (${counts.standard})`} active={section === 'standard'} onPress={() => setSection('standard')} />
        <Chip
          label={`Legacy (${counts.legacy})`}
          color={WARN}
          active={section === 'legacy'}
          disabled={counts.legacy === 0}
          onPress={() => setSection('legacy')}
        />
      </View>

      <View style={[styles.search, { backgroundColor: p.input, borderColor: p.border }]}>
        <Ionicons name="search" size={16} color={p.subtext} />
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder="Search name, brand, code, property..."
          placeholderTextColor={p.muted}
          style={{ flex: 1, color: p.text, marginLeft: 8, paddingVertical: 0 }}
        />
        {search ? (
          <TouchableOpacity onPress={() => setSearch('')}>
            <Ionicons name="close-circle" size={16} color={p.subtext} />
          </TouchableOpacity>
        ) : null}
      </View>

      <Text style={[ui.label, { color: p.subtext, marginTop: 4 }]}>Category</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        <Chip small label="All" active={category === 'all'} onPress={() => setCategory('all')} />
        {categoryOptions.list.map(([name, count]) => (
          <Chip key={name} small label={`${name} (${count})`} active={category === name} onPress={() => setCategory(name)} />
        ))}
        {categoryOptions.uncategorized > 0 && (
          <Chip
            small
            label={`Uncategorized (${categoryOptions.uncategorized})`}
            active={category === UNCATEGORIZED}
            onPress={() => setCategory(UNCATEGORIZED)}
          />
        )}
      </View>

      <Text style={[ui.label, { color: p.subtext, marginTop: 4 }]}>Availability</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        <Chip small label="All" active={propFilter === 'all'} onPress={() => setPropFilter('all')} />
        <Chip small label="Universal" active={propFilter === 'universal'} onPress={() => setPropFilter('universal')} />
        <Chip small label="Specific only" active={propFilter === 'specific_only'} onPress={() => setPropFilter('specific_only')} />
        {propertyId ? (
          <Chip
            small
            label={`Available at ${propertyName[propertyId] || 'this property'}`}
            active={propFilter === 'this'}
            onPress={() => setPropFilter('this')}
          />
        ) : null}
      </View>

      <TouchableOpacity
        onPress={() => setShowMore((v) => !v)}
        style={{ flexDirection: 'row', alignItems: 'center', marginTop: 8 }}
        accessibilityRole="button"
      >
        <Ionicons name="options-outline" size={14} color={moreFilterCount > 0 ? ACCENT : p.subtext} />
        <Text style={{ color: moreFilterCount > 0 ? ACCENT : p.subtext, fontFamily: 'Urbanist-Bold', fontSize: 12, marginLeft: 6 }}>
          More filters{moreFilterCount > 0 ? ` (${moreFilterCount})` : ''}
        </Text>
        <Ionicons name={showMore ? 'chevron-up' : 'chevron-down'} size={14} color={p.subtext} style={{ marginLeft: 4 }} />
        {moreFilterCount > 0 ? (
          <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12, marginLeft: 12, textDecorationLine: 'underline' }} onPress={resetMoreFilters}>
            Reset
          </Text>
        ) : null}
      </TouchableOpacity>
      {showMore && (
        <View style={{ marginTop: 8 }}>
          <Text style={[ui.label, { color: p.subtext }]}>Sr. No.</Text>
          <TextInput
            value={srNo}
            onChangeText={setSrNo}
            placeholder="e.g. 12 or 10-25"
            placeholderTextColor={p.muted}
            style={[ui.input, { backgroundColor: p.input, borderColor: p.border, color: p.text }]}
          />
          {showPrice ? (
            <>
              <Text style={[ui.label, { color: p.subtext, marginTop: 8 }]}>Rate (₹)</Text>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TextInput
                  value={minPrice}
                  onChangeText={setMinPrice}
                  placeholder="Min"
                  keyboardType="decimal-pad"
                  placeholderTextColor={p.muted}
                  style={[ui.input, { flex: 1, backgroundColor: p.input, borderColor: p.border, color: p.text }]}
                />
                <TextInput
                  value={maxPrice}
                  onChangeText={setMaxPrice}
                  placeholder="Max"
                  keyboardType="decimal-pad"
                  placeholderTextColor={p.muted}
                  style={[ui.input, { flex: 1, backgroundColor: p.input, borderColor: p.border, color: p.text }]}
                />
              </View>
            </>
          ) : null}
          <Text style={[ui.label, { color: p.subtext, marginTop: 8 }]}>Number of assigned properties</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' }}>
            {[
              ['any', 'Any'],
              ['exact', '='],
              ['gte', '≥'],
              ['lte', '≤'],
            ].map(([id, label]) => (
              <Chip key={id} small label={label} active={countOp === id} onPress={() => setCountOp(id as any)} />
            ))}
            {countOp !== 'any' ? (
              <TextInput
                value={countValue}
                onChangeText={(v) => setCountValue(v.replace(/[^0-9]/g, ''))}
                placeholder="Count"
                keyboardType="number-pad"
                placeholderTextColor={p.muted}
                style={[ui.input, { width: 90, paddingVertical: 6, backgroundColor: p.input, borderColor: p.border, color: p.text }]}
              />
            ) : null}
          </View>
        </View>
      )}

      <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 11, marginTop: 4 }}>
        {visible.length} item{visible.length === 1 ? '' : 's'}
        {canManage && !selectionMode ? ' · Long-press to select several' : ''}
      </Text>
    </View>
  );

  if (loading && items.length === 0) {
    return (
      <View style={{ flex: 1, padding: 16 }}>
        <LoadingState variant="list" count={6} style={{ paddingHorizontal: 0 }} />
      </View>
    );
  }

  return (
    <View style={{ flex: 1 }}>
      <SectionList
        sections={sections}
        keyExtractor={(i) => i.id}
        renderItem={renderItem}
        renderSectionHeader={({ section: s }) => (
          <Text style={[ui.sectionTitle, { color: p.subtext, marginTop: 14, marginBottom: 6 }]}>
            {s.title} · {s.data.length}
          </Text>
        )}
        ListHeaderComponent={header}
        ListEmptyComponent={
          <View style={{ alignItems: 'center', paddingVertical: 40 }}>
            <Ionicons name="cube-outline" size={36} color={p.muted} />
            <Text style={{ color: p.subtext, marginTop: 8 }}>
              {items.length === 0 ? 'No items in the catalog yet.' : 'No items match these filters.'}
            </Text>
          </View>
        }
        stickySectionHeadersEnabled={false}
        contentContainerStyle={{ padding: 16, paddingBottom: selectionMode ? 120 : 40 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={ACCENT} colors={[ACCENT]} />}
        keyboardShouldPersistTaps="handled"
      />

      {canManage && selectionMode && (
        <View style={[styles.selectionBar, { backgroundColor: p.sheet, borderColor: p.border, paddingBottom: 14 + insets.bottom }]}>
          <Text style={{ fontFamily: 'Urbanist-Bold', color: p.text, marginBottom: 8 }}>
            {selected.size} selected
            <Text style={{ color: toneText(ACCENT, p.isDark) }} onPress={() => setSelected(new Set(visible.map((i) => i.id)))}>
              {'  '}Select all visible
            </Text>
          </Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Btn label="Clear" outline color={p.subtext} onPress={() => setSelected(new Set())} style={{ flex: 1, paddingHorizontal: 6 }} />
            <Btn
              label="Make universal"
              icon="globe-outline"
              outline
              loading={assigning && !assignOpen}
              onPress={() => saveAssignments([], 'replace')}
              style={{ flex: 1.4, paddingHorizontal: 6 }}
            />
            <Btn label="Properties" icon="business-outline" onPress={() => setAssignOpen(true)} style={{ flex: 1.3, paddingHorizontal: 6 }} />
          </View>
        </View>
      )}

      <CatalogItemFormSheet
        visible={formOpen && (canManage || !!editing)}
        onClose={() => setFormOpen(false)}
        organizationId={organizationId}
        item={editing}
        properties={properties}
        showPrice={showPrice || !editing}
        readOnly={!canManage}
        onSaved={(saved) => {
          setItems((prev) => (prev.some((i) => i.id === saved.id) ? prev.map((i) => (i.id === saved.id ? { ...i, ...saved } : i)) : [saved, ...prev]));
          invalidateCatalog();
        }}
        onDeleted={(id) => {
          setItems((prev) => prev.filter((i) => i.id !== id));
          invalidateCatalog();
        }}
      />

      {canManage && (
        <>
          <CatalogBulkAddSheet visible={bulkOpen} onClose={() => setBulkOpen(false)} organizationId={organizationId} onDone={invalidateCatalog} />
          <CatalogTemplateImportSheet
            visible={importOpen}
            onClose={() => setImportOpen(false)}
            organizationId={organizationId}
            onCommitted={invalidateCatalog}
          />
          <CatalogPropertyPicker
            visible={assignOpen}
            onClose={() => setAssignOpen(false)}
            properties={properties}
            initialIds={selected.size === 1 ? items.find((i) => selected.has(i.id))?.assigned_property_ids || [] : []}
            itemCount={selected.size}
            saving={assigning}
            onSave={(ids, strategy) => saveAssignments(ids, strategy)}
          />
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 14, padding: 10, marginBottom: 8 },
  thumb: { width: 48, height: 48, borderRadius: 10, borderWidth: 1, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  search: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, marginBottom: 10 },
  selectionBar: { position: 'absolute', left: 0, right: 0, bottom: 0, padding: 14, borderTopWidth: 1 },
});
