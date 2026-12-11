/**
 * Vendor ↔ property assignments (web VendorManagement togglePropertyAssignment)
 * through the mobile server route /api/ppm/vendors/[vendorId]/properties.
 *
 * Usage:
 *   const list = await fetchVendorProperties(propertyId, vendorId);
 *   await setVendorPropertyAssigned(propertyId, vendorId, targetId, true);
 */
import { serverApi } from '@/lib/serverApi';

export interface VendorPropertyOption {
  id: string;
  name: string;
  assigned: boolean;
}

/** "Server error 403: {"error":"..."}" -> "...". */
function cleanError(message?: string): string {
  const raw = message || 'Request failed';
  const m = raw.match(/^Server error \d+:\s*([\s\S]*)$/);
  const body = m ? m[1] : raw;
  try {
    const parsed = JSON.parse(body);
    return parsed?.error || parsed?.message || body;
  } catch {
    return body;
  }
}

export async function fetchVendorProperties(propertyId: string, vendorId: string): Promise<VendorPropertyOption[]> {
  const result = await serverApi.get<{ properties: VendorPropertyOption[] }>(
    `/api/ppm/vendors/${vendorId}/properties`,
    { propertyId },
  );
  if (result.error) throw new Error(cleanError(result.error.message));
  return result.data?.properties ?? [];
}

export async function setVendorPropertyAssigned(
  propertyId: string,
  vendorId: string,
  targetPropertyId: string,
  assign: boolean,
): Promise<void> {
  const qs = `propertyId=${encodeURIComponent(propertyId)}&property_id=${encodeURIComponent(targetPropertyId)}`;
  const endpoint = `/api/ppm/vendors/${vendorId}/properties?${qs}`;
  const result = assign
    ? await serverApi.post(endpoint, { property_id: targetPropertyId })
    : await serverApi.delete(endpoint);
  if (result.error) throw new Error(cleanError(result.error.message));
}
