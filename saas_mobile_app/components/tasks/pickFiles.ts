/**
 * Pick files for a task: photo from the camera or gallery (expo-image-picker) or a document (system file picker via
 * expo-file-system, like components/ppm/mobile/pickDocument.ts). The server checks the type again from the bytes.
 *
 *   const file = await pickTaskFile('gallery');   // null when cancelled; throws a readable Error when not allowed
 */
import { Alert } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { pickDocument } from '@/components/ppm/mobile/pickDocument';
import { ATTACH_EXTENSIONS, ATTACH_MAX_BYTES, type PickedTaskFile } from '@/services/taskManagerService';

export type PickSource = 'camera' | 'gallery' | 'document';

const tooBig = () => new Error('Choose a file up to 10 MB.');

export async function pickTaskFile(source: PickSource): Promise<PickedTaskFile | null> {
  if (source === 'document') {
    const doc = await pickDocument({ extensions: ATTACH_EXTENSIONS, maxBytes: ATTACH_MAX_BYTES });
    if (!doc) return null;
    return { uri: doc.uri, name: doc.name, mimeType: doc.mimeType, size: doc.size };
  }

  const perm = source === 'camera'
    ? await ImagePicker.requestCameraPermissionsAsync()
    : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) {
    throw new Error(source === 'camera' ? 'Allow camera access to take a photo.' : 'Allow photo access to pick a picture.');
  }
  const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.7, allowsEditing: false };
  const res = source === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
  if (res.canceled || !res.assets?.length) return null;
  const a = res.assets[0];
  const size = a.fileSize ?? 0;
  if (size > ATTACH_MAX_BYTES) throw tooBig();
  const mime = a.mimeType && /^image\/(png|jpeg|webp)$/.test(a.mimeType) ? a.mimeType : 'image/jpeg';
  const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
  const base = (a.fileName || `photo-${Date.now()}`).replace(/\.[^.]*$/, '').replace(/[\\/:]/g, '_');
  return { uri: a.uri, name: `${base}.${ext}`, mimeType: mime, size };
}

/** Ask where the file comes from, then pick it. Resolves null when cancelled. */
export function chooseAndPickTaskFile(): Promise<PickedTaskFile | null> {
  return new Promise((resolve, reject) => {
    const go = (s: PickSource) => pickTaskFile(s).then(resolve, reject);
    Alert.alert('Attach a file', 'PDF, photo, Word or Excel, up to 10 MB.', [
      { text: 'Take a photo', onPress: () => go('camera') },
      { text: 'Choose a photo', onPress: () => go('gallery') },
      { text: 'Choose a document', onPress: () => go('document') },
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(null) },
    ], { cancelable: true, onDismiss: () => resolve(null) });
  });
}
