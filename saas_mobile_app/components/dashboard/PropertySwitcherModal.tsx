// @ts-nocheck
import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  FlatList,
  Image,
  TextInput,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '@/hooks/useAuth';

import { useThemedPalette, createThemedStyles, type ThemedPalette } from '@/components/shared/themedPalette';
import { resolveStorageUrl } from '@/lib/storageUrl';
interface Props {
  visible: boolean;
  onClose: () => void;
  currentPropertyId: string;
  orgId: string;
  onSelect?: (propertyId: string) => void;
}

export default function PropertySwitcherModal({
  visible,
  onClose,
  currentPropertyId,
  orgId,
  onSelect,
}: Props) {
  const tp = useThemedPalette();
  const styles = useStyles();
  const router = useRouter();
  const { membership } = useAuth();

  // Get properties from membership and sort by code
  const properties = React.useMemo(() => {
    if (!membership?.properties) return [];
    return [...membership.properties].sort((a, b) => {
      const codeA = (a.code || '').toUpperCase();
      const codeB = (b.code || '').toUpperCase();
      return codeA.localeCompare(codeB, undefined, { numeric: true, sensitivity: 'base' });
    });
  }, [membership]);

  // Property search (web 98e813ee OrgAdminDashboard property dropdown): matches name or code, cleared on close.
  const [propertySearchQuery, setPropertySearchQuery] = React.useState('');
  React.useEffect(() => {
    if (!visible) setPropertySearchQuery('');
  }, [visible]);
  const filteredProperties = React.useMemo(() => {
    if (!propertySearchQuery.trim()) return properties;
    const q = propertySearchQuery.toLowerCase().trim();
    return properties.filter((p) =>
      (p.name && p.name.toLowerCase().includes(q)) ||
      (p.code && p.code.toLowerCase().includes(q))
    );
  }, [properties, propertySearchQuery]);

  // Only show "All Properties" for org-level admins
  const canViewAllProperties = React.useMemo(() => {
    if (!membership) return false;
    const orgRole = (membership.org_role || '').toLowerCase();
    return ['org_super_admin', 'org_admin', 'owner', 'master_admin'].includes(orgRole);
  }, [membership]);

  const handleSelectProperty = (id: string) => {
    onClose();
    if (id === currentPropertyId) return;
    if (onSelect) {
      onSelect(id);
    } else {
      router.replace(`/property/${id}/dashboard` as never);
    }
  };

  const handleSelectAll = () => {
    onClose();
    if ('all' === currentPropertyId) return;
    if (onSelect) {
      onSelect('all');
    } else {
      router.replace(`/property/all/dashboard` as never);
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView style={styles.overlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <TouchableOpacity style={styles.backdrop} onPress={onClose} activeOpacity={1} />
        <View style={styles.content}>
          <View style={styles.header}>
            <Text style={styles.title}>Switch Property</Text>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Ionicons name="close" size={24} color={tp.text} />
            </TouchableOpacity>
          </View>

          <View style={styles.searchRow}>
            <Ionicons name="search" size={16} color={tp.icon(0.5)} />
            <TextInput
              style={styles.searchInput}
              placeholder={`Search ${properties.length} properties...`}
              placeholderTextColor={tp.ink(0.4)}
              value={propertySearchQuery}
              onChangeText={setPropertySearchQuery}
              autoCorrect={false}
              autoCapitalize="none"
              returnKeyType="search"
              accessibilityLabel="Search properties"
            />
            {propertySearchQuery ? (
              <TouchableOpacity onPress={() => setPropertySearchQuery('')} accessibilityLabel="Clear search" hitSlop={8}>
                <Ionicons name="close-circle" size={18} color={tp.icon(0.5)} />
              </TouchableOpacity>
            ) : (
              <Text style={styles.searchCount}>{properties.length} total</Text>
            )}
          </View>

          <FlatList
            data={filteredProperties}
            keyboardShouldPersistTaps="handled"
            ListEmptyComponent={
              propertySearchQuery.trim() ? (
                <Text style={styles.emptyText}>No properties match "{propertySearchQuery}"</Text>
              ) : null
            }
            keyExtractor={(p) => p.id}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.list}
            initialNumToRender={10}
            maxToRenderPerBatch={10}
            windowSize={5}
            renderItem={({ item: p }) => {
              const isActive = p.id === currentPropertyId;
              return (
                <TouchableOpacity
                  style={[styles.item, isActive && styles.itemActive]}
                  onPress={() => handleSelectProperty(p.id)}
                  activeOpacity={0.7}
                >
                  <View style={[styles.iconContainer, isActive && styles.iconContainerActive, p.image_url ? { padding: 0, overflow: 'hidden', borderWidth: 0 } : {}]}>
                    {p.image_url ? (
                      <Image resizeMethod="resize" source={{ uri: resolveStorageUrl(p.image_url) }} style={{ width: '100%', height: '100%', borderRadius: 20 }} />
                    ) : (
                      <Ionicons
                        name="business-outline"
                        size={20}
                        color={isActive ? tp.dk('#000', '#FFFFFF') : tp.icon(0.6)}
                      />
                    )}
                  </View>
                  <View style={styles.itemTextContainer}>
                    <Text style={[styles.itemName, isActive && styles.itemNameActive]}>
                      {p.name}
                    </Text>
                    <Text style={[styles.itemSubtext, isActive && styles.itemSubtextActive]}>
                      {p.code || 'NO-CODE'}
                    </Text>
                  </View>
                  {isActive && (
                    <Ionicons name="checkmark-circle" size={20} color="#10B981" />
                  )}
                </TouchableOpacity>
              );
            }}
          />
          <SafeAreaView edges={['bottom']} />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const makeStyles = (tp: ThemedPalette) => StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  backdrop: {
    flex: 1,
  },
  content: {
    backgroundColor: tp.surface('#121212'),
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    minHeight: '50%',
    maxHeight: '80%',
    borderWidth: 1,
    borderColor: tp.line(0.1),
    borderBottomWidth: 0,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 20,
    borderBottomWidth: 1,
    borderBottomColor: tp.line(0.05),
  },
  title: {
    color: tp.text,
    fontFamily: 'Poppins-SemiBold', fontSize: 18,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: tp.fill(0.1),
    alignItems: 'center',
    justifyContent: 'center',
  },
  list: {
    padding: 16,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginTop: 12,
    paddingHorizontal: 12,
    minHeight: 44,
    borderRadius: 12,
    backgroundColor: tp.fill(0.05),
    borderWidth: 1,
    borderColor: tp.line(0.1),
  },
  searchInput: {
    flex: 1,
    color: tp.text,
    fontFamily: 'Urbanist-Regular', fontSize: 14,
    paddingVertical: 10,
  },
  searchCount: {
    color: tp.ink(0.4),
    fontFamily: 'Urbanist-Bold', fontSize: 11,
  },
  emptyText: {
    color: tp.ink(0.5),
    fontFamily: 'Urbanist-Regular', fontSize: 13,
    textAlign: 'center',
    paddingVertical: 24,
  },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    borderRadius: 16,
    marginBottom: 8,
    backgroundColor: tp.fill(0.03),
    borderWidth: 1,
    borderColor: tp.line(0.05),
  },
  itemActive: {
    backgroundColor: tp.fill(0.1),
    borderColor: tp.line(0.2),
  },
  iconContainer: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: tp.fill(0.05),
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 16,
  },
  iconContainerActive: {
    backgroundColor: tp.dk('#FFF', '#1D1D1F'),
  },
  itemTextContainer: {
    flex: 1,
  },
  itemName: {
    color: tp.text,
    fontFamily: 'Urbanist-SemiBold', fontSize: 15,
    marginBottom: 4,
  },
  itemNameActive: {
    fontFamily: 'Urbanist-Bold', color: tp.text,
  },
  itemSubtext: {
    color: tp.ink(0.4),
    fontFamily: 'Urbanist-Regular', fontSize: 12,
  },
  itemSubtextActive: {
    color: tp.ink(0.7),
  },
  divider: {
    height: 1,
    backgroundColor: tp.fill(0.05),
    marginVertical: 12,
    marginHorizontal: 16,
  },
});
const useStyles = createThemedStyles(makeStyles);
