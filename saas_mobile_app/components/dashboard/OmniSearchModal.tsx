import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  Modal,
  ScrollView,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import { Colors } from '@/constants/Colors';
import { serverApi } from '@/lib/serverApi';
import { stockService } from '@/services/stockService';
import { NoSearchResults } from '@/components/ui/StateViews';
import * as haptics from '@/lib/haptics';

export interface OmniSearchModalProps {
  visible: boolean;
  onClose: () => void;
  propertyId: string;
}

export type SearchCategory = 'all' | 'tickets' | 'stock' | 'checklists' | 'visitors';

interface SearchResultItem {
  id: string;
  category: 'ticket' | 'stock' | 'checklist' | 'visitor';
  title: string;
  subtitle: string;
  badge?: string;
  badgeColor?: string;
  route: string;
}

export default function OmniSearchModal({
  visible,
  onClose,
  propertyId,
}: OmniSearchModalProps) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { theme, isDark } = useTheme();
  const colors = Colors[theme];

  const [query, setQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<SearchCategory>('all');
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<SearchResultItem[]>([]);
  const [recentSearches, setRecentSearches] = useState<string[]>([
    'AC filter',
    'Water leakage',
    'Fire safety checklist',
    'Keycard access',
  ]);

  const categories: { key: SearchCategory; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
    { key: 'all', label: 'All', icon: 'apps-outline' },
    { key: 'tickets', label: 'Tickets', icon: 'ticket-outline' },
    { key: 'stock', label: 'Stock', icon: 'cube-outline' },
    { key: 'checklists', label: 'Checklists', icon: 'checkbox-outline' },
    { key: 'visitors', label: 'Visitors', icon: 'people-outline' },
  ];

  // Perform multi-resource omni-search
  const performSearch = useCallback(
    async (searchTerm: string) => {
      const q = searchTerm.trim().toLowerCase();
      if (!q || !propertyId) {
        setResults([]);
        setLoading(false);
        return;
      }

      setLoading(true);
      const combined: SearchResultItem[] = [];

      try {
        const promises: Promise<any>[] = [];

        // 1. Search Tickets
        if (selectedCategory === 'all' || selectedCategory === 'tickets') {
          promises.push(
            serverApi
              .query<any>({
                table: 'tickets',
                action: 'select',
                select: 'id, title, ticket_number, status, priority, description',
                filters: [
                  { op: 'eq', column: 'property_id', value: propertyId },
                  {
                    op: 'or',
                    expression: `title.ilike.%${q}%,ticket_number.ilike.%${q}%,description.ilike.%${q}%`,
                  },
                ],
                limit: 10,
              })
              .then((res) => {
                if (res.data) {
                  res.data.forEach((t: any) => {
                    combined.push({
                      id: `ticket-${t.id}`,
                      category: 'ticket',
                      title: t.title || 'Untitled Ticket',
                      subtitle: `${t.ticket_number ? `#${t.ticket_number} · ` : ''}${t.status || 'open'} · ${t.priority || 'medium'}`,
                      badge: t.status?.toUpperCase() || 'OPEN',
                      badgeColor: t.status === 'resolved' ? '#10B981' : '#3B82F6',
                      route: `/property/${propertyId}/tickets/${t.id}`,
                    });
                  });
                }
              })
              .catch(() => {})
          );
        }

        // 2. Search Stock
        if (selectedCategory === 'all' || selectedCategory === 'stock') {
          promises.push(
            stockService
              .getItems(propertyId, { search: q })
              .then((res) => {
                if (res.success && res.data) {
                  res.data.slice(0, 10).forEach((item: any) => {
                    const isLow = Number(item.quantity || 0) < Number(item.min_threshold || 10);
                    combined.push({
                      id: `stock-${item.id}`,
                      category: 'stock',
                      title: item.name,
                      subtitle: `${item.item_code ? `Code: ${item.item_code} · ` : ''}Qty: ${item.quantity} ${item.unit || 'units'}`,
                      badge: isLow ? 'LOW STOCK' : 'IN STOCK',
                      badgeColor: isLow ? '#EF4444' : '#10B981',
                      route: `/property/${propertyId}/stock`,
                    });
                  });
                }
              })
              .catch(() => {})
          );
        }

        // 3. Search Checklists
        if (selectedCategory === 'all' || selectedCategory === 'checklists') {
          promises.push(
            serverApi
              .query<any>({
                table: 'checklist_templates',
                action: 'select',
                select: 'id, title, frequency, is_running',
                filters: [
                  { op: 'eq', column: 'property_id', value: propertyId },
                  { op: 'ilike', column: 'title', value: `%${q}%` },
                ],
                limit: 8,
              })
              .then((res) => {
                if (res.data) {
                  res.data.forEach((c: any) => {
                    combined.push({
                      id: `checklist-${c.id}`,
                      category: 'checklist',
                      title: c.title,
                      subtitle: `Frequency: ${c.frequency || 'Daily'} · ${c.is_running ? 'Active' : 'Paused'}`,
                      badge: c.is_running ? 'RUNNING' : 'PAUSED',
                      badgeColor: c.is_running ? '#10B981' : '#64748B',
                      route: `/property/${propertyId}/checklist`,
                    });
                  });
                }
              })
              .catch(() => {})
          );
        }

        // 4. Search Visitors
        if (selectedCategory === 'all' || selectedCategory === 'visitors') {
          promises.push(
            serverApi
              .query<any>({
                table: 'visitor_logs',
                action: 'select',
                select: 'id, visitor_name, purpose, check_in_time, status',
                filters: [
                  { op: 'eq', column: 'property_id', value: propertyId },
                  { op: 'ilike', column: 'visitor_name', value: `%${q}%` },
                ],
                limit: 6,
              })
              .then((res) => {
                if (res.data) {
                  res.data.forEach((v: any) => {
                    combined.push({
                      id: `visitor-${v.id}`,
                      category: 'visitor',
                      title: v.visitor_name,
                      subtitle: `${v.purpose ? `${v.purpose} · ` : ''}${v.status || 'checked-in'}`,
                      badge: v.status?.toUpperCase() || 'VISITOR',
                      badgeColor: '#8B5CF6',
                      route: `/property/${propertyId}/visitors`,
                    });
                  });
                }
              })
              .catch(() => {})
          );
        }

        await Promise.all(promises);
        setResults(combined);
      } catch (err) {
        console.error('Omni-search error:', err);
      } finally {
        setLoading(false);
      }
    },
    [propertyId, selectedCategory]
  );

  // Debounced search on query or category change
  useEffect(() => {
    if (!query.trim()) {
      setResults([]);
      setLoading(false);
      return;
    }

    const timer = setTimeout(() => {
      performSearch(query);
    }, 280);

    return () => clearTimeout(timer);
  }, [query, selectedCategory, performSearch]);

  const handleSelectResult = (item: SearchResultItem) => {
    haptics.tap();
    // Add to recent searches if not already there
    if (query.trim() && !recentSearches.includes(query.trim())) {
      setRecentSearches((prev) => [query.trim(), ...prev.slice(0, 5)]);
    }
    onClose();
    router.push(item.route as any);
  };

  const getCategoryIcon = (category: string) => {
    switch (category) {
      case 'ticket':
        return { name: 'ticket' as const, color: '#3B82F6', bg: 'rgba(59, 130, 246, 0.12)' };
      case 'stock':
        return { name: 'cube' as const, color: '#10B981', bg: 'rgba(16, 185, 129, 0.12)' };
      case 'checklist':
        return { name: 'checkbox' as const, color: '#D97706', bg: 'rgba(217, 119, 6, 0.12)' };
      case 'visitor':
        return { name: 'person' as const, color: '#8B5CF6', bg: 'rgba(139, 92, 246, 0.12)' };
      default:
        return { name: 'search' as const, color: '#708F96', bg: 'rgba(112, 143, 150, 0.12)' };
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[
          styles.modalContainer,
          {
            backgroundColor: isDark ? '#0F172A' : '#F8FAFC',
            paddingTop: Platform.OS === 'android' ? insets.top : 12,
          },
        ]}
      >
        {/* Search Header Bar */}
        <View style={styles.header}>
          <View
            style={[
              styles.searchBar,
              {
                backgroundColor: isDark ? 'rgba(30, 41, 59, 0.85)' : '#FFFFFF',
                borderColor: isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.08)',
              },
            ]}
          >
            <Ionicons
              name="search"
              size={20}
              color={isDark ? '#94A3B8' : '#64748B'}
              style={{ marginRight: 8 }}
            />
            <TextInput
              style={[
                styles.searchInput,
                { color: isDark ? '#F1F5F9' : '#0F172A' },
              ]}
              placeholder="Search tickets, stock, checklists..."
              placeholderTextColor={isDark ? '#64748B' : '#94A3B8'}
              value={query}
              onChangeText={setQuery}
              autoFocus
              returnKeyType="search"
              clearButtonMode="while-editing"
            />
            {query.length > 0 && Platform.OS !== 'ios' && (
              <TouchableOpacity onPress={() => setQuery('')} hitSlop={8}>
                <Ionicons name="close-circle" size={18} color="#94A3B8" />
              </TouchableOpacity>
            )}
          </View>

          <TouchableOpacity
            onPress={onClose}
            style={styles.cancelBtn}
            hitSlop={8}
          >
            <Text style={[styles.cancelText, { color: '#708F96' }]}>Cancel</Text>
          </TouchableOpacity>
        </View>

        {/* Category Filter Pills */}
        <View style={styles.categoryBar}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}
          >
            {categories.map((cat) => {
              const active = selectedCategory === cat.key;
              return (
                <TouchableOpacity
                  key={cat.key}
                  onPress={() => {
                    haptics.select();
                    setSelectedCategory(cat.key);
                  }}
                  style={[
                    styles.categoryPill,
                    {
                      backgroundColor: active
                        ? '#708F96'
                        : isDark
                        ? 'rgba(30, 41, 59, 0.7)'
                        : '#FFFFFF',
                      borderColor: active
                        ? '#708F96'
                        : isDark
                        ? 'rgba(255, 255, 255, 0.1)'
                        : 'rgba(0, 0, 0, 0.06)',
                    },
                  ]}
                >
                  <Ionicons
                    name={cat.icon}
                    size={15}
                    color={active ? '#FFFFFF' : isDark ? '#94A3B8' : '#64748B'}
                  />
                  <Text
                    style={[
                      styles.categoryLabel,
                      {
                        color: active
                          ? '#FFFFFF'
                          : isDark
                          ? '#E2E8F0'
                          : '#334155',
                      },
                    ]}
                  >
                    {cat.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>

        {/* Search Content */}
        <ScrollView
          style={styles.contentList}
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 32 }}
          keyboardShouldPersistTaps="handled"
        >
          {loading ? (
            <View style={styles.loadingContainer}>
              <ActivityIndicator size="large" color="#708F96" />
              <Text
                style={[
                  styles.loadingText,
                  { color: isDark ? '#94A3B8' : '#64748B' },
                ]}
              >
                Searching across resources...
              </Text>
            </View>
          ) : query.trim().length > 0 && results.length === 0 ? (
            <NoSearchResults query={query} onClear={() => setQuery('')} />
          ) : results.length > 0 ? (
            <View style={{ gap: 10, marginTop: 8 }}>
              <Text
                style={[
                  styles.sectionHeader,
                  { color: isDark ? '#94A3B8' : '#64748B' },
                ]}
              >
                {results.length} result{results.length > 1 ? 's' : ''} found
              </Text>
              {results.map((item) => {
                const iconInfo = getCategoryIcon(item.category);
                return (
                  <TouchableOpacity
                    key={item.id}
                    activeOpacity={0.75}
                    onPress={() => handleSelectResult(item)}
                    style={[
                      styles.resultCard,
                      {
                        backgroundColor: isDark ? 'rgba(30, 41, 59, 0.85)' : '#FFFFFF',
                        borderColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.06)',
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.resultIconWrap,
                        { backgroundColor: iconInfo.bg },
                      ]}
                    >
                      <Ionicons
                        name={iconInfo.name}
                        size={20}
                        color={iconInfo.color}
                      />
                    </View>

                    <View style={styles.resultInfo}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                        <Text
                          style={[
                            styles.resultTitle,
                            { color: isDark ? '#F1F5F9' : '#0F172A' },
                          ]}
                          numberOfLines={1}
                        >
                          {item.title}
                        </Text>
                        {item.badge && (
                          <View
                            style={[
                              styles.resultBadge,
                              { backgroundColor: item.badgeColor ? `${item.badgeColor}20` : 'rgba(0,0,0,0.06)' },
                            ]}
                          >
                            <Text
                              style={[
                                styles.resultBadgeText,
                                { color: item.badgeColor || '#64748B' },
                              ]}
                            >
                              {item.badge}
                            </Text>
                          </View>
                        )}
                      </View>
                      <Text
                        style={[
                          styles.resultSubtitle,
                          { color: isDark ? '#94A3B8' : '#64748B' },
                        ]}
                        numberOfLines={1}
                      >
                        {item.subtitle}
                      </Text>
                    </View>

                    <Ionicons
                      name="chevron-forward"
                      size={18}
                      color={isDark ? '#475569' : '#CBD5E1'}
                      style={{ marginLeft: 6 }}
                    />
                  </TouchableOpacity>
                );
              })}
            </View>
          ) : (
            /* Recent Searches & Suggested Prompts */
            <View style={{ marginTop: 16 }}>
              {recentSearches.length > 0 && (
                <View style={{ marginBottom: 24 }}>
                  <Text
                    style={[
                      styles.sectionHeader,
                      { color: isDark ? '#94A3B8' : '#64748B' },
                    ]}
                  >
                    Recent Searches
                  </Text>
                  <View style={styles.recentWrap}>
                    {recentSearches.map((term, idx) => (
                      <TouchableOpacity
                        key={idx}
                        onPress={() => {
                          haptics.tap();
                          setQuery(term);
                        }}
                        style={[
                          styles.recentPill,
                          {
                            backgroundColor: isDark ? 'rgba(30, 41, 59, 0.7)' : '#FFFFFF',
                            borderColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.06)',
                          },
                        ]}
                      >
                        <Ionicons
                          name="time-outline"
                          size={14}
                          color={isDark ? '#94A3B8' : '#64748B'}
                        />
                        <Text
                          style={[
                            styles.recentText,
                            { color: isDark ? '#E2E8F0' : '#334155' },
                          ]}
                        >
                          {term}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
              )}

              {/* Quick Jump Suggestions */}
              <Text
                style={[
                  styles.sectionHeader,
                  { color: isDark ? '#94A3B8' : '#64748B' },
                ]}
              >
                Quick Jump
              </Text>
              <View style={{ gap: 8 }}>
                {[
                  {
                    title: 'Active Tickets',
                    sub: 'View all ongoing maintenance tickets',
                    icon: 'ticket-outline' as const,
                    color: '#3B82F6',
                    route: `/property/${propertyId}/tickets`,
                  },
                  {
                    title: 'Low Stock Inventory',
                    sub: 'Items below minimum threshold',
                    icon: 'alert-circle-outline' as const,
                    color: '#EF4444',
                    route: `/property/${propertyId}/stock`,
                  },
                  {
                    title: 'Daily Checklists',
                    sub: 'SOPs scheduled for today',
                    icon: 'checkbox-outline' as const,
                    color: '#D97706',
                    route: `/property/${propertyId}/checklist`,
                  },
                ].map((item, idx) => (
                  <TouchableOpacity
                    key={idx}
                    onPress={() => {
                      haptics.tap();
                      onClose();
                      router.push(item.route as any);
                    }}
                    style={[
                      styles.quickJumpRow,
                      {
                        backgroundColor: isDark ? 'rgba(30, 41, 59, 0.6)' : '#FFFFFF',
                        borderColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.06)',
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.quickJumpIcon,
                        { backgroundColor: `${item.color}18` },
                      ]}
                    >
                      <Ionicons name={item.icon} size={18} color={item.color} />
                    </View>
                    <View style={{ flex: 1, marginLeft: 12 }}>
                      <Text
                        style={[
                          styles.quickJumpTitle,
                          { color: isDark ? '#F1F5F9' : '#0F172A' },
                        ]}
                      >
                        {item.title}
                      </Text>
                      <Text
                        style={[
                          styles.quickJumpSub,
                          { color: isDark ? '#94A3B8' : '#64748B' },
                        ]}
                      >
                        {item.sub}
                      </Text>
                    </View>
                    <Ionicons
                      name="arrow-forward"
                      size={16}
                      color={isDark ? '#64748B' : '#94A3B8'}
                    />
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalContainer: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  searchBar: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    height: 44,
    borderRadius: 22,
    paddingHorizontal: 14,
    borderWidth: 1,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 3,
    elevation: 2,
  },
  searchInput: {
    flex: 1,
    fontFamily: 'Urbanist-Regular', fontSize: 15,
    paddingVertical: 0,
  },
  cancelBtn: {
    marginLeft: 12,
    paddingVertical: 6,
    paddingHorizontal: 4,
  },
  cancelText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 15,
  },
  categoryBar: {
    paddingVertical: 6,
  },
  categoryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 18,
    gap: 6,
    borderWidth: 1,
  },
  categoryLabel: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 13,
  },
  contentList: {
    flex: 1,
    marginTop: 8,
  },
  loadingContainer: {
    paddingTop: 60,
    alignItems: 'center',
    gap: 12,
  },
  loadingText: {
    fontFamily: 'Urbanist-Medium', fontSize: 14,
  },
  sectionHeader: {
    fontFamily: 'Urbanist-Bold', fontSize: 12,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    marginBottom: 10,
  },
  resultCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 3,
    elevation: 2,
  },
  resultIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 20,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  resultInfo: {
    flex: 1,
    gap: 3,
  },
  resultTitle: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 15,
    flex: 1,
  },
  resultSubtitle: {
    fontFamily: 'Urbanist-Regular', fontSize: 13,
  },
  resultBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 8,
    marginLeft: 8,
  },
  resultBadgeText: {
    fontFamily: 'Urbanist-Bold', fontSize: 10,
  },
  recentWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  recentPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 16,
    gap: 6,
    borderWidth: 1,
  },
  recentText: {
    fontFamily: 'Urbanist-Medium', fontSize: 13,
  },
  quickJumpRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
  },
  quickJumpIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    justifyContent: 'center',
    alignItems: 'center',
  },
  quickJumpTitle: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 14,
  },
  quickJumpSub: {
    fontFamily: 'Urbanist-Regular', fontSize: 12,
    marginTop: 2,
  },
});
