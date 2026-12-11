/**
 * The IT team rule. Web 614b7c5e / 591e1cab: copy of saas_one backend/lib/ticketing/itRule.ts.
 *
 * Owner 2026-11-20 (web): a ticket goes to the IT team when it tags someone who holds the organisation's IT role by
 * full name ("@Rahul Ramjiyawan"); the word "IT" alone does not count. assignment.ts gives an IT team ticket straight
 * to the IT person.
 *
 * Mobile difference: web types the category helpers with aiClassifier's CategoryOption. Here they are generic over any
 * category shape with a string team (aiClassifier's CategoryOption, whose SkillGroup now includes 'it', fits), so
 * assignment.ts can use them too. Behaviour is the same; resolver.ts runs itRuleFor before the AI, as web does.
 */
import { createAdminClient } from '@/lib/supabase/admin';

/** The IT team's code (skill_groups.code). */
export const IT_TEAM = 'it' as const;

/** The starter category the SQL file adds ("IT support"); the default when the AI cannot choose. */
export const IT_STARTER_CODE = 'it_support';

export interface ItMember { user_id: string; full_name: string }

/** The category fields the IT helpers read (structurally compatible with aiClassifier's CategoryOption). */
export interface ItCategoryLike { code: string; name: string; team: string | null }

/**
 * Active members of the property's organisation who hold the org-level 'it' role, with lower-cased full names.
 * Uses the admin client. Read-only. Returns [] on any failure so sorting and assignment carry on.
 */
export async function getOrgItMembers(propertyId: string): Promise<ItMember[]> {
  try {
    const admin = createAdminClient();
    const { data: prop } = await admin.from('properties').select('organization_id').eq('id', propertyId).maybeSingle();
    if (!prop?.organization_id) return [];
    const { data } = await admin
      .from('organization_memberships')
      .select('user_id, users!organization_memberships_user_id_fkey(full_name)')
      .eq('organization_id', prop.organization_id)
      .eq('is_active', true)
      .eq('role', 'it');
    type Row = { user_id: string; users: { full_name: string | null } | { full_name: string | null }[] | null };
    return ((data || []) as unknown as Row[])
      .map((m) => {
        const u = Array.isArray(m.users) ? m.users[0] : m.users;
        return { user_id: m.user_id, full_name: (u?.full_name || '').trim().toLowerCase() };
      })
      .filter((m) => m.full_name);
  } catch (err) {
    console.error('[IT rule] Could not load IT members:', err);
    return [];
  }
}

/** The IT member the ticket tags by full name ("@Rahul Ramjiyawan"), or null (pure). */
export function taggedItMember(text: string, members: readonly ItMember[]): ItMember | null {
  const t = String(text ?? '').toLowerCase().replace(/\s+/g, ' ');
  if (!t.includes('@')) return null;
  return members.find((m) => m.full_name && t.includes(`@${m.full_name.replace(/\s+/g, ' ')}`)) ?? null;
}

/** The property's IT categories: those whose team is IT (pure). */
export const itCategories = <T extends ItCategoryLike>(categories: readonly T[]): T[] =>
  categories.filter((c) => c.team === IT_TEAM);

/** The list the AI may choose from for an ordinary ticket: every category but the IT ones (pure). */
export const withoutIt = <T extends ItCategoryLike>(categories: readonly T[]): T[] =>
  categories.filter((c) => c.team !== IT_TEAM);

/** The IT category used when the AI is not asked or cannot choose: the starter one, else the first by name (pure). */
export function defaultItCategory<T extends ItCategoryLike>(its: readonly T[]): T | null {
  return its.find((c) => c.code === IT_STARTER_CODE) ?? [...its].sort((a, b) => a.name.localeCompare(b.name))[0] ?? null;
}

export interface ItDecision<T extends ItCategoryLike = ItCategoryLike> {
  /** The IT categories the ticket may get (at least one). */
  categories: T[];
  /** The one to use when there is no choice to make, or the AI cannot make it. */
  fallback: T;
  reason: string;
}

/**
 * The rule's decision for one ticket, or null when it tags no IT person or the property has no IT category.
 * IT members are only looked up when the text tags someone. Never throws.
 */
export async function itRuleFor<T extends ItCategoryLike>(
  text: string,
  categories: readonly T[],
  propertyId: string | null | undefined,
  members?: readonly ItMember[],
): Promise<ItDecision<T> | null> {
  const its = itCategories(categories);
  const fallback = defaultItCategory(its);
  if (!fallback) return null;
  if (!String(text ?? '').includes('@')) return null;
  const list = members ?? (propertyId ? await getOrgItMembers(propertyId) : []);
  return taggedItMember(text, list)
    ? { categories: its, fallback, reason: 'The ticket tags someone from the IT team, so it goes to the IT team.' }
    : null;
}
