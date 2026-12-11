/**
 * Properties and More tabs of the Ops shell.
 * More = Figma 02_08 (profile card, module grid in five groups, Settings / Log out).
 * Properties has no Figma frame; it uses the 02_09 property-card pattern.
 * The Tickets tab is app/ops/tickets.tsx (02_09) rendered embedded.
 */
import React, { useMemo, useState } from 'react';
import { View, Text, ScrollView, StyleSheet, Pressable, RefreshControl, TextInput } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { Image } from 'expo-image';
import {
  ChevronRight, Ticket, Users, Briefcase, Check, Wrench, Tag, Coffee, Zap, Gauge, Droplet, Box, FileText,
  IndianRupee, Wallet, TrendingUp, CalendarDays, UserRound, TriangleAlert, MessageCircle, ChartLine, Bot, Mic,
    Settings, LogOut, Search, Building2, X, PackageOpen,
} from 'lucide-react-native';
import { useAuth } from '@/hooks/useAuth';
import { OC, OF, shadowCard } from './theme';
import { OCard, OBar, EmptyState } from './primitives';
import { Initials, rateColor } from './DetailParts';
import { OpsSheet } from './Sheets';
import { OPS_NAV_HEIGHT } from './OpsBottomNav';
import { roleLabel, useOpsMe } from '@/hooks/useOpsDashboard';
import { useUserProfile } from '@/hooks/useUserProfile';
import type { OpsProperty, TicketsSummary } from './types';
import Tap from '@/components/ui/Tap';
import { goToLogin } from '@/lib/goToLogin';

function TabPage({ title, sub, right, children, onRefresh, refreshing }: { title: string; sub?: string; right?: React.ReactNode; children: React.ReactNode; onRefresh?: () => void; refreshing?: boolean }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: OC.bg }}>
      <LinearGradient colors={[OC.bgTop, OC.bg]} style={StyleSheet.absoluteFill} />
      <ScrollView
        contentContainerStyle={{ paddingTop: insets.top + 16, paddingHorizontal: 20, paddingBottom: insets.bottom + OPS_NAV_HEIGHT + 40 }}
        refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={OC.primary} /> : undefined}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <View style={{ flex: 1 }}>
            <Text style={s.pageTitle}>{title}</Text>
            {sub ? <Text style={s.pageSub}>{sub}</Text> : null}
          </View>
          {right}
        </View>
        <View style={{ marginTop: 18, gap: 12 }}>{children}</View>
      </ScrollView>
    </View>
  );
}

/** Properties tab: ticket health per property; tap opens the property dashboard. */
export function OpsPropertiesTab({ tickets, properties, onRefresh, refreshing, onOpenProperty }: { tickets: TicketsSummary; properties: OpsProperty[]; onRefresh: () => void; refreshing: boolean; onOpenProperty?: (propertyId: string) => void }) {
  const router = useRouter();
  const byId = new Map(tickets.byProperty.map((t) => [t.propertyId, t]));
  return (
    <TabPage title="Properties" sub={`${properties.length} in your portfolio`} onRefresh={onRefresh} refreshing={refreshing}>
      {properties.length === 0 ? <EmptyState icon={Building2} title="No properties yet" sub="Properties you manage will show here." /> : null}
      {properties.map((p) => {
        const t = byId.get(p.id);
        const rate = t?.resolvedPct ?? 0;
        const color = t?.raised ? rateColor(rate) : OC.textSoft;
        return (
          <OCard key={p.id} onPress={() => (onOpenProperty ? onOpenProperty(p.id) : router.push(`/super-admin?property=${p.id}` as any))} style={s.propCard}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Initials name={p.name} size={44} />
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={s.rowTitle} numberOfLines={1}>{p.name}</Text>
                <Text style={s.rowSub}>{t ? `${t.open} open · ${t.critical} critical` : 'No tickets today'}</Text>
              </View>
              <Text style={[s.rate, { color: color === OC.primary ? OC.primaryDark : color }]}>{t?.raised ? `${rate}%` : '—'}</Text>
              <ChevronRight size={18} color={OC.textSoft} style={{ marginLeft: 8 }} />
            </View>
            <OBar value={rate} color={color} height={6} style={{ marginTop: 12 }} />
            <Text style={[s.rowSub, { marginTop: 8 }]}>{p.code ? `${p.code} · ` : ''}{t ? `${t.raised} raised today · ${t.resolved} resolved` : 'Open dashboard'}</Text>
          </OCard>
        );
      })}
    </TabPage>
  );
}

type MoreItem = { label: string; route: string; Icon: any };

/** More tab (02_08). Property modules open for the selected property, or the first one. */
export function OpsMoreTab({
  propertyId,
  isOrgSuperAdmin,
  propertyMode = false,
  chooseFrom,
  openCounts,
}: {
  propertyId?: string;
  isOrgSuperAdmin: boolean;
  propertyMode?: boolean;
  /** "All properties" on the home: property modules first ask which property. */
  chooseFrom?: OpsProperty[];
  openCounts?: { propertyId: string; open: number }[];
}) {
  const router = useRouter();
  const [pickFor, setPickFor] = useState<{ route: string; label: string } | null>(null);
  const { user, membership, signOut } = useAuth();
  const [searching, setSearching] = useState(false);
  const [q, setQ] = useState('');

  const sections: { title: string; items: MoreItem[] }[] = useMemo(
    () => [
      {
        title: 'Operations',
        items: [
          // Same as the bottom bar: a property admin lands on the list, org roles on the overview.
          { label: 'Tickets', route: propertyMode && propertyId ? 'tickets' : '/ops/tickets', Icon: Ticket },
          { label: 'Visitors', route: 'visitors', Icon: Users },
          { label: 'Meeting rooms', route: 'rooms', Icon: Briefcase },
          { label: 'Checklists', route: 'checklist', Icon: Check },
          { label: 'PPM', route: 'ppm', Icon: Wrench },
          { label: 'Assets', route: 'assets', Icon: Tag },
          { label: 'Cafeteria', route: 'cafeteria', Icon: Coffee },
        ],
      },
      {
        title: 'Utilities',
        items: [
          { label: 'Electricity', route: '/ops/electricity', Icon: Zap },
          { label: 'Diesel & DG', route: '/ops/diesel', Icon: Gauge },
          { label: 'Water', route: '/ops/water', Icon: Droplet },
        ],
      },
      {
        title: 'Finance and supply',
        items: [
          { label: 'Stock', route: 'stock', Icon: Box },
          { label: 'Material requests', route: 'procurement/requests', Icon: PackageOpen },
          { label: 'Procurement', route: 'procurement', Icon: FileText },
          // Web: PO approvals belong to the org super admin; others see the purchases overview.
          { label: 'Purchase orders', route: isOrgSuperAdmin ? '/po-approvals' : '/ops/purchases', Icon: IndianRupee },
          { label: 'Petty cash', route: '/petty-cash', Icon: Wallet },
          { label: 'Vendor revenue', route: 'vendor', Icon: TrendingUp },
        ],
      },
      {
        title: 'People',
        items: [
          { label: 'Roster', route: '/ops/attendance', Icon: CalendarDays },
          { label: 'Staff', route: 'users', Icon: UserRound },
          { label: 'Tasks', route: '/tasks', Icon: Check },
          { label: 'Grievances', route: '/ops/hr', Icon: TriangleAlert },
          { label: 'Client support', route: 'tenant/requests', Icon: MessageCircle },
        ],
      },
      {
        title: 'Insights',
        items: [
          { label: 'Reports', route: 'reports', Icon: ChartLine },
          { label: 'AI automation', route: '/cassandra', Icon: Bot },
          { label: 'Meeting assistant', route: '/meetings', Icon: Mic },
          { label: 'Escalation', route: 'escalation', Icon: TrendingUp },
        ],
      },
    ],
    [isOrgSuperAdmin, propertyMode, propertyId],
  );

  const term = q.trim().toLowerCase();
  const shown = sections
    .map((sec) => ({ ...sec, items: sec.items.filter((i) => !term || i.label.toLowerCase().includes(term)) }))
    .filter((sec) => sec.items.length);

  const open = (route: string, label = '') => {
    // On "All" the org-wide screens (electricity, diesel, water, purchases…) stay org-wide; they showed the first property
    // ("3i Cresent · This month") because the fallback property was passed along (2026-11-24).
    const scoped = !chooseFrom && propertyId;
    if (route.startsWith('/')) return router.push((route.startsWith('/ops/') && scoped ? `${route}?propertyId=${propertyId}` : route) as any);
    // Owner 2026-11-24: on "All", a property module opened the first property alphabetically (3i Cresent) without
    // saying so, which read as "no data". Ask which property instead.
    if (chooseFrom && chooseFrom.length > 1) return setPickFor({ route, label });
    if (propertyId) router.push(`/property/${propertyId}/${route}` as any);
  };
  // Personal screens (profile, settings) never ask for a property.
  const openDirect = (route: string) => {
    if (propertyId) router.push(`/property/${propertyId}/${route}` as any);
  };
  // Busiest first (open tickets), then by name, so the property people usually want is at the top.
  const pickList = useMemo(() => {
    const openBy = new Map((openCounts ?? []).map((r) => [r.propertyId, r.open ?? 0]));
    return [...(chooseFrom ?? [])].sort((a, b) => (openBy.get(b.id) ?? 0) - (openBy.get(a.id) ?? 0) || a.name.localeCompare(b.name)).map((p) => ({ ...p, open: openBy.get(p.id) ?? 0 }));
  }, [chooseFrom, openCounts]);

  const { profile } = useUserProfile() as any;
  const opsMe = useOpsMe();
  const name = profile?.full_name || user?.full_name || user?.name || user?.email?.split('@')[0] || 'You';
  // Owner 2026-11-24: show the person's designation from their employee profile (employee_profiles.designation,
  // e.g. "Forward Deployment Engineer"); the app role (Ops Super Admin…) only when there is no profile.
  // (Supersedes 2026-11-20, which showed the app role.)
  const designation = String(opsMe.designation || '').trim() || roleLabel(membership);

  return (
    <TabPage
      title="More"
      right={
        <Tap onPress={() => { setSearching((v) => !v); setQ(''); }} style={s.round} accessibilityLabel={searching ? 'Close search' : 'Search modules'}>
          {searching ? <X size={20} color={OC.text} /> : <Search size={20} color={OC.text} />}
        </Tap>
      }
    >
      {searching ? (
        <View style={s.search}>
          <Search size={17} color={OC.textSoft} />
          <TextInput value={q} onChangeText={setQ} autoFocus placeholder="Search modules" placeholderTextColor={OC.textSoft} style={s.searchInput} />
        </View>
      ) : (
        <OCard onPress={() => openDirect('profile')} style={s.profile}>
          {profile?.user_photo_url || user?.avatar ? (
            <Image source={{ uri: profile?.user_photo_url || user?.avatar }} style={s.avatar} contentFit="cover" />
          ) : (
            <Initials name={name} size={58} color={OC.primary} />
          )}
          <View style={{ flex: 1, marginLeft: 14 }}>
            <Text style={s.profileName} numberOfLines={1}>{name}</Text>
            <Text style={s.rowSub} numberOfLines={1}>{[designation, membership?.org_name].filter(Boolean).join(' · ')}</Text>
          </View>
          <ChevronRight size={20} color={OC.textSoft} />
        </OCard>
      )}

      {shown.map((sec) => (
        <View key={sec.title}>
          <Text style={s.secTitle}>{sec.title}</Text>
          <View style={s.grid}>
            {sec.items.map((it) => (
              <Tap key={it.label} onPress={() => open(it.route, it.label)} style={({ pressed }) => [s.tile, pressed && { opacity: 0.8 }]} accessibilityLabel={it.label}>
                <View style={s.tileIcon}>
                  <it.Icon size={19} color={OC.primaryDark} strokeWidth={1.9} />
                </View>
                <Text style={s.tileText} numberOfLines={2}>{it.label}</Text>
              </Tap>
            ))}
          </View>
        </View>
      ))}

      {!searching ? (
        <View style={s.sysCard}>
          <Tap onPress={() => openDirect('settings')} style={s.sysRow}>
            <View style={s.tileIcon}><Settings size={19} color={OC.primaryDark} /></View>
            <Text style={[s.rowTitle, { flex: 1, marginLeft: 14 }]}>Settings</Text>
            <ChevronRight size={18} color={OC.textSoft} />
          </Tap>
          <View style={{ height: 1, backgroundColor: OC.hairline, marginHorizontal: 16 }} />
          <Tap onPress={async () => { try { await signOut(); } finally { goToLogin(); } }} style={s.sysRow}>
            <View style={[s.tileIcon, { backgroundColor: '#FDECEC' }]}><LogOut size={19} color={OC.errorText} /></View>
            <Text style={[s.rowTitle, { flex: 1, marginLeft: 14, color: OC.errorText }]}>Log out</Text>
          </Tap>
        </View>
      ) : null}
      <OpsSheet visible={!!pickFor} onClose={() => setPickFor(null)} title={pickFor ? `${pickFor.label} · which property?` : 'Which property?'}>
        <ScrollView style={{ maxHeight: 460 }} contentContainerStyle={{ gap: 6, paddingBottom: 4 }}>
          {pickList.map((p) => (
            <Tap
              key={p.id}
              onPress={() => {
                const r = pickFor?.route;
                setPickFor(null);
                if (r) router.push(`/property/${p.id}/${r}` as any);
              }}
              style={({ pressed }) => [s.pickRow, pressed && { opacity: 0.75 }]}
              accessibilityRole="button"
              accessibilityLabel={`${p.name}${p.open ? `, ${p.open} open tickets` : ''}`}
            >
              <Initials name={p.name} color="#8FA6AC" />
              <Text style={[s.rowTitle, { flex: 1, marginLeft: 12 }]} numberOfLines={1}>{p.name}</Text>
              {p.open ? <Text style={s.pickOpen}>{p.open} open</Text> : null}
              <ChevronRight size={18} color={OC.textSoft} />
            </Tap>
          ))}
        </ScrollView>
      </OpsSheet>
    </TabPage>
  );
}

const s = StyleSheet.create({
  pickRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, paddingHorizontal: 6, borderRadius: 14 },
  pickOpen: { fontFamily: OF.body, fontSize: 12, color: OC.warningText, marginRight: 8 },
  pageTitle: { fontFamily: OF.display, fontSize: 22, color: OC.text },
  pageSub: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted, marginTop: 2 },
  round: { width: 48, height: 48, borderRadius: 24, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', ...shadowCard },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 48, borderRadius: 16, backgroundColor: '#fff', paddingHorizontal: 14, ...shadowCard },
  searchInput: { flex: 1, fontFamily: OF.body, fontSize: 15, color: OC.text, paddingVertical: 0 },
  profile: { flexDirection: 'row', alignItems: 'center', padding: 16, borderRadius: 22 },
  avatar: { width: 58, height: 58, borderRadius: 29 },
  profileName: { fontFamily: OF.display, fontSize: 17, color: OC.text },
  propCard: { padding: 16, borderRadius: 22 },
  rowTitle: { fontFamily: OF.display, fontSize: 15, color: OC.text },
  rowSub: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted, marginTop: 2 },
  rate: { fontFamily: OF.display, fontSize: 17 },
  secTitle: { fontFamily: OF.display, fontSize: 16, color: OC.text, marginBottom: 10, marginTop: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: { width: '22.9%', backgroundColor: '#fff', borderRadius: 16, paddingTop: 12, paddingBottom: 10, paddingHorizontal: 4, alignItems: 'center', minHeight: 86, ...shadowCard },
  tileIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: '#EEF2F4', alignItems: 'center', justifyContent: 'center' },
  tileText: { fontFamily: OF.body, fontSize: 12, color: OC.text, textAlign: 'center', marginTop: 8 },
  sysCard: { backgroundColor: '#fff', borderRadius: 22, marginTop: 8, ...shadowCard },
  sysRow: { flexDirection: 'row', alignItems: 'center', padding: 14 },
});
