import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkPpmWriteAccess } from "@/app/api/ppm/_lib/ppmShared";
import { AMC_BUCKET, AMC_DOC_TYPES } from "../../../_lib/amcShared";

type Ctx = { params: Promise<{ id: string }> };

const MAX_BYTES = 25 * 1024 * 1024;

async function contractPropertyId(id: string): Promise<{ found: boolean; propertyId: string | null }> {
  const admin = createAdminClient();
  const { data } = await admin.from("amc_contracts").select("property_id").eq("id", id).maybeSingle();
  return { found: !!data, propertyId: (data as any)?.property_id ?? null };
}

/**
 * POST /api/amc/contracts/[id]/documents
 * Port of web: multipart file + doc_type ('contract'|'invoice'|'renewal'|'certificate').
 * Stores the file in the amc-documents bucket and records an amc_documents row.
 */
export async function POST(request: NextRequest, context: Ctx) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id: contractId } = await context.params;

    const contract = await contractPropertyId(contractId);
    if (!contract.found) return NextResponse.json({ error: "Contract not found" }, { status: 404 });

    const denied = await checkPpmWriteAccess(auth.user.id, contract.propertyId);
    if (denied) return denied;

    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return NextResponse.json({ error: "Expected multipart/form-data with file and doc_type" }, { status: 400 });
    }
    const file = formData.get("file") as File | null;
    const docType = formData.get("doc_type") as string | null;

    if (!file || !docType) {
      return NextResponse.json({ error: "file and doc_type are required" }, { status: 400 });
    }
    if (!(AMC_DOC_TYPES as readonly string[]).includes(docType)) {
      return NextResponse.json({ error: "Invalid doc_type" }, { status: 400 });
    }
    if (file.size > MAX_BYTES) {
      return NextResponse.json({ error: "File is too large (max 25 MB)" }, { status: 400 });
    }

    const fileName = file.name || `${docType}.bin`;
    const ext = (fileName.split(".").pop() || "bin").toLowerCase().replace(/[^a-z0-9]/g, "") || "bin";
    const path = `${contractId}/${docType}_${Date.now()}.${ext}`;
    const buffer = new Uint8Array(await file.arrayBuffer());

    const admin = createAdminClient();
    const { error: uploadError } = await admin.storage
      .from(AMC_BUCKET)
      .upload(path, buffer, { contentType: file.type || "application/octet-stream", upsert: false });
    if (uploadError) {
      return NextResponse.json({ error: `Storage upload failed: ${uploadError.message}` }, { status: 500 });
    }

    const { data: urlData } = admin.storage.from(AMC_BUCKET).getPublicUrl(path);

    const { data, error } = await admin
      .from("amc_documents")
      .insert({
        contract_id: contractId,
        doc_type: docType,
        file_url: urlData.publicUrl,
        file_name: fileName,
        uploaded_by: auth.user.id,
      })
      .select()
      .single();

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ document: data }, { status: 201 });
  } catch (err) {
    console.error("[saas-mobile-server] amc document POST error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/**
 * DELETE /api/amc/contracts/[id]/documents?doc_id=...
 * Port of web: removes the stored file (best effort) and the amc_documents row.
 */
export async function DELETE(request: NextRequest, context: Ctx) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id: contractId } = await context.params;

    const docId = request.nextUrl.searchParams.get("doc_id");
    if (!docId) return NextResponse.json({ error: "doc_id is required" }, { status: 400 });

    const contract = await contractPropertyId(contractId);
    if (!contract.found) return NextResponse.json({ error: "Contract not found" }, { status: 404 });

    const denied = await checkPpmWriteAccess(auth.user.id, contract.propertyId);
    if (denied) return denied;

    const admin = createAdminClient();
    const { data: doc } = await admin
      .from("amc_documents")
      .select("file_url")
      .eq("id", docId)
      .eq("contract_id", contractId)
      .maybeSingle();

    if (!doc) return NextResponse.json({ error: "Document not found" }, { status: 404 });

    if ((doc as any).file_url) {
      try {
        const parts = new URL((doc as any).file_url).pathname.split(`/${AMC_BUCKET}/`);
        if (parts.length > 1) await admin.storage.from(AMC_BUCKET).remove([decodeURIComponent(parts[1])]);
      } catch {
        // Non-fatal
      }
    }

    const { error } = await admin.from("amc_documents").delete().eq("id", docId).eq("contract_id", contractId);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("[saas-mobile-server] amc document DELETE error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
