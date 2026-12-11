// @ts-nocheck
import React from 'react';
import { StyleSheet, View, Image } from 'react-native';

export default function DashboardBackground() {
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Image resizeMethod="resize"
        source={require('@/assets/images/weather-moon.png')}
        style={StyleSheet.absoluteFill}
        resizeMode="cover"
      />
    </View>
  );
}
