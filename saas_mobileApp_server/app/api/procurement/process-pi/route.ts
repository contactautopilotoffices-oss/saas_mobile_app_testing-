// Port of web app/api/procurement/process-pi/route.ts. Differences: mobile bearer auth
// (getAuthenticatedUser, the mobile server's convention for every route) and import paths only.
import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { AIProcessor } from "@/lib/services/aiProcessor";

export async function POST(request: NextRequest) {
    const { user, response } = await getAuthenticatedUser(request);
    if (!user) return response!;
    try {
        const formData = await request.formData();
        const file = formData.get("file") as File;

        if (!file) {
            return NextResponse.json({ error: "No file uploaded" }, { status: 400 });
        }

        const buffer = Buffer.from(await file.arrayBuffer());
        const mimeType = file.type;

        // Supported types for Gemini: image/png, image/jpeg, application/pdf, etc.
        const invoiceData = await AIProcessor.parseInvoice(buffer, mimeType);

        return NextResponse.json({ data: invoiceData });
    } catch (err: any) {
        console.error("PI Processing Route Error:", err);
        return NextResponse.json({ error: err.message || "Failed to process invoice" }, { status: 500 });
    }
}
