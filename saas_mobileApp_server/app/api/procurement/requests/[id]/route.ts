import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { checkAndResumeTicketSLA } from "@/lib/ticketing/slaPauseService";
import {
  canManageOrganization,
  canManageProperty,
  getOrganizationRole,
  getPropertyRole,
  getUserProfile,
} from "@/lib/authorization";
import { canUserSeePrices } from "@/lib/procurement";
import {
  afterMaterialRequestAcknowledged,
  afterMaterialRequestEscalated,
  afterMaterialRequestQuoted,
  afterMaterialRequestStatusChanged,
} from "../../_lib/notifications";

/** Roles web treats as procurement (role contains "procurement", plus the purchase roles). */
function isProcurementRole(role: string | null | undefined): boolean {
  const r = String(role || "").toLowerCase();
  return r.includes("procurement") || r === "purchase_manager" || r === "purchase_executive";
}

/** Statuses that need the order desk (procurement / assignee / admin), as on web's request list. */
const ORDER_DESK_STATUSES = new Set(["quoted", "ordered"]);
/**
 * Site team that may confirm receipt ("Mark as Received"): the role list of web's
 * ProcurementRequestList canMarkDelivered gate, which the mobile procurement screen mirrors.
 */
const SITE_TEAM_DELIVERY_ROLES = new Set(["org_super_admin", "master_admin", "org_admin", "property_admin", "staff", "mst"]);

/** Decisions that stay with property / org managers. */
const DECISION_STATUSES = new Set(["approved", "rejected", "escalated"]);

/**
 * PATCH /api/procurement/requests/[id] — port of web PATCH (requests/[id]/route.ts).
 *
 * Body (all optional, like web): status, action ('acknowledge'), quoted_price,
 * quotation_file_url, notes, vendor_name, vendor_contact, vendor_email, vendor_address,
 * delivery_photos, items[] (replaces the line items and recomputes total_amount).
 *
 * Web only checks that the caller is signed in. Mobile also checks who may do what:
 * - acknowledge / quotation / items / vendor fields / quoted / ordered: procurement users
 *   (org or property role), the request's assignee (with property access), or managers;
 * - approved / rejected / escalated and any other status: property / org managers;
 * - delivered: managers, procurement users, the requester (web ticket page rule), or the site
 *   team (web canMarkDelivered roles: staff, mst, property_admin, org admins) with property access.
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = auth.user.id;

    const body = await request.json().catch(() => ({}));
    const {
      status,
      action,
      quoted_price,
      quotation_file_url,
      notes,
      vendor_name,
      vendor_contact,
      vendor_email,
      vendor_address,
      delivery_photos,
      items,
    } = body ?? {};

    const isAcknowledge = action === "acknowledge";
    if (!status && !isAcknowledge) return NextResponse.json({ error: "Missing status" }, { status: 400 });

    const admin = createAdminClient();
    const { data: current, error: fetchError } = await admin
      .from("material_requests")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (fetchError || !current) return NextResponse.json({ error: "Request not found" }, { status: 404 });

    const [canManageProp, canManageOrg, propRole, orgRole, access] = await Promise.all([
      current.property_id ? canManageProperty(userId, current.property_id) : Promise.resolve(false),
      current.organization_id ? canManageOrganization(userId, current.organization_id) : Promise.resolve(false),
      current.property_id ? getPropertyRole(userId, current.property_id) : Promise.resolve(null),
      current.organization_id ? getOrganizationRole(userId, current.organization_id) : Promise.resolve(null),
      current.property_id ? getPropertyAccess(userId, current.property_id) : Promise.resolve({ authorized: false as const }),
    ]);
    const canManage = canManageProp || canManageOrg;
    const isProcurementUser = isProcurementRole(propRole) || isProcurementRole(orgRole);
    const isAssignee = !!current.assignee_uid && current.assignee_uid === userId && access.authorized;
    const isOrderDesk = canManage || isProcurementUser || isAssignee;

    const touchesQuotation =
      isAcknowledge ||
      Array.isArray(items) ||
      [quoted_price, quotation_file_url, vendor_name, vendor_contact, vendor_email, vendor_address].some(
        (v) => v !== undefined
      );

    let allowed: boolean;
    if (status === "delivered") {
      const isSiteTeam =
        access.authorized &&
        [propRole, orgRole].some((r) => !!r && SITE_TEAM_DELIVERY_ROLES.has(String(r).toLowerCase()));
      allowed = canManage || isProcurementUser || current.requested_by === userId || isSiteTeam;
    } else if (status && DECISION_STATUSES.has(status)) {
      allowed = canManage;
    } else if (!status || ORDER_DESK_STATUSES.has(status)) {
      allowed = isOrderDesk;
    } else {
      allowed = canManage;
    }
    if (allowed && touchesQuotation && !isOrderDesk) allowed = false;
    if (!allowed) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const now = new Date().toISOString();
    const patch: Record<string, unknown> = { updated_at: now };
    if (status) patch.status = status;
    if (quoted_price !== undefined) patch.quoted_price = quoted_price;
    if (quotation_file_url !== undefined) patch.quotation_file_url = quotation_file_url;
    if (notes !== undefined) patch.notes = notes;
    if (vendor_name !== undefined) patch.vendor_name = vendor_name;
    if (vendor_contact !== undefined) patch.vendor_contact = vendor_contact;
    if (vendor_email !== undefined) patch.vendor_email = vendor_email;
    if (vendor_address !== undefined) patch.vendor_address = vendor_address;
    if (Array.isArray(delivery_photos)) patch.delivery_photos = delivery_photos;

    if (status === "ordered") {
      patch.ordered_at = now;
    } else if (status === "delivered") {
      patch.delivered_at = now;
      patch.delivered_by = userId;
    } else if (status === "approved") {
      patch.approved_by = userId;
      patch.approved_at = now;
    } else if (status === "rejected") {
      patch.rejected_by = userId;
      patch.rejected_at = now;
    } else if (status === "escalated") {
      patch.escalated_by = userId;
      patch.escalated_at = now;
    }
    if (isAcknowledge) patch.procurement_viewed_at = now;

    // Quotation items replace the existing line items; the total is recomputed (web).
    if (Array.isArray(items)) {
      const lineItems = items.map((item: any) => {
        const unitPrice = parseFloat(item.unit_price) || 0;
        const qty = parseFloat(item.quantity) || 1;
        return {
          request_id: id,
          organization_id: current.organization_id,
          catalog_item_id: item.catalog_item_id || null,
          name: String(item.name ?? ""),
          quantity: qty,
          unit_price: unitPrice,
          total_price: unitPrice * qty,
          photo_url: item.photo_url || null,
          description: item.description || null,
          links: item.links || null,
        };
      });
      if (lineItems.some((li) => !li.name.trim())) {
        return NextResponse.json({ error: "All items must have a name" }, { status: 400 });
      }

      const { error: deleteError } = await admin.from("material_request_items").delete().eq("request_id", id);
      if (deleteError) {
        console.error("[saas-mobile-server] quotation items delete error:", deleteError);
        return NextResponse.json({ error: "Failed to save quotation items" }, { status: 500 });
      }
      if (lineItems.length > 0) {
        const { error: insertError } = await admin.from("material_request_items").insert(lineItems);
        if (insertError) {
          console.error("[saas-mobile-server] quotation items insert error:", insertError);
          return NextResponse.json({ error: "Failed to save quotation items" }, { status: 500 });
        }
      }
      patch.total_amount = lineItems.reduce((acc, li) => acc + li.total_price, 0);
    }

    const { data, error } = await admin.from("material_requests").update(patch).eq("id", id).select("*").single();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    // Trace log on the parent ticket, same action / text as web.
    if (current.ticket_id) {
      const { error: logError } = await admin.from("ticket_activity_log").insert({
        ticket_id: current.ticket_id,
        user_id: userId,
        action: isAcknowledge ? "procurement_acknowledged" : `procurement_${status}`,
        new_value: isAcknowledge
          ? "Procurement team acknowledged the request."
          : notes || `${status} the procurement request.${vendor_name ? ` Vendor: ${vendor_name}` : ""}`,
      });
      if (logError) console.error("[saas-mobile-server] procurement activity log failed:", logError);
    }

    // Budget deduction on 'ordered', exactly as web: only when a quoted_price is sent.
    if (status === "ordered" && quoted_price) {
      const { error: budgetError } = await admin.rpc("decrement_procurement_budget", {
        p_property_id: current.property_id,
        p_budget_type: current.budget_type,
        p_amount: quoted_price,
      });
      if (budgetError) console.error("[saas-mobile-server] decrement_procurement_budget error:", budgetError);
    }

    // Web 5b5b14ef (saas_one app/api/procurement/requests/[id]/route.ts step 5b): SLA auto-resume on delivery
    if (status === "delivered" && current.ticket_id) {
      await checkAndResumeTicketSLA(admin, current.ticket_id, userId);
    }

    // Notifications, same branches as web. Each helper swallows its own errors.
    if (isAcknowledge) await afterMaterialRequestAcknowledged(id);
    else if (status === "quoted") await afterMaterialRequestQuoted(id);
    else if (status === "escalated") await afterMaterialRequestEscalated(id);
    else if (status) await afterMaterialRequestStatusChanged(id, status);

    const showPrices = data?.organization_id
      ? await canUserSeePrices(userId, data.organization_id, data.property_id ?? undefined)
      : false;
    return NextResponse.json(
      showPrices ? data : { ...data, total_amount: null, total_estimated_cost: null, quoted_price: null }
    );
  } catch (error) {
    console.error("[saas-mobile-server] procurement requests PATCH error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/**
 * DELETE /api/procurement/requests/[id] — port of web DELETE: the requester, or an org
 * org_super_admin / master_admin / procurement member (or a master admin), may delete a
 * request that is not quoted / ordered / delivered. Logs to the ticket and procurement logs.
 */
export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = auth.user.id;

    const admin = createAdminClient();
    const { data: mRequest, error: fetchError } = await admin
      .from("material_requests")
      .select("status, ticket_id, requested_by, organization_id, ticket:tickets(ticket_number, organization_id)")
      .eq("id", id)
      .maybeSingle();
    if (fetchError || !mRequest) return NextResponse.json({ error: "Request not found" }, { status: 404 });

    const ticket: any = Array.isArray(mRequest.ticket) ? mRequest.ticket[0] : mRequest.ticket;
    const orgId: string | null = ticket?.organization_id ?? mRequest.organization_id ?? null;

    const [profile, orgRole] = await Promise.all([
      getUserProfile(userId),
      orgId ? getOrganizationRole(userId, orgId) : Promise.resolve(null),
    ]);
    const isAdmin =
      !!profile?.is_master_admin ||
      ["org_super_admin", "master_admin", "procurement"].includes(String(orgRole || "").toLowerCase());

    if (mRequest.requested_by !== userId && !isAdmin) {
      return NextResponse.json({ error: "You can only delete your own requests" }, { status: 403 });
    }

    if (["quoted", "ordered", "delivered"].includes(mRequest.status)) {
      return NextResponse.json(
        { error: "Cannot delete request", message: `Requests in ${mRequest.status} status cannot be deleted.` },
        { status: 400 }
      );
    }

    const { error: itemsError } = await admin.from("material_request_items").delete().eq("request_id", id);
    if (itemsError) {
      console.error("[saas-mobile-server] delete request items error:", itemsError);
      return NextResponse.json({ error: "Failed to delete request items" }, { status: 500 });
    }

    const { error: deleteError } = await admin.from("material_requests").delete().eq("id", id);
    if (deleteError) {
      console.error("[saas-mobile-server] delete request error:", deleteError);
      return NextResponse.json({ error: "Failed to delete request" }, { status: 500 });
    }

    const [{ error: ticketLogError }, { error: procLogError }] = await Promise.all([
      mRequest.ticket_id
        ? admin.from("ticket_activity_log").insert({
            ticket_id: mRequest.ticket_id,
            user_id: userId,
            action: "procurement_deleted",
            new_value: "Deleted the procurement request.",
          })
        : Promise.resolve({ error: null }),
      admin.from("procurement_activity_log").insert({
        user_id: userId,
        action: "deleted",
        metadata: { ticket_number: ticket?.ticket_number, ticket_id: mRequest.ticket_id },
      }),
    ]);
    if (ticketLogError) console.error("[saas-mobile-server] delete ticket log error:", ticketLogError);
    if (procLogError) console.error("[saas-mobile-server] delete procurement log error:", procLogError);

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[saas-mobile-server] procurement requests DELETE error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
