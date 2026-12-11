/**
 * "Vendor Submitted Proof — Review Required" — port of web PPMCalendar
 * verification panel (PPMCalendar.tsx:871-899): shows the vendor's proof
 * (photos, certificate, invoice) and, unless read-only, Approve / Reject.
 * Approve -> verification_status 'verified'; Reject -> 'rejected' and the
 * task goes back to 'pending' (the server enforces both and the role gate).
 */

import React, { useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Alert, ScrollView } from 'react-native';
import { Image } from 'expo-image';
import { toast } from '@/lib/toast';
import { CheckCircle2, X, FileText, Receipt } from 'lucide-react-native';
import { ppmService, type PPMSchedule } from '@/services/ppmService';
import { openDocumentUrl } from './pickDocument';
import { certificateUrl, invoiceUrl } from './CompletionProofDocs';
import { Button, type PPMColors } from './ui';
import { resolveStorageUrl } from '@/lib/storageUrl';

export default function VerificationPanel({
  schedule,
  readOnly,
  colors,
  onReviewed,
}: {
  schedule: PPMSchedule;
  readOnly: boolean;
  colors: PPMColors;
  onReviewed: (next: PPMSchedule) => void | Promise<void>;
}) {
  const [busy, setBusy] = useState<'verified' | 'rejected' | null>(null);

  const photos: string[] =
    (schedule.attachments?.photos as string[] | undefined) || schedule.completion_photos || [];
  const cert = certificateUrl(schedule);
  const invoice = invoiceUrl(schedule);

  const review = async (decision: 'verified' | 'rejected') => {
    setBusy(decision);
    const res = await ppmService.reviewCompletion(schedule.id, decision);
    setBusy(null);
    if (!res.success) {
      toast.fromError(res.error, "Couldn't update the verification.");
      return;
    }
    await onReviewed(
      res.data ??
        (decision === 'verified'
          ? { ...schedule, verification_status: 'verified' }
          : { ...schedule, verification_status: 'rejected', status: 'pending' }),
    );
  };

  const confirmReject = () =>
    Alert.alert('Reject proof', 'Reject the vendor proof? The task goes back to Pending.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Reject', style: 'destructive', onPress: () => review('rejected') },
    ]);

  return (
    <View style={[st.box, { borderColor: '#3B82F655', backgroundColor: 'rgba(59,130,246,0.08)' }]}>
      <Text style={st.title}>VENDOR SUBMITTED PROOF — REVIEW REQUIRED</Text>

      {photos.length > 0 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 8 }}>
          {photos.map((url, i) => (
            <TouchableOpacity key={`${url}-${i}`} onPress={() => openDocumentUrl(url)} style={st.thumbWrap}>
              <Image source={{ uri: resolveStorageUrl(url) }} style={st.thumb} contentFit="cover" cachePolicy="memory-disk" transition={150} />
            </TouchableOpacity>
          ))}
        </ScrollView>
      ) : null}
      {cert ? (
        <TouchableOpacity onPress={() => openDocumentUrl(cert)} style={st.link}>
          <FileText size={14} color="#3B82F6" />
          <Text style={st.linkText}>Completion Certificate</Text>
        </TouchableOpacity>
      ) : null}
      {invoice ? (
        <TouchableOpacity onPress={() => openDocumentUrl(invoice)} style={st.link}>
          <Receipt size={14} color="#3B82F6" />
          <Text style={st.linkText}>Invoice</Text>
        </TouchableOpacity>
      ) : null}
      {photos.length === 0 && !cert && !invoice ? (
        <Text style={[st.none, { color: colors.textTertiary }]}>No documents attached</Text>
      ) : null}

      {!readOnly ? (
        <View style={st.actions}>
          <Button
            colors={colors}
            label="Approve"
            variant="success"
            onPress={() => review('verified')}
            loading={busy === 'verified'}
            disabled={!!busy}
            icon={<CheckCircle2 size={14} color="#FFFFFF" />}
            style={{ flex: 1 }}
          />
          <Button
            colors={colors}
            label="Reject"
            variant="danger"
            onPress={confirmReject}
            loading={busy === 'rejected'}
            disabled={!!busy}
            icon={<X size={14} color={colors.error} />}
            style={{ flex: 1 }}
          />
        </View>
      ) : null}
    </View>
  );
}

const st = StyleSheet.create({
  box: { borderWidth: 1, borderRadius: 14, padding: 14, marginTop: 16 },
  title: { fontSize: 11, fontFamily: 'Urbanist-Bold', color: '#3B82F6', letterSpacing: 0.6 },
  thumbWrap: { marginRight: 8, borderRadius: 10, overflow: 'hidden' },
  thumb: { width: 72, height: 72 },
  link: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8 },
  linkText: { fontSize: 13, fontFamily: 'Urbanist-Bold', color: '#3B82F6', textDecorationLine: 'underline' },
  none: { fontSize: 12, fontFamily: 'Urbanist-Medium', marginTop: 8 },
  actions: { flexDirection: 'row', gap: 10, marginTop: 12 },
});
