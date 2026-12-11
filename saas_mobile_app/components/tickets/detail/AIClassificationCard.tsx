/**
 * AI Classification — mobile version of the web ticket header block
 * (app/tickets/[ticketId]/page.tsx "Sleek AI Classification Details", web c9b88976):
 * category, skill group and who sorted the ticket. Who sorted it decides what is shown: the AI's own rating
 * ("72% (Medium)") only when the AI sorted it; never an invented reason (owner 2026-11-15).
 */
import React from 'react';
import { Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { confidenceLabel } from '@/utils/ticketing/confidenceWord';
import { OC } from '@/components/ops/theme';

type Named = { name?: string | null; code?: string | null } | string | null | undefined;

interface Props {
  ticket: {
    title?: string | null;
    description?: string | null;
    category?: Named;
    skill_group?: Named;
    department?: string | null;
    confidence_score?: number | string | null;
    llm_reasoning?: string | null;
    classification_source?: string | null;
  };
  isDark: boolean;
  textPrimary: string;
  textSecondary: string;
}

function nameOf(v: Named): string | null {
  if (!v) return null;
  if (typeof v === 'string') return v.replace(/_/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase());
  return v.name || v.code || null;
}

export default function AIClassificationCard({ ticket, isDark, textPrimary, textSecondary }: Props) {
  const categoryName = nameOf(ticket.category) || ticket.department || 'General Issue';
  const skillName = nameOf(ticket.skill_group);
  const source = ticket.classification_source;
  const score = typeof ticket.confidence_score === 'number' ? ticket.confidence_score : null;
  const label = source === 'llm' ? 'AI classification' : source === 'rule' || source === 'manual' ? 'Classification' : 'AI classification';
  const badge = source === 'rule' ? 'Sorted by keyword rules'
    : source === 'manual' ? 'Set by a person'
      : score !== null ? confidenceLabel(score) : null;
  const why = ticket.llm_reasoning ? ticket.llm_reasoning
    : source === 'rule' ? 'Sorted by keyword rules because AI was not available.'
      : source === 'manual' ? 'The category was set by a person.'
        : null;
  const accent = isDark ? OC.primaryLight : OC.primaryDark;

  return (
    <View
      style={{
        borderRadius: 22,
        padding: 16,
        borderWidth: 1,
        backgroundColor: isDark ? 'rgba(112,143,150,0.12)' : '#F2F6F7',
        borderColor: isDark ? 'rgba(112,143,150,0.32)' : 'rgba(112,143,150,0.24)',
        flexDirection: 'row',
        gap: 10,
      }}
    >
      <Ionicons name="sparkles" size={18} color={accent} style={{ marginTop: 1 }} />
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 6, rowGap: 4 }}>
          <Text style={{ fontSize: 10, fontWeight: '900', color: accent, textTransform: 'uppercase', letterSpacing: 0.8 }}>
            {label}
          </Text>
          {!!badge && (
            <View
              style={{
                paddingHorizontal: 7,
                paddingVertical: 2,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: 'rgba(112,143,150,0.28)',
                backgroundColor: 'rgba(112,143,150,0.12)',
              }}
            >
              <Text style={{ fontSize: 10, fontWeight: '700', color: accent, letterSpacing: 0.3, fontVariant: ['tabular-nums'] }}>
                {badge}
              </Text>
            </View>
          )}
        </View>
        <Text style={{ marginTop: 6, fontSize: 15, fontWeight: '800', color: textPrimary }}>{categoryName}</Text>
        <Text style={{ fontSize: 12, color: textSecondary, marginTop: 2 }}>
          ({skillName || 'Technical'} Skill Group)
        </Text>
        {why ? (
          <Text style={{ fontSize: 12, color: textSecondary, marginTop: 8, lineHeight: 18 }}>
            <Text style={{ fontWeight: '800', color: textPrimary }}>Why this category: </Text>
            {why}
          </Text>
        ) : null}
      </View>
    </View>
  );
}
