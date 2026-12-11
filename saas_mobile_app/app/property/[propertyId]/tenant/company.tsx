/**
 * Client "My company" — the people in the signed-in client's own company at this property, so they can find and
 * reach a colleague quickly (owner 2026-12-08). Read-only; data from GET /api/companies/mine (own company only).
 * Cache-first: the list paints from the persisted 'tenant_home' cache, a skeleton only on the very first open.
 */
import React, { useMemo, useState } from 'react';
import { View, Text, ScrollView, StyleSheet, TextInput, RefreshControl, Linking, Pressable, StatusBar } from 'react-native';
import { useRouter, useGlobalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Image as ExpoImage } from 'expo-image';
import { Building2, Search, X, Phone, Mail, Users, CloudOff } from 'lucide-react-native';
import { LightThemeScope } from '@/context/ThemeContext';
import { useServerQuery } from '@/hooks/useServerQuery';
import { getMyCompanyApi, MyCompanyMember } from '@/services/myCompanyService';
import { PageHead } from '@/components/visitors/v2/parts';
import { Initials } from '@/components/ops/DetailParts';
import { EmptyState } from '@/components/ops/primitives';
import { OpsSkeleton } from '@/components/ops/States';
import { OC, OF, shadowCard } from '@/components/ops/theme';
import * as haptics from '@/lib/haptics';

export default function TenantCompanyRoute() {
  return (
    <LightThemeScope>
      <CompanyScreen />
    </LightThemeScope>
  );
}

const roleLabel = (r?: string | null) => (String(r || 'member').toLowerCase() === 'admin' ? 'Admin' : 'Member');

function CompanyScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { propertyId } = useGlobalSearchParams<{ propertyId: string }>();
  const [q, setQ] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const { data, isLoading, error, refetch } = useServerQuery(['tenant_home', 'company', String(propertyId)], () => getMyCompanyApi(String(propertyId)), {
    staleTime: 1000 * 60 * 2,
  });

  const company = data?.company ?? null;
  const members = data?.members ?? [];
  const admins = members.filter((m) => roleLabel(m.role) === 'Admin').length;
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return members;
    return members.filter((m) => [m.name, m.email, m.phone].some((v) => String(v || '').toLowerCase().includes(s)));
  }, [members, q]);

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await refetch();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: OC.bg }}>
      <StatusBar barStyle="dark-content" />
      <ScrollView
        contentContainerStyle={{ paddingTop: insets.top + 12, paddingHorizontal: 20, paddingBottom: insets.bottom + 40 }}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={OC.primary} />}
      >
        <PageHead eyebrow="Your team" title="My company" onBack={() => (router.canGoBack() ? router.back() : router.replace(`/property/${propertyId}/tenant` as any))} />

        {isLoading && !data ? (
          <OpsSkeleton variant="list" count={5} />
        ) : error && !data ? (
          <EmptyState icon={CloudOff} title="Couldn't load your company" sub="Check your connection and pull down to try again." />
        ) : !company ? (
          <EmptyState icon={Building2} title="You're not linked to a company yet" sub="Ask your property admin to add you to your company." />
        ) : (
          <>
            {/* Company card */}
            <View style={[s.hero, shadowCard]}>
              <View style={s.heroTop}>
                {company.logoUrl ? (
                  <ExpoImage source={{ uri: company.logoUrl }} style={s.logo} contentFit="cover" cachePolicy="memory-disk" />
                ) : (
                  <View style={[s.logo, { alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.14)' }]}>
                    <Building2 size={24} color="#fff" />
                  </View>
                )}
                <View style={{ flex: 1, marginLeft: 14 }}>
                  <Text style={s.heroName} numberOfLines={2}>
                    {company.name}
                  </Text>
                  <Text style={s.heroSub}>You are {roleLabel(company.myRole) === 'Admin' ? 'an admin' : 'a member'}</Text>
                </View>
              </View>
              <View style={s.heroStats}>
                <View style={{ flex: 1 }}>
                  <Text style={s.statNum}>{members.length}</Text>
                  <Text style={s.statLabel}>{members.length === 1 ? 'Person' : 'People'}</Text>
                </View>
                <View style={s.statDivider} />
                <View style={{ flex: 1, paddingLeft: 16 }}>
                  <Text style={s.statNum}>{admins}</Text>
                  <Text style={s.statLabel}>{admins === 1 ? 'Admin' : 'Admins'}</Text>
                </View>
              </View>
              {company.contactPhone || company.contactEmail ? (
                <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
                  {company.contactPhone ? (
                    <HeroAction icon={Phone} label="Call office" onPress={() => Linking.openURL(`tel:${company.contactPhone}`)} />
                  ) : null}
                  {company.contactEmail ? (
                    <HeroAction icon={Mail} label="Email office" onPress={() => Linking.openURL(`mailto:${company.contactEmail}`)} />
                  ) : null}
                </View>
              ) : null}
            </View>

            {/* Search */}
            {members.length > 4 ? (
              <View style={s.search}>
                <Search size={18} color={OC.textSoft} />
                <TextInput
                  value={q}
                  onChangeText={setQ}
                  placeholder="Search by name, email or phone"
                  placeholderTextColor={OC.textSoft}
                  style={s.searchInput}
                  returnKeyType="search"
                />
                {q ? (
                  <Pressable onPress={() => setQ('')} hitSlop={10} accessibilityLabel="Clear search">
                    <X size={18} color={OC.textSoft} />
                  </Pressable>
                ) : null}
              </View>
            ) : null}

            <Text style={s.section}>{q ? `${shown.length} found` : 'Everyone'}</Text>
            {shown.length === 0 ? (
              <EmptyState icon={Users} title="No one matches" sub="Try a different name." />
            ) : (
              <View style={[s.list, shadowCard]}>
                {shown.map((m, i) => (
                  <MemberRow key={m.userId} m={m} last={i === shown.length - 1} />
                ))}
              </View>
            )}
          </>
        )}
      </ScrollView>
    </View>
  );
}

function HeroAction({ icon: Icon, label, onPress }: { icon: typeof Phone; label: string; onPress: () => void }) {
  return (
    <Pressable
      onPress={() => {
        haptics.tap();
        onPress();
      }}
      style={({ pressed }) => [s.heroAction, pressed && { opacity: 0.8 }]}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <Icon size={16} color="#fff" />
      <Text style={s.heroActionText}>{label}</Text>
    </Pressable>
  );
}

function MemberRow({ m, last }: { m: MyCompanyMember; last: boolean }) {
  const admin = roleLabel(m.role) === 'Admin';
  return (
    <View style={[s.row, !last && s.rowLine]}>
      {m.photoUrl ? (
        <ExpoImage source={{ uri: m.photoUrl }} style={s.avatar} contentFit="cover" cachePolicy="memory-disk" transition={120} />
      ) : (
        <Initials name={m.name} size={44} />
      )}
      <View style={{ flex: 1, marginLeft: 12, marginRight: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text style={s.name} numberOfLines={1}>
            {m.name}
          </Text>
          {m.isMe ? <Tag text="You" color={OC.primaryDark} bg="#EEF2F4" /> : null}
          {admin ? <Tag text="Admin" color="#7C3AED" bg="#F1ECFE" /> : null}
        </View>
        <Text style={s.meta} numberOfLines={1}>
          {m.email || m.phone || 'No contact details'}
        </Text>
      </View>
      {!m.isMe && m.phone ? <IconAction icon={Phone} label={`Call ${m.name}`} onPress={() => Linking.openURL(`tel:${m.phone}`)} /> : null}
      {!m.isMe && m.email ? <IconAction icon={Mail} label={`Email ${m.name}`} onPress={() => Linking.openURL(`mailto:${m.email}`)} /> : null}
    </View>
  );
}

function Tag({ text, color, bg }: { text: string; color: string; bg: string }) {
  return (
    <View style={{ backgroundColor: bg, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 }}>
      <Text style={{ fontFamily: OF.body, fontSize: 11, color }}>{text}</Text>
    </View>
  );
}

function IconAction({ icon: Icon, label, onPress }: { icon: typeof Phone; label: string; onPress: () => void }) {
  return (
    <Pressable
      onPress={() => {
        haptics.tap();
        onPress();
      }}
      hitSlop={6}
      style={({ pressed }) => [s.iconBtn, pressed && { backgroundColor: '#DCE4E7' }]}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <Icon size={18} color={OC.primaryDark} />
    </Pressable>
  );
}

const s = StyleSheet.create({
  hero: { backgroundColor: OC.navy, borderRadius: 24, padding: 18, marginBottom: 16 },
  heroTop: { flexDirection: 'row', alignItems: 'center' },
  logo: { width: 52, height: 52, borderRadius: 16 },
  heroName: { fontFamily: OF.display, fontSize: 18, lineHeight: 24, color: '#fff' },
  heroSub: { fontFamily: OF.bodyRegular, fontSize: 13, color: 'rgba(255,255,255,0.75)', marginTop: 2 },
  heroStats: { flexDirection: 'row', alignItems: 'center', marginTop: 18, paddingTop: 14, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(255,255,255,0.25)' },
  statNum: { fontFamily: OF.display, fontSize: 24, color: '#fff' },
  statLabel: { fontFamily: OF.body, fontSize: 12, color: 'rgba(255,255,255,0.75)' },
  statDivider: { width: StyleSheet.hairlineWidth, alignSelf: 'stretch', backgroundColor: 'rgba(255,255,255,0.25)' },
  heroAction: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, height: 44, borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.14)' },
  heroActionText: { fontFamily: OF.body, fontSize: 14, color: '#fff' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: OC.card, borderRadius: 16, paddingHorizontal: 14, height: 50, borderWidth: 1, borderColor: OC.border, marginBottom: 6 },
  searchInput: { flex: 1, fontFamily: OF.bodyRegular, fontSize: 15, color: OC.text, paddingVertical: 0 },
  section: { fontFamily: OF.body, fontSize: 13, color: OC.textSoft, textTransform: 'uppercase', letterSpacing: 0.6, marginTop: 12, marginBottom: 8, marginLeft: 4 },
  list: { backgroundColor: OC.card, borderRadius: 20, paddingHorizontal: 14 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12 },
  rowLine: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: OC.hairline },
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#DCE4E7' },
  name: { fontFamily: OF.display, fontSize: 15, color: OC.text, flexShrink: 1 },
  meta: { fontFamily: OF.bodyRegular, fontSize: 13, color: OC.textSoft, marginTop: 2 },
  iconBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#EEF2F4', alignItems: 'center', justifyContent: 'center', marginLeft: 6 },
});
