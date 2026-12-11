/**
 * EmployeeFormSheet — create or edit an employee record (web HREmployeeDirectory add / edit modals).
 *
 *   <EmployeeFormSheet
 *     visible={formOpen}
 *     employee={editing}          // null → create
 *     directory={data}            // employees, unlinked_users, departments, assignable_roles
 *     onClose={() => setFormOpen(false)}
 *     onSaved={() => …}
 *   />
 *
 * Create may link an existing org member (unlinked_users) or create an app login (+ role) as web does.
 * Edit with a changed manager makes the server move the employee's open L1 grievances (toast says how many).
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, Switch, ActivityIndicator, ScrollView } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { useTheme } from '@/context';
import AppSheet from '@/components/ui/AppSheet';
import PressableScale from '@/components/ui/PressableScale';
import { haptics } from '@/lib/haptics';
import { toast } from '@/lib/toast';
import { hrErrorMessage } from '@/services/hrService';
import {
  ROLE_OPTIONS,
  findManager,
  formatRole,
  hrDirectoryService,
  type HRDirEmployee,
  type HRDirectoryData,
  type HREmployeeInput,
} from '@/services/hrDirectoryService';
import { DirChip, Field } from './dirUi';
import PersonPicker, { type PickerOption } from './PersonPicker';

interface FormState {
  user_id: string | null;
  employee_code: string;
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  department: string;
  department_id: string | null;
  designation: string;
  location: string;
  reporting_manager_id: string | null;
  create_app_account: boolean;
  role: string;
}

// Web create defaults (HREmployeeDirectory newEmpData).
const EMPTY: FormState = {
  user_id: null,
  employee_code: '',
  first_name: '',
  last_name: '',
  email: '',
  phone: '',
  department: 'Operations',
  department_id: null,
  designation: 'Senior Executive',
  location: 'Lower Parel',
  reporting_manager_id: null,
  create_app_account: true,
  role: 'staff',
};

function fromEmployee(e: HRDirEmployee, employees: HRDirEmployee[]): FormState {
  // The picker lists managers by user id; map a profile-id manager to its user id when possible.
  let mgr = e.reporting_manager_id;
  if (mgr && !employees.some((x) => x.user_id === mgr)) {
    const byProfile = employees.find((x) => x.id === mgr);
    mgr = byProfile?.user_id || mgr;
  }
  // Only a text manager code (imported records): resolve it the same way the directory shows it (findManager),
  // so saving an edit does not wipe the manager.
  if (!mgr && e.reporting_manager_code) {
    mgr = findManager(e, employees)?.user_id || null;
  }
  return {
    user_id: e.user_id,
    employee_code: e.employee_code || '',
    first_name: e.first_name || '',
    last_name: e.last_name || '',
    email: e.email || '',
    phone: e.phone || '',
    department: e.department || '',
    department_id: e.department_id,
    designation: e.designation || '',
    location: e.location || '',
    reporting_manager_id: mgr,
    create_app_account: false,
    role: 'staff',
  };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export default function EmployeeFormSheet({
  visible,
  employee,
  directory,
  onClose,
  onSaved,
}: {
  visible: boolean;
  employee: HRDirEmployee | null;
  directory: HRDirectoryData | undefined;
  onClose: () => void;
  onSaved?: () => void;
}) {
  const { colors } = useTheme();
  const queryClient = useQueryClient();
  const isEdit = !!employee;
  const employees = useMemo(() => directory?.employees ?? [], [directory]);
  const [form, setForm] = useState<FormState>(EMPTY);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  useEffect(() => {
    if (visible) setForm(employee ? fromEmployee(employee, employees) : EMPTY);
    // Reset only when the sheet opens or the target changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, employee?.id]);

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setForm((f) => ({ ...f, [k]: v }));

  const managerOptions: PickerOption[] = useMemo(
    () =>
      employees
        .filter((e) => e.user_id && e.id !== employee?.id && e.user_id !== employee?.user_id)
        .map((e) => ({
          id: e.user_id as string,
          title: e.full_name,
          subtitle: [e.employee_code, e.designation].filter(Boolean).join(' · '),
        })),
    [employees, employee]
  );

  const appUserOptions: PickerOption[] = useMemo(
    () =>
      (directory?.unlinked_users ?? []).map((u) => ({
        id: u.id,
        title: u.full_name || u.email || 'App user',
        subtitle: [u.email, u.phone, u.app_role ? formatRole(u.app_role) : null].filter(Boolean).join(' · '),
      })),
    [directory]
  );

  const departments = directory?.departments ?? [];
  const roles = (directory?.assignable_roles?.length ? directory.assignable_roles : ['staff']).map((id) => ({
    id,
    label: ROLE_OPTIONS.find((r) => r.id === id)?.label || formatRole(id),
  }));

  const pickAppUser = (id: string | null) => {
    if (!id) {
      setForm((f) => ({ ...f, user_id: null, create_app_account: true }));
      return;
    }
    const u = (directory?.unlinked_users ?? []).find((x) => x.id === id);
    if (!u) return;
    const parts = (u.full_name || '').trim().split(/\s+/);
    setForm((f) => ({
      ...f,
      user_id: u.id,
      email: u.email || f.email,
      first_name: parts[0] || f.first_name,
      last_name: parts.slice(1).join(' ') || f.last_name,
      phone: u.phone || f.phone,
      create_app_account: false,
    }));
  };

  const validate = (): string | null => {
    if (!form.first_name.trim() || !form.last_name.trim()) return 'First name and last name are required.';
    if (!isEdit && !form.email.trim()) return 'Email is required.';
    if (form.email.trim() && !EMAIL_RE.test(form.email.trim())) return 'Enter a valid email address.';
    if (isEdit && !form.employee_code.trim()) return 'Employee code cannot be empty.';
    return null;
  };

  const save = async () => {
    if (savingRef.current) return;
    const problem = validate();
    if (problem) {
      toast.error(problem);
      return;
    }
    savingRef.current = true;
    setSaving(true);
    const base: HREmployeeInput = {
      employee_code: form.employee_code.trim() || undefined,
      first_name: form.first_name.trim(),
      last_name: form.last_name.trim(),
      email: form.email.trim().toLowerCase(),
      phone: form.phone.trim(),
      department: form.department.trim(),
      department_id: form.department_id,
      designation: form.designation.trim(),
      location: form.location.trim(),
      reporting_manager_id: form.reporting_manager_id || null,
    };
    try {
      if (employee) {
        const r = await hrDirectoryService.updateEmployee(employee.id, { ...base, employee_code: form.employee_code.trim() });
        const n = r.synced_tickets_count || 0;
        toast.success(
          `Employee ${base.first_name} ${base.last_name} updated`,
          n > 0 ? `${n} open L1 ticket${n === 1 ? '' : 's'} re-assigned to the new manager.` : undefined
        );
      } else {
        const r = await hrDirectoryService.createEmployee({
          ...base,
          first_name: base.first_name as string,
          last_name: base.last_name as string,
          email: base.email as string,
          user_id: form.user_id || undefined,
          create_app_account: form.user_id ? false : form.create_app_account,
          role: form.role,
        });
        const code = r.data?.employee_code ? ` (${r.data.employee_code})` : '';
        toast.success(
          `Employee ${base.first_name} ${base.last_name}${code} onboarded`,
          r.is_linked || r.user_id ? (r.account_created ? 'App account created and linked.' : 'Linked to an app account.') : undefined
        );
      }
      queryClient.invalidateQueries({ queryKey: ['hr', 'admin'] });
      queryClient.invalidateQueries({ queryKey: ['hr', 'tickets'] });
      onSaved?.();
      onClose();
    } catch (err) {
      toast.error(hrErrorMessage(err, employee ? 'Could not update the employee.' : 'Could not add the employee.'));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const footer = (
    <PressableScale
      onPress={save}
      disabled={saving}
      accessibilityRole="button"
      accessibilityLabel={isEdit ? 'Save changes' : 'Add employee'}
      accessibilityState={{ disabled: saving, busy: saving }}
      style={[styles.saveBtn, { backgroundColor: colors.primaryFill, opacity: saving ? 0.7 : 1 }]}
    >
      {saving ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.saveText}>{isEdit ? 'Save changes' : 'Add employee'}</Text>}
    </PressableScale>
  );

  return (
    <AppSheet
      visible={visible}
      onClose={onClose}
      dismissible={!saving}
      title={isEdit ? 'Edit employee' : 'Add employee'}
      subtitle={isEdit ? `${employee?.full_name} · ${employee?.employee_code}` : 'Onboard a new employee record'}
      footer={footer}
      height="92%"
    >
      <View style={{ gap: 14 }}>
        {!isEdit && appUserOptions.length > 0 ? (
          <PersonPicker
            label="Link existing app user (optional)"
            options={appUserOptions}
            value={form.user_id}
            onChange={pickAppUser}
            emptyLabel="Manual entry — no existing user"
          />
        ) : null}

        <Field label="Employee code" value={form.employee_code} onChangeText={(v) => set('employee_code', v)} autoCapitalize="characters" placeholder={isEdit ? '' : 'Auto-generated if empty'} required={isEdit} />
        <View style={styles.row2}>
          <View style={{ flex: 1 }}>
            <Field label="First name" required value={form.first_name} onChangeText={(v) => set('first_name', v)} autoCapitalize="words" />
          </View>
          <View style={{ flex: 1 }}>
            <Field label="Last name" required value={form.last_name} onChangeText={(v) => set('last_name', v)} autoCapitalize="words" />
          </View>
        </View>
        <Field
          label="Email"
          required={!isEdit}
          value={form.email}
          onChangeText={(v) => set('email', v)}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
        />
        <Field label="Contact number" value={form.phone} onChangeText={(v) => set('phone', v)} keyboardType="phone-pad" />

        <View style={{ gap: 6 }}>
          <Field
            label="Department"
            value={form.department}
            onChangeText={(v) => setForm((f) => ({ ...f, department: v, department_id: null }))}
            autoCapitalize="words"
          />
          {departments.length > 0 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} keyboardShouldPersistTaps="handled">
              {departments.map((d) => (
                <DirChip
                  key={d.id}
                  label={d.name}
                  active={form.department_id === d.id || form.department.trim().toLowerCase() === d.name.toLowerCase()}
                  onPress={() => setForm((f) => ({ ...f, department: d.name, department_id: d.id }))}
                />
              ))}
            </ScrollView>
          ) : null}
        </View>

        <Field label="Designation" value={form.designation} onChangeText={(v) => set('designation', v)} autoCapitalize="words" />
        <Field label="Location" value={form.location} onChangeText={(v) => set('location', v)} autoCapitalize="words" />

        <PersonPicker
          label="Reporting manager"
          options={managerOptions}
          value={form.reporting_manager_id}
          onChange={(id) => set('reporting_manager_id', id)}
          emptyLabel="No manager"
        />
        {isEdit ? (
          <Text style={[styles.note, { color: colors.textTertiary }]}>
            Changing the manager re-assigns this employee&apos;s open Level 1 grievances to the new manager.
          </Text>
        ) : null}

        {!isEdit && !form.user_id ? (
          <View style={[styles.accountBox, { borderColor: colors.border, backgroundColor: colors.surfaceElevated }]}>
            <View style={styles.switchRow}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.switchTitle, { color: colors.textPrimary }]}>Create app account</Text>
                <Text style={[styles.note, { color: colors.textSecondary }]}>
                  Links an existing account with this email or phone, or creates a new login.
                </Text>
              </View>
              <Switch
                value={form.create_app_account}
                onValueChange={(v) => {
                  haptics.select();
                  set('create_app_account', v);
                }}
                trackColor={{ true: colors.primaryFill, false: colors.border }}
                accessibilityLabel="Create app account"
              />
            </View>
            {form.create_app_account ? (
              <View style={{ gap: 6 }}>
                <Text style={[styles.switchTitle, { color: colors.textSecondary, fontSize: 12 }]}>App role</Text>
                <View style={styles.wrapChips}>
                  {roles.map((r) => (
                    <DirChip key={r.id} label={r.label} active={form.role === r.id} onPress={() => set('role', r.id)} />
                  ))}
                </View>
              </View>
            ) : null}
          </View>
        ) : null}
      </View>
    </AppSheet>
  );
}

const styles = StyleSheet.create({
  row2: { flexDirection: 'row', gap: 10 },
  chips: { gap: 8, paddingVertical: 2 },
  wrapChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  note: { fontFamily: 'Urbanist-Regular', fontSize: 12, lineHeight: 17 },
  accountBox: { borderWidth: 1, borderRadius: 12, padding: 12, gap: 12 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  switchTitle: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
  saveBtn: { borderRadius: 12, paddingVertical: 14, alignItems: 'center', justifyContent: 'center', minHeight: 48 },
  saveText: { color: '#FFFFFF', fontFamily: 'Urbanist-Bold', fontSize: 15 },
});
