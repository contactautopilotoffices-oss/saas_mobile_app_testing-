import React, { useState, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Switch,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import { useServerQuery } from '@/hooks/useServerQuery';
import { haptics } from '@/lib/haptics';
import {
  meetingAssistantService,
  MeetingSpace,
  MeetingPerson,
  MEETING_SPACES,
  isMeetingSpace,
} from '@/services/meetingAssistantService';

// Web 2026-11-04: six spaces (the server checks the role for each)
const SPACES: Array<{ key: MeetingSpace; label: string }> = MEETING_SPACES.map((s) => ({ key: s.key, label: `${s.label} Space` }));

export default function NewMeetingScreen() {
  const { colors, isDark } = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ space?: string }>();

  const [space, setSpace] = useState<MeetingSpace>(isMeetingSpace(params.space) ? params.space : 'tech');
  const [title, setTitle] = useState('');
  const [confidential, setConfidential] = useState(false);
  const [selectedAttendeeIds, setSelectedAttendeeIds] = useState<string[]>([]);
  const [extraNames, setExtraNames] = useState<string[]>([]);
  const [newExtraName, setNewExtraName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [peopleSearch, setPeopleSearch] = useState('');

  // Fetch people list for attendees
  const peopleKey = ['meetings', 'people', space] as const;
  const { data: meetingData, isLoading: loadingPeople } = useServerQuery(peopleKey, () =>
    meetingAssistantService.list(space)
  );

  const people = meetingData?.people || [];

  const filteredPeople = useMemo(() => {
    if (!peopleSearch.trim()) return people;
    const q = peopleSearch.toLowerCase().trim();
    return people.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.department && p.department.toLowerCase().includes(q))
    );
  }, [people, peopleSearch]);

  const toggleAttendee = (id: string) => {
    haptics.select();
    setSelectedAttendeeIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const addExtraName = () => {
    const trimmed = newExtraName.trim();
    if (!trimmed) return;
    if (extraNames.includes(trimmed)) return;
    haptics.tap();
    setExtraNames((prev) => [...prev, trimmed]);
    setNewExtraName('');
  };

  const removeExtraName = (name: string) => {
    haptics.select();
    setExtraNames((prev) => prev.filter((x) => x !== name));
  };

  const handleStart = async () => {
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      Alert.alert('Missing Title', 'Please enter a name or topic for the meeting.');
      return;
    }

    try {
      setSubmitting(true);
      haptics.tap();
      const { id } = await meetingAssistantService.create(
        {
          title: trimmedTitle,
          attendeeIds: selectedAttendeeIds,
          extraNames,
          confidential,
        },
        space
      );

      router.replace({
        pathname: '/meetings/record',
        params: { id, title: trimmedTitle, space },
      } as any);
    } catch (err) {
      Alert.alert('Error', err instanceof Error ? err.message : 'Could not start meeting');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.background }]} edges={['top', 'bottom', 'left', 'right']}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => router.back()}
          style={[styles.iconButton, { backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)' }]}
        >
          <Ionicons name="close" size={20} color={colors.textPrimary} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>New Meeting</Text>
        <View style={{ width: 36 }} />
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        {/* Space Picker */}
        <Text style={[styles.sectionLabel, { color: colors.textSecondary }]}>WORKSPACE</Text>
        <View style={styles.spaceRow}>
          {SPACES.map((sp) => {
            const isSelected = space === sp.key;
            return (
              <TouchableOpacity
                key={sp.key}
                onPress={() => {
                  haptics.select();
                  setSpace(sp.key);
                }}
                style={[
                  styles.spacePill,
                  isSelected
                    ? { backgroundColor: colors.primary }
                    : {
                        backgroundColor: isDark ? colors.surface : '#F3F4F6',
                        borderColor: isDark ? colors.border : '#E5E7EB',
                        borderWidth: 1,
                      },
                ]}
              >
                <Text
                  style={[
                    styles.spacePillText,
                    { color: isSelected ? '#FFFFFF' : colors.textPrimary },
                  ]}
                >
                  {sp.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* Title Input */}
        <Text style={[styles.sectionLabel, { color: colors.textSecondary, marginTop: 16 }]}>
          MEETING TITLE
        </Text>
        <TextInput
          placeholder="e.g. Operations Review & Requisitions"
          placeholderTextColor={colors.textSecondary}
          value={title}
          onChangeText={setTitle}
          style={[
            styles.input,
            {
              backgroundColor: isDark ? colors.surface : '#FFFFFF',
              borderColor: isDark ? colors.border : '#E5E7EB',
              color: colors.textPrimary,
            },
          ]}
        />

        {/* Confidential Toggle */}
        <View
          style={[
            styles.toggleCard,
            {
              backgroundColor: isDark ? colors.surface : '#FFFFFF',
              borderColor: isDark ? colors.border : '#E5E7EB',
            },
          ]}
        >
          <View style={styles.toggleTextWrapper}>
            <View style={styles.toggleTitleRow}>
              <Ionicons name="lock-closed-outline" size={16} color="#F59E0B" />
              <Text style={[styles.toggleTitle, { color: colors.textPrimary }]}>Confidential Meeting</Text>
            </View>
            <Text style={[styles.toggleDescription, { color: colors.textSecondary }]}>
              Only you will be able to see this meeting and its AI transcript.
            </Text>
          </View>
          <Switch
            value={confidential}
            onValueChange={(val) => {
              haptics.select();
              setConfidential(val);
            }}
            trackColor={{ false: isDark ? '#374151' : '#D1D5DB', true: colors.primary }}
          />
        </View>

        {/* Guest / Extra Names */}
        <Text style={[styles.sectionLabel, { color: colors.textSecondary, marginTop: 20 }]}>
          GUEST / EXTERNAL ATTENDEES
        </Text>
        <View style={styles.addNameRow}>
          <TextInput
            placeholder="Type name (e.g. Vendor Rohan)..."
            placeholderTextColor={colors.textSecondary}
            value={newExtraName}
            onChangeText={setNewExtraName}
            onSubmitEditing={addExtraName}
            style={[
              styles.input,
              {
                flex: 1,
                backgroundColor: isDark ? colors.surface : '#FFFFFF',
                borderColor: isDark ? colors.border : '#E5E7EB',
                color: colors.textPrimary,
                marginBottom: 0,
              },
            ]}
          />
          <TouchableOpacity onPress={addExtraName} style={[styles.addButton, { backgroundColor: colors.primary }]}>
            <Ionicons name="add" size={20} color="#FFFFFF" />
          </TouchableOpacity>
        </View>

        {extraNames.length > 0 && (
          <View style={styles.chipWrap}>
            {extraNames.map((name) => (
              <View
                key={name}
                style={[
                  styles.chip,
                  {
                    backgroundColor: isDark ? 'rgba(59, 130, 246, 0.15)' : 'rgba(59, 130, 246, 0.1)',
                    borderColor: '#3B82F6',
                  },
                ]}
              >
                <Text style={styles.chipText}>{name}</Text>
                <TouchableOpacity onPress={() => removeExtraName(name)}>
                  <Ionicons name="close-circle" size={16} color="#3B82F6" />
                </TouchableOpacity>
              </View>
            ))}
          </View>
        )}

        {/* Team Members Present */}
        <View style={styles.teamHeaderRow}>
          <Text style={[styles.sectionLabel, { color: colors.textSecondary, marginBottom: 0 }]}>
            TEAM MEMBERS PRESENT ({selectedAttendeeIds.length})
          </Text>
          {selectedAttendeeIds.length > 0 && (
            <TouchableOpacity onPress={() => setSelectedAttendeeIds([])}>
              <Text style={{ fontFamily: 'Urbanist-Medium', fontSize: 12, color: colors.primary }}>Clear all</Text>
            </TouchableOpacity>
          )}
        </View>

        <TextInput
          placeholder="Filter team members..."
          placeholderTextColor={colors.textSecondary}
          value={peopleSearch}
          onChangeText={setPeopleSearch}
          style={[
            styles.input,
            {
              backgroundColor: isDark ? colors.surface : '#FFFFFF',
              borderColor: isDark ? colors.border : '#E5E7EB',
              color: colors.textPrimary,
              fontSize: 13,
              paddingVertical: 10,
              marginTop: 8,
            },
          ]}
        />

        {loadingPeople ? (
          <ActivityIndicator size="small" color={colors.primary} style={{ marginTop: 16 }} />
        ) : (
          <View style={styles.peopleList}>
            {filteredPeople.map((person) => {
              const isSelected = selectedAttendeeIds.includes(person.id);
              return (
                <TouchableOpacity
                  key={person.id}
                  onPress={() => toggleAttendee(person.id)}
                  style={[
                    styles.personRow,
                    {
                      backgroundColor: isDark ? colors.surface : '#FFFFFF',
                      borderColor: isSelected ? colors.primary : isDark ? colors.border : '#E5E7EB',
                    },
                  ]}
                >
                  <View style={styles.personInfo}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Text style={[styles.personName, { color: colors.textPrimary }]}>{person.name}</Text>
                      {/* LiveVoice ID: this person set up their voice, so the notes can name them */}
                      {person.voiceReady && <Ionicons name="mic" size={12} color={colors.primary} accessibilityLabel="Voice set up" />}
                    </View>
                    {person.department && (
                      <Text style={[styles.personDept, { color: colors.textSecondary }]}>
                        {person.department}
                      </Text>
                    )}
                  </View>
                  <View
                    style={[
                      styles.checkbox,
                      isSelected && { backgroundColor: colors.primary, borderColor: colors.primary },
                    ]}
                  >
                    {isSelected && <Ionicons name="checkmark" size={14} color="#FFFFFF" />}
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>
        )}
      </ScrollView>

      {/* Start Button Footer */}
      <View style={[styles.footer, { backgroundColor: isDark ? colors.surface : '#FFFFFF', borderTopColor: colors.border }]}>
        <TouchableOpacity
          onPress={handleStart}
          disabled={submitting}
          style={[
            styles.submitButton,
            { backgroundColor: colors.primary },
            submitting && { opacity: 0.7 },
          ]}
        >
          {submitting ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <>
              <Ionicons name="mic" size={20} color="#FFFFFF" />
              <Text style={styles.submitButtonText}>Start Recording</Text>
            </>
          )}
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  iconButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontFamily: 'Poppins-SemiBold', fontSize: 18,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 24,
  },
  sectionLabel: {
    fontFamily: 'Urbanist-Bold', fontSize: 11,
    letterSpacing: 0.8,
    marginBottom: 8,
  },
  spaceRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  spacePill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 16,
  },
  spacePillText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 13,
  },
  input: {
    height: 46,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    fontFamily: 'Urbanist-Regular', fontSize: 14,
    marginBottom: 12,
  },
  toggleCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    marginTop: 4,
  },
  toggleTextWrapper: {
    flex: 1,
    marginRight: 12,
  },
  toggleTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
  },
  toggleTitle: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 14,
  },
  toggleDescription: {
    fontFamily: 'Urbanist-Regular', fontSize: 12,
    lineHeight: 16,
  },
  addNameRow: {
    flexDirection: 'row',
    gap: 8,
  },
  addButton: {
    width: 46,
    height: 46,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 10,
    marginBottom: 12,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    borderWidth: 1,
    gap: 6,
  },
  chipText: {
    fontFamily: 'Urbanist-Medium', fontSize: 12,
    color: '#3B82F6',
  },
  teamHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 16,
  },
  peopleList: {
    gap: 8,
    marginTop: 8,
  },
  personRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  personInfo: {
    flex: 1,
  },
  personName: {
    fontFamily: 'Urbanist-Medium', fontSize: 14,
  },
  personDept: {
    fontFamily: 'Urbanist-Regular', fontSize: 12,
    marginTop: 2,
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: '#9CA3AF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  footer: {
    padding: 16,
    borderTopWidth: 1,
  },
  submitButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: 50,
    borderRadius: 25,
    gap: 8,
  },
  submitButtonText: {
    color: '#FFFFFF',
    fontFamily: 'Urbanist-Bold', fontSize: 16,
  },
});
