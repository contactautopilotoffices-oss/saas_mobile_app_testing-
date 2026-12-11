import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkPpmWriteAccess } from "@/app/api/ppm/_lib/ppmShared";
import { AMC_BUCKET, AMC_SELECT, computeAmcStatus, pickAmcFields } from "../../_lib/amcShared";

type Ctx = { params: Promise<{ id: string }> };

async function loadContract(id: string) {
  const admin = createAdminClient();
  const { data } = await admin
    .from("amc_contracts")
    .select("id, property_id, contract_end_date")
    .eq("id", id)
    .maybeSingle();
  return data as { id: string; property_id: string | null; contract_end_date: string } | null;
}

/**
 * PATCH /api/amc/contracts/[id]
 * Port of web PATCH: when contract_end_date changes and no status is given,
 * status is recalculated. Unlike web (which writes the raw body), only the
 * contract's editable fields are accepted.
 */
export async function PATCH(request: NextRequest, context: Ctx) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id } = await context.params;

    const contract = await loadContract(id);
    if (!contract) return NextResponse.json({ error: "Contract not found" }, { status: 404 });

    const denied = await checkPpmWriteAccess(auth.user.id, contract.property_id);
    if (denied) return denied;

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid body" }, { status: 400 });
    }

    const fields = pickAmcFields(body);
    if (!fields.ok) return NextResponse.json({ error: fields.error }, { status: 400 });
    const update = fields.values;

    if (update.contract_end_date && !update.status) {
      update.status = computeAmcStatus(update.contract_end_date as string);
    }
    update.updated_at = new Date().toISOString();

    const admin = createAdminClient();
    const { data, error } = await admin
      .from("amc_contracts")
      .update(update)
      .eq("id", id)
      .select(AMC_SELECT)
      .single();

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ contract: data });
  } catch (err) {
    console.error("[saas-mobile-server] amc contract PATCH error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/**
 * DELETE /api/amc/contracts/[id]
 * Port of web DELETE. Also removes the contract's stored documents
 * (best effort) before deleting the row.
 */
export async function DELETE(request: NextRequest, context: Ctx) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id } = await context.params;

    const contract = await loadContract(id);
    if (!contract) return NextResponse.json({ error: "Contract not found" }, { status: 404 });

    const denied = await checkPpmWriteAccess(auth.user.id, contract.property_id);
    if (denied) return denied;

    const admin = createAdminClient();

    // Best-effort storage cleanup of the contract's documents.
    try {
      const { data: docs } = await admin.from("amc_documents").select("file_url").eq("contract_id", id);
      const paths = ((docs || []) as any[])
        .map((d) => {
          try {
            const parts = new URL(d.file_url).pathname.split(`/${AMC_BUCKET}/`);
            return parts.length > 1 ? decodeURIComponent(parts[1]) : null;
          } catch {
            return null;
          }
        })
        .filter((p): p is string => !!p);
      if (paths.length > 0) await admin.storage.from(AMC_BUCKET).remove(paths);
    } catch {
      // Non-fatal
    }

    const { error } = await admin.from("amc_contracts").delete().eq("id", id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("[saas-mobile-server] amc contract DELETE error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
