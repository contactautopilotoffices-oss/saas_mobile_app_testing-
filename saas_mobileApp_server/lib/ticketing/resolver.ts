/**
 * Ticket Classifier Resolver — port of web saas_one backend/lib/ticketing/resolver.ts (HEAD 2026-11-24: c9b88976, plus
 * the organisation's approved sorting rules 10c73d4f and the IT team rule 30096491).
 *
 * Owner 2026-11-15: "i want everything to go to the llm model ... and it must be configurable from the brain".
 * 1. The AI sorts every ticket (aiClassifier.ts): category from the real category list, team, priority, risk, reason.
 *    The model is the "Sorting new tickets" job in Brain → AI models; backups are tried in order.
 * 2. Only when every model fails do the old keyword rules (classifyTicketEnhanced) decide, so no ticket is stuck.
 * 3. Log to database (ticket_classification_logs), naming the model that answered.
 * The keyword scores and the confidence zone are still worked out, but only for that fallback and for the log.
 *
 * Mobile differences, on purpose: the log is written with createAdminClient(); web's webhook events
 * (emitWebhook 'llm.invoked' / 'ticket.categorized') are not sent, as before this change (the mobile server has no
 * ticket webhooks module). Web's "Ticket sorting learns" switch (sortLearningRun / ticket_sort_traces, Brain →
 * Switches, default off) is not ported: the mobile server always sorts the way web does with that switch off.
 */

import { createAdminClient } from "@/lib/supabase/admin";
import { classifyTicketEnhanced, classifyTicket, type EnhancedClassificationResult, type SkillGroup } from "./classifyTicket";
import { analyzeConfidence, type ConfidenceAnalysis, type ClassificationZone } from "./confidence";
import {
  classifyWithAi,
  classifyManyWithAi,
  loadCategoryOptions,
  loadCorrections,
  type AiDeps,
  type AiVerdict,
  type CategoryOption,
  type Correction
} from "./aiClassifier";
import { activeRulesText } from "./sortRulesStore";
import { getOrgItMembers, itRuleFor, withoutIt, IT_TEAM, type ItMember } from "./itRule";

export type DecisionSource = "rule" | "llm" | "human";

export interface ResolvedClassification {
  // Final result
  issue_code: string | null;
  skill_group: SkillGroup;
  confidence: "high" | "low";

  // Decision metadata
  zone: ClassificationZone;
  decisionSource: DecisionSource;
  llmUsed: boolean;
  llmEnhanced: boolean; // True if LLM was used AND its result was accepted

  // For frontend display
  enhancedClassification: boolean;
  secondary_category_code?: string | null;
  risk_flag?: string | null;
  llm_reasoning?: string | null;
  priority?: string | null;
  /**
   * Owner 2026-11-15: the AI's own rating of how sure it is, 0–100, saved as the ticket's confidence_score and shown as
   * "72% (Medium)". Not set when the keyword rules sorted the ticket (the caller then keeps its old value).
   */
  confidenceScore?: number;

  // Original rule result (for logging)
  ruleResult: EnhancedClassificationResult;
  confidenceAnalysis: ConfidenceAnalysis;

  // LLM details (if used)
  llmResult?: {
    /** The model that answered (catalog id, e.g. 'anthropic:claude-haiku-5-5'). */
    model?: string;
    selectedBucket: string;
    secondaryBucket?: string | null;
    priority?: string;
    riskFlag?: string | null;
    reason: string;
    latencyMs: number;
    usage?: {
      prompt_tokens: number;
      completion_tokens: number;
      total_tokens: number;
    };
  };
}

export interface ClassificationLogEntry {
  ticket_id: string;
  rule_top_bucket: string;
  rule_scores: Record<string, number>;
  rule_margin: number;
  entropy: number;
  llm_used: boolean;
  llm_bucket?: string;
  llm_secondary_bucket?: string | null;
  llm_risk_flag?: string | null;
  llm_reason?: string;
  llm_latency_ms?: number;
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  final_bucket: string;
  decision_source: DecisionSource;
  zone: ClassificationZone;
}

export interface ResolveOptions {
  /** The ticket's property: the AI then chooses from that property's categories plus the shared ones. */
  propertyId?: string | null;
  /** The ticket's organisation: the AI is shown that organisation's past corrections (Brain → Review → Tickets). */
  organizationId?: string | null;
  /** For tests: the model transport, the model list, the category list and the corrections. */
  deps?: AiDeps;
  categories?: CategoryOption[];
  corrections?: Correction[];
  /** For tests: the organisation's approved sorting rules (sortRules.ts). Default: read from the database. */
  rules?: string | null;
  /** For tests: the organisation's IT-role members (itRule.ts). Default: read from the database when needed. */
  itMembers?: ItMember[];
}

const TITLE_PRIORITY: Record<string, string> = { low: "Low", medium: "Medium", high: "High", urgent: "Urgent" };

/**
 * Main resolver function. The second argument used to be the category's priority as a hint for the model; that is no
 * longer needed (the model sees every category's usual priority), so a string there is accepted and ignored.
 */
export async function resolveClassification(ticketText: string, options?: string | ResolveOptions): Promise<ResolvedClassification> {
  const opts: ResolveOptions = typeof options === "object" && options ? options : {};

  // The keyword rules: only the fallback now, and the scores for the log.
  const ruleResult = classifyTicketEnhanced(ticketText);
  const confidenceAnalysis = analyzeConfidence(ruleResult, ticketText);

  // Default response (rule-based)
  const finalResult: ResolvedClassification = {
    issue_code: ruleResult.issue_code,
    skill_group: ruleResult.skill_group,
    confidence: ruleResult.confidence,
    zone: confidenceAnalysis.zone,
    decisionSource: "rule",
    llmUsed: false,
    llmEnhanced: false,
    enhancedClassification: false,
    ruleResult,
    confidenceAnalysis
  };

  // Owner 2026-11-20: the IT rule comes first (itRule.ts). A ticket that tags the IT person goes to the
  // IT team: one IT category, or the AI chooses among the IT categories only. Every other ticket is sorted by the AI
  // without the IT categories, so nothing else lands in IT.
  let allCategories: CategoryOption[] = [];
  try { allCategories = opts.categories ?? await loadCategoryOptions(opts.propertyId); } catch { allCategories = []; }
  const it = await itRuleFor(ticketText, allCategories, opts.propertyId, opts.itMembers);
  if (it) {
    finalResult.issue_code = it.fallback.code;
    finalResult.skill_group = IT_TEAM;
    finalResult.confidence = "high";
    finalResult.llm_reasoning = it.reason;
    if (it.categories.length > 1) {
      try {
        const rules = opts.rules !== undefined ? opts.rules : await activeRulesText(opts.organizationId);
        const corrections = opts.corrections ?? await loadCorrections(opts.organizationId);
        const sorted = await classifyWithAi(ticketText, it.categories, opts.deps, corrections, rules);
        applyAi(finalResult, sorted.verdict, sorted.model, sorted.latencyMs, sorted.tokensIn, sorted.tokensOut);
        finalResult.issue_code = sorted.verdict.code ?? it.fallback.code;
        finalResult.llm_reasoning = `${it.reason} ${sorted.verdict.reason}`.trim();
      } catch (err) {
        console.warn("[Resolver] AI could not choose the IT category; using the default one:", err instanceof Error ? err.message.slice(0, 300) : err);
      }
    }
    finalResult.skill_group = IT_TEAM;
    return finalResult;
  }

  // The AI sorts every ticket. Any failure (no key, every model down, only bad answers) leaves the rules' answer.
  const categories: CategoryOption[] = withoutIt(allCategories);
  // 2026-11-19: the organisation's approved sorting rules (none until a person approves a version on web).
  const rules = opts.rules !== undefined ? opts.rules : await activeRulesText(opts.organizationId);
  try {
    const [cats, corrections] = await Promise.all([
      categories.length ? Promise.resolve(categories) : (opts.categories ? Promise.resolve(opts.categories) : loadCategoryOptions(opts.propertyId)).then(withoutIt),
      opts.corrections ?? loadCorrections(opts.organizationId)
    ]);
    const sorted = await classifyWithAi(ticketText, cats, opts.deps, corrections, rules);
    applyAi(finalResult, sorted.verdict, sorted.model, sorted.latencyMs, sorted.tokensIn, sorted.tokensOut);
    if (sorted.failures.length) console.warn(`[Resolver] ticket sorted by ${sorted.model} after ${sorted.failures.length} model(s) failed`);
  } catch (err) {
    console.warn("[Resolver] AI sorting failed; the keyword rules decide this ticket:", err instanceof Error ? err.message.slice(0, 500) : err);
  }

  return finalResult;
}

/** Writes an AI verdict onto a resolution with the model's details (one ticket). Web also emits 'llm.invoked' here. */
function applyAi(r: ResolvedClassification, v: AiVerdict, model: string, latencyMs: number, tokensIn: number, tokensOut: number): void {
  applyVerdict(r, v);
  r.llmResult = {
    model,
    selectedBucket: v.team,
    secondaryBucket: null,
    priority: TITLE_PRIORITY[v.priority],
    riskFlag: v.risk,
    reason: v.reason,
    latencyMs,
    usage: { prompt_tokens: tokensIn, completion_tokens: tokensOut, total_tokens: tokensIn + tokensOut }
  };
}

/** Writes an AI verdict onto a resolution (shared by single tickets and bulk import). */
function applyVerdict(r: ResolvedClassification, v: AiVerdict): void {
  r.issue_code = v.code;
  r.skill_group = v.team;
  r.confidence = v.vague ? "low" : "high";
  r.decisionSource = "llm";
  r.llmUsed = true;
  r.llmEnhanced = true;
  r.enhancedClassification = true;
  r.secondary_category_code = null;
  r.risk_flag = v.risk;
  r.llm_reasoning = v.reason;
  r.priority = TITLE_PRIORITY[v.priority];
  r.confidenceScore = v.confidence;
}

/** One bulk-import row, sorted. `priority` is the AI's (lowercase), null when the keyword rules decided. */
export interface ImportSorting {
  issue_code: string | null;
  skill_group: SkillGroup;
  confidence: "high" | "low";
  priority: string | null;
  risk_flag: string | null;
  reasoning: string | null;
  /** The AI's own 0–100 rating; null when the keyword rules sorted the row. */
  confidenceScore: number | null;
  source: DecisionSource;
}

/**
 * Bulk import (Snags upload): the AI sorts the rows several at a time; a row it gave no usable answer for is sorted by
 * the keyword rules, as every row was before. Never throws.
 */
export async function resolveImportRows(texts: readonly string[], options: ResolveOptions = {}): Promise<ImportSorting[]> {
  let categories: CategoryOption[] = [];
  let corrections: Correction[] = [];
  try {
    [categories, corrections] = await Promise.all([
      options.categories ?? loadCategoryOptions(options.propertyId),
      options.corrections ?? loadCorrections(options.organizationId)
    ]);
  } catch (err) {
    console.warn("[Resolver] category list unavailable for bulk import:", err instanceof Error ? err.message : err);
  }
  const rules = options.rules !== undefined ? options.rules : await activeRulesText(options.organizationId);
  // Owner 2026-11-20: rows that tag the IT person go to the IT team (itRule.ts), sorted among the IT
  // categories only; the AI sorts the other rows without the IT categories.
  const members = options.itMembers ?? (texts.some(t => t.includes("@")) && options.propertyId ? await getOrgItMembers(options.propertyId) : []);
  const itRows = await Promise.all(texts.map(t => itRuleFor(t, categories, options.propertyId, members)));
  const itIdx = texts.map((_, i) => i).filter(i => itRows[i]);
  const otherIdx = texts.map((_, i) => i).filter(i => !itRows[i]);
  const ai: Array<{ verdict: AiVerdict; model: string } | null> = texts.map(() => null);
  const others = await classifyManyWithAi(otherIdx.map(i => texts[i]), withoutIt(categories), options.deps, corrections, rules);
  otherIdx.forEach((i, k) => { ai[i] = others[k]; });
  const itChoice = itRows.find(r => r && r.categories.length > 1)?.categories ?? [];
  if (itIdx.length && itChoice.length > 1) {
    const its = await classifyManyWithAi(itIdx.map(i => texts[i]), itChoice, options.deps, corrections, rules);
    itIdx.forEach((i, k) => { ai[i] = its[k]; });
  }
  return texts.map((text, i) => {
    const itRow = itRows[i];
    if (itRow) {
      const v = ai[i]?.verdict;
      if (v?.code) return { issue_code: v.code, skill_group: IT_TEAM, confidence: v.vague ? "low" as const : "high" as const, priority: v.priority, risk_flag: v.risk, reasoning: `${itRow.reason} ${v.reason}`.trim(), confidenceScore: v.confidence, source: "llm" as const };
      return { issue_code: itRow.fallback.code, skill_group: IT_TEAM, confidence: "high" as const, priority: null, risk_flag: null, reasoning: itRow.reason, confidenceScore: null, source: "rule" as const };
    }
    const hit = ai[i];
    if (hit) {
      const v = hit.verdict;
      return { issue_code: v.code, skill_group: v.team, confidence: v.vague ? "low" : "high", priority: v.priority, risk_flag: v.risk, reasoning: v.reason, confidenceScore: v.confidence, source: "llm" as const };
    }
    const kw = classifyTicket(text);
    return { issue_code: kw.issue_code, skill_group: kw.skill_group, confidence: kw.confidence, priority: null, risk_flag: null, reasoning: null, confidenceScore: null, source: "rule" as const };
  });
}

export async function logClassification(ticketId: string, resolution: ResolvedClassification): Promise<void> {
  try {
    const admin = createAdminClient();
    const entry: ClassificationLogEntry = {
      ticket_id: ticketId,
      rule_top_bucket: resolution.ruleResult.skill_group,
      rule_scores: resolution.ruleResult.scores,
      rule_margin: resolution.ruleResult.margin,
      entropy: resolution.confidenceAnalysis.entropy,
      llm_used: resolution.llmUsed,
      llm_bucket: resolution.llmResult?.selectedBucket,
      llm_secondary_bucket: resolution.llmResult?.secondaryBucket,
      llm_risk_flag: resolution.llmResult?.riskFlag,
      // The table has no model column (no migration for this): the model that answered is named after the reason.
      llm_reason: resolution.llmResult ? `${resolution.llmResult.reason}${resolution.llmResult.model ? ` [${resolution.llmResult.model}]` : ""}` : undefined,
      llm_latency_ms: resolution.llmResult?.latencyMs,
      prompt_tokens: resolution.llmResult?.usage?.prompt_tokens,
      completion_tokens: resolution.llmResult?.usage?.completion_tokens,
      total_tokens: resolution.llmResult?.usage?.total_tokens,
      final_bucket: resolution.skill_group,
      decision_source: resolution.decisionSource,
      zone: resolution.zone
    };

    const { error } = await admin.from("ticket_classification_logs").insert(entry);
    if (error) {
      console.error("[saas-mobile-server] classification log insert failed:", error);
    }
  } catch (error) {
    console.error("[saas-mobile-server] classification log error:", error);
  }
}
