import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, invalidateAllAccessForUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  checkOrganizationUserManager,
  checkPropertyUserManager,
  isMasterAdmin,
  isOrganizationUserManager,
} from "../_lib/managementRoles";
import {
  RESOLVER_SKILLS,
  UPDATE_ALLOWED_ROLES,
  UPDATE_ORG_LEVEL_ROLES,
  UPDATE_PROPERTY_LEVEL_ROLES,
} from "../_lib/roles";

interface UpdateRoleRequest {
  userId: string;
  newRole: string;
  propertyId?: string;
  organizationId?: string;
  skills?: string[];
  oldRole?: string;
}

/**
 * POST /api/users/update-role  { userId, newRole, propertyId?, organizationId?, skills? }
 * Port of web POST /api/users/update-role: role change (incl. property <-> organization moves and the
 * ops_super_admin all-properties case), mst_skills / resolver_stats sync, and an audit log entry.
 *
 * Permission (web relies on the dashboard only; here it is explicit, using web's user-manager rules):
 *  - master admin: any allowed role;
 *  - organization-level roles, organization-scoped changes, or a target who holds an organization-level
 *    role: active organization user manager (org_super_admin/ops_super_admin/admin/owner);
 *  - property-level roles at one property: that property's user manager (property_admin or org manager).
 * The target must be a member of the scope being changed.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = (await request.json()) as UpdateRoleRequest;
    const { userId, newRole, propertyId } = body ?? ({} as UpdateRoleRequest);
    const skills = Array.isArray(body?.skills) ? body.skills.filter((s) => typeof s === "string") : [];

    if (!userId || !newRole) {
      return NextResponse.json({ error: "Missing required fields: userId, newRole" }, { status: 400 });
    }
    if (!UPDATE_ALLOWED_ROLES.has(newRole)) {
      return NextResponse.json({ error: `Invalid role "${newRole}"` }, { status: 400 });
    }
    if (!propertyId && !body.organizationId) {
      return NextResponse.json({ error: "Must provide propertyId or organizationId" }, { status: 400 });
    }

    const adminClient = createAdminClient();
    const actorId = auth.user.id;
    const isNewRoleOrgLevel = UPDATE_ORG_LEVEL_ROLES.includes(newRole);

    // Resolve the organization; a supplied property must belong to it.
    let propertyOrgId: string | null = null;
    if (propertyId) {
      const { data: property, error } = await adminClient
        .from("properties")
        .select("organization_id")
        .eq("id", propertyId)
        .maybeSingle();
      if (error) throw error;
      if (!property) return NextResponse.json({ error: "Property not found" }, { status: 404 });
      propertyOrgId = property.organization_id as string;
      if (body.organizationId && body.organizationId !== propertyOrgId) {
        return NextResponse.json({ error: "Property does not belong to the supplied organization" }, { status: 400 });
      }
    }
    const scopeOrgId = body.organizationId || propertyOrgId;
    // Organization the role change is applied in. A property-scoped screen only sends organizationId
    // for organization-level roles, so plain property changes never touch the org membership.
    const organizationId = body.organizationId || (isNewRoleOrgLevel ? propertyOrgId : null) || undefined;

    // Target's current memberships in scope.
    const [{ data: targetOrgRows, error: orgRowsError }, { data: targetPropRows, error: propRowsError }] = await Promise.all([
      scopeOrgId
        ? adminClient.from("organization_memberships").select("role, is_active").eq("user_id", userId).eq("organization_id", scopeOrgId)
        : Promise.resolve({ data: [] as any[], error: null }),
      propertyId
        ? adminClient.from("property_memberships").select("role, is_active").eq("user_id", userId).eq("property_id", propertyId)
        : scopeOrgId
          ? adminClient.from("property_memberships").select("role, is_active, property:properties!inner(organization_id)")
            .eq("user_id", userId).eq("property.organization_id", scopeOrgId)
          : Promise.resolve({ data: [] as any[], error: null }),
    ]);
    if (orgRowsError) throw orgRowsError;
    if (propRowsError) throw propRowsError;
    if ((targetOrgRows?.length ?? 0) === 0 && (targetPropRows?.length ?? 0) === 0) {
      return NextResponse.json({ error: "User is not a member of this organization or property" }, { status: 404 });
    }
    const targetActiveOrgRole = (targetOrgRows ?? []).find((r: any) => r.is_active)?.role as string | undefined;

    if (!(await isMasterAdmin(actorId))) {
      const needsOrgManager =
        !propertyId ||
        isNewRoleOrgLevel ||
        !!body.organizationId ||
        (!!targetActiveOrgRole && (UPDATE_ORG_LEVEL_ROLES.includes(targetActiveOrgRole) || isOrganizationUserManager(targetActiveOrgRole)));
      const scope = needsOrgManager
        ? await checkOrganizationUserManager(actorId, scopeOrgId!)
        : await checkPropertyUserManager(actorId, propertyId!);
      if (!scope.ok) {
        return NextResponse.json(
          { error: needsOrgManager ? "Forbidden: only organization admins can assign or change organization-level roles" : scope.error },
          { status: scope.status }
        );
      }
    }

    // 1. Old role, active memberships first (as web).
    let oldRole = "";
    let oldRoleSource: "property" | "org" | "" = "";

    if (propertyId) {
      const { data } = await adminClient
        .from("property_memberships")
        .select("role, is_active")
        .eq("user_id", userId)
        .eq("property_id", propertyId)
        .eq("is_active", true)
        .maybeSingle();
      if (data?.role) {
        oldRole = data.role;
        oldRoleSource = "property";
      }
    }
    if (organizationId) {
      const { data } = await adminClient
        .from("organization_memberships")
        .select("role, is_active")
        .eq("user_id", userId)
        .eq("organization_id", organizationId)
        .eq("is_active", true)
        .maybeSingle();
      if (data?.role) {
        oldRole = data.role;
        oldRoleSource = "org";
      }
    }
    if (!oldRoleSource) {
      if (organizationId) {
        const { data } = await adminClient
          .from("organization_memberships")
          .select("role")
          .eq("user_id", userId)
          .eq("organization_id", organizationId)
          .maybeSingle();
        if (data?.role) {
          oldRole = data.role;
          oldRoleSource = "org";
        }
      }
      if (!oldRoleSource && propertyId) {
        const { data } = await adminClient
          .from("property_memberships")
          .select("role")
          .eq("user_id", userId)
          .eq("property_id", propertyId)
          .maybeSingle();
        if (data?.role) {
          oldRole = data.role;
          oldRoleSource = "property";
        }
      }
    }

    // 2. Cross-level moves.
    const isPromotionToOrg = isNewRoleOrgLevel && oldRoleSource === "property" && !!organizationId;
    const isDemotionToProperty = UPDATE_PROPERTY_LEVEL_ROLES.includes(newRole) && oldRoleSource === "org" && !!organizationId;

    async function upsertOrgMembership(role: string) {
      const { data: existing } = await adminClient
        .from("organization_memberships")
        .select("user_id")
        .eq("user_id", userId)
        .eq("organization_id", organizationId!)
        .maybeSingle();
      const { error } = existing
        ? await adminClient.from("organization_memberships").update({ role, is_active: true })
          .eq("user_id", userId).eq("organization_id", organizationId!)
        : await adminClient.from("organization_memberships").insert({
          user_id: userId, organization_id: organizationId!, role, is_active: true,
        });
      if (error) throw error;
    }

    // 3. Role update.
    if (newRole === "ops_super_admin" && organizationId) {
      // Org membership plus an active membership in every property of the organization (as web).
      await upsertOrgMembership("ops_super_admin");
      const { data: orgProperties } = await adminClient.from("properties").select("id").eq("organization_id", organizationId);
      if (orgProperties && orgProperties.length > 0) {
        const { error: propUpsertError } = await adminClient.from("property_memberships").upsert(
          orgProperties.map((p: { id: string }) => ({
            user_id: userId,
            property_id: p.id,
            organization_id: organizationId,
            role: "ops_super_admin",
            is_active: true,
          })),
          { onConflict: "user_id,property_id" }
        );
        if (propUpsertError) console.error("[users/update-role] ops_super_admin property memberships:", propUpsertError);
      }
    } else if (isPromotionToOrg) {
      await upsertOrgMembership(newRole);
      const { data: orgProperties } = await adminClient.from("properties").select("id").eq("organization_id", organizationId!);
      if (orgProperties && orgProperties.length > 0) {
        const { error: deactivateError } = await adminClient
          .from("property_memberships")
          .update({ is_active: false })
          .eq("user_id", userId)
          .in("property_id", orgProperties.map((p: { id: string }) => p.id));
        if (deactivateError) console.error("[users/update-role] deactivate property memberships:", deactivateError);
      }
    } else if (isDemotionToProperty) {
      let targetPropertyId = propertyId;
      if (!targetPropertyId) {
        const { data: orgProps } = await adminClient.from("properties").select("id").eq("organization_id", organizationId!);
        const orgPropIds = (orgProps ?? []).map((p: { id: string }) => p.id);
        if (orgPropIds.length > 0) {
          const { data: existingPropMemberships } = await adminClient
            .from("property_memberships")
            .select("property_id")
            .eq("user_id", userId)
            .eq("is_active", false)
            .in("property_id", orgPropIds);
          targetPropertyId = existingPropMemberships?.[0]?.property_id ?? orgPropIds[0];
        }
      }
      if (!targetPropertyId) {
        return NextResponse.json({ error: "No property found in this organization to assign the user to." }, { status: 400 });
      }

      const { data: existingPropMembership } = await adminClient
        .from("property_memberships")
        .select("user_id")
        .eq("user_id", userId)
        .eq("property_id", targetPropertyId)
        .maybeSingle();
      const { error: propError } = existingPropMembership
        ? await adminClient.from("property_memberships").update({ role: newRole, is_active: true })
          .eq("user_id", userId).eq("property_id", targetPropertyId)
        : await adminClient.from("property_memberships").insert({
          user_id: userId, property_id: targetPropertyId, organization_id: organizationId, role: newRole, is_active: true,
        });
      if (propError) throw propError;

      const { error: orgDeactivateError } = await adminClient
        .from("organization_memberships")
        .update({ is_active: false })
        .eq("user_id", userId)
        .eq("organization_id", organizationId!);
      if (orgDeactivateError) throw orgDeactivateError;
    } else if (isNewRoleOrgLevel && oldRoleSource === "org" && organizationId) {
      // Same-level organization change: the org membership decides the dashboard after sign-in.
      const { error } = await adminClient
        .from("organization_memberships")
        .update({ role: newRole, is_active: true })
        .eq("user_id", userId)
        .eq("organization_id", organizationId);
      if (error) throw error;
    } else if (propertyId) {
      const { error } = await adminClient
        .from("property_memberships")
        .update({ role: newRole })
        .eq("user_id", userId)
        .eq("property_id", propertyId);
      if (error) throw error;
    } else if (organizationId) {
      const { error } = await adminClient
        .from("organization_memberships")
        .update({ role: newRole })
        .eq("user_id", userId)
        .eq("organization_id", organizationId);
      if (error) throw error;
    }

    // 4. mst_skills / resolver_stats sync (as web).
    // Owner 2026-11-16 (web 196be13a): `soft_service_supervisor` is a resolver too, so an admin can give an existing
    // supervisor the soft-service skill and have them join the soft-service assignment pool.
    const RESOLVER_ROLES = ["mst", "staff", "soft_service_supervisor"];
    const isNewResolver = RESOLVER_ROLES.includes(newRole);
    const isOldResolver = RESOLVER_ROLES.includes(oldRole);

    if (isOldResolver && !isNewResolver) {
      if (propertyId) {
        await adminClient.from("resolver_stats").delete().eq("user_id", userId).eq("property_id", propertyId);
      } else {
        await adminClient.from("resolver_stats").delete().eq("user_id", userId);
      }
      await adminClient.from("mst_skills").delete().eq("user_id", userId);
    } else if (isNewResolver) {
      await adminClient.from("mst_skills").delete().eq("user_id", userId);

      if (skills.length > 0) {
        await adminClient.from("mst_skills").insert(skills.map((code) => ({ user_id: userId, skill_code: code })));

        if (propertyId) {
          const skillsForResolverPool = skills.filter((s) => (RESOLVER_SKILLS[newRole] ?? []).includes(s));
          await adminClient.from("resolver_stats").delete().eq("user_id", userId).eq("property_id", propertyId);

          if (skillsForResolverPool.length > 0) {
            const { data: skillGroups } = await adminClient
              .from("skill_groups")
              .select("id, code")
              .eq("is_active", true)
              .in("code", skillsForResolverPool);
            if (skillGroups && skillGroups.length > 0) {
              const { error: statsError } = await adminClient.from("resolver_stats").insert(
                skillGroups.map((sg: { id: string }) => ({
                  user_id: userId,
                  property_id: propertyId,
                  skill_group_id: sg.id,
                  current_floor: 1,
                  avg_resolution_minutes: 60,
                  total_resolved: 0,
                  is_available: true,
                }))
              );
              if (statsError) console.error("[users/update-role] resolver stats insert:", statsError);
            }
          }
        }
      }
    }

    // 5. Audit log (as web).
    const { error: auditError } = await adminClient.from("user_management_audit_logs").insert({
      action: "update_role",
      target_user_id: userId,
      admin_user_id: actorId,
      details: { oldRole, newRole, oldRoleSource, organizationId: organizationId ?? null, propertyId: propertyId ?? null },
    });
    if (auditError) console.error("[users/update-role] audit log error:", auditError);

    await invalidateAllAccessForUser(userId);
    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error("[saas-mobile-server] users/update-role error:", error);
    return NextResponse.json({ error: error?.message || "Internal server error" }, { status: 500 });
  }
}
