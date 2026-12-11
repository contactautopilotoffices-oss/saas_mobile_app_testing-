/**
 * One task card (web Board CardBody, phone layout). Colour tone: late = rose, carried / due today = amber,
 * handed over = sky, given by someone = violet. Tap opens the task; the bottom row has quick actions.
 *
 *   <TaskCard task={t} meId={me} onOpen={open} onMove={act.move} onLock={...} onDelete={...} />
 */
import React, { memo } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import PressableScale from '@/components/ui/PressableScale';
import type { TaskStatus, WTask } from '@/services/taskManagerService';
import { useTaskTheme } from './theme';
import { Avatar, Badge } from './ui';
import { DueChips, useNow } from './DueChips';
import { MOVES, STATUS_LABEL, cardToneOf, dueToneOf, firstName, shortDate, shortDateTime } from './format';

export interface TaskCardProps {
  task: WTask;
  meId: string;
  onOpen?: (task: WTask) => void;
  onMove?: (task: WTask, status: TaskStatus) => void;
  onLock?: (task: WTask, locked: boolean) => void;
  onDelete?: (task: WTask) => void;
  onRemark?: (task: WTask) => void;
  onPendingOn?: (task: WTask) => void;
}

function TaskCardImpl({ task, meId, onOpen, onMove, onLock, onDelete, onRemark, onPendingOn }: TaskCardProps) {
  const t = useTaskTheme();
  const now = useNow();
  const done = task.status === 'completed';
  const mine = task.ownerId === meId;
  const tone = t.card(cardToneOf(task, dueToneOf(task, now)));
  const nextMove = task.canChange && onMove ? MOVES[task.status][task.status === 'pending' ? 0 : task.status === 'in_progress' ? 1 : 0] : null;
  const showLock = !!onLock && !!task.canLock;
  const showDelete = !!onDelete && task.canDelete !== false;
  const showRemark = !!onRemark && mine && done;
  const showPending = !!onPendingOn && mine && !done;

  return (
    <PressableScale
      onPress={onOpen ? () => onOpen(task) : undefined}
      disabled={!onOpen}
      scaleTo={0.99}
      accessibilityRole="button"
      accessibilityLabel={`${task.title}. ${STATUS_LABEL[task.status]}. Opens the task`}
      style={[styles.card, { backgroundColor: tone.bg, borderColor: tone.border }]}
    >
      {tone.bar ? <View style={[styles.bar, { backgroundColor: tone.bar }]} /> : null}

      <View style={styles.titleRow}>
        <Text
          style={[styles.title, { color: done ? t.colors.textTertiary : t.colors.textPrimary }, done && styles.titleDone]}
          numberOfLines={4}
        >
          {task.title}
        </Text>
        {done ? (
          <View style={[styles.doneDot, { backgroundColor: t.success }]}>
            <Ionicons name="checkmark" size={12} color="#FFFFFF" />
          </View>
        ) : null}
      </View>

      {task.description ? (
        <Text style={[styles.desc, { color: t.colors.textSecondary }]} numberOfLines={2}>{task.description}</Text>
      ) : null}

      <View style={styles.meta}>
        <View style={styles.owner}>
          <Avatar name={task.ownerName} size={20} />
          <Text style={[styles.ownerText, { color: t.colors.textSecondary }]} numberOfLines={1}>{mine ? 'You' : firstName(task.ownerName)}</Text>
        </View>
        {task.locked ? <Badge hue="indigo" icon="repeat" label="Daily" /> : null}
        {task.meta ? (
          <>
            <Text style={[styles.metaText, { color: t.colors.textTertiary }]} numberOfLines={1}>from {task.meta.from}</Text>
            <Badge hue="indigo" label={task.meta.department} />
          </>
        ) : null}
        {task.isCarriedForward ? <Badge hue="amber" icon="time-outline" label={`Carried from ${shortDate(task.assignedDate)}`} /> : null}
        <DueChips task={task} now={now} />
        {task.handedOverByName ? (
          <Badge hue="sky" icon="swap-horizontal" label={`Handed over by ${task.handedOverByName}`} />
        ) : task.assignedByName ? (
          <Badge hue="violet" icon="person-outline" label={`Assigned by ${task.assignedByName}`} />
        ) : null}
        {task.supportRequest ? <Badge hue="orange" label="Support request" /> : null}
        {task.alsoWith && task.alsoWith.length > 0 ? (
          <Badge hue="teal" icon="people-outline" label={`Also with ${task.alsoWith.map((p) => firstName(p.name)).join(', ')}`} />
        ) : null}
        {task.followUpOf ? <Badge hue="sky" icon="return-down-forward" label={`Follow-up of "${task.followUpOf.title}"`} /> : null}
        {task.attachmentCount ? <Badge hue="zinc" icon="attach" label={`${task.attachmentCount} file${task.attachmentCount === 1 ? '' : 's'}`} /> : null}
      </View>

      {task.createdAt || task.completedAt ? (
        <Text style={[styles.times, { color: t.colors.textTertiary }]}>
          {task.createdAt ? `Assigned ${shortDateTime(task.createdAt)}` : ''}
          {done && task.completedAt ? `${task.createdAt ? ' · ' : ''}Done ${shortDateTime(task.completedAt)}` : ''}
        </Text>
      ) : null}

      {nextMove || showLock || showDelete || showRemark || showPending ? (
        <View style={[styles.actions, { borderTopColor: t.colors.border }]}>
          {nextMove ? (
            <PressableScale
              haptic={false}
              onPress={() => onMove!(task, nextMove.to)}
              accessibilityLabel={`${nextMove.label}: ${task.title}`}
              style={[styles.moveBtn, { backgroundColor: t.status(nextMove.to).bg, borderColor: t.status(nextMove.to).border }]}
            >
              <Ionicons
                name={nextMove.to === 'completed' ? 'checkmark' : nextMove.to === 'in_progress' ? 'play' : 'arrow-undo'}
                size={13}
                color={t.status(nextMove.to).text}
              />
              <Text style={[styles.moveText, { color: t.status(nextMove.to).text }]}>
                {nextMove.to === 'completed' ? 'Done' : nextMove.to === 'in_progress' ? 'Start' : 'To do'}
              </Text>
            </PressableScale>
          ) : null}
          {showRemark ? (
            <PressableScale onPress={() => onRemark!(task)} accessibilityLabel={`Add a remark to ${task.title}`} style={[styles.moveBtn, { backgroundColor: t.hue('emerald').bg, borderColor: t.hue('emerald').border }]}>
              <Ionicons name="chatbox-ellipses-outline" size={13} color={t.hue('emerald').text} />
              <Text style={[styles.moveText, { color: t.hue('emerald').text }]}>Add remark</Text>
            </PressableScale>
          ) : null}
          {showPending ? (
            <PressableScale onPress={() => onPendingOn!(task)} accessibilityLabel={`Pending on someone: ${task.title}`} style={[styles.moveBtn, { backgroundColor: t.fill, borderColor: t.colors.border }]}>
              <Ionicons name="hourglass-outline" size={13} color={t.colors.textSecondary} />
              <Text style={[styles.moveText, { color: t.colors.textSecondary }]}>Pending on…</Text>
            </PressableScale>
          ) : null}
          <View style={{ flex: 1 }} />
          {showLock ? (
            <PressableScale
              onPress={() => onLock!(task, !task.locked)}
              accessibilityLabel={task.locked ? `Unlock ${task.title}` : `Lock ${task.title}: comes back every working day`}
              accessibilityState={{ selected: !!task.locked }}
              style={[styles.iconBtn, task.locked && { backgroundColor: t.hue('indigo').bg }]}
            >
              <Ionicons name={task.locked ? 'lock-closed' : 'lock-open-outline'} size={16} color={task.locked ? t.hue('indigo').text : t.colors.textTertiary} />
            </PressableScale>
          ) : null}
          {showDelete ? (
            <PressableScale
              haptic={false}
              onPress={() => onDelete!(task)}
              disabled={!!task.locked}
              accessibilityLabel={task.locked ? 'Unlock this task to delete it' : `Delete ${task.title}`}
              style={styles.iconBtn}
            >
              <Ionicons name="trash-outline" size={16} color={t.colors.textTertiary} />
            </PressableScale>
          ) : null}
        </View>
      ) : null}
    </PressableScale>
  );
}

export const TaskCard = memo(TaskCardImpl);
export default TaskCard;

const styles = StyleSheet.create({
  card: { borderRadius: 16, borderWidth: 1, padding: 13, overflow: 'hidden' },
  bar: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 4 },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  title: { flex: 1, fontFamily: 'Urbanist-Bold', fontSize: 15, lineHeight: 20 },
  titleDone: { textDecorationLine: 'line-through' },
  doneDot: { width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  desc: { fontFamily: 'Urbanist-Regular', fontSize: 13, lineHeight: 18, marginTop: 5 },
  meta: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginTop: 10 },
  owner: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  ownerText: { fontFamily: 'Urbanist-Bold', fontSize: 12, maxWidth: 110 },
  metaText: { fontFamily: 'Urbanist-SemiBold', fontSize: 12, maxWidth: 140 },
  times: { fontFamily: 'Urbanist-SemiBold', fontSize: 11, marginTop: 8 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 10, paddingTop: 9, borderTopWidth: StyleSheet.hairlineWidth, flexWrap: 'wrap' },
  moveBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 9, borderWidth: 1, paddingHorizontal: 10, minHeight: 32 },
  moveText: { fontFamily: 'Urbanist-Bold', fontSize: 12 },
  iconBtn: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
});
