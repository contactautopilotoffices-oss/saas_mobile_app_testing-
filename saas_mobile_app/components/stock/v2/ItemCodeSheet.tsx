/**
 * Item barcode / QR (moved from the old stock screen's "Item QR / Barcode" sheet): shows the stored code
 * (stockService.getBarcode) and regenerates it (POST /api/stock/items/[id]/barcode). Old-list items are
 * frozen, so they get no Regenerate.
 */
import React, { useEffect, useState } from 'react';
import { View, Text, Pressable, StyleSheet, ActivityIndicator } from 'react-native';
import { QrCode, RefreshCw } from 'lucide-react-native';
import { OpsSheet } from '@/components/ops/Sheets';
import { OC, OF } from '@/components/ops/theme';
import { stockService, type StockItem } from '@/services/stockService';
import { toast } from '@/lib/toast';

type Info = { barcode: string; qr: string | null; name: string };

export default function ItemCodeSheet({ item, readOnly, onClose, onChanged }: { item: StockItem | null; readOnly?: boolean; onClose: () => void; onChanged: () => void }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!item) return;
    let live = true;
    setInfo(null);
    setLoading(true);
    stockService
      .getBarcode(item.id)
      .then((res) => {
        if (!live) return;
        setInfo(res.success && res.data ? { barcode: res.data.barcode, qr: res.data.qr_code_data ? JSON.stringify(res.data.qr_code_data) : null, name: res.data.item_name } : null);
      })
      .catch(() => live && setInfo(null))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [item?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const regenerate = async () => {
    if (!item) return;
    setLoading(true);
    try {
      const res = await stockService.regenerateBarcode(item.id);
      if (!res.success || !res.data) throw new Error(String(res.error || 'Failed to regenerate barcode'));
      setInfo({ barcode: res.data.barcode, qr: res.data.qr_code_data ? JSON.stringify(res.data.qr_code_data) : null, name: res.data.item_name });
      toast.success('Barcode regenerated');
      onChanged();
    } catch (err) {
      toast.fromError(err, "Couldn't regenerate the barcode.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <OpsSheet visible={!!item} onClose={onClose} title="Item barcode / QR">
      <View style={s.body}>
        {loading ? (
          <ActivityIndicator color={OC.primary} style={{ marginVertical: 40 }} />
        ) : (
          <>
            <View style={s.code}>
              <QrCode size={64} color={OC.textSoft} />
              <Text style={s.codeText} selectable>
                {info?.barcode || item?.item_code || 'No barcode yet'}
              </Text>
            </View>
            <Text style={s.name}>{info?.name || item?.name}</Text>
            <Text style={s.meta}>{item?.category || 'Uncategorized'}</Text>
            {info?.qr ? (
              <Text style={[s.meta, { fontSize: 11, marginTop: 8 }]} numberOfLines={2}>
                {info.qr}
              </Text>
            ) : null}
            {!readOnly ? (
              <Pressable onPress={regenerate} style={s.btn} accessibilityRole="button">
                <RefreshCw size={15} color={OC.text} />
                <Text style={s.btnText}>{info ? 'Regenerate' : 'Generate barcode'}</Text>
              </Pressable>
            ) : null}
          </>
        )}
      </View>
    </OpsSheet>
  );
}

const s = StyleSheet.create({
  body: { alignItems: 'center', paddingBottom: 8 },
  code: { width: 180, height: 180, borderRadius: 24, backgroundColor: '#F4F6F8', alignItems: 'center', justifyContent: 'center', gap: 10, padding: 12 },
  codeText: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted, textAlign: 'center' },
  name: { fontFamily: OF.display, fontSize: 16, color: OC.text, marginTop: 14, textAlign: 'center' },
  meta: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted, marginTop: 2, textAlign: 'center' },
  btn: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 46, paddingHorizontal: 18, borderRadius: 16, borderWidth: 1, borderColor: OC.border, marginTop: 16 },
  btnText: { fontFamily: OF.display, fontSize: 14, color: OC.text },
});
