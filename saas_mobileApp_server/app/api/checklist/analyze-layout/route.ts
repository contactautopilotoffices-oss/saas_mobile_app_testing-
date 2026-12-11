import { NextRequest, NextResponse } from "next/server";
import Groq from "groq-sdk";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";

export const maxDuration = 60;
export const runtime = "nodejs";

const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];

/**
 * POST /api/checklist/analyze-layout
 * Port of web POST /api/properties/[propertyId]/sop/analyze-layout (AI template generator from a
 * floor plan / building layout). Same model (qwen/qwen3.6-27b on Groq), prompt, parameters,
 * key env (GROQ_API_KEY or GROQ_LAYOUT_API_KEY) and response shape { success, suggestions, total }.
 *
 * Mobile sends JSON { propertyId, imageBase64, contentType } instead of multipart form-data
 * (same convention as the other mobile upload routes). Web only checks sign-in; here the caller
 * must also have access to the property.
 */
export async function POST(request: NextRequest) {
  const auth = await getAuthenticatedUser(request);
  if (auth.response || !auth.user) {
    return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await request.json().catch(() => ({}));
    const propertyId = body?.propertyId || body?.property_id;
    if (!propertyId) return NextResponse.json({ error: "Missing propertyId" }, { status: 400 });
    const access = await getPropertyAccess(auth.user.id, String(propertyId));
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const contentType = String(body?.contentType || "image/jpeg").toLowerCase();
    const imageBase64 = typeof body?.imageBase64 === "string" ? body.imageBase64.replace(/^data:[^;]+;base64,/, "") : "";

    if (!imageBase64) {
      return NextResponse.json({ error: "No image provided" }, { status: 400 });
    }
    if (!ALLOWED_TYPES.includes(contentType)) {
      return NextResponse.json({ error: "Only JPEG, PNG, WebP, or GIF images are supported" }, { status: 400 });
    }

    const imageUrl = `data:${contentType};base64,${imageBase64}`;

    const apiKey = process.env.GROQ_API_KEY || process.env.GROQ_LAYOUT_API_KEY;
    if (!apiKey) {
      return NextResponse.json({ error: "Layout AI service not configured" }, { status: 503 });
    }
    const groq = new Groq({ apiKey });

    const completion = await groq.chat.completions.create({
      model: "qwen/qwen3.6-27b",
      messages: [
        {
          role: "user",
          content: [
            { type: "image_url", image_url: { url: imageUrl } },
            {
              type: "text",
              text: `You are a building facilities management expert. Analyze this building floor plan image and identify all distinct areas or rooms visible.

For each area you identify, suggest 1-3 relevant SOP (Standard Operating Procedure) checklist templates that maintenance or operations staff would typically need.

Return ONLY a valid JSON array with no markdown, no explanation, just the raw JSON. Format:
[
  {
    "area": "Area/Room Name",
    "floor": "Floor level or zone (e.g. Ground Floor, Level 1, Basement, Rooftop)",
    "category": "cleaning|maintenance|safety|security|inspection",
    "templates": [
      {
        "title": "Template Title",
        "description": "Brief description of what this checklist covers",
        "frequency": "every_1_hour|every_2_hours|every_3_hours|every_4_hours|every_6_hours|every_8_hours|every_12_hours|daily|weekly|monthly|on_demand",
        "items": [
          { "title": "Checklist item", "type": "checkbox" },
          { "title": "Another item", "type": "checkbox" }
        ]
      }
    ]
  }
]

Important rules:
- Include only areas clearly visible in the floor plan
- Suggest practical, realistic checklists for each area
- Items should be specific and actionable (3-8 items per template)
- Categories: cleaning, maintenance, safety, security, inspection
- For high-traffic or safety-critical areas (lobby, parking, gym, pool, corridors), prefer hourly frequencies like every_2_hours or every_3_hours
- Use daily/weekly/monthly for routine maintenance; on_demand for irregular tasks
- If the image is not a floor plan, return an empty array []`,
            },
          ],
        },
      ],
      max_tokens: 4096,
      temperature: 0.3,
    });

    let rawText = completion.choices[0]?.message?.content ?? "[]";
    rawText = rawText.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();

    // Extract JSON from response (handle cases where model wraps it)
    let suggestions: any[] = [];
    try {
      suggestions = JSON.parse(rawText);
    } catch {
      const match = rawText.match(/\[[\s\S]*\]/);
      if (match) {
        try {
          suggestions = JSON.parse(match[0]);
        } catch {
          suggestions = [];
        }
      }
    }

    if (!Array.isArray(suggestions)) suggestions = [];

    return NextResponse.json({ success: true, suggestions, total: suggestions.length });
  } catch (err: any) {
    console.error("[Layout Analyzer] Error:", err?.message || err);
    return NextResponse.json({ error: err?.message || "Failed to analyze layout" }, { status: 500 });
  }
}
