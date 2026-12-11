/**
 * expo-image with a fallback (audit 2026-11-20): a photo that fails to load (expired link, deleted
 * file, offline) shows a soft placeholder with an icon instead of an empty white box.
 */
import React, { useState } from 'react';
import { View, type StyleProp, type ImageStyle, type ViewStyle } from 'react-native';
import { Image, type ImageProps } from 'expo-image';
import { ImageOff } from 'lucide-react-native';

export default function SafeImage({ style, iconSize, ...rest }: ImageProps & { style?: StyleProp<ImageStyle>; iconSize?: number }) {
  const [failed, setFailed] = useState(false);
  const uri = typeof rest.source === 'object' && rest.source && 'uri' in (rest.source as any) ? (rest.source as any).uri : rest.source;
  if (failed || !uri) {
    return (
      <View style={[style as StyleProp<ViewStyle>, { backgroundColor: '#E6EEF0', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }]} accessibilityLabel="Photo unavailable">
        <ImageOff size={iconSize ?? 18} color="#8AA5AC" />
      </View>
    );
  }
  return <Image {...rest} style={style} onError={(e) => { setFailed(true); rest.onError?.(e); }} />;
}
