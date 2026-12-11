import React, { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useServerQuery } from '@/hooks/useServerQuery';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator } from 'react-native';
import { toast } from '@/lib/toast';
import { Settings2 } from 'lucide-react-native';
import { useTheme } from '@/context';
import { Colors } from '@/constants/Colors';
import {
  getPropertyFeatures,
  setPropertyFeature,
  isFeatureEnabled,
  MANAGED_FEATURES,
  type PropertyFeature,
} from '@/services/settingsService';

/**
 * Web PropertyFeaturesModal "Operational Toggles": property_features flags per property
 * (today only ticket_validation). Shown to property managers; the server re-checks.
 */
const NO_FEATURES: PropertyFeature[] = [];

export default function PropertyFeaturesCard({ propertyId }: { propertyId: string }) {
  const { theme } = useTheme();
  const colors = Colors[theme];
  const isDark = theme === 'dark';

  const queryClient = useQueryClient();
  const featuresKey = ['settings', propertyId, 'property-features'] as const;
  const { data: features = NO_FEATURES, isLoading: loading, error: loadError } = useServerQuery<PropertyFeature[]>(
    featuresKey,
    async () => {
      try {
        return await getPropertyFeatures(propertyId);
      } catch (e) {
        console.error('[PropertyFeaturesCard] load error:', e);
        throw e;
      }
    },
    { enabled: !!propertyId }
  );
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const flash = (type: 'success' | 'error', text: string) => {
    setMessage({ type, text });
    setTimeout(() => setMessage(null), 3000);
  };

  const handleToggle = async (key: string) => {
    const current = isFeatureEnabled(features, key);
    setSavingKey(key);
    try {
      const feature = await setPropertyFeature(propertyId, key, !current);
      // Write the saved row straight into the cache (no refetch needed).
      queryClient.setQueryData(featuresKey, (prev: PropertyFeature[] = []) =>
        prev.some((f) => f.feature_key === key) ? prev.map((f) => (f.feature_key === key ? feature : f)) : [...prev, feature]
      );
      flash('success', 'Settings updated');
    } catch (e) {
      console.error('[PropertyFeaturesCard] toggle error:', e);
      toast.fromError(e, "Couldn't update the setting.");
    } finally {
      setSavingKey(null);
    }
  };

  return (
    <View>
      {loading ? (
        <ActivityIndicator color="#708F96" style={{ paddingVertical: 12 }} />
      ) : loadError && features.length === 0 ? (
        <Text style={[styles.message, { color: '#EF4444' }]}>Could not load property settings</Text>
      ) : (
        MANAGED_FEATURES.map((f) => {
          const on = isFeatureEnabled(features, f.key);
          return (
            <TouchableOpacity key={f.key} style={styles.row} onPress={() => handleToggle(f.key)} activeOpacity={0.7} disabled={savingKey === f.key}>
              <View style={styles.left}>
                <View style={styles.iconWrap}>
                  <Settings2 size={18} color="#708F96" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.title, { color: colors.text }]}>{f.label}</Text>
                  <Text style={[styles.subtitle, { color: colors.textSecondary }]}>{f.description}</Text>
                </View>
              </View>
              {savingKey === f.key ? (
                <ActivityIndicator size="small" color="#708F96" />
              ) : (
                <View style={[styles.track, { backgroundColor: on ? '#708F96' : isDark ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.15)' }]}>
                  <View style={[styles.knob, { transform: [{ translateX: on ? 18 : 0 }] }]} />
                </View>
              )}
            </TouchableOpacity>
          );
        })
      )}
      {message && (
        <Text style={[styles.message, { color: message.type === 'success' ? '#22C55E' : '#EF4444' }]}>{message.text}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 12, gap: 12 },
  left: { flexDirection: 'row', alignItems: 'center', flex: 1 },
  iconWrap: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: 'rgba(112,143,150,0.1)',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  title: { fontSize: 15, fontFamily: 'Poppins-SemiBold' },
  subtitle: { fontSize: 12, fontFamily: 'Urbanist-Regular', marginTop: 1 },
  track: { width: 50, height: 28, borderRadius: 14, padding: 3, justifyContent: 'center' },
  knob: { width: 22, height: 22, borderRadius: 11, backgroundColor: '#fff' },
  message: { fontSize: 12, fontFamily: 'Urbanist-SemiBold', marginTop: 4 },
});
