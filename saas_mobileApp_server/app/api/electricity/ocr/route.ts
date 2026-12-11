import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { istToday } from "../_lib/facility";

/**
 * POST /api/electricity/ocr  (multipart: propertyId, meterId, photo)
 *
 * Mobile counterpart of what web does in two steps from ElectricityLoggerCard:
 *  1. upload the (already compressed) photo to the public `meter-readings` bucket
 *     as `<meterId>_<ms>.<ext>` and take its public URL;
 *  2. POST /api/ocr/meter — same provider, model, prompts and parameters
 *     (Groq chat completions, qwen/qwen3.8-27b, temperature 0.1, json_object), the
 *     same kWh -> kVAh power-factor conversion, ocr_audit_logs rows, and the same
 *     "shadow entry": today's reading for the meter is stored/updated with the OCR
 *     value and ocr_status 'pending' (opening = meter.last_reading).
 * "Today" is the IST business date here (web uses the UTC date).
 * Returns the OCR content plus photo_url; on an OCR failure the photo_url is still
 * returned (status 502) so the app can keep the photo, as web keeps it.
 */

const GROQ_API_URL = "https://api.groq.com/openai/v1/chat/completions";
const MODEL = "qwen/qwen3.8-27b";
const BUCKET = "meter-readings";
const MAX_BYTES = 8 * 1024 * 1024;

const SYSTEM_PROMPT = `You are a specialized OCR tool for electricity meters.
Your goal is to extract the cumulative numeric reading (kVAh or kWh) ONLY from the DIGITAL LCD DISPLAY.

CRITICAL INSTRUCTIONS:
1. IGNORE any handwritten labels, stickers, brown tape, or Sharpie marks on the meter casing.
2. ONLY extract digits from the backlit Digital LCD screen.
3. Electricity meters typically cycle through screens. If the screen shows "kW", "MD", "TIME", or "DATE", it is NOT the reading.
4. Locate the digits that correspond to "kVAh" or "kWh".
5. Return ONLY a valid JSON object: {"reading": number, "confidence": number, "unit": "kWh" | "kVAh" | "unknown", "is_blurry": boolean, "digits_found": string[]}
6. If the LCD is off or not showing digits, set confidence below 10%.`;

const USER_PROMPT = "Extract the cumulative reading and the unit (kVAh vs kWh) specifically from the digital LCD screen in this photo.";

const EXT_BY_TYPE: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
};

export async function POST(request: NextRequest) {
  let photoUrl: string | null = null;
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return NextResponse.json({ error: "Expected a multipart upload" }, { status: 400 });
    }
    const propertyId = String(form.get("propertyId") || "");
    const meterId = String(form.get("meterId") || "");
    const photo = (form.get("photo") || form.get("file")) as File | null;
    if (!propertyId || !meterId) return NextResponse.json({ error: "propertyId and meterId are required" }, { status: 400 });
    if (!photo || typeof (photo as any).arrayBuffer !== "function") return NextResponse.json({ error: "No photo provided" }, { status: 400 });
    if (photo.size > MAX_BYTES) return NextResponse.json({ error: "Photo is too large (max 8 MB)" }, { status: 400 });

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const admin = createAdminClient();
    const { data: meter } = await admin
      .from("electricity_meters")
      .select("id, default_power_factor, last_reading")
      .eq("id", meterId)
      .eq("property_id", propertyId)
      .maybeSingle();
    if (!meter) return NextResponse.json({ error: "Meter not found in this property" }, { status: 404 });

    // 1. Upload
    const type = (photo.type || "image/jpeg").toLowerCase();
    const ext = EXT_BY_TYPE[type] || "jpg";
    const filePath = `${meterId}_${Date.now()}.${ext}`;
    const buffer = Buffer.from(await photo.arrayBuffer());
    const { error: uploadError } = await admin.storage.from(BUCKET).upload(filePath, buffer, { contentType: type, upsert: false });
    if (uploadError) {
      console.error("[saas-mobile-server] meter photo upload error:", uploadError.message);
      return NextResponse.json({ error: "Photo upload failed" }, { status: 500 });
    }
    photoUrl = admin.storage.from(BUCKET).getPublicUrl(filePath).data.publicUrl;

    // 2. OCR (web /api/ocr/meter)
    await admin.from("ocr_audit_logs").insert({
      property_id: propertyId,
      event_type: "process_start",
      payload: { meter_id: meterId, imageUrl: photoUrl },
    });

    const apiKey = process.env.GROQ_API_KEY;
    if (!apiKey) {
      return NextResponse.json({ error: "OCR is not configured", photo_url: photoUrl }, { status: 503 });
    }
    const response = await fetch(GROQ_API_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          {
            role: "user",
            content: [
              { type: "text", text: USER_PROMPT },
              { type: "image_url", image_url: { url: photoUrl } },
            ],
          },
        ],
        temperature: 0.1,
        response_format: { type: "json_object" },
      }),
    });
    if (!response.ok) {
      // Status only; the provider's error body is not returned to the app
      console.error("[saas-mobile-server] meter OCR provider status:", response.status);
      return NextResponse.json({ error: "Failed to process OCR", photo_url: photoUrl }, { status: 502 });
    }
    const data = await response.json();
    let content: any;
    try {
      content = JSON.parse(data?.choices?.[0]?.message?.content || "{}");
    } catch {
      return NextResponse.json({ error: "Failed to process OCR", photo_url: photoUrl }, { status: 502 });
    }

    // 3. Conversion + shadow entry (web 3.1-3.6)
    const readingDate = istToday();
    const pf = Number(meter.default_power_factor) || 0.95;
    const openingReading = Number(meter.last_reading) || 0;
    let finalReading = typeof content.reading === "number" ? content.reading : Number(content.reading) || null;
    let conversionApplied = false;
    if (content.unit === "kWh" && finalReading) {
      finalReading = Number((finalReading / pf).toFixed(2));
      conversionApplied = true;
    }

    let multiplierId: string | null = null;
    let multiplierValue = 1;
    const { data: multData } = await admin.rpc("get_active_multiplier", { p_meter_id: meterId, p_date: readingDate });
    const activeMult = (multData as any[] | null)?.[0];
    if (activeMult) {
      multiplierId = activeMult.id;
      multiplierValue = Number(activeMult.multiplier_value) || 1;
    }
    let tariffId: string | null = null;
    let tariffRate = 0;
    const { data: tariffData } = await admin.rpc("get_active_grid_tariff", { p_property_id: propertyId, p_date: readingDate });
    const activeTariff = (tariffData as any[] | null)?.[0];
    if (activeTariff) {
      tariffId = activeTariff.id;
      tariffRate = Number(activeTariff.rate_per_unit) || 0;
    }
    const finalUnits = ((finalReading || 0) - openingReading) * multiplierValue;

    await admin.from("ocr_audit_logs").insert({
      property_id: propertyId,
      event_type: "process_success",
      payload: {
        meter_id: meterId,
        content: { ...content, final_reading: finalReading, conversion_applied: conversionApplied, pf_used: pf },
        photo_url: photoUrl,
        usage: data?.usage,
      },
    });

    const readingData = {
      meter_id: meterId,
      property_id: propertyId,
      opening_reading: openingReading,
      closing_reading: finalReading || 0,
      ocr_reading: finalReading,
      ocr_confidence: content.confidence ?? null,
      ocr_unit_detected: content.unit ?? null,
      photo_url: photoUrl,
      ocr_status: "pending",
      reading_date: readingDate,
      created_by: auth.user.id,
      multiplier_id: multiplierId,
      multiplier_value_used: multiplierValue,
      tariff_id: tariffId,
      tariff_rate_used: tariffRate,
      final_units: finalUnits,
      computed_cost: finalUnits * tariffRate,
      ocr_raw_response: { ...content, conversion_applied: conversionApplied, pf_used: pf },
    };
    const { data: existing } = await admin
      .from("electricity_readings")
      .select("id")
      .eq("meter_id", meterId)
      .eq("reading_date", readingDate)
      .maybeSingle();
    const dbResult = existing?.id
      ? await admin.from("electricity_readings").update(readingData).eq("id", existing.id)
      : await admin.from("electricity_readings").insert(readingData);
    if (dbResult.error) {
      console.error("[saas-mobile-server] OCR shadow entry error:", dbResult.error.message);
      return NextResponse.json({ error: "Failed to process OCR", photo_url: photoUrl }, { status: 500 });
    }

    return NextResponse.json({
      ...content,
      reading: finalReading,
      conversion_applied: conversionApplied,
      pf_used: pf,
      photo_url: photoUrl,
    });
  } catch (error) {
    console.error("[saas-mobile-server] meter OCR error:", error);
    return NextResponse.json({ error: "Failed to process OCR", photo_url: photoUrl }, { status: 500 });
  }
}
