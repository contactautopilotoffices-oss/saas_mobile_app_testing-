import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { pauseTicketSLA } from "@/lib/ticketing/slaPauseService";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { canManageOrganization, canManageProperty, getUserProfile } from "@/lib/authorization";
import { createPriceVisibilityChecker } from "@/lib/procurement";
import { afterMaterialRequestAssigned, afterMaterialRequestCreated } from "../_lib/notifications";
import { canActOnComparative, getComparativeActor, type ComparativeActor } from "../_lib/comparatives";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HO_ROLES = ["org_super_admin", "master_admin", "procurement"];
// Optional paging (limit / offset). Without `limit` the list is capped at PostgREST's max-rows
// (1000), which is what the unbounded select already returned, so existing callers that expect
// the whole list (procurement screen stats, ticket detail, HO overview) see the same rows.
const MAX_PAGE_SIZE = 1000;

function parsePaging(searchParams: URLSearchParams): { from: number; to: number } {
  const rawLimit = parseInt(searchParams.get("limit") ?? "", 10);
  const rawOffset = parseInt(searchParams.get("offset") ?? "", 10);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, MAX_PAGE_SIZE) : MAX_PAGE_SIZE;
  const offset = Number.isFinite(rawOffset) && rawOffset > 0 ? rawOffset : 0;
  return { from: offset, to: offset + limit - 1 };
}

/**
 * Scope for a list without a property (web GET's HO path): HO users (org_super_admin /
 * master_admin / procurement org role, or a master-admin profile for the requested org) see
 * their organisations; everyone else sees the properties they are a member of.
 */
async function getOrgScope(userId: string, organizationId: string | null) {
  const admin = createAdminClient();
  const [profile, { data: orgMemberships }] = await Promise.all([
    getUserProfile(userId),
    admin
      .from("organization_memberships")
      .select("organization_id, role")
      .eq("user_id", userId)
      .or("is_active.eq.true,is_active.is.null"),
  ]);

  let hoOrgIds = (orgMemberships ?? [])
    .filter((m: any) => HO_ROLES.includes(String(m.role || "").toLowerCase()))
    .map((m: any) => String(m.organization_id));
  if (profile?.is_master_admin && organizationId) hoOrgIds.push(organizationId);
  if (organizationId) hoOrgIds = hoOrgIds.filter((id) => id === organizationId);
  if (hoOrgIds.length > 0) return { organizationIds: Array.from(new Set(hoOrgIds)), propertyIds: null as string[] | null };

  const { data: propertyMemberships } = await admin
    .from("property_memberships")
    .select("property_id")
    .eq("user_id", userId)
    .or("is_active.eq.true,is_active.is.null");
  return {
    organizationIds: [] as string[],
    propertyIds: (propertyMemberships ?? []).map((m: any) => String(m.property_id)),
  };
}

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = auth.user.id;

    const searchParams = request.nextUrl.searchParams;
    const organizationId = searchParams.get("organizationId");
    const propertyId = searchParams.get("propertyId");

    const ticketId = searchParams.get("ticketId");
    const approverId = searchParams.get("approverId");
    const floorNumber = searchParams.get("floorNumber") ?? searchParams.get("floor_number") ?? searchParams.get("floor");

    // Web returns [] for malformed ids rather than erroring.
    const hasProperty = !!propertyId && propertyId !== "undefined" && propertyId !== "null" && propertyId !== "all";
    if ((hasProperty && !UUID_RE.test(propertyId!)) || (organizationId && !UUID_RE.test(organizationId)) || (ticketId && !UUID_RE.test(ticketId))) {
      return NextResponse.json([]);
    }

    let scope: { organizationIds: string[]; propertyIds: string[] | null } | null = null;
    if (hasProperty) {
      const access = await getPropertyAccess(userId, propertyId!);
      if (!access.authorized) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
    } else {
      // Org / HO path (web GET without propertyId).
      scope = await getOrgScope(userId, organizationId);
      if (scope.organizationIds.length === 0 && !scope.propertyIds?.length) return NextResponse.json([]);
    }

    const admin = createAdminClient();
    let query = admin
      .from("material_requests")
      .select(
        `
        *,
        ticket:tickets!inner(ticket_number, title, floor_number, description),
        property:properties(id, name),
        line_items:material_request_items(*),
        comparatives:material_request_comparatives(*, created_by_user:users!material_request_comparatives_created_by_fkey(full_name), action_by_user:users!material_request_comparatives_action_by_fkey(full_name)),
        requester:users!material_requests_requested_by_fkey(full_name),
        assignee:users!material_requests_assignee_uid_fkey(full_name)
        `
      )
      .order("created_at", { ascending: false })
      // Tie-breaker so limit/offset pages are stable.
      .order("id", { ascending: true });

    if (organizationId) query = query.eq("organization_id", organizationId);
    if (hasProperty) query = query.eq("property_id", propertyId!);
    else if (scope && scope.organizationIds.length > 0) query = query.in("organization_id", scope.organizationIds);
    else if (scope?.propertyIds?.length) query = query.in("property_id", scope.propertyIds);
    if (ticketId) query = query.eq("ticket_id", ticketId);
    if (approverId) {
      // Requests can name several approvers (target_approver_ids[]), as web notifications do.
      query = query.or(
        `assignee_uid.eq.${approverId},target_approver_id.eq.${approverId},target_approver_ids.cs.{${approverId}}`
      );
    }
    if (floorNumber && floorNumber !== "all") {
      if (floorNumber === "unspecified") {
        query = query.or('floor_number.is.null,floor_number.eq.""', { foreignTable: "tickets" });
      } else {
        query = query.eq("tickets.floor_number", floorNumber);
      }
    }

    const { from, to } = parsePaging(searchParams);
    const { data, error } = await query.range(from, to);
    if (error) {
      console.error("[saas-mobile-server] procurement requests GET error:", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    // Hydrate approver_user for comparatives and delivered_by_user (web GET does the same).
    const rows: any[] = data ?? [];
    const allComps = rows.flatMap((r) => r.comparatives || []);
    const lookupIds = Array.from(
      new Set([
        ...allComps.map((c: any) => c.approver_uid).filter(Boolean),
        ...rows.map((r) => r.delivered_by).filter(Boolean),
      ])
    );
    if (lookupIds.length > 0) {
      const { data: lookupUsers } = await admin.from("users").select("id, full_name, email").in("id", lookupIds);
      const userMap = new Map((lookupUsers ?? []).map((u: any) => [u.id, u]));
      allComps.forEach((c: any) => {
        if (c.approver_uid) c.approver_user = userMap.get(c.approver_uid) || null;
      });
      rows.forEach((r) => {
        if (r.delivered_by) {
          const u: any = userMap.get(r.delivered_by);
          r.delivered_by_user = u ? { id: u.id, full_name: u.full_name } : null;
        }
      });
    }

    // can_act: may this caller approve / negotiate the comparative (same rule as the
    // comparatives PATCH), so the app only offers the action where the server allows it.
    const actorCache = new Map<string, Promise<ComparativeActor>>();
    const actorFor = (orgId: string | null, propId: string | null) => {
      const key = `${orgId}:${propId}`;
      if (!actorCache.has(key)) actorCache.set(key, getComparativeActor(userId, orgId, propId));
      return actorCache.get(key)!;
    };

    // Price visibility: same rule as canUserSeePrices, but its reads run once per request
    // (per organization) instead of 2-3 queries for every row.
    const canSeePrices = createPriceVisibilityChecker(userId);

    const formatted = await Promise.all(
      rows.map(async (item: any) => {
        const items = [...(Array.isArray(item.items) ? item.items : []), ...(item.line_items ?? [])];
        const showPrices = item.organization_id
          ? await canSeePrices(item.organization_id, item.property_id ?? undefined)
          : false;

        const maskedItems = items.map((entry: any) =>
          showPrices
            ? entry
            : {
                ...entry,
                unit_price: null,
                total_price: null,
                estimated_cost: null,
              }
        );

        const actor = await actorFor(item.organization_id ?? null, item.property_id ?? null);
        const comparatives = (item.comparatives ?? []).map((c: any) => ({
          ...c,
          can_act: c.status === "pending_approval" && canActOnComparative(userId, c, actor),
        }));

        // line_items is merged into items above; never return it unmasked.
        const { line_items: _lineItems, ...rest } = item;
        return {
          ...rest,
          comparatives,
          items: maskedItems,
          total_amount: showPrices ? item.total_amount : null,
          total_estimated_cost: showPrices ? item.total_estimated_cost : null,
        };
      })
    );

    return NextResponse.json(formatted);
  } catch (error) {
    console.error("[saas-mobile-server] procurement requests GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = auth.user.id;

    const body = await request.json();
    const {
      ticket_id,
      property_id,
      organization_id,
      budget_type,
      assignee_uid,
      has_custom_items,
      items,
    } = body;

    if (!ticket_id || !property_id || !organization_id || !Array.isArray(items) || items.length === 0) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
    }

    const access = await getPropertyAccess(userId, property_id);
    if (!access.authorized) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const admin = createAdminClient();
    const totalAmount = items.reduce((sum: number, item: any) => {
      const unitPrice = Number(item.unit_price ?? 0);
      const quantity = Number(item.quantity ?? 0);
      return sum + unitPrice * quantity;
    }, 0);

    const { data: materialRequest, error: requestError } = await admin
      .from("material_requests")
      .insert({
        ticket_id,
        property_id,
        organization_id,
        requested_by: userId,
        assignee_uid: assignee_uid ?? null,
        budget_type: budget_type ?? null,
        has_custom_items: !!has_custom_items,
        total_amount: totalAmount,
        status: "pending_quotation",
      })
      .select("*")
      .single();

    if (requestError || !materialRequest) {
      console.error("[saas-mobile-server] procurement requests POST create error:", requestError);
      return NextResponse.json({ error: requestError?.message ?? "Failed to create request" }, { status: 500 });
    }

    const lineItems = items.map((item: any) => {
      const unitPrice = Number(item.unit_price ?? 0);
      const quantity = Number(item.quantity ?? 0);
      return {
        request_id: materialRequest.id,
        organization_id,
        catalog_item_id: item.catalog_item_id ?? null,
        name: item.name,
        quantity,
        unit_price: unitPrice,
        total_price: unitPrice * quantity,
        photo_url: item.photo_url ?? null,
        description: item.description ?? item.notes ?? null,
        links: item.links ?? null,
        // No `unit`: material_request_items has no unit column in web's migrations
        // (20260428_procurement_system_v2, 20260511_enhance_procurement_items) and web never writes one.
      };
    });

    if (lineItems.length > 0) {
      const { error: lineItemsError } = await admin.from("material_request_items").insert(lineItems);
      if (lineItemsError) {
        console.error("[saas-mobile-server] procurement requests POST items error:", lineItemsError);
        return NextResponse.json({ error: "Failed to create request items" }, { status: 500 });
      }
    }

    // Supabase builders only run when awaited; a bare `void builder` never sent these.
    const { error: commentError } = await admin.from("ticket_comments").insert({
      ticket_id,
      user_id: userId,
      comment: `Material requested: ${lineItems.length} items sent to procurement for quotation.`,
      is_internal: false,
    });

    if (commentError) console.error("[saas-mobile-server] procurement request comment failed:", commentError.message);

    const { error: activityError } = await admin.from("ticket_activity_log").insert({
      ticket_id,
      user_id: userId,
      action: "procurement_requested",
      new_value: `Requested ${lineItems.length} materials`,
    });
    if (activityError) console.error("[saas-mobile-server] procurement request activity log failed:", activityError.message);

    // Push + in-app to the same people as web NotificationService.afterMaterialRequestCreated:
    // assignee, target approver(s), property admins/procurement and org procurement.
    // Awaited so it is not cut off when the response ends; it never throws.
    await afterMaterialRequestCreated(materialRequest.id);

    // The app raises ticket material requests here; pause the ticket SLA while waiting for materials, as web does in
    // its ticket material flow (web 5b5b14ef, saas_one app/api/tickets/[id]/materials/route.ts POST step 6).
    if (ticket_id) {
      const itemsSummary = items.map((i: any) => i.name).filter(Boolean).slice(0, 2).join(", ");
      await pauseTicketSLA(admin, ticket_id, `Material Requested: ${itemsSummary || "Parts required"}`, userId);
    }

    return NextResponse.json(materialRequest, { status: 201 });
  } catch (error) {
    console.error("[saas-mobile-server] procurement requests POST error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = auth.user.id;

    const body = await request.json();
    const { requestId, assignee_uid } = body;

    if (!requestId || !assignee_uid) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
    }

    const admin = createAdminClient();
    const { data: current, error: fetchError } = await admin
      .from("material_requests")
      .select("id, property_id, organization_id")
      .eq("id", requestId)
      .maybeSingle();

    if (fetchError || !current) {
      return NextResponse.json({ error: "Request not found" }, { status: 404 });
    }

    const canManage =
      (current.property_id ? await canManageProperty(userId, current.property_id) : false) ||
      (current.organization_id ? await canManageOrganization(userId, current.organization_id) : false);
    if (!canManage) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { error } = await admin
      .from("material_requests")
      .update({ assignee_uid, updated_at: new Date().toISOString() })
      .eq("id", requestId);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    // Web reassign PATCH notifies the new assignee (afterMaterialRequestAssigned).
    await afterMaterialRequestAssigned(requestId);

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[saas-mobile-server] procurement requests PATCH error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
