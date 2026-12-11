/**
 * Ticket discussion: chat bubbles + composer (web DM:1098-1135, 1314-1320).
 * Internal notes are only in `comments` when the server allows it; the toggle shows only with can_add_internal_note.
 * Replies on anonymous tickets upload attachments under a non-identifying name.
 *
 *   <HRDiscussion ticket={ticket} onPosted={refetch} onComposerFocus={scrollToEnd} />
 * The parent screen owns the ScrollView + KeyboardAvoidingView; onComposerFocus lets it scroll the reply box into view.
 */
import React, { useRef, useState } from 'react';
import { View, Text, StyleSheet, TextInput, Switch, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import PressableScale from '@/components/ui/PressableScale';
import { EmptyState } from '@/components/ui/StateViews';
import { toast } from '@/lib/toast';
import { hrService, hrErrorMessage, type HRTicketDetail, type HRComment } from '@/services/hrService';
import { useHrAttachments, HRAttachmentButtons, HRAttachmentList, HRAttachmentLinks } from './HRAttachments';
import { formatHrDate, useTone } from './hrUi';

function Bubble({ c }: { c: HRComment }) {
  const { colors } = useTheme();
  const internal = useTone('amber');
  const mine = c.is_mine;
  const bg = c.is_internal ? internal.bg : mine ? colors.primaryFill : colors.surface;
  const fg = c.is_internal ? internal.fg : mine ? '#FFFFFF' : colors.textPrimary;
  const sub = c.is_internal ? internal.fg : mine ? 'rgba(255,255,255,0.8)' : colors.textTertiary;
  return (
    <View style={[styles.bubbleRow, { justifyContent: mine ? 'flex-end' : 'flex-start' }]}>
      <View
        style={[
          styles.bubble,
          {
            backgroundColor: bg,
            borderColor: c.is_internal ? internal.fg : colors.border,
            borderWidth: mine && !c.is_internal ? 0 : 1,
            borderStyle: c.is_internal ? 'dashed' : 'solid',
          },
          mine ? styles.mine : styles.theirs,
        ]}
      >
        <View style={styles.bubbleHead}>
          {c.is_internal ? <Ionicons name="lock-closed" size={11} color={internal.fg} /> : null}
          <Text style={[styles.sender, { color: sub }]} numberOfLines={1}>
            {mine ? 'You' : c.sender_name || 'Employee'}
            {c.is_internal ? ' · Internal note' : c.is_handler && !mine ? ' · Handler' : ''}
          </Text>
        </View>
        <Text style={[styles.content, { color: fg }]}>{c.content}</Text>
        {c.attachment_urls?.length ? (
          <View style={{ marginTop: 6 }}>
            <HRAttachmentLinks urls={c.attachment_urls} />
          </View>
        ) : null}
        <Text style={[styles.time, { color: sub }]}>{formatHrDate(c.created_at)}</Text>
      </View>
    </View>
  );
}

export default function HRDiscussion({
  ticket,
  onPosted,
  onComposerFocus,
  onComposerBlur,
}: {
  ticket: HRTicketDetail;
  onPosted: () => void;
  onComposerFocus?: () => void;
  onComposerBlur?: () => void;
}) {
  const { colors } = useTheme();
  const perms = ticket.permissions;
  const [text, setText] = useState('');
  const [internal, setInternal] = useState(false);
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const att = useHrAttachments(Boolean(ticket.is_anonymous || ticket.ticket_type === 'anonymous_feedback'));
  const internalTone = useTone('amber');

  const comments = ticket.comments || [];

  const send = async () => {
    const content = text.trim();
    if (!content || sendingRef.current) return;
    if (att.uploading) {
      toast.info('Please wait for the attachment to finish uploading');
      return;
    }
    sendingRef.current = true;
    setSending(true);
    try {
      await hrService.addComment(ticket.id, {
        content,
        is_internal: perms?.can_add_internal_note ? internal : false,
        attachment_urls: att.urls,
      });
      setText('');
      setInternal(false);
      att.reset();
      toast.success(internal ? 'Internal note added' : 'Reply sent');
      onPosted();
    } catch (err) {
      toast.error(hrErrorMessage(err, 'Could not send your message.'));
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  return (
    <View style={{ gap: 10 }}>
      {comments.length === 0 ? (
        <EmptyState compact icon="chatbubbles-outline" title="No messages yet" message="Replies on this ticket will appear here." />
      ) : (
        comments.map((c) => <Bubble key={c.id} c={c} />)
      )}

      {perms?.can_comment ? (
        <View style={[styles.composer, { borderColor: internal ? internalTone.fg : colors.border, backgroundColor: colors.surface }]}>
          {perms.can_add_internal_note ? (
            <View style={styles.toggleRow}>
              <Ionicons name="lock-closed-outline" size={14} color={internal ? internalTone.fg : colors.textSecondary} />
              <Text style={[styles.toggleText, { color: internal ? internalTone.fg : colors.textSecondary }]}>
                Internal note (hidden from the submitter)
              </Text>
              <Switch
                value={internal}
                onValueChange={setInternal}
                accessibilityLabel="Internal note"
                trackColor={{ true: colors.primaryFill, false: colors.border }}
              />
            </View>
          ) : null}
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder={internal ? 'Write an internal note…' : 'Write a reply…'}
            placeholderTextColor={colors.textTertiary}
            multiline
            maxLength={5000}
            style={[styles.input, { color: colors.textPrimary }]}
            accessibilityLabel={internal ? 'Internal note' : 'Reply'}
            onFocus={onComposerFocus}
            onBlur={onComposerBlur}
          />
          <HRAttachmentList att={att} />
          <View style={styles.composerFoot}>
            <HRAttachmentButtons att={att} compact />
            <View style={{ flex: 1 }} />
            <PressableScale
              onPress={send}
              disabled={!text.trim() || sending || att.uploading}
              accessibilityRole="button"
              accessibilityLabel={internal ? 'Add internal note' : 'Send reply'}
              style={[
                styles.sendBtn,
                { backgroundColor: colors.primaryFill, opacity: !text.trim() || sending || att.uploading ? 0.5 : 1 },
              ]}
            >
              {sending ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Ionicons name="send" size={15} color="#FFFFFF" />}
              <Text style={styles.sendText}>{internal ? 'Add note' : 'Send'}</Text>
            </PressableScale>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  bubbleRow: { flexDirection: 'row' },
  bubble: { maxWidth: '86%', borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8 },
  mine: { borderBottomRightRadius: 4 },
  theirs: { borderBottomLeftRadius: 4 },
  bubbleHead: { flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 2 },
  sender: { fontFamily: 'Urbanist-Bold', fontSize: 11, flexShrink: 1 },
  content: { fontFamily: 'Urbanist-Regular', fontSize: 14, lineHeight: 19 },
  time: { fontFamily: 'Urbanist-Regular', fontSize: 10, marginTop: 4, alignSelf: 'flex-end' },
  composer: { borderWidth: 1, borderRadius: 14, padding: 10, gap: 8, marginTop: 6 },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  toggleText: { flex: 1, fontFamily: 'Urbanist-SemiBold', fontSize: 12 },
  input: { minHeight: 44, maxHeight: 140, fontFamily: 'Urbanist-Regular', fontSize: 14, textAlignVertical: 'top' },
  composerFoot: { flexDirection: 'row', alignItems: 'center' },
  sendBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 10 },
  sendText: { color: '#FFFFFF', fontFamily: 'Urbanist-Bold', fontSize: 13 },
});
