import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkOrganizationUserManager, checkPropertyUserManager } from "../_lib/managementRoles";

/**
 * GET /api/users/list?orgId=xxx | ?propertyId=yyy
 * Port of web GET /api/users/list: user-manager only (master admin, property_admin of the property,
 * or org_super_admin/ops_super_admin/admin/owner of the organization). Lists active memberships plus
 * memberships pending approval; soft-deleted users (users.deleted_at) are dropped.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const searchParams = request.nextUrl.searchParams;
    const clean = (v: string | null) => (v && v !== "undefined" && v !== "null" ? v : null);
    let orgId = clean(searchParams.get("orgId") ?? searchParams.get("organizationId"));
    // propertyId=all means the whole organisation (web 54fbcddd, app/api/users/list/route.ts).
    const rawPropertyId = clean(searchParams.get("propertyId"));
    const propertyId = !rawPropertyId || rawPropertyId === "all" ? null : rawPropertyId;

    if (!orgId && !propertyId && rawPropertyId !== "all") {
      return NextResponse.json({ error: "Missing required parameter: orgId or propertyId" }, { status: 400 });
    }

    const adminClient = createAdminClient();

    // propertyId=all without orgId: use the caller's active organisation (web 54fbcddd).
    if (!orgId && !propertyId && rawPropertyId === "all") {
      const { data: callerOrg } = await adminClient
        .from("organization_memberships")
        .select("organization_id")
        .eq("user_id", auth.user.id)
        .eq("is_active", true)
        .limit(1)
        .maybeSingle();
      if (callerOrg?.organization_id) {
        orgId = callerOrg.organization_id as string;
      } else {
        return NextResponse.json({ error: "Missing required parameter: orgId or propertyId" }, { status: 400 });
      }
    }

    // Resolve scope and check permission before any directory read.
    let resolvedOrgId: string;
    if (propertyId) {
      const scope = await checkPropertyUserManager(auth.user.id, propertyId);
      if (!scope.ok) return NextResponse.json({ error: scope.error }, { status: scope.status });
      if (orgId && orgId !== scope.organizationId) {
        return NextResponse.json({ error: "Property does not belong to the supplied organization" }, { status: 400 });
      }
      resolvedOrgId = scope.organizationId;
    } else {
      const scope = await checkOrganizationUserManager(auth.user.id, orgId!);
      if (!scope.ok) return NextResponse.json({ error: scope.error }, { status: scope.status });
      resolvedOrgId = orgId!;
    }

    function approvalState(item: { is_active?: boolean; approval_status?: string | null; user?: { is_approved?: boolean; approval_status?: string | null } }) {
      if (item.is_active === true) return { is_approved: true, approval_status: "approved" };
      const status = item.approval_status || item.user?.approval_status ||
        (item.user?.is_approved === false ? "pending" : "approved");
      return { is_approved: status === "approved", approval_status: status };
    }

    const isVisibleMembership = (item: any) => {
      if (!item?.user) return false;
      if (item.user.deleted_at) return false;
      if (item.is_active === true) return true;
      return ["pending", "pending_approval"].includes(approvalState(item).approval_status);
    };

    function fetchEmployeeProfiles() {
      return adminClient
        .from("employee_profiles")
        .select("user_id, email, designation, employee_code, department, phone")
        .eq("organization_id", resolvedOrgId)
        .then((result) => result);
    }

    async function attachEmployeeProfiles(usersList: any[], profilesRequest?: ReturnType<typeof fetchEmployeeProfiles> | null) {
      if (!usersList || usersList.length === 0) return;
      const { data: empProfiles } = await (profilesRequest ?? fetchEmployeeProfiles());
      if (empProfiles && empProfiles.length > 0) {
        const empByUserId = new Map(empProfiles.filter((ep: any) => ep.user_id).map((ep: any) => [ep.user_id, ep]));
        const empByEmail = new Map(empProfiles.filter((ep: any) => ep.email).map((ep: any) => [ep.email.toLowerCase(), ep]));
        usersList.forEach((u: any) => {
          const ep: any = empByUserId.get(u.id) || (u.email ? empByEmail.get(u.email.toLowerCase()) : null);
          if (ep) {
            u.designation = u.designation || ep.designation || null;
            u.employee_code = u.employee_code || ep.employee_code || null;
            u.department = u.department || ep.department || null;
            if (!u.phone && ep.phone) u.phone = ep.phone;
          }
        });
      }
    }

    async function attachApproverNames(usersList: any[]) {
      const approverIds = Array.from(new Set(usersList.map((u: any) => u.approved_by).filter(Boolean)));
      if (approverIds.length === 0) return;
      const { data: approvers } = await adminClient.from("users").select("id, full_name").in("id", approverIds);
      const approverMap = new Map((approvers || []).map((a: any) => [a.id, a.full_name]));
      usersList.forEach((u: any) => {
        if (u.approved_by) u.approverName = approverMap.get(u.approved_by) || "Admin";
      });
    }

    const baseUser = (item: any) => ({
      id: item.user?.id,
      full_name: item.user?.full_name || "",
      email: item.user?.email || "",
      user_photo_url: item.user?.user_photo_url,
      phone: item.user?.phone,
      is_active: item.is_active,
      joined_at: item.created_at,
      ...approvalState(item),
      approved_by: item.user?.approved_by || null,
      approved_at: item.user?.approved_at || null,
      rejection_reason: item.user?.rejection_reason || null,
      approverName: null as string | null,
    });

    // Explicit user_id embeds select the member, not audit fields such as updated_by.
    if (propertyId) {
      const { data, error } = await adminClient
        .from("property_memberships")
        .select(`
          role,
          custom_designation,
          is_active,
          approval_status,
          created_at,
          property:properties (id, name, organization_id),
          user:users!user_id (*)
        `)
        .eq("property_id", propertyId);
      if (error) throw error;

      const users = ((data || []) as any[])
        .filter(isVisibleMembership)
        .map((item: any) => ({
          ...baseUser(item),
          propertyRole: item.role,
          designation: item.custom_designation || null,
          propertyName: item.property?.name,
          propertyId: item.property?.id,
          organizationId: item.property?.organization_id,
        }) as any)
        .sort((a: any, b: any) => a.full_name.localeCompare(b.full_name));

      const userIds = users.map((u: any) => u.id).filter(Boolean);
      if (userIds.length > 0) {
        const { data: orgM } = await adminClient
          .from("organization_memberships")
          .select("user_id, role")
          .in("user_id", userIds)
          .eq("organization_id", resolvedOrgId)
          .eq("is_active", true);
        if (orgM && orgM.length > 0) {
          const orgMap = new Map(orgM.map((m: any) => [m.user_id, m.role]));
          users.forEach((u: any) => {
            if (orgMap.has(u.id)) u.orgRole = orgMap.get(u.id);
          });
        }
      }
      // Independent lookups writing different fields: run them together.
      await Promise.all([attachEmployeeProfiles(users), attachApproverNames(users)]);

      return NextResponse.json({ users, organizationId: resolvedOrgId });
    }

    const [{ data: orgUsers, error: orgError }, { data: propUsers, error: propError }] = await Promise.all([
      adminClient
        .from("organization_memberships")
        .select(`
          role,
          is_active,
          approval_status,
          created_at,
          user:users!user_id (*)
        `)
        .eq("organization_id", resolvedOrgId)
        .then((r) => r),
      adminClient
        .from("property_memberships")
        .select(`
          role,
          custom_designation,
          is_active,
          approval_status,
          created_at,
          property:properties!inner (id, name, organization_id),
          user:users!user_id (*)
        `)
        .eq("property.organization_id", resolvedOrgId)
        .then((r) => r),
    ]);
    if (orgError) throw orgError;
    if (propError) throw propError;

    const userMap = new Map<string, any>();

    ((orgUsers || []) as any[]).filter(isVisibleMembership).forEach((item: any) => {
      userMap.set(item.user.id, { ...baseUser(item), orgRole: item.role, organizationId: resolvedOrgId });
    });

    ((propUsers || []) as any[]).filter(isVisibleMembership).forEach((item: any) => {
      const existing = userMap.get(item.user.id);
      if (existing) {
        const memberApproval = approvalState(item);
        if (["pending", "pending_approval"].includes(memberApproval.approval_status)) {
          Object.assign(existing, memberApproval);
        }
        existing.propertyRole = item.role;
        existing.propertyName = item.property?.name;
        existing.propertyId = item.property?.id;
        if (item.custom_designation) existing.designation = item.custom_designation;
      } else {
        userMap.set(item.user.id, {
          ...baseUser(item),
          propertyRole: item.role,
          designation: item.custom_designation || null,
          propertyName: item.property?.name,
          propertyId: item.property?.id,
          organizationId: resolvedOrgId,
        });
      }
    });

    const users = Array.from(userMap.values()).sort((a, b) => a.full_name.localeCompare(b.full_name));
    await Promise.all([attachEmployeeProfiles(users), attachApproverNames(users)]);

    return NextResponse.json({ users });
  } catch (error: any) {
    console.error("[saas-mobile-server] users/list error:", error);
    return NextResponse.json({ error: error?.message || "Internal server error" }, { status: 500 });
  }
}
