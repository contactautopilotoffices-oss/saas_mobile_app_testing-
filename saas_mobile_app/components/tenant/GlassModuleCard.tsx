import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Platform } from 'react-native';
import Animated, { FadeInUp } from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import SafeBlurView from '@/components/ui/SafeBlurView';
import { useTenantGlass, type TenantGlass } from './tenantGlass';
export function GlassModuleCard({
  icon,
  title,
  description,
  badge,
  statusLine,
  rightStatusText,
  delay = 0,
  onPress,
}: {
  icon: string;
  title: string;
  description: string;
  badge?: number;
  statusLine: string;
  rightStatusText?: string;
  delay?: number;
  onPress?: () => void;
}) {
  const g = useTenantGlass();
  const styles = React.useMemo(() => makeStyles(g), [g]);
  return (
    <Animated.View entering={FadeInUp.delay(delay).duration(500)} style={{ width: '100%' }}>
      <TouchableOpacity activeOpacity={0.9} onPress={onPress} disabled={!onPress} style={styles.cardTouchable}>
        <SafeBlurView intensity={40} tint={g.blurTint} style={styles.card}>
          <LinearGradient
            colors={g.isDark ? ['rgba(255,255,255,0.06)', 'rgba(255,255,255,0.02)', 'rgba(0,0,0,0.1)'] : ['rgba(255,255,255,0.7)', 'rgba(255,255,255,0.4)', 'rgba(15,23,42,0.02)']}
            style={StyleSheet.absoluteFill}
          />
          <View style={styles.cardContent}>
            <View style={styles.cardTopRow}>
              <View style={styles.iconCircle}>
                <Ionicons name={icon as any} size={28} color={g.pick('#A5A5B5', '#5A737A')} />
              </View>
              {typeof badge === 'number' && badge > 0 && (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>{badge}</Text>
                </View>
              )}
            </View>
            <Text style={styles.cardTitle}>{title}</Text>
            <Text style={styles.cardDescription}>{description}</Text>
            <View style={styles.statusRow}>
              <Text style={styles.cardStatus}>{statusLine}</Text>
              {rightStatusText && <Text style={styles.cardStatusRight}>{rightStatusText}</Text>}
            </View>
          </View>
        </SafeBlurView>
      </TouchableOpacity>
    </Animated.View>
  );
}

const FONT_DISPLAY = Platform.select({
  web: 'Poppins, -apple-system, BlinkMacSystemFont, sans-serif',
  ios: 'Poppins',
  android: 'Poppins',
  default: 'Poppins',
});

const FONT_BODY = Platform.select({
  web: 'Urbanist, -apple-system, BlinkMacSystemFont, sans-serif',
  ios: 'Urbanist',
  android: 'Urbanist',
  default: 'Urbanist',
});

const makeStyles = (g: TenantGlass) => StyleSheet.create({
  cardTouchable: { width: '100%', ...g.shadow, borderRadius: 22 },
  card: { borderRadius: 22, overflow: 'hidden', borderWidth: 1, borderColor: g.line(0.12), backgroundColor: g.pick(undefined, 'rgba(255,255,255,0.85)') },
  cardContent: { padding: 20 },
  cardTopRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16 },
  iconCircle: { width: 56, height: 56, borderRadius: 16, backgroundColor: g.pick('rgba(255,255,255,0.08)', 'rgba(112,143,150,0.12)'), alignItems: 'center', justifyContent: 'center' },
  badge: { minWidth: 28, height: 28, borderRadius: 14, backgroundColor: 'rgba(239,68,68,0.9)', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  badgeText: { fontFamily: 'Urbanist-Bold', fontSize: 12, color: '#FFFFFF' },
  cardTitle: { fontFamily: 'Poppins-SemiBold', fontSize: 18, color: g.ink(), letterSpacing: -0.3, lineHeight: 24 },
  cardDescription: { fontFamily: 'Urbanist-Regular', fontSize: 14, color: g.ink(0.55), lineHeight: 20, marginTop: 4 },
  statusRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 12 },
  cardStatus: { fontFamily: 'Urbanist-Bold', fontSize: 11, color: g.pick('#B8956A', '#8A6A3F'), letterSpacing: 1.2, textTransform: 'uppercase' },
  cardStatusRight: { fontFamily: 'Urbanist-Bold', fontSize: 11, color: g.pick('#4ade80', '#15803D'), letterSpacing: 1.2, textTransform: 'uppercase' },
});
