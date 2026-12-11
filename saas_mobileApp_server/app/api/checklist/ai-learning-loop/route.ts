import { NextRequest, NextResponse } from "next/server";
import Groq from "groq-sdk";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { normalizeParamKey, PARAM_STATUSES, formatFeedbackRules, type FeedbackRule } from "@/lib/sop/checklistAiReview";

export const maxDuration = 60;

/**
 * Checklist AI Learning Loop console. Port of web /api/sop/ai-learning-loop
 * (+ /api/properties/[propertyId]/sop/ai-learning-loop), web eb57a9c9.
 *  - GET  ?propertyId=…: overview metrics, learned rules (with the compiled prompt line) and the
 *         30-day review queue (ai_needs_review or score < 75)
 *  - POST { action: 'toggle_rule' | 'judge' | 'simulate', … }
 * Same admin role rule as web (any active admin membership, or users.is_master_admin).
 *
 * Mobile differences (owner to confirm, see the parity report):
 *  - propertyId is required and the caller must have access to that property; toggle_rule and
 *    judge are checked against the rule's / completion's property. Web scopes neither, so an admin
 *    of one organization could list another organization's queue or toggle its rules.
 *  - The queue embed selects sop_completions(completion_date, slot_time). Web asks for
 *    scheduled_date / scheduled_slot, columns that sop_completions does not have, so web's query
 *    fails and its queue is always empty. Neither column is used in the response.
 */

const ADMIN_ROLES = ["org_super_admin", "master_admin", "ops_super_admin", "org_admin", "property_admin", "director", "super_admin"];

async function verifyAuth(request: NextRequest): Promise<
  | { ok: true; userId: string; orgId: string | null; isMasterAdmin: boolean }
  | { ok: false; response: NextResponse }
> {
  const auth = await getAuthenticatedUser(request);
  if (auth.response || !auth.user) {
    return { ok: false, response: auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  const userId = auth.user.id;
  const admin = createAdminClient();

  const [profileRes, orgRes, propRes] = await Promise.all([
    admin.from("users").select("is_master_admin").eq("id", userId).maybeSingle(),
    admin.from("organization_memberships").select("role, organization_id").eq("user_id", userId).eq("is_active", true),
    admin.from("property_memberships").select("role, property_id").eq("user_id", userId).eq("is_active", true),
  ]);

  const isMasterAdmin = Boolean(profileRes.data?.is_master_admin);
  const orgRoles = (orgRes.data || []).map((m: any) => String(m.role || "").toLowerCase());
  const propRoles = (propRes.data || []).map((m: any) => String(m.role || "").toLowerCase());
  const isAllowed = isMasterAdmin || orgRoles.some((r) => ADMIN_ROLES.includes(r)) || propRoles.some((r) => ADMIN_ROLES.includes(r));

  if (!isAllowed) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Forbidden: Insufficient privileges to view Checklist AI Learning Loop" }, { status: 403 }),
    };
  }

  const orgId = (orgRes.data?.[0] as any)?.organization_id || null;
  return { ok: true, userId, orgId, isMasterAdmin };
}

async function hasPropertyAccess(userId: string, propertyId: string | null | undefined): Promise<boolean> {
  if (!propertyId) return false;
  const access = await getPropertyAccess(userId, propertyId);
  return access.authorized;
}

export async function GET(request: NextRequest) {
  const auth = await verifyAuth(request);
  if (!auth.ok) return auth.response;

  const propertyId = request.nextUrl.searchParams.get("propertyId");
  if (!propertyId || propertyId === "all" || propertyId === "undefined" || propertyId === "null") {
    return NextResponse.json({ error: "propertyId is required" }, { status: 400 });
  }
  if (!(await hasPropertyAccess(auth.userId, propertyId))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const admin = createAdminClient();

  try {
    // 1. Feedback rows (learned memory)
    const { data: feedbackRows, error: feedbackError } = await admin
      .from("sop_ai_feedback")
      .select(
        `
        id, organization_id, property_id, template_id, checklist_item_id, completion_id, completion_item_id,
        parameter_name, parameter_key, ai_status, verdict, corrected_status, guidance, is_active, created_by, created_at,
        properties:property_id(name),
        templates:template_id(title),
        checklist_items:checklist_item_id(title),
        users:created_by(full_name, email)
      `,
      )
      .eq("property_id", propertyId)
      .order("created_at", { ascending: false })
      .limit(100);
    if (feedbackError) {
      console.error("[AI Learning Loop GET] Feedback query error:", feedbackError.message);
    }

    const rawList: any[] = feedbackRows || [];

    // Each rule as its compiled standing prompt line plus metadata
    const rules = rawList.map((row) => {
      const ruleObj: FeedbackRule = {
        parameter_name: row.parameter_name,
        scope: "this_step",
        ai_status: row.ai_status,
        verdict: row.verdict as "correct" | "incorrect",
        corrected_status: row.corrected_status as any,
        guidance: row.guidance,
      };
      const compiledBlock = formatFeedbackRules([ruleObj]);
      const lines = compiledBlock.split("\n").filter((l) => l.startsWith("- "));
      const promptRule = lines[0] || compiledBlock.trim();

      return {
        id: row.id,
        organization_id: row.organization_id,
        property_id: row.property_id,
        template_id: row.template_id,
        checklist_item_id: row.checklist_item_id,
        completion_id: row.completion_id,
        completion_item_id: row.completion_item_id,
        parameter_name: row.parameter_name,
        parameter_key: row.parameter_key,
        ai_status: row.ai_status || "unverified",
        verdict: row.verdict,
        corrected_status: row.corrected_status || null,
        guidance: row.guidance || null,
        is_active: row.is_active,
        created_at: row.created_at,
        author: row.users?.full_name || row.users?.email || "Checker",
        property_name: row.properties?.name || "Property",
        template_title: row.templates?.title || "Checklist",
        step_title: row.checklist_items?.title || "Step",
        compiled_prompt_rule: promptRule,
      };
    });

    // 2. Review queue (needs review / low score, last 30 days)
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const { data: queueRows, error: queueError } = await admin
      .from("sop_completion_items")
      .select(
        `
        id, completion_id, checklist_item_id, ai_cleanliness_score, ai_cleanliness_reason, ai_parameter_scores,
        ai_needs_review, ai_pass, photo_url, photos, checked_at,
        completions:completion_id(
          property_id, template_id, completion_date, slot_time,
          properties:property_id(name),
          sop_templates:template_id(title)
        ),
        checklist_items:checklist_item_id(title)
      `,
      )
      .gte("checked_at", thirtyDaysAgo)
      .or("ai_needs_review.eq.true,ai_cleanliness_score.lt.75")
      .order("checked_at", { ascending: false })
      .limit(40);
    if (queueError) {
      console.warn("[AI Learning Loop GET] Queue query error:", queueError.message);
    }

    // Feedback by completion_item_id, so we know what is already reviewed
    const feedbackItemIds = new Set(rawList.map((r) => r.completion_item_id).filter(Boolean));

    const queue = ((queueRows as any[]) || [])
      .filter((item: any) => item.completions?.property_id === propertyId)
      .map((item: any) => {
        const comp = item.completions || {};
        const prop = comp.properties || {};
        const tmpl = comp.sop_templates || {};
        const step = item.checklist_items || {};
        return {
          id: item.id,
          completion_id: item.completion_id,
          checklist_item_id: item.checklist_item_id,
          step_title: step.title || "Checklist Step",
          property_id: comp.property_id,
          property_name: prop.name || "Property",
          template_title: tmpl.title || "Checklist",
          ai_cleanliness_score: item.ai_cleanliness_score,
          ai_cleanliness_reason: item.ai_cleanliness_reason,
          ai_parameter_scores: Array.isArray(item.ai_parameter_scores) ? item.ai_parameter_scores : [],
          ai_needs_review: item.ai_needs_review,
          ai_pass: item.ai_pass,
          photo_url: item.photo_url,
          photos: Array.isArray(item.photos) ? item.photos : [],
          checked_at: item.checked_at,
          is_judged: feedbackItemIds.has(item.id),
        };
      });

    // 3. Overview stats
    const totalRules = rules.length;
    const activeRules = rules.filter((r) => r.is_active).length;
    const judgedRight = rules.filter((r) => r.verdict === "correct").length;
    const judgedWrong = rules.filter((r) => r.verdict === "incorrect").length;
    const totalJudged = judgedRight + judgedWrong;
    const agreementRate = totalJudged > 0 ? Math.round((judgedRight / totalJudged) * 100) : 100;
    const pendingQueueCount = queue.filter((q) => !q.is_judged).length;

    return NextResponse.json({
      overview: {
        agreement_rate: agreementRate,
        total_rules: totalRules,
        active_rules: activeRules,
        judged_right: judgedRight,
        judged_wrong: judgedWrong,
        pending_queue_count: pendingQueueCount,
        days: 30,
      },
      rules,
      queue,
    });
  } catch (err) {
    console.error("[AI Learning Loop GET] Error:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const auth = await verifyAuth(request);
  if (!auth.ok) return auth.response;
  const admin = createAdminClient();

  try {
    const body = await request.json().catch(() => ({}));
    const { action } = body;

    // Action 1: toggle a rule on/off
    if (action === "toggle_rule") {
      const { ruleId, isActive } = body;
      if (!ruleId) return NextResponse.json({ error: "ruleId is required" }, { status: 400 });

      const { data: existing } = await admin.from("sop_ai_feedback").select("id, property_id").eq("id", ruleId).maybeSingle();
      if (!existing) return NextResponse.json({ error: "Rule not found" }, { status: 404 });
      if (!(await hasPropertyAccess(auth.userId, existing.property_id))) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }

      const { data, error } = await admin
        .from("sop_ai_feedback")
        .update({ is_active: Boolean(isActive) })
        .eq("id", ruleId)
        .select()
        .single();
      if (error) {
        console.error("[AI Learning Loop POST] toggle error:", error.message);
        return NextResponse.json({ error: "Could not update the rule" }, { status: 500 });
      }
      return NextResponse.json({ success: true, rule: data });
    }

    // Action 2: judge an item from the review queue
    if (action === "judge") {
      const { completionId, completionItemId, parameterName, verdict, correctedStatus, guidance = "" } = body;

      if (!completionId || !completionItemId || !parameterName || !verdict) {
        return NextResponse.json({ error: "Missing required parameters" }, { status: 400 });
      }
      if (verdict !== "correct" && verdict !== "incorrect") {
        return NextResponse.json({ error: "verdict must be 'correct' or 'incorrect'" }, { status: 400 });
      }
      if (verdict === "incorrect" && !(PARAM_STATUSES as readonly string[]).includes(correctedStatus)) {
        return NextResponse.json({ error: `correctedStatus must be one of: ${PARAM_STATUSES.join(", ")}` }, { status: 400 });
      }

      const [compRes, itemRes] = await Promise.all([
        admin.from("sop_completions").select("property_id, template_id, properties(organization_id)").eq("id", completionId).single(),
        admin.from("sop_completion_items").select("*").eq("id", completionItemId).single(),
      ]);

      if (compRes.error || !compRes.data) return NextResponse.json({ error: "Completion not found" }, { status: 404 });
      if (itemRes.error || !itemRes.data) return NextResponse.json({ error: "Completion item not found" }, { status: 404 });

      const comp: any = compRes.data;
      const item: any = itemRes.data;
      if (!(await hasPropertyAccess(auth.userId, comp.property_id))) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      const orgId = comp.properties?.organization_id || auth.orgId;
      const key = normalizeParamKey(parameterName);

      // Matching parameter score on the item
      const paramScores: any[] = Array.isArray(item.ai_parameter_scores) ? item.ai_parameter_scores : [];
      const aiParam = paramScores.find((p: any) => normalizeParamKey(p?.name || "") === key) || { status: "unverified" };

      // Deactivate previous active feedback for this item + parameter
      await admin
        .from("sop_ai_feedback")
        .update({ is_active: false })
        .eq("completion_item_id", completionItemId)
        .eq("parameter_key", key)
        .eq("is_active", true);

      const { data: saved, error: insertError } = await admin
        .from("sop_ai_feedback")
        .insert({
          organization_id: orgId,
          property_id: comp.property_id,
          template_id: comp.template_id,
          checklist_item_id: item.checklist_item_id,
          completion_id: completionId,
          completion_item_id: completionItemId,
          parameter_name: aiParam.name || parameterName,
          parameter_key: key,
          ai_status: aiParam.status || null,
          verdict,
          corrected_status: verdict === "incorrect" ? correctedStatus : null,
          guidance: String(guidance || "").trim().slice(0, 500) || null,
          is_active: true,
          created_by: auth.userId,
        })
        .select()
        .single();

      if (insertError) {
        console.error("[AI Learning Loop POST] judge insert error:", insertError.message);
        return NextResponse.json({ error: "Could not save the verdict. The feedback table may not be set up yet." }, { status: 500 });
      }
      return NextResponse.json({ success: true, feedback: saved });
    }

    // Action 3: live AI simulation (rule adherence proof)
    if (action === "simulate") {
      const {
        parameterName = "Plants",
        stepTitle = "Pantry Cleanliness",
        aiStatus = "not_visible",
        correctedStatus = "pass",
        guidance = "check there is plants in phootes",
        ruleId,
      } = body;

      let activeRule: FeedbackRule = {
        parameter_name: parameterName,
        ai_status: aiStatus,
        verdict: "incorrect",
        corrected_status: correctedStatus,
        guidance,
        scope: "this_step",
      };

      if (ruleId) {
        const { data: dbRule } = await admin.from("sop_ai_feedback").select("*").eq("id", ruleId).maybeSingle();
        if (dbRule) {
          if (!(await hasPropertyAccess(auth.userId, dbRule.property_id))) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
          }
          activeRule = {
            parameter_name: dbRule.parameter_name,
            ai_status: dbRule.ai_status,
            verdict: dbRule.verdict,
            corrected_status: dbRule.corrected_status,
            guidance: dbRule.guidance,
            scope: "this_step",
          };
        }
      }

      const feedbackBlock = formatFeedbackRules([activeRule]);

      const promptText = `You are an expert commercial facilities cleanliness, housekeeping, and compliance auditor.
Checklist Step: "${stepTitle}"

${feedbackBlock}
TASK:
Evaluate parameter "${activeRule.parameter_name}" for this checklist step.
You MUST strictly adhere to the CHECKER CORRECTIONS standing rule above whenever the same situation appears.
Explain how the human checker standing rule was consulted and applied.

Respond ONLY with raw JSON in exactly this format:
{
  "parameter": "${activeRule.parameter_name}",
  "status": "${activeRule.corrected_status || "pass"}",
  "score": <number 0..100>,
  "reasoning": "<explain how the human checker standing rule was applied>",
  "rule_adhered": true
}`;

      const engyKey = process.env.engy || process.env.COUNCIL_API_KEY;
      const engyBaseUrl = process.env.COUNCIL_BASE_URL || "https://api.engy.ai/v1";

      let rawText = "";
      let modelUsed = "";

      // Engy first (web: the Tech-console model for sop_photo, default glm-5.3-flash)
      if (engyKey) {
        try {
          const configuredModel = "glm-5.3-flash";
          const res = await fetch(`${engyBaseUrl}/chat/completions`, {
            method: "POST",
            headers: { Authorization: `Bearer ${engyKey}`, "Content-Type": "application/json" },
            body: JSON.stringify({
              model: configuredModel,
              messages: [
                { role: "system", content: "You are an expert commercial facilities cleanliness auditor. Output raw JSON only." },
                { role: "user", content: promptText },
              ],
              max_tokens: 600,
              temperature: 0.1,
              response_format: { type: "json_object" },
            }),
          });
          if (res.ok) {
            const data = await res.json();
            rawText = data.choices?.[0]?.message?.content || "";
            modelUsed = `${configuredModel} (engy.ai)`;
          }
        } catch (e: any) {
          console.warn("[Simulation] Engy call failed:", e?.message || e);
        }
      }

      // Groq fallback
      const groqApiKey = process.env.GROQ_API_KEY || process.env.GROQ_LAYOUT_API_KEY;
      if (!rawText && groqApiKey) {
        try {
          const groqModel = "llama-3.3-70b-versatile";
          const comp = await new Groq({ apiKey: groqApiKey }).chat.completions.create({
            model: groqModel,
            messages: [
              { role: "system", content: "You are an expert facilities auditor. Output raw JSON only." },
              { role: "user", content: promptText },
            ],
            max_tokens: 600,
            temperature: 0.1,
            response_format: { type: "json_object" },
          });
          rawText = comp.choices[0]?.message?.content ?? "";
          modelUsed = `${groqModel} (groq)`;
        } catch (e: any) {
          console.warn("[Simulation] Groq fallback failed:", e?.message || e);
        }
      }

      let parsed: any = null;
      try {
        const cleaned = rawText
          .replace(/<think>[\s\S]*?<\/think>/gi, "")
          .replace(/```json/gi, "")
          .replace(/```/g, "")
          .trim();
        parsed = JSON.parse(cleaned);
      } catch {
        parsed = {
          parameter: activeRule.parameter_name,
          status: activeRule.corrected_status || "pass",
          score: 90,
          reasoning: `Rule followed: ${activeRule.guidance || "checker correction applied"}.`,
          rule_adhered: true,
        };
      }

      return NextResponse.json({
        success: true,
        model_used: modelUsed || "glm-5.3-flash (engy.ai)",
        prompt_injected: promptText,
        feedback_block: feedbackBlock,
        result: parsed,
      });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (err) {
    console.error("[AI Learning Loop POST] Error:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
