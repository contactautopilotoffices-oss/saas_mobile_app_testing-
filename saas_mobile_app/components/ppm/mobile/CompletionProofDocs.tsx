/**
 * Completion Certificate + Invoice rows of the task detail — port of web
 * PPMCalendar "Completion Proof" (PPMCalendar.tsx:763-825): view, upload a
 * PDF / DOC / DOCX, delete. Uses the existing attachments route
 * (attach_type doc / invoice).
 */

import React, { useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Alert, ActivityIndicator } from 'react-native';
import { toast } from '@/lib/toast';
import { FileText, Receipt, X, Upload, ExternalLink } from 'lucide-react-native';
import { ppmService, type PPMSchedule } from '@/services/ppmService';
import { pickDocument, openDocumentUrl } from './pickDocument';
import type { PPMColors } from './ui';

type DocKind = 'certificate' | 'invoice';

export function certificateUrl(s: PPMSchedule): string | null {
  return (s.attachments?.certificate as string | undefined) || s.completion_doc_url || null;
}
export function invoiceUrl(s: PPMSchedule): string | null {
  return (s.attachments?.invoice as string | undefined) || s.invoice_url || null;
}

export default function CompletionProofDocs({
  schedule,
  canEdit,
  colors,
  onChanged,
}: {
  schedule: PPMSchedule;
  /** Web: upload / delete only in edit mode on a done task without submitted / verified vendor proof. */
  canEdit: boolean;
  colors: PPMColors;
  /** Receives the schedule with the new / removed URL, then the caller refetches. */
  onChanged: (next: PPMSchedule) => void | Promise<void>;
}) {
  const [busy, setBusy] = useState<DocKind | null>(null);

  const upload = async (kind: DocKind) => {
    try {
      const file = await pickDocument({ extensions: ['pdf', 'doc', 'docx'], maxBytes: 20 * 1024 * 1024 });
      if (!file) return;
      setBusy(kind);
      const res = await ppmService.uploadAttachment(schedule.id, file.uri, kind, file.name, file.mimeType);
      if (!res.success || !res.data) throw new Error(String(res.error || 'Upload failed'));
      const url = res.data;
      await onChanged(
        kind === 'certificate'
          ? { ...schedule, completion_doc_url: url, attachments: { ...(schedule.attachments || {}), certificate: url } }
          : { ...schedule, invoice_url: url, attachments: { ...(schedule.attachments || {}), invoice: url } },
      );
    } catch (err: any) {
      toast.fromError(err, "Couldn't upload the document.");
    } finally {
      setBusy(null);
    }
  };

  const remove = (kind: DocKind, url: string) => {
    Alert.alert('Remove document', `Remove the ${kind === 'certificate' ? 'completion certificate' : 'invoice'}?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          setBusy(kind);
          const res = await ppmService.deleteAttachment(schedule.id, url, kind);
          setBusy(null);
          if (!res.success) {
            toast.fromError(res.error, "Couldn't remove the document.");
            return;
          }
          const atts = { ...(schedule.attachments || {}) } as Record<string, any>;
          if (kind === 'certificate') {
            delete atts.certificate;
            await onChanged({ ...schedule, completion_doc_url: null, attachments: atts });
          } else {
            delete atts.invoice;
            await onChanged({ ...schedule, invoice_url: null, attachments: atts });
          }
        },
      },
    ]);
  };

  const rows: { kind: DocKind; label: string; url: string | null; Icon: typeof FileText; empty: string }[] = [
    { kind: 'certificate', label: 'Completion Certificate', url: certificateUrl(schedule), Icon: FileText, empty: 'No certificate' },
    { kind: 'invoice', label: 'Invoice', url: invoiceUrl(schedule), Icon: Receipt, empty: 'No invoice' },
  ];

  return (
    <View style={{ gap: 8, marginTop: 4 }}>
      {rows.map(({ kind, label, url, Icon, empty }) => (
        <View key={kind} style={[st.row, { borderColor: colors.border, backgroundColor: colors.surface }]}>
          <Icon size={15} color={colors.textSecondary} />
          <Text style={[st.label, { color: colors.text }]}>{label}</Text>
          {busy === kind ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : url ? (
            <>
              <TouchableOpacity onPress={() => openDocumentUrl(url)} style={st.action}>
                <ExternalLink size={14} color={colors.primary} />
                <Text style={[st.link, { color: colors.primary }]}>View</Text>
              </TouchableOpacity>
              {canEdit ? (
                <TouchableOpacity onPress={() => remove(kind, url)} style={st.action} hitSlop={10} accessibilityLabel="Remove document">
                  <X size={15} color={colors.error} />
                </TouchableOpacity>
              ) : null}
            </>
          ) : canEdit ? (
            <TouchableOpacity
              onPress={() => upload(kind)}
              disabled={!!busy}
              style={[st.uploadBtn, { borderColor: colors.primary + '55' }]}
            >
              <Upload size={12} color={colors.primary} />
              <Text style={[st.link, { color: colors.primary }]}>Upload PDF</Text>
            </TouchableOpacity>
          ) : (
            <Text style={[st.empty, { color: colors.textTertiary }]}>{empty}</Text>
          )}
        </View>
      ))}
    </View>
  );
}

const st = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10 },
  label: { flex: 1, fontSize: 13, fontFamily: 'Urbanist-Bold' },
  action: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 4 },
  link: { fontSize: 12, fontFamily: 'Urbanist-Bold' },
  uploadBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 5 },
  empty: { fontSize: 11, fontFamily: 'Urbanist-Medium' },
});
