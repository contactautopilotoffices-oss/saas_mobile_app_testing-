import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
} from 'react-native';
import AppSheet from '@/components/ui/AppSheet';

interface TicketEditModalProps {
  visible: boolean;
  isDark: boolean;
  initialTitle: string;
  initialDescription: string;
  saving: boolean;
  error?: string | null;
  onClose: () => void;
  /** Called with trimmed values; title is never empty. */
  onSave: (title: string, description: string) => void;
}

/** Title / description editor, like web TicketsView's edit modal (PATCH title + description). */
export default function TicketEditModal({
  visible, isDark, initialTitle, initialDescription, saving, error, onClose, onSave,
}: TicketEditModalProps) {
  const [title, setTitle] = useState(initialTitle);
  const [description, setDescription] = useState(initialDescription);

  // Reset the fields each time the modal opens for a ticket
  useEffect(() => {
    if (visible) {
      setTitle(initialTitle);
      setDescription(initialDescription);
    }
  }, [visible, initialTitle, initialDescription]);

  const textPrimary = isDark ? '#F0F4F8' : '#1A2332';
  const textSecondary = isDark ? '#A0AEC0' : '#64748B';
  const inputStyle = {
    borderColor: isDark ? 'rgba(255,255,255,0.1)' : '#E2E8F0',
    backgroundColor: isDark ? '#2D3748' : '#F8FAFC',
    color: textPrimary,
  };
  const canSave = title.trim().length > 0 && !saving;

  return (
    <AppSheet
      visible={visible}
      onClose={onClose}
      title="Edit Request"
      dismissible={!saving}
      showClose={!saving}
      footer={
            <View style={styles.actions}>
              <TouchableOpacity
                style={[styles.btn, { flex: 1, backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : '#F1F5F9' }]}
                onPress={onClose}
                disabled={saving}
              >
                <Text style={{ color: '#64748B', fontFamily: 'Urbanist-Bold', fontSize: 14 }}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.btn, { flex: 1.5, backgroundColor: '#5A737A', opacity: canSave ? 1 : 0.5 }]}
                onPress={() => canSave && onSave(title.trim(), description.trim())}
                disabled={!canSave}
              >
                {saving ? (
                  <ActivityIndicator size="small" color="#FFF" />
                ) : (
                  <Text style={{ color: '#FFF', fontFamily: 'Urbanist-Bold', fontSize: 14 }}>Save Changes</Text>
                )}
              </TouchableOpacity>
            </View>
      }
    >
            <Text style={[styles.label, { color: textSecondary }]}>Title</Text>
            <TextInput
              style={[styles.input, inputStyle]}
              value={title}
              onChangeText={setTitle}
              placeholder="Request title"
              placeholderTextColor={isDark ? '#64748B' : '#CBD5E1'}
              editable={!saving}
            />

            <Text style={[styles.label, { color: textSecondary, marginTop: 16 }]}>Description</Text>
            <TextInput
              style={[styles.input, styles.textArea, inputStyle]}
              value={description}
              onChangeText={setDescription}
              placeholder="Describe the issue"
              placeholderTextColor={isDark ? '#64748B' : '#CBD5E1'}
              multiline
              editable={!saving}
            />

            {!!error && <Text style={styles.error}>{error}</Text>}

    </AppSheet>
  );
}

const styles = StyleSheet.create({
  label: {
    fontFamily: 'Urbanist-Bold', fontSize: 11,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 8,
  },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontFamily: 'Urbanist-Regular', fontSize: 14 },
  textArea: { height: 120, textAlignVertical: 'top' },
  error: { color: '#EF4444', fontFamily: 'Urbanist-Bold', fontSize: 12, marginTop: 12 },
  actions: { flexDirection: 'row', gap: 12 },
  btn: { paddingVertical: 12, alignItems: 'center', justifyContent: 'center', borderRadius: 12 },
});
