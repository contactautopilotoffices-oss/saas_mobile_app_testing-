import React, { useEffect, useState } from 'react';
import { View, Text, ActivityIndicator } from 'react-native';
import { Image as ExpoImage } from 'expo-image';
import { Crosshair } from 'lucide-react-native';
import AppSheet from '@/components/ui/AppSheet';
import { useTheme } from '@/context';
import { Colors } from '@/constants/Colors';
import { resolveStorageUrl } from '@/lib/storageUrl';
import type { DefectBox } from '@/services/checklistService';

/**
 * Photo with the AI's defect marks drawn over it. Port of web ImagePreviewModal "boxes" mode
 * (web 0a686970): each box is [ymin, xmin, ymax, xmax] on a 0-1000 scale of the photo, drawn as a
 * labelled rectangle. The photo is shown whole (no crop) at its own aspect ratio so the boxes line up.
 *
 * Usage:
 *   <DefectMarksSheet visible={!!url} imageUrl={url} title="Washbasin — Tap" boxes={boxes}
 *     isLoading={loading} activeLabel="Tap (FAIL)" onClose={() => setUrl(null)} />
 */

interface Props {
  visible: boolean;
  imageUrl: string | null;
  title?: string;
  boxes: DefectBox[];
  isLoading?: boolean;
  /** Fallback label for boxes the model returned without one */
  activeLabel?: string;
  onClose: () => void;
}

const BOX_COLOR = '#F43F5E';

export default function DefectMarksSheet({ visible, imageUrl, title, boxes, isLoading, activeLabel, onClose }: Props) {
  const { theme } = useTheme();
  const colors = Colors[theme];
  const [aspect, setAspect] = useState(4 / 3);

  useEffect(() => {
    setAspect(4 / 3);
  }, [imageUrl]);

  const uri = imageUrl ? resolveStorageUrl(imageUrl) : null;

  return (
    <AppSheet visible={visible} onClose={onClose} title={title || 'Defect marks'} subtitle={activeLabel}>
      <View style={{ gap: 10, paddingBottom: 8 }}>
        <View style={{ width: '100%', aspectRatio: aspect, borderRadius: 12, overflow: 'hidden', backgroundColor: '#E6EEF0' }}>
          {!!uri && (
            <ExpoImage
              source={{ uri }}
              style={{ width: '100%', height: '100%' }}
              contentFit="fill"
              cachePolicy="memory-disk"
              transition={150}
              onLoad={(e) => {
                const w = e?.source?.width;
                const h = e?.source?.height;
                if (w && h) setAspect(w / h);
              }}
            />
          )}
          {!isLoading &&
            boxes.map((box, idx) => {
              const [ymin, xmin, ymax, xmax] = box.box_2d;
              return (
                <View
                  key={idx}
                  pointerEvents="none"
                  style={{
                    position: 'absolute',
                    top: `${ymin / 10}%`,
                    left: `${xmin / 10}%`,
                    width: `${Math.max(0, xmax - xmin) / 10}%`,
                    height: `${Math.max(0, ymax - ymin) / 10}%`,
                    borderWidth: 2,
                    borderColor: BOX_COLOR,
                    borderRadius: 4,
                    backgroundColor: 'rgba(244,63,94,0.12)',
                  }}
                >
                  <View style={{ position: 'absolute', top: -18, left: -2, backgroundColor: BOX_COLOR, paddingHorizontal: 5, paddingVertical: 1, borderRadius: 4, maxWidth: 180 }}>
                    <Text numberOfLines={1} style={{ color: '#FFFFFF', fontSize: 10, fontFamily: 'Urbanist-Bold' }}>
                      {box.label || activeLabel || `Defect #${idx + 1}`}
                    </Text>
                  </View>
                </View>
              );
            })}
          {isLoading && (
            <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'center', alignItems: 'center', gap: 8 }}>
              <ActivityIndicator color="#FFFFFF" />
              <Text style={{ color: '#FFFFFF', fontSize: 11, fontFamily: 'Urbanist-Bold' }}>AI is locating the marks...</Text>
            </View>
          )}
        </View>
        {!isLoading && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Crosshair size={13} color={boxes.length > 0 ? BOX_COLOR : colors.textSecondary} />
            <Text style={{ fontSize: 12, fontFamily: 'Urbanist-Medium', color: colors.textSecondary, flex: 1 }}>
              {boxes.length > 0
                ? `${boxes.length} mark${boxes.length > 1 ? 's' : ''} found by the AI.`
                : 'The AI could not point to a specific spot in this photo.'}
            </Text>
          </View>
        )}
      </View>
    </AppSheet>
  );
}
