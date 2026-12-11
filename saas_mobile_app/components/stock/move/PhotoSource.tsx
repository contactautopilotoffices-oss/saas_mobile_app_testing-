/**
 * Photo source: pick an image and decode the codes in it with expo-camera's
 * scanFromURLAsync (installed expo-camera 17). Android reads QR codes and barcodes;
 * iOS reads QR codes only (expo-camera limitation), so the hint says so.
 */
import React, { useState } from 'react';
import { View, Text, StyleSheet, ActivityIndicator, Platform, ScrollView } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { scanFromURLAsync } from 'expo-camera';
import PressableScale from '@/components/ui/PressableScale';
import { toast } from '@/lib/toast';
import type { MoveStockTokens } from './moveStockTheme';
import { BARCODE_TYPES } from './ScanCameraView';

interface Props {
  t: MoveStockTokens;
  /** Looks a decoded value up and queues it; resolves true when an item was added. */
  onCode: (code: string) => Promise<boolean>;
  bottomInset: number;
}

type Status = { kind: 'idle' } | { kind: 'scanning' } | { kind: 'done'; added: number; found: number } | { kind: 'none' };

export const PHOTO_HINT =
  Platform.OS === 'ios' ? 'Choose a photo of an item QR code.' : 'Choose a photo of an item QR code or barcode.';

export default function PhotoSource({ t, onCode, bottomInset }: Props) {
  const [uri, setUri] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });

  const pick = async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        quality: 0.8,
      });
      if (result.canceled || !result.assets?.[0]?.uri) return;
      const picked = result.assets[0].uri;
      setUri(picked);
      setStatus({ kind: 'scanning' });

      let codes: string[] = [];
      try {
        const found = await scanFromURLAsync(picked, BARCODE_TYPES);
        codes = Array.from(new Set((found ?? []).map(r => r.data?.trim()).filter((c): c is string => !!c)));
      } catch {
        codes = [];
      }
      if (codes.length === 0) {
        setStatus({ kind: 'none' });
        toast.warning('No code found', 'Try a clearer, closer photo of the code.');
        return;
      }
      let added = 0;
      for (const code of codes) {
        if (await onCode(code)) added++;
      }
      setStatus({ kind: 'done', added, found: codes.length });
    } catch {
      setStatus({ kind: 'idle' });
      toast.error('Could not open your photos');
    }
  };

  const statusText =
    status.kind === 'scanning'
      ? 'Reading the code…'
      : status.kind === 'none'
        ? 'No QR code or barcode found in this photo.'
        : status.kind === 'done'
          ? status.added > 0
            ? `${status.added} of ${status.found} code${status.found === 1 ? '' : 's'} added.`
            : 'No matching item for the code in this photo.'
          : null;

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: t.background }}
      contentContainerStyle={[styles.content, { paddingBottom: bottomInset + 16 }]}
    >
      <PressableScale
        onPress={pick}
        disabled={status.kind === 'scanning'}
        accessibilityLabel={uri ? 'Choose another photo' : 'Choose a photo'}
        scaleTo={0.99}
        style={[styles.card, { borderColor: t.accentBorder, backgroundColor: t.card }]}
      >
        {uri ? (
          <View style={styles.previewWrap}>
            <Image source={{ uri }} style={styles.preview} contentFit="contain" transition={150} />
            {status.kind === 'scanning' && (
              <View style={[styles.previewBusy, { backgroundColor: t.overlay }]}>
                <ActivityIndicator size="large" color={t.onAccent} />
              </View>
            )}
          </View>
        ) : (
          <>
            <View style={[styles.icon, { backgroundColor: t.accentSoft }]}>
              <Ionicons name="image-outline" size={34} color={t.accent} />
            </View>
            <Text style={[styles.title, { color: t.text }]}>Choose from Photos</Text>
            <Text style={[styles.text, { color: t.subtext }]}>{PHOTO_HINT}</Text>
          </>
        )}
      </PressableScale>

      {statusText ? (
        <Text
          style={[
            styles.status,
            { color: status.kind === 'done' && status.added > 0 ? t.success : status.kind === 'scanning' ? t.subtext : t.warning },
          ]}
        >
          {statusText}
        </Text>
      ) : null}

      {uri && status.kind !== 'scanning' ? (
        <PressableScale onPress={pick} accessibilityLabel="Choose another photo" style={[styles.again, { backgroundColor: t.accentSoft }]}>
          <Ionicons name="images-outline" size={18} color={t.accent} />
          <Text style={[styles.againText, { color: t.accent }]}>Choose another photo</Text>
        </PressableScale>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12 },
  card: {
    minHeight: 220,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
    overflow: 'hidden',
  },
  icon: { width: 72, height: 72, borderRadius: 22, alignItems: 'center', justifyContent: 'center', marginBottom: 14 },
  title: { fontFamily: 'Urbanist-Bold', fontSize: 17 },
  text: { fontFamily: 'Urbanist-Regular', fontSize: 13, textAlign: 'center', marginTop: 6 },
  previewWrap: { width: '100%', height: 240, borderRadius: 14, overflow: 'hidden' },
  preview: { width: '100%', height: '100%' },
  previewBusy: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  status: { fontFamily: 'Urbanist-SemiBold', fontSize: 14, textAlign: 'center' },
  again: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 13,
    borderRadius: 14,
  },
  againText: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
});
