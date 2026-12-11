// @ts-nocheck
/**
 * Add / edit a catalog item — port of web ProcurementCatalogModal "Add Item" step plus the
 * per-row edits of CatalogManagerTable (Sr. No., name, category, unit, brand, rate, photo,
 * property assignment, move to Legacy/Standard, remove).
 *
 * Item code is shown read-only: web's catalog POST/PATCH do not write it (codes are assigned by
 * the template import).
 */
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, Alert } from 'react-native';
import { Image } from 'expo-image';
import { resolveStorageUrl } from '@/lib/storageUrl';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import { Ionicons } from '@expo/vector-icons';
import { Sheet, Chip, Field, Btn, Banner, usePalette, ui, ACCENT, DANGER, WARN } from './CatalogUi';
import CatalogPropertyPicker from './CatalogPropertyPicker';
import {
  CATALOG_CATEGORIES,
  createCatalogItem,
  updateCatalogItem,
  deleteCatalogItem,
  priceOf,
} from '@/services/procurementCatalogService';

const emptyForm = {
  name: '',
  description: '',
  category: '',
  unit: 'pcs',
  brand: '',
  color_size_details: '',
  price: '',
  sort_order: '',
  photo_url: '',
  photo_base64: '',
  assigned_property_ids: [] as string[],
};

/** Pick (library or camera), shrink to 400px webp like web (maxWidth 400, quality 0.6) and return a data URL. */
export async function pickCatalogPhoto(): Promise<string | null> {
  const source = await new Promise<'library' | 'camera' | null>((resolve) => {
    Alert.alert('Item photo', undefined, [
      { text: 'Take photo', onPress: () => resolve('camera') },
      { text: 'Choose from library', onPress: () => resolve('library') },
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(null) },
    ]);
  });
  if (!source) return null;

  if (source === 'camera') {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Camera permission needed', 'Allow camera access to take an item photo.');
      return null;
    }
  }
  const result =
    source === 'camera'
      ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.8 })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 });
  if (result.canceled || !result.assets?.[0]?.uri) return null;

  const out = await ImageManipulator.manipulateAsync(result.assets[0].uri, [{ resize: { width: 400 } }], {
    compress: 0.6,
    format: ImageManipulator.SaveFormat.WEBP,
    base64: true,
  });
  return out.base64 ? `data:image/webp;base64,${out.base64}` : null;
}

export default function CatalogItemFormSheet({
  visible,
  onClose,
  organizationId,
  item, // null => add
  properties = [],
  showPrice = true,
  readOnly = false,
  onSaved, // (item) => void
  onDeleted, // (id) => void
}: any) {
  const p = usePalette();
  const isEdit = !!item;
  const [form, setForm] = useState({ ...emptyForm });
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setError('');
    setForm(
      item
        ? {
            name: item.name || '',
            description: item.description || '',
            category: item.category || '',
            unit: item.unit || 'pcs',
            brand: item.brand || '',
            color_size_details: item.color_size_details || '',
            price: item.unit_price === null && item.estimated_price === null ? '' : String(priceOf(item)),
            sort_order: item.sort_order ? String(item.sort_order) : '',
            photo_url: item.photo_url || '',
            photo_base64: '',
            assigned_property_ids: (item.assigned_property_ids || []).filter((x) => x !== 'ALL'),
          }
        : { ...emptyForm }
    );
  }, [visible, item]);

  const set = (k: string, v: any) => setForm((f) => ({ ...f, [k]: v }));

  const choosePhoto = async () => {
    try {
      const dataUrl = await pickCatalogPhoto();
      if (dataUrl) set('photo_base64', dataUrl);
    } catch {
      setError('Could not read that image');
    }
  };

  const savingRef = useRef(false);
  const save = async () => {
    if (savingRef.current) return;
    setError('');
    if (!form.name.trim()) {
      setError('Item name is required.');
      return;
    }
    // Web's add form requires a price.
    if (!isEdit && showPrice && !String(form.price).trim()) {
      setError('Estimated price is required.');
      return;
    }
    savingRef.current = true;
    setSaving(true);
    const body: Record<string, unknown> = {
      organization_id: organizationId,
      name: form.name.trim(),
      description: form.description,
      category: form.category,
      unit: form.unit || 'pcs',
      brand: form.brand,
      color_size_details: form.color_size_details,
      sort_order: form.sort_order ? parseInt(form.sort_order, 10) || 0 : 0,
      assigned_property_ids: form.assigned_property_ids,
    };
    if (showPrice && String(form.price).trim() !== '') {
      body.estimated_price = form.price;
      body.unit_price = form.price;
    }
    if (form.photo_base64) body.photo_base64 = form.photo_base64;
    if (isEdit) body.id = item.id;

    let res;
    try {
      res = isEdit ? await updateCatalogItem(body) : await createCatalogItem(body);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
    if (res.error || !res.data) {
      setError(res.error || 'Failed to save item');
      return;
    }
    onSaved?.({ ...(item || {}), ...res.data });
    onClose();
  };

  const moveTo = async (lifecycle: 'standard' | 'legacy') => {
    setBusy('lifecycle');
    const res = await updateCatalogItem({ id: item.id, organization_id: organizationId, lifecycle });
    setBusy(null);
    if (res.error) {
      setError(res.error);
      return;
    }
    onSaved?.({ ...item, ...(res.data || {}), lifecycle });
    onClose();
  };

  const remove = () => {
    Alert.alert(
      'Remove item',
      `Remove "${item.name}" from the catalog?\n\nIt is deactivated, not deleted — anything already referencing it keeps working.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: async () => {
            setBusy('delete');
            const res = await deleteCatalogItem(item.id, organizationId);
            setBusy(null);
            if (res.error) {
              setError(res.error);
              return;
            }
            onDeleted?.(item.id);
            onClose();
          },
        },
      ]
    );
  };

  const photoUri = form.photo_base64 || resolveStorageUrl(form.photo_url);
  const assignedCount = form.assigned_property_ids.length;

  // Read-only details for users who cannot manage the catalog.
  if (readOnly && item) {
    const nameOf = (id: string) => properties.find((x) => x.id === id)?.name || 'Property';
    const rows = [
      ['Item code', item.item_code],
      ['Category', item.category],
      ['Unit', item.unit || 'pcs'],
      ['Brand', item.brand],
      ['Specification', item.color_size_details],
      ['Final rate', showPrice && form.price !== '' ? `₹${Number(form.price).toLocaleString('en-IN')}` : null],
      ['Sr. No.', item.sort_order || null],
      ['Available at', assignedCount === 0 ? 'All properties' : form.assigned_property_ids.map(nameOf).join(', ')],
      ['Notes', item.description],
    ].filter(([, v]) => v !== null && v !== undefined && v !== '');
    return (
      <Sheet visible={visible} onClose={onClose} title={item.name}>
        {item.photo_url ? (
          <Image source={{ uri: resolveStorageUrl(item.photo_url) }} style={{ width: '100%', height: 200, borderRadius: 16, marginBottom: 14 }} contentFit="contain" />
        ) : null}
        {rows.map(([k, v]) => (
          <View key={k} style={{ flexDirection: 'row', paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: p.border }}>
            <Text style={{ color: p.subtext, width: 110, fontFamily: 'Urbanist-Regular', fontSize: 12 }}>{k}</Text>
            <Text style={{ color: p.text, flex: 1, fontFamily: 'Urbanist-SemiBold', fontSize: 13 }}>{String(v)}</Text>
          </View>
        ))}
      </Sheet>
    );
  }
  const categoryOptions = Array.from(new Set([...CATALOG_CATEGORIES, ...(form.category ? [form.category] : [])]));

  return (
    <>
      <Sheet
        visible={visible && !pickerOpen}
        onClose={onClose}
        title={isEdit ? 'Edit item' : 'Add item'}
        subtitle={isEdit && item.item_code ? `Item code ${item.item_code}` : undefined}
        footer={
          <>
            <Btn label="Cancel" outline color={p.subtext} onPress={onClose} style={{ flex: 1 }} />
            <Btn label={isEdit ? 'Save changes' : 'Add item'} loading={saving} onPress={save} style={{ flex: 1 }} />
          </>
        }
      >
        <Banner text={error} onClose={() => setError('')} />

        <TouchableOpacity
          onPress={choosePhoto}
          style={{
            alignSelf: 'center',
            width: 110,
            height: 110,
            borderRadius: 18,
            borderWidth: 1,
            borderColor: p.border,
            backgroundColor: p.input,
            alignItems: 'center',
            justifyContent: 'center',
            overflow: 'hidden',
            marginBottom: 14,
          }}
        >
          {photoUri ? (
            <Image source={{ uri: photoUri }} style={{ width: '100%', height: '100%' }} contentFit="cover" />
          ) : (
            <>
              <Ionicons name="camera-outline" size={26} color={p.subtext} />
              <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 11, marginTop: 4 }}>Add photo</Text>
            </>
          )}
        </TouchableOpacity>

        <Field label="Item description *" placeholder="e.g. Bleach Chemical 5 Ltr" value={form.name} onChangeText={(v) => set('name', v)} />

        <Text style={[ui.label, { color: p.subtext }]}>Category</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginBottom: 6 }}>
          {categoryOptions.map((c) => (
            <Chip key={c} label={c} small active={form.category === c} onPress={() => set('category', form.category === c ? '' : c)} />
          ))}
        </View>

        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Field label="Unit" style={{ flex: 1 }} placeholder="pcs" value={form.unit} onChangeText={(v) => set('unit', v)} />
          {showPrice && (
            <Field
              label={isEdit ? 'Final rate (₹)' : 'Final rate (₹) *'}
              style={{ flex: 1 }}
              placeholder="0"
              keyboardType="decimal-pad"
              value={form.price}
              onChangeText={(v) => set('price', v.replace(/[^0-9.]/g, ''))}
            />
          )}
        </View>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Field label="Brand" style={{ flex: 1 }} placeholder="NA" value={form.brand} onChangeText={(v) => set('brand', v)} />
          <Field
            label="Sr. No."
            style={{ flex: 1 }}
            placeholder="Order"
            keyboardType="number-pad"
            value={form.sort_order}
            onChangeText={(v) => set('sort_order', v.replace(/[^0-9]/g, ''))}
          />
        </View>
        <Field label="Specification (colour / size)" value={form.color_size_details} onChangeText={(v) => set('color_size_details', v)} />
        <Field label="Notes" multiline value={form.description} onChangeText={(v) => set('description', v)} />

        <Text style={[ui.label, { color: p.subtext }]}>Available at</Text>
        <TouchableOpacity
          onPress={() => setPickerOpen(true)}
          style={[ui.input, { backgroundColor: p.input, borderColor: p.border, flexDirection: 'row', alignItems: 'center', marginBottom: 14 }]}
        >
          <Ionicons name={assignedCount === 0 ? 'globe-outline' : 'business-outline'} size={16} color={ACCENT} />
          <Text style={{ color: p.text, marginLeft: 8, flex: 1 }}>
            {assignedCount === 0 ? 'All properties (universal)' : `${assignedCount} propert${assignedCount === 1 ? 'y' : 'ies'}`}
          </Text>
          <Ionicons name="chevron-forward" size={16} color={p.subtext} />
        </TouchableOpacity>

        {isEdit && (
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 4 }}>
            {(item.lifecycle || 'standard') === 'standard' ? (
              <Btn
                label="Move to Legacy"
                icon="archive-outline"
                outline
                color={WARN}
                loading={busy === 'lifecycle'}
                onPress={() => moveTo('legacy')}
                style={{ flex: 1 }}
              />
            ) : (
              <Btn
                label="Back to Standard"
                icon="refresh-outline"
                outline
                color={ACCENT}
                loading={busy === 'lifecycle'}
                onPress={() => moveTo('standard')}
                style={{ flex: 1 }}
              />
            )}
            <Btn label="Remove" icon="trash-outline" outline color={DANGER} loading={busy === 'delete'} onPress={remove} style={{ flex: 1 }} />
          </View>
        )}
      </Sheet>

      <CatalogPropertyPicker
        visible={visible && pickerOpen}
        onClose={() => setPickerOpen(false)}
        properties={properties}
        initialIds={form.assigned_property_ids}
        itemCount={1}
        onSave={(ids) => {
          set('assigned_property_ids', ids);
          setPickerOpen(false);
        }}
      />
    </>
  );
}
