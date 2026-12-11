import * as React from 'react';
import { useState } from 'react';
import {
  Modal,
  View,
  Text,
  Image,
  TouchableOpacity,
  StyleSheet,
  SafeAreaView,
  ActivityIndicator,
  Linking,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { CameraView, useCameraPermissions, useMicrophonePermissions, FlashMode } from 'expo-camera';
import { Video, ResizeMode } from 'expo-av';
import { requireOptionalNativeModule } from 'expo-modules-core';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export type MediaFile = {
  uri: string;
  type: 'image' | 'video';
  width?: number;
  height?: number;
  duration?: number;
  previewUri?: string;
};

interface MediaCaptureModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCapture: (media: MediaFile) => void;
  title?: string;
  initialMode?: 'photo' | 'video';
  mediaType?: MediaFile['type'];
}

type Mode = 'picture' | 'video';
const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
const VIDEO_PLAYBACK_AVAILABLE = !!requireOptionalNativeModule('ExpoVideoView');

export default function MediaCaptureModal({ isOpen, onClose, onCapture, title = 'Add Media', initialMode = 'photo', mediaType }: MediaCaptureModalProps) {
  const startingMode = (mediaType ? mediaType === 'video' : initialMode === 'video') ? 'video' : 'picture';
  const [mode, setMode] = useState<Mode>(startingMode);
  const [capturedMedia, setCapturedMedia] = useState<MediaFile | null>(null);
  const [isLaunching, setIsLaunching] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [facing, setFacing] = useState<'front' | 'back'>('back');
  const [flash, setFlash] = useState<FlashMode>('off');
  const [isCameraReady, setIsCameraReady] = useState(false);
  const [captureError, setCaptureError] = useState<string | null>(null);
  
  const cameraRef = React.useRef<CameraView>(null);
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [micPermission, requestMicPermission] = useMicrophonePermissions();
  const insets = useSafeAreaInsets();

  React.useEffect(() => {
    if (isOpen) {
      setMode(startingMode);
      setCaptureError(null);
      // Photo-only capture never needs microphone access.
      requestCameraPermission().then((permission) => {
        if (permission.granted && mediaType !== 'image') return requestMicPermission();
      }).catch(() => {});
      // Delay camera mount to allow modal slide animation to finish without stuttering
      const t = setTimeout(() => setIsCameraReady(true), 350);
      return () => clearTimeout(t);
    } else {
      setIsCameraReady(false);
      setCapturedMedia(null);
    }
  }, [isOpen, startingMode, mediaType]);

  const videoUri = capturedMedia?.type === 'video' ? capturedMedia.uri : null;
  React.useEffect(() => {
    if (!isOpen || !videoUri || !mediaType) return;
    let cancelled = false;
    import('react-native-compressor')
      .then(({ createVideoThumbnail }) => createVideoThumbnail(videoUri))
      .then(({ path }) => {
        if (!cancelled) setCapturedMedia((current) => current?.uri === videoUri ? { ...current, previewUri: path } : current);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [isOpen, videoUri, mediaType]);

  const takePicture = async () => {
    if (!cameraRef.current) return;
    setCaptureError(null);
    setIsLaunching(true);
    try {
      const photo = await cameraRef.current.takePictureAsync({
        quality: 0.8,
        skipProcessing: false,
      });
      if (photo) {
        setCapturedMedia({
          uri: photo.uri,
          type: 'image',
          width: photo.width,
          height: photo.height,
        });
      }
    } catch (err) {
      console.error('Failed to take picture:', err);
      setCaptureError("Couldn't take the photo. Try again or choose one from the gallery.");
    } finally {
      setIsLaunching(false);
    }
  };

  const startRecording = async () => {
    if (!cameraRef.current) return;
    setCaptureError(null);
    try {
      setIsRecording(true);
      const video = await cameraRef.current.recordAsync({
        maxDuration: 60,
        ...(mediaType === 'video' ? { maxFileSize: MAX_VIDEO_BYTES } : {}),
      });
      if (video) {
        setCapturedMedia({
          uri: video.uri,
          type: 'video',
        });
      }
    } catch (err) {
      console.error('Failed to record video:', err);
      setCaptureError("Couldn't record the video. Try again or choose one from the gallery.");
    } finally {
      setIsRecording(false);
    }
  };

  const stopRecording = () => {
    cameraRef.current?.stopRecording();
    setIsRecording(false);
  };

  const launchGallery = async () => {
    setCaptureError(null);
    setIsLaunching(true);
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: mediaType === 'image' ? ['images'] : mediaType === 'video' ? ['videos'] : ['images', 'videos'],
        quality: 0.85,
        allowsEditing: false,
      });

      if (!result.canceled && result.assets?.[0]) {
        const asset = result.assets[0];
        const type = mediaType ?? (asset.type === 'video' ? 'video' : 'image');
        if (mediaType === 'video' && (asset.fileSize ?? 0) > MAX_VIDEO_BYTES) {
          setCaptureError('Choose a video under 50 MB.');
          return;
        }
        setCapturedMedia({
          uri: asset.uri,
          type,
          width: asset.width,
          height: asset.height,
          duration: asset.duration || undefined,
        });
      }
    } catch (err) {
      console.error('Gallery launch failed:', err);
      setCaptureError("Couldn't open the gallery. Try again.");
    } finally {
      setIsLaunching(false);
    }
  };

  const confirmMedia = () => {
    if (capturedMedia) {
      onCapture(capturedMedia);
      setCapturedMedia(null);
      onClose();
    }
  };

  const retake = () => {
    setCapturedMedia(null);
  };

  const handleClose = () => {
    setCapturedMedia(null);
    setMode('picture');
    onClose();
  };

  return (
    <Modal visible={isOpen} animationType="slide" transparent={true} onRequestClose={handleClose}>
      <View style={styles.container}>
        {/* Header */}
        <View style={[styles.header, { paddingTop: Math.max(insets.top, 12) }]}>
          <TouchableOpacity onPress={handleClose} style={styles.closeBtn} accessibilityRole="button" accessibilityLabel="Close capture">
            <Ionicons name="close" size={22} color="#FFF" />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>{title}</Text>
          <TouchableOpacity 
            onPress={() => setFacing(current => (current === 'back' ? 'front' : 'back'))}
            style={styles.flipBtn}
          >
            <Ionicons name="camera-reverse-outline" size={22} color="#FFF" />
          </TouchableOpacity>
        </View>

        {/* Mode Tabs */}
        {!mediaType && !capturedMedia && !isRecording && (
          <View style={styles.modeRow}>
            <TouchableOpacity
              style={[styles.modeTab, mode === 'picture' && styles.modeTabActive]}
              onPress={() => setMode('picture')}
            >
              <Ionicons name="camera" size={16} color={mode === 'picture' ? '#000' : 'rgba(255,255,255,0.6)'} />
              <Text style={[styles.modeTabText, mode === 'picture' && styles.modeTabTextActive]}>Photo</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.modeTab, mode === 'video' && styles.modeTabActiveRed]}
              onPress={() => setMode('video')}
            >
              <Ionicons name="videocam" size={16} color={mode === 'video' ? '#FFF' : 'rgba(255,255,255,0.6)'} />
              <Text style={[styles.modeTabText, mode === 'video' && styles.modeTabTextActive]}>Video</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Content */}
        <View style={styles.content}>
          {capturedMedia ? (
            capturedMedia.type === 'image' ? (
              <Image resizeMethod="resize" source={{ uri: capturedMedia.uri }} style={styles.preview} resizeMode="contain" />
            ) : VIDEO_PLAYBACK_AVAILABLE ? (
              <Video
                source={{ uri: capturedMedia.uri }}
                style={styles.preview}
                useNativeControls
                resizeMode={ResizeMode.CONTAIN}
                shouldPlay
                isLooping
              />
            ) : capturedMedia.previewUri ? (
              <Image resizeMethod="resize" source={{ uri: capturedMedia.previewUri }} style={styles.preview} resizeMode="contain" />
            ) : (
              <View style={styles.videoReady}>
                <Ionicons name="videocam-outline" size={36} color="#CBD5E1" />
                <Text style={styles.galleryText}>Video ready to attach</Text>
              </View>
            )
          ) : (
            <View style={styles.cameraContainer}>
              {!cameraPermission?.granted ? (
                <View style={{ alignItems: 'center', paddingHorizontal: 32 }}>
                  <Ionicons name="camera-outline" size={48} color="#94A3B8" style={{ marginBottom: 12 }} />
                  <Text style={{ color: '#FFF', fontFamily: 'Urbanist-Bold', fontSize: 17, marginBottom: 6 }}>
                    Camera Access Needed
                  </Text>
                  <Text style={{ color: '#94A3B8', fontFamily: 'Urbanist-Regular', fontSize: 13, textAlign: 'center', marginBottom: 20 }}>
                    We need camera access so you can attach before/after photos and videos to tickets and inspections.
                  </Text>
                  <TouchableOpacity
                    onPress={() => {
                      if (cameraPermission?.canAskAgain) {
                        requestCameraPermission();
                      } else {
                        Linking.openSettings();
                      }
                    }}
                    style={styles.permissionBtn}
                  >
                    <Text style={styles.permissionText}>
                      {cameraPermission?.canAskAgain ? 'Grant Camera Permission' : 'Open Device Settings'}
                    </Text>
                  </TouchableOpacity>
                </View>
              ) : isCameraReady ? (
                <CameraView
                  ref={cameraRef}
                  style={styles.camera}
                  facing={facing}
                  flash={flash}
                  mode={mode}
                  mute={!micPermission?.granted}
                />
              ) : (
                <View style={[styles.camera, { backgroundColor: '#000', justifyContent: 'center', alignItems: 'center' }]}>
                  <ActivityIndicator size="large" color="#3B82F6" />
                </View>
              )}
            </View>
          )}
        </View>

        {/* Controls */}
        <View style={[styles.controls, { paddingBottom: Math.max(insets.bottom, 24) }]}>
          {captureError ? <Text style={styles.captureError} accessibilityLiveRegion="polite">{captureError}</Text> : null}
          {capturedMedia ? (
            <View style={styles.reviewRow}>
              <TouchableOpacity onPress={retake} style={styles.retakeBtn}>
                <Ionicons name="refresh" size={20} color="rgba(255,255,255,0.7)" />
                <Text style={styles.retakeText}>Retake</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={confirmMedia} style={styles.confirmBtn}>
                <Ionicons name="checkmark-circle" size={20} color="#000" />
                <Text style={styles.confirmBtnText}>Use {capturedMedia.type === 'image' ? 'Photo' : 'Video'}</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.captureRow}>
              {/* Gallery */}
              <TouchableOpacity onPress={launchGallery} style={styles.galleryBtn} disabled={isLaunching || isRecording}>
                <Ionicons name="images-outline" size={22} color="#FFF" />
                <Text style={styles.galleryText}>Gallery</Text>
              </TouchableOpacity>

              {/* Shutter */}
              {mode === 'picture' ? (
                <TouchableOpacity onPress={takePicture} style={styles.shutterOuter} disabled={isLaunching} accessibilityRole="button" accessibilityLabel="Take photo">
                  <View style={styles.shutterInner} />
                </TouchableOpacity>
              ) : (
                <TouchableOpacity 
                  onPress={isRecording ? stopRecording : startRecording} 
                  style={[styles.shutterOuter, isRecording && { borderColor: '#EF4444' }]}
                  accessibilityRole="button"
                  accessibilityLabel={isRecording ? 'Stop recording' : 'Record video'}
                >
                  <View style={[styles.shutterInner, { backgroundColor: '#EF4444', borderRadius: isRecording ? 4 : 28 }]} />
                </TouchableOpacity>
              )}

              {/* Flash toggle */}
              <TouchableOpacity 
                onPress={() => setFlash(f => (f === 'off' ? 'on' : 'off'))}
                style={styles.galleryBtn}
              >
                <Ionicons 
                  name={flash === 'on' ? "flash" : "flash-off"} 
                  size={22} 
                  color={flash === 'on' ? "#F59E0B" : "#FFF"} 
                />
                <Text style={styles.galleryText}>Flash</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#000' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 12 },
  closeBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.1)', justifyContent: 'center', alignItems: 'center' },
  flipBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.1)', justifyContent: 'center', alignItems: 'center' },
  headerTitle: { fontFamily: 'Urbanist-Bold', fontSize: 14, color: '#FFF', textTransform: 'uppercase', letterSpacing: 2 },
  modeRow: { flexDirection: 'row', justifyContent: 'center', gap: 4, paddingHorizontal: 16, paddingBottom: 12 },
  modeTab: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 20, paddingVertical: 10, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.08)' },
  modeTabActive: { backgroundColor: '#FFF' },
  modeTabActiveRed: { backgroundColor: '#EF4444' },
  modeTabText: { fontFamily: 'Urbanist-Bold', fontSize: 13, color: 'rgba(255,255,255,0.6)' },
  modeTabTextActive: { color: '#000' },
  content: { flex: 1 },
  preview: { width: '100%', height: '100%' },
  videoReady: { flex: 1, gap: 12, alignItems: 'center', justifyContent: 'center' },
  captureError: { color: '#FCA5A5', marginBottom: 12, textAlign: 'center', fontFamily: 'Urbanist-Medium' },
  cameraContainer: { flex: 1, backgroundColor: '#000' },
  camera: { flex: 1 },
  permissionBtn: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  permissionText: { fontFamily: 'Urbanist-Bold', color: '#FFF' },
  placeholder: { alignItems: 'center', gap: 20 },
  iconCircle: { width: 80, height: 80, borderRadius: 40, backgroundColor: 'rgba(255,255,255,0.05)', justifyContent: 'center', alignItems: 'center' },
  launchBtn: { paddingHorizontal: 32, paddingVertical: 16, backgroundColor: '#FFF', borderRadius: 20 },
  launchBtnText: { fontFamily: 'Urbanist-Bold', fontSize: 14, color: '#000', textTransform: 'uppercase', letterSpacing: 2 },
  controls: { padding: 24 },
  reviewRow: { flexDirection: 'row', gap: 12 },
  retakeBtn: { flex: 1, paddingVertical: 16, alignItems: 'center', gap: 4, borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)', borderRadius: 16 },
  retakeText: { fontFamily: 'Urbanist-Bold', fontSize: 10, color: 'rgba(255,255,255,0.6)', textTransform: 'uppercase', letterSpacing: 2 },
  confirmBtn: { flex: 2, flexDirection: 'row', paddingVertical: 16, backgroundColor: '#FFF', borderRadius: 16, justifyContent: 'center', alignItems: 'center', gap: 8 },
  confirmBtnText: { fontFamily: 'Urbanist-Bold', fontSize: 14, color: '#000', textTransform: 'uppercase', letterSpacing: 1 },
  captureRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  galleryBtn: { width: 56, alignItems: 'center', gap: 4 },
  galleryText: { fontFamily: 'Urbanist-Bold', fontSize: 10, color: 'rgba(255,255,255,0.5)', textTransform: 'uppercase', letterSpacing: 1 },
  shutterOuter: { width: 72, height: 72, borderRadius: 36, borderWidth: 4, borderColor: '#FFF', justifyContent: 'center', alignItems: 'center' },
  shutterInner: { width: 56, height: 56, borderRadius: 28, backgroundColor: '#FFF' },
});
