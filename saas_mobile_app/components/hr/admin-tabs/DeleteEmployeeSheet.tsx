/**
 * DeleteEmployeeSheet — typed confirmation before the hard delete of an employee record (web DELETE
 * /api/hr/admin/employees removes the row permanently). The Remove button enables only when the person types
 * the employee code (or full name) exactly.
 *
 *   <DeleteEmployeeSheet employee={deleting} onClose={() => setDeleting(null)} onDeleted={() => …} />
 */
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, TextInput, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { useTheme } from '@/context';
import AppSheet from '@/components/ui/AppSheet';
import PressableScale from '@/components/ui/PressableScale';
import { toast } from '@/lib/toast';
import { hrErrorMessage } from '@/services/hrService';
import { hrDirectoryService, type HRDirEmployee } from '@/services/hrDirectoryService';

export default function DeleteEmployeeSheet({
  employee,
  onClose,
  onDeleted,
}: {
  employee: HRDirEmployee | null;
  onClose: () => void;
  onDeleted?: () => void;
}) {
  const { colors } = useTheme();
  const queryClient = useQueryClient();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  useEffect(() => {
    if (employee) setTyped('');
  }, [employee?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const code = (employee?.employee_code || '').trim();
  const name = (employee?.full_name || '').trim();
  const t = typed.trim().toLowerCase();
  const matches = !!employee && !!t && ((code && t === code.toLowerCase()) || (name && t === name.toLowerCase()));

  const remove = async () => {
    if (!employee || !matches || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await hrDirectoryService.deleteEmployee(employee.id);
      toast.success(`Employee ${name} (${code}) removed`);
      queryClient.invalidateQueries({ queryKey: ['hr', 'admin'] });
      onDeleted?.();
      onClose();
    } catch (err) {
      toast.error(hrErrorMessage(err, 'Could not remove the employee.'));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <AppSheet
      visible={!!employee}
      onClose={onClose}
      dismissible={!busy}
      title="Remove employee record"
      subtitle={employee ? `${name} · ${code}` : undefined}
      footer={
        <View style={styles.footer}>
          <PressableScale
            onPress={onClose}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel="Cancel"
            style={[styles.btn, { borderWidth: 1, borderColor: colors.border }]}
          >
            <Text style={[styles.btnText, { color: colors.textPrimary }]}>Cancel</Text>
          </PressableScale>
          <PressableScale
            onPress={remove}
            disabled={!matches || busy}
            accessibilityRole="button"
            accessibilityLabel="Remove permanently"
            accessibilityState={{ disabled: !matches || busy, busy }}
            style={[styles.btn, { backgroundColor: colors.error, opacity: !matches || busy ? 0.45 : 1 }]}
          >
            {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={[styles.btnText, { color: '#FFFFFF' }]}>Remove permanently</Text>}
          </PressableScale>
        </View>
      }
    >
      {employee ? (
        <View style={{ gap: 12 }}>
          <View style={[styles.warn, { borderColor: colors.error }]}>
            <Ionicons name="warning-outline" size={20} color={colors.error} />
            <Text style={[styles.warnText, { color: colors.textPrimary }]}>
              This permanently deletes {name}&apos;s HR employee record. It cannot be undone.
            </Text>
          </View>
          <Text style={[styles.body, { color: colors.textSecondary }]}>
            This removes only the HR employee record. Their app account and roles stay.
          </Text>
          <Text style={[styles.label, { color: colors.textSecondary }]}>
            Type the employee code <Text style={{ fontFamily: 'Urbanist-Bold', color: colors.textPrimary }}>{code}</Text> (or the full name) to confirm
          </Text>
          <TextInput
            value={typed}
            onChangeText={setTyped}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder={code}
            placeholderTextColor={colors.textTertiary}
            accessibilityLabel="Type the employee code to confirm"
            style={[styles.input, { color: colors.textPrimary, borderColor: matches ? colors.error : colors.border, backgroundColor: colors.surface }]}
          />
        </View>
      ) : null}
    </AppSheet>
  );
}

const styles = StyleSheet.create({
  warn: { flexDirection: 'row', gap: 10, borderWidth: 1, borderRadius: 12, padding: 12, alignItems: 'flex-start' },
  warnText: { flex: 1, fontFamily: 'Urbanist-SemiBold', fontSize: 14, lineHeight: 20 },
  body: { fontFamily: 'Urbanist-Regular', fontSize: 13, lineHeight: 19 },
  label: { fontFamily: 'Urbanist-Regular', fontSize: 13 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontFamily: 'Urbanist-Regular', fontSize: 15 },
  footer: { flexDirection: 'row', gap: 10 },
  btn: { flex: 1, borderRadius: 12, paddingVertical: 13, alignItems: 'center', justifyContent: 'center', minHeight: 48 },
  btnText: { fontFamily: 'Urbanist-Bold', fontSize: 15 },
});
