// @ts-nocheck
/**
 * Rooms Stack Layout — wraps the room list and detail screens
 */

import React from 'react';
import { Stack } from 'expo-router';
import { useCassandraTheme } from '@/components/cassandra/cassandraPalette';

export default function RoomsLayout() {
  const { Colors } = useCassandraTheme();
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: Colors.bgDeep },
        animation: 'slide_from_right',
      }}
    />
  );
}
