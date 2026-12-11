import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import * as ImagePicker from 'expo-image-picker';
import { useTheme } from '@/context';
import ticketService, { TicketAttachment } from '@/services/ticketService';
import { pickDocument, openDocumentUrl } from '@/components/ppm/mobile/pickDocument';
import * as haptics from '@/lib/haptics';
import { toast } from '@/lib/toast';

const MAX_ATTACHMENTS = 5;
const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

interface TicketAttachmentsViewProps {
  ticketId: string;
  canManage?: boolean;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getFileIcon(fileName: string, mimeType?: string): { name: keyof typeof Ionicons.glyphMap; color: string } {
  const ext = (fileName.toLowerCase().split('.').pop() || '').trim();
  if (['pdf'].includes(ext) || (mimeType && mimeType.includes('pdf'))) {
    return { name: 'document-text', color: '#EF4444' };
  }
  if (['xlsx', 'xls', 'csv'].includes(ext) || (mimeType && mimeType.includes('sheet'))) {
    return { name: 'grid', color: '#10B981' };
  }
  if (['docx', 'doc'].includes(ext) || (mimeType && mimeType.includes('word'))) {
    return { name: 'document', color: '#3B82F6' };
  }
  if (['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext) || (mimeType && mimeType.startsWith('image/'))) {
    return { name: 'image', color: '#8B5CF6' };
  }
  return { name: 'document-attach', color: '#6B7280' };
}

export default function TicketAttachmentsView({ ticketId, canManage = true }: TicketAttachmentsViewProps) {
  const { colors, isDark } = useTheme();
  const queryClient = useQueryClient();
  const [uploading, setUploading] = useState(false);

  const queryKey = ['tickets', ticketId, 'attachments'];

  const { data: attachments = [], isLoading, error, refetch } = useQuery({
    queryKey,
    queryFn: async () => {
      const res = await ticketService.getAttachments(ticketId);
      if (res.error) throw res.error;
      return res.data ?? [];
    },
    staleTime: 5 * 60 * 1000,
  });

  const uploadMutation = useMutation({
    mutationFn: async (file: { uri: string; name: string; type: string }) => {
      const res = await ticketService.uploadAttachment(ticketId, file);
      if (res.error) throw res.error;
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey });
      haptics.success();
      toast.success('File attached successfully');
    },
    onError: (err: any) => {
      haptics.error();
      toast.error(err?.message || 'Could not attach file');
    },
    onSettled: () => setUploading(false),
  });

  const deleteMutation = useMutation({
    mutationFn: async (attachmentId: string) => {
      const res = await ticketService.deleteAttachment(ticketId, attachmentId);
      if (res.error) throw res.error;
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey });
      haptics.tap();
      toast.success('Attachment removed');
    },
    onError: (err: any) => {
      haptics.error();
      toast.error(err?.message || 'Could not remove attachment');
    },
  });

  const handlePickDocument = async () => {
    if (attachments.length >= MAX_ATTACHMENTS) {
      toast.warning(`Maximum ${MAX_ATTACHMENTS} files allowed per ticket`);
      return;
    }

    try {
      setUploading(true);
      const picked = await pickDocument({
        extensions: ['pdf', 'docx', 'xlsx', 'png', 'jpg', 'jpeg', 'webp'],
        maxBytes: MAX_FILE_BYTES,
      });

      if (!picked) {
        setUploading(false);
        return;
      }

      await uploadMutation.mutateAsync({
        uri: picked.uri,
        name: picked.name,
        type: picked.mimeType,
      });
    } catch (err: any) {
      setUploading(false);
      Alert.alert('Cannot Attach File', err.message || 'File selection failed');
    }
  };

  const handlePickPhoto = async () => {
    if (attachments.length >= MAX_ATTACHMENTS) {
      toast.warning(`Maximum ${MAX_ATTACHMENTS} files allowed per ticket`);
      return;
    }

    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: false,
        quality: 0.85,
      });

      if (result.canceled || !result.assets || !result.assets[0]) {
        return;
      }

      setUploading(true);
      const asset = result.assets[0];
      const fileName = asset.fileName || `ticket_${Date.now()}.jpg`;
      const mimeType = asset.mimeType || 'image/jpeg';

      await uploadMutation.mutateAsync({
        uri: asset.uri,
        name: fileName,
        type: mimeType,
      });
    } catch (err: any) {
      setUploading(false);
      Alert.alert('Cannot Attach Photo', err.message || 'Photo selection failed');
    }
  };

  const handlePromptAttach = () => {
    haptics.select();
    Alert.alert(
      'Attach File',
      'Choose the type of file to attach to this request (PDF, Word, Excel, or Photo):',
      [
        { text: 'Choose Document (PDF/DOCX/XLSX)', onPress: handlePickDocument },
        { text: 'Choose Photo (PNG/JPG)', onPress: handlePickPhoto },
        { text: 'Cancel', style: 'cancel' },
      ]
    );
  };

  const handleOpenAttachment = (att: TicketAttachment) => {
    if (!att.url) {
      toast.error('Download link not available');
      return;
    }
    haptics.tap();
    openDocumentUrl(att.url);
  };

  const handleDeleteAttachment = (att: TicketAttachment) => {
    Alert.alert(
      'Remove Attachment',
      `Are you sure you want to remove "${att.fileName}"?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: () => deleteMutation.mutate(att.id),
        },
      ]
    );
  };

  const canAttachMore = attachments.length < MAX_ATTACHMENTS;

  return (
    <View style={[styles.container, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <Ionicons name="attach" size={20} color={colors.textPrimary} />
          <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>Attachments</Text>
          <View style={[styles.countBadge, { backgroundColor: isDark ? '#334155' : '#E2E8F0' }]}>
            <Text style={[styles.countBadgeText, { color: colors.textPrimary }]}>
              {attachments.length}/{MAX_ATTACHMENTS}
            </Text>
          </View>
        </View>

        {canManage && canAttachMore && !uploading && (
          <TouchableOpacity
            style={[styles.attachBtn, { backgroundColor: colors.primary }]}
            onPress={handlePromptAttach}
            activeOpacity={0.8}
          >
            <Ionicons name="add" size={16} color="#FFFFFF" />
            <Text style={styles.attachBtnText}>Attach</Text>
          </TouchableOpacity>
        )}
      </View>

      {uploading && (
        <View style={styles.uploadingBar}>
          <ActivityIndicator size="small" color={colors.primary} />
          <Text style={[styles.uploadingText, { color: colors.textSecondary }]}>
            Uploading attachment...
          </Text>
        </View>
      )}

      {isLoading ? (
        <View style={styles.loadingBox}>
          <ActivityIndicator size="small" color={colors.primary} />
        </View>
      ) : attachments.length === 0 ? (
        <View style={styles.emptyBox}>
          <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
            No documents or files attached to this request yet.
          </Text>
        </View>
      ) : (
        <View style={styles.list}>
          {attachments.map((att) => {
            const icon = getFileIcon(att.fileName, att.fileType);
            return (
              <View
                key={att.id}
                style={[
                  styles.itemCard,
                  { backgroundColor: isDark ? '#1E293B' : '#F8FAFC', borderColor: colors.border },
                ]}
              >
                <TouchableOpacity
                  style={styles.itemMain}
                  onPress={() => handleOpenAttachment(att)}
                  activeOpacity={0.7}
                >
                  <View style={[styles.iconWrap, { backgroundColor: `${icon.color}18` }]}>
                    <Ionicons name={icon.name} size={22} color={icon.color} />
                  </View>
                  <View style={styles.itemMeta}>
                    <Text style={[styles.fileName, { color: colors.textPrimary }]} numberOfLines={1}>
                      {att.fileName}
                    </Text>
                    <Text style={[styles.fileSub, { color: colors.textSecondary }]}>
                      {formatFileSize(att.fileSize)} • {att.uploadedByName}
                    </Text>
                  </View>
                </TouchableOpacity>

                {att.canDelete && (
                  <TouchableOpacity
                    style={styles.deleteBtn}
                    onPress={() => handleDeleteAttachment(att)}
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  >
                    <Ionicons name="trash-outline" size={18} color="#EF4444" />
                  </TouchableOpacity>
                )}
              </View>
            );
          })}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderRadius: 16,
    padding: 16,
    marginVertical: 10,
    borderWidth: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerTitle: {
    fontFamily: 'Urbanist-Bold', fontSize: 16,
  },
  countBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 12,
  },
  countBadgeText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 12,
  },
  attachBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    gap: 4,
  },
  attachBtnText: {
    color: '#FFFFFF',
    fontFamily: 'Urbanist-SemiBold', fontSize: 13,
  },
  uploadingBar: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 10,
    gap: 8,
    borderRadius: 8,
    backgroundColor: 'rgba(59, 130, 246, 0.08)',
    marginBottom: 8,
  },
  uploadingText: {
    fontFamily: 'Urbanist-Regular', fontSize: 13,
  },
  loadingBox: {
    paddingVertical: 16,
    alignItems: 'center',
  },
  emptyBox: {
    paddingVertical: 12,
  },
  emptyText: {
    fontFamily: 'Urbanist-Regular', fontSize: 13,
    textAlign: 'center',
  },
  list: {
    gap: 8,
  },
  itemCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  itemMain: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    gap: 12,
  },
  iconWrap: {
    width: 38,
    height: 38,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  itemMeta: {
    flex: 1,
  },
  fileName: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 14,
  },
  fileSub: {
    fontFamily: 'Urbanist-Regular', fontSize: 12,
    marginTop: 2,
  },
  deleteBtn: {
    padding: 8,
  },
});

