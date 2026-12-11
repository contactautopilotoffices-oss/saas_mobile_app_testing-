/**
 * @mentions for ticket detail comments — mobile version of the web chat box
 * (app/tickets/[ticketId]/page.tsx handleCommentChange + "Tag Procurement Team" list).
 *
 * Web: typing a word that starts with "@" opens a list of procurement users
 * (filtered by name / email, top 5). Picking one drops the "@…" word and opens the
 * material request modal for that procurement user.
 */
import React from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import type { MentionUser } from '@/services/ticketDetailService';

/** Web rule: the last space-separated word starts with "@" → search text after it. */
export function mentionQueryFrom(text: string): string | null {
  if (!text.includes('@')) return null;
  const lastWord = text.split(' ').pop();
  if (lastWord && lastWord.startsWith('@')) return lastWord.substring(1).toLowerCase();
  return null;
}

/** Web: remove the trailing "@…" word after a pick. */
export function stripMentionQuery(text: string): string {
  const words = text.split(' ');
  words.pop();
  return words.join(' ') + (words.length > 0 ? ' ' : '');
}

interface PickerProps {
  query: string;
  users: MentionUser[];
  onPick: (user: MentionUser) => void;
  isDark: boolean;
  textPrimary: string;
  textSecondary: string;
}

export function MentionPicker({ query, users, onPick, isDark, textPrimary, textSecondary }: PickerProps) {
  if (users.length === 0) return null;
  const matches = users.filter(
    (u) => query === '' || u.full_name?.toLowerCase().includes(query) || u.email?.toLowerCase().includes(query),
  );
  const border = isDark ? '#30363D' : '#E2E8F0';

  return (
    <View
      style={{
        marginHorizontal: 12,
        marginBottom: 6,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: border,
        backgroundColor: isDark ? '#161B22' : '#FFFFFF',
        overflow: 'hidden',
        shadowColor: '#000',
        shadowOpacity: 0.15,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: 4 },
        elevation: 8,
      }}
    >
      <View style={{ paddingHorizontal: 14, paddingVertical: 8, backgroundColor: 'rgba(16,185,129,0.10)', borderBottomWidth: 1, borderBottomColor: border }}>
        <Text style={{ fontFamily: 'Urbanist-Bold', fontSize: 10, letterSpacing: 1, textTransform: 'uppercase', color: '#10B981' }}>
          Tag Procurement Team
        </Text>
      </View>
      {matches.length === 0 ? (
        <Text style={{ padding: 14, textAlign: 'center', fontFamily: 'Urbanist-Regular', fontSize: 12, fontStyle: 'italic', color: textSecondary }}>
          No procurement users match search
        </Text>
      ) : (
        matches.slice(0, 5).map((u, i) => (
          <TouchableOpacity
            key={u.id}
            onPress={() => onPick(u)}
            style={{
              flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12,
              borderBottomWidth: i === Math.min(matches.length, 5) - 1 ? 0 : 1, borderBottomColor: border,
            }}
          >
            <View
              style={{
                width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center',
                backgroundColor: isDark ? 'rgba(16,185,129,0.2)' : '#D1FAE5',
              }}
            >
              <Text style={{ color: '#10B981', fontFamily: 'Urbanist-Bold', fontSize: 12, textTransform: 'uppercase' }}>
                {(u.full_name || u.email || '?').charAt(0)}
              </Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontFamily: 'Urbanist-Bold', fontSize: 14, color: textPrimary }} numberOfLines={1}>
                {u.full_name || 'Procurement User'}
              </Text>
              {!!u.email && <Text style={{ fontFamily: 'Urbanist-Regular', fontSize: 10, color: textSecondary }} numberOfLines={1}>{u.email}</Text>}
            </View>
          </TouchableOpacity>
        ))
      )}
    </View>
  );
}

interface TextProps {
  text: string;
  style: any;
  mentionColor: string;
}

/** Comment text with "@name" tokens highlighted. */
export function MentionText({ text, style, mentionColor }: TextProps) {
  const parts = (text ?? '').split(/(@[\w.\-]+)/g);
  return (
    <Text style={style}>
      {parts.map((part, i) =>
        /^@[\w.\-]+$/.test(part) ? (
          <Text key={i} style={{ fontFamily: 'Urbanist-Bold', color: mentionColor }}>{part}</Text>
        ) : (
          part
        ),
      )}
    </Text>
  );
}
