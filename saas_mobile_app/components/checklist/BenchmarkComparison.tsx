import React, { useState } from 'react';
import { View, Text, TouchableOpacity, ScrollView } from 'react-native';
import { Image as ExpoImage } from 'expo-image';
import { AlertCircle, Camera, CheckCircle2 } from 'lucide-react-native';
import { useTheme } from '@/context';
import { Colors } from '@/constants/Colors';
import { resolveStorageUrl } from '@/lib/storageUrl';

/**
 * Clean standard vs uploaded execution photo, one row per reference angle, with the scorer's
 * match status (Missing / Angle Mismatch / Clean / Needs Attention) and a photo switcher.
 * Port of web SOPCompletionDetail "Photo Comparison" (web 7708bdb2 angle_mismatch badge,
 * 87d4355d "Photo Angle" switcher: with more than one upload the checker can pick which upload is
 * shown next to each reference angle; the choice is local to the screen, nothing is saved).
 *
 * Usage:
 *   <BenchmarkComparison benchmarks={getRefPhotos(item)} photos={normalizeItemPhotos(ci)}
 *     matches={ci.ai_photo_matches} itemScore={ci.ai_cleanliness_score} checkedAt={ci.checked_at}
 *     onPreview={(url) => open(url)} />
 */

interface Benchmark { id: string; label?: string; url: string }
interface Upload { id?: string; url: string; captured_at?: string | null }

interface Props {
  benchmarks: Benchmark[];
  photos: Upload[];
  matches?: unknown;
  itemScore?: number | null;
  checkedAt?: string | null;
  onPreview: (url: string) => void;
}

function parseMatches(raw: unknown): any[] {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    try {
      const v = JSON.parse(raw);
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  }
  return [];
}

function fmtCaptured(iso?: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return null;
  return d
    .toLocaleString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
    .replace(',', '');
}

export default function BenchmarkComparison({ benchmarks, photos, matches, itemScore, checkedAt, onPreview }: Props) {
  const { theme } = useTheme();
  const colors = Colors[theme];
  const [selectedAnglePhoto, setSelectedAnglePhoto] = useState<Record<string, string>>({});

  if (benchmarks.length === 0) return null;
  const aiMatches = parseMatches(matches);

  const pairs = benchmarks.map((bm, bIdx) => {
    const match = aiMatches.find(
      (m: any) => m.benchmark_id === bm.id || (m.benchmark_label && bm.label && m.benchmark_label.toLowerCase() === bm.label.toLowerCase()),
    );
    const id = bm.id || `bm_${bIdx + 1}`;
    let execUrl: string | null = selectedAnglePhoto[id] || match?.matched_photo_url || null;
    let status: string = match?.status || (photos[bIdx]?.url ? 'matched' : 'missing');
    const score: number | null =
      typeof match?.cleanliness_score === 'number' ? match.cleanliness_score : status === 'matched' ? itemScore ?? null : 0;
    const reason: string = match?.reason || (status === 'missing' ? `No photo captured for ${bm.label || 'standard'}` : 'Cleanliness verified');

    if (!execUrl) {
      if (benchmarks.length === 1 && photos[0]?.url) {
        execUrl = photos[0].url;
        status = 'matched';
      } else if (photos[bIdx]?.url) {
        execUrl = photos[bIdx].url;
      }
    }
    const capturedAt = photos.find((p) => p.url === execUrl)?.captured_at || checkedAt;
    return { id, label: bm.label || `Clean Standard #${bIdx + 1}`, cleanUrl: bm.url, execUrl, status, score, reason, capturedAt };
  });

  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
          <Camera size={12} color={colors.primary} />
          <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.textSecondary, textTransform: 'uppercase', letterSpacing: 0.8, flexShrink: 1 }}>
            Clean Standard vs Uploaded Photo
          </Text>
        </View>
        <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.textTertiary, textTransform: 'uppercase' }}>
          {pairs.length} Area{pairs.length > 1 ? 's' : ''}
        </Text>
      </View>

      {pairs.map((pair, pIdx) => {
        const isMissing = pair.status === 'missing' || !pair.execUrl;
        const isClean = !isMissing && typeof pair.score === 'number' && pair.score >= 70;
        const badge = isMissing
          ? { bg: '#F43F5E', text: 'Missing Photo' }
          : pair.status === 'angle_mismatch'
            ? { bg: '#F59E0B', text: `Angle Mismatch${typeof pair.score === 'number' ? ` (${pair.score}/100)` : ''}` }
            : typeof pair.score === 'number'
              ? { bg: isClean ? '#10B981' : '#F59E0B', text: `${isClean ? 'Clean' : 'Needs Attention'} (${pair.score}/100)` }
              : { bg: '#3B82F6', text: 'Captured' };
        const captured = fmtCaptured(pair.capturedAt);

        return (
          <View key={pair.id || pIdx} style={{ padding: 10, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, gap: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 }}>
                <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: isMissing ? '#F43F5E' : isClean ? '#10B981' : '#F59E0B' }} />
                <Text numberOfLines={1} style={{ fontSize: 12, fontFamily: 'Urbanist-Bold', color: colors.text, flexShrink: 1 }}>{pair.label}</Text>
                <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.textTertiary }}>Area #{pIdx + 1}</Text>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, backgroundColor: badge.bg }}>
                {isMissing || pair.status === 'angle_mismatch' ? <AlertCircle size={10} color="#FFFFFF" /> : <CheckCircle2 size={10} color="#FFFFFF" />}
                <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: '#FFFFFF', textTransform: 'uppercase', letterSpacing: 0.4 }}>{badge.text}</Text>
              </View>
            </View>

            <View style={{ flexDirection: 'row', gap: 8 }}>
              {/* Clean standard reference */}
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: '#047857', textTransform: 'uppercase', letterSpacing: 0.4 }}>Clean Standard</Text>
                <TouchableOpacity activeOpacity={0.9} onPress={() => onPreview(pair.cleanUrl)} accessibilityLabel={`Open clean standard photo for ${pair.label}`}>
                  <ExpoImage
                    source={{ uri: resolveStorageUrl(pair.cleanUrl) }}
                    style={{ width: '100%', aspectRatio: 4 / 3, borderRadius: 10, borderWidth: 1, borderColor: '#A7F3D0', backgroundColor: '#E6EEF0' }}
                    contentFit="cover"
                    cachePolicy="memory-disk"
                    transition={150}
                  />
                </TouchableOpacity>
              </View>

              {/* Uploaded execution proof */}
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: '#1D4ED8', textTransform: 'uppercase', letterSpacing: 0.4 }}>Uploaded Photo</Text>
                {pair.execUrl ? (
                  <TouchableOpacity activeOpacity={0.9} onPress={() => onPreview(pair.execUrl as string)} accessibilityLabel={`Open uploaded photo for ${pair.label}`}>
                    <ExpoImage
                      source={{ uri: resolveStorageUrl(pair.execUrl) }}
                      style={{ width: '100%', aspectRatio: 4 / 3, borderRadius: 10, borderWidth: 1, borderColor: '#BFDBFE', backgroundColor: '#E6EEF0' }}
                      contentFit="cover"
                      cachePolicy="memory-disk"
                      transition={150}
                    />
                    {!!captured && (
                      <View style={{ position: 'absolute', bottom: 4, right: 4, backgroundColor: 'rgba(0,0,0,0.7)', paddingHorizontal: 4, paddingVertical: 1, borderRadius: 4 }}>
                        <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: '#FFFFFF' }}>{captured}</Text>
                      </View>
                    )}
                  </TouchableOpacity>
                ) : (
                  <View style={{ width: '100%', aspectRatio: 4 / 3, borderRadius: 10, borderWidth: 1.5, borderStyle: 'dashed', borderColor: '#FECDD3', backgroundColor: '#FFF1F2', justifyContent: 'center', alignItems: 'center', padding: 6 }}>
                    <AlertCircle size={18} color="#F43F5E" />
                    <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: '#BE123C', textTransform: 'uppercase', textAlign: 'center', marginTop: 4 }}>Missing Photo</Text>
                  </View>
                )}
              </View>
            </View>

            {/* Photo switcher: pick which upload is paired with this reference angle (web 87d4355d) */}
            {photos.length > 1 && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ alignItems: 'center', gap: 6 }}>
                <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.textTertiary, textTransform: 'uppercase', marginRight: 2 }}>Photo Angle:</Text>
                {photos.map((p, i) => {
                  const isSelected = p.url === pair.execUrl;
                  return (
                    <TouchableOpacity
                      key={p.id || i}
                      onPress={() => setSelectedAnglePhoto((prev) => ({ ...prev, [pair.id]: p.url }))}
                      accessibilityLabel={`Show upload ${i + 1} next to ${pair.label}`}
                      accessibilityState={{ selected: isSelected }}
                      style={{ width: 40, height: 40, borderRadius: 8, overflow: 'hidden', borderWidth: 2, borderColor: isSelected ? '#3B82F6' : colors.border, opacity: isSelected ? 1 : 0.6 }}
                    >
                      <ExpoImage source={{ uri: resolveStorageUrl(p.url) }} style={{ width: '100%', height: '100%' }} contentFit="cover" cachePolicy="memory-disk" transition={150} />
                      <View style={{ position: 'absolute', bottom: 1, right: 1, backgroundColor: 'rgba(0,0,0,0.75)', paddingHorizontal: 3, borderRadius: 3 }}>
                        <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: '#FFFFFF' }}>#{i + 1}</Text>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            )}

            {!!pair.reason && (
              <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 6, padding: 8, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card }}>
                <View style={{ paddingHorizontal: 5, paddingVertical: 1, borderRadius: 4, backgroundColor: colors.surface }}>
                  <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.textSecondary, textTransform: 'uppercase' }}>AI Audit</Text>
                </View>
                <Text style={{ fontSize: 11, fontFamily: 'Urbanist-Medium', color: colors.text, flex: 1, lineHeight: 15 }}>{pair.reason}</Text>
              </View>
            )}
          </View>
        );
      })}
    </View>
  );
}
