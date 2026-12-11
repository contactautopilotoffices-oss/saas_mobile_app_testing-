/**
 * Log Asset Work — mobile version of web frontend/components/assets/LogAssetWorkModal.tsx.
 * Scan the asset's QR (same camera view as the PPM scanner), write 1-2 lines on what
 * was fixed, save it to the asset's lifecycle (POST /api/tickets/[id]/assets).
 */
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import ScannerView from '@/components/shared/ScannerView';
import IconButton from '@/components/ui/IconButton';
import { AppToast } from '@/components/ui/AppToast';
import { toast } from '@/lib/toast';
import { haptics } from '@/lib/haptics';
import { friendlyError } from '@/lib/errors';
import { logAssetWork, previewScannedAsset, type AssetPreview } from '@/services/ticketDetailService';

import { useThemedPalette, createThemedStyles, type ThemedPalette } from '@/components/shared/themedPalette';
type Step = 'scan' | 'note' | 'saving' | 'done';

interface Props {
  visible: boolean;
  ticketId: string;
  onClose: () => void;
  onLogged: (asset: AssetPreview) => void;
  isDark: boolean;
  textPrimary: string;
  textSecondary: string;
  borderColor: string;
}

export default function LogAssetWorkModal({
  visible, ticketId, onClose, onLogged, isDark, textPrimary, textSecondary, borderColor,
}: Props) {
  const tp = useThemedPalette();
  const [step, setStep] = useState<Step>('scan');
  const [scannedToken, setScannedToken] = useState<string | null>(null);
  const [assetPreview, setAssetPreview] = useState<AssetPreview | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [resolving, setResolving] = useState(false);

  useEffect(() => {
    if (visible) {
      setStep('scan');
      setScannedToken(null);
      setAssetPreview(null);
      setNote('');
      setError(null);
    }
  }, [visible]);

  const handleScan = async (code: string) => {
    if (resolving) return;
    setResolving(true);
    try {
      const { asset, qr_token } = await previewScannedAsset(ticketId, code);
      setScannedToken(qr_token);
      setAssetPreview(asset);
      setError(null);
      setStep('note');
    } catch (err) {
      toast.error('Not an asset tag', friendlyError(err, 'Scan the asset label near the equipment.'));
    } finally {
      setResolving(false);
    }
  };

  const handleSubmit = async () => {
    if (!scannedToken || !note.trim()) return;
    setStep('saving');
    setError(null);
    try {
      const saved = await logAssetWork(ticketId, scannedToken, note);
      setAssetPreview((prev) => ({ ...(prev ?? {}), ...saved }));
      setStep('done');
      haptics.success();
      onLogged(saved);
    } catch (err) {
      setError(friendlyError(err, "Couldn't log the asset work. Please try again."));
      setStep('note');
    }
  };

  const rescan = () => {
    setStep('scan');
    setScannedToken(null);
    setAssetPreview(null);
    setError(null);
  };

  if (!visible) return null;

  if (step === 'scan') {
    return (
      <Modal visible animationType="slide" presentationStyle="fullScreen" onRequestClose={onClose}>
        <ScannerView
          title="Scan Asset QR"
          subtitle="Scan the asset label near the equipment"
          onScan={handleScan}
          onClose={onClose}
          isLoading={resolving}
        />
        {Platform.OS === 'android' && <AppToast />}
      </Modal>
    );
  }

  const sheetBg = isDark ? '#1E2633' : '#FFFFFF';
  const isDone = step === 'done';

  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', alignItems: 'center', padding: 24 }}
      >
        <View style={{ width: '100%', borderRadius: 24, padding: 20, borderWidth: 1, borderColor, backgroundColor: sheetBg }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View
                style={{
                  width: 40, height: 40, borderRadius: 14, alignItems: 'center', justifyContent: 'center',
                  backgroundColor: isDone ? 'rgba(16,185,129,0.12)' : 'rgba(59,130,246,0.12)',
                }}
              >
                <Ionicons name={isDone ? 'checkmark-circle' : 'construct'} size={20} color={isDone ? '#10B981' : '#3B82F6'} />
              </View>
              <Text style={{ fontFamily: 'Poppins-SemiBold', fontSize: 18, color: textPrimary }}>
                {isDone ? 'Logged' : 'What was fixed?'}
              </Text>
            </View>
            <IconButton accessibilityLabel="Close" onPress={onClose} color={tp.accent('#94A3B8')} disabled={step === 'saving'} />
          </View>

          {assetPreview && (
            <View
              style={{
                flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 14, borderWidth: 1,
                borderColor, backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : '#F8FAFC', marginBottom: 14,
              }}
            >
              <Ionicons name="qr-code-outline" size={18} color={tp.accent('#94A3B8')} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontFamily: 'Urbanist-Bold', fontSize: 14, color: textPrimary }} numberOfLines={1}>{assetPreview.name}</Text>
                <Text style={{ fontSize: 12, color: textSecondary, fontFamily: 'monospace' }}>{assetPreview.asset_code}</Text>
              </View>
            </View>
          )}

          {isDone ? (
            <Text style={{ fontSize: 14, color: textSecondary, lineHeight: 20 }}>
              Added to this asset's lifecycle. Anyone who scans it will now see this note.
            </Text>
          ) : (
            <>
              <Text style={{ fontFamily: 'Urbanist-Bold', fontSize: 11, color: tp.accent('#94A3B8'), marginBottom: 6, textTransform: 'uppercase', letterSpacing: 0.5 }}>
                1-2 lines on what was fixed
              </Text>
              <TextInput
                value={note}
                onChangeText={setNote}
                multiline
                maxLength={400}
                autoFocus
                placeholder="e.g. Replaced capacitor, cleared drain line, tested — cooling normal"
                placeholderTextColor={tp.dk('#94A3B8', '#9CA3AF')}
                style={{
                  borderWidth: 1, borderColor, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12,
                  color: textPrimary, backgroundColor: isDark ? '#2D3748' : '#F8FAFC', fontSize: 15,
                  minHeight: 90, textAlignVertical: 'top',
                }}
              />
              {!!error && <Text style={{ color: '#EF4444', fontFamily: 'Urbanist-SemiBold', fontSize: 12, marginTop: 8 }}>{error}</Text>}
            </>
          )}

          <View style={{ flexDirection: 'row', gap: 12, marginTop: 18 }}>
            {isDone ? (
              <TouchableOpacity
                onPress={onClose}
                style={{ flex: 1, paddingVertical: 14, alignItems: 'center', backgroundColor: '#3B82F6', borderRadius: 14 }}
              >
                <Text style={{ color: '#FFF', fontFamily: 'Urbanist-Bold', fontSize: 14 }}>Done</Text>
              </TouchableOpacity>
            ) : (
              <>
                <TouchableOpacity
                  onPress={rescan}
                  disabled={step === 'saving'}
                  style={{ paddingHorizontal: 18, paddingVertical: 14, alignItems: 'center', backgroundColor: isDark ? '#2D3748' : '#F1F5F9', borderRadius: 14 }}
                >
                  <Text style={{ color: '#64748B', fontFamily: 'Urbanist-Bold', fontSize: 14 }}>Rescan</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={handleSubmit}
                  disabled={!note.trim() || step === 'saving'}
                  style={{
                    flex: 1, paddingVertical: 14, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8,
                    backgroundColor: '#3B82F6', borderRadius: 14, opacity: !note.trim() || step === 'saving' ? 0.5 : 1,
                  }}
                >
                  {step === 'saving' && <ActivityIndicator size="small" color="#FFF" />}
                  <Text style={{ color: '#FFF', fontFamily: 'Urbanist-Bold', fontSize: 14 }}>
                    {step === 'saving' ? 'Saving...' : 'Save to Asset'}
                  </Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
