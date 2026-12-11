import React, { useState, useEffect } from 'react';
import {
  Modal,
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  SafeAreaView,
  Dimensions,
  Linking,
} from 'react-native';
import { Camera, CameraView, useCameraPermissions } from 'expo-camera';
import { Ionicons } from '@expo/vector-icons';

interface QRScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onScan: (data: string) => void;
  title?: string;
  instruction?: string;
}

const { width, height } = Dimensions.get('window');

export default function QRScannerModal({
  isOpen,
  onClose,
  onScan,
  title = "Scan QR Code",
  instruction = "Align the code within the frame",
}: QRScannerModalProps) {
  const [permission, requestPermission] = useCameraPermissions();
  const [scanned, setScanned] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setScanned(false);
      if (!permission?.granted) {
        requestPermission();
      }
    }
  }, [isOpen, permission]);

  const handleBarCodeScanned = ({ data }: { data: string }) => {
    if (scanned) return;
    setScanned(true);
    onScan(data);
  };

  if (!permission) return null;

  return (
    <Modal visible={isOpen} animationType="slide" transparent={false} onRequestClose={onClose}>
      <SafeAreaView style={styles.container}>
        <View style={styles.header}>
          <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
            <Ionicons name="close" size={24} color="#FFF" />
          </TouchableOpacity>
          <Text style={styles.title}>{title}</Text>
          <View style={{ width: 40 }} />
        </View>

        {!permission.granted ? (
          <View style={styles.permissionView}>
            <Ionicons name="camera-outline" size={48} color="#94A3B8" style={{ marginBottom: 16 }} />
            <Text style={[styles.permissionText, { fontFamily: 'Urbanist-Bold', fontSize: 18 }]}>Camera Access Required</Text>
            <Text style={[styles.permissionText, { fontSize: 14, color: '#94A3B8', marginTop: 6, marginBottom: 20, textAlign: 'center', paddingHorizontal: 32 }]}>
              Camera access is needed to scan QR codes and barcodes for property assets and tickets.
            </Text>
            <TouchableOpacity
              style={styles.permissionBtn}
              onPress={() => {
                if (permission.canAskAgain) {
                  requestPermission();
                } else {
                  Linking.openSettings();
                }
              }}
            >
              <Text style={styles.permissionBtnText}>
                {permission.canAskAgain ? 'Grant Permission' : 'Open Device Settings'}
              </Text>
            </TouchableOpacity>
          </View>
        ) : (
          <View style={styles.cameraContainer}>
            <CameraView
              style={StyleSheet.absoluteFill}
              onBarcodeScanned={scanned ? undefined : handleBarCodeScanned}
              barcodeScannerSettings={{
                barcodeTypes: ["qr"],
              }}
            />
            <View style={[styles.overlay, StyleSheet.absoluteFill]} pointerEvents="box-none">
              <View style={styles.unfocusedContainer}></View>
              <View style={styles.middleContainer}>
                <View style={styles.unfocusedContainer}></View>
                <View style={styles.focusedContainer}>
                  <View style={[styles.corner, styles.topLeft]} />
                  <View style={[styles.corner, styles.topRight]} />
                  <View style={[styles.corner, styles.bottomLeft]} />
                  <View style={[styles.corner, styles.bottomRight]} />
                </View>
                <View style={styles.unfocusedContainer}></View>
              </View>
              <View style={styles.unfocusedContainer}>
                  <Text style={styles.instructionText}>{instruction}</Text>
              </View>
            </View>
          </View>
        )}
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#000' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 20, zIndex: 10 },
  closeBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', alignItems: 'center' },
  title: { color: '#FFF', fontFamily: 'Urbanist-Bold', fontSize: 16, textTransform: 'uppercase', letterSpacing: 1 },
  permissionView: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 40 },
  permissionText: { color: '#FFF', textAlign: 'center', marginBottom: 20, fontFamily: 'Urbanist-Regular', fontSize: 16 },
  permissionBtn: { backgroundColor: '#4F46E5', paddingHorizontal: 24, paddingVertical: 12, borderRadius: 12 },
  permissionBtnText: { fontFamily: 'Urbanist-Bold', color: '#FFF' },
  cameraContainer: { flex: 1 },
  overlay: { flex: 1, backgroundColor: 'transparent' },
  unfocusedContainer: { flex: 1, backgroundColor: 'rgba(0,0,0,0.7)', justifyContent: 'center', alignItems: 'center' },
  middleContainer: { flexDirection: 'row', flex: 2 },
  focusedContainer: { flex: 4, position: 'relative' },
  corner: { position: 'absolute', width: 40, height: 40, borderColor: '#4F46E5', borderWidth: 4 },
  topLeft: { top: 0, left: 0, borderRightWidth: 0, borderBottomWidth: 0 },
  topRight: { top: 0, right: 0, borderLeftWidth: 0, borderBottomWidth: 0 },
  bottomLeft: { bottom: 0, left: 0, borderRightWidth: 0, borderTopWidth: 0 },
  bottomRight: { bottom: 0, right: 0, borderLeftWidth: 0, borderTopWidth: 0 },
  instructionText: { color: '#FFF', fontFamily: 'Urbanist-Bold', fontSize: 14, textAlign: 'center', paddingHorizontal: 40 },
});
