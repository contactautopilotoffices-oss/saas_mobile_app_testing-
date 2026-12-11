/**
 * Stock — store home, every role (owner 2026-11-20: the new design replaces the old stock screen for all roles).
 *
 * Figma (mobile-studio/design-workspace/figma/04 Stock):
 *   01 Stock store home   → this screen (hero, restock strip, Take / Add switch, category chips, item grid)
 *   02 Stock items in cart → ADD becomes a stepper + the floating "N items · Stock OUT · Review" bar (CartBar)
 *   03 Sheet Move order    → MoveOrderSheet (per-item qty, per-item note, one movement per item)
 *   04 Add or take one item → RecordMovement (tap a tile)
 * Figma is the look; web (saas_one) decides the steps and rules — swaps from
 * mobile-studio/engineering/figma-services-flow-check-2026-11-20.md:
 *   - low = quantity < (min_threshold || 10), out = 0 (web StockDashboard / StockItemList);
 *   - quantities are any number (web input step "any"), no 0.5 steps; add / remove need qty > 0,
 *     a recount (Update stock → POST /api/stock/current, 'adjust') may set 0;
 *   - the cart is web's move order (frontend/components/stock/BarcodeScannerModal.tsx): one IN / OUT for
 *     the order, per-item quantity and note, one POST per item; "Cannot take more than current stock (x)";
 *   - item photos: procurement_catalog.photo_url via getItems(withInsights), else a category icon;
 *   - store name has no source: property name + the most used item location;
 *   - items on the old list are locked (server 409): the Old stock list opens read-only.
 * Access: the route is gated by utils/roleNavFilter (stock module) in the property layout; every write is
 * re-checked by the server (canManageStock = internal property member); Stock settings only when the server
 * says can_manage_settings; add / import / edit / delete only on the property's own list (a requisition
 * list is owned by procurement, web StockItemList canEditItems).
 * Kept from the old screen (all reachable from the header): scanner (move order by scan), Update stock
 * (recount), history, reports + Excel export, QR labels PDF, add item, bulk import, select + delete,
 * stock settings, old stock list, item barcode / QR, share one QR label, edit / delete item.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useModuleBack } from '@/lib/useModuleBack';
import { View, Text, StyleSheet, Pressable, TextInput, ScrollView, FlatList, RefreshControl, ActivityIndicator, Alert, Modal, StatusBar, useWindowDimensions } from 'react-native';
import { useGlobalSearchParams, Stack } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { LinearGradient } from 'expo-linear-gradient';
import {
  QrCode,
  Search,
  X,
  MoreHorizontal,
  ChevronRight,
  ChevronLeft,
  Package,
  ScanLine,
  ClipboardList,
  History,
  BarChart3,
  FileText,
  Plus,
  Upload,
  CheckSquare,
  Archive,
  Settings,
  Trash2,
  CloudOff,
} from 'lucide-react-native';
import { LightThemeScope } from '@/context/ThemeContext';
import { useAuth } from '@/hooks/useAuth';
import { useNetworkStatus } from '@/hooks/useNetworkStatus';
import { Segmented, FilterChip, EmptyState } from '@/components/ops/primitives';
import { OpsSkeleton } from '@/components/ops/States';
import { OpsSheet } from '@/components/ops/Sheets';
import { OC, OF, shadowCard } from '@/components/ops/theme';
import { stockService, type StockItem, type StockMovement } from '@/services/stockService';
import { toast } from '@/lib/toast';
import { haptics } from '@/lib/haptics';
import BulkImportModal from '@/components/stock/BulkImportModal';
import StockScannerModal from '@/components/stock/StockScannerModal';
import { StockHistoryModal } from '@/components/stock/StockHistoryModal';
import CurrentStockModal from '@/components/stock/CurrentStockModal';
import StockQRSheetModal from '@/components/stock/StockQRSheetModal';
import StockReportView from '@/components/stock/StockReportView';
import StockItemEditModal from '@/components/stock/StockItemEditModal';
import StockSettingsModal from '@/components/stock/StockSettingsModal';
import { bulkDeleteStockItems, shareItemQr } from '@/components/stock/stockItemActions';
import type { Direction } from '@/components/stock/move/moveStockTypes';
import { healthOf, lookOf } from '@/components/stock/v2/stockLook';
import { useMoveCart, cartRowError } from '@/components/stock/v2/useMoveCart';
import StockHero from '@/components/stock/v2/StockHero';
import ItemTile from '@/components/stock/v2/ItemTile';
import CartBar from '@/components/stock/v2/CartBar';
import MoveOrderSheet from '@/components/stock/v2/MoveOrderSheet';
import RecordMovement, { type ItemAction } from '@/components/stock/v2/RecordMovement';
import ItemCodeSheet from '@/components/stock/v2/ItemCodeSheet';
import AddItemSheet from '@/components/stock/v2/AddItemSheet';

// Properties whose requisition list was synced this app session (web StockDashboard runs the
// requisition-items POST once per property). Module-level so remounting the screen doesn't re-POST.
const syncedRequisitionProperties = new Set<string>();

type Mode = 'live' | 'old';
type Tool = 'scan' | 'recount' | 'history' | 'reports' | 'qr' | 'add' | 'import' | 'select' | 'old' | 'settings';

const shortCat = (c: string) => c.replace(/ Expenses?( Sources)?$/i, '');
const DAY_MS = 24 * 60 * 60 * 1000;

export default function StockRoute() {
  useModuleBack(); // Android back from the module's main screen (owner 2026-11-20)
  // Figma 04 Stock is a light design; reused stock modals read useTheme(), so force the light palette here.
  return (
    <LightThemeScope>
      <StockHome />
    </LightThemeScope>
  );
}

function StockHome() {
  const { propertyId: rawPid } = useGlobalSearchParams<{ propertyId: string }>();
  const pid = String(rawPid || '');
  const { user, membership } = useAuth();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const qc = useQueryClient();
  const { isOffline } = useNetworkStatus();

  const [mode, setMode] = useState<Mode>('live');
  const [category, setCategory] = useState<string | null>(null);
  const [restockOnly, setRestockOnly] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [q, setQ] = useState('');
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [deleting, setDeleting] = useState(false);
  const [openItem, setOpenItem] = useState<StockItem | null>(null);
  const [codeItem, setCodeItem] = useState<StockItem | null>(null);
  const [editItem, setEditItem] = useState<StockItem | null>(null);
  const [tools, setTools] = useState(false);
  const [review, setReview] = useState(false);
  const [scanner, setScanner] = useState(false);
  const [modal, setModal] = useState<Tool | null>(null);
  const [reportKey, setReportKey] = useState(0);

  // ── Data ────────────────────────────────────────────────────────────────────
  // The list the property uses (GET /api/stock/items), with the catalog photo and 30-day use.
  const itemsQ = useQuery({
    queryKey: ['stock', pid, 'home', 'insights'],
    enabled: !!pid,
    staleTime: 60_000,
    queryFn: async () => {
      const r = await stockService.getItems(pid, { withInsights: true });
      if (!r.success) throw new Error(String(r.error || 'Could not load stock'));
      return { items: (r.data ?? []) as StockItem[], itemSource: r.itemSource ?? 'legacy' };
    },
  });
  const settingsQ = useQuery({
    queryKey: ['stock', pid, 'settings'],
    enabled: !!pid,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const res = await stockService.getStockSettings(pid);
      return res.success && res.data
        ? res.data
        : { itemSource: 'legacy' as const, oldItemCount: 0, organizationId: null, canManageSettings: false, propertyName: null, propertyCode: null };
    },
  });
  // Last 7 days of movements for the hero (Figma 01 "LAST 7 DAYS").
  const weekQ = useQuery({
    queryKey: ['stock', pid, 'movements', '7d'],
    enabled: !!pid && mode === 'live',
    staleTime: 60_000,
    queryFn: async () => {
      const r = await stockService.getMovements(pid, 1000, { startDate: new Date(Date.now() - 7 * DAY_MS).toISOString() });
      if (!r.success) throw new Error(String(r.error || 'Could not load movements'));
      return (r.data ?? []) as StockMovement[];
    },
  });
  const historyQ = useQuery({
    queryKey: ['stock', pid, 'movements', 'recent'],
    enabled: !!pid && modal === 'history',
    staleTime: 30_000,
    queryFn: async () => {
      const r = await stockService.getMovements(pid);
      return (r.success ? r.data ?? [] : []) as StockMovement[];
    },
  });
  const oldQ = useQuery({
    queryKey: ['stock', pid, 'old'],
    enabled: !!pid && mode === 'old',
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const r = await stockService.getItems(pid, { source: 'legacy' });
      return (r.success ? r.data ?? [] : []) as StockItem[];
    },
  });

  const items = itemsQ.data?.items ?? [];
  const isRequisitionList = itemsQ.data?.itemSource === 'catalog';
  const settings = settingsQ.data;
  const showOldStock = isRequisitionList && (settings?.oldItemCount ?? 0) > 0;
  const canManageSettings = !!settings?.canManageSettings && !!settings?.organizationId;
  const canEditItems = !isRequisitionList && mode === 'live';
  const propertyName =
    (settings?.propertyName || settings?.propertyCode || (membership?.properties?.find((p: any) => p.id === pid) as any)?.name || '').replace(/[\s,]+$/, '') || undefined;

  useEffect(() => {
    if (mode === 'old' && !showOldStock && settingsQ.isSuccess && itemsQ.isSuccess) setMode('live');
  }, [mode, showOldStock, settingsQ.isSuccess, itemsQ.isSuccess]);

  const refreshAll = useCallback(async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['stock', pid] }),
      qc.invalidateQueries({ queryKey: ['ops', 'stock', pid] }),
    ]);
    setReportKey((k) => k + 1);
  }, [qc, pid]);

  // Items procurement added to this property's requisition list since the last visit (web StockDashboard
  // requisition-items POST, once per property while on that list, at most once per app session).
  useEffect(() => {
    if (!pid || !isRequisitionList || syncedRequisitionProperties.has(pid)) return;
    syncedRequisitionProperties.add(pid);
    stockService
      .syncRequisitionItems(pid)
      .then((res) => {
        if (res.success && (res.data?.added ?? 0) > 0) itemsQ.refetch();
      })
      .catch(() => undefined);
  }, [pid, isRequisitionList]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Move-order cart (on-device draft shared with the scanner) ────────────────
  const cart = useMoveCart(pid);
  useEffect(() => {
    if (itemsQ.data) cart.syncStock(itemsQ.data.items);
  }, [itemsQ.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const cartById = useMemo(() => new Map(cart.items.map((i) => [i.id, i])), [cart.items]);
  const cartProblems = cart.items.filter((i) => cartRowError(i, cart.direction)).length;

  // ── Derived ─────────────────────────────────────────────────────────────────
  const counts = useMemo(() => {
    let out = 0;
    let low = 0;
    for (const i of items) {
      const h = healthOf(i);
      if (h === 'out') out++;
      else if (h === 'low') low++;
    }
    return { out, low };
  }, [items]);
  const week = useMemo(() => {
    let added = 0;
    let taken = 0;
    for (const m of weekQ.data ?? []) {
      const c = Math.abs(Number(m.quantity_change) || 0);
      if (m.action === 'add') added += c;
      else if (m.action === 'remove') taken += c;
    }
    return { added: Math.round(added * 1000) / 1000, taken: Math.round(taken * 1000) / 1000 };
  }, [weekQ.data]);
  // "TOWER A · HOUSEKEEPING STORE": property name + the location most items carry.
  const storeLabel = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of items) if (i.location?.trim()) m.set(i.location.trim(), (m.get(i.location.trim()) || 0) + 1);
    const top = [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    return [propertyName, top].filter(Boolean).join(' · ').toUpperCase();
  }, [items, propertyName]);

  const list = mode === 'old' ? oldQ.data ?? [] : items;
  const categories = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of list) m.set(i.category || 'Other', (m.get(i.category || 'Other') || 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
  }, [list]);
  const term = q.trim().toLowerCase();
  const visible = useMemo(() => {
    const rank = (i: StockItem) => (healthOf(i) === 'out' ? 0 : healthOf(i) === 'low' ? 1 : 2);
    const l = list.filter(
      (i) =>
        (!category || (i.category || 'Other') === category) &&
        (!restockOnly || mode === 'old' || healthOf(i) !== 'ok') &&
        (!term || i.name.toLowerCase().includes(term) || (i.item_code || '').toLowerCase().includes(term) || (i.location || '').toLowerCase().includes(term))
    );
    return restockOnly ? [...l].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name)) : l;
  }, [list, category, restockOnly, term, mode]);

  // ── Actions ─────────────────────────────────────────────────────────────────
  const onAdd = useCallback(
    (item: StockItem) => {
      // Taking needs stock: web refuses OUT beyond current stock, so an empty item is not put in a Take order.
      if (cart.direction === 'OUT' && (Number(item.quantity) || 0) <= 0) {
        haptics.warning();
        toast.warning(`${item.name} is out of stock`, 'Switch to Add stock to record a delivery.');
        return;
      }
      haptics.tap();
      cart.add(item);
    },
    [cart.direction, cart.add] // eslint-disable-line react-hooks/exhaustive-deps
  );
  const onStep = useCallback((id: string, d: number) => cart.step(id, d, true), [cart.step]); // eslint-disable-line react-hooks/exhaustive-deps
  // The scanner reads the same move-order draft on open: write the cart first so it sees every item.
  const openScanner = useCallback(async () => {
    await cart.flush();
    setScanner(true);
  }, [cart.flush]); // eslint-disable-line react-hooks/exhaustive-deps
  const onOpen = useCallback(
    (item: StockItem) => {
      if (selecting) {
        setSelectedIds((prev) => {
          const next = new Set(prev);
          if (next.has(item.id)) next.delete(item.id);
          else next.add(item.id);
          return next;
        });
        return;
      }
      setOpenItem(item);
    },
    [selecting]
  );
  const exitSelection = () => {
    setSelecting(false);
    setSelectedIds(new Set());
  };
  useEffect(() => {
    if (!canEditItems) exitSelection();
  }, [canEditItems]);

  const deleteOne = (item: StockItem) => {
    Alert.alert('Delete item', `Are you sure you want to delete "${item.name}"?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          const res = await stockService.deleteItem(item.id, pid);
          if (!res.success) {
            toast.fromError(res.error, "Couldn't delete the item.");
            return;
          }
          cart.remove(item.id);
          await refreshAll();
          toast.success('Item deleted');
        },
      },
    ]);
  };
  const bulkDelete = () => {
    const ids = visible.filter((i) => selectedIds.has(i.id)).map((i) => i.id);
    if (!ids.length) return;
    Alert.alert('Delete items', `Are you sure you want to delete ${ids.length} item(s)? Stock movement history will be preserved.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          if (deleting) return;
          setDeleting(true);
          try {
            const n = await bulkDeleteStockItems(pid, ids);
            ids.forEach((id) => cart.remove(id));
            exitSelection();
            await refreshAll();
            toast.success(`${n} item(s) deleted`);
          } catch (err) {
            toast.fromError(err, "Couldn't delete the items.");
          } finally {
            setDeleting(false);
          }
        },
      },
    ]);
  };
  const shareQr = async (item: StockItem) => {
    try {
      const kind = await shareItemQr({ id: item.id, name: item.name, item_code: item.item_code, barcode: item.barcode, category: item.category }, propertyName);
      if (kind === 'html') toast.info('Shared as HTML', 'PDF export is not available in this build. Open the file in a browser to print it.');
    } catch (err) {
      toast.fromError(err, "Couldn't create the QR code.");
    }
  };
  const onItemAction = (a: ItemAction, item: StockItem) => {
    setOpenItem(null);
    // Let the item screen close before the next sheet opens (one modal at a time).
    setTimeout(() => {
      if (a === 'edit') setEditItem(item);
      else if (a === 'delete') deleteOne(item);
      else if (a === 'qr') setCodeItem(item);
      else shareQr(item);
    }, 320);
  };
  const runTool = (t: Tool) => {
    setTools(false);
    setTimeout(() => {
      if (t === 'scan') openScanner();
      else if (t === 'select') {
        setMode('live');
        setSelecting(true);
      } else if (t === 'old') {
        exitSelection();
        setCategory(null);
        setRestockOnly(false);
        setMode((m) => (m === 'old' ? 'live' : 'old'));
      } else setModal(t);
    }, 260);
  };

  // ── Layout ──────────────────────────────────────────────────────────────────
  const navSpace = Math.max(insets.bottom, 12) + 70;
  const gap = 12;
  const tileW = Math.floor((Math.min(width, 640) - 40 - gap) / 2);
  const loading = itemsQ.isLoading && !itemsQ.data;
  const loadError = !itemsQ.data && itemsQ.error;

  const header = (
    <View style={{ gap: 14, marginBottom: 14 }}>
      <View style={s.head}>
        <View style={{ flex: 1, marginRight: 10 }}>
          {storeLabel ? (
            <Text style={s.eyebrow} numberOfLines={1}>
              {storeLabel}
            </Text>
          ) : null}
          <Text style={s.title}>{mode === 'old' ? 'Old stock' : 'Stock'}</Text>
        </View>
        {mode === 'live' ? (
          <Pressable onPress={openScanner} style={s.round} accessibilityLabel="Scan item codes">
            <QrCode size={21} color={OC.text} />
          </Pressable>
        ) : null}
        <Pressable
          onPress={() => {
            setSearchOpen((o) => !o);
            if (searchOpen) setQ('');
          }}
          style={[s.round, searchOpen && { backgroundColor: OC.navy }]}
          accessibilityLabel={searchOpen ? 'Close search' : 'Search items'}
        >
          {searchOpen ? <X size={20} color="#fff" /> : <Search size={20} color={OC.text} />}
        </Pressable>
        <Pressable onPress={() => setTools(true)} style={s.round} accessibilityLabel="Stock tools">
          <MoreHorizontal size={20} color={OC.text} />
        </Pressable>
      </View>

      {searchOpen ? (
        <View style={s.search}>
          <Search size={17} color={OC.textSoft} />
          <TextInput value={q} onChangeText={setQ} placeholder="Search item, code or location" placeholderTextColor={OC.textSoft} style={s.searchInput} autoFocus returnKeyType="search" />
          {q ? (
            <Pressable onPress={() => setQ('')} hitSlop={10} accessibilityLabel="Clear search">
              <X size={16} color={OC.textMuted} />
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {isOffline ? (
        <View style={s.offline}>
          <CloudOff size={14} color={OC.textMuted} />
          <Text style={s.offlineText}>Offline · showing the last loaded stock</Text>
        </View>
      ) : null}

      {mode === 'old' ? (
        <View style={[s.banner, { backgroundColor: '#FEF6E4' }]}>
          <Archive size={16} color={OC.warningText} />
          <Text style={[s.bannerText, { color: OC.warningText }]}>Your stock list before the switch to requisition items. Kept with its full history; nothing here can be changed.</Text>
          <Pressable onPress={() => setMode('live')} hitSlop={8}>
            <Text style={s.bannerLink}>Back</Text>
          </Pressable>
        </View>
      ) : (
        <>
          <StockHero added={week.added} taken={week.taken} items={items.length} loading={weekQ.isLoading} onPress={() => setModal('history')} />
          {counts.out + counts.low > 0 ? (
            <Pressable onPress={() => setRestockOnly((r) => !r)} style={[s.strip, restockOnly && s.stripOn]} accessibilityRole="button" accessibilityState={{ selected: restockOnly }}>
              <View style={s.stripDot} />
              <Text style={s.stripText} numberOfLines={1}>
                {counts.out} out of stock · {counts.low} running low
              </Text>
              <Text style={s.stripLink}>{restockOnly ? 'Show all' : 'See list'}</Text>
              <ChevronRight size={15} color={OC.errorText} />
            </Pressable>
          ) : items.length ? (
            <View style={[s.strip, { borderColor: '#BBF7D0' }]}>
              <View style={[s.stripDot, { backgroundColor: OC.success }]} />
              <Text style={s.stripText}>Every item is above its minimum</Text>
            </View>
          ) : null}
          {isRequisitionList ? (
            <View style={[s.banner, { backgroundColor: '#EAF1FE' }]}>
              <Text style={[s.bannerText, { color: '#1D4ED8' }]}>
                Items on your monthly requisition list. Delivery challans add to them automatically; use Update stock in ⋯ to enter what is in the store now.
              </Text>
            </View>
          ) : null}
          <Segmented<Direction>
            value={cart.direction}
            onChange={cart.setDirection}
            options={[
              { key: 'OUT', label: '− Take stock' },
              { key: 'IN', label: '+ Add stock' },
            ]}
          />
        </>
      )}

      {categories.length > 1 || category || restockOnly ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -20 }} contentContainerStyle={{ paddingHorizontal: 20 }}>
          {restockOnly && mode === 'live' ? <FilterChip label="Needs restock  ✕" active onPress={() => setRestockOnly(false)} /> : null}
          <FilterChip label="All" active={!category} onPress={() => setCategory(null)} />
          {categories.map((c) => (
            <FilterChip key={c} label={shortCat(c)} icon={lookOf(c).Icon} active={category === c} onPress={() => setCategory(category === c ? null : c)} />
          ))}
        </ScrollView>
      ) : null}

      {selecting ? (
        <View style={s.selectBar}>
          <Pressable
            onPress={() => setSelectedIds(visible.length && visible.every((i) => selectedIds.has(i.id)) ? new Set() : new Set(visible.map((i) => i.id)))}
            style={s.selectBtn}
          >
            <CheckSquare size={15} color={OC.text} />
            <Text style={s.selectText}>{visible.length && visible.every((i) => selectedIds.has(i.id)) ? 'None' : 'All'}</Text>
          </Pressable>
          <Pressable onPress={exitSelection} style={s.selectBtn}>
            <X size={15} color={OC.text} />
            <Text style={s.selectText}>Cancel</Text>
          </Pressable>
          <Pressable onPress={bulkDelete} disabled={deleting || selectedIds.size === 0} style={[s.selectBtn, s.deleteBtn, (deleting || selectedIds.size === 0) && { opacity: 0.5 }]}>
            {deleting ? <ActivityIndicator size="small" color={OC.errorText} /> : <Trash2 size={15} color={OC.errorText} />}
            <Text style={[s.selectText, { color: OC.errorText }]}>Delete {selectedIds.size}</Text>
          </Pressable>
        </View>
      ) : null}

      {list.length ? (
        <Text style={s.count}>
          {visible.length} {visible.length === 1 ? 'item' : 'items'}
          {term ? ` for “${q.trim()}”` : ''}
          {restockOnly && mode === 'live' ? ' · out first' : ''}
        </Text>
      ) : null}
    </View>
  );

  const empty =
    mode === 'old' && oldQ.isLoading ? (
      <OpsSkeleton count={5} style={{ marginTop: 12 }} />
    ) : list.length === 0 ? (
      <View>
        <EmptyState
          icon={Package}
          title={mode === 'old' ? 'No old stock items' : isRequisitionList ? 'No requisition items yet' : 'Your inventory is waiting to be added'}
          sub={
            mode === 'old'
              ? undefined
              : isRequisitionList
                ? 'No requisitions have been requested for this property.'
                : 'Add consumables, spare parts and tools to track stock levels.'
          }
        />
        {canEditItems ? (
          <Pressable onPress={() => setModal('add')} style={[s.cta, { alignSelf: 'center', paddingHorizontal: 24 }]}>
            <Plus size={18} color="#fff" />
            <Text style={s.ctaText}>Add stock item</Text>
          </Pressable>
        ) : null}
      </View>
    ) : (
      <View style={s.noMatch}>
        <Package size={26} color={OC.textSoft} />
        <Text style={s.noMatchText}>{restockOnly && !term && !category ? 'Nothing is below its minimum.' : 'No item matches.'}</Text>
        <Pressable
          onPress={() => {
            setQ('');
            setCategory(null);
            setRestockOnly(false);
          }}
        >
          <Text style={s.bannerLink}>Clear filters</Text>
        </Pressable>
      </View>
    );

  const toolRows: { key: Tool; icon: any; label: string; sub: string; show: boolean }[] = [
    { key: 'scan', icon: ScanLine, label: 'Scan to move', sub: 'Camera, photo or typed code into the move order', show: mode === 'live' },
    { key: 'recount', icon: ClipboardList, label: 'Update stock', sub: 'Count what is in the store now', show: mode === 'live' && items.length > 0 },
    { key: 'history', icon: History, label: 'History', sub: 'Latest stock movements', show: true },
    { key: 'reports', icon: BarChart3, label: 'Reports', sub: 'Use by day, low stock, export to Excel', show: true },
    { key: 'qr', icon: FileText, label: 'QR labels PDF', sub: 'Every item’s QR code on A4', show: items.length > 0 },
    { key: 'add', icon: Plus, label: 'Add item', sub: 'New item on this property’s list', show: canEditItems },
    { key: 'import', icon: Upload, label: 'Import items', sub: 'Excel / CSV upload', show: canEditItems },
    { key: 'select', icon: CheckSquare, label: 'Select items', sub: 'Delete several items', show: canEditItems && items.length > 0 },
    { key: 'old', icon: Archive, label: mode === 'old' ? 'Current stock list' : 'Old stock list', sub: mode === 'old' ? 'Back to the list in use' : 'Read-only list from before requisitions', show: showOldStock },
    { key: 'settings', icon: Settings, label: 'Stock settings', sub: 'Which list each property uses', show: canManageSettings },
  ];

  return (
    <View style={{ flex: 1, backgroundColor: OC.bg }}>
      <Stack.Screen options={{ headerShown: false }} />
      <StatusBar barStyle="dark-content" />
      <LinearGradient colors={[OC.bgTop, OC.bg]} style={StyleSheet.absoluteFill} />

      {loading ? (
        // Skeleton, not a spinner (owner 2026-11-24); shown only before the first data arrives.
        <View style={{ flex: 1, paddingHorizontal: 16, paddingTop: insets.top + 16 }}>
          <OpsSkeleton variant="cards" count={1} />
          <OpsSkeleton count={6} style={{ marginTop: 12 }} />
        </View>
      ) : loadError ? (
        <View style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 20 }}>
          <Pressable onPress={() => itemsQ.refetch()}>
            <EmptyState icon={CloudOff} title="Couldn't load stock" sub="Check your connection and tap to try again." />
          </Pressable>
        </View>
      ) : (
        <FlatList
          data={visible}
          keyExtractor={(i) => i.id}
          numColumns={2}
          columnWrapperStyle={{ gap }}
          ListHeaderComponent={header}
          ListEmptyComponent={empty}
          contentContainerStyle={{ paddingTop: insets.top + 12, paddingHorizontal: 20, paddingBottom: navSpace + (cart.items.length ? 96 : 24), gap }}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          extraData={`${cart.items.length}|${cart.direction}|${selecting}|${selectedIds.size}|${mode}`}
          initialNumToRender={8}
          windowSize={7}
          refreshControl={<RefreshControl refreshing={itemsQ.isRefetching && !itemsQ.isLoading} onRefresh={refreshAll} tintColor={OC.primary} />}
          renderItem={({ item }) => (
            <ItemTile
              item={item}
              width={tileW}
              inCart={cartById.get(item.id)}
              onOpen={onOpen}
              onAdd={onAdd}
              onStep={onStep}
              onType={cart.typeQty}
              readOnly={mode === 'old'}
              selecting={selecting}
              selected={selectedIds.has(item.id)}
            />
          )}
        />
      )}

      {mode === 'live' && !selecting ? (
        <CartBar count={cart.items.length} direction={cart.direction} problems={cartProblems} bottom={navSpace + 8} onReview={() => setReview(true)} />
      ) : null}

      {/* ── Sheets and screens ── */}
      <MoveOrderSheet visible={review} onClose={() => setReview(false)} cart={cart} propertyId={pid} userId={user?.id} onMoved={() => refreshAll()} />

      {openItem ? (
        <RecordMovement
          item={openItem}
          initialKind={cart.direction === 'IN' ? 'add' : 'remove'}
          propertyId={pid}
          userId={user?.id}
          readOnly={mode === 'old'}
          canEdit={canEditItems}
          onClose={() => setOpenItem(null)}
          onRecorded={() => {
            setOpenItem(null);
            refreshAll();
          }}
          onAction={onItemAction}
        />
      ) : null}

      <ItemCodeSheet item={codeItem} readOnly={mode === 'old'} onClose={() => setCodeItem(null)} onChanged={() => itemsQ.refetch()} />

      <OpsSheet visible={tools} onClose={() => setTools(false)} title="Stock tools">
        <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8, paddingBottom: 4 }}>
          {toolRows
            .filter((t) => t.show)
            .map((t) => (
              <ToolRow key={t.key} icon={t.icon} label={t.label} sub={t.sub} onPress={() => runTool(t.key)} />
            ))}
        </ScrollView>
      </OpsSheet>

      <AddItemSheet
        visible={modal === 'add'}
        propertyId={pid}
        onClose={() => setModal(null)}
        onSaved={() => {
          setModal(null);
          refreshAll();
        }}
      />

      <CurrentStockModal
        visible={modal === 'recount'}
        propertyId={pid}
        items={items}
        onClose={() => setModal(null)}
        onSaved={async (updated) => {
          setModal(null);
          await refreshAll();
          toast.success(`Stock updated for ${updated} item${updated === 1 ? '' : 's'}`);
        }}
      />

      <StockQRSheetModal visible={modal === 'qr'} items={items} propertyName={propertyName} onClose={() => setModal(null)} />

      <StockHistoryModal visible={modal === 'history'} onClose={() => setModal(null)} movements={historyQ.data ?? []} />

      <Modal visible={modal === 'reports'} animationType="slide" onRequestClose={() => setModal(null)} statusBarTranslucent>
        <View style={{ flex: 1, backgroundColor: OC.bg }}>
          <ScrollView contentContainerStyle={{ paddingTop: insets.top + 12, paddingBottom: insets.bottom + 24 }}>
            <View style={[s.head, { paddingHorizontal: 20, marginBottom: 12 }]}>
              <Pressable onPress={() => setModal(null)} style={s.round} accessibilityLabel="Back">
                <ChevronLeft size={22} color={OC.text} />
              </Pressable>
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={[s.title, { fontSize: 22, lineHeight: 28 }]}>Reports</Text>
                {propertyName ? <Text style={s.count}>{propertyName}</Text> : null}
              </View>
            </View>
            {modal === 'reports' ? (
              mode === 'old' ? (
                <StockReportView propertyId={pid} itemSource="legacy" title="Old Stock Analytics" />
              ) : (
                <StockReportView propertyId={pid} refreshKey={reportKey} />
              )
            ) : null}
          </ScrollView>
        </View>
      </Modal>

      <StockItemEditModal
        visible={!!editItem}
        propertyId={pid}
        item={editItem}
        onClose={() => setEditItem(null)}
        onSaved={async () => {
          setEditItem(null);
          await refreshAll();
          toast.success('Item updated');
        }}
      />

      <StockSettingsModal
        visible={modal === 'settings'}
        organizationId={settings?.organizationId ?? null}
        onClose={() => setModal(null)}
        onChanged={(changed) => {
          if (changed === pid) {
            setMode('live');
            refreshAll();
          }
        }}
      />

      <BulkImportModal
        visible={modal === 'import'}
        onClose={() => setModal(null)}
        onSuccess={(n: number) => {
          refreshAll();
          toast.success(`Imported ${n} item${n === 1 ? '' : 's'}`);
        }}
        propertyId={pid}
      />

      <StockScannerModal
        isOpen={scanner}
        onClose={() => {
          setScanner(false);
          // The scanner saves / clears the same move-order draft: pick up what it left.
          cart.reload();
          refreshAll();
        }}
        propertyId={pid}
        userId={user?.id}
      />
    </View>
  );
}

function ToolRow({ icon: Icon, label, sub, onPress }: { icon: any; label: string; sub: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.toolRow, pressed && { opacity: 0.8 }]} accessibilityRole="button">
      <View style={s.toolIcon}>
        <Icon size={18} color={OC.text} />
      </View>
      <View style={{ flex: 1, marginLeft: 12 }}>
        <Text style={s.toolLabel}>{label}</Text>
        <Text style={s.toolSub}>{sub}</Text>
      </View>
      <ChevronRight size={17} color={OC.textSoft} />
    </Pressable>
  );
}

const s = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  eyebrow: { fontFamily: OF.display, fontSize: 13, letterSpacing: 1.2, color: '#8DA0B3' },
  title: { fontFamily: OF.display, fontSize: 30, lineHeight: 38, color: OC.text },
  round: { width: 48, height: 48, borderRadius: 24, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', ...shadowCard },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 48, borderRadius: 16, backgroundColor: '#fff', paddingHorizontal: 14, ...shadowCard },
  searchInput: { flex: 1, fontFamily: OF.body, fontSize: 15, color: OC.text, paddingVertical: 0 },
  offline: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  offlineText: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted },
  strip: { flexDirection: 'row', alignItems: 'center', height: 52, borderRadius: 18, backgroundColor: '#fff', borderWidth: 1.5, borderColor: '#FBCFD8', paddingHorizontal: 16 },
  stripOn: { backgroundColor: '#FFF5F6' },
  stripDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: '#E11D48', marginRight: 12 },
  stripText: { flex: 1, fontFamily: OF.body, fontSize: 15, color: OC.text },
  stripLink: { fontFamily: OF.display, fontSize: 14, color: '#E11D48' },
  banner: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, borderRadius: 16, padding: 12 },
  bannerText: { flex: 1, fontFamily: OF.body, fontSize: 13, lineHeight: 17 },
  bannerLink: { fontFamily: OF.display, fontSize: 13, color: OC.primaryDark },
  count: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted },
  selectBar: { flexDirection: 'row', gap: 8 },
  selectBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 40, paddingHorizontal: 14, borderRadius: 14, backgroundColor: '#fff', borderWidth: 1, borderColor: OC.border },
  deleteBtn: { flex: 1, justifyContent: 'center', borderColor: '#FBCFD8', backgroundColor: '#FFF5F6' },
  selectText: { fontFamily: OF.display, fontSize: 13, color: OC.text },
  noMatch: { alignItems: 'center', gap: 8, paddingVertical: 30 },
  noMatchText: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted },
  cta: { flexDirection: 'row', gap: 8, height: 52, borderRadius: 18, backgroundColor: OC.navy, alignItems: 'center', justifyContent: 'center' },
  ctaText: { fontFamily: OF.display, fontSize: 15, color: '#fff' },
  toolRow: { flexDirection: 'row', alignItems: 'center', padding: 12, borderRadius: 16, borderWidth: 1, borderColor: OC.border, backgroundColor: '#fff' },
  toolIcon: { width: 38, height: 38, borderRadius: 12, backgroundColor: '#EEF2F5', alignItems: 'center', justifyContent: 'center' },
  toolLabel: { fontFamily: OF.display, fontSize: 14, color: OC.text },
  toolSub: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted, marginTop: 1 },
});
