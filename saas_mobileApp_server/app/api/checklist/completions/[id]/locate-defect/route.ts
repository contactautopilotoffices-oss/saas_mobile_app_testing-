import { NextRequest, NextResponse } from "next/server";
import Groq from "groq-sdk";
import sharp from "sharp";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { loadImageBuffer } from "@/lib/sop/checklistAiReview";
import { SCORING_ENGY_MODELS } from "@/lib/sop/visionModel";

export const maxDuration = 60;
export const runtime = "nodejs";

/**
 * POST /api/checklist/completions/[id]/locate-defect
 * Port of web POST /api/properties/[propertyId]/sop/completions/[completionId]/locate-defect
 * (web 0a686970 / 70d48887): on-demand visual defect localization. Asks the vision model for
 * 0-1000 normalized boxes ([ymin, xmin, ymax, xmax]) around one parameter's defect and returns them
 * for an overlay on the photo.
 * Body: { imageUrl, parameterName, defectDescription }
 * Web checks only sign-in; here the caller must also have access to the completion's property.
 * Models: same Engy list as the scorer (ENGY_VISION_MODEL, glm-5.3-flash, kimi-k3.1-pro), then Groq
 * llama-3.2-11b-vision-preview, as web.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id: completionId } = await params;

    const { data: completion } = await createAdminClient()
      .from("sop_completions")
      .select("id, property_id")
      .eq("id", completionId)
      .maybeSingle();
    if (!completion) return NextResponse.json({ error: "Completion not found" }, { status: 404 });

    const access = await getPropertyAccess(auth.user.id, completion.property_id);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const body = await request.json().catch(() => ({}));
    const imageUrl = typeof body.imageUrl === "string" ? body.imageUrl.trim() : "";
    const parameterName = typeof body.parameterName === "string" ? body.parameterName.trim() : "";
    const defectDescription = typeof body.defectDescription === "string" ? body.defectDescription.trim() : "";

    if (!imageUrl) {
      return NextResponse.json({ error: "imageUrl is required" }, { status: 400 });
    }
    if (!parameterName && !defectDescription) {
      return NextResponse.json({ error: "parameterName or defectDescription is required" }, { status: 400 });
    }

    // Load image buffer (handles /api/storage proxy as well as public URLs)
    const imageBuf = await loadImageBuffer(imageUrl);
    if (!imageBuf) {
      return NextResponse.json({ error: "Failed to download image" }, { status: 400 });
    }

    // Optimize image to max 640px for rapid spatial detection
    const resizedBuf = await sharp(imageBuf).resize({ width: 640, withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
    const base64Data = `data:image/jpeg;base64,${resizedBuf.toString("base64")}`;

    const engyKey = process.env.engy || process.env.COUNCIL_API_KEY;
    const engyBaseUrl = process.env.COUNCIL_BASE_URL || "https://api.engy.ai/v1";

    const promptText = `You are an expert facilities auditor and visual object detector.
Analyze this photo and locate any visual defects, compliance violations, dirt, damage, or issues related to:
Parameter: "${parameterName}"
Issue/Reason: "${defectDescription || parameterName}"

Instructions:
1. Locate the exact area(s) showing the defect or the parameter needing attention.
2. Return bounding boxes as normalized coordinates from 0 to 1000: [ymin, xmin, ymax, xmax].
   - ymin = top (0-1000)
   - xmin = left (0-1000)
   - ymax = bottom (0-1000)
   - xmax = right (0-1000)
3. If the defect is found, set "found": true and list each bounding box with a concise label (max 4 words).
4. If the item or defect is not present or cannot be clearly located in this photo, return "found": false and "boxes": [].

Respond ONLY with raw JSON:
{
  "found": true,
  "boxes": [
    {
      "box_2d": [ymin, xmin, ymax, xmax],
      "label": "short label"
    }
  ]
}`;

    let rawText = "";
    let modelUsed = "";

    if (engyKey) {
      for (const modelName of SCORING_ENGY_MODELS()) {
        if (rawText) break;
        try {
          const engyRes = await fetch(`${engyBaseUrl}/chat/completions`, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${engyKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              model: modelName,
              messages: [
                {
                  role: "system",
                  content: "You are an expert visual object detector. Output raw JSON only with normalized bounding boxes.",
                },
                {
                  role: "user",
                  content: [
                    { type: "text", text: promptText },
                    { type: "image_url", image_url: { url: base64Data } },
                  ],
                },
              ],
              max_tokens: 1500,
              temperature: 0.1,
              response_format: { type: "json_object" },
            }),
            signal: AbortSignal.timeout(20000),
          });

          if (engyRes.ok) {
            const data = await engyRes.json();
            const choiceMsg = data.choices?.[0]?.message;
            rawText = (choiceMsg?.content || "").trim();
            if (!rawText && choiceMsg?.reasoning_content) {
              const jsonMatch =
                choiceMsg.reasoning_content.match(/\{[\s\S]*"boxes"[\s\S]*\}/) ||
                choiceMsg.reasoning_content.match(/\{[\s\S]*"found"[\s\S]*\}/);
              if (jsonMatch) rawText = jsonMatch[0];
            }
            if (rawText) {
              modelUsed = `${modelName} (engy.ai)`;
              break;
            }
          }
        } catch (err: any) {
          console.warn(`[Locate Defect] Model ${modelName} failed:`, err?.message || err);
        }
      }
    }

    // Groq fallback if Engy did not produce a result (web uses its shared Groq keys; here the same
    // key env names the mobile scorer already uses)
    if (!rawText) {
      const groqApiKey = process.env.GROQ_API_KEY || process.env.GROQ_LAYOUT_API_KEY;
      if (groqApiKey) {
        try {
          const completionRes = await new Groq({ apiKey: groqApiKey }).chat.completions.create(
            {
              model: "llama-3.2-11b-vision-preview",
              messages: [
                { role: "system", content: "You are an expert visual defect detector. Return raw JSON only." },
                {
                  role: "user",
                  content: [
                    { type: "text", text: promptText },
                    { type: "image_url", image_url: { url: base64Data } },
                  ],
                },
              ],
              max_tokens: 1000,
              temperature: 0.1,
              response_format: { type: "json_object" },
            },
            { signal: AbortSignal.timeout(10000) },
          );
          rawText = completionRes.choices[0]?.message?.content ?? "";
          modelUsed = "llama-3.2-11b-vision-preview (groq)";
        } catch (groqErr: any) {
          console.warn("[Locate Defect] Groq fallback failed:", groqErr?.message || groqErr);
        }
      }
    }

    if (!rawText) {
      return NextResponse.json({ found: false, boxes: [], message: "No response from vision model" });
    }

    // Parse JSON response
    let parsed: any;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      const jsonMatch = rawText.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        try {
          parsed = JSON.parse(jsonMatch[0]);
        } catch {
          // unreadable
        }
      }
    }

    if (!parsed || typeof parsed !== "object") {
      return NextResponse.json({ found: false, boxes: [], raw: rawText });
    }

    // Validate and clamp bounding boxes
    const validBoxes = (Array.isArray(parsed.boxes) ? parsed.boxes : [])
      .map((b: any) => {
        const box = b.box_2d || b.box || b.bbox;
        if (!Array.isArray(box) || box.length !== 4) return null;
        const [ymin, xmin, ymax, xmax] = box.map(Number);
        if (isNaN(ymin) || isNaN(xmin) || isNaN(ymax) || isNaN(xmax)) return null;

        // Normalize 0-1 float to 0-1000 if model returned decimals
        const scale = ymin <= 1 && ymax <= 1 && xmin <= 1 && xmax <= 1 ? 1000 : 1;
        const clamped = [
          Math.max(0, Math.min(1000, Math.round(ymin * scale))),
          Math.max(0, Math.min(1000, Math.round(xmin * scale))),
          Math.max(0, Math.min(1000, Math.round(ymax * scale))),
          Math.max(0, Math.min(1000, Math.round(xmax * scale))),
        ] as [number, number, number, number];

        return { box_2d: clamped, label: String(b.label || parameterName).slice(0, 50) };
      })
      .filter(Boolean);

    return NextResponse.json({
      found: validBoxes.length > 0 || Boolean(parsed.found),
      boxes: validBoxes,
      model_used: modelUsed,
    });
  } catch (err: any) {
    console.error("[Locate Defect] Error:", err?.message || err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
