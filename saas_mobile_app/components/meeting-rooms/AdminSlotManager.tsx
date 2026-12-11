import React, { useMemo, useState } from 'react';
import { useTenantGlass, type TenantGlass } from '@/components/tenant/tenantGlass';
import { useQueryClient } from '@tanstack/react-query';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, Modal, Pressable, ActivityIndicator, Alert, Platform, RefreshControl } from 'react-native';
import { toast } from '@/lib/toast';
import IconButton from '@/components/ui/IconButton';
import { AppToast } from '@/components/ui/AppToast';
import DateTimePicker, { DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { Clock, Pencil, Plus, Trash2 } from 'lucide-react-native';
import {
  getMeetingRoomSlotsApi,
  createMeetingRoomSlotApi,
  updateMeetingRoomSlotApi,
  deleteMeetingRoomSlotApi,
  MeetingRoomSlot,
} from '@/services/meetingRoomService';
import { useMeetingRoomStore } from '@/stores/meetingRoomStore';
import { useServerQuery } from '@/hooks/useServerQuery';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';

const SLOTS_KEY = ['meeting-rooms', 'slots'] as const;
const NO_SLOTS: MeetingRoomSlot[] = [];

const toInput = (t?: string) => (t ? t.substring(0, 5) : '09:00');

const formatTimeForDisplay = (t: string) => {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 || 12;
  return `${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${ampm}`;
};

const durationLabel = (start: string, end: string) => {
  const [sh, sm] = start.split(':').map(Number);
  const [eh, em] = end.split(':').map(Number);
  const diff = eh * 60 + em - (sh * 60 + sm);
  return diff >= 60 ? `${(diff / 60).toFixed(1)} hrs` : `${diff} mins`;
};

const hhmmToDate = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date();
  d.setHours(h || 0, m || 0, 0, 0);
  return d;
};

const dateToHhmm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

function TimeField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const g = useTenantGlass();
  const styles = useMemo(() => makeStyles(g), [g]);
  const [open, setOpen] = useState(false);
  const handle = (event: DateTimePickerEvent, date?: Date) => {
    if (Platform.OS === 'android') setOpen(false);
    if (event.type === 'set' && date) onChange(dateToHhmm(date));
  };
  return (
    <View style={{ marginBottom: 14 }}>
      <Text style={styles.label}>{label}</Text>
      <TouchableOpacity style={styles.timeBtn} onPress={() => setOpen((o) => !o)}>
        <Clock size={14} color={g.pick('#94A3B8', '#64748B')} />
        <Text style={styles.timeBtnText}>{formatTimeForDisplay(value)}</Text>
      </TouchableOpacity>
      {open && (
        <DateTimePicker
          value={hhmmToDate(value)}
          mode="time"
          minuteInterval={Platform.OS === 'ios' ? 5 : undefined}
          display={Platform.OS === 'ios' ? 'spinner' : 'default'}
          themeVariant="dark"
          onChange={handle}
        />
      )}
    </View>
  );
}

/** Web AdminSlotManager: predefined quick-pick time slots shown to everyone booking a room. */
export default function AdminSlotManager() {
  const g = useTenantGlass();
  const styles = useMemo(() => makeStyles(g), [g]);
  const queryClient = useQueryClient();
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<MeetingRoomSlot | null>(null);
  const [start, setStart] = useState('09:00');
  const [end, setEnd] = useState('10:00');
  const [isSaving, setIsSaving] = useState(false);

  // The booking screens cache slots for 5 minutes; drop that cache so a change shows up right away.
  const invalidateBookingSlots = () => useMeetingRoomStore.setState({ slotsTimestamp: null });

  // Slots are scoped server-side by the caller (GET /api/meeting-room-slots takes no params).
  const { data: slots = NO_SLOTS, isLoading, error: slotsError, refetch } = useServerQuery<MeetingRoomSlot[]>(
    SLOTS_KEY,
    async () => {
      const res = await getMeetingRoomSlotsApi();
      if (res.error) throw new Error(res.error);
      return res.slots ?? [];
    }
  );
  const { refreshing, onRefresh } = usePullToRefresh(refetch);

  const openAdd = () => {
    setEditing(null);
    setStart('09:00');
    setEnd('10:00');
    setModalOpen(true);
  };

  const openEdit = (slot: MeetingRoomSlot) => {
    setEditing(slot);
    setStart(toInput(slot.start_time));
    setEnd(toInput(slot.end_time));
    setModalOpen(true);
  };

  const handleDelete = (slot: MeetingRoomSlot) => {
    Alert.alert('Delete slot', 'Are you sure you want to delete this time slot?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          const res = await deleteMeetingRoomSlotApi(slot.id);
          if (res.error) {
            toast.fromError(res.error, "Couldn't delete the slot.");
            return;
          }
          queryClient.setQueryData(SLOTS_KEY, (prev: MeetingRoomSlot[] | undefined) => (prev ?? []).filter((s) => s.id !== slot.id));
          invalidateBookingSlots();
          queryClient.invalidateQueries({ queryKey: SLOTS_KEY });
        },
      },
    ]);
  };

  const handleSave = async () => {
    if (end <= start) {
      toast.warning('Invalid slot', 'End time must be after start time.');
      return;
    }
    if (isSaving) return;
    setIsSaving(true);
    const res = editing
      ? await updateMeetingRoomSlotApi(editing.id, `${start}:00`, `${end}:00`)
      : await createMeetingRoomSlotApi(`${start}:00`, `${end}:00`);
    setIsSaving(false);
    if (res.error) {
      toast.fromError(res.error, "Couldn't save the slot. Please ensure times are valid.");
      return;
    }
    setModalOpen(false);
    invalidateBookingSlots();
    queryClient.invalidateQueries({ queryKey: SLOTS_KEY });
  };

  return (
    <View style={{ flex: 1 }}>
      <ScrollView
        contentContainerStyle={{ padding: 16, paddingBottom: 80, gap: 12 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#708F96" />}
      >
        <View style={styles.headerCard}>
          <View style={{ flex: 1 }}>
            <Text style={styles.headerTitle}>Predefined Time Slots</Text>
            <Text style={styles.headerSub}>Manage the quick-pick time slots available to tenants.</Text>
          </View>
          <TouchableOpacity style={styles.addBtn} onPress={openAdd}>
            <Plus size={14} color="#FFF" />
            <Text style={styles.addBtnText}>Add Slot</Text>
          </TouchableOpacity>
        </View>

        {isLoading ? (
          <ActivityIndicator color="#708F96" style={{ marginTop: 32 }} />
        ) : slotsError && slots.length === 0 ? (
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>Couldn't load slots</Text>
            <Text style={styles.headerSub}>{slotsError.message}. Pull down to retry.</Text>
          </View>
        ) : slots.length === 0 ? (
          <View style={styles.empty}>
            <Clock size={36} color={g.ink(0.25)} />
            <Text style={styles.emptyTitle}>No slots defined</Text>
            <Text style={styles.headerSub}>Add slots to make it easier for tenants to book standard times.</Text>
          </View>
        ) : (
          slots.map((slot) => (
            <View key={slot.id} style={styles.slotCard}>
              <View style={styles.slotIcon}>
                <Clock size={18} color="#708F96" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.slotTime}>
                  {formatTimeForDisplay(slot.start_time)} - {formatTimeForDisplay(slot.end_time)}
                </Text>
                <Text style={styles.slotDuration}>Duration: {durationLabel(slot.start_time, slot.end_time)}</Text>
              </View>
              <TouchableOpacity style={styles.iconBtn} onPress={() => openEdit(slot)}>
                <Pencil size={16} color={g.pick('#94A3B8', '#64748B')} />
              </TouchableOpacity>
              <TouchableOpacity style={styles.iconBtn} onPress={() => handleDelete(slot)}>
                <Trash2 size={16} color="#F43F5E" />
              </TouchableOpacity>
            </View>
          ))
        )}
      </ScrollView>

      <Modal visible={modalOpen} transparent animationType="fade" onRequestClose={() => !isSaving && setModalOpen(false)}>
        <Pressable style={styles.overlay} onPress={() => !isSaving && setModalOpen(false)}>
          <Pressable style={styles.modal} onPress={() => {}}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>{editing ? 'Edit Slot' : 'Add Time Slot'}</Text>
              <IconButton accessibilityLabel="Close" onPress={() => setModalOpen(false)} disabled={isSaving} size={18} color={g.pick('#94A3B8', '#64748B')} style={{ marginRight: -10 }} />
            </View>
            <View style={{ padding: 16 }}>
              <TimeField label="Start Time" value={start} onChange={setStart} />
              <TimeField label="End Time" value={end} onChange={setEnd} />
            </View>
            <View style={styles.modalFooter}>
              <TouchableOpacity style={[styles.footerBtn, styles.cancelBtn]} onPress={() => setModalOpen(false)} disabled={isSaving}>
                <Text style={styles.cancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.footerBtn, styles.saveBtn, isSaving && { opacity: 0.6 }]} onPress={handleSave} disabled={isSaving}>
                {isSaving ? <ActivityIndicator size="small" color="#FFF" /> : null}
                <Text style={styles.saveText}>{isSaving ? 'Saving...' : 'Save Slot'}</Text>
              </TouchableOpacity>
            </View>
          </Pressable>
        </Pressable>
        <AppToast />
      </Modal>
    </View>
  );
}

const makeStyles = (g: TenantGlass) => StyleSheet.create({
  headerCard: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderRadius: 16, backgroundColor: g.glass(0.05), borderWidth: 1, borderColor: g.line(0.1) },
  headerTitle: { fontSize: 15, fontFamily: 'Poppins-SemiBold', color: g.ink() },
  headerSub: { fontSize: 12, fontFamily: 'Urbanist-Medium', color: g.pick('#94A3B8', '#475569'), marginTop: 2, textAlign: 'left' },
  addBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#4F6E75', paddingHorizontal: 12, paddingVertical: 9, borderRadius: 10 },
  addBtnText: { fontSize: 11, fontFamily: 'Urbanist-Bold', color: '#FFF', textTransform: 'uppercase' },
  empty: { alignItems: 'center', gap: 8, paddingVertical: 40, paddingHorizontal: 24, borderRadius: 16, borderWidth: 1.5, borderStyle: 'dashed', borderColor: g.line(0.12) },
  emptyTitle: { fontSize: 15, fontFamily: 'Poppins-SemiBold', color: g.ink() },
  slotCard: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14, borderRadius: 16, backgroundColor: g.glass(0.05), borderWidth: 1, borderColor: g.line(0.1) },
  slotIcon: { width: 38, height: 38, borderRadius: 19, backgroundColor: 'rgba(112,143,150,0.18)', alignItems: 'center', justifyContent: 'center' },
  slotTime: { fontSize: 14, fontFamily: 'Urbanist-Bold', color: g.ink() },
  slotDuration: { fontSize: 10, fontFamily: 'Urbanist-Bold', color: g.pick('#94A3B8', '#475569'), textTransform: 'uppercase', letterSpacing: 0.5, marginTop: 2 },
  iconBtn: { padding: 8, borderRadius: 10, backgroundColor: g.pick('rgba(255,255,255,0.06)', 'rgba(15,23,42,0.05)') },
  overlay: { flex: 1, backgroundColor: g.overlay(0.65), justifyContent: 'center', padding: 24 },
  modal: { backgroundColor: g.pick('#1E293B', '#FFFFFF'), borderRadius: 20, overflow: 'hidden', borderWidth: 1, borderColor: g.line(0.1) },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 16, borderBottomWidth: 1, borderBottomColor: g.line(0.1) },
  modalTitle: { fontSize: 16, fontFamily: 'Poppins-SemiBold', color: g.ink() },
  label: { fontSize: 10, fontFamily: 'Urbanist-Bold', color: g.pick('#94A3B8', '#475569'), textTransform: 'uppercase', letterSpacing: 1, marginBottom: 6 },
  timeBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 11, borderRadius: 12, backgroundColor: g.recess(0.25), borderWidth: 1, borderColor: g.line(0.1) },
  timeBtnText: { fontSize: 15, fontFamily: 'Urbanist-Bold', color: g.ink() },
  modalFooter: { flexDirection: 'row', gap: 12, padding: 16, borderTopWidth: 1, borderTopColor: g.line(0.1) },
  footerBtn: { flex: 1, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', paddingVertical: 12, borderRadius: 12 },
  cancelBtn: { borderWidth: 1, borderColor: g.line(0.15) },
  cancelText: { fontSize: 14, fontFamily: 'Urbanist-Bold', color: g.pick('#CBD5E1', '#334155') },
  saveBtn: { backgroundColor: '#4F6E75' },
  saveText: { fontSize: 14, fontFamily: 'Urbanist-Bold', color: '#FFFFFF' },
});
