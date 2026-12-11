import { serverApi } from '@/lib/serverApi';
import { ApiResponse } from '@/types';
import type { Property, Organization } from '@/types';

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

function mapProperty(row: Record<string, unknown>): Property {
  return {
    id: row.id as string,
    organizationId: row.organization_id as string,
    name: row.name as string,
    type: row.type as Property['type'],
    address: row.address as string,
    city: row.city as string,
    state: row.state as string,
    zip: row.zip as string,
    phone: row.phone as string,
    email: row.email as string,
    status: (row.status ?? 'active') as Property['status'],
    totalUnits: (row.total_units ?? 0) as number,
    occupiedUnits: (row.occupied_units ?? 0) as number,
    amenities: (row.amenities ?? []) as string[],
    code: row.code as string,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
}

function ok<T>(data: T): ApiResponse<T> {
  return { data, error: null };
}

function err<T>(error: string): ApiResponse<T> {
  return { data: null as unknown as T, error };
}

// ---------------------------------------------------------------------------
// Property Service — routes through saas_mobile_server (generic proxy)
// ---------------------------------------------------------------------------

export const propertyService = {
  // List properties the current user has access to
  async getProperties(filters?: { search?: string; organizationId?: string; status?: string }): Promise<ApiResponse<Property[]>> {
    try {
      // Get user's property memberships via server
      const memRes = await serverApi.query<{ property_id: string }[]>({
        table: 'property_memberships',
        action: 'select',
        select: 'property_id',
        filters: [{ op: 'is', column: 'is_active', value: true }],
      });
      if (memRes.error) throw new Error(memRes.error.message);

      const propertyIds = (memRes.data ?? []).map((m) => m.property_id);
      if (propertyIds.length === 0) return ok([]);

      const queryFilters: any[] = [{ op: 'in', column: 'id', values: propertyIds }];
      if (filters?.organizationId) queryFilters.push({ op: 'eq', column: 'organization_id', value: filters.organizationId });
      if (filters?.status) queryFilters.push({ op: 'eq', column: 'status', value: filters.status });

      const res = await serverApi.query<any[]>({
        table: 'properties',
        action: 'select',
        select: 'id, organization_id, name, type, address, city, state, zip, phone, email, status, total_units, occupied_units, amenities, code, created_at, updated_at',
        filters: queryFilters,
        orders: [{ column: 'name', ascending: true }],
      });
      if (res.error) throw new Error(res.error.message);

      let rows = res.data ?? [];
      if (filters?.search) {
        const term = filters.search.toLowerCase();
        rows = rows.filter((r) => (r.name as string).toLowerCase().includes(term));
      }
      return ok(rows.map(mapProperty));
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : 'Failed to fetch properties');
    }
  },

  // Get a single property by ID
  async getProperty(id: string): Promise<ApiResponse<Property>> {
    try {
      const res = await serverApi.query<any>({
        table: 'properties',
        action: 'select',
        select: 'id, organization_id, name, type, address, city, state, zip, phone, email, status, total_units, occupied_units, amenities, code, created_at, updated_at',
        filters: [{ op: 'eq', column: 'id', value: id }],
        single: true,
      });
      if (res.error) throw new Error(res.error.message);
      return ok(mapProperty(res.data as Record<string, unknown>));
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : 'Failed to fetch property');
    }
  },

  // Get enabled modules/features for a property from the parent organization
  async getPropertyFeatures(propertyId: string): Promise<ApiResponse<{ module: string; enabled: boolean }[]>> {
    try {
      const propRes = await serverApi.query<any>({
        table: 'properties',
        action: 'select',
        select: 'organization_id',
        filters: [{ op: 'eq', column: 'id', value: propertyId }],
        single: true,
      });
      if (propRes.error) throw new Error(propRes.error.message);

      const orgRes = await serverApi.query<any>({
        table: 'organizations',
        action: 'select',
        select: 'available_modules',
        filters: [{ op: 'eq', column: 'id', value: propRes.data?.organization_id }],
        single: true,
      });
      if (orgRes.error) throw new Error(orgRes.error.message);

      const modules: { module: string; enabled: boolean }[] = ((orgRes.data?.available_modules ?? []) as string[]).map((m: string) => ({ module: m, enabled: true }));
      return ok(modules);
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : 'Failed to fetch property features');
    }
  },

};
