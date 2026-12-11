/**
 * /hr/admin — HR Admin Config (port of web HRAdminConfigPanel + HREscalationTreeVisualizer, phone layout).
 * Tabs: Escalation tree (levels, owners, TAT, step assignees, manual escalation) · People (designated HR Managers,
 * HR Heads, Directors) · Categories (type, name, sub-category, L1 owner, default HR owner, L1..Ln TAT).
 *
 * The server (GET/POST /api/hr/admin/escalation-config, /api/hr/admin/categories) decides access: only HR and org
 * super admins of the caller's org get data; everyone else sees its 403 sentence here. Standalone route with a
 * back button — the HR navigation links here.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl, Alert } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { useTheme } from '@/context';
import { useServerQuery } from '@/hooks/useServerQuery';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import IconButton from '@/components/ui/IconButton';
import Skeleton from '@/components/ui/Skeleton';
import { ErrorState } from '@/components/ui/StateViews';
import { HrApiError, hrErrorMessage } from '@/services/hrService';
import { HR_ADMIN_KEYS, hrAdminService, type HRAdminConfig } from '@/services/hrAdminService';
import { Segmented } from '@/components/hr/admin/adminUi';
import EscalationTreeEditor from '@/components/hr/admin/EscalationTreeEditor';
import DesignatedPeoplePanel from '@/components/hr/admin/DesignatedPeoplePanel';
import CategoriesPanel from '@/components/hr/admin/CategoriesPanel';
import HRHeaderMenuButton from '@/components/hr/HRHeaderMenuButton';
import { useOrgDrawerUnsavedChanges } from '@/components/hr/nav/OrgDrawerHost';

type Tab = 'tree' | 'people' | 'categories';

export default function HRAdminConfigScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const navigation = useNavigation();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>('tree');
  const [treeDirty, setTreeDirty] = useState(false);
  const [peopleDirty, setPeopleDirty] = useState(false);
  const dirtyRef = useRef(false);
  dirtyRef.current = treeDirty || peopleDirty;
  // Drawer Sign Out asks before discarding unsaved tree / people edits.
  useOrgDrawerUnsavedChanges(treeDirty || peopleDirty, 'You have unsaved Admin Config changes.');

  const { data: config, isLoading, isError, error, refetch, isFetching } = useServerQuery(
    HR_ADMIN_KEYS.config,
    () => hrAdminService.getConfig(),
    { staleTime: 60 * 1000 }
  );

  const pull = usePullToRefresh(() =>
    Promise.all([refetch(), queryClient.invalidateQueries({ queryKey: HR_ADMIN_KEYS.categories as unknown as string[] })])
  );

  const onSaved = useCallback(
    (fresh: HRAdminConfig) => {
      queryClient.setQueryData(HR_ADMIN_KEYS.config as unknown as string[], fresh);
      // Tree saves sync category TATs; people changes affect routing and ticket access.
      queryClient.invalidateQueries({ queryKey: HR_ADMIN_KEYS.categories as unknown as string[] });
      queryClient.invalidateQueries({ queryKey: ['hr', 'categories'] });
      queryClient.invalidateQueries({ queryKey: ['hr', 'tickets'] });
    },
    [queryClient]
  );

  // Unsaved tree / people edits: confirm before leaving (back button, swipe, Android back).
  useEffect(() => {
    type BeforeRemove = { preventDefault: () => void; data: { action: unknown } };
    const nav = navigation as unknown as { addListener: (ev: 'beforeRemove', cb: (e: BeforeRemove) => void) => () => void };
    const unsub = nav.addListener('beforeRemove', (e) => {
      if (!dirtyRef.current) return;
      e.preventDefault();
      Alert.alert('Discard unsaved changes?', 'You have escalation or designated-people changes that are not saved.', [
        { text: 'Keep editing', style: 'cancel' },
        { text: 'Discard', style: 'destructive', onPress: () => navigation.dispatch(e.data.action as never) },
      ]);
    });
    return unsub;
  }, [navigation]);

  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/hr' as never);
  };

  const forbidden = error instanceof HrApiError && error.status === 403;

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>
      <View style={[styles.header, { borderBottomColor: colors.border }]}>
        <IconButton icon="chevron-back" accessibilityLabel="Back" onPress={goBack} color={colors.textPrimary} />
        <View style={{ flex: 1 }}>
          <Text style={[styles.headerTitle, { color: colors.textPrimary }]} numberOfLines={1}>
            HR Admin Config
          </Text>
          <Text style={[styles.headerSub, { color: colors.textSecondary }]} numberOfLines={1}>
            Escalation levels, people & categories
          </Text>
        </View>
        {/* Own menu button (hides the floating one, which covered the Discard / Save bar). */}
        <HRHeaderMenuButton />
      </View>

      {isLoading && !config ? (
        <View style={styles.body}>
          <Skeleton width="100%" height={44} borderRadius={12} />
          <Skeleton width="100%" height={120} borderRadius={14} />
          <Skeleton width="100%" height={220} borderRadius={14} />
          <Skeleton width="100%" height={220} borderRadius={14} />
        </View>
      ) : !config ? (
        <ErrorState
          title={forbidden ? 'Admin Config is restricted' : undefined}
          error={error}
          message={hrErrorMessage(error, 'Could not load the HR Admin Config.')}
          onRetry={forbidden ? undefined : () => refetch()}
          retrying={isFetching}
          secondaryActionLabel="Go back"
          onSecondaryAction={goBack}
        />
      ) : (
        <ScrollView
          contentContainerStyle={styles.body}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl {...pull} />}
        >
          <Segmented<Tab>
            value={tab}
            onChange={setTab}
            options={[
              { key: 'tree', label: treeDirty ? 'Escalation •' : 'Escalation', icon: 'git-network-outline' },
              { key: 'people', label: peopleDirty ? 'People •' : 'People', icon: 'people-outline' },
              { key: 'categories', label: 'Categories', icon: 'pricetags-outline' },
            ]}
          />
          {isError ? (
            <Text style={[styles.stale, { color: colors.warning }]}>
              Showing saved data — {hrErrorMessage(error, 'could not refresh')}
            </Text>
          ) : null}

          {/* All tabs stay mounted so unsaved edits survive switching tabs. */}
          <View style={tab === 'tree' ? null : styles.hidden}>
            <EscalationTreeEditor config={config} onSaved={onSaved} onDirtyChange={setTreeDirty} />
          </View>
          <View style={tab === 'people' ? null : styles.hidden}>
            <DesignatedPeoplePanel config={config} onSaved={onSaved} onDirtyChange={setPeopleDirty} />
          </View>
          <View style={tab === 'categories' ? null : styles.hidden}>
            <CategoriesPanel config={config} />
          </View>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 2,
  },
  headerTitle: { fontFamily: 'Urbanist-Bold', fontSize: 17 },
  headerSub: { fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 1 },
  body: { padding: 16, gap: 12, paddingBottom: 48 },
  hidden: { display: 'none' },
  stale: { fontFamily: 'Urbanist-SemiBold', fontSize: 12 },
});
