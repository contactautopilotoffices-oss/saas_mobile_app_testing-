// @ts-nocheck
import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Modal,
  TextInput,
  ScrollView,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Alert,
} from 'react-native';
import { Image } from 'expo-image';
import Animated, { FadeIn, ZoomIn } from 'react-native-reanimated';
import { router } from 'expo-router';
import MrTracker from '@/components/procurement/mr/MrTracker';
import { resolveStorageUrl } from '@/lib/storageUrl';
import IconButton from '@/components/ui/IconButton';
import { useTheme } from '@/context';
import { AppToast } from '@/components/ui/AppToast';
import { LoadingState } from '@/components/ui/StateViews';
import { toast } from '@/lib/toast';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import {
  getProcurementUsers,
  createTicketMaterialRequest,
  getProcurementCatalogItems,
  getProcurementBudgets,
} from '@/utils/api/mobileApi';
import { compressImage } from '@/utils/mediaUtils';
import { serverApi } from '@/lib/serverApi';
import { getCurrentUserId } from '@/utils/supabase/mobile-auth';
import { SelectField, unitOptions } from '@/components/ops/Select';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  ticketId: string;
  propertyId: string;
  organizationId?: string;
  allowCustomItems?: boolean;
  /** Which tab opens first. From a ticket the owner wants the custom item form straight away (2026-12-01). */
  initialMode?: 'catalog' | 'custom';
  /**
   * false = custom items only (owner 2026-12-01, from a ticket): no catalog tab and the catalog is not fetched,
   * so the sheet opens at once instead of waiting on the catalog.
   */
  showCatalog?: boolean;
  onSuccess?: () => void;
}

interface MaterialItem {
  id: string;
  name: string;
  unit: string;
  quantity: string;
  description: string;
  links: string;
  photo: string | null;
}

/** A catalog item picked into the cart (web ProcurementCatalogModal CartItem). */
interface CartItem {
  id: string;
  name: string;
  quantity: number;
  estimated_price: number | null;
  unit?: string;
  photo_url?: string | null;
  description?: string | null;
  category?: string | null;
}

const money = (n: any) => `₹${Number(n || 0).toLocaleString('en-IN')}`;

export default function ProcurementCatalogModal({
  isOpen,
  onClose,
  ticketId,
  propertyId,
  organizationId,
  onSuccess,
  initialMode = 'catalog',
  showCatalog = true,
}: Props) {
  const insets = useSafeAreaInsets();
  const { isDark } = useTheme();
  const styles = useMemo(() => makeStyles(isDark), [isDark]);
  // Light mode: darker shades of the status colours so text/icons stay readable on white.
  const green = isDark ? '#10B981' : '#047857';
  const red = isDark ? '#F43F5E' : '#BE123C';

  const [procurementUsers, setProcurementUsers] = useState<any[]>([]);
  const [selectedProcurementId, setSelectedProcurementId] = useState<string | null>(null);
  const [showProcurementDropdown, setShowProcurementDropdown] = useState(false);
  const [budgetType, setBudgetType] = useState<'rnm' | 'general'>('rnm');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  // Multiple items state
  const [items, setItems] = useState<MaterialItem[]>([
    { id: '1', name: '', unit: 'Pcs', quantity: '1', description: '', links: '', photo: null }
  ]);
  const [compressingItemId, setCompressingItemId] = useState<string | null>(null);

  // Catalog picking + budgets (web ProcurementCatalogModal ticket mode)
  const [mode, setMode] = useState<'catalog' | 'custom'>('catalog');
  /** Web flow / Figma 12-03: pick items first, then review (account, procurement staff) and send. */
  const [step, setStep] = useState<'pick' | 'review'>('pick');
  /** Figma 12-04: after sending, a confirmation with what happens next (instead of closing at once). */
  const [sent, setSent] = useState<{ id?: string; count: number; total: number | null } | null>(null);
  const [catalog, setCatalog] = useState<any[]>([]);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All');
  const [budgets, setBudgets] = useState<any[]>([]);

  const fetchData = useCallback(async () => {
    if (!isOpen) return;
    // Custom-only: the form needs nothing from the server to start; staff and budgets load in the background.
    if (showCatalog) setIsLoading(true);
    try {
      // One failing source must not blank the others.
      const [usersRes, catalogRes, budgetsRes] = await Promise.allSettled([
        getProcurementUsers({ propertyId, organizationId }),
        organizationId && showCatalog ? getProcurementCatalogItems({ organizationId, propertyId }) : Promise.resolve([]),
        getProcurementBudgets(propertyId),
      ]);
      if (usersRes.status === 'fulfilled') {
        setProcurementUsers(usersRes.value);
        // Web preselects the first procurement user.
        if (usersRes.value.length > 0) setSelectedProcurementId(prev => prev || usersRes.value[0].id);
      }
      if (catalogRes.status === 'fulfilled') {
        // Retired / inactive items are not offered.
        const list = (catalogRes.value || []).filter((i: any) => i.is_active !== false && i.lifecycle !== 'retired');
        setCatalog(list);
        if (list.length === 0 && initialMode === 'catalog') setMode('custom');
      } else if (showCatalog) {
        setMode('custom');
      }
      if (budgetsRes.status === 'fulfilled') setBudgets(budgetsRes.value);
    } catch (err) {
      console.error('[CatalogModal] fetch error:', err);
    } finally {
      setIsLoading(false);
    }
  }, [isOpen, propertyId, organizationId, showCatalog]);

  useEffect(() => {
    if (isOpen) {
      fetchData();
      setSelectedProcurementId(null);
      // Web ProcurementCatalogModal defaults the budget to R&M.
      setBudgetType('rnm');
      setItems([{ id: '1', name: '', unit: 'Pcs', quantity: '1', description: '', links: '', photo: null }]);
      setCart([]);
      setSearch('');
      setCategory('All');
      setMode(showCatalog ? initialMode : 'custom');
      setStep('pick');
      setSent(null);
    }
  }, [isOpen, initialMode, showCatalog]);

  const categories = React.useMemo(
    () => ['All', ...Array.from(new Set(catalog.map((i: any) => i.category || 'General')))],
    [catalog]
  );
  const filteredCatalog = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return catalog.filter((i: any) => {
      if (category !== 'All' && (i.category || 'General') !== category) return false;
      if (!q) return true;
      return [i.name, i.brand, i.category, i.item_code].some(v => String(v || '').toLowerCase().includes(q));
    });
  }, [catalog, search, category]);

  const addToCart = (item: any) =>
    setCart(prev => {
      const existing = prev.find(c => c.id === item.id);
      if (existing) return prev.map(c => (c.id === item.id ? { ...c, quantity: c.quantity + 1 } : c));
      return [
        ...prev,
        {
          id: item.id,
          name: item.name,
          quantity: 1,
          estimated_price: item.estimated_price ?? null,
          unit: item.unit,
          photo_url: item.photo_url,
          description: item.description,
          category: item.category,
        },
      ];
    });
  const updateCartQty = (id: string, delta: number) =>
    setCart(prev => prev.map(c => (c.id === id ? { ...c, quantity: Math.max(1, c.quantity + delta) } : c)));
  const removeFromCart = (id: string) => setCart(prev => prev.filter(c => c.id !== id));

  // Prices are null when the caller can't see them (server masking), as on web.
  const showPrices = catalog.some((i: any) => i.estimated_price !== null && i.estimated_price !== undefined);
  const cartTotal = cart.reduce((acc, c) => acc + (Number(c.estimated_price) || 0) * c.quantity, 0);

  const addNewItem = () => {
    const newId = Date.now().toString();
    setItems(prev => [...prev, { id: newId, name: '', unit: 'Pcs', quantity: '1', description: '', links: '', photo: null }]);
  };

  const removeItem = (id: string) => {
    if (items.length === 1) return;
    setItems(prev => prev.filter(item => item.id !== id));
  };

  const updateItem = (id: string, field: keyof MaterialItem, value: string | null) => {
    setItems(prev => prev.map(item => item.id === id ? { ...item, [field]: value } : item));
  };

  const pickItemPhoto = async (itemId: string) => {
    if (Platform.OS === 'ios') {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (status !== 'granted') {
        toast.warning('Permission required', 'Please allow access to photos.');
        return;
      }
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.7,
    });
    if (!result.canceled && result.assets[0]) {
      setCompressingItemId(itemId);
      try {
        const compressedUri = await compressImage(result.assets[0].uri);
        updateItem(itemId, 'photo', compressedUri);
      } catch (err) {
        console.error('Compression error:', err);
        updateItem(itemId, 'photo', result.assets[0].uri);
      } finally {
        setCompressingItemId(null);
      }
    }
  };

  const uploadPhoto = async (photoUri: string): Promise<string | null> => {
    try {
      const filename = `custom-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
      // The upload route only accepts procurement-items paths of the form
      // <propertyId>/<userId>/<file> (a property the caller can access, their own user id).
      const userId = await getCurrentUserId();
      if (!userId || !propertyId) throw new Error('Missing user or property for photo upload');
      const path = `${propertyId}/${userId}/${filename}`;
      // serverApi.uploadFile (the old serverApi.upload never existed, so every
      // custom-item photo was silently dropped). The { uri } form takes the
      // React Native branch, which reads the local file and base64-encodes it.
      const { error: uploadError } = await serverApi.uploadFile(
        'procurement-items',
        path,
        { uri: photoUri, name: filename, type: 'image/jpeg' },
        'image/jpeg',
      );
      if (uploadError) throw new Error(uploadError.message);
      const { data: urlData } = await serverApi.getPublicUrl('procurement-items', path);
      return urlData?.publicUrl ?? null;
    } catch (err) {
      console.error('[uploadPhoto] Failed:', err);
      return null;
    }
  };

  const submittingRef = useRef(false);
  /** Next and Send sit in the same spot: a double tap on "Review order" must not also send. */
  const reviewOpenedAt = useRef(0);
  const handleSubmit = async () => {
    if (submittingRef.current) return;
    if (Date.now() - reviewOpenedAt.current < 800) return;
    const validItems = items.filter(item => item.name.trim());
    if (validItems.length === 0 && cart.length === 0) {
      toast.warning('Pick a catalog item or enter at least one item name.');
      return;
    }
    if (!selectedProcurementId) {
      toast.warning('Select a staff member to assign this request to.');
      return;
    }

    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      // Upload photos first so a failure can be surfaced before the request is created.
      const photoUrls = await Promise.all(
        validItems.map(async (item) => (item.photo ? (await uploadPhoto(item.photo)) || '' : ''))
      );
      const failedPhotoItems = validItems.filter((item, i) => !!item.photo && !photoUrls[i]);
      if (failedPhotoItems.length > 0) {
        const names = failedPhotoItems.map((item) => item.name.trim()).join(', ');
        const proceed = await new Promise<boolean>((resolve) => {
          Alert.alert(
            'Photo upload failed',
            `The photo for ${names} could not be uploaded. Submit the request without ${failedPhotoItems.length > 1 ? 'these photos' : 'this photo'}, or cancel and try again?`,
            [
              { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
              { text: 'Submit without photo', onPress: () => resolve(true) },
            ],
            { cancelable: true, onDismiss: () => resolve(false) },
          );
        });
        if (!proceed) return;
      }

      const preparedItems = validItems.map((item, i) => {
        const photoUrl = photoUrls[i] || '';
        const links = item.links.split(',').map(l => l.trim()).filter(Boolean);
        // material_request_items has no unit column (web never stores one), so a
        // non-default unit is kept in the description instead of being dropped.
        const unit = item.unit?.trim() || 'pcs';
        const description = [unit.toLowerCase() !== 'pcs' ? `Unit: ${unit}` : '', item.description.trim()]
          .filter(Boolean)
          .join(' — ');
        return {
          catalog_item_id: null,
          name: item.name.trim(),
          quantity: parseFloat(item.quantity) || 1,
          unit_price: 0,
          photo_url: photoUrl,
          description,
          links,
          attachments: [],
        };
      });

      // Catalog picks, same payload as web (catalog_item_id + estimated price).
      const catalogItems = cart.map(c => ({
        catalog_item_id: c.id,
        name: c.name,
        quantity: c.quantity,
        unit_price: Number(c.estimated_price) || 0,
        photo_url: c.photo_url || '',
        description: c.description || '',
        links: [],
        attachments: [],
      }));

      const res = await createTicketMaterialRequest(ticketId, {
        assignee_uid: selectedProcurementId,
        property_id: propertyId,
        organization_id: organizationId || '',
        budget_type: budgetType,
        has_custom_items: preparedItems.length > 0,
        items: [...catalogItems, ...preparedItems],
      });

      if (!res.success) {
        throw new Error(res.error || 'Failed to create material request');
      }

      onSuccess?.();
      setSent({
        id: res.material_request?.id,
        count: cart.length + preparedItems.length,
        total: (res.material_request as any)?.total_amount ?? (showPrices && cartTotal ? cartTotal : null),
      });
    } catch (err: any) {
      console.error('Submit error:', err);
      toast.fromError(err, 'Failed to submit material request.');
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const customCount = items.filter(i => i.name.trim()).length;
  const hasValidItems = customCount > 0 || cart.length > 0;

  if (sent) {
    const number = sent.id ? `MR-${String(sent.id).slice(0, 6).toUpperCase()}` : 'Request';
    const meta = [number, `${sent.count} item${sent.count === 1 ? '' : 's'}`, sent.total != null ? `₹${Number(sent.total).toLocaleString('en-IN')}` : null].filter(Boolean).join(' · ');
    return (
      <Modal visible={isOpen} animationType="slide" onRequestClose={onClose}>
        <View style={sentStyles.wrap}>
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24 }}>
            <Animated.View entering={ZoomIn.springify().damping(14)} style={sentStyles.halo}>
              <View style={sentStyles.circle}>
                <Ionicons name="paper-plane-outline" size={34} color="#FFF" />
              </View>
            </Animated.View>
            <Animated.Text entering={FadeIn.delay(150)} style={sentStyles.title}>Request sent!</Animated.Text>
            <Text style={sentStyles.meta}>{meta}</Text>
            <Animated.View entering={FadeIn.delay(260)} style={sentStyles.card}>
              <Text style={sentStyles.cardTitle}>What happens next</Text>
              <View style={{ marginTop: 14 }}>
                <MrTracker step={0} labels />
              </View>
              <Text style={sentStyles.hint}>Procurement collects quotes, then your approver decides.</Text>
            </Animated.View>
          </View>
          <View style={sentStyles.footer}>
            <TouchableOpacity style={sentStyles.ghost} onPress={onClose}>
              <Text style={sentStyles.ghostText}>Done</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={sentStyles.primary}
              onPress={() => {
                const id = sent.id;
                onClose();
                if (id) setTimeout(() => router.push(`/property/${propertyId}/procurement/requests/${id}` as any), 300);
              }}
            >
              <Text style={sentStyles.primaryText}>Track order</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    );
  }

  // Always rendered: the Modal plays its slide-out when isOpen turns false.
  return (
    <Modal visible={isOpen} animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={{ flex: 1, backgroundColor: isDark ? '#0F1521' : '#F8FAFC' }}
      >
        <View style={[styles.header, { paddingTop: Math.max(insets.top, 16) + 12 }]}>
          <IconButton
            icon={step === 'review' ? 'chevron-back' : 'chevron-down'}
            size={24}
            color={isDark ? '#FFF' : '#1D1D1F'}
            accessibilityLabel={step === 'review' ? 'Back to items' : 'Close'}
            onPress={step === 'review' ? () => setStep('pick') : onClose}
          />
          <View style={{ alignItems: 'center' }}>
            <Text style={styles.headerTitle}>{step === 'review' ? 'Review order' : 'Material request'}</Text>
            <Text style={styles.headerSubtitle}>{step === 'review' ? 'Step 2 of 2 · account and staff' : 'Step 1 of 2 · pick items'}</Text>
          </View>
          <View style={{ width: 44 }} />
        </View>

        {isLoading ? (
          <View style={{ flex: 1 }}>
            <LoadingState variant="cards" count={4} />
          </View>
        ) : (
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={styles.content}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            {/* Catalog / custom toggle (web keeps both catalog picking and free-text items) */}
            {step === 'pick' && showCatalog && (
            <View style={[styles.section, { flexDirection: 'row', gap: 10 }]}>
              {(['catalog', 'custom'] as const).map(m => (
                <TouchableOpacity
                  key={m}
                  style={[styles.budgetCard, { paddingVertical: 10 }, mode === m && styles.budgetCardActive]}
                  onPress={() => setMode(m)}
                >
                  <Text style={[styles.budgetCardText, { marginTop: 0 }, mode === m && styles.budgetCardTextActive]}>
                    {m === 'catalog'
                      ? `From Catalog${cart.length ? ` (${cart.length})` : ''}`
                      : `Custom Items${customCount ? ` (${customCount})` : ''}`}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            )}

            {step === 'review' && cart.length > 0 && (
              <View style={styles.section}>
                <Text style={styles.sectionLabel}>Items in this order</Text>
                {cart.map(c => (
                  <View key={c.id} style={[styles.itemCard, { flexDirection: 'row', alignItems: 'center', padding: 12 }]}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.dropdownText} numberOfLines={1}>{c.name}</Text>
                      {showPrices && c.estimated_price != null && (
                        <Text style={styles.headerSubtitle}>
                          {money(c.estimated_price)} x {c.quantity} = {money(Number(c.estimated_price) * c.quantity)}
                        </Text>
                      )}
                    </View>
                    <TouchableOpacity onPress={() => updateCartQty(c.id, -1)} style={styles.removeItemBtn}>
                      <Ionicons name="remove-circle-outline" size={22} color="#94A3B8" />
                    </TouchableOpacity>
                    <Text style={[styles.dropdownText, { marginHorizontal: 6 }]}>{c.quantity}</Text>
                    <TouchableOpacity onPress={() => updateCartQty(c.id, 1)} style={styles.removeItemBtn}>
                      <Ionicons name="add-circle-outline" size={22} color="#10B981" />
                    </TouchableOpacity>
                    <TouchableOpacity onPress={() => removeFromCart(c.id)} style={[styles.removeItemBtn, { marginLeft: 6 }]}>
                      <Ionicons name="trash-outline" size={18} color="#EF4444" />
                    </TouchableOpacity>
                  </View>
                ))}
                {showPrices && (
                  <Text style={[styles.sectionLabel, { textAlign: 'right' }]}>Estimated total: {money(cartTotal)}</Text>
                )}
              </View>
            )}

            {step === 'review' && customCount > 0 && (
              <View style={styles.section}>
                <Text style={styles.sectionLabel}>Custom items</Text>
                {items.filter((i) => i.name.trim()).map((i) => (
                  <View key={i.id} style={[styles.itemCard, { flexDirection: 'row', alignItems: 'center', padding: 12 }]}>
                    <Text style={[styles.dropdownText, { flex: 1 }]} numberOfLines={1}>{i.name}</Text>
                    <Text style={styles.headerSubtitle}>{i.quantity || 1} {i.unit || 'pcs'}</Text>
                  </View>
                ))}
              </View>
            )}

            {/* Account Selection, with the remaining budget like web */}
            {step === 'review' && (
            <View style={styles.section}>
              <Text style={styles.sectionLabel}>Select Account</Text>
              <View style={{ flexDirection: 'row', gap: 10 }}>
                {(['rnm', 'general'] as const).map(type => {
                  const budget = budgets.find(b => b.budget_type === type);
                  const hasAmount = !!budget && budget.total_amount !== null && budget.total_amount !== undefined;
                  const remaining = hasAmount ? Number(budget.total_amount) - Number(budget.spent_amount || 0) : 0;
                  const active = budgetType === type;
                  return (
                    <TouchableOpacity
                      key={type}
                      style={[styles.budgetCard, active && styles.budgetCardActive]}
                      onPress={() => setBudgetType(type)}
                    >
                      <Ionicons
                        name={type === 'rnm' ? 'pricetag-outline' : 'cube-outline'}
                        size={20}
                        color={active ? (isDark ? '#708F96' : '#4A6168') : '#64748B'}
                      />
                      <Text style={[styles.budgetCardText, active && styles.budgetCardTextActive]}>
                        {type === 'rnm' ? 'Repair &\nMaintenance' : 'General\nAccount'}
                      </Text>
                      {hasAmount && (
                        <Text style={{ marginTop: 6, fontFamily: 'Urbanist-Bold', fontSize: 13, color: remaining >= cartTotal ? green : red }}>
                          {money(remaining)} left
                        </Text>
                      )}
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            )}

            {/* Staff Selector (web: procurement assignee for this order) */}
            {step === 'review' && (
            <View style={styles.section}>
              <Text style={styles.sectionLabel}>Procurement staff for this order</Text>
              {procurementUsers.length === 0 ? (
                <Text style={styles.headerSubtitle}>No procurement users found for this property.</Text>
              ) : (
                procurementUsers.map((u) => {
                  const on = selectedProcurementId === u.id;
                  return (
                    <TouchableOpacity
                      key={u.id}
                      onPress={() => setSelectedProcurementId(u.id)}
                      style={[styles.itemCard, { flexDirection: 'row', alignItems: 'center', padding: 12, marginBottom: 8 }, on && styles.photoBtnActive]}
                      activeOpacity={0.8}
                    >
                      <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: '#708F96', alignItems: 'center', justifyContent: 'center', marginRight: 10 }}>
                        <Text style={{ color: '#fff', fontFamily: 'Urbanist-Bold', fontSize: 12 }}>
                          {String(u.full_name || '?').split(' ').map((w: string) => w[0]).join('').slice(0, 2).toUpperCase()}
                        </Text>
                      </View>
                      <Text style={[styles.dropdownText, { flex: 1 }]} numberOfLines={1}>{u.full_name}</Text>
                      <Ionicons name={on ? 'radio-button-on' : 'radio-button-off'} size={22} color={on ? '#1D4E56' : '#94A3B8'} />
                    </TouchableOpacity>
                  );
                })
              )}
            </View>
            )}

            {step === 'pick' && mode === 'catalog' && (
              <View style={styles.section}>
                <TextInput
                  style={[styles.customInput, { marginBottom: 10 }]}
                  placeholder="Search catalog"
                  placeholderTextColor={isDark ? '#64748B' : '#9CA3AF'}
                  value={search}
                  onChangeText={setSearch}
                />
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }}>
                  {categories.map(cat => (
                    <TouchableOpacity
                      key={cat}
                      onPress={() => setCategory(cat)}
                      style={[styles.addItemBtn, { marginRight: 8 }, category !== cat && { backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(15,23,42,0.05)' }]}
                    >
                      <Text style={[styles.addItemBtnText, category !== cat && { color: isDark ? '#94A3B8' : '#4B5563' }]}>{cat}</Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
                {filteredCatalog.length === 0 && (
                  <Text style={styles.headerSubtitle}>No catalog items. Use Custom Items instead.</Text>
                )}
                {filteredCatalog.slice(0, 200).map((item: any) => {
                  const inCart = cart.find(c => c.id === item.id);
                  return (
                    <TouchableOpacity
                      key={item.id}
                      style={[styles.itemCard, { flexDirection: 'row', alignItems: 'center', padding: 12 }, inCart && styles.photoBtnActive]}
                      onPress={() => addToCart(item)}
                    >
                      {item.photo_url ? (
                        <Image source={{ uri: resolveStorageUrl(item.photo_url) }} style={{ width: 44, height: 44, borderRadius: 8, marginRight: 10 }} cachePolicy="memory-disk" transition={150} />
                      ) : (
                        <View
                          style={{
                            width: 44,
                            height: 44,
                            borderRadius: 8,
                            marginRight: 10,
                            backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(15,23,42,0.05)',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          <Ionicons name="cube-outline" size={20} color="#64748B" />
                        </View>
                      )}
                      <View style={{ flex: 1 }}>
                        <Text style={styles.dropdownText} numberOfLines={2}>{item.name}</Text>
                        <Text style={styles.headerSubtitle}>
                          {item.category || 'General'}
                          {item.unit ? ` • ${item.unit}` : ''}
                          {showPrices && item.estimated_price != null ? ` • ${money(item.estimated_price)}` : ''}
                        </Text>
                      </View>
                      {inCart ? (
                        <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: '#1D4E56', borderRadius: 14, paddingHorizontal: 4, height: 36 }}>
                          <TouchableOpacity onPress={() => (inCart.quantity <= 1 ? removeFromCart(item.id) : updateCartQty(item.id, -1))} style={{ width: 30, alignItems: 'center' }} accessibilityLabel="Less">
                            <Ionicons name={inCart.quantity <= 1 ? 'trash-outline' : 'remove'} size={16} color="#fff" />
                          </TouchableOpacity>
                          <Text style={{ fontFamily: 'Urbanist-Bold', color: '#fff', minWidth: 22, textAlign: 'center' }}>{inCart.quantity}</Text>
                          <TouchableOpacity onPress={() => updateCartQty(item.id, 1)} style={{ width: 30, alignItems: 'center' }} accessibilityLabel="More">
                            <Ionicons name="add" size={18} color="#fff" />
                          </TouchableOpacity>
                        </View>
                      ) : (
                        <View style={{ borderWidth: 1.5, borderColor: '#1D4E56', borderRadius: 12, paddingHorizontal: 14, height: 34, alignItems: 'center', justifyContent: 'center' }}>
                          <Text style={{ color: '#1D4E56', fontFamily: 'Urbanist-Bold', fontSize: 12 }}>ADD</Text>
                        </View>
                      )}
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}

            {/* Items List (custom / free-text) */}
            {step === 'pick' && mode === 'custom' && (
            <View style={styles.section}>
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionLabel}>Items</Text>
                <TouchableOpacity style={styles.addItemBtn} onPress={addNewItem}>
                  <Ionicons name="add" size={18} color="#10B981" />
                  <Text style={styles.addItemBtnText}>Add Item</Text>
                </TouchableOpacity>
              </View>

              {items.map((item, index) => (
                <View key={item.id} style={styles.itemCard}>
                  <View style={styles.itemHeader}>
                    <Text style={styles.itemNumber}>Item {index + 1}</Text>
                    {items.length > 1 && (
                      <TouchableOpacity onPress={() => removeItem(item.id)} style={styles.removeItemBtn}>
                        <Ionicons name="trash-outline" size={18} color="#EF4444" />
                      </TouchableOpacity>
                    )}
                  </View>

                  <TextInput
                    style={[styles.customInput, { marginBottom: 10 }]}
                    placeholder="Item Name (e.g. 50W LED Bulb)"
                    placeholderTextColor={isDark ? '#64748B' : '#9CA3AF'}
                    value={item.name}
                    onChangeText={(v) => updateItem(item.id, 'name', v)}
                  />

                  <View style={styles.row}>
                    <View style={{ flex: 1 }}>
                      <SelectField
                        title="Unit"
                        placeholder="Unit"
                        value={item.unit}
                        onChange={(v) => updateItem(item.id, 'unit', v)}
                        allowCustom
                        searchPlaceholder="Type any unit, e.g. Ltr, Kg, Bundle"
                        customSub="Use this unit"
                        options={unitOptions(item.unit)}
                        style={{ marginBottom: 0, minHeight: 46 }}
                      />
                    </View>
                    <TextInput
                      style={[styles.customInput, { width: 80 }]}
                      placeholder="Qty"
                      placeholderTextColor={isDark ? '#64748B' : '#9CA3AF'}
                      keyboardType="number-pad"
                      value={item.quantity}
                      onChangeText={(v) => updateItem(item.id, 'quantity', v)}
                    />
                  </View>

                  <TextInput
                    style={[styles.customInput, { marginTop: 10, height: 60, textAlignVertical: 'top' }]}
                    placeholder="Details, Specs, or Comments"
                    placeholderTextColor={isDark ? '#64748B' : '#9CA3AF'}
                    multiline
                    value={item.description}
                    onChangeText={(v) => updateItem(item.id, 'description', v)}
                  />

                  <TextInput
                    style={[styles.customInput, { marginTop: 10 }]}
                    placeholder="Purchase Links (comma separated)"
                    placeholderTextColor={isDark ? '#64748B' : '#9CA3AF'}
                    value={item.links}
                    onChangeText={(v) => updateItem(item.id, 'links', v)}
                  />

                  <View style={{ flexDirection: 'row', gap: 12, marginTop: 10 }}>
                    <TouchableOpacity
                      style={[styles.photoBtn, item.photo && styles.photoBtnActive]}
                      onPress={() => pickItemPhoto(item.id)}
                      disabled={compressingItemId === item.id}
                    >
                      {compressingItemId === item.id ? (
                        <ActivityIndicator size="small" color="#10B981" />
                      ) : (
                        <Ionicons name="camera-outline" size={20} color={item.photo ? '#10B981' : '#64748B'} />
                      )}
                      <Text style={[styles.photoBtnText, item.photo && { color: green }]}>
                        {item.photo ? 'Photo Selected' : 'Add Photo'}
                      </Text>
                    </TouchableOpacity>
                    {item.photo && (
                      <TouchableOpacity
                        style={styles.removePhotoBtn}
                        onPress={() => updateItem(item.id, 'photo', null)}
                      >
                        <Ionicons name="trash-outline" size={20} color="#EF4444" />
                      </TouchableOpacity>
                    )}
                  </View>

                  {item.photo && (
                    <Image source={{ uri: item.photo }} style={styles.previewImage} contentFit="cover" transition={150} />
                  )}
                </View>
              ))}
            </View>
            )}
          </ScrollView>
        )}

        {/* Footer */}
        {!isLoading && (
          <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 16) }]}>
            {step === 'pick' ? (
              <TouchableOpacity
                style={[styles.submitBtn, !hasValidItems && styles.submitBtnDisabled]}
                onPress={() => { reviewOpenedAt.current = Date.now(); setStep('review'); }}
                disabled={!hasValidItems}
              >
                <Text style={[styles.submitBtnText, !hasValidItems && styles.submitBtnTextDisabled]}>
                  {hasValidItems
                    ? `Review order · ${cart.length + customCount} item${cart.length + customCount === 1 ? '' : 's'}${showPrices && cartTotal ? ` · ${money(cartTotal)}` : ''}`
                    : mode === 'custom' ? 'Enter an item name to continue' : 'Pick items to continue'}
                </Text>
                {hasValidItems ? <Ionicons name="arrow-forward" size={18} color="#FFF" /> : null}
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                style={[styles.submitBtn, (!hasValidItems || !selectedProcurementId || isSubmitting) && styles.submitBtnDisabled]}
                onPress={handleSubmit}
                disabled={!hasValidItems || !selectedProcurementId || isSubmitting}
              >
                {isSubmitting ? (
                  <ActivityIndicator color="#FFF" />
                ) : (
                  <>
                    <Text style={[styles.submitBtnText, (!hasValidItems || !selectedProcurementId) && styles.submitBtnTextDisabled]}>{selectedProcurementId ? 'Send request' : 'Pick procurement staff'}</Text>
                    <Ionicons name="paper-plane-outline" size={18} color="#FFF" />
                  </>
                )}
              </TouchableOpacity>
            )}
          </View>
        )}
      </KeyboardAvoidingView>
      {Platform.OS === 'android' && <AppToast />}
    </Modal>
  );
}

const makeStyles = (isDark: boolean) => StyleSheet.create({
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingBottom: 16,
    backgroundColor: isDark ? '#0F1521' : '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(15,23,42,0.08)',
  },
  backBtn: {
    width: 40,
    height: 40,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(15,23,42,0.05)',
    borderRadius: 20,
  },
  headerTitle: {
    fontFamily: 'Poppins-SemiBold', fontSize: 18,
    color: isDark ? '#FFF' : '#1D1D1F',
  },
  headerSubtitle: {
    fontSize: 12,
    color: isDark ? 'rgba(255,255,255,0.5)' : '#6B7280',
    marginTop: 2,
  },
  centered: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  content: {
    padding: 20,
  },
  section: {
    marginBottom: 24,
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  sectionLabel: {
    fontFamily: 'Urbanist-Bold', fontSize: 13,
    color: isDark ? 'rgba(255,255,255,0.7)' : '#4B5563',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  addItemBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: 'rgba(16,185,129,0.1)',
    borderRadius: 8,
  },
  addItemBtnText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 12,
    color: isDark ? '#10B981' : '#047857',
  },
  budgetCard: {
    flex: 1,
    padding: 16,
    borderRadius: 16,
    backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : '#FFFFFF',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.10)',
    alignItems: 'center',
  },
  budgetCardActive: {
    backgroundColor: 'rgba(124,185,168,0.1)',
    borderColor: 'rgba(124,185,168,0.3)',
  },
  budgetCardText: {
    marginTop: 8,
    fontFamily: 'Urbanist-SemiBold', fontSize: 12,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 16,
  },
  budgetCardTextActive: {
    color: isDark ? '#708F96' : '#4A6168',
  },
  dropdownTrigger: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : '#FFFFFF',
    borderRadius: 12,
    padding: 16,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.10)',
  },
  dropdownText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 15,
    color: isDark ? '#FFF' : '#1D1D1F',
  },
  dropdownPlaceholder: {
    fontSize: 15,
    color: '#64748B',
  },
  dropdownMenu: {
    marginTop: 8,
    backgroundColor: isDark ? '#1E293B' : '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(15,23,42,0.10)',
    overflow: 'hidden',
  },
  dropdownItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(15,23,42,0.08)',
  },
  dropdownItemActive: {
    backgroundColor: 'rgba(16,185,129,0.05)',
  },
  dropdownItemText: {
    fontSize: 15,
    color: isDark ? '#FFF' : '#1D1D1F',
  },
  itemCard: {
    backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.10)',
  },
  itemHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  itemNumber: {
    fontFamily: 'Urbanist-Bold', fontSize: 14,
    color: isDark ? 'rgba(255,255,255,0.7)' : '#4B5563',
  },
  removeItemBtn: {
    padding: 4,
  },
  row: {
    flexDirection: 'row',
    gap: 12,
  },
  customInput: {
    backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.10)',
    paddingHorizontal: 16,
    paddingVertical: 14,
    color: isDark ? '#FFF' : '#1D1D1F',
    fontSize: 15,
  },
  photoBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.10)',
  },
  photoBtnActive: {
    backgroundColor: 'rgba(16,185,129,0.08)',
    borderColor: 'rgba(16,185,129,0.25)',
  },
  photoBtnText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 14,
    color: '#64748B',
  },
  removePhotoBtn: {
    width: 50,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(239,68,68,0.1)',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(239,68,68,0.2)',
  },
  previewImage: {
    width: '100%',
    height: 120,
    borderRadius: 12,
    marginTop: 10,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(15,23,42,0.10)',
  },
  footer: {
    paddingTop: 16,
    paddingHorizontal: 20,
    backgroundColor: isDark ? '#0F1521' : '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(15,23,42,0.08)',
  },
  submitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#1D4E56',
    paddingVertical: 17,
    borderRadius: 18,
  },
  // Readable while disabled (white at 50% on teal read as broken, 2026-12-01): a solid muted button with dark text.
  submitBtnDisabled: {
    backgroundColor: isDark ? '#2A3438' : '#DCE5E7',
  },
  submitBtnTextDisabled: {
    color: isDark ? '#9AA9AD' : '#5A6B70',
  },
  submitBtnText: {
    fontFamily: 'Urbanist-Bold', fontSize: 16,
    color: '#FFF',
  },
});

const sentStyles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: '#F3F6F7' },
  halo: { width: 132, height: 132, borderRadius: 66, backgroundColor: '#E1ECEE', alignItems: 'center', justifyContent: 'center' },
  circle: { width: 104, height: 104, borderRadius: 52, backgroundColor: '#1D4E56', alignItems: 'center', justifyContent: 'center' },
  title: { fontFamily: 'Poppins-SemiBold', fontSize: 24, color: '#1A2332', marginTop: 22 },
  meta: { fontFamily: 'Urbanist-SemiBold', fontSize: 14, color: '#64748B', marginTop: 6 },
  card: { alignSelf: 'stretch', backgroundColor: '#FFF', borderRadius: 26, padding: 18, marginTop: 26 },
  cardTitle: { fontFamily: 'Poppins-SemiBold', fontSize: 15, color: '#1A2332' },
  hint: { fontFamily: 'Urbanist-SemiBold', fontSize: 13, color: '#64748B', textAlign: 'center', marginTop: 14 },
  footer: { flexDirection: 'row', gap: 10, paddingHorizontal: 20, paddingTop: 12, paddingBottom: 34, backgroundColor: '#FFF' },
  ghost: { flex: 1, height: 54, borderRadius: 18, backgroundColor: '#F1F5F9', alignItems: 'center', justifyContent: 'center' },
  ghostText: { fontFamily: 'Poppins-SemiBold', fontSize: 15, color: '#1A2332' },
  primary: { flex: 1.4, height: 54, borderRadius: 18, backgroundColor: '#1D4E56', alignItems: 'center', justifyContent: 'center' },
  primaryText: { fontFamily: 'Poppins-SemiBold', fontSize: 15, color: '#FFF' },
});
