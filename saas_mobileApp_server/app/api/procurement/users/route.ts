import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";

export async function GET(request: NextRequest) {
    try {
        const auth = await getAuthenticatedUser(request);
        if (auth.response || !auth.user) return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });

        const { searchParams } = new URL(request.url);
        const propertyId = searchParams.get('propertyId');
        let organizationId = searchParams.get('organizationId');

        const adminSupabase = createAdminClient();

        if (propertyId) {
            const access = await getPropertyAccess(auth.user.id, propertyId);
            if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
            if (!organizationId) {
                const { data: prop } = await adminSupabase
                    .from('properties')
                    .select('organization_id')
                    .eq('id', propertyId)
                    .maybeSingle();
                organizationId = prop?.organization_id ?? null;
            }
        }

        const userMap = new Map<string, any>();
        const addUser = (m: any) => {
            if (m.user && !userMap.has(m.user_id)) {
                const u = m.user;
                userMap.set(m.user_id, {
                    id: u.id,
                    full_name: u.full_name,
                    email: u.email,
                    user_photo_url: u.user_photo_url,
                    role: m.role,
                });
            }
        };

        // 1. Property-level procurement users (web procurement/users lists these first).
        // Web reads them across every property; here they are limited to the organization's
        // properties (or the given property when no organization is known).
        let propertyIds: string[] | null = null;
        if (organizationId) {
            const { data: orgProps } = await adminSupabase
                .from('properties')
                .select('id')
                .eq('organization_id', organizationId);
            propertyIds = (orgProps ?? []).map((p: any) => p.id);
        } else if (propertyId) {
            propertyIds = [propertyId];
        }
        if (propertyIds && propertyIds.length > 0) {
            const { data: propMemberships, error: propError } = await adminSupabase
                .from('property_memberships')
                .select(`
                    user_id,
                    user:users!user_id(id, full_name, email, user_photo_url),
                    role
                `)
                .eq('role', 'procurement')
                .eq('is_active', true)
                .in('property_id', propertyIds);
            if (propError) {
                console.error('Error fetching property procurement users:', propError);
                return NextResponse.json({ error: 'Database error' }, { status: 500 });
            }
            (propMemberships ?? []).forEach(addUser);
        }

        // Build query for organization_memberships with procurement role only
        let query = adminSupabase
            .from('organization_memberships')
            .select(`
                user_id,
                organization_id,
                user:users!user_id(id, full_name, email, user_photo_url),
                role
            `)
            .eq('role', 'procurement')
            .eq('is_active', true);

        // Filter by organization if provided
        if (organizationId) {
            query = query.eq('organization_id', organizationId);
        }

        const { data: orgMemberships, error: orgError } = await query;

        if (orgError) {
            console.error('Error fetching procurement users:', orgError);
            return NextResponse.json({ error: 'Database error' }, { status: 500 });
        }

        // 2. Organization-level procurement users
        (orgMemberships ?? []).forEach(addUser);

        return NextResponse.json(Array.from(userMap.values()));
    } catch (error) {
        console.error('[Procurement Users GET] API Error:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}
