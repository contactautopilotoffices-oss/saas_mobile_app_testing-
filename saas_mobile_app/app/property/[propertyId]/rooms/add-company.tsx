// @ts-nocheck
import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Alert,
  ScrollView,
} from 'react-native';
import { useGlobalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronLeft } from 'lucide-react-native';
import { useTheme } from '@/context';
import { useTenantGlass, type TenantGlass } from '@/components/tenant/tenantGlass';
import { Colors } from '@/constants/Colors';
import { LinearGradient } from 'expo-linear-gradient';
import SafeBlurView from '@/components/ui/SafeBlurView';
import { serverApi } from '@/lib/serverApi';
import { toast } from '@/lib/toast';

export default function AddCompanyScreen() {
  const { propertyId } = useGlobalSearchParams<{ propertyId: string }>();
  const router = useRouter();
  const { theme } = useTheme();
  const colors = Colors[theme];
  const g = useTenantGlass();
  const styles = React.useMemo(() => makeStyles(g), [g]);
  const insets = useSafeAreaInsets();

  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);

  const handleCreateCompany = async () => {
    if (!name.trim()) {
      toast.warning('Company name is required');
      return;
    }

    if (loading) return;
    setLoading(true);
    try {
      // The server files the company under the property's own organization.
      const { error } = await serverApi.post('/api/companies', {
        name: name.trim(),
        property_id: propertyId as string,
      });

      if (error) {
        const match = /^Server error \d+: ([\s\S]*)$/.exec(error.message);
        let message = error.message;
        try {
          if (match) message = JSON.parse(match[1])?.error || message;
        } catch {
          // body was not JSON
        }
        throw new Error(message);
      }

      toast.success('Company created');
      router.back();
    } catch (err: any) {
      toast.fromError(err, "Couldn't create the company.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <SafeBlurView intensity={80} tint={g.blurTint} style={[styles.header, { paddingTop: insets.top + 10 }]}>
        <View style={styles.headerTop}>
          <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
            <ChevronLeft size={24} color={g.ink()} />
          </TouchableOpacity>
          <View style={styles.headerTitleWrap}>
            <Text style={styles.headerTitle}>Add Company</Text>
          </View>
          <View style={{ width: 40 }} />
        </View>
      </SafeBlurView>

      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <SafeBlurView intensity={40} tint={g.blurTint} style={styles.formCard}>
          <LinearGradient
            colors={g.isDark ? ['rgba(255,255,255,0.06)', 'rgba(255,255,255,0.02)', 'rgba(0,0,0,0.15)'] : ['rgba(255,255,255,0.6)', 'rgba(255,255,255,0.3)', 'rgba(15,23,42,0.02)']}
            style={StyleSheet.absoluteFill}
          />
          
          <View style={styles.formGroup}>
            <Text style={styles.label}>Company Name *</Text>
            <TextInput
              style={styles.input}
              placeholder="e.g. Acme Corp"
              placeholderTextColor="#64748B"
              value={name}
              onChangeText={setName}
            />
          </View>

          <TouchableOpacity
            style={[styles.submitBtn, loading && { opacity: 0.7 }]}
            onPress={handleCreateCompany}
            disabled={loading}
          >
            {loading ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <Text style={styles.submitBtnText}>Create Company</Text>
            )}
          </TouchableOpacity>
        </SafeBlurView>
      </ScrollView>
    </View>
  );
}

const makeStyles = (g: TenantGlass) => StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    paddingHorizontal: 16,
    paddingBottom: 16,
    borderBottomWidth: 1.5,
    borderBottomColor: g.line(0.12),
    zIndex: 10,
  },
  headerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: g.glass(0.08),
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: g.line(0.15),
  },
  headerTitleWrap: {
    alignItems: 'center',
    flex: 1,
  },
  headerTitle: {
    fontSize: 20,
    fontFamily: 'Poppins-SemiBold',
    color: g.ink(),
    letterSpacing: -0.5,
  },
  content: {
    padding: 16,
  },
  formCard: {
    borderRadius: 20,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: g.line(0.1),
    padding: 20,
    backgroundColor: g.pick('rgba(15,23,42,0.4)', 'rgba(255,255,255,0.92)'),
    ...g.shadow,
  },
  formGroup: {
    marginBottom: 20,
  },
  label: {
    fontSize: 13,
    fontFamily: 'Urbanist-SemiBold',
    color: g.pick('#94A3B8', '#475569'),
    marginBottom: 8,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  input: {
    backgroundColor: g.recess(0.2),
    borderWidth: 1,
    borderColor: g.line(0.1),
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    color: g.ink(),
    fontSize: 16,
    fontFamily: 'Urbanist-Medium',
  },
  submitBtn: {
    backgroundColor: '#4F6E75',
    borderRadius: 12,
    paddingVertical: 16,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 10,
  },
  submitBtnText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontFamily: 'Poppins-SemiBold',
  },
});
