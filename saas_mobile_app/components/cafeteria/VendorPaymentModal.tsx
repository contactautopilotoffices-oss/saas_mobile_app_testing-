import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Modal, ActivityIndicator } from 'react-native';
import { Smartphone, CreditCard, Landmark, Wallet, CheckCircle2 } from 'lucide-react-native';
import IconButton from '@/components/ui/IconButton';
import { friendlyError } from '@/lib/errors';

type Method = 'upi' | 'card' | 'netbanking' | 'paytm';

interface VendorPaymentModalProps {
  visible: boolean;
  onClose: () => void;
  amountDue: number;
  vendorName: string;
  /** Records the payment; throw to show the error and go back to method selection. */
  onPay: (data: { method: Method; amount: number }) => Promise<void>;
}

const METHODS: { value: Method; label: string; hint: string; Icon: any }[] = [
  { value: 'upi', label: 'UPI', hint: 'Google Pay, PhonePe, BHIM', Icon: Smartphone },
  { value: 'card', label: 'Card', hint: 'Debit or credit card', Icon: CreditCard },
  { value: 'netbanking', label: 'Net Banking', hint: 'All major banks', Icon: Landmark },
  { value: 'paytm', label: 'Paytm', hint: 'Paytm wallet', Icon: Wallet },
];

/**
 * Port of web VendorPaymentModal: pick a method, confirm, then a success step.
 * Like the web there is no payment gateway behind it: the payment is recorded
 * against the commission cycle (vendor_payments + payment_transactions).
 */
export function VendorPaymentModal({ visible, onClose, amountDue, vendorName, onPay }: VendorPaymentModalProps) {
  const [step, setStep] = useState<'method' | 'processing' | 'success'>('method');
  const [method, setMethod] = useState<Method | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (visible) {
      setStep('method');
      setMethod(null);
      setError(null);
    }
  }, [visible]);

  const handlePay = async () => {
    if (!method || step === 'processing') return;
    setError(null);
    setStep('processing');
    try {
      await onPay({ method, amount: amountDue });
      setStep('success');
    } catch (e: any) {
      setError(friendlyError(e, "The payment couldn't be recorded. Please try again."));
      setStep('method');
    }
  };

  const amountText = `₹${(Number(amountDue) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={step === 'processing' ? () => {} : onClose}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={styles.headerLabel}>Pay Commission</Text>
              <Text style={styles.headerTitle} numberOfLines={1}>{vendorName}</Text>
            </View>
            {step !== 'processing' && (
              <IconButton accessibilityLabel="Close" onPress={onClose} size={22} color="#fff" />
            )}
          </View>

          <View style={styles.body}>
            {step === 'method' && (
              <>
                <Text style={styles.amountLabel}>Amount Due</Text>
                <Text style={styles.amount}>{amountText}</Text>
                {error && <Text style={styles.error}>{error}</Text>}
                {METHODS.map(({ value, label, hint, Icon }) => {
                  const active = method === value;
                  return (
                    <TouchableOpacity
                      key={value}
                      onPress={() => setMethod(value)}
                      style={[styles.method, active && styles.methodActive]}
                    >
                      <View style={[styles.methodIcon, active && { backgroundColor: '#4F6E75' }]}>
                        <Icon size={18} color={active ? '#fff' : '#708F96'} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.methodLabel}>{label}</Text>
                        <Text style={styles.methodHint}>{hint}</Text>
                      </View>
                    </TouchableOpacity>
                  );
                })}
                <TouchableOpacity
                  style={[styles.payBtn, (!method || !(amountDue > 0)) && { opacity: 0.4 }]}
                  disabled={!method || !(amountDue > 0)}
                  onPress={handlePay}
                >
                  <Text style={styles.payText}>Pay {amountText}</Text>
                </TouchableOpacity>
              </>
            )}

            {step === 'processing' && (
              <View style={styles.center}>
                <ActivityIndicator size="large" color="#708F96" />
                <Text style={styles.centerTitle}>Processing payment…</Text>
              </View>
            )}

            {step === 'success' && (
              <View style={styles.center}>
                <CheckCircle2 size={56} color="#10B981" />
                <Text style={styles.centerTitle}>Payment recorded</Text>
                <Text style={styles.centerSub}>{amountText} paid for {vendorName}.</Text>
                <TouchableOpacity style={[styles.payBtn, { alignSelf: 'stretch' }]} onPress={onClose}>
                  <Text style={styles.payText}>Done</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', padding: 20 },
  card: { backgroundColor: '#fff', borderRadius: 24, overflow: 'hidden' },
  header: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#4F6E75', padding: 18 },
  headerLabel: { color: 'rgba(255,255,255,0.7)', fontFamily: 'Urbanist-Bold', fontSize: 12, textTransform: 'uppercase' },
  headerTitle: { color: '#fff', fontFamily: 'Poppins-SemiBold', fontSize: 18, marginTop: 2 },
  body: { padding: 18 },
  amountLabel: { color: '#64748b', fontFamily: 'Urbanist-Bold', fontSize: 12, textTransform: 'uppercase' },
  amount: { color: '#0f172a', fontFamily: 'Poppins-Bold', fontSize: 30, marginBottom: 14 },
  error: { color: '#b91c1c', fontFamily: 'Urbanist-SemiBold', fontSize: 13, marginBottom: 10 },
  method: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 14, borderWidth: 2, borderColor: '#e2e8f0', marginBottom: 10 },
  methodActive: { borderColor: '#708F96', backgroundColor: 'rgba(112,143,150,0.12)' },
  methodIcon: { width: 36, height: 36, borderRadius: 10, backgroundColor: 'rgba(112,143,150,0.12)', alignItems: 'center', justifyContent: 'center' },
  methodLabel: { color: '#0f172a', fontFamily: 'Urbanist-Bold', fontSize: 14 },
  methodHint: { color: '#64748b', fontFamily: 'Urbanist-Regular', fontSize: 12 },
  payBtn: { backgroundColor: '#4F6E75', borderRadius: 16, padding: 16, alignItems: 'center', marginTop: 8 },
  payText: { color: '#fff', fontFamily: 'Urbanist-Bold', fontSize: 15 },
  center: { alignItems: 'center', paddingVertical: 24, gap: 10 },
  centerTitle: { color: '#0f172a', fontFamily: 'Poppins-SemiBold', fontSize: 18 },
  centerSub: { color: '#64748b', fontFamily: 'Urbanist-Regular', fontSize: 13, textAlign: 'center', marginBottom: 8 },
});
