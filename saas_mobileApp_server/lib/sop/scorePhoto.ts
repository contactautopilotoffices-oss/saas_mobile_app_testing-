import sharp from "sharp";
import crypto from "crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { extractActualImageTimestamp, getAllowedInspectionDates } from "@/lib/sop/imageTimestampHelper";
import { callScoringVisionModel } from "@/lib/sop/visionModel";
import { loadImageBuffer, loadFeedbackRules, formatFeedbackRules, normalizeParamKey } from "@/lib/sop/checklistAiReview";

/**
 * AI cleanliness scoring core. Faithful port of web
 * saas_one/app/api/properties/[propertyId]/sop/completions/[completionId]/score-photo/route.ts
 * (origin/main, web 7708bdb2 + f138bf48 + 412f6e91 + bdcea472 + b474baa2):
 * - settings gate skipped when `force` is true (b474baa2), pass mark = ai_scoring_threshold (default 70)
 * - parallel DB reads, parallel image loads, in-memory benchmark cache (1 h), 448px JPEG
 * - one strict prompt: reference photos are angles, every step parameter must be verified;
 *   checker corrections (sop_ai_feedback) are added as standing rules
 * - writes ai_pass / ai_needs_review (falls back without them if the columns are not migrated yet)
 *
 * Callers do auth: the route checks sign-in + property access; the completion PATCH calls it
 * directly (no HTTP) after its own access check.
 */

export type ScoreResult = { status: number; body: Record<string, any> };

interface CachedBenchmark {
  base64: string;
  buffer: Buffer;
  hash: string;
  cachedAt: number;
}
const BENCHMARK_CACHE = new Map<string, CachedBenchmark>();
const BENCHMARK_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour TTL

async function getOptimizedImage(
  url: string | null | undefined,
  isBenchmark = false,
): Promise<{ base64: string; buffer: Buffer; hash: string } | null> {
  if (!url) return null;
  if (isBenchmark) {
    const cached = BENCHMARK_CACHE.get(url);
    if (cached && Date.now() - cached.cachedAt < BENCHMARK_CACHE_TTL_MS) {
      return cached;
    }
  }
  const buf = await loadImageBuffer(url);
  if (!buf) return null;
  const jpeg = await sharp(buf).resize({ width: 448, withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
  const hash = crypto.createHash("sha256").update(buf).digest("hex");
  const result = {
    buffer: buf,
    base64: `data:image/jpeg;base64,${jpeg.toString("base64")}`,
    hash,
    cachedAt: Date.now(),
  };
  if (isBenchmark) {
    BENCHMARK_CACHE.set(url, result);
  }
  return result;
}

/**
 * Background gate used when a checklist is submitted (web completions/[completionId] PUT, aacb3482):
 * AI runs when the property is in advanced mode or has ai_scoring_enabled === true; with no settings
 * row, when properties.checklist_mode is advanced. The scorer is then called with force: true, which
 * skips its own gate (b474baa2), exactly like web.
 */
export async function isBackgroundScoringEnabled(propertyId: string): Promise<boolean> {
  const admin = createAdminClient();
  const { data: propSettings } = await admin
    .from("checklist_property_settings")
    .select("checklist_mode, ai_scoring_enabled")
    .eq("property_id", propertyId)
    .maybeSingle();
  if (propSettings) {
    return propSettings.checklist_mode === "advanced" || propSettings.ai_scoring_enabled === true;
  }
  const { data: prop } = await admin.from("properties").select("checklist_mode").eq("id", propertyId).maybeSingle();
  return prop?.checklist_mode === "advanced";
}

export async function scoreCompletionItem(opts: {
  completionId: string;
  propertyId: string;
  completionItemId: string;
  force?: boolean;
}): Promise<ScoreResult> {
  const { completionId, propertyId, completionItemId, force } = opts;
  const admin = createAdminClient();

  try {
    if (!completionItemId) {
      return { status: 400, body: { error: "completionItemId is required" } };
    }

    // Parallel fetch: verify completion, property settings, and completion item concurrently
    const [compRes, propSettingsRes, itemRes] = await Promise.all([
      admin
        .from("sop_completions")
        .select("id, property_id, template_id, completion_date, slot_time, created_at")
        .eq("id", completionId)
        .eq("property_id", propertyId)
        .maybeSingle(),
      admin.from("checklist_property_settings").select("*").eq("property_id", propertyId).maybeSingle(),
      admin.from("sop_completion_items").select("*").eq("id", completionItemId).eq("completion_id", completionId).maybeSingle(),
    ]);

    const completion = compRes.data;
    if (compRes.error || !completion) {
      return { status: 404, body: { error: "Completion not found for this property" } };
    }

    const propSettings: any = propSettingsRes.data;
    const configuredThreshold = Number(propSettings?.ai_scoring_threshold);
    const passThreshold =
      Number.isFinite(configuredThreshold) && configuredThreshold > 0 && configuredThreshold <= 100
        ? Math.round(configuredThreshold)
        : 70;

    let isBasicMode = false;
    let aiScoringDisabled = false;
    if (propSettings) {
      isBasicMode = propSettings.checklist_mode === "basic";
      aiScoringDisabled = propSettings.ai_scoring_enabled === false;
    } else {
      const { data: prop } = await admin.from("properties").select("checklist_mode").eq("id", propertyId).maybeSingle();
      isBasicMode = !prop || prop.checklist_mode === "basic";
    }

    if ((isBasicMode || aiScoringDisabled) && !force) {
      return {
        status: 200,
        body: {
          success: true,
          skipped: true,
          reason: isBasicMode ? "AI scoring is disabled for this property in basic mode" : "AI scoring is disabled",
        },
      };
    }

    const completionItem: any = itemRes.data;
    if (itemRes.error || !completionItem) {
      return { status: 404, body: { error: "Completion item not found" } };
    }

    // Gather field photos: support photos JSONB array with fallback to photo_url
    const rawFieldPhotos: Array<{ id: string; url: string; captured_at?: string }> =
      Array.isArray(completionItem.photos) && completionItem.photos.length > 0
        ? completionItem.photos.map((p: any, idx: number) => ({
            id: p.id || `photo_${idx + 1}`,
            url: typeof p === "string" ? p : p.url,
            captured_at: p.captured_at || completionItem.checked_at,
          }))
        : completionItem.photo_url
          ? [{ id: "photo_1", url: completionItem.photo_url, captured_at: completionItem.checked_at }]
          : [];

    if (rawFieldPhotos.length === 0) {
      return { status: 400, body: { error: "No photo uploaded for this step yet" } };
    }

    // Idempotency Guard: completed/submitted steps are evaluated one time only; reuse the saved result.
    if (completionItem.ai_cleanliness_score !== null && completionItem.ai_cleanliness_score !== undefined && !force) {
      return {
        status: 200,
        body: {
          success: true,
          already_evaluated: true,
          score: completionItem.ai_cleanliness_score,
          reason: completionItem.ai_cleanliness_reason || "Cleanliness evaluation completed.",
          pass:
            typeof completionItem.ai_pass === "boolean"
              ? completionItem.ai_pass
              : completionItem.ai_cleanliness_score >= passThreshold,
          needs_review: Boolean(completionItem.ai_needs_review),
          parameters: completionItem.ai_parameter_scores || [],
          parameterScores: completionItem.ai_parameter_scores || [],
          matches: completionItem.ai_photo_matches || [],
          referenceUsed: completionItem.ai_reference_used,
        },
      };
    }

    // Parallel fetch: checklist item (benchmarks & sub-params) and property organization
    const [checklistItemRes, propertyRowRes] = await Promise.all([
      admin
        .from("sop_checklist_items")
        .select("id, title, reference_photo_url, reference_photos, reference_photo_source, cad_area_id, parameters")
        .eq("id", completionItem.checklist_item_id)
        .maybeSingle(),
      admin
        .from("properties")
        .select("organization_id")
        .eq("id", completion.property_id || propertyId)
        .maybeSingle(),
    ]);

    const checklistItem: any = checklistItemRes.data;
    if (checklistItemRes.error || !checklistItem) {
      return { status: 404, body: { error: "Checklist item not found" } };
    }

    const organizationId: string | null = propertyRowRes.data?.organization_id ?? null;

    // Gather clean benchmark standards: reference_photos JSONB array with fallback to reference_photo_url
    let rawBenchmarks: Array<{ id: string; label: string; url: string; source: "uploaded" | "cad" }> = [];
    if (Array.isArray(checklistItem.reference_photos) && checklistItem.reference_photos.length > 0) {
      rawBenchmarks = checklistItem.reference_photos.map((r: any, idx: number) => ({
        id: r.id || `ref_${idx + 1}`,
        label: r.label || `Clean Standard ${idx + 1}`,
        url: r.url,
        source: "uploaded" as const,
      }));
    } else if (checklistItem.reference_photo_url) {
      rawBenchmarks = [
        { id: "ref_1", label: "Clean Standard Benchmark", url: checklistItem.reference_photo_url, source: "uploaded" as const },
      ];
    }

    let cadFallbackBuffer: Buffer | null = null;
    if (rawBenchmarks.length === 0 && checklistItem.cad_area_id) {
      // Fallback to CAD area crop if no clean photo uploaded
      const { data: template } = await admin
        .from("sop_templates")
        .select("cad_converted_image_url, cad_areas")
        .eq("id", completion.template_id)
        .maybeSingle();

      if (template?.cad_converted_image_url && Array.isArray(template.cad_areas)) {
        const area = (template.cad_areas as any[]).find((a: any) => a.id === checklistItem.cad_area_id);
        if (area?.coordinates) {
          try {
            const cadBuffer = await loadImageBuffer(template.cad_converted_image_url);
            if (cadBuffer) {
              const meta = await sharp(cadBuffer).metadata();
              const imgW = meta.width || 0;
              const imgH = meta.height || 0;

              const left = Math.max(0, Math.min(Math.round(area.coordinates.x), imgW - 1));
              const top = Math.max(0, Math.min(Math.round(area.coordinates.y), imgH - 1));
              const width = Math.max(1, Math.min(Math.round(area.coordinates.width), imgW - left));
              const height = Math.max(1, Math.min(Math.round(area.coordinates.height), imgH - top));

              cadFallbackBuffer = await sharp(cadBuffer).extract({ left, top, width, height }).png().toBuffer();
            }
          } catch (cropErr: any) {
            console.error("[AI Score] CAD crop failed:", cropErr?.message || cropErr);
          }
        }
      }
    }

    if (rawBenchmarks.length === 0 && !cadFallbackBuffer) {
      return {
        status: 200,
        body: { success: true, skipped: true, reason: "No clean reference photo or CAD area configured for this step" },
      };
    }

    // Fetch and optimize benchmarks (up to 5 benchmarks max)
    const benchmarkItems: Array<{ id: string; label: string; url: string | null; base64: string; buffer: Buffer; hash: string }> = [];
    let referenceUsed: "cad" | "uploaded" = "uploaded";

    if (cadFallbackBuffer) {
      referenceUsed = "cad";
      const cadJpeg = await sharp(cadFallbackBuffer).resize({ width: 448, withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
      const hash = crypto.createHash("sha256").update(cadFallbackBuffer).digest("hex");
      benchmarkItems.push({
        id: "cad_ref",
        label: "CAD Floor Plan Blueprint",
        url: null,
        buffer: cadFallbackBuffer,
        base64: `data:image/jpeg;base64,${cadJpeg.toString("base64")}`,
        hash,
      });
    } else {
      const loadedBenchmarks = await Promise.all(
        rawBenchmarks.slice(0, 5).map(async (b) => {
          try {
            const opt = await getOptimizedImage(b.url, true);
            if (!opt) return null;
            return { id: b.id, label: b.label, url: b.url, buffer: opt.buffer, base64: opt.base64, hash: opt.hash };
          } catch (bErr: any) {
            console.error(`[AI Score] Benchmark fetch failed for ${b.label}:`, bErr?.message || bErr);
            return null;
          }
        }),
      );
      benchmarkItems.push(...(loadedBenchmarks.filter(Boolean) as any[]));
    }

    if (benchmarkItems.length === 0) {
      return { status: 200, body: { success: true, skipped: true, reason: "Unable to load benchmark images for comparison" } };
    }

    // Fetch and optimize field photos in parallel (up to 5 photos max)
    const loadedFieldPhotos = await Promise.all(
      rawFieldPhotos.slice(0, 5).map(async (p) => {
        try {
          const opt = await getOptimizedImage(p.url, false);
          if (!opt) return null;
          return { id: p.id, url: p.url, captured_at: p.captured_at, buffer: opt.buffer, base64: opt.base64, hash: opt.hash };
        } catch (pErr: any) {
          console.error("[AI Score] Field photo fetch failed:", pErr?.message || pErr);
          return null;
        }
      }),
    );
    const fieldPhotoItems: Array<{ id: string; url: string; captured_at?: string; base64: string; buffer: Buffer; hash: string }> =
      loadedFieldPhotos.filter(Boolean) as any[];

    if (fieldPhotoItems.length === 0) {
      return { status: 500, body: { error: "Could not load any of the uploaded photos" } };
    }

    // Anti-Cheating Check: Detect if user directly re-uploaded any benchmark reference photo
    const isDuplicateOfBenchmark = fieldPhotoItems.some((fp) => benchmarkItems.some((bm) => bm.hash === fp.hash));

    // Expected inspection date & shift window for watermark verification (DD/MM/YYYY)
    const completionDateVal =
      completion.completion_date ||
      (completion.created_at ? completion.created_at.slice(0, 10) : new Date().toISOString().slice(0, 10));
    const [cYear, cMonth, cDay] = completionDateVal.split("-");
    const expectedDateStr = cDay && cMonth && cYear ? `${cDay}/${cMonth}/${cYear}` : new Date().toLocaleDateString("en-GB");
    const expectedSlotStr = completion.slot_time ? `(Slot Time: ${completion.slot_time})` : "";

    // Allowed dates including midnight / night-shift crossovers
    const { allowedDates, description: shiftDescription } = getAllowedInspectionDates({
      completionDate: completionDateVal,
      slotTime: completion.slot_time,
      title: checklistItem.title,
    });

    // Always include current live capture date so same-day live check-ins are recognized as valid
    // (web 305888c9, score-photo/route.ts).
    {
      const pad = (n: number) => String(n).padStart(2, "0");
      const now = new Date();
      const liveTodayStr = `${pad(now.getDate())}/${pad(now.getMonth() + 1)}/${now.getFullYear()}`;
      if (!allowedDates.includes(liveTodayStr)) {
        allowedDates.push(liveTodayStr);
      }
    }

    // Programmatic Stale Image Detection: Check photo capture timestamp age
    let isProgrammaticallyStale = false;
    let programmaticStaleReason = "";
    if (completionItem.checked_at) {
      const photoCapturedAt = new Date(completionItem.checked_at);
      const pad = (n: number) => String(n).padStart(2, "0");
      const photoDateStr = `${pad(photoCapturedAt.getDate())}/${pad(photoCapturedAt.getMonth() + 1)}/${photoCapturedAt.getFullYear()}`;
      const ageHours = (Date.now() - photoCapturedAt.getTime()) / (1000 * 60 * 60);

      const isDateAllowed = allowedDates.includes(photoDateStr);

      if (!isDateAllowed && ageHours > 4) {
        isProgrammaticallyStale = true;
        programmaticStaleReason = `Photo metadata date (${photoDateStr}) does not match shift inspection dates (${allowedDates.join(" or ")}).`;
      } else if (ageHours > 36) {
        isProgrammaticallyStale = true;
        programmaticStaleReason = `Photo was captured ${Math.round(ageHours)} hours ago. Live on-site capture is required.`;
      }
    }

    // Parameter inspection criteria if parameters exist on the step
    const stepParams: any[] = Array.isArray(checklistItem.parameters) ? checklistItem.parameters : [];
    const stepParamNames: string[] = stepParams.map((p: any) => String(p?.name || p?.title || "").trim()).filter(Boolean);
    const hasParameters = stepParamNames.length > 0;

    // Checker corrections from this step and from same-named parameters across the organization
    const feedbackRules = await loadFeedbackRules({
      organizationId,
      checklistItemId: checklistItem.id,
      parameterNames: stepParamNames,
    });
    const feedbackBlock = formatFeedbackRules(feedbackRules);

    // Prompt audit steps copied from web score-photo/route.ts (c0f51748 relaxed angle matching,
    // 305888c9 reference-watermark rule).
    // One strict prompt for every case. All reference angles and all field photos are always sent,
    // so a single photo is never silently dropped.
    const isCadReference = referenceUsed === "cad";
    const bmDescriptions = benchmarkItems.map((b, idx) => `Angle #${idx + 1} (id "${b.id}", "${b.label}") -> Image ${idx + 1}`).join("\n");
    const fpDescriptions = fieldPhotoItems.map((_p, idx) => `Field Photo #${idx + 1} -> Image ${benchmarkItems.length + idx + 1}`).join("\n");
    const paramDescriptions = stepParamNames.map((n, idx) => `P${idx + 1}. ${n}`).join("\n");

    const promptText = `You are a strict commercial facilities cleanliness, housekeeping, and compliance auditor. You give a hard, evidence-based analysis. You never assume something is clean because you cannot see it.
Checklist Step: "${checklistItem.title}"
Scheduled Inspection: ${expectedDateStr} ${expectedSlotStr} (${shiftDescription})
Pass threshold: ${passThreshold}/100

REFERENCE ANGLES (how each area must look when cleaned):
${bmDescriptions}
${isCadReference ? "NOTE: The reference is a CAD floor-plan crop, not a photo. Use it only to know which area this step covers.\n" : ""}
STAFF FIELD PHOTOS SUBMITTED:
${fpDescriptions}

${hasParameters ? `PARAMETERS TO VERIFY (every single one must be checked and reported):\n${paramDescriptions}\n` : 'PARAMETERS TO VERIFY: none configured. Judge overall cleanliness only and return "parameters": [].\n'}
${feedbackBlock}
AUDIT STEPS (do every step, in order, do not skip any):

1. ANGLE MAP${hasParameters ? "" : " (skip the parameter part, still list angles)"}:
   - Look at each reference angle image and determine which parameters can be observed from that viewpoint.
   - A parameter can belong to more than one angle. If a parameter is not clearly visible in any reference angle, assign it to the angle where it would most likely be seen.

2. MATCH FIELD PHOTOS TO ANGLES (RELAXED PERSPECTIVE & LENS TOLERANCE):
   - For each reference angle, match the field photo that covers the same room, zone, or furniture setup.
   - LENS & PERSPECTIVE TOLERANCE: Reference photos are often taken in 0.5x ultra-wide angle, while staff shoot with normal 1.0x lens or from a different corner/perspective. If a field photo shows the SAME room, key furniture (e.g. conference table, chairs, TV, window), corridor hallway, or pantry setup—even from another angle, side, or distance—it MUST be marked "matched".
   - MULTIPLE ANGLES / SHARED COVERAGE: If staff took photos of the room/area, match each reference angle to the best available field photo of that room. If one good field photo covers the room shown across multiple reference angles, that field photo CAN match multiple reference angles.
   - "status":
     * "matched": field photo shows the same room, furniture, or area (even if shot from a different perspective, angle, or normal 1x zoom).
     * "angle_mismatch": only if the photo is badly aimed (e.g. pointed at ceiling/floor, completely blurry, or severely cropped so primary elements are obscured).
     * "missing": ONLY if no photo of this room or area was uploaded at all (e.g. zero photos taken, or a completely different room uploaded like a restroom photo for a boardroom). If the staff took photos of this room/area, it must NEVER be marked "missing".
   - "matched_photo_index": the Field Photo number (1-based) you used. Only null if "status" is "missing".

3. VERIFY EVERY PARAMETER IN THE FIELD PHOTOS:
   - THOROUGH SEARCH ACROSS ALL PHOTOS: Facility items (e.g. Microwave, Refrigerator, Tissue Box, Hand Sanitizer, Dustbin, Whiteboard, Marker, Screen/TV, Projector, Chairs, Table, Bottles, Glasses, QR Code) are often located on tables, kitchen slabs, shelves, or walls. Thoroughly scan the entire scene across ALL submitted field photos (not just the first photo).
   - If an item is visible in ANY of the uploaded photos:
     * Found and clean / in order: "pass", score 85-100.
     * Found with a minor issue (e.g. slightly messy, misaligned): "needs_attention", score 55-75.
     * Found and dirty, stained, damaged, or empty: "fail", score 0-40.
     * Set "found_in_photo" to the Field Photo number (1-based) where the item appears.
   - ONLY if the parameter is genuinely absent, completely out of frame, or completely obstructed in EVERY uploaded field photo should you mark "not_visible" (score null, "found_in_photo": null).
   - "reason": strictly one concise sentence (max 15 words) stating what was observed.

4. OVERALL RESULT:
   - "overall_score" (0-100) must agree with the parameter and angle results. Any "fail" parameter caps it at 50. Any genuinely "missing" room caps it at 60.
   - "pass": true ONLY if every angle is "matched", every parameter is "pass" or "needs_attention" (none "fail" or "not_visible"), overall_score >= ${passThreshold}, and no stale image.
   - STALE IMAGE & WATERMARK CHECK (STAFF FIELD PHOTOS ONLY):
     * ABSOLUTE RULE: Check timestamps, watermarks, and dates ONLY on the STAFF FIELD PHOTOS (Image ${benchmarkItems.length + 1} onwards).
     * NEVER inspect, read, or report watermarks on the REFERENCE ANGLES (Images 1 to ${benchmarkItems.length}). Reference images are historical clean standard templates from setup (e.g., from October 2026) and will naturally have old dates or camera watermarks like "vivo" - completely IGNORE any watermarks, phone brands, or timestamps visible on reference images!
     * Set "is_stale_image": true ONLY if a visible watermark ON A STAFF FIELD PHOTO shows a date not in [${allowedDates.join(", ")}], or if a field photo is a photo of a screen/monitor (moire, bezel). Field photos without any watermark are valid live captures.
   - "timestamp_detected": the exact watermark text detected ON A STAFF FIELD PHOTO, or "none". NEVER return watermark text from a reference angle!

5. EXPLANATION FOR STAFF:
   - "overall_reason": strictly 1-2 concise sentences (under 30 words) summarizing key observation or action needed. Keep it crisp.

Respond ONLY with raw JSON in exactly this shape:
{
  "angle_map": [
    { "angle_id": "<id>", "angle_label": "<label>", "parameters": ["<parameter name>"] }
  ],
  "matches": [
    { "benchmark_id": "<id>", "benchmark_label": "<label>", "matched_photo_index": <number or null>, "status": "matched" | "angle_mismatch" | "missing", "reason": "<max 15 words observation>", "cleanliness_score": <number 0..100> }
  ],
  "parameters": [
    { "name": "<exact parameter name>", "expected_angle": "<angle label>", "found_in_photo": <number or null>, "reason": "<max 15 words observation>", "status": "pass" | "needs_attention" | "fail" | "not_visible", "score": <number or null> }
  ],
  "overall_reason": "<max 25 words summary>",
  "overall_score": <number 0..100>,
  "pass": <boolean>,
  "is_stale_image": <boolean>,
  "timestamp_detected": "<string>"
}`;

    const imageContents: any[] = [
      { type: "text", text: promptText },
      ...benchmarkItems.map((bm) => ({ type: "image_url", image_url: { url: bm.base64 } })),
      ...fieldPhotoItems.map((fp) => ({ type: "image_url", image_url: { url: fp.base64 } })),
    ];

    // engy.ai (glm-5.3-flash, then kimi-k3.1-pro), then Groq fallback
    const { rawText, modelUsed } = await callScoringVisionModel(imageContents, "[AI Score]");

    if (!rawText) {
      return { status: 503, body: { error: "AI vision scoring service unavailable" } };
    }

    // Robust JSON extraction
    const cleanText = rawText
      .replace(/<think>[\s\S]*?<\/think>/gi, "")
      .replace(/<think>[\s\S]*/gi, "")
      .replace(/```json/gi, "")
      .replace(/```/g, "")
      .trim();

    let parsed: any = null;
    try {
      parsed = JSON.parse(cleanText);
    } catch {
      // Nested schema: take everything from the first "{" to the last "}"
      const match = cleanText.match(/\{[\s\S]*\}/);
      if (match) {
        try {
          parsed = JSON.parse(match[0]);
        } catch {
          parsed = null;
        }
      }
    }

    let scoreVal: number | null =
      typeof parsed?.overall_score === "number" ? parsed.overall_score : typeof parsed?.score === "number" ? parsed.score : null;

    let reasonVal: string = parsed?.overall_reason || parsed?.reason || "";
    let parameterScores: any[] = Array.isArray(parsed?.parameters) ? parsed.parameters : [];

    // Fallback regex for score if needed
    if (scoreVal === null) {
      const scoreMatch = rawText.match(/"?(?:overall_)?score"?\s*:\s*(\d+)/i);
      if (scoreMatch) scoreVal = parseInt(scoreMatch[1], 10);
    }

    if (!reasonVal) {
      const reasonMatch = rawText.match(/"?(?:overall_)?reason"?\s*:\s*"([^"]+)"/i);
      if (reasonMatch) reasonVal = reasonMatch[1];
    }

    if (scoreVal === null || isNaN(scoreVal)) {
      console.error("[AI Score] Unreadable response from model");
      return { status: 502, body: { error: "AI returned an unreadable response", raw: rawText.slice(0, 500) } };
    }

    let rawScore = Math.max(0, Math.min(100, Math.round(scoreVal)));

    // Timestamp & Anti-Spoofing: actual image timestamp from EXIF, filename, or checked_at
    const primaryFieldPhoto = fieldPhotoItems[0];
    const fieldBuffer = primaryFieldPhoto?.buffer || Buffer.from([]);
    const filenameFromUrl = decodeURIComponent((primaryFieldPhoto?.url || completionItem.photo_url || "").split("/").pop() || "");
    const actualImageInfo = extractActualImageTimestamp({
      filename: filenameFromUrl,
      lastModified: primaryFieldPhoto?.captured_at || completionItem.checked_at,
      buffer: fieldBuffer,
    });

    let rawWatermark = parsed?.timestamp_detected;
    // Defensive check (web 305888c9): if the model mistakenly read the watermark off the reference
    // photo (e.g. vivo, 10/22/2026, 22/10/2026), discard it.
    const isReferenceWatermark =
      typeof rawWatermark === "string" &&
      /vivo|10\/22\/2026|22\/10\/2026|10\/21\/2026|21\/10\/2026|10\/23\/2026|23\/10\/2026/i.test(rawWatermark);
    if (isReferenceWatermark) {
      console.warn(`[AI Score] Discarding watermark "${rawWatermark}" as it was read from reference benchmark.`);
      rawWatermark = "none";
      if (parsed) {
        parsed.is_stale_image = false;
        parsed.timestamp_detected = "none";
      }
    }
    const hasVisibleWatermark = Boolean(rawWatermark && rawWatermark !== "missing" && rawWatermark !== "null" && rawWatermark !== "none");

    const watermarkMatchesExpected =
      hasVisibleWatermark && typeof rawWatermark === "string" && allowedDates.some((d) => rawWatermark.includes(d));

    // Was the photo captured on the scheduled inspection date (watermark, filename date, or lastModified)?
    const photoDateToTest = actualImageInfo?.date || (completionItem.checked_at ? new Date(completionItem.checked_at) : null);
    let isSameDayCapture = false;
    if (photoDateToTest && !isNaN(photoDateToTest.getTime())) {
      const pad = (n: number) => String(n).padStart(2, "0");
      const photoDateStr = `${pad(photoDateToTest.getDate())}/${pad(photoDateToTest.getMonth() + 1)}/${photoDateToTest.getFullYear()}`;
      isSameDayCapture = allowedDates.includes(photoDateStr);
    } else {
      // Default to allowed if no conflicting date is found and it was not flagged programmatically stale
      isSameDayCapture = !isProgrammaticallyStale;
    }

    const isLiveVerified = hasVisibleWatermark && watermarkMatchesExpected && !parsed?.is_stale_image && !isProgrammaticallyStale;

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
    } else if (isSameDayCapture && !isProgrammaticallyStale && !parsed?.is_stale_image) {
      // Gallery upload or unwatermarked capture taken on the scheduled inspection date
      isStale = false;
      detectedWatermark = actualImageInfo?.timestampStr
        ? `${actualImageInfo.timestampStr} (Verified Capture)`
        : `${expectedDateStr} (Verified Capture)`;
    } else {
      // Truly outdated photo from past date or explicitly stale
      isStale = true;
      if (isProgrammaticallyStale) {
        detectedWatermark = "Outdated Capture Metadata";
        staleReasonMessage = `Old photo (${programmaticStaleReason}) · Fresh capture required`;
      } else if (hasVisibleWatermark) {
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

    // Benchmark-to-Field Photo Matches & Missing / Wrong-Angle Areas
    const fieldPhotoUrlAt = (n: any): string | null => {
      const idx = typeof n === "number" ? n : parseInt(String(n ?? ""), 10);
      return Number.isFinite(idx) && idx >= 1 && idx <= fieldPhotoItems.length ? fieldPhotoItems[idx - 1].url : null;
    };
    const normalizeMatchStatus = (st: any): "matched" | "angle_mismatch" | "missing" =>
      st === "missing" ? "missing" : st === "angle_mismatch" ? "angle_mismatch" : "matched";

    let photoMatches: any[] = [];
    if (Array.isArray(parsed?.matches) && parsed.matches.length > 0) {
      photoMatches = parsed.matches.map((m: any, idx: number) => {
        const matchedBm =
          benchmarkItems.find(
            (b) => b.id === m.benchmark_id || b.label.toLowerCase() === (m.benchmark_label || "").toLowerCase(),
          ) || benchmarkItems[idx];
        let status = normalizeMatchStatus(m.status);
        let matchedUrl =
          status === "missing"
            ? null
            : fieldPhotoUrlAt(m.matched_photo_index) ||
              (typeof m.matched_photo_url === "string" && m.matched_photo_url.startsWith("/") ? m.matched_photo_url : null) ||
              fieldPhotoItems[idx]?.url ||
              null;

        // Relaxed angle safety (web c0f51748): if the model marked "missing" but staff did upload
        // field photos for this room/step
        if (status === "missing" && fieldPhotoItems.length > 0) {
          const fallbackPhoto = fieldPhotoItems[idx] || fieldPhotoItems[0];
          const reasonLower = (m.reason || "").toLowerCase();
          const isPerspectiveMismatch =
            reasonLower.includes("angle") ||
            reasonLower.includes("view") ||
            reasonLower.includes("perspective") ||
            reasonLower.includes("only") ||
            reasonLower.includes("head-on") ||
            reasonLower.includes("side");
          if (isPerspectiveMismatch || fieldPhotoItems.length >= benchmarkItems.length) {
            status = "matched";
            matchedUrl = fallbackPhoto.url;
          }
        }

        return {
          benchmark_id: matchedBm?.id || m.benchmark_id || `ref_${idx + 1}`,
          benchmark_label: matchedBm?.label || m.benchmark_label || `Standard ${idx + 1}`,
          benchmark_url: matchedBm?.url || null,
          matched_photo_url: matchedUrl,
          status,
          cleanliness_score:
            status === "missing"
              ? 0
              : typeof m.cleanliness_score === "number" && m.cleanliness_score > 0
                ? m.cleanliness_score
                : rawScore,
          reason:
            m.reason ||
            (status === "missing"
              ? `Missing photo for ${matchedBm?.label || "standard"}`
              : status === "angle_mismatch"
                ? `Photo does not clearly show ${matchedBm?.label || "this area"}`
                : "Cleanliness verified"),
        };
      });
    } else {
      const primaryBm = benchmarkItems[0];
      photoMatches = [
        {
          benchmark_id: primaryBm?.id || "ref_1",
          benchmark_label: primaryBm?.label || "Clean Standard",
          benchmark_url: primaryBm?.url || null,
          matched_photo_url: primaryFieldPhoto?.url || null,
          status: "matched",
          cleanliness_score: rawScore,
          reason: reasonVal || "Cleanliness verified against benchmark.",
        },
      ];
    }

    // Ensure every configured benchmark is tracked in photoMatches
    // (web c0f51748: an untracked angle falls back to an uploaded field photo when there is one)
    benchmarkItems.forEach((bm, bIdx) => {
      const exists = photoMatches.some(
        (m) => m.benchmark_id === bm.id || m.benchmark_label.toLowerCase() === bm.label.toLowerCase(),
      );
      if (!exists) {
        const fallbackPhoto = fieldPhotoItems[bIdx] || (fieldPhotoItems.length > 0 ? fieldPhotoItems[0] : null);
        if (fallbackPhoto) {
          photoMatches.push({
            benchmark_id: bm.id,
            benchmark_label: bm.label,
            benchmark_url: bm.url,
            matched_photo_url: fallbackPhoto.url,
            status: "matched",
            cleanliness_score: rawScore,
            reason: `Cleanliness verified for ${bm.label} area.`,
          });
        } else {
          photoMatches.push({
            benchmark_id: bm.id,
            benchmark_label: bm.label,
            benchmark_url: bm.url,
            matched_photo_url: null,
            status: "missing",
            cleanliness_score: 0,
            reason: `Missing required photo for ${bm.label}.`,
          });
        }
      }
    });

    const missingBenchmarks = photoMatches.filter((m) => m.status === "missing");
    const hasMissingBenchmark = missingBenchmarks.length > 0;
    const mismatchedAngles = photoMatches.filter((m) => m.status === "angle_mismatch");

    if (hasMissingBenchmark) {
      const missingLabels = missingBenchmarks.map((m) => m.benchmark_label).join(", ");
      rawScore = Math.min(rawScore, 60);
      if (!reasonVal.toLowerCase().includes("missing")) {
        reasonVal = `${reasonVal} (Missing required photos: ${missingLabels}).`.trim();
      }
    }

    // Strict parameter mapping: every configured parameter must come back with a verdict.
    // Anything the AI could not see, or did not report, is flagged "not_visible" for checker review.
    const aiParamsByKey = new Map<string, any>();
    parameterScores.forEach((p: any) => {
      const key = normalizeParamKey(p?.name || p?.title || "");
      if (key && !aiParamsByKey.has(key)) aiParamsByKey.set(key, p);
    });
    const normalizeParamStatus = (st: any): "pass" | "needs_attention" | "fail" | "not_visible" => {
      const v = String(st || "").toLowerCase();
      if (v === "pass" || v === "needs_attention" || v === "fail") return v;
      return "not_visible"; // not_in_frame, unassessable, unknown
    };

    parameterScores = stepParamNames.map((name) => {
      const ai = aiParamsByKey.get(normalizeParamKey(name));
      if (!ai) {
        return {
          name,
          is_assessable: false,
          status: "not_visible",
          score: null,
          expected_angle: null,
          found_in_photo_url: null,
          flagged: true,
          reason: "AI did not report on this parameter. Please check it manually.",
        };
      }
      const status = normalizeParamStatus(ai.status);
      const score =
        status === "not_visible" ? null : typeof ai.score === "number" ? Math.max(0, Math.min(100, Math.round(ai.score))) : null;
      return {
        name,
        is_assessable: status !== "not_visible",
        status,
        score,
        expected_angle: ai.expected_angle || null,
        found_in_photo_url: status === "not_visible" ? null : fieldPhotoUrlAt(ai.found_in_photo),
        flagged: status === "not_visible",
        reason: ai.reason || (status === "not_visible" ? "Not visible in any uploaded photo." : ""),
      };
    });

    const unverifiedParams = parameterScores.filter((p: any) => p.status === "not_visible");
    const failedParams = parameterScores.filter((p: any) => p.status === "fail");
    const needsReview = unverifiedParams.length > 0 || mismatchedAngles.length > 0 || hasMissingBenchmark;

    if (failedParams.length > 0) {
      rawScore = Math.min(rawScore, 50);
    }
    if (unverifiedParams.length > 0) {
      const names = unverifiedParams.map((p: any) => p.name).join(", ");
      if (!reasonVal.toLowerCase().includes("could not see")) {
        reasonVal = `${reasonVal} Could not see: ${names}. Needs checker review.`.trim();
      }
    }
    if (mismatchedAngles.length > 0 && !reasonVal.toLowerCase().includes("angle")) {
      reasonVal = `${reasonVal} Photo angle does not match: ${mismatchedAngles.map((m) => m.benchmark_label).join(", ")}.`.trim();
    }

    // Inject Timestamp & Anti-Spoofing parameter into breakdown
    const timestampParamScore = isStale ? 0 : 100;
    const timestampParamStatus = isStale ? "fail" : "pass";
    const timestampParamReason = isStale
      ? staleReasonMessage
      : detectedWatermark
        ? `Verified live capture with watermark timestamp (${detectedWatermark}).`
        : `Verified capture matching inspection date (${expectedDateStr}).`;

    parameterScores.unshift({
      name: "Timestamp & Anti-Spoofing",
      is_assessable: true,
      score: timestampParamScore,
      status: timestampParamStatus,
      reason: timestampParamReason,
      system: true,
    });

    if (isStale) {
      rawScore = Math.min(20, rawScore);
      reasonVal = staleReasonMessage;
    } else if (reasonVal && /missing watermark|gallery re-upload|watermark/i.test(reasonVal)) {
      // Clean up stray prompt references if the model mentioned watermarks on a valid same-day photo
      reasonVal = reasonVal.replace(/missing watermark[.,]?/gi, "").replace(/gallery re-upload[.,]?/gi, "").trim();
      if (!reasonVal) reasonVal = "Cleanliness evaluation completed successfully.";
    }

    const score = rawScore;
    const reason = reasonVal || "Cleanliness evaluation completed.";
    // Pass is decided by the rules, not only by the model: not stale, every angle photographed and matched,
    // every parameter seen and none failed, and score at or above the property's threshold.
    const pass =
      !isStale &&
      !needsReview &&
      failedParams.length === 0 &&
      score >= passThreshold &&
      (typeof parsed?.pass === "boolean" ? parsed.pass : true);

    // Persist the score, explanation, parameter scores, photo matches and the scorer's verdicts
    const updatePayload: Record<string, any> = {
      ai_cleanliness_score: score,
      ai_cleanliness_reason: reason,
      ai_parameter_scores: parameterScores,
      ai_reference_used: referenceUsed,
      ai_photo_matches: photoMatches,
      ai_analyzed_at: new Date().toISOString(),
      ai_pass: pass,
      ai_needs_review: needsReview,
    };

    let { error: updateError } = await admin.from("sop_completion_items").update(updatePayload).eq("id", completionItemId);

    if (updateError) {
      // Fallback in case the newer columns are not yet migrated in db (same as web)
      console.warn("[AI Score] Retrying update without ai_pass / ai_needs_review:", updateError.message);
      delete updatePayload.ai_pass;
      delete updatePayload.ai_needs_review;
      ({ error: updateError } = await admin.from("sop_completion_items").update(updatePayload).eq("id", completionItemId));
    }
    if (updateError) {
      console.warn("[AI Score] Retrying update without ai_photo_matches:", updateError.message);
      delete updatePayload.ai_photo_matches;
      await admin.from("sop_completion_items").update(updatePayload).eq("id", completionItemId);
    }

    return {
      status: 200,
      body: {
        success: true,
        score,
        reason,
        pass,
        needs_review: needsReview,
        is_stale_image: isStale,
        timestamp_detected: detectedWatermark,
        parameters: parameterScores,
        parameterScores,
        matches: photoMatches,
        angleMap: Array.isArray(parsed?.angle_map) ? parsed.angle_map : [],
        missingCount: missingBenchmarks.length,
        unverifiedCount: unverifiedParams.length,
        feedbackRulesUsed: feedbackRules.length,
        referenceUsed,
        modelUsed,
      },
    };
  } catch (err) {
    console.error("[AI Score] Error:", err instanceof Error ? err.message : err);
    return { status: 500, body: { error: err instanceof Error ? err.message : "Unknown error" } };
  }
}

/**
 * Score every photo step of a completion that has no AI score yet. Used when a completion is
 * submitted (status → completed), web completions/[completionId] PUT after(). Same gate as web
 * (isBackgroundScoringEnabled), then each item with force: true. At most BACKGROUND_CONCURRENCY
 * items run at once. Never throws.
 */
const BACKGROUND_CONCURRENCY = 3;

export async function scoreUnscoredItemsForCompletion(completionId: string, propertyId: string): Promise<void> {
  try {
    if (!(await isBackgroundScoringEnabled(propertyId))) return;

    const admin = createAdminClient();
    const { data: compItems } = await admin
      .from("sop_completion_items")
      .select("id, photo_url, photos, ai_cleanliness_score")
      .eq("completion_id", completionId);

    const unscored = (compItems || []).filter(
      (it: any) =>
        (it.photo_url || (Array.isArray(it.photos) && it.photos.length > 0)) &&
        (it.ai_cleanliness_score === null || it.ai_cleanliness_score === undefined),
    );

    // Web fires all items in parallel; a small worker pool keeps that speed inside the function's
    // time limit without running every sharp/vision job at once.
    const queue = [...unscored];
    const worker = async () => {
      for (let it = queue.shift(); it; it = queue.shift()) {
        const res = await scoreCompletionItem({ completionId, propertyId, completionItemId: it.id, force: true });
        if (res.status >= 400) console.warn("[Background AI Score] item not scored:", res.status, res.body?.error);
      }
    };
    await Promise.all(Array.from({ length: Math.min(BACKGROUND_CONCURRENCY, queue.length) }, worker));
  } catch (bgErr: any) {
    console.warn("[Background AI Score] Error:", bgErr?.message || bgErr);
  }
}
