/**
 * Reason prompt (web uses window.prompt for send back / reject / withdraw reasons).
 *
 *   const reason = useReasonPrompt();
 *   reason.ask({ title: 'Reject PC-2026-00003', label: 'Reason (required)' }, text => doReject(text));
 *   …
 *   {reason.sheet}
 */
import React, { useCallback, useRef, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import AppSheet from '@/components/ui/AppSheet';
import { PcButton, PcField } from './PcBits';

interface Ask {
  title: string;
  subtitle?: string;
  label?: string;
  confirmLabel?: string;
  danger?: boolean;
  minLength?: number;
}

export function useReasonPrompt() {
  const [ask, setAsk] = useState<Ask | null>(null);
  const [text, setText] = useState('');
  const handler = useRef<((t: string) => void) | null>(null);

  const open = useCallback((options: Ask, onSubmit: (t: string) => void) => {
    handler.current = onSubmit;
    setText('');
    setAsk(options);
  }, []);

  const min = ask?.minLength ?? 1;
  const sheet = (
    <AppSheet
      visible={!!ask}
      onClose={() => setAsk(null)}
      title={ask?.title}
      subtitle={ask?.subtitle}
      footer={
        <View style={styles.footer}>
          <PcButton tone="secondary" label="Cancel" onPress={() => setAsk(null)} style={{ flex: 1 }} />
          <PcButton
            tone={ask?.danger ? 'danger' : 'primary'}
            label={ask?.confirmLabel || 'Confirm'}
            disabled={text.trim().length < min}
            onPress={() => {
              const value = text.trim();
              setAsk(null);
              handler.current?.(value);
            }}
            style={{ flex: 1 }}
          />
        </View>
      }
    >
      <PcField label={ask?.label || 'Reason'} required value={text} onChangeText={setText} multiline maxLength={500} autoFocus />
    </AppSheet>
  );

  return { ask: open, sheet };
}

const styles = StyleSheet.create({
  footer: { flexDirection: 'row', gap: 10 },
});
