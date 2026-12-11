/**
 * Meeting Assistant — share a meeting's notes as a PDF or a Word file (web exportNotes.ts, owner 2026-10-29 / 2026-11-13).
 *
 * Summary, decisions, open questions, notes, the task list and (optionally) the transcript. Several meetings at once make
 * ONE combined file (one meeting per section, each on a new page), like web's bulk download. Everything is built on the
 * phone from what the server returned; the file goes to the share sheet (save to Files, WhatsApp, mail…).
 *   - PDF: the same HTML through react-native-html-to-pdf (shareStockHtmlAsPdf, already used for stock/asset sheets).
 *   - Word: HTML saved as .doc, which Word opens as a document (web does the same; no new library).
 */
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { shareStockHtmlAsPdf } from '@/components/stock/stockFiles';
import type { MeetingDetail, MeetingTask } from '@/services/meetingAssistantService';

export interface ExportInput {
  meeting: MeetingDetail;
  tasks: MeetingTask[];
  includeTranscript: boolean;
}

export function clock(seconds: number | null | undefined): string {
  const s = Math.max(0, Math.floor(seconds ?? 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h
    ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
    : `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

export function niceDate(date: string): string {
  const d = new Date(`${date}T00:00:00`);
  return Number.isNaN(d.getTime())
    ? date
    : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

const fileBase = (m: MeetingDetail) =>
  `${m.title} ${m.meetingDate}`.replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, '_').slice(0, 80) || 'meeting_notes';
const today = () => new Date().toISOString().slice(0, 10);
const fileName = (items: ExportInput[]) =>
  items.length === 1 ? fileBase(items[0].meeting) : `Meeting_notes_${items.length}_meetings_${today()}`;

function owner(t: MeetingTask): string {
  if (t.ownerNames.length) return t.ownerNames.join(', ');
  return t.ownerName ? `${t.ownerName} (not matched)` : '—';
}
const due = (t: MeetingTask) => (t.dueDate ? `${niceDate(t.dueDate)}${t.dueTime ? ` ${t.dueTime}` : ''}` : '—');
const taskStatus = (t: MeetingTask) => (t.status === 'sent' ? 'Sent' : 'Draft');
const people = (m: MeetingDetail) => [...m.attendees.map((a) => a.name), ...m.extraNames].join(', ') || '—';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const list = (items: string[]) =>
  items.length ? `<ul>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>` : '<p class="muted">None.</p>';

function section({ meeting: m, tasks, includeTranscript }: ExportInput): string {
  const s = m.summary;
  const cell = 'border:1px solid #bbb;padding:4px 6px;vertical-align:top;';
  return `<h1>${esc(m.title)}</h1>
<p class="muted">${esc(niceDate(m.meetingDate))}${m.durationSeconds ? ` · ${clock(m.durationSeconds)} long` : ''}</p>
<p><b>Present:</b> ${esc(people(m))}</p>
${s ? `<h2>Summary</h2><p>${esc(s.summary)}</p>
<h2>Decisions</h2>${list(s.decisions)}
<h2>Open questions</h2>${list(s.openQuestions)}
<h2>Notes</h2>${s.notes.length ? s.notes.map((n) => `<h3>${esc(n.topic)}</h3>${list(n.points)}`).join('') : '<p class="muted">None.</p>'}` : ''}
<h2>Tasks</h2>
${tasks.length ? `<table><tr><th style="${cell}">#</th><th style="${cell}">Task</th><th style="${cell}">For</th><th style="${cell}">Due</th><th style="${cell}">Status</th></tr>
${tasks.map((t, i) => `<tr><td style="${cell}">${i + 1}</td><td style="${cell}">${esc(t.title)}${t.note ? `<br><span class="muted">${esc(t.note)}</span>` : ''}</td><td style="${cell}">${esc(owner(t))}</td><td style="${cell}">${esc(due(t))}</td><td style="${cell}">${taskStatus(t)}</td></tr>`).join('')}
</table>` : '<p class="muted">No tasks.</p>'}
${includeTranscript && m.transcript.length ? `<h2>Transcript</h2>${m.transcript.map((l) => `<p><span class="muted">[${clock(l.start)}]</span> ${l.speaker ? `<b>${esc(l.speaker)}:</b> ` : ''}${esc(l.text)}</p>`).join('')}` : ''}`;
}

function document(items: ExportInput[], forWord: boolean): string {
  const title = items.length === 1 ? items[0].meeting.title : `Meeting notes (${items.length} meetings)`;
  const contents = items.length > 1
    ? `<h1>Meeting notes - ${items.length} meetings</h1><p class="muted">Made on ${esc(niceDate(today()))}</p><ol>${items
        .map((it) => `<li>${esc(it.meeting.title)} - ${esc(niceDate(it.meeting.meetingDate))}</li>`)
        .join('')}</ol>`
    : '';
  const body = items
    .map((it, i) => `${i || items.length > 1 ? '<div class="break"></div>' : ''}${section(it)}`)
    .join('\n');
  const ns = forWord
    ? ' xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"'
    : '';
  return `<html${ns}><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>body{font-family:Calibri,Arial,sans-serif;font-size:11pt;line-height:1.4;margin:${forWord ? '0' : '36px'};color:#141414} h1{font-size:18pt;margin:0 0 4pt} h2{font-size:13pt;margin:14pt 0 4pt} h3{font-size:11pt;margin:8pt 0 2pt} .muted{color:#555} table{border-collapse:collapse;width:100%} .break{page-break-before:always}</style></head>
<body>${contents}${body}</body></html>`;
}

/** One PDF for one or several meetings, to the share sheet. */
export async function shareNotesPdf(items: ExportInput[]): Promise<void> {
  if (!items.length) return;
  await shareStockHtmlAsPdf(document(items, false), `${fileName(items)}.pdf`);
}

/** One Word (.doc) file for one or several meetings, to the share sheet. */
export async function shareNotesWord(items: ExportInput[]): Promise<void> {
  if (!items.length) return;
  const uri = `${FileSystem.cacheDirectory}${fileName(items).replace(/[^\w.-]+/g, '_')}.doc`;
  // The BOM makes Word read the file as UTF-8 (names, ₹, Hindi)
  await FileSystem.writeAsStringAsync(uri, `﻿${document(items, true)}`);
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device');
  await Sharing.shareAsync(uri, { mimeType: 'application/msword', dialogTitle: 'Meeting notes', UTI: 'com.microsoft.word.doc' });
}
