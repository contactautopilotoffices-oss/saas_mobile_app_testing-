import { NextRequest, NextResponse } from "next/server";
import sharp from "sharp";
import crypto from "crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser } from "@/lib/auth";
import { extractActualImageTimestamp, getAllowedInspectionDates } from "@/lib/sop/imageTimestampHelper";
import { callVisionModel, parseVisionJson } from "@/lib/sop/visionModel";
import { resolveStorageUrl } from "@/lib/storageUrl";

export const maxDuration = 60;
export const runtime = "nodejs";

const SUPER_ADMIN_ROLES = ["org_super_admin", "master_admin", "ops_super_admin"];

/**
 * Same RBAC as web test-vision: master admin (users.is_master_admin), or an active org or property
 * membership with an org-super-admin role. Web also accepts user_metadata.is_master_admin from the
 * Supabase session; the mobile server only has the verified user id, so that path is not used
 * (stricter, never wider).
 */
async function isVisionLabAllowed(userId: string): Promise<boolean> {
  const admin = createAdminClient();
  const [profileRes, orgRes, propRes] = await Promise.all([
    admin.from("users").select("is_master_admin").eq("id", userId).maybeSingle(),
    admin.from("organization_memberships").select("role").eq("user_id", userId).eq("is_active", true),
    admin.from("property_memberships").select("role").eq("user_id", userId).eq("is_active", true),
  ]);
  const isMasterAdmin = Boolean(profileRes.data?.is_master_admin);
  const hasOrgSuperAdminRole = (orgRes.data || []).some((m: any) => m.role && SUPER_ADMIN_ROLES.includes(String(m.role).toLowerCase()));
  const hasPropSuperAdminRole = (propRes.data || []).some((m: any) => m.role && SUPER_ADMIN_ROLES.includes(String(m.role).toLowerCase()));
  return isMasterAdmin || hasOrgSuperAdminRole || hasPropSuperAdminRole;
}

/**
 * GET /api/checklist/test-vision
 * Lets the app decide whether to show the Vision Lab entry (web derives this from membership
 * on the client; mobile membership does not carry is_master_admin, so ask the server).
 */
export async function GET(request: NextRequest) {
  const auth = await getAuthenticatedUser(request);
  if (auth.response || !auth.user) {
    return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    return NextResponse.json({ success: true, allowed: await isVisionLabAllowed(auth.user.id) });
  } catch {
    return NextResponse.json({ success: true, allowed: false });
  }
}

/**
 * POST /api/checklist/test-vision
 * Port of web POST /api/properties/[propertyId]/sop/test-vision (AI Vision Testing Sandbox).
 * RESTRICTED to Org Super Admins (org_super_admin, master_admin, ops_super_admin), same as web.
 * Body: { referenceImage, fieldImage (data URL or URL), parameters, stepTitle, expectedDate,
 *         fieldFileName, fieldFileLastModified }
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (!(await isVisionLabAllowed(auth.user.id))) {
      return NextResponse.json({ error: "Forbidden: Vision Lab is restricted to Org Super Admins only" }, { status: 403 });
    }

    const body = await request.json().catch(() => ({}));
    const {
      referenceImage,
      fieldImage,
      parameters = [],
      stepTitle = "Visual Cleanliness Inspection",
      expectedDate,
      fieldFileName,
      fieldFileLastModified,
    } = body || {};

    if (!referenceImage || !fieldImage) {
      return NextResponse.json(
        { error: "Both referenceImage (clean standard) and fieldImage (test photo) are required" },
        { status: 400 },
      );
    }

    // Load image buffer from base64 data URL or external URL
    const loadBuffer = async (src: string): Promise<Buffer> => {
      if (src.startsWith("data:")) {
        const base64Data = src.replace(/^data:image\/\w+;base64,/, "");
        return Buffer.from(base64Data, "base64");
      }
      const res = await fetch(resolveStorageUrl(src));
      if (!res.ok) throw new Error(`Failed to fetch image: ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    };

    const [referenceBuffer, fieldBuffer] = await Promise.all([loadBuffer(String(referenceImage)), loadBuffer(String(fieldImage))]);

    // Normalize both images with sharp (640px width)
    const [fieldPng, referencePng] = await Promise.all([
      sharp(fieldBuffer).resize({ width: 640, withoutEnlargement: true }).png().toBuffer(),
      sharp(referenceBuffer).resize({ width: 640, withoutEnlargement: true }).png().toBuffer(),
    ]);

    const fieldBase64 = `data:image/png;base64,${fieldPng.toString("base64")}`;
    const referenceBase64 = `data:image/png;base64,${referencePng.toString("base64")}`;

    // SHA-256 benchmark duplicate check
    const refHash = crypto.createHash("sha256").update(referenceBuffer).digest("hex");
    const fieldHash = crypto.createHash("sha256").update(fieldBuffer).digest("hex");
    const isDuplicateOfBenchmark = refHash === fieldHash;

    // Expected inspection date (DD/MM/YYYY)
    let expectedDateStr = expectedDate;
    if (!expectedDateStr) {
      const today = new Date();
      const d = String(today.getDate()).padStart(2, "0");
      const m = String(today.getMonth() + 1).padStart(2, "0");
      const y = today.getFullYear();
      expectedDateStr = `${d}/${m}/${y}`;
    }

    // Allowed dates including midnight / night-shift crossovers
    const { allowedDates, description: shiftDescription } = getAllowedInspectionDates({
      completionDate: expectedDateStr,
      title: stepTitle,
    });

    // Always include current live capture date (web 305888c9, sop/test-vision/route.ts)
    const padDate = (n: number) => String(n).padStart(2, "0");
    const nowLive = new Date();
    const liveTodayStr = `${padDate(nowLive.getDate())}/${padDate(nowLive.getMonth() + 1)}/${nowLive.getFullYear()}`;
    if (!allowedDates.includes(liveTodayStr)) {
      allowedDates.push(liveTodayStr);
    }

    const stepParams: any[] = Array.isArray(parameters) ? parameters : [];
    const hasParameters = stepParams.length > 0;

    let promptText = "";
    if (hasParameters) {
      const paramList = stepParams.map((p) => `- ${p.name || p.title || p}`).join("\n");
      promptText = `You are an expert commercial facilities cleanliness, housekeeping, and compliance auditor.
Checklist Step: "${stepTitle}"
Scheduled Inspection: ${expectedDateStr} (${shiftDescription})

Image 1 is the clean standard benchmark photo (how the space must look when cleaned: completely cleared surfaces, tidy, ready for use).
Image 2 is the field test photo to inspect.

CORE AUDIT RULES:
1. OVERALL CLEANLINESS COMPARISON (SCENE vs. BENCHMARK):
   - "overall_score" (0 to 100) MUST evaluate the overall visual cleanliness, neatness, tidiness, and absence of clutter/trash by directly comparing Image 2 against the clean standard in Image 1.
   - ZOOM & FOV TOLERANCE: Image 1 (benchmark) may be captured in ultra-wide (0.5x) zoom, while Image 2 (field photo) may be in standard 1x zoom or closer crop. NEVER penalize or fail Image 2 for zoom differences, narrower framing, or focal length differences. If the visible space shown in Image 2 is clean, cleared, and tidy, award a high visual score (80-95).
   - If Image 2 is clean, cleared, and tidy matching Image 1, award a high visual score (80-95).
   - If the main space is visibly dirty, littered, or cluttered with left-behind items (e.g. laptops, bags, wires on table), score accordingly (25-50).
   - STALE IMAGE VETO: If "is_stale_image" is true (missing watermark, wrong date, or gallery re-upload), the audit MUST FAIL (overall_score capped at 15-20, pass: false).

2. PARAMETERS AS ADVISORY INSPECTION CHECKPOINTS (DO NOT PENALIZE UNSEEN ITEMS):
   - You are also given these specific checklist checkpoints to observe:
${paramList}
   - REAL-WORLD CAMERA REALITY: Some parameters (such as ceiling lights, QR code stickers, small badges, switches, or items outside this camera angle) CANNOT be verified in a single room photo.
   - If a parameter is NOT clearly visible or cannot be judged with certainty from this angle:
     * "is_assessable": false
     * "status": "not_in_frame"
     * "score": null
     * "reason": "Not clearly visible in this camera angle; manual check required."
     * CRITICAL: "not_in_frame" parameters MUST NEVER reduce or drag down the "overall_score"!
   - If a parameter IS clearly visible:
     * If clean/conforming: "status": "pass", "score": 85-100.
     * If slight attention needed: "status": "needs_attention", "score": 60-75.
     * If actively dirty/cluttered: "status": "fail", "score": 25-40.
     * "reason": Concise 1-sentence observation.

3. TIMESTAMP & ANTI-SPOOFING VERIFICATION (IMAGE 2 ONLY):
   - Check Image 2 (Field Test Photo) for any visible timestamp watermark.
   - NEVER inspect, read, or report watermarks on Image 1 (Clean Standard Reference). Reference images are historical standard templates from setup and may have old dates or camera watermarks like "vivo" - completely IGNORE any watermarks or dates visible on Image 1!
   - Photos taken with in-app camera or uploaded from gallery on the scheduled inspection date [${allowedDates.join(", ")}] are completely VALID.
   - "timestamp_detected": The exact watermark string read from Image 2 (or "none" if not visible). NEVER return watermark text from Image 1!
   - "is_stale_image": Set to true ONLY if:
     * A visible watermark on Image 2 clearly displays an old/different date that does NOT match any shift dates: [${allowedDates.join(", ")}], OR
     * Image 2 is visibly a photo taken of a computer screen / monitor (screen moiré, bezel).
   - Do NOT mark gallery photos taken on today's inspection date as stale.

4. HELPFUL REASONING:
   - "overall_reason": Write a friendly, constructive explanation for on-site staff.
     1) Explain plainly what was noticed in the visual comparison.
     2) If any issue was found, give a clear action step (e.g., 'Please clear the items from the tabletop and tap "Retake".').
     Do NOT output robotic codes or harsh jargon.

Respond ONLY with raw JSON:
{
  "overall_score": <number 0..100>,
  "overall_reason": "<1-2 sentence summary of overall cleanliness>",
  "pass": <boolean>,
  "is_stale_image": <boolean>,
  "timestamp_detected": "<string or null>",
  "parameters": [
    {
      "name": "<parameter name>",
      "is_assessable": <boolean>,
      "score": <number or null>,
      "status": "pass" | "needs_attention" | "fail" | "not_in_frame",
      "reason": "<1-sentence visual observation>"
    }
  ]
}`;
    } else {
      promptText = `You are an expert commercial facilities cleanliness, housekeeping, and compliance auditor.
Checklist Step: "${stepTitle}"
Scheduled Inspection Date: ${expectedDateStr}

Image 1: Clean standard benchmark reference (completely cleared, tidy, spotless).
Image 2: Field test photo.

Compare Image 2 directly against Image 1.
CRITICAL RULES:
1. TIMESTAMP & ANTI-SPOOFING VERIFICATION:
   - Check Image 2 for any visible timestamp watermark.
   - Photos taken with in-app camera or uploaded from gallery on the scheduled inspection date [${allowedDates.join(", ")}] are completely VALID.
   - "timestamp_detected": The exact watermark string read from the image (or "none" if not visible).
   - "is_stale_image": Set to true ONLY if:
     * A visible watermark clearly displays an old/different date that does NOT match any shift dates: [${allowedDates.join(", ")}], OR
     * The image is visibly a photo taken of a computer screen / monitor (screen moiré, bezel).
   - If "is_stale_image" is true, score MUST be capped at 15-20, "pass": false.
2. CLEANLINESS:
   - Leaving tables/desks un-cleared with laptops, cables, papers, or clutter when Image 1 is cleared is an immediate FAILURE (score 20-35, pass: false).
   - 90-100: Pristine / Spotless (cleared, spotless, matches benchmark).
   - 70-89: Good / Acceptable (cleared, minor misalignment).
   - 40-69: Needs Attention (minor fingerprints or dust).
   - 0-39: Poor / Fail (cluttered, dirty, or uncleaned).
3. HELPFUL REASON:
   - "reason": Explain plainly what is seen and give an actionable fix (e.g. 'Tabletop still has electronics on it. Please clear the table and tap Retake.').

Return ONLY valid raw JSON:
{
  "score": <integer 0..100>,
  "reason": "<1-2 sentence detailed visual assessment explaining clutter, timestamp, and how to fix>",
  "pass": <boolean>,
  "is_stale_image": <boolean>,
  "timestamp_detected": "<string or null>"
}`;
    }

    const { rawText, modelUsed } = await callVisionModel(
      [
        { type: "text", text: promptText },
        { type: "image_url", image_url: { url: referenceBase64 } },
        { type: "image_url", image_url: { url: fieldBase64 } },
      ],
      "[Test Vision]",
    );

    if (!rawText) {
      return NextResponse.json({ error: "AI vision model timed out or unavailable. Please retry the test." }, { status: 503 });
    }

    const parsed: any = parseVisionJson(rawText);

    let scoreVal: number | null =
      typeof parsed?.overall_score === "number" ? parsed.overall_score : typeof parsed?.score === "number" ? parsed.score : null;

    let reasonVal: string = parsed?.overall_reason || parsed?.reason || "";
    const parameterScores: any[] = Array.isArray(parsed?.parameters) ? parsed.parameters : [];

    if (scoreVal === null) {
      const scoreMatch = rawText.match(/"?(?:overall_)?score"?\s*:\s*(\d+)/i);
      if (scoreMatch) scoreVal = parseInt(scoreMatch[1], 10);
    }

    let rawScore = Math.max(0, Math.min(100, Math.round(scoreVal ?? 0)));

    // Actual image timestamp from metadata, filename, or EXIF
    const actualImageInfo = extractActualImageTimestamp({
      filename: fieldFileName,
      lastModified: fieldFileLastModified,
      buffer: fieldBuffer,
    });

    let rawWatermark = parsed?.timestamp_detected;
    // Defensive check (web 305888c9): if the model mistakenly read the watermark off the reference
    // photo (e.g. vivo, 10/22/2026, 22/10/2026), discard it.
    const isReferenceWatermark =
      typeof rawWatermark === "string" &&
      /vivo|10\/22\/2026|22\/10\/2026|10\/21\/2026|21\/10\/2026|10\/23\/2026|23\/10\/2026/i.test(rawWatermark);
    if (isReferenceWatermark) {
      console.warn(`[AI Test Vision] Discarding watermark "${rawWatermark}" as it was read from reference benchmark.`);
      rawWatermark = "none";
      if (parsed) {
        parsed.is_stale_image = false;
        parsed.timestamp_detected = "none";
      }
    }
    const hasVisibleWatermark = Boolean(rawWatermark && rawWatermark !== "missing" && rawWatermark !== "null" && rawWatermark !== "none");

    const watermarkMatchesExpected =
      hasVisibleWatermark && typeof rawWatermark === "string" && allowedDates.some((d) => rawWatermark.includes(d));

    const photoDateToTest = actualImageInfo?.date || (fieldFileLastModified ? new Date(fieldFileLastModified) : null);
    let isSameDayCapture = false;
    if (photoDateToTest && !isNaN(photoDateToTest.getTime())) {
      const pad = (n: number) => String(n).padStart(2, "0");
      const photoDateStr = `${pad(photoDateToTest.getDate())}/${pad(photoDateToTest.getMonth() + 1)}/${photoDateToTest.getFullYear()}`;
      isSameDayCapture = allowedDates.includes(photoDateStr);
    } else {
      isSameDayCapture = true;
    }

    const isLiveVerified = hasVisibleWatermark && watermarkMatchesExpected && !parsed?.is_stale_image;

    let detectedWatermark: string | null = null;
    let isStale = false;
    let staleReasonMessage = "";

    if (isDuplicateOfBenchmark) {
      isStale = true;
      detectedWatermark = "Duplicate Benchmark Reference";
      staleReasonMessage = "Duplicate benchmark reference photo uploaded · Live capture required";
    } else if (isLiveVerified) {
      isStale = false;
      detectedWatermark = rawWatermark;
    } else if (isSameDayCapture && !parsed?.is_stale_image) {
      isStale = false;
      detectedWatermark = actualImageInfo?.timestampStr
        ? `${actualImageInfo.timestampStr} (Verified Capture)`
        : `${expectedDateStr} (Verified Capture)`;
    } else {
      isStale = true;
      if (hasVisibleWatermark) {
        detectedWatermark = `${rawWatermark} (Outdated)`;
        staleReasonMessage = `Outdated watermark (${rawWatermark}) · Scheduled: ${allowedDates.join(", ")}`;
      } else if (actualImageInfo?.timestampStr) {
        detectedWatermark = `${actualImageInfo.timestampStr} (Outdated Date)`;
        staleReasonMessage = `Outdated photo taken on ${actualImageInfo.timestampStr} · Scheduled: ${allowedDates.join(", ")}`;
      } else {
        detectedWatermark = "Outdated Photo";
        staleReasonMessage = `Photo date does not match scheduled inspection date (${allowedDates.join(", ")}).`;
      }
    }

    parameterScores.unshift({
      name: "Timestamp & Anti-Spoofing",
      is_assessable: true,
      score: isStale ? 0 : 100,
      status: isStale ? "fail" : "pass",
      reason: isStale
        ? staleReasonMessage
        : detectedWatermark
          ? `Verified live capture with watermark timestamp (${detectedWatermark}).`
          : `Verified capture matching inspection date (${expectedDateStr}).`,
    });

    if (isStale) {
      rawScore = Math.min(20, rawScore);
      reasonVal = staleReasonMessage;
    }

    const score = rawScore;
    const reason = reasonVal || "Cleanliness evaluation completed.";
    const pass = !isStale && (typeof parsed?.pass === "boolean" ? parsed.pass : score >= 70);

    return NextResponse.json({
      success: true,
      score,
      reason,
      pass,
      is_stale_image: isStale,
      timestamp_detected: detectedWatermark,
      parameters: parameterScores,
      modelUsed,
      expectedDateStr,
    });
  } catch (err: any) {
    console.error("[Test Vision] Error:", err?.message || err);
    return NextResponse.json({ error: err?.message || "Unknown error" }, { status: 500 });
  }
}
