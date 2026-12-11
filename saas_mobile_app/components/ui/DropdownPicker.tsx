import React, { useState, useMemo } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  Modal,
  FlatList,
  StyleSheet,
  StyleProp,
  ViewStyle,
  Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';

export interface DropdownOption {
  id: string;
  name: string;
  subtitle?: string;
  icon?: keyof typeof Ionicons.glyphMap;
}

interface DropdownPickerProps {
  label?: string;
  value: string;
  options: DropdownOption[];
  onSelect: (id: string) => void;
  placeholder?: string;
  allOptionLabel?: string;
  allOptionValue?: string;
  modalTitle?: string;
  searchPlaceholder?: string;
  disabled?: boolean;
  accentColor?: string;
  containerStyle?: StyleProp<ViewStyle>;
  compact?: boolean;
  icon?: keyof typeof Ionicons.glyphMap;
}

export const DropdownPicker: React.FC<DropdownPickerProps> = ({
  label,
  value,
  options,
  onSelect,
  placeholder = 'Select an option...',
  allOptionLabel,
  allOptionValue = '',
  modalTitle,
  searchPlaceholder = 'Search options...',
  disabled = false,
  accentColor = '#708F96',
  containerStyle,
  compact = false,
  icon = 'business-outline',
}) => {
  const { theme, isDark } = useTheme();
  const [modalVisible, setModalVisible] = useState(false);
  const [search, setSearch] = useState('');

  const colors = useMemo(() => {
    return {
      text: isDark ? '#FFFFFF' : '#0F172A',
      subtext: isDark ? '#94A3B8' : '#64748B',
      muted: isDark ? '#64748B' : '#94A3B8',
      card: isDark ? '#1E293B' : '#FFFFFF',
      border: isDark ? 'rgba(255,255,255,0.1)' : '#E2E8F0',
      surface: isDark ? '#0F172A' : '#F8FAFC',
      input: isDark ? 'rgba(255,255,255,0.06)' : '#F1F5F9',
      activeBg: isDark ? 'rgba(112,143,150,0.18)' : '#F0F9F8',
      backdrop: 'rgba(0,0,0,0.6)',
    };
  }, [isDark]);

  // Combine "All" option if provided
  const fullOptions = useMemo(() => {
    const list: DropdownOption[] = [];
    if (allOptionLabel) {
      list.push({
        id: allOptionValue,
        name: allOptionLabel,
        subtitle: `View all ${options.length} locations`,
        icon: 'grid-outline',
      });
    }
    return list.concat(options);
  }, [allOptionLabel, allOptionValue, options]);

  const selectedItem = useMemo(() => {
    return fullOptions.find((opt) => opt.id === value);
  }, [fullOptions, value]);

  const filteredOptions = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return fullOptions;
    return fullOptions.filter(
      (opt) =>
        opt.name.toLowerCase().includes(q) ||
        (opt.subtitle && opt.subtitle.toLowerCase().includes(q))
    );
  }, [fullOptions, search]);

  const handleSelect = (id: string) => {
    onSelect(id);
    setModalVisible(false);
    setSearch('');
  };

  return (
    <View style={[styles.container, containerStyle]}>
      {label ? (
        <Text style={[styles.label, { color: colors.subtext }]}>{label}</Text>
      ) : null}

      <TouchableOpacity
        style={[
          styles.trigger,
          compact && styles.triggerCompact,
          {
            backgroundColor: colors.card,
            borderColor: colors.border,
            opacity: disabled ? 0.6 : 1,
          },
        ]}
        onPress={() => !disabled && setModalVisible(true)}
        activeOpacity={0.75}
        disabled={disabled}
      >
        <View
          style={[
            styles.iconWrap,
            compact && styles.iconWrapCompact,
            { backgroundColor: `${accentColor}18` },
          ]}
        >
          <Ionicons
            name={selectedItem?.icon || icon}
            size={compact ? 14 : 17}
            color={accentColor}
          />
        </View>

        <View style={styles.textWrap}>
          <Text
            style={[
              styles.selectedText,
              compact && styles.selectedTextCompact,
              { color: selectedItem ? colors.text : colors.muted },
            ]}
            numberOfLines={1}
          >
            {selectedItem ? selectedItem.name : placeholder}
          </Text>
          {!compact && selectedItem?.subtitle ? (
            <Text
              style={[styles.selectedSubtext, { color: colors.subtext }]}
              numberOfLines={1}
            >
              {selectedItem.subtitle}
            </Text>
          ) : null}
        </View>

        <Ionicons
          name="chevron-down"
          size={compact ? 15 : 18}
          color={colors.subtext}
        />
      </TouchableOpacity>

      <Modal
        visible={modalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => {
          setModalVisible(false);
          setSearch('');
        }}
      >
        <View style={[styles.modalOverlay, { backgroundColor: colors.backdrop }]}>
          <TouchableOpacity
            style={styles.modalBackdrop}
            activeOpacity={1}
            onPress={() => {
              setModalVisible(false);
              setSearch('');
            }}
          />
          <View
            style={[
              styles.modalSheet,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            {/* Modal Header */}
            <View style={[styles.modalHeader, { borderBottomColor: colors.border }]}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.modalTitle, { color: colors.text }]}>
                  {modalTitle || label || 'Select Option'}
                </Text>
                <Text style={[styles.modalCount, { color: colors.subtext }]}>
                  {fullOptions.length} option{fullOptions.length !== 1 ? 's' : ''} available
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => {
                  setModalVisible(false);
                  setSearch('');
                }}
                style={[styles.closeBtn, { backgroundColor: colors.input }]}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              >
                <Ionicons name="close" size={20} color={colors.text} />
              </TouchableOpacity>
            </View>

            {/* Search Bar if > 4 options */}
            {fullOptions.length > 4 ? (
              <View
                style={[
                  styles.searchContainer,
                  { backgroundColor: colors.card, borderColor: colors.border },
                ]}
              >
                <Ionicons name="search" size={17} color={colors.muted} />
                <TextInput
                  value={search}
                  onChangeText={setSearch}
                  placeholder={searchPlaceholder}
                  placeholderTextColor={colors.muted}
                  style={[styles.searchInput, { color: colors.text }]}
                  autoCorrect={false}
                  clearButtonMode="while-editing"
                />
                {search.length > 0 && Platform.OS !== 'ios' ? (
                  <TouchableOpacity onPress={() => setSearch('')}>
                    <Ionicons name="close-circle" size={16} color={colors.muted} />
                  </TouchableOpacity>
                ) : null}
              </View>
            ) : null}

            {/* List */}
            <FlatList
              data={filteredOptions}
              keyExtractor={(item) => item.id}
              contentContainerStyle={styles.listContent}
              keyboardShouldPersistTaps="handled"
              renderItem={({ item }) => {
                const isSelected = item.id === value;
                return (
                  <TouchableOpacity
                    style={[
                      styles.optionRow,
                      {
                        backgroundColor: isSelected ? colors.activeBg : colors.card,
                        borderColor: isSelected ? accentColor : colors.border,
                      },
                    ]}
                    onPress={() => handleSelect(item.id)}
                    activeOpacity={0.7}
                  >
                    <View
                      style={[
                        styles.optionIconWrap,
                        {
                          backgroundColor: isSelected
                            ? `${accentColor}25`
                            : colors.input,
                        },
                      ]}
                    >
                      <Ionicons
                        name={item.icon || icon}
                        size={17}
                        color={isSelected ? accentColor : colors.subtext}
                      />
                    </View>
                    <View style={styles.optionTextWrap}>
                      <Text
                        style={[
                          styles.optionTitle,
                          {
                            color: isSelected ? accentColor : colors.text,
                            fontWeight: isSelected ? '700' : '600',
                          },
                        ]}
                        numberOfLines={1}
                      >
                        {item.name}
                      </Text>
                      {item.subtitle ? (
                        <Text
                          style={[styles.optionSub, { color: colors.subtext }]}
                          numberOfLines={1}
                        >
                          {item.subtitle}
                        </Text>
                      ) : null}
                    </View>
                    {isSelected ? (
                      <Ionicons
                        name="checkmark-circle"
                        size={21}
                        color={accentColor}
                      />
                    ) : (
                      <Ionicons
                        name="chevron-forward"
                        size={16}
                        color={colors.muted}
                      />
                    )}
                  </TouchableOpacity>
                );
              }}
              ListEmptyComponent={
                <View style={styles.emptyContainer}>
                  <Ionicons
                    name="search-outline"
                    size={36}
                    color={colors.muted}
                  />
                  <Text style={[styles.emptyText, { color: colors.subtext }]}>
                    No matching options found
                  </Text>
                </View>
              }
            />
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    marginVertical: 4,
  },
  label: {
    fontFamily: 'Urbanist-Bold', fontSize: 11,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginBottom: 6,
  },
  trigger: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 14,
    borderWidth: 1,
    minHeight: 48,
  },
  triggerCompact: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    minHeight: 36,
  },
  iconWrap: {
    width: 32,
    height: 32,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  iconWrapCompact: {
    width: 24,
    height: 24,
    borderRadius: 7,
    marginRight: 8,
  },
  textWrap: {
    flex: 1,
    justifyContent: 'center',
  },
  selectedText: {
    fontFamily: 'Urbanist-Bold', fontSize: 14,
  },
  selectedTextCompact: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 12,
  },
  selectedSubtext: {
    fontFamily: 'Urbanist-Regular', fontSize: 11,
    marginTop: 1,
  },
  modalOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  modalBackdrop: {
    ...StyleSheet.absoluteFill,
  },
  modalSheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    maxHeight: '80%',
    paddingBottom: 24,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 14,
    borderBottomWidth: 1,
  },
  modalTitle: {
    fontFamily: 'Urbanist-Bold', fontSize: 17,
  },
  modalCount: {
    fontFamily: 'Urbanist-Regular', fontSize: 12,
    marginTop: 2,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 16,
    marginTop: 12,
    marginBottom: 4,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
  },
  searchInput: {
    flex: 1,
    marginLeft: 8,
    fontFamily: 'Urbanist-Regular', fontSize: 14,
    padding: 0,
  },
  listContent: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 24,
    gap: 8,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 14,
    borderWidth: 1,
  },
  optionIconWrap: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  optionTextWrap: {
    flex: 1,
  },
  optionTitle: {
    fontFamily: 'Urbanist-Regular', fontSize: 14,
  },
  optionSub: {
    fontFamily: 'Urbanist-Regular', fontSize: 11,
    marginTop: 2,
  },
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 36,
  },
  emptyText: {
    fontFamily: 'Urbanist-Regular', fontSize: 13,
    marginTop: 8,
  },
});

export default DropdownPicker;
