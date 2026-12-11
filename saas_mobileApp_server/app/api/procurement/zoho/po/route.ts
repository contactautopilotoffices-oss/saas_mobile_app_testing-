import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { ZohoService } from "@/lib/services/zohoService";

/**
 * Port of web app/api/procurement/zoho/po (PO Generator "Create PO in Zoho").
 *
 * Web runs this route with NO auth check at all (its proxy skips /api and the handler checks
 * nothing). The mobile server only adds its standard bearer-token authentication (every mobile
 * route requires a signed-in user); no role check is added, so the web behaviour is otherwise
 * unchanged. Flagged for the owner: web should probably gate this to procurement/admin roles.
 */
export async function POST(request: NextRequest) {
    const { user, response } = await getAuthenticatedUser(request);
    if (!user) return response!;
    try {
        const body = await request.json();
        const { organizationId, invoiceData, zohoOrgId } = body;

        if (!organizationId || !invoiceData || !zohoOrgId) {
            return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
        }

        const po = await ZohoService.createPurchaseOrder(zohoOrgId, invoiceData);

        return NextResponse.json({ success: true, po });
    } catch (err: any) {
        console.error("Zoho PO Route Error:", err);
        return NextResponse.json({ error: err.message || "Failed to create PO in Zoho" }, { status: 500 });
    }
}
