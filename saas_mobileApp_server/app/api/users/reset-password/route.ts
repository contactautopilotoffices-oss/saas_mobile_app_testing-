import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";

// Fixed redirect, like web (which always uses its own /api/auth/callback?next=/reset-password).
// A client-supplied redirectTo is ignored so the reset link can never point at another host.
// Override per environment with MOBILE_PASSWORD_RESET_REDIRECT_URL (it must also be in the
// Supabase Auth redirect allow-list).
const RESET_REDIRECT_URL = process.env.MOBILE_PASSWORD_RESET_REDIRECT_URL || "autopilot://reset-password";

export async function POST(req: NextRequest) {
  try {
    const { email } = await req.json();

    if (!email) {
      return NextResponse.json({ error: "Email is required" }, { status: 400 });
    }

    const admin = createAdminClient();

    const { error } = await admin.auth.resetPasswordForEmail(email, {
      redirectTo: RESET_REDIRECT_URL,
    });

    if (error) {
      console.error("[users/reset-password] error:", error);
      // Return a generic success to prevent email enumeration
      return NextResponse.json({ message: "If an account exists with this email, a password reset link has been sent." });
    }

    return NextResponse.json({ success: true, message: "Password reset email sent successfully" });
  } catch (err: any) {
    console.error("[users/reset-password] Exception:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
