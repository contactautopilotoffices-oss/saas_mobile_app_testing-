/**
 * "Asset(s) Worked On" — mobile version of the web ticket section
 * (app/tickets/[ticketId]/page.tsx #section-assets). Visible to every role,
 * filled by the assignee's Log Asset Work (GET /api/tickets/[id]/assets).
 */
import React from 'react';
import { Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { LinkedAssetEvent } from '@/services/ticketDetailService';

import { useThemedPalette, createThemedStyles, type ThemedPalette } from '@/components/shared/themedPalette';
interface Props {
  events: LinkedAssetEvent[];
  isDark: boolean;
  cardBg: string;
  borderColor: string;
  textPrimary: string;
  textSecondary: string;
}

export default function AssetsWorkedOnCard({ events, isDark, cardBg, borderColor, textPrimary, textSecondary }: Props) {
  const tp = useThemedPalette();
  if (!events || events.length === 0) return null;

  return (
    <View style={{ borderRadius: 16, padding: 20, borderWidth: 1, backgroundColor: cardBg, borderColor }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 }}>
        <Ionicons name="construct" size={16} color="#3B82F6" />
        <Text style={{ fontFamily: 'Urbanist-Bold', fontSize: 14, color: textPrimary, textTransform: 'uppercase', letterSpacing: 0.5 }}>
          Asset{events.length > 1 ? 's' : ''} Worked On
        </Text>
      </View>

      <View style={{ gap: 10 }}>
        {events.map((ev) => {
          const asset = ev.asset ?? ({} as LinkedAssetEvent['asset']);
          const code = asset.asset_code ?? '';
          const place = [asset.floor, asset.location].filter(Boolean).join(' · ');
          return (
            <View
              key={ev.id}
              style={{
                flexDirection: 'row',
                gap: 12,
                padding: 14,
                borderRadius: 14,
                borderWidth: 1,
                borderColor,
                backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : '#F8FAFC',
              }}
            >
              <View
                style={{
                  width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center',
                  backgroundColor: asset.category?.color || '#708F96',
                }}
              >
                <Text style={{ color: tp.text, fontFamily: 'Urbanist-Bold', fontSize: 11 }}>{code.slice(0, 2)}</Text>
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8 }}>
                  <Text style={{ fontFamily: 'Urbanist-Bold', fontSize: 14, color: textPrimary }}>{asset.name}</Text>
                  <Text style={{ fontSize: 10, color: textSecondary, fontFamily: 'monospace' }}>{code}</Text>
                </View>
                {!!place && <Text style={{ fontSize: 11, color: textSecondary, marginTop: 2 }}>{place}</Text>}
                {!!ev.description && (
                  <Text style={{ fontSize: 12, fontStyle: 'italic', color: textSecondary, marginTop: 6 }}>
                    "{ev.description}"
                  </Text>
                )}
                <Text style={{ fontSize: 10, color: textSecondary, opacity: 0.8, marginTop: 6 }}>
                  {ev.created_by_user?.full_name || 'MST'} ·{' '}
                  {new Date(ev.occurred_at).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                </Text>
              </View>
            </View>
          );
        })}
      </View>
    </View>
  );
}
