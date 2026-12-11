import React, { useRef, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, Modal, Platform, ActivityIndicator, TextInput, KeyboardAvoidingView, useWindowDimensions } from 'react-native';
import { Image } from 'expo-image';
import IconButton from '@/components/ui/IconButton';
import Svg, { Path, Circle, Rect, G, Defs, Pattern, Line } from 'react-native-svg';
import { Camera, ChevronDown } from 'lucide-react-native';
import { useTenantGlass, type TenantGlass } from '../tenantGlass';


export interface Room {
  id: string;
  name: string;
  capacity: number;
  location?: string | null;
  status: string;
  photo_url?: string | null;
  amenities?: string[];
  hourly_rate?: number | null;
  bookings?: any[]; // Local bookings array passed from parent
}

interface Slot {
  start_time: string;
  end_time: string;
}

interface MeetingRoomCardProps {
  room: Room;
  slots: Slot[];
  selectedDate: string;
  onBook: (room: Room, startTime: string, endTime: string, comment?: string, attendeeEmail?: string) => Promise<void>;
}

const SELECTED_DATE_LABEL_OPTIONS: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric' };

const formatLocalDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// selectedDate arrives either as YYYY-MM-DD or as the parent's display label (e.g. "Tue, Oct 27").
function isSelectedDateToday(selectedDate: string): boolean {
  if (!selectedDate) return false;
  const now = new Date();
  if (/^\d{4}-\d{2}-\d{2}/.test(selectedDate)) return selectedDate.slice(0, 10) === formatLocalDate(now);
  return selectedDate === now.toLocaleDateString('en-US', SELECTED_DATE_LABEL_OPTIONS);
}

function RoomIcon({ color }: { color: string }) {
  return (
    <Svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <Rect x="3" y="3" width="18" height="18" rx="2" />
      <Path d="M3 9h18M9 21V9" />
    </Svg>
  );
}

function ClockIcon({ color, size = 12 }: { color: string, size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <Circle cx="12" cy="12" r="10" />
      <Path d="M12 6v6l4 2" />
    </Svg>
  );
}

function StripedBackground({ stroke }: { stroke: string }) {
  return (
    <View style={StyleSheet.absoluteFill}>
      <Svg width="100%" height="100%">
        <Defs>
          <Pattern id="stripes" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <Line x1="0" y1="0" x2="0" y2="8" stroke={stroke} strokeWidth="4" />
          </Pattern>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#stripes)" />
      </Svg>
    </View>
  );
}

const timeToMins = (timeStr: string) => {
  const [h, m] = timeStr.split(':').map(Number);
  return h * 60 + m;
};

const minsToTime = (mins: number) => {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:00`;
};

const formatTimeForDisplay = (timeString: string) => {
  if (!timeString) return '';
  const [h, m] = timeString.split(':').map(Number);
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 || 12;
  return `${h12.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')} ${ampm}`;
};

function addMinutes(time: string, mins: number): string {
  const [h, m] = time.split(':').map(Number);
  const total = h * 60 + m + mins;
  const nh = Math.floor(total / 60);
  const nm = total % 60;
  return `${String(nh).padStart(2, '0')}:${String(nm).padStart(2, '0')}`;
}

export function MeetingRoomCard({ room, slots: apiSlots, selectedDate, onBook }: MeetingRoomCardProps) {
  const g = useTenantGlass();
  const styles = React.useMemo(() => makeStyles(g), [g]);
  const dynamicTimelineSlots = React.useMemo(() => {
    if (!apiSlots || apiSlots.length === 0) {
      const defaultSlots = [];
      for (let h = 9; h <= 18; h++) {
        for (let m = 0; m < 60; m += 15) {
          defaultSlots.push(`${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`);
        }
      }
      defaultSlots.push('19:00');
      return defaultSlots;
    }

    let minHour = 24;
    let maxHour = 0;

    apiSlots.forEach(slot => {
      const startH = parseInt(slot.start_time.split(':')[0], 10);
      const endH = parseInt(slot.end_time.split(':')[0], 10);
      const endM = parseInt(slot.end_time.split(':')[1], 10);

      if (startH < minHour) minHour = startH;
      if (endH > maxHour) maxHour = endH;
      if (endM > 0 && endH >= maxHour) {
         maxHour = endH + 1;
      }
    });

    if (minHour < 0 || minHour > 23) minHour = 9;
    if (maxHour < 0 || maxHour > 24) maxHour = 18;

    const computedSlots = [];
    for (let h = minHour; h < maxHour; h++) {
      for (let m = 0; m < 60; m += 15) {
        computedSlots.push(`${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`);
      }
    }
    computedSlots.push(`${String(maxHour).padStart(2, '0')}:00`);
    return computedSlots;
  }, [apiSlots]);

  const [isCustomTime, setIsCustomTime] = useState(false);
  const [customStart, setCustomStart] = useState('09:00');
  const [customEnd, setCustomEnd] = useState('10:00');
  const [customComment, setCustomComment] = useState('');
  const [customError, setCustomError] = useState('');
  const [enlargedPhoto, setEnlargedPhoto] = useState<string | null>(null);

  const [showStartDropdown, setShowStartDropdown] = useState(false);
  const [showEndDropdown, setShowEndDropdown] = useState(false);

  const [pendingBooking, setPendingBooking] = useState<{ start: string; end: string; comment: string; attendeeEmail: string } | null>(null);
  const [partialConfirm, setPartialConfirm] = useState<{ start: string; end: string; comment: string; attendeeEmail: string } | null>(null);
  const [isBooking, setIsBooking] = useState(false);
  const bookingRef = useRef(false);
  const { width: winW, height: winH } = useWindowDimensions();

  // Keep the last content on screen while each modal fades out (state is cleared on close).
  const lastPhoto = useRef<string | null>(null);
  if (enlargedPhoto) lastPhoto.current = enlargedPhoto;
  const dropdownMode = useRef<'start' | 'end'>('start');
  if (showStartDropdown) dropdownMode.current = 'start';
  else if (showEndDropdown) dropdownMode.current = 'end';
  const isStartMode = dropdownMode.current === 'start';
  const confirmOpen = !!pendingBooking || !!partialConfirm;
  const confirmSnapshot = useRef<{ partial: typeof partialConfirm; pending: typeof pendingBooking }>({ partial: null, pending: null });
  if (confirmOpen) confirmSnapshot.current = { partial: partialConfirm, pending: pendingBooking };
  const shownPartial = confirmOpen ? partialConfirm : confirmSnapshot.current.partial;
  const shownPending = confirmOpen ? pendingBooking : confirmSnapshot.current.pending;
  const closeConfirm = () => {
    if (bookingRef.current) return;
    setPendingBooking(null);
    setPartialConfirm(null);
  };
  const closeDropdown = () => { setShowStartDropdown(false); setShowEndDropdown(false); };

  // Like web RoomCard: on today's date, slots that have already ended are PAST and cannot be booked.
  const isToday = isSelectedDateToday(selectedDate);
  const nowDate = new Date();
  const currentMinutes = nowDate.getHours() * 60 + nowDate.getMinutes();

  // Determine availability for a specific time range
  const getSlotAvailability = (start: string, end: string): { type: 'PAST' | 'BOOKED' | 'AVAILABLE' | 'PARTIAL'; position?: 'left' | 'right'; availableTime?: { start: string; end: string } } => {
    const sMins = timeToMins(start);
    const eMins = timeToMins(end);

    if (isToday && eMins <= currentMinutes) {
      return { type: 'PAST' };
    }

    let freeSegments = [{ start: sMins, end: eMins }];

    if (room.bookings) {
      const overlaps = room.bookings.map((b: any) => ({
        start: timeToMins(b.start_time),
        end: timeToMins(b.end_time)
      })).filter((b: any) => b.start < eMins && b.end > sMins);

      for (const b of overlaps) {
        let newFree: {start: number, end: number}[] = [];
        for (const seg of freeSegments) {
          if (b.end <= seg.start || b.start >= seg.end) {
            newFree.push(seg);
          } else {
            if (b.start > seg.start) newFree.push({ start: seg.start, end: b.start });
            if (b.end < seg.end) newFree.push({ start: b.end, end: seg.end });
          }
        }
        freeSegments = newFree;
      }
    }

    freeSegments = freeSegments.filter(seg => (seg.end - seg.start) >= 30);

    if (freeSegments.length === 0) return { type: 'BOOKED' };

    if (freeSegments.length === 1 && freeSegments[0].start === sMins && freeSegments[0].end === eMins) {
      return { type: 'AVAILABLE', availableTime: { start, end } };
    }

    freeSegments.sort((a, b) => (b.end - b.start) - (a.end - a.start));
    const bestSeg = freeSegments[0];

    return {
      type: 'PARTIAL',
      position: bestSeg.start > sMins ? 'right' : 'left',
      availableTime: { start: minsToTime(bestSeg.start), end: minsToTime(bestSeg.end) }
    };
  };

  const handleCustomBook = () => {
    setCustomError('');

    const startMins = timeToMins(customStart);
    const endMins = timeToMins(customEnd);

    if (endMins <= startMins) {
      setCustomError('End time must be after start time.');
      return;
    }
    if (endMins - startMins < 30) {
      setCustomError('Minimum booking is 30 mins.');
      return;
    }

    const formattedStart = `${customStart}:00`;
    const formattedEnd = `${customEnd}:00`;

    const avail = getSlotAvailability(formattedStart, formattedEnd);
    if (avail.type === 'BOOKED' || avail.type === 'PARTIAL' || avail.type === 'PAST') {
      setCustomError('This custom time overlaps with an existing booking or is in the past.');
      return;
    }

    setPendingBooking({ start: formattedStart, end: formattedEnd, comment: customComment.trim(), attendeeEmail: '' });
  };

  const confirmBooking = async (start: string, end: string, comment?: string, attendeeEmail?: string) => {
    // Guard against a double tap creating two bookings.
    if (bookingRef.current) return;
    bookingRef.current = true;
    setIsBooking(true);
    try {
      await onBook(room, start, end, comment, attendeeEmail?.trim() || undefined);
    } finally {
      bookingRef.current = false;
      setIsBooking(false);
      setPendingBooking(null);
      setPartialConfirm(null);
      setCustomComment('');
    }
  };

  return (
    <View style={styles.card}>
      {/* Photo + Header Info */}
      <View style={styles.headerRow}>
        {/* Photo */}
        {room.photo_url ? (
          <TouchableOpacity activeOpacity={0.85} onPress={() => setEnlargedPhoto(room.photo_url!)} style={styles.photoWrap}>
            <Image source={{ uri: room.photo_url }} style={styles.photoThumb} contentFit="cover" cachePolicy="memory-disk" transition={150} />
            <View style={styles.photoBadge}>
              <Camera size={12} color="#FFFFFF" />
            </View>
          </TouchableOpacity>
        ) : (
          <View style={styles.photoWrap}>
            <View style={[styles.photoThumb, styles.photoPlaceholder]}>
              <RoomIcon color={g.ink(0.3)} />
            </View>
          </View>
        )}
        {/* Info */}
        <View style={styles.infoCol}>
          <Text style={styles.roomName}>{room.name}</Text>
          <View style={styles.metaRow}>
             <Text style={styles.metaText}>{room.capacity} People</Text>
             <Text style={styles.metaDot}>•</Text>
             <Text style={[styles.metaText, { flexShrink: 1 }]} numberOfLines={2}>{room.location || 'General'}</Text>
             {room.hourly_rate != null && (
               <>
                 <Text style={styles.metaDot}>•</Text>
                 <Text style={[styles.metaText, { fontFamily: 'Urbanist-Bold', color: g.accent }]}>
                   {Number(room.hourly_rate) > 0 ? `₹${Number(room.hourly_rate).toLocaleString('en-IN')}/hr` : 'Free'}
                 </Text>
               </>
             )}
          </View>
        </View>
      </View>

      {/* Fullscreen Photo Modal */}
      <Modal visible={!!enlargedPhoto} transparent animationType="fade" onRequestClose={() => setEnlargedPhoto(null)}>
        <TouchableOpacity
          style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.95)', justifyContent: 'center', alignItems: 'center' }}
          activeOpacity={1}
          onPress={() => setEnlargedPhoto(null)}
        >
          {!!lastPhoto.current && (
            <Image
              source={{ uri: lastPhoto.current }}
              style={{ width: winW * 0.95, height: winH * 0.7, borderRadius: 16 }}
              contentFit="contain"
              cachePolicy="memory-disk"
              transition={150}
            />
          )}
          <IconButton
            accessibilityLabel="Close photo"
            onPress={() => setEnlargedPhoto(null)}
            size={28}
            color="#FFFFFF"
            style={{ position: 'absolute', top: 50, right: 16 }}
          />
        </TouchableOpacity>
      </Modal>

      {/* Bookings Section */}
      <View style={styles.bookingSection}>
        <View style={styles.bookingHeader}>
            <Text style={styles.sectionTitle}>Select Time</Text>
            <TouchableOpacity onPress={() => setIsCustomTime(!isCustomTime)} style={styles.toggleBtn}>
                <ClockIcon color={g.accent} />
                <Text style={styles.toggleText}>{isCustomTime ? 'Quick Picks' : 'Custom Time'}</Text>
            </TouchableOpacity>
        </View>

        {isCustomTime ? (
            <View style={styles.customTimeBox}>
                <View style={[styles.customTimeRow, { zIndex: 10 }]}>
                    {/* Start Time */}
                    {/* Start Time */}
                    <View style={styles.dropdownContainer}>
                        <Text style={styles.timeLabel}>Start Time</Text>
                        <TouchableOpacity
                            style={styles.dropdownBtn}
                            onPress={() => { setShowStartDropdown(true); setShowEndDropdown(false); }}
                        >
                            <Text style={styles.dropdownBtnText}>{formatTimeForDisplay(customStart)}</Text>
                            <ChevronDown color={g.ink(0.5)} size={16} />
                        </TouchableOpacity>
                    </View>

                    {/* End Time */}
                    <View style={styles.dropdownContainer}>
                        <Text style={styles.timeLabel}>End Time</Text>
                        <TouchableOpacity
                            style={styles.dropdownBtn}
                            onPress={() => { setShowEndDropdown(true); setShowStartDropdown(false); }}
                        >
                            <Text style={styles.dropdownBtnText}>{formatTimeForDisplay(customEnd)}</Text>
                            <ChevronDown color={g.ink(0.5)} size={16} />
                        </TouchableOpacity>
                    </View>
                </View>

                {/* Dropdown Modal */}
                <Modal visible={showStartDropdown || showEndDropdown} transparent animationType="fade" onRequestClose={closeDropdown}>
                  <TouchableOpacity
                    style={styles.modalOverlay}
                    activeOpacity={1}
                    onPress={closeDropdown}
                  >
                    <View style={styles.modalDropdownContainer}>
                      <Text style={styles.modalTitle}>{isStartMode ? 'Select Start Time' : 'Select End Time'}</Text>
                      <ScrollView style={{ maxHeight: 300, width: '100%' }} showsVerticalScrollIndicator={true}>
                        {(isStartMode ? dynamicTimelineSlots.slice(0, -1) : dynamicTimelineSlots.filter(s => s > customStart)).map(slot => (
                           <TouchableOpacity
                             key={slot}
                             style={[styles.dropdownItem, slot === (isStartMode ? customStart : customEnd) && styles.dropdownItemSelected]}
                             onPress={() => {
                                if (showStartDropdown) {
                                   setCustomStart(slot);
                                   if (slot >= customEnd) setCustomEnd(addMinutes(slot, 60));
                                   setShowStartDropdown(false);
                                } else {
                                   setCustomEnd(slot);
                                   setShowEndDropdown(false);
                                }
                             }}
                           >
                             <Text style={[styles.dropdownItemText, slot === (isStartMode ? customStart : customEnd) && styles.dropdownItemTextSelected]}>
                               {formatTimeForDisplay(slot)}
                             </Text>
                           </TouchableOpacity>
                        ))}
                      </ScrollView>
                      <TouchableOpacity style={styles.modalCloseBtn} onPress={closeDropdown}>
                          <Text style={styles.modalCloseBtnText}>Close</Text>
                      </TouchableOpacity>
                    </View>
                  </TouchableOpacity>
                </Modal>

                <Text style={styles.inputLabel}>Comment (optional)</Text>
                <TextInput
                  style={styles.commentInput}
                  placeholder="e.g. Project review with design team"
                  placeholderTextColor={g.ink(0.3)}
                  value={customComment}
                  onChangeText={setCustomComment}
                  multiline
                  numberOfLines={2}
                  maxLength={200}
                />

                {!!customError && <Text style={styles.errorText}>{customError}</Text>}
                <TouchableOpacity onPress={handleCustomBook} style={styles.customBookBtn}>
                    <Text style={styles.customBookBtnText}>Book Custom Time</Text>
                </TouchableOpacity>
            </View>
        ) : (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.slotsScroll}>
                {apiSlots.length === 0 ? (
                    <Text style={styles.noSlotsText}>No predefined slots. Use Custom Time.</Text>
                ) : apiSlots.map((slot, i) => {
                    const avail = getSlotAvailability(slot.start_time, slot.end_time);
                    const isBooked = avail.type === 'BOOKED' || avail.type === 'PAST';
                    const isPartial = avail.type === 'PARTIAL';
                    const timeDisplay = formatTimeForDisplay(slot.start_time);
                    const [time, ampm] = timeDisplay.split(' ');

                    return (
                        <TouchableOpacity
                            key={i}
                            disabled={isBooked}
                            onPress={() => {
                                if (!isBooked && avail.availableTime) {
                                    if (isPartial) {
                                        setPartialConfirm({ ...avail.availableTime, comment: '', attendeeEmail: '' });
                                    } else {
                                        setPendingBooking({ ...avail.availableTime, comment: '', attendeeEmail: '' });
                                    }
                                }
                            }}
                            style={[
                                styles.slotBtn,
                                { overflow: 'hidden' }, // Ensure absolute children are clipped
                                isBooked && styles.slotBtnBooked,
                                (!isBooked && !isPartial) && styles.slotBtnAvailable,
                                isPartial && { borderColor: g.pick('rgba(212,160,23,0.3)', 'rgba(161,122,12,0.45)') }
                            ]}
                        >
                            {isPartial && (
                                <View style={[StyleSheet.absoluteFill, { flexDirection: 'row' }]}>
                                    <View style={{
                                        flex: 1,
                                        backgroundColor: avail.position === 'left' ? 'transparent' : g.pick('rgba(212,160,23,0.1)', 'rgba(212,160,23,0.16)'),
                                        borderRightWidth: avail.position === 'left' ? 0 : 1,
                                        borderColor: g.pick('rgba(212,160,23,0.3)', 'rgba(161,122,12,0.45)'),
                                        overflow: 'hidden'
                                    }}>
                                        {avail.position === 'left' && <StripedBackground stroke={g.line(0.15)} />}
                                    </View>
                                    <View style={{
                                        flex: 1,
                                        backgroundColor: avail.position === 'right' ? 'transparent' : g.pick('rgba(212,160,23,0.1)', 'rgba(212,160,23,0.16)'),
                                        overflow: 'hidden'
                                    }}>
                                        {avail.position === 'right' && <StripedBackground stroke={g.line(0.15)} />}
                                    </View>
                                </View>
                            )}
                            <View style={{ zIndex: 1, alignItems: 'center' }}>
                                <Text style={[
                                    styles.slotTime,
                                    isBooked ? styles.slotTimeBooked : styles.slotTimeAvailable
                                ]}>{time}</Text>
                                <Text style={[
                                    styles.slotAmPm,
                                    isBooked ? styles.slotTimeBooked : (isPartial ? styles.slotAmPmPartial : styles.slotAmPmAvailable)
                                ]}>{ampm}</Text>
                            </View>
                        </TouchableOpacity>
                    );
                })}
            </ScrollView>
        )}
      </View>

      {/* Confirmation Modal */}
      <Modal visible={confirmOpen} transparent animationType="fade" onRequestClose={closeConfirm}>
          <KeyboardAvoidingView style={styles.modalOverlay} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
              <View style={styles.modalContent}>
                  <Text style={styles.modalTitle}>Confirm Booking</Text>
                  {shownPartial ? (
                      <>
                        <Text style={styles.modalDesc}>Only part of this slot is available.</Text>
                        <Text style={styles.modalTime}>{formatTimeForDisplay(shownPartial.start)} - {formatTimeForDisplay(shownPartial.end)}</Text>
                        <TextInput
                          style={[styles.commentInput, { marginBottom: 20 }]}
                          placeholder="Add comment (optional)"
                          placeholderTextColor={g.ink(0.3)}
                          value={shownPartial.comment}
                          onChangeText={(text) => partialConfirm && setPartialConfirm({ ...partialConfirm, comment: text })}
                          multiline
                          numberOfLines={2}
                          maxLength={200}
                        />
                        <Text style={styles.inputLabel}>Notify Email / Guest Email (optional)</Text>
                        <TextInput
                          style={[styles.commentInput, { marginBottom: 20 }]}
                          placeholder="e.g. user@gmail.com or invitee email..."
                          placeholderTextColor={g.ink(0.3)}
                          value={shownPartial.attendeeEmail}
                          onChangeText={(text) => partialConfirm && setPartialConfirm({ ...partialConfirm, attendeeEmail: text })}
                          keyboardType="email-address"
                          autoCapitalize="none"
                          autoCorrect={false}
                        />
                      </>
                  ) : shownPending ? (
                      <>
                        <Text style={styles.modalDesc}>{room.name} on {selectedDate}</Text>
                        <Text style={styles.modalTime}>{formatTimeForDisplay(shownPending.start)} - {formatTimeForDisplay(shownPending.end)}</Text>
                        {room.hourly_rate != null && (
                          <View style={{ backgroundColor: g.recess(0.2), padding: 8, borderRadius: 8, marginBottom: 12 }}>
                            <Text style={{ fontFamily: 'Urbanist-Regular', fontSize: 11, color: g.ink(0.7) }}>
                              Rate: {Number(room.hourly_rate) > 0 ? `₹${Number(room.hourly_rate).toLocaleString('en-IN')}/hr` : 'Free'} • Duration: {((timeToMins(shownPending.end) - timeToMins(shownPending.start)) / 60).toFixed(1)} hrs
                            </Text>
                            {Number(room.hourly_rate) > 0 && (
                              <Text style={{ fontFamily: 'Urbanist-Bold', fontSize: 13, color: g.accent, marginTop: 2 }}>
                                Estimated: ₹{Math.round(((timeToMins(shownPending.end) - timeToMins(shownPending.start)) / 60) * Number(room.hourly_rate)).toLocaleString('en-IN')}
                              </Text>
                            )}
                          </View>
                        )}
                        <TextInput
                          style={[styles.commentInput, { marginBottom: 20 }]}
                          placeholder="Add comment (optional)"
                          placeholderTextColor={g.ink(0.3)}
                          value={shownPending.comment}
                          onChangeText={(text) => pendingBooking && setPendingBooking({ ...pendingBooking, comment: text })}
                          multiline
                          numberOfLines={2}
                          maxLength={200}
                        />
                        <Text style={styles.inputLabel}>Notify Email / Guest Email (optional)</Text>
                        <TextInput
                          style={[styles.commentInput, { marginBottom: 20 }]}
                          placeholder="e.g. user@gmail.com or invitee email..."
                          placeholderTextColor={g.ink(0.3)}
                          value={shownPending.attendeeEmail}
                          onChangeText={(text) => pendingBooking && setPendingBooking({ ...pendingBooking, attendeeEmail: text })}
                          keyboardType="email-address"
                          autoCapitalize="none"
                          autoCorrect={false}
                        />
                      </>
                  ) : null}

                  <View style={styles.modalActions}>
                      <TouchableOpacity
                          style={styles.modalCancel}
                          onPress={closeConfirm}
                          disabled={isBooking}
                      >
                          <Text style={styles.modalCancelText}>Cancel</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                          style={styles.modalConfirm}
                          onPress={() => {
                              const b = pendingBooking || partialConfirm;
                              if (b) confirmBooking(b.start, b.end, b.comment, b.attendeeEmail);
                          }}
                          disabled={isBooking || !confirmOpen}
                      >
                          {isBooking ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.modalConfirmText}>Confirm</Text>}
                      </TouchableOpacity>
                  </View>
              </View>
          </KeyboardAvoidingView>
      </Modal>

    </View>
  );
}

const makeStyles = (g: TenantGlass) => StyleSheet.create({
  card: {
    ...g.shadow,
    backgroundColor: g.glass(0.08),
    borderRadius: 16,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: g.line(0.12),
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
  },
  photoWrap: {
    marginRight: 14,
  },
  photoThumb: {
    width: 56,
    height: 56,
    borderRadius: 14,
  },
  photoBadge: {
    position: 'absolute',
    bottom: 4,
    right: 4,
    backgroundColor: 'rgba(0,0,0,0.5)',
    borderRadius: 8,
    padding: 3,
  },
  photoPlaceholder: {
    backgroundColor: 'rgba(112,143,150,0.15)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  iconWrap: {
    width: 48,
    height: 48,
    borderRadius: 14,
    backgroundColor: 'rgba(112,143,150,0.15)',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 14,
  },
  infoCol: {
    flex: 1,
  },
  roomName: {
    fontFamily: 'Urbanist-Bold', fontSize: 16,
    color: g.ink(),
    marginBottom: 4,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  metaText: {
    fontFamily: 'Urbanist-Medium', fontSize: 12,
    color: g.ink(0.6),
  },
  metaDot: {
    color: g.ink(0.3),
    marginHorizontal: 6,
    fontFamily: 'Urbanist-Regular', fontSize: 12,
    marginTop: -2,
  },
  bookingSection: {
    borderTopWidth: 1,
    borderTopColor: g.line(0.08),
    paddingTop: 12,
  },
  bookingHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  sectionTitle: {
    fontFamily: 'Urbanist-Bold', fontSize: 11,
    color: g.ink(0.5),
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  toggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  toggleText: {
    fontFamily: 'Urbanist-Bold', fontSize: 10,
    color: g.accent,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  customTimeBox: {
    backgroundColor: g.recess(0.2),
    borderRadius: 12,
    padding: 12,
  },
  customTimeRow: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 12,
  },
  timeInputCol: {
    flex: 1,
  },
  timeLabel: {
    fontFamily: 'Urbanist-Bold', fontSize: 10,
    color: g.ink(0.5),
    marginBottom: 6,
  },
  timeInput: {
    backgroundColor: g.glass(0.05),
    borderWidth: 1,
    borderColor: g.line(0.1),
    borderRadius: 8,
    color: g.ink(),
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontFamily: 'Urbanist-Regular', fontSize: 14,
  },
  errorText: {
    color: g.pick('#FF6B6B', '#DC2626'),
    fontFamily: 'Urbanist-Bold', fontSize: 10,
    marginBottom: 8,
  },
  inputLabel: {
    fontFamily: 'Urbanist-Bold', fontSize: 11,
    color: g.ink(0.5),
    marginBottom: 6,
    marginTop: 12,
  },
  commentInput: {
    backgroundColor: g.glass(0.05),
    borderWidth: 1,
    borderColor: g.line(0.1),
    borderRadius: 8,
    color: g.ink(),
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontFamily: 'Urbanist-Regular', fontSize: 13,
    textAlignVertical: 'top',
    minHeight: 56,
  },
  customBookBtn: {
    backgroundColor: '#4F6E75',
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
  },
  customBookBtnText: {
    color: '#fff',
    fontFamily: 'Urbanist-Bold', fontSize: 12,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },

  dropdownContainer: {
    flex: 1,
  },
  dropdownBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: g.glass(0.05),
    borderWidth: 1,
    borderColor: g.line(0.1),
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  dropdownBtnText: {
    color: g.ink(),
    fontFamily: 'Urbanist-SemiBold', fontSize: 14,
  },
  modalDropdownContainer: {
    backgroundColor: g.pick('#1E2330', '#FFFFFF'),
    borderRadius: 16,
    width: '80%',
    maxWidth: 320,
    borderWidth: 1,
    borderColor: g.line(0.1),
    overflow: 'hidden',
    maxHeight: '80%',
  },
  modalCloseBtn: {
    padding: 16,
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: g.line(0.05),
    backgroundColor: g.glass(0.02),
  },
  modalCloseBtnText: {
    color: g.accent,
    fontFamily: 'Urbanist-Bold', fontSize: 14,
  },
  dropdownItem: {
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderBottomWidth: 1,
    borderBottomColor: g.line(0.05),
  },
  dropdownItemSelected: {
    backgroundColor: 'rgba(112,143,150,0.15)',
  },
  dropdownItemText: {
    color: g.ink(0.7),
    fontFamily: 'Urbanist-Regular', fontSize: 14,
  },
  dropdownItemTextSelected: {
    fontFamily: 'Urbanist-Bold', color: g.ink(),
  },

  slotsScroll: {
    gap: 8,
    paddingBottom: 4,
  },
  noSlotsText: {
    color: g.ink(0.5),
    fontFamily: 'Urbanist-Regular', fontSize: 12,
    fontStyle: 'italic',
  },
  slotBtn: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 64,
  },
  slotBtnAvailable: {
    borderColor: 'rgba(112,143,150,0.3)',
    backgroundColor: 'rgba(112,143,150,0.1)',
  },
  slotBtnBooked: {
    borderColor: 'transparent',
    backgroundColor: g.pick('rgba(255,255,255,0.05)', 'rgba(15,23,42,0.05)'),
  },
  slotBtnPartial: {
    borderColor: g.pick('rgba(212,160,23,0.3)', 'rgba(161,122,12,0.45)'),
    backgroundColor: 'rgba(212,160,23,0.1)',
  },
  slotTime: {
    fontFamily: 'Urbanist-Bold', fontSize: 14,
    marginBottom: 2,
  },
  slotAmPm: {
    fontFamily: 'Urbanist-Bold', fontSize: 10,
    textTransform: 'uppercase',
  },
  slotTimeAvailable: {
    color: g.ink(),
  },
  slotTimeBooked: {
    color: g.ink(0.3),
  },
  slotAmPmAvailable: {
    color: g.accent,
  },
  slotAmPmPartial: {
    color: g.pick('#D4A017', '#8A6A0B'),
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: g.overlay(0.7),
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalContent: {
    backgroundColor: g.pick('#1E2330', '#FFFFFF'),
    borderRadius: 20,
    padding: 24,
    width: '100%',
    maxWidth: 340,
    borderWidth: 1,
    borderColor: g.line(0.1),
  },
  modalTitle: {
    fontFamily: 'Poppins-SemiBold', fontSize: 18,
    color: g.ink(),
    marginBottom: 8,
    textAlign: 'center',
  },
  modalDesc: {
    fontFamily: 'Urbanist-Regular', fontSize: 14,
    color: g.ink(0.6),
    textAlign: 'center',
    marginBottom: 16,
  },
  modalTime: {
    fontFamily: 'Poppins-SemiBold', fontSize: 20,
    color: g.accent,
    textAlign: 'center',
    marginBottom: 24,
  },
  modalComment: {
    fontFamily: 'Urbanist-Regular', fontSize: 12,
    color: g.ink(0.7),
    textAlign: 'center',
    marginBottom: 16,
  },
  modalActions: {
    flexDirection: 'row',
    gap: 12,
  },
  modalCancel: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: g.line(0.2),
    alignItems: 'center',
  },
  modalCancelText: {
    fontFamily: 'Urbanist-Bold', color: g.ink(0.7),
  },
  modalConfirm: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: 12,
    backgroundColor: '#4F6E75',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalConfirmText: {
    fontFamily: 'Urbanist-Bold', color: '#fff',
  },
});
