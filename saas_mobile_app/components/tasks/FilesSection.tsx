/**
 * A task's files (TM19): list (signed links valid 10 minutes, opened in the in-app browser), attach a photo or
 * document (RN FormData upload), remove (only where the server says canDelete; asks first).
 */
import React, { useRef, useState } from 'react';
import { View, Text, StyleSheet, ActivityIndicator, Alert } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import PressableScale from '@/components/ui/PressableScale';
import Skeleton from '@/components/ui/Skeleton';
import { toast } from '@/lib/toast';
import { openDocumentUrl } from '@/components/ppm/mobile/pickDocument';
import { taskErrorMessage, type WAttachment } from '@/services/taskManagerService';
import { useTaskTheme } from './theme';
import { SectionLabel } from './ui';
import { chooseAndPickTaskFile } from './pickFiles';
import { useAttachmentsQuery, useTaskActions } from './useTaskManager';
import { fileSizeLabel, firstName } from './format';

export default function FilesSection({ taskId, canAttach = true }: { taskId: string; canAttach?: boolean }) {
  const t = useTaskTheme();
  const act = useTaskActions();
  const q = useAttachmentsQuery('task', taskId);
  const [uploading, setUploading] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const guard = useRef(false);
  const files: WAttachment[] = (q.data as WAttachment[] | undefined) ?? [];

  const attach = async () => {
    if (guard.current) return;
    try {
      const f = await chooseAndPickTaskFile();
      if (!f) return;
      guard.current = true;
      setUploading(true);
      const saved = await act.uploadFiles([taskId], [f]);
      if (saved) toast.success('File attached');
      await q.refetch();
      act.invalidate();
    } catch (err) {
      toast.error(taskErrorMessage(err, 'Could not attach the file.'));
    } finally {
      guard.current = false;
      setUploading(false);
    }
  };

  const open = async (f: WAttachment) => {
    // Links expire after 10 minutes: fetch fresh ones when this list is older than that.
    let url = f.url;
    if (!url || Date.now() - q.dataUpdatedAt > 9 * 60_000) {
      const fresh = await q.refetch();
      url = ((fresh.data as WAttachment[] | undefined) || []).find((x) => x.id === f.id)?.url ?? null;
    }
    if (!url) {
      toast.error('This file cannot be opened right now.');
      return;
    }
    await openDocumentUrl(url);
  };

  const remove = (f: WAttachment) => {
    Alert.alert('Remove file?', `Remove "${f.fileName}" from this task?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          setRemoving(f.id);
          const ok = await act.removeAttachment(f.id);
          setRemoving(null);
          if (ok) q.refetch();
        },
      },
    ]);
  };

  return (
    <View style={{ gap: 8 }}>
      <SectionLabel
        right={
          canAttach ? (
            <PressableScale onPress={attach} disabled={uploading} accessibilityLabel="Attach a file" style={styles.attach}>
              {uploading ? <ActivityIndicator size="small" color={t.accent} /> : <Ionicons name="attach" size={16} color={t.accent} />}
              <Text style={[styles.attachText, { color: t.accent }]}>{uploading ? 'Uploading…' : 'Attach'}</Text>
            </PressableScale>
          ) : null
        }
      >
        Files
      </SectionLabel>
      {q.isLoading && !q.data ? (
        <Skeleton height={44} borderRadius={12} />
      ) : q.isError && !q.data ? (
        <PressableScale onPress={() => q.refetch()} accessibilityLabel="Try loading the files again" style={[styles.row, { borderColor: t.colors.border }]}>
          <Ionicons name="alert-circle-outline" size={16} color={t.danger} />
          <Text style={[styles.name, { color: t.colors.textSecondary }]}>{taskErrorMessage(q.error, 'Could not load the files.')} Tap to retry.</Text>
        </PressableScale>
      ) : files.length === 0 ? (
        <Text style={{ color: t.colors.textTertiary, fontFamily: 'Urbanist-Regular', fontSize: 13 }}>No files on this task.</Text>
      ) : (
        files.map((f) => (
          <View key={f.id} style={[styles.row, { borderColor: t.colors.border, backgroundColor: t.colors.surface }]}>
            <PressableScale onPress={() => open(f)} accessibilityLabel={`Open ${f.fileName}`} style={styles.openArea}>
              <Ionicons name={f.fileType?.startsWith('image/') ? 'image-outline' : 'document-text-outline'} size={18} color={t.accent} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.name, { color: t.colors.textPrimary }]} numberOfLines={1}>{f.fileName}</Text>
                <Text style={[styles.sub, { color: t.colors.textTertiary }]}>{fileSizeLabel(f.fileSize)} · {firstName(f.uploadedByName)}</Text>
              </View>
            </PressableScale>
            {f.canDelete ? (
              <PressableScale onPress={() => remove(f)} disabled={removing === f.id} accessibilityLabel={`Remove ${f.fileName}`} style={styles.iconBtn}>
                {removing === f.id ? <ActivityIndicator size="small" color={t.colors.textTertiary} /> : <Ionicons name="trash-outline" size={16} color={t.colors.textTertiary} />}
              </PressableScale>
            ) : null}
          </View>
        ))
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  attach: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 4, paddingHorizontal: 6 },
  attachText: { fontFamily: 'Urbanist-Bold', fontSize: 13 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 12, paddingLeft: 10, minHeight: 50 },
  openArea: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  name: { fontFamily: 'Urbanist-Bold', fontSize: 14, flexShrink: 1 },
  sub: { fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 1 },
  iconBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
