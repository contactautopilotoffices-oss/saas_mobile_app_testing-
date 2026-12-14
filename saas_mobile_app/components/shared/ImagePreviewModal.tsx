// @ts-nocheck
import React, { useState } from 'react';
import {
  Modal,
  View,
  Text,
  Image,
  TouchableOpacity,
  StyleSheet,
  Dimensions,
  Share,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as FileSystem from 'expo-file-system';
import * as MediaLibrary from 'expo-media-library';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { resolveStorageUrl } from '@/lib/storageUrl';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, { useSharedValue, useAnimatedStyle, withTiming, runOnJS } from 'react-native-reanimated';

// Owner 2026-12-11: pinch (stretch) to zoom, drag to move a zoomed photo, double-tap to zoom in / back out.
function ZoomableImage({ uri, onSwipeDown }: { uri: string; onSwipeDown?: () => void }) {
  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const savedTx = useSharedValue(0);
  const savedTy = useSharedValue(0);

  const reset = () => {
    'worklet';
    scale.value = withTiming(1);
    savedScale.value = 1;
    tx.value = withTiming(0);
    ty.value = withTiming(0);
    savedTx.value = 0;
    savedTy.value = 0;
  };

  const pinch = Gesture.Pinch()
    .onUpdate((e) => {
      scale.value = Math.min(5, Math.max(0.8, savedScale.value * e.scale));
    })
    .onEnd(() => {
      if (scale.value <= 1) reset();
      else savedScale.value = scale.value;
    });

  const pan = Gesture.Pan()
    .averageTouches(true)
    .onUpdate((e) => {
      if (savedScale.value > 1) {
        tx.value = savedTx.value + e.translationX;
        ty.value = savedTy.value + e.translationY;
      } else {
        ty.value = Math.max(0, e.translationY);
      }
    })
    .onEnd((e) => {
      if (savedScale.value > 1) {
        // Keep the photo from being dragged fully off screen.
        const maxX = (SCREEN_W * (savedScale.value - 1)) / 2;
        const maxY = (SCREEN_H * 0.65 * (savedScale.value - 1)) / 2;
        tx.value = withTiming(Math.min(maxX, Math.max(-maxX, tx.value)));
        ty.value = withTiming(Math.min(maxY, Math.max(-maxY, ty.value)));
        savedTx.value = Math.min(maxX, Math.max(-maxX, tx.value));
        savedTy.value = Math.min(maxY, Math.max(-maxY, ty.value));
      } else {
        if (e.translationY > 120 && onSwipeDown) runOnJS(onSwipeDown)();
        ty.value = withTiming(0);
      }
    });

  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd((e) => {
      if (savedScale.value > 1) {
        reset();
      } else {
        const z = 2.5;
        scale.value = withTiming(z);
        savedScale.value = z;
        // Zoom towards the tapped point.
        const x = (SCREEN_W / 2 - e.x) * (z - 1);
        const y = (SCREEN_H * 0.33 - e.y) * (z - 1) * 0.5;
        tx.value = withTiming(x);
        ty.value = withTiming(y);
        savedTx.value = x;
        savedTy.value = y;
      }
    });

  const style = useAnimatedStyle(() => ({
    transform: [{ translateX: tx.value }, { translateY: ty.value }, { scale: scale.value }],
  }));

  return (
    <GestureDetector gesture={Gesture.Simultaneous(pinch, pan, doubleTap)}>
      <Animated.View style={[styles.imageContainer, style]}>
        <Image source={{ uri }} style={styles.image} resizeMode="contain" />
      </Animated.View>
    </GestureDetector>
  );
}

interface ImagePreviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  imageUrl: string | null;
  title?: string;
}

const { width: SCREEN_W, height: SCREEN_H } = Dimensions.get('window');

export default function ImagePreviewModal({ isOpen, onClose, imageUrl: rawImageUrl, title }: ImagePreviewModalProps) {
  const imageUrl = resolveStorageUrl(rawImageUrl);
  const [loading, setLoading] = useState(false);
  const [loadingLabel, setLoadingLabel] = useState('');
  const insets = useSafeAreaInsets();

  const handleDownload = async () => {
    if (!imageUrl) return;
    try {
      setLoading(true);
      setLoadingLabel('Saving to library...');
      const { status } = await MediaLibrary.requestPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Permission Required', 'Please allow access to save photos in your device settings.');
        return;
      }
      let ext = imageUrl.split('.').pop()?.split('?')[0] || 'jpg';
      if (!['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(ext.toLowerCase())) {
        ext = 'jpg';
      }
      const localUri = `${FileSystem.cacheDirectory}download_${Date.now()}.${ext}`;
      const { uri } = await FileSystem.downloadAsync(imageUrl, localUri);
      await MediaLibrary.saveToLibraryAsync(uri);
      Alert.alert('Saved', 'Image saved to your photo library.');
    } catch (err) {
      Alert.alert('Error', 'Failed to download image.');
    } finally {
      setLoading(false);
      setLoadingLabel('');
    }
  };

  const handleShare = async () => {
    if (!imageUrl) return;
    try {
      setLoading(true);
      setLoadingLabel('Preparing photo...');
      // Download image to local cache first so we share the actual file, not just a URL
      let ext = imageUrl.split('.').pop()?.split('?')[0] || 'jpg';
      if (!['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(ext.toLowerCase())) {
        ext = 'jpg';
      }
      const localUri = `${FileSystem.cacheDirectory}share_${Date.now()}.${ext}`;
      const { uri: localPath } = await FileSystem.downloadAsync(imageUrl, localUri);

      await Share.share({
        url: `file://${localPath}`,
        message: title ? `${title}\n` : '',
      });
    } catch (err) {
      Alert.alert('Error', 'Failed to share photo.');
    } finally {
      setLoading(false);
      setLoadingLabel('');
    }
  };

  return (
    <Modal visible={isOpen} animationType="fade" transparent onRequestClose={onClose}>
      <GestureHandlerRootView style={{ flex: 1 }}>
      <View style={[styles.overlay, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        {/* Header */}
        <View style={styles.header}>
          <View>
            <Text style={styles.title}>{title || 'Photo Preview'}</Text>
            <Text style={styles.subtitle}>Ticket photo</Text>
          </View>
          <View style={styles.headerActions}>
            <TouchableOpacity
              onPress={handleShare}
              style={styles.iconBtn}
              disabled={loading}
            >
              {loading && loadingLabel.includes('Preparing') ? (
                <ActivityIndicator size="small" color="#E5E5E5" />
              ) : (
                <Ionicons name="share-outline" size={20} color="#E5E5E5" />
              )}
            </TouchableOpacity>
            <TouchableOpacity
              onPress={handleDownload}
              style={styles.iconBtn}
              disabled={loading}
            >
              {loading && loadingLabel.includes('Saving') ? (
                <ActivityIndicator size="small" color="#E5E5E5" />
              ) : (
                <Ionicons name="download-outline" size={20} color="#E5E5E5" />
              )}
            </TouchableOpacity>
            <TouchableOpacity onPress={onClose} style={styles.iconBtn}>
              <Ionicons name="close" size={20} color="#FFFFFF" />
            </TouchableOpacity>
          </View>
        </View>

        {/* Image: pinch to zoom, double-tap, drag; swipe down closes when not zoomed */}
        <View style={{ flex: 1, overflow: 'hidden' }}>
          {imageUrl ? <ZoomableImage key={imageUrl} uri={imageUrl} onSwipeDown={onClose} /> : null}
        </View>
        <Text style={styles.hint}>Pinch or double-tap to zoom</Text>

        {/* Loading indicator */}
        {loading && (
          <View style={styles.loadingOverlay}>
            <ActivityIndicator size="large" color="#FFF" />
            <Text style={styles.loadingText}>{loadingLabel}</Text>
          </View>
        )}

        {/* Footer */}
        <View style={styles.footer}>
          <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
            <Text style={styles.closeBtnText}>Close Preview</Text>
          </TouchableOpacity>
        </View>
      </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  // Neutral near-black photo backdrop (was navy blue), so photo colours read true.
  overlay: { flex: 1, backgroundColor: '#0A0A0A' },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 16, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.08)' },
  title: { fontFamily: 'Urbanist-Bold', fontSize: 16, color: '#FFF' },
  subtitle: { fontFamily: 'Urbanist-SemiBold', fontSize: 10, color: 'rgba(255,255,255,0.55)', textTransform: 'uppercase', letterSpacing: 1.5, marginTop: 2 },
  headerActions: { flexDirection: 'row', gap: 8 },
  iconBtn: { width: 40, height: 40, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.10)', justifyContent: 'center', alignItems: 'center' },
  imageContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 8 },
  image: { width: SCREEN_W, height: SCREEN_H * 0.65 },
  hint: { textAlign: 'center', fontFamily: 'Urbanist-SemiBold', fontSize: 12, color: 'rgba(255,255,255,0.45)', marginTop: 8 },
  loadingOverlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, justifyContent: 'center', alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.5)' },
  loadingText: { marginTop: 12, fontFamily: 'Urbanist-SemiBold', fontSize: 14, color: '#FFF' },
  footer: { padding: 16, alignItems: 'center' },
  closeBtn: { paddingHorizontal: 32, paddingVertical: 14, backgroundColor: 'rgba(255,255,255,0.12)', borderRadius: 14 },
  closeBtnText: { fontFamily: 'Urbanist-Bold', fontSize: 12, color: '#FFF', textTransform: 'uppercase', letterSpacing: 1.5 },
});
