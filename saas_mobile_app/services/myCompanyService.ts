/**
 * The signed-in client's own company and its people (mobile server GET /api/companies/mine).
 * Read-only: the web app has no tenant view of this, only admin add/remove (saas_one app/api/companies/[id]/members).
 */
import { serverApi } from '@/lib/serverApi';

export type MyCompanyMember = {
  userId: string;
  role: string | null;
  joinedAt: string | null;
  name: string;
  email: string | null;
  phone: string | null;
  photoUrl: string | null;
  isMe: boolean;
};

export type MyCompany = {
  id: string;
  name: string;
  logoUrl: string | null;
  propertyId: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  myRole: string | null;
};

export type MyCompanyResult = { company: MyCompany | null; members: MyCompanyMember[] };

export async function getMyCompanyApi(propertyId?: string): Promise<MyCompanyResult> {
  const { data, error } = await serverApi.get<{ success?: boolean; company?: MyCompany | null; members?: MyCompanyMember[] }>(
    '/api/companies/mine',
    propertyId ? { propertyId } : undefined
  );
  if (error) throw new Error(typeof error === 'string' ? error : (error as { message?: string }).message || 'Could not load your company');
  return { company: data?.company ?? null, members: data?.members ?? [] };
}
