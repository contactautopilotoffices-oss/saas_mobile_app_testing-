// @ts-nocheck
import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  Modal,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
  Image,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { requestMediaLibraryPermissionWithSettings } from '@/utils/permissions';
import { compressImage } from '@/utils/mediaUtils';
import { updateProperty, uploadPropertyImage, PROPERTY_STATUSES } from '@/services/settingsService';
import { resolveStorageUrl } from '@/lib/storageUrl';

interface Props {
  property: any;
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

export default function EditPropertyModal({ property, isOpen, onClose, onSuccess }: Props) {
  const [name, setName] = useState(property?.name || '');
  const [status, setStatus] = useState(property?.status || 'active');
  const [imageUrl, setImageUrl] = useState(property?.image_url || '');
  const [isUploading, setIsUploading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');

  // Refresh if property changes
  React.useEffect(() => {
    if (isOpen && property) {
      setName(property.name || '');
      setStatus(property.status || 'active');
      setImageUrl(property.image_url || '');
      setError('');
    }
  }, [isOpen, property]);

  // Web EditPropertyModal: pick a photo, upload it (POST /api/properties/upload-image), keep the URL
  const handlePickImage = async () => {
    const granted = await requestMediaLibraryPermissionWithSettings();
    if (!granted) return;
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 });
    if (result.canceled || !result.assets?.[0]?.uri) return;

    setIsUploading(true);
    setError('');
    try {
      const uri = await compressImage(result.assets[0].uri);
      const url = await uploadPropertyImage(uri, { propertyId: property.id });
      setImageUrl(url);
    } catch (err: any) {
      console.error('Property image upload error:', err);
      setError('Failed to upload image.');
    } finally {
      setIsUploading(false);
    }
  };

  const handleSubmit = async () => {
    setError('');
    if (!name.trim()) { setError('Property name is required.'); return; }
    setIsSubmitting(true);

    try {
      // Same body as web: { name, status, image_url }
      await updateProperty(property.id, {
        name: name.trim(),
        status,
        image_url: imageUrl || null,
      });
      onSuccess();
      onClose();
    } catch (err: any) {
      setError(err.message || 'Failed to update property.');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!property) return null;

  return (
    <Modal visible={isOpen} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.modal}>
          <ScrollView showsVerticalScrollIndicator={false}>
            {/* Header */}
            <View style={styles.header}>
              <View style={styles.headerLeft}>
                <View style={styles.headerIcon}>
                  <Ionicons name="create-outline" size={24} color="#708F96" />
                </View>
                <View>
                  <Text style={styles.headerTitle}>Edit Property</Text>
                  <Text style={styles.headerSub}>Update property details</Text>
                </View>
              </View>
              <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
                <Ionicons name="close" size={20} color="#94A3B8" />
              </TouchableOpacity>
            </View>

            {/* Name */}
            <View style={styles.field}>
              <Text style={styles.label}>Property Name *</Text>
              <TextInput style={styles.input} value={name} onChangeText={setName} placeholder="e.g., SS Plaza Tower A" placeholderTextColor="#94A3B8" />
            </View>

            {/* Status picker */}
            <View style={styles.field}>
              <Text style={styles.label}>Status</Text>
              <View style={styles.chipRow}>
                {PROPERTY_STATUSES.map(s => (
                  <TouchableOpacity key={s} style={[styles.chip, status === s && styles.chipActive]} onPress={() => setStatus(s)}>
                    <Text style={[styles.chipText, status === s && styles.chipTextActive]}>{s}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>

            {/* Photo */}
            <View style={styles.field}>
              <Text style={styles.label}>Property Photo</Text>
              <View style={styles.photoBox}>
                {isUploading ? (
                  <View style={{ alignItems: 'center', gap: 6 }}>
                    <ActivityIndicator color="#708F96" />
                    <Text style={styles.photoHint}>Uploading photo...</Text>
                  </View>
                ) : imageUrl ? (
                  <>
                    <Image resizeMethod="resize" source={{ uri: resolveStorageUrl(imageUrl) }} style={styles.photo} resizeMode="cover" />
                    <TouchableOpacity style={styles.photoRemove} onPress={() => setImageUrl('')}>
                      <Ionicons name="close" size={14} color="#FFF" />
                    </TouchableOpacity>
                  </>
                ) : (
                  <TouchableOpacity style={{ alignItems: 'center', gap: 6 }} onPress={handlePickImage}>
                    <Ionicons name="image-outline" size={26} color="#94A3B8" />
                    <Text style={styles.photoHint}>Tap to upload a photo</Text>
                  </TouchableOpacity>
                )}
              </View>
              {!!imageUrl && !isUploading && (
                <TouchableOpacity onPress={handlePickImage} style={{ marginTop: 8 }}>
                  <Text style={styles.photoChange}>Change photo</Text>
                </TouchableOpacity>
              )}
            </View>

            {/* Error */}
            {error !== '' && (
              <View style={styles.errorBox}><Text style={styles.errorText}>{error}</Text></View>
            )}

            {/* Buttons */}
            <View style={styles.buttonRow}>
              <TouchableOpacity style={styles.cancelBtn} onPress={onClose}>
                <Text style={styles.cancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.submitBtn, (isSubmitting || isUploading) && { opacity: 0.5 }]} onPress={handleSubmit} disabled={isSubmitting || isUploading}>
                {isSubmitting ? <ActivityIndicator size="small" color="#FFF" /> : (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Ionicons name="save-outline" size={18} color="#FFF" />
                    <Text style={styles.submitText}>Save Changes</Text>
                  </View>
                )}
              </TouchableOpacity>
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', padding: 16 },
  modal: { backgroundColor: '#FFF', borderRadius: 24, padding: 24, maxHeight: '90%' },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 24 },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1 },
  headerIcon: { width: 48, height: 48, borderRadius: 16, backgroundColor: 'rgba(112,143,150,0.12)', justifyContent: 'center', alignItems: 'center' },
  headerTitle: { fontFamily: 'Poppins-SemiBold', fontSize: 20, color: '#1A2332' },
  headerSub: { fontFamily: 'Urbanist-Regular', fontSize: 13, color: '#94A3B8' },
  closeBtn: { padding: 8, borderRadius: 8 },
  field: { marginBottom: 16 },
  label: { fontFamily: 'Urbanist-Bold', fontSize: 10, color: '#475569', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 6 },
  input: { height: 48, borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0', paddingHorizontal: 16, fontFamily: 'Urbanist-Medium', fontSize: 14, color: '#1A2332' },
  chipRow: { flexDirection: 'row', gap: 8, paddingVertical: 4 },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 16, backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0' },
  chipActive: { backgroundColor: '#4F6E75', borderColor: '#4F6E75' },
  chipText: { fontFamily: 'Urbanist-SemiBold', fontSize: 13, color: '#64748B', textTransform: 'capitalize' },
  chipTextActive: { color: '#FFF' },
  photoBox: { height: 144, borderRadius: 16, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#F8FAFC', overflow: 'hidden', justifyContent: 'center', alignItems: 'center' },
  photo: { width: '100%', height: '100%' },
  photoRemove: { position: 'absolute', top: 8, right: 8, width: 24, height: 24, borderRadius: 12, backgroundColor: '#F43F5E', justifyContent: 'center', alignItems: 'center' },
  photoHint: { fontFamily: 'Urbanist-Bold', fontSize: 11, color: '#94A3B8', textTransform: 'uppercase' },
  photoChange: { fontFamily: 'Urbanist-Bold', fontSize: 13, color: '#708F96' },
  errorBox: { backgroundColor: 'rgba(239,68,68,0.08)', borderWidth: 1, borderColor: 'rgba(239,68,68,0.2)', borderRadius: 12, padding: 12, marginBottom: 16 },
  errorText: { fontFamily: 'Urbanist-Bold', fontSize: 13, color: '#EF4444' },
  buttonRow: { flexDirection: 'row', gap: 12, marginTop: 8 },
  cancelBtn: { flex: 1, height: 48, borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0', justifyContent: 'center', alignItems: 'center' },
  cancelText: { fontFamily: 'Urbanist-Bold', fontSize: 14, color: '#475569' },
  submitBtn: { flex: 1, height: 48, borderRadius: 12, backgroundColor: '#4F6E75', justifyContent: 'center', alignItems: 'center' },
  submitText: { fontFamily: 'Urbanist-Bold', fontSize: 14, color: '#FFF' },
});
