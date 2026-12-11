import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { EmailService } from "@/lib/services/EmailService";

export const dynamic = "force-dynamic";

/**
 * POST /api/feedback — submit a bug report / feature request from the mobile app.
 *
 * Port of web saas_one/app/api/feedback/route.ts POST: same auth rule (any signed-in user), same body
 * fields, same feedback_tickets insert, same admin email and the same "table missing" fallback.
 * Screenshots are uploaded by the app beforehand through POST /api/upload (bucket feedback-attachments,
 * like the web's client upload) and arrive here as URLs, or as base64 data URLs when the upload failed
 * (the web's fallback). Web GET/PATCH (admin listing and status changes) are not ported: no mobile screen
 * uses them yet.
 */

// Web route sends every report to these two addresses (saas_one/app/api/feedback/route.ts).
const RECIPIENT_EMAILS = "lohitexplores@gmail.com, harshrp2309@gmail.com";

// The web interpolates raw text into the email HTML; escape it here so a report cannot inject markup.
const esc = (v: unknown) =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));

    const {
      type, // 'bug' | 'feature'
      error_text, // Bug: error message text
      error_page_url, // Bug: screen where error occurred
      error_category, // Bug: category
      severity, // Bug: severity level
      feature_description, // Feature: what to build
      target_module, // Feature: which module
      acceptance_criteria, // Feature: done criteria
      priority, // Feature: priority
      attachments, // Array of storage URLs (or base64 data URLs)
      property_id, // Optional property context
      organization_id, // Org context
    } = body ?? {};

    if (!type || !["bug", "feature"].includes(type)) {
      return NextResponse.json({ error: 'Type must be "bug" or "feature"' }, { status: 400 });
    }

    if (type === "bug" && !error_text) {
      return NextResponse.json({ error: "Bug reports require error_text" }, { status: 400 });
    }

    if (type === "feature" && !feature_description) {
      return NextResponse.json({ error: "Feature requests require feature_description" }, { status: 400 });
    }

    const admin = createAdminClient();

    // The web reads name and role from the Supabase session user's user_metadata; the mobile server only has
    // the verified id/email from the bearer token, so read the same auth user record.
    const { data: authUser } = await admin.auth.admin.getUserById(auth.user.id);
    const meta = (authUser?.user?.user_metadata ?? {}) as Record<string, any>;
    const email = authUser?.user?.email ?? auth.user.email;

    const insertData = {
      type,
      status: "pending",
      submitted_by: auth.user.id,
      submitted_by_name: meta.full_name || email?.split("@")[0] || "Unknown",
      submitted_by_role: meta.role || "user",
      property_id: property_id || null,
      organization_id: organization_id || null,
      error_text: type === "bug" ? error_text : null,
      error_page_url: type === "bug" ? error_page_url || null : null,
      error_category: type === "bug" ? error_category || "other" : null,
      severity: type === "bug" ? severity || "medium" : null,
      feature_description: type === "feature" ? feature_description : null,
      target_module: type === "feature" ? target_module || null : null,
      acceptance_criteria: type === "feature" ? acceptance_criteria || null : null,
      priority: type === "feature" ? priority || "medium" : null,
      attachments: Array.isArray(attachments) ? attachments.slice(0, 3).map(String) : [],
    };

    const { data, error } = await admin.from("feedback_tickets").insert(insertData).select().single();

    const attachmentsHtml =
      insertData.attachments.length > 0
        ? `
            <div style="margin-bottom: 20px;">
                <div style="font-weight: 700; color: #64748b; font-size: 12px; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 12px;">Attached Screenshots (${insertData.attachments.length})</div>
                <div>
                    ${insertData.attachments
                      .map((att: string, idx: number) => {
                        if (att.startsWith("data:image")) {
                          return `<div style="margin-bottom: 12px;"><img src="${esc(att)}" alt="Screenshot ${idx + 1}" style="max-width: 100%; max-height: 300px; border-radius: 8px; border: 1px solid #cbd5e1; display: block;" /></div>`;
                        }
                        return `<div style="margin-bottom: 8px;"><a href="${esc(att)}" target="_blank" style="display: inline-block; padding: 8px 14px; background-color: #f1f5f9; border: 1px solid #cbd5e1; border-radius: 6px; color: #2563eb; font-weight: 600; font-size: 13px; text-decoration: none;">View Screenshot ${idx + 1} ↗</a></div>`;
                      })
                      .join("")}
                </div>
            </div>`
        : "";

    const category = insertData.error_category || insertData.target_module;
    const emailHtmlBody = `
            <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; background-color: #f8fafc; border-radius: 12px;">
                <div style="background-color: #ffffff; padding: 24px; border-radius: 10px; border: 1px solid #e2e8f0; box-shadow: 0 1px 3px rgba(0,0,0,0.05);">
                    <div style="border-bottom: 2px solid #f1f5f9; padding-bottom: 16px; margin-bottom: 20px;">
                        <h2 style="margin: 0; color: #0f172a; font-size: 20px; font-weight: 700;">
                            New User Feedback (${esc(String(type).toUpperCase())})
                        </h2>
                    </div>

                    <table style="width: 100%; border-collapse: collapse; font-size: 14px; color: #334155; margin-bottom: 20px;">
                        <tr>
                            <td style="padding: 6px 0; font-weight: 600; color: #64748b; width: 130px;">Submitted By:</td>
                            <td style="padding: 6px 0; font-weight: 700; color: #0f172a;">${esc(insertData.submitted_by_name)} <span style="font-weight: 400; color: #64748b;">(${esc(email)})</span></td>
                        </tr>
                        ${
                          category
                            ? `
                        <tr>
                            <td style="padding: 6px 0; font-weight: 600; color: #64748b;">Category:</td>
                            <td style="padding: 6px 0; font-weight: 700; text-transform: capitalize; color: #2563eb;">${esc(category)}</td>
                        </tr>`
                            : ""
                        }
                        ${
                          insertData.error_page_url
                            ? `
                        <tr>
                            <td style="padding: 6px 0; font-weight: 600; color: #64748b;">Screen:</td>
                            <td style="padding: 6px 0; color: #0f172a;">${esc(insertData.error_page_url)}</td>
                        </tr>`
                            : ""
                        }
                    </table>

                    <div style="margin-bottom: 20px;">
                        <div style="font-weight: 700; color: #64748b; font-size: 12px; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 8px;">Description & Details</div>
                        <div style="background-color: #f1f5f9; padding: 14px; border-radius: 8px; border-left: 4px solid #3b82f6; font-size: 14px; color: #1e293b; line-height: 1.6; white-space: pre-wrap;">${esc(insertData.error_text || insertData.feature_description || "No description provided.")}</div>
                    </div>

                    ${attachmentsHtml}

                    <div style="border-top: 1px solid #e2e8f0; padding-top: 16px; margin-top: 24px; text-align: center; color: #94a3b8; font-size: 12px;">
                        Autopilot FMS User Feedback Notification System
                    </div>
                </div>
            </div>
        `;

    EmailService.sendGenericNotificationEmail({
      emailTo: RECIPIENT_EMAILS,
      subject: `[New Feedback] ${String(type).toUpperCase()}: ${insertData.submitted_by_name}`,
      title: `New User Feedback (${String(type).toUpperCase()})`,
      htmlBody: emailHtmlBody,
    }).catch((e) => console.error("[Feedback Email Error]", e));

    if (error) {
      console.error("[feedback POST] DB insert error:", error);
      // Same as web: when the table is missing the email still went out, so don't block the user.
      if (error.message?.includes("schema cache") || error.code === "42P01" || error.code === "PGRST205") {
        return NextResponse.json(
          {
            data: { ...insertData, id: "fallback-" + Date.now() },
            warning: "Saved via email fallback while database table is being created.",
          },
          { status: 201 }
        );
      }
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ data }, { status: 201 });
  } catch (err) {
    console.error("[feedback POST] unexpected error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
