import type { MediaFile } from '@/components/shared/MediaCaptureModal';
import { uploadTicketMedia } from '@/utils/api/mobileApi';
import { compressImage } from '@/utils/mediaUtils';

/** Return only failed attachments so a retry can use the existing ticket. */
export async function uploadBeforeMedia(ticketId: string, files: MediaFile[]): Promise<MediaFile[]> {
  const results = await Promise.allSettled(files.map(async (file) => {
    const uri = file.type === 'image' ? await compressImage(file.uri) : file.uri;
    const result = await uploadTicketMedia(ticketId, uri, 'before', file.type);
    if (!result.success) throw new Error(result.error || 'Upload failed');
  }));
  return files.filter((_, index) => results[index].status === 'rejected');
}
