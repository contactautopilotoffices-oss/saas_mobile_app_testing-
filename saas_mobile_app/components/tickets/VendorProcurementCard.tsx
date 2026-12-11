/**
 * Tag Procurement (Vendor Needed): web ticket page control, in the Ops design.
 *  - VendorStatusCard: shows the vendor request on the ticket once tagged (pending / arranged) with Edit.
 *  - VendorTagSheet: one sheet to tag / edit / remove (POST / DELETE /api/tickets/:id/tag-vendor):
 *    what is needed (required), optional procurement user, quick suggestions.
 * Hidden for requester roles, same as web (callers pass canTag = !isTenant).
 */
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Tag, Clock, CheckCircle2, Pencil, Check, Users } from 'lucide-react-native';
import { OpsSheet } from '@/components/ops/Sheets';
import { OC, OF, shadowCard } from '@/components/ops/theme';
import { toast } from '@/lib/toast';
import { showSuccess } from '@/components/ops/Motion';
import { haptics } from '@/lib/haptics';
import { getProcurementUsers, removeTicketVendorTag, tagTicketVendor } from '@/utils/api/mobileApi';

export interface VendorTicket {
  id: string;
  property_id: string;
  organization_id?: string | null;
  needs_vendor_procurement?: boolean | null;
  vendor_procurement_status?: string | null;
  vendor_procurement_note?: string | null;
  vendor_arranged_details?: string | null;
  assigned_procurement_user_id?: string | null;
}

const SUGGESTIONS = ['AC technician', 'Plumber', 'Electrician', 'Carpenter', 'Pest control', 'Lift / elevator service', 'Glass / glazing', 'Painter'];

export function VendorTagSheet({ visible, onClose, ticket, onChanged }: { visible: boolean; onClose: () => void; ticket: VendorTicket; onChanged: () => void }) {
  const isTagged = Boolean(ticket.needs_vendor_procurement);
  const [note, setNote] = useState('');
  const [userId, setUserId] = useState<string | null>(null);
  const [users, setUsers] = useState<{ id: string; full_name: string }[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  useEffect(() => {
    if (!visible) return;
    setNote(ticket.vendor_procurement_note || '');
    setUserId(ticket.assigned_procurement_user_id ?? null);
    setLoadingUsers(true);
    getProcurementUsers({ propertyId: ticket.property_id, organizationId: ticket.organization_id ?? undefined })
      .then((u) => setUsers(u ?? []))
      .catch(() => setUsers([]))
      .finally(() => setLoadingUsers(false));
  }, [visible, ticket.property_id, ticket.organization_id, ticket.vendor_procurement_note, ticket.assigned_procurement_user_id]);

  const submit = async () => {
    if (!note.trim() || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await tagTicketVendor(ticket.id, note.trim(), userId);
      if (isTagged) toast.success('Vendor request updated');
      else showSuccess({ kind: 'vendor', title: 'Procurement tagged', sub: 'They will arrange a vendor' });
      onClose();
      onChanged();
    } catch (err: any) {
      toast.fromError(err, "Couldn't tag procurement.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const remove = () =>
    Alert.alert('Remove vendor request?', 'This cancels the request to Procurement for an external vendor.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          try {
            await removeTicketVendorTag(ticket.id);
            toast.success('Vendor request removed');
            onClose();
            onChanged();
          } catch (err: any) {
            toast.fromError(err, "Couldn't remove the vendor request.");
          } finally {
            setBusy(false);
          }
        },
      },
    ]);

  const options = [{ id: '', full_name: 'Any procurement user' }, ...users];

  return (
    <OpsSheet visible={visible} onClose={() => !busy && onClose()} title={isTagged ? 'Edit vendor request' : 'Tag vendor needed'}>
      <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 14, paddingBottom: 4 }} keyboardShouldPersistTaps="handled">
        <Text style={v.help}>Procurement will arrange an external vendor for this job and see your note.</Text>

        <View>
          <Text style={v.label}>What vendor or service is needed? *</Text>
          <TextInput
            value={note}
            onChangeText={setNote}
            placeholder="e.g. AC technician to replace the compressor"
            placeholderTextColor={OC.textSoft}
            multiline
            style={v.input}
          />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, marginTop: 10 }}>
            {SUGGESTIONS.map((sug) => (
              <Pressable
                key={sug}
                onPress={() => {
                  haptics.select();
                  setNote((n) => (n.trim() ? (n.toLowerCase().includes(sug.toLowerCase()) ? n : `${n.trim()} · ${sug}`) : `${sug} needed`));
                }}
                style={v.chip}
              >
                <Text style={v.chipText}>{sug}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>

        <View>
          <Text style={v.label}>Send to (optional)</Text>
          {loadingUsers ? (
            <ActivityIndicator color={OC.primary} style={{ marginVertical: 10 }} />
          ) : users.length === 0 ? (
            <Text style={v.help}>No procurement users found. The procurement team will be notified.</Text>
          ) : (
            <View style={{ gap: 8 }}>
              {options.map((u) => {
                const on = (userId ?? '') === u.id;
                return (
                  <Pressable key={u.id || 'any'} onPress={() => { haptics.select(); setUserId(u.id || null); }} style={[v.person, on && v.personOn]}>
                    <View style={[v.avatar, !u.id && { backgroundColor: OC.hairline }]}>
                      {u.id ? <Text style={v.avatarText}>{u.full_name.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase()}</Text> : <Users size={15} color={OC.textMuted} />}
                    </View>
                    <Text style={v.personName} numberOfLines={1}>
                      {u.full_name}
                    </Text>
                    <View style={[v.radio, on && v.radioOn]}>{on ? <Check size={12} color="#fff" /> : null}</View>
                  </Pressable>
                );
              })}
            </View>
          )}
        </View>

        {/* Web modal note */}
        <Text style={v.help}>Procurement gets an email and sees this ticket on their dashboard until a vendor is arranged.</Text>
      </ScrollView>

      <View style={v.footer}>
        {isTagged ? (
          <Pressable onPress={remove} disabled={busy} style={[v.btn, v.btnGhost]}>
            <Text style={[v.btnText, { color: OC.errorText }]}>Remove</Text>
          </Pressable>
        ) : null}
        <Pressable onPress={submit} disabled={busy || !note.trim()} style={[v.btn, { flex: 1.6, backgroundColor: OC.navy, opacity: busy || !note.trim() ? 0.5 : 1 }]}>
          {busy ? <ActivityIndicator color="#fff" /> : <Tag size={17} color="#fff" />}
          <Text style={v.btnText}>{isTagged ? 'Update request' : 'Tag procurement'}</Text>
        </Pressable>
      </View>
    </OpsSheet>
  );
}

/** Status card shown on the ticket once a vendor is requested (web ticket page). */
export function VendorStatusCard({ ticket, canTag, onEdit }: { ticket: VendorTicket; canTag: boolean; onEdit: () => void }) {
  if (!ticket.needs_vendor_procurement) return null;
  const arranged = ticket.vendor_procurement_status === 'vendor_arranged';
  const fg = arranged ? OC.successText : OC.warningText;
  const bg = arranged ? '#E7F8F1' : '#FEF6E4';
  return (
    <View style={[v.card, { borderColor: arranged ? '#A7F3D0' : '#FDE68A' }]}>
      <View style={v.cardHead}>
        <View style={[v.cardIcon, { backgroundColor: bg }]}>{arranged ? <CheckCircle2 size={18} color={fg} /> : <Clock size={18} color={fg} />}</View>
        <View style={{ flex: 1, marginLeft: 12 }}>
          <Text style={v.cardTitle}>{arranged ? 'Vendor arranged' : 'Vendor requested'}</Text>
          <Text style={[v.cardSub, { color: fg }]}>{arranged ? 'Procurement has arranged it' : 'Waiting for procurement'}</Text>
        </View>
        {canTag ? (
          <Pressable onPress={onEdit} hitSlop={8} style={v.edit}>
            <Pencil size={14} color={OC.primaryDark} />
            <Text style={v.editText}>Edit</Text>
          </Pressable>
        ) : null}
      </View>
      <Text style={v.cardBody}>
        {arranged
          ? ticket.vendor_arranged_details || 'Procurement has arranged an external vendor for this ticket.'
          : ticket.vendor_procurement_note || 'Tagged for Procurement to arrange an external service vendor.'}
      </Text>
    </View>
  );
}

/** Backwards-compatible wrapper: status card + its own sheet. */
export default function VendorProcurementCard({ ticket, canTag, onChanged }: { ticket: VendorTicket; canTag: boolean; onChanged: () => void; [k: string]: any }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <VendorStatusCard ticket={ticket} canTag={canTag} onEdit={() => setOpen(true)} />
      {canTag ? <VendorTagSheet visible={open} onClose={() => setOpen(false)} ticket={ticket} onChanged={onChanged} /> : null}
    </>
  );
}

const v = StyleSheet.create({
  help: { fontFamily: OF.body, fontSize: 13, lineHeight: 18, color: OC.textMuted },
  label: { fontFamily: OF.display, fontSize: 14, color: OC.text, marginBottom: 8 },
  input: { minHeight: 96, textAlignVertical: 'top', borderRadius: 16, borderWidth: 1, borderColor: OC.border, backgroundColor: '#fff', padding: 12, fontFamily: OF.body, fontSize: 15, color: OC.text },
  chip: { borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7, backgroundColor: '#F4F7F8', borderWidth: 1, borderColor: OC.hairline },
  chipText: { fontFamily: OF.display, fontSize: 12, color: OC.text },
  person: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 16, borderWidth: 1, borderColor: OC.hairline, backgroundColor: '#fff', padding: 10 },
  personOn: { borderColor: OC.primary, backgroundColor: '#F2F6F7' },
  avatar: { width: 34, height: 34, borderRadius: 17, backgroundColor: OC.primary, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontFamily: OF.display, fontSize: 12, color: '#fff' },
  personName: { flex: 1, fontFamily: OF.display, fontSize: 14, color: OC.text },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: OC.border, alignItems: 'center', justifyContent: 'center' },
  radioOn: { backgroundColor: OC.navy, borderColor: OC.navy },
  footer: { flexDirection: 'row', gap: 10, marginTop: 16 },
  btn: { flex: 1, height: 54, borderRadius: 18, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  btnGhost: { backgroundColor: '#FDECEC' },
  btnText: { fontFamily: OF.display, fontSize: 15, color: '#fff' },
  card: { backgroundColor: '#fff', borderRadius: 22, padding: 16, borderWidth: 1, ...shadowCard },
  cardHead: { flexDirection: 'row', alignItems: 'center' },
  cardIcon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  cardTitle: { fontFamily: OF.display, fontSize: 15, color: OC.text },
  cardSub: { fontFamily: 'Urbanist-Bold', fontSize: 12, marginTop: 1 },
  cardBody: { fontFamily: OF.body, fontSize: 14, lineHeight: 20, color: OC.text, marginTop: 10 },
  edit: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: '#E6EEF0' },
  editText: { fontFamily: OF.display, fontSize: 12, color: OC.primaryDark },
});
