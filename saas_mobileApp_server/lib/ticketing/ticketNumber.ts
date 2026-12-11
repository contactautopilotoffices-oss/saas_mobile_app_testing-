import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Port of web backend/lib/ticketing/ticketNumberService.ts (PR #163), kept line-for-line so
 * web and mobile hand out the same ORG-PROP-NNN numbers.
 *
 * Like web, the number is computed here (highest sequence among the property's last 100
 * tickets, falling back to the property's ticket count) and inserted as-is. Because it does
 * not start with "TKT-", the BEFORE INSERT trigger trg_generate_ticket_number leaves it alone
 * and does not advance ticket_property_sequences — exactly what web does.
 */

/**
 * Organization initials: 'Autopilot Offices' -> 'AP', 'tcs' -> 'TCS', otherwise the first
 * letter of each word (single word -> first 3 letters).
 */
export function deriveOrgInitials(orgName?: string | null): string {
  if (!orgName) return "AP";
  const trimmed = orgName.trim();
  if (trimmed.toLowerCase().includes("autopilot")) return "AP";
  if (trimmed.toLowerCase() === "tcs") return "TCS";

  const words = trimmed.replace(/[^a-zA-Z0-9\s]/g, "").split(/\s+/).filter(Boolean);
  if (words.length === 1) return words[0].slice(0, 3).toUpperCase();
  return words.map((w) => w[0].toUpperCase()).join("");
}

/**
 * Property initials from the property name.
 * - Single word ('Indore') -> first 3 letters ('IND')
 * - 'SS' kept intact ('SS Plaza' -> 'SSP'); '3i' kept intact ('3i Cresent' -> '3IC')
 * - Otherwise first letter of each word ('ETPL Digitide' -> 'ED')
 */
export function derivePropertyInitials(name?: string | null): string {
  if (!name || !name.trim()) return "PRP";
  const clean = name.trim().replace(/,/g, "").replace(/\s+/g, " ");
  const separated = clean.replace(/([a-z])([A-Z])/g, "$1 $2");
  const words = separated.split(/[\s-]+/).filter((w) => w.length > 0);

  if (words.length === 1) {
    return words[0].slice(0, 3).toUpperCase();
  }

  let res = "";
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w.toUpperCase() === "SS") {
      res += "SS";
    } else if (w.toLowerCase() === "3i") {
      res += "3I";
    } else {
      res += w[0].toUpperCase();
    }
  }
  return res;
}

/** Minimum 3 digits (001..999), growing to 4, 5... digits as needed. */
export function formatTicketNumber(orgInitials: string, propInitials: string, seqNumber: number): string {
  const minPadding = 3;
  const seqStr = String(seqNumber);
  const padded = seqStr.padStart(Math.max(minPadding, seqStr.length), "0");
  return `${orgInitials}-${propInitials}-${padded}`;
}

/**
 * Org/property initials and the highest sequence already used for the property, computed
 * the same way as web (generateNextTicketNumber and the snag bulk import share this logic).
 * `propertyNameFallback`: web's create path derives initials from `prop.name || 'Property'`,
 * web's bulk import from `prop.name` alone (-> 'PRP'); pass null for the bulk-import form.
 */
export async function getTicketNumberBase(
  supabase: SupabaseClient,
  propertyId: string,
  orgId?: string | null,
  propertyNameFallback: string | null = "Property"
): Promise<{ orgInit: string; propInit: string; maxSeq: number }> {
  // 1. Property and organization
  const { data: prop } = await supabase
    .from("properties")
    .select("id, name, organization_id")
    .eq("id", propertyId)
    .maybeSingle();

  const resolvedOrgId = orgId || prop?.organization_id;
  let orgName = "Autopilot Offices";
  if (resolvedOrgId) {
    const { data: org } = await supabase
      .from("organizations")
      .select("name")
      .eq("id", resolvedOrgId)
      .maybeSingle();
    if (org?.name) orgName = org.name;
  }

  const orgInit = deriveOrgInitials(orgName);
  const propInit = derivePropertyInitials(prop?.name || propertyNameFallback);

  // 2. Highest sequence among the property's most recent 100 tickets
  const { data: recentTickets } = await supabase
    .from("tickets")
    .select("ticket_number")
    .eq("property_id", propertyId)
    .order("created_at", { ascending: false })
    .limit(100);

  let maxSeq = 0;
  const prefix = `${orgInit}-${propInit}-`;
  for (const t of recentTickets || []) {
    const num = (t as any).ticket_number as string | null;
    if (num && num.startsWith(prefix)) {
      const seqPart = parseInt(num.substring(prefix.length), 10);
      if (!isNaN(seqPart) && seqPart > maxSeq) maxSeq = seqPart;
    }
  }

  // Fallback if none found in recent tickets, or first ticket
  if (maxSeq === 0) {
    const { count } = await supabase
      .from("tickets")
      .select("id", { count: "exact", head: true })
      .eq("property_id", propertyId);
    maxSeq = count || 0;
  }

  return { orgInit, propInit, maxSeq };
}

/** Next ticket number for a property (web generateNextTicketNumber). */
export async function generateNextTicketNumber(
  supabase: SupabaseClient,
  propertyId: string,
  orgId?: string | null
): Promise<string> {
  const { orgInit, propInit, maxSeq } = await getTicketNumberBase(supabase, propertyId, orgId);
  return formatTicketNumber(orgInit, propInit, maxSeq + 1);
}
