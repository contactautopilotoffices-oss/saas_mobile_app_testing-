/**
 * Unknown link (old notification, wrong URL). Audit 2026-11-20: this used to show a spinner and
 * silently jump Home, so the user never knew the page did not exist. Now it says so and offers
 * Back / Home.
 */
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { OpsState } from '@/components/ops/States';
import { OC } from '@/components/ops/theme';

export default function NotFoundScreen() {
  const router = useRouter();
  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={styles.container}>
        <OpsState
          kind="not_found"
          title="Page not found"
          sub="This link is old or wrong. The item may have been removed."
          onBack={router.canGoBack() ? () => router.back() : undefined}
          onHome={() => router.replace('/')}
        />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: OC.bg },
});
