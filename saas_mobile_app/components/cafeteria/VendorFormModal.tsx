import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  Modal,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  ActivityIndicator,
} from 'react-native';
import { Store, Mail, Lock, Percent } from 'lucide-react-native';
import IconButton from '@/components/ui/IconButton';
import { friendlyError } from '@/lib/errors';
import { Colors } from '@/constants/Colors';
import { cafeteriaService, CafeteriaVendor } from '@/services/cafeteriaService';

interface VendorFormModalProps {
  visible: boolean;
  onClose: () => void;
  propertyId: string;
  /** Edit this vendor; null/undefined = create. */
  vendorToEdit?: CafeteriaVendor | null;
  /** Vendor portal "Add Shop": only a shop name, linked to the signed-in vendor. */
  isVendorMode?: boolean;
  onSuccess: (info: { loginCreated: boolean; created: boolean }) => void;
  colors: typeof Colors.light;
  isDark?: boolean;
}

/**
 * Port of web VendorManagementModal: add / edit a cafeteria vendor shop and,
 * when adding, optionally create the vendor's login (email + password typed by
 * the admin). In vendor mode it registers an extra shop for the signed-in vendor.
 */
export function VendorFormModal({
  visible,
  onClose,
  propertyId,
  vendorToEdit,
  isVendorMode = false,
  onSuccess,
  colors,
}: VendorFormModalProps) {
  const isEditing = !!vendorToEdit;
  const [shopName, setShopName] = useState('');
  const [commissionRate, setCommissionRate] = useState('10');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const submittingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (visible) {
      setShopName(vendorToEdit?.shop_name || '');
      setCommissionRate(vendorToEdit?.commission_rate !== undefined && vendorToEdit?.commission_rate !== null ? String(vendorToEdit.commission_rate) : '10');
      setEmail('');
      setPassword('');
      setError(null);
    }
  }, [visible, vendorToEdit]);

  const showLogin = !isEditing && !isVendorMode;

  const handleSubmit = async () => {
    setError(null);
    const name = shopName.trim();
    if (!name) {
      setError('Shop name is required');
      return;
    }
    const rate = Number(commissionRate);
    if (!isVendorMode && (!Number.isFinite(rate) || rate < 0 || rate > 100)) {
      setError('Commission rate must be between 0 and 100');
      return;
    }
    if (showLogin && (email.trim() || password)) {
      if (!email.trim() || !password) {
        setError('Enter both email and password to create a login, or leave both empty');
        return;
      }
      if (password.length < 8) {
        setError('Password must be at least 8 characters');
        return;
      }
    }

    if (submittingRef.current) return;
    submittingRef.current = true;
    setIsLoading(true);
    try {
      if (isEditing && vendorToEdit) {
        const res = await cafeteriaService.updateVendor({
          id: vendorToEdit.id,
          property_id: propertyId,
          shop_name: name,
          commission_rate: rate,
        });
        if (!res.success) throw new Error(String(res.error || 'Failed to save vendor details'));
        onSuccess({ loginCreated: false, created: false });
      } else {
        const res = await cafeteriaService.createVendor({
          property_id: propertyId,
          shop_name: name,
          ...(isVendorMode ? {} : { commission_rate: rate }),
          ...(showLogin && email.trim() ? { email: email.trim(), password } : {}),
        });
        if (!res.success) throw new Error(String(res.error || 'Failed to save vendor details'));
        onSuccess({ loginCreated: !!res.data?.loginCreated, created: true });
      }
      onClose();
    } catch (e: any) {
      setError(friendlyError(e, "Couldn't save the vendor. Please try again."));
    } finally {
      submittingRef.current = false;
      setIsLoading(false);
    }
  };

  const title = isVendorMode ? 'Add New Shop' : isEditing ? 'Edit Vendor Shop' : 'Add New Vendor';
  const subtitle = isVendorMode
    ? 'Register an additional shop under your existing vendor account.'
    : isEditing
      ? 'Update the shop details and commission rates.'
      : 'Register a new cafeteria vendor and optionally create their login.';
  const inputStyle = [styles.input, { backgroundColor: colors.background, borderColor: colors.border, color: colors.text }];

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1, justifyContent: 'flex-end' }}>
          <View style={[styles.sheet, { backgroundColor: colors.card }]}>
            <View style={[styles.headerRow, { borderBottomColor: colors.border }]}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.title, { color: colors.text }]}>{title}</Text>
                <Text style={[styles.subtitle, { color: colors.textSecondary }]}>{subtitle}</Text>
              </View>
              <IconButton accessibilityLabel="Close" onPress={onClose} size={22} color={colors.textSecondary} />
            </View>

            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 32 }} keyboardShouldPersistTaps="handled">
              {error && (
                <View style={styles.errorBox}>
                  <Text style={styles.errorText}>{error}</Text>
                </View>
              )}

              <View style={styles.labelRow}>
                <Store size={14} color={colors.textSecondary} />
                <Text style={[styles.label, { color: colors.textSecondary }]}>Shop Name</Text>
              </View>
              <TextInput
                style={inputStyle}
                value={shopName}
                onChangeText={setShopName}
                placeholder="e.g. Chai Point"
                placeholderTextColor={colors.textTertiary}
              />

              {!isVendorMode && (
                <>
                  <View style={[styles.labelRow, { marginTop: 16 }]}>
                    <Percent size={14} color={colors.textSecondary} />
                    <Text style={[styles.label, { color: colors.textSecondary }]}>Commission Rate (%)</Text>
                  </View>
                  <TextInput
                    style={inputStyle}
                    value={commissionRate}
                    onChangeText={setCommissionRate}
                    placeholder="10"
                    placeholderTextColor={colors.textTertiary}
                    keyboardType="decimal-pad"
                  />
                </>
              )}

              {showLogin && (
                <View style={[styles.loginBox, { borderColor: colors.border }]}>
                  <Text style={[styles.loginTitle, { color: colors.text }]}>Vendor Login (optional)</Text>
                  <Text style={[styles.loginHint, { color: colors.textSecondary }]}>
                    Leave empty to add the shop without a login. Share the password with the vendor yourself.
                  </Text>
                  <View style={[styles.labelRow, { marginTop: 12 }]}>
                    <Mail size={14} color={colors.textSecondary} />
                    <Text style={[styles.label, { color: colors.textSecondary }]}>Email</Text>
                  </View>
                  <TextInput
                    style={inputStyle}
                    value={email}
                    onChangeText={setEmail}
                    placeholder="vendor@example.com"
                    placeholderTextColor={colors.textTertiary}
                    keyboardType="email-address"
                    autoCapitalize="none"
                    autoCorrect={false}
                  />
                  <View style={[styles.labelRow, { marginTop: 12 }]}>
                    <Lock size={14} color={colors.textSecondary} />
                    <Text style={[styles.label, { color: colors.textSecondary }]}>Password</Text>
                  </View>
                  <TextInput
                    style={inputStyle}
                    value={password}
                    onChangeText={setPassword}
                    placeholder="At least 8 characters"
                    placeholderTextColor={colors.textTertiary}
                    secureTextEntry
                    autoCapitalize="none"
                    autoCorrect={false}
                    textContentType="newPassword"
                  />
                </View>
              )}

              <TouchableOpacity
                style={[styles.submitBtn, { backgroundColor: shopName.trim() ? '#4F6E75' : colors.border }]}
                disabled={!shopName.trim() || isLoading}
                onPress={handleSubmit}
              >
                {isLoading ? (
                  <ActivityIndicator color="#fff" size="small" />
                ) : (
                  <Text style={styles.submitText}>{isVendorMode ? 'Add Shop' : isEditing ? 'Save Changes' : 'Create Vendor'}</Text>
                )}
              </TouchableOpacity>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)' },
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '92%', paddingHorizontal: 20, paddingTop: 16, paddingBottom: 24 },
  headerRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingBottom: 16, borderBottomWidth: 1, marginBottom: 16 },
  title: { fontFamily: 'Poppins-SemiBold', fontSize: 18 },
  subtitle: { fontFamily: 'Urbanist-Medium', fontSize: 13, marginTop: 4 },
  errorBox: { backgroundColor: '#fef2f2', borderColor: '#fecaca', borderWidth: 1, borderRadius: 12, padding: 12, marginBottom: 16 },
  errorText: { color: '#b91c1c', fontFamily: 'Urbanist-SemiBold', fontSize: 13 },
  labelRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8 },
  label: { fontFamily: 'Urbanist-Bold', fontSize: 12, textTransform: 'uppercase', letterSpacing: 0.5 },
  input: { borderWidth: 1, borderRadius: 12, padding: 14, fontFamily: 'Urbanist-SemiBold', fontSize: 16 },
  loginBox: { marginTop: 20, borderWidth: 1, borderStyle: 'dashed', borderRadius: 14, padding: 14 },
  loginTitle: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
  loginHint: { fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 4 },
  submitBtn: { alignItems: 'center', justifyContent: 'center', padding: 16, borderRadius: 16, marginTop: 24 },
  submitText: { color: '#fff', fontFamily: 'Urbanist-Bold', fontSize: 14 },
});
