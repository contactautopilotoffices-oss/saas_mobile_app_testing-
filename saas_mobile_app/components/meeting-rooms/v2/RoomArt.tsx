/** Room picture for the meeting-room cards and hero: the room photo, else the Figma room illustration. */
import React from 'react';
import { View, StyleSheet, StyleProp, ViewStyle } from 'react-native';
import { Image } from 'expo-image';

export function RoomArt({ photoUrl, style, chairs }: { photoUrl?: string | null; style?: StyleProp<ViewStyle>; chairs?: boolean }) {
  if (photoUrl) {
    return <Image source={{ uri: photoUrl }} style={[{ backgroundColor: '#DCE4E7' }, style as any]} contentFit="cover" cachePolicy="memory-disk" transition={150} />;
  }
  return (
    <View style={[a.wrap, style]}>
      <View style={a.screen} />
      <View style={a.windows}>
        <View style={a.pane} />
        <View style={[a.pane, { borderTopRightRadius: 22 }]} />
      </View>
      <View style={a.floor} />
      <View style={a.table} />
      {chairs ? (
        <View style={a.chairs}>
          {[0, 1, 2, 3, 4].map((i) => (
            <View key={i} style={a.chair} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

const a = StyleSheet.create({
  wrap: { backgroundColor: '#EDF1F2', overflow: 'hidden' },
  screen: { position: 'absolute', left: '11%', top: 0, width: '44%', height: '27%', backgroundColor: '#2B3742', borderBottomLeftRadius: 6, borderBottomRightRadius: 6 },
  windows: { position: 'absolute', right: 0, top: 0, width: '33%', height: '53%', flexDirection: 'row', gap: 6 },
  pane: { flex: 1, backgroundColor: '#C0D3D9', borderBottomLeftRadius: 6 },
  floor: { position: 'absolute', left: 0, right: 0, bottom: 0, height: '27%', backgroundColor: '#C9D0D3' },
  table: { position: 'absolute', left: '15%', right: '-10%', bottom: '-12%', height: '42%', borderRadius: 999, backgroundColor: '#8B7A6B' },
  chairs: { position: 'absolute', left: '18%', right: '8%', bottom: '8%', flexDirection: 'row', justifyContent: 'space-between' },
  chair: { width: 34, height: 44, borderRadius: 10, backgroundColor: '#161D24' },
});
