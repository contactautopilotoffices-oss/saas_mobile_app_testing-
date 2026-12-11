import React, { useMemo } from 'react';
import { View, Text, StyleSheet, Modal, FlatList } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { TrendingUp, TrendingDown, RefreshCw } from 'lucide-react-native';
import { useTheme } from '@/context';
import IconButton from '@/components/ui/IconButton';
import { StockMovement } from '@/services/stockService';

const formatDate = (dateString: string) => {
  try {
    const d = new Date(dateString);
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) + 
           ' ' + 
           d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  } catch (e) {
    return dateString;
  }
};

interface StockHistoryModalProps {
  visible: boolean;
  onClose: () => void;
  movements: StockMovement[];
}

export function StockHistoryModal({ visible, onClose, movements }: StockHistoryModalProps) {
  const insets = useSafeAreaInsets();
  const { colors, isDark } = useTheme();
  const styles = useMemo(() => createStyles(colors, isDark), [colors, isDark]);

  const renderItem = ({ item: movement, index }: { item: StockMovement; index: number }) => {
    const isAdd = movement.action === 'add' || movement.action === 'initial';
    const isAdjust = movement.action === 'adjust';
    const Icon = isAdjust ? RefreshCw : (isAdd ? TrendingUp : TrendingDown);
    const iconColor = isDark
      ? (isAdjust ? '#60A5FA' : (isAdd ? '#10B981' : '#EF4444'))
      : (isAdjust ? '#2563EB' : (isAdd ? '#047857' : '#DC2626'));
    const sign = isAdd ? '+' : (isAdjust ? '↔' : '-'); // web: ↔ for a recount

    return (
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <View style={styles.leftInfo}>
            <View style={[styles.iconWrap, { backgroundColor: iconColor + '20' }]}>
              <Icon size={16} color={iconColor} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.itemName} numberOfLines={1}>
                {movement.stock_items?.name || 'Unknown Item'}
              </Text>
              <Text style={styles.itemDate}>
                {formatDate(movement.created_at)}
              </Text>
              {/* Who made it (web StockDashboard: users.full_name, else 'System'). */}
              <Text style={styles.itemUser} numberOfLines={1}>
                {movement.users?.full_name || 'System'}
              </Text>
            </View>
          </View>
          <View style={styles.rightInfo}>
            <Text style={[styles.quantityChange, { color: iconColor }]}>
              {sign}{Math.abs(movement.quantity_change)}
            </Text>
            <Text style={styles.quantityAfter}>
              Total: {movement.quantity_after}
            </Text>
          </View>
        </View>
        {movement.notes && (
          <View style={styles.notesWrap}>
            <Text style={styles.notesText}>{movement.notes}</Text>
          </View>
        )}
      </View>
    );
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={styles.container}>
        <View style={[styles.header, { paddingTop: insets.top + 16 }]}>
          <View>
            <Text style={styles.title}>Stock History</Text>
            <Text style={styles.subtitle}>
              {movements?.length || 0} movement{(movements?.length || 0) !== 1 ? 's' : ''} recorded
            </Text>
          </View>
          <IconButton accessibilityLabel="Close history" onPress={onClose} variant="tinted" color={colors.textSecondary} size={20} />
        </View>

        <View style={styles.listContainer}>
          {(movements?.length || 0) === 0 ? (
            <View style={styles.emptyWrap}>
              <Text style={styles.emptyText}>No stock movements found.</Text>
            </View>
          ) : (
            <FlatList
              data={movements}
              renderItem={renderItem}
              keyExtractor={(item, index) => item.id || index.toString()}
              contentContainerStyle={[styles.list, { paddingBottom: Math.max(insets.bottom, 16) + 44 }]}
            />
          )}
        </View>
      </View>
    </Modal>
  );
}

const createStyles = (c: ReturnType<typeof useTheme>['colors'], isDark: boolean) => {
  const line = isDark ? 'rgba(255,255,255,0.05)' : 'rgba(15,23,42,0.08)';
  return StyleSheet.create({
  container: { flex: 1, backgroundColor: c.background },
  listContainer: { flex: 1 },
  header: {
    paddingHorizontal: 20,
    paddingBottom: 20,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: line,
  },
  title: { fontSize: 20, fontFamily: 'Poppins-SemiBold', color: c.textPrimary },
  subtitle: { fontSize: 13, fontFamily: 'Urbanist-Medium', color: c.textSecondary, marginTop: 2 },
  list: { padding: 20, gap: 12, paddingBottom: 60 },
  card: {
    backgroundColor: c.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: line,
    padding: 16,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  leftInfo: { flexDirection: 'row', gap: 12, alignItems: 'center', flex: 1, marginRight: 8 },
  iconWrap: { width: 40, height: 40, borderRadius: 12, justifyContent: 'center', alignItems: 'center' },
  itemName: { fontSize: 15, fontFamily: 'Urbanist-Bold', color: c.textPrimary },
  itemDate: { fontSize: 12, fontFamily: 'Urbanist-Medium', color: c.textSecondary, marginTop: 2 },
  itemUser: { fontSize: 12, fontFamily: 'Urbanist-SemiBold', color: isDark ? '#60A5FA' : '#2563EB', marginTop: 2 },
  rightInfo: { alignItems: 'flex-end' },
  quantityChange: { fontSize: 16, fontFamily: 'Urbanist-Bold' },
  quantityAfter: { fontSize: 12, fontFamily: 'Urbanist-Medium', color: c.textSecondary, marginTop: 2 },
  notesWrap: { marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: line },
  notesText: { fontSize: 13, fontFamily: 'Urbanist-Regular', color: c.textSecondary },
  emptyWrap: { padding: 40, alignItems: 'center' },
  emptyText: { color: c.textSecondary, fontFamily: 'Urbanist-Medium' },
  });
};
