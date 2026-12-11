import React, { useState } from 'react';
import {
  Modal,
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Image,
  Alert,
  ActivityIndicator,
  StatusBar,
} from 'react-native';
import { Video, ResizeMode } from 'expo-av';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { File, Paths } from 'expo-file-system';
import * as MediaLibrary from 'expo-media-library';
import { resolveStorageUrl } from '@/lib/storageUrl';

interface MediaViewerModalProps {
  visible: boolean;
  uri: string | null;
  type: 'photo' | 'video';
  timestamp?: string | null;
  title?: string;
  onClose: () => void;
}

export default function MediaViewerModal({
  visible,
  uri: rawUri,
  type,
  timestamp,
  title,
  onClose,
}: MediaViewerModalProps) {
  // Web uploads are stored as relative `/api/storage/...` links; map them to the public object URL.
  const uri = resolveStorageUrl(rawUri);
  const insets = useSafeAreaInsets();
  const [downloading, setDownloading] = useState(false);

  const formattedTimestamp = timestamp
    ? new Date(timestamp).toLocaleString('en-US', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: true,
      })
    : null;

  const handleDownload = async () => {
    if (!uri || downloading) return;
    setDownloading(true);
    try {
      const { status } = await MediaLibrary.requestPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Permission Required', 'Media library permission is needed to save files.');
        return;
      }

      const ext = type === 'video' ? 'mp4' : 'jpg';
      const mimeType = type === 'video' ? 'video/mp4' : 'image/jpeg';
      const fileName = `autopilot_${type}_${Date.now()}.${ext}`;
      const destFile = Paths.cache.createFile(fileName, mimeType);
      await File.downloadFileAsync(uri, destFile, { idempotent: true });
      await MediaLibrary.saveToLibraryAsync(destFile.uri);
      Alert.alert('Saved', `${type === 'video' ? 'Video' : 'Photo'} saved to gallery.`);
    } catch (err: any) {
      console.error('[MediaViewerModal] download error:', err);
      Alert.alert('Download Failed', err.message || 'Could not save the file.');
    } finally {
      setDownloading(false);
    }
  };

  if (!uri) return null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <StatusBar barStyle="light-content" translucent />
      <View style={styles.container}>
        <TouchableOpacity style={styles.backdrop} activeOpacity={1} onPress={onClose}>
          <View style={StyleSheet.absoluteFill} />
        </TouchableOpacity>

        <View style={styles.content}>
          {type === 'photo' ? (
            <Image source={{ uri }} style={styles.media} resizeMode="contain" />
          ) : (
            <Video
              source={{ uri }}
              style={styles.media}
              useNativeControls
              resizeMode={ResizeMode.CONTAIN}
              shouldPlay
              isLooping
            />
          )}
        </View>

        {/* Top controls */}
        <View style={[styles.controls, { top: Math.max(insets.top, 16) }]}>
          <TouchableOpacity style={styles.iconBtn} onPress={onClose} activeOpacity={0.7}>
            <Ionicons name="close" size={24} color="#FFF" />
          </TouchableOpacity>

          {(title || formattedTimestamp) && (
            <View style={styles.titleWrap}>
              {title && <Text style={styles.titleText}>{title}</Text>}
              {formattedTimestamp && (
                <View style={styles.timestampBadge}>
                  <Ionicons name="time-outline" size={12} color="#FFF" />
                  <Text style={styles.timestampText}>{formattedTimestamp}</Text>
                </View>
              )}
            </View>
          )}

          <TouchableOpacity
            style={styles.iconBtn}
            onPress={handleDownload}
            disabled={downloading}
            activeOpacity={0.7}
          >
            {downloading ? (
              <ActivityIndicator size="small" color="#FFF" />
            ) : (
              <Ionicons name="download-outline" size={24} color="#FFF" />
            )}
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.95)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
  },
  content: {
    width: '100%',
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
  media: {
    width: '100%',
    height: '100%',
  },
  controls: {
    position: 'absolute',
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    zIndex: 10,
  },
  titleWrap: {
    alignItems: 'center',
    gap: 4,
    maxWidth: '60%',
  },
  titleText: {
    color: '#FFF',
    fontFamily: 'Urbanist-Bold', fontSize: 14,
  },
  timestampBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(0,0,0,0.65)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.15)',
  },
  timestampText: {
    color: '#FFF',
    fontFamily: 'Urbanist-SemiBold', fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  iconBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255,255,255,0.15)',
    justifyContent: 'center',
    alignItems: 'center',
  },
});
