import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

// Not exported: a Next.js route file may only export route handlers and route config.
const MAX_TICKET_FILES = 5;
const MAX_TICKET_FILE_BYTES = 10 * 1024 * 1024;
const ALLOWED_EXTENSIONS = ["pdf", "docx", "xlsx", "png", "jpg", "jpeg", "webp"];

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const currentUser = auth.user;

    const { id } = await params;
    if (!id) return NextResponse.json({ error: "Missing ticket id" }, { status: 400 });

    const admin = createAdminClient();

    const { data: ticket, error: ticketError } = await admin
      .from("tickets")
      .select("id, property_id, organization_id, internal, assigned_to")
      .eq("id", id)
      .maybeSingle();

    if (ticketError || !ticket) {
      return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
    }

    const access = await getPropertyAccess(auth.user.id, ticket.property_id);
    if (!access.authorized) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { data: rows, error: rowsError } = await admin
      .from("ticket_attachments")
      .select("id, storage_path, file_name, file_type, file_size, created_at, uploaded_by, uploader:users!uploaded_by(full_name)")
      .eq("ticket_id", id)
      .order("created_at", { ascending: true });

    if (rowsError) {
      // Table might not exist if migration was delayed
      if (rowsError.code === "42P01") {
        return NextResponse.json({ attachments: [] });
      }
      console.error("[ticket_attachments] GET error:", rowsError);
      return NextResponse.json({ error: "Failed to load attachments" }, { status: 500 });
    }

    const attachments = await Promise.all(
      (rows || []).map(async (row: any) => {
        let url: string | null = null;
        try {
          const { data: signed } = await admin.storage
            .from("ticket-attachments")
            .createSignedUrl(row.storage_path, 600);
          url = signed?.signedUrl ?? null;
        } catch (e) {
          console.warn("[ticket_attachments] signed url error:", e);
        }

        const canDelete =
          row.uploaded_by === currentUser.id ||
          ["super_admin", "master_admin", "property_admin", "ops_super_admin"].includes(
            String(access.role || "").toLowerCase()
          );

        return {
          id: row.id,
          fileName: row.file_name,
          fileType: row.file_type,
          fileSize: row.file_size,
          uploadedByName: row.uploader?.full_name || "Unknown",
          createdAt: row.created_at,
          url,
          canDelete,
        };
      })
    );

    return NextResponse.json({ success: true, attachments });
  } catch (error) {
    console.error("[ticket_attachments] GET unexpected error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const currentUser = auth.user;

    const { id } = await params;
    if (!id) return NextResponse.json({ error: "Missing ticket id" }, { status: 400 });

    const admin = createAdminClient();

    const { data: ticket, error: ticketError } = await admin
      .from("tickets")
      .select("id, property_id, organization_id")
      .eq("id", id)
      .maybeSingle();

    if (ticketError || !ticket) {
      return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
    }

    const access = await getPropertyAccess(auth.user.id, ticket.property_id);
    if (!access.authorized) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // Check count limit
    const { count, error: countError } = await admin
      .from("ticket_attachments")
      .select("id", { count: "exact", head: true })
      .eq("ticket_id", id);

    if (!countError && (count ?? 0) >= MAX_TICKET_FILES) {
      return NextResponse.json(
        { error: `A request can have at most ${MAX_TICKET_FILES} attachments.` },
        { status: 400 }
      );
    }

    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File) || !file.size) {
      return NextResponse.json({ error: "No file provided" }, { status: 400 });
    }

    if (file.size > MAX_TICKET_FILE_BYTES) {
      return NextResponse.json(
        { error: `File is too large. Maximum size is ${MAX_TICKET_FILE_BYTES / (1024 * 1024)} MB.` },
        { status: 400 }
      );
    }

    const ext = file.name.toLowerCase().split(".").pop() || "";
    if (!ALLOWED_EXTENSIONS.includes(ext)) {
      return NextResponse.json(
        { error: `File type .${ext} not allowed. Supported formats: PDF, Word (.docx), Excel (.xlsx), PNG, JPG, WEBP.` },
        { status: 400 }
      );
    }

    const cleanName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
    const storagePath = `tickets/${id}/${Date.now()}_${cleanName}`;
    const bytes = new Uint8Array(await file.arrayBuffer());

    const { error: uploadError } = await admin.storage
      .from("ticket-attachments")
      .upload(storagePath, bytes, {
        contentType: file.type || "application/octet-stream",
        upsert: false,
      });

    if (uploadError) {
      console.error("[ticket_attachments] upload error:", uploadError);
      return NextResponse.json({ error: "Failed to upload file to storage" }, { status: 500 });
    }

    const { data: created, error: insertError } = await admin
      .from("ticket_attachments")
      .insert({
        ticket_id: id,
        uploaded_by: auth.user.id,
        storage_path: storagePath,
        file_name: file.name,
        file_type: file.type || "application/octet-stream",
        file_size: file.size,
      })
      .select("id, storage_path, file_name, file_type, file_size, created_at, uploaded_by")
      .single();

    if (insertError || !created) {
      console.error("[ticket_attachments] insert error:", insertError);
      return NextResponse.json({ error: "Failed to record attachment in database" }, { status: 500 });
    }

    // Log activity
    await admin.from("ticket_activity_log").insert({
      ticket_id: id,
      user_id: auth.user.id,
      action: "ATTACHMENT_ADDED",
      new_value: file.name,
    });

    const { data: signed } = await admin.storage
      .from("ticket-attachments")
      .createSignedUrl(storagePath, 600);

    return NextResponse.json({
      success: true,
      attachment: {
        id: created.id,
        fileName: created.file_name,
        fileType: created.file_type,
        fileSize: created.file_size,
        uploadedByName: auth.user.email?.split("@")[0] || "Me",
        createdAt: created.created_at,
        url: signed?.signedUrl ?? null,
        canDelete: true,
      },
    });
  } catch (error) {
    console.error("[ticket_attachments] POST unexpected error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const currentUser = auth.user;

    const { id } = await params;
    const attachmentId = request.nextUrl.searchParams.get("attachmentId");
    if (!id || !attachmentId) {
      return NextResponse.json({ error: "Missing ticket id or attachment id" }, { status: 400 });
    }

    const admin = createAdminClient();

    const { data: attachment, error: attError } = await admin
      .from("ticket_attachments")
      .select("id, ticket_id, storage_path, file_name, uploaded_by")
      .eq("id", attachmentId)
      .eq("ticket_id", id)
      .maybeSingle();

    if (attError || !attachment) {
      return NextResponse.json({ error: "Attachment not found" }, { status: 404 });
    }

    const { data: ticket } = await admin
      .from("tickets")
      .select("property_id")
      .eq("id", id)
      .maybeSingle();

    const access = await getPropertyAccess(auth.user.id, ticket?.property_id);
    const canDelete =
      attachment.uploaded_by === auth.user.id ||
      ["super_admin", "master_admin", "property_admin", "ops_super_admin"].includes(
        String(access.role || "").toLowerCase()
      );

    if (!canDelete) {
      return NextResponse.json({ error: "You cannot delete this attachment" }, { status: 403 });
    }

    await admin.storage.from("ticket-attachments").remove([attachment.storage_path]);
    await admin.from("ticket_attachments").delete().eq("id", attachmentId);

    await admin.from("ticket_activity_log").insert({
      ticket_id: id,
      user_id: auth.user.id,
      action: "ATTACHMENT_REMOVED",
      new_value: attachment.file_name,
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[ticket_attachments] DELETE unexpected error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

