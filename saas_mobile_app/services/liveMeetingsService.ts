import { isCallFailure, meetingCall } from '@/services/meetingAssistantService';

/**
 * Meetings with Ira — PO-approval review meetings (web frontend/components/meetings/MeetingsHome + MeetingRoom,
 * routes app/api/meetings/**). Parity 2026-11-17.
 * Ira listens and writes down proposed decisions; an approver confirms or rejects each. Confirming records agreement;
 * acting on it in Zoho stays a person's job (PO Approvals).
 */

export type LiveMeetingStatus = 'scheduled' | 'live' | 'ended';

export interface LiveMeetingRow {
  id: string;
  title: string;
  topic: string;
  agent_slug: string;
  status: LiveMeetingStatus;
  created_at: string;
  started_at: string | null;
  ended_at: string | null;
  items: number;
}

export interface LiveMeetingsPayload {
  provisioned: boolean;
  can_host: boolean;
  setup: string[];
  meetings: LiveMeetingRow[];
  note?: string;
}

export interface AgendaFacts {
  vendor?: string;
  property?: string | null;
  amount_spoken?: string;
  days_waiting?: number;
  po_date?: string;
  po_number?: string;
}
export interface AgendaItem {
  id: string;
  position: number;
  label: string;
  facts: AgendaFacts;
  status: 'pending' | 'current' | 'discussed' | 'parked';
  parked_reason: string | null;
}
export interface Decision {
  id: string;
  item_id: string | null;
  kind: 'item' | 'rule';
  decision: string | null;
  owner_name: string | null;
  due_text: string | null;
  note: string | null;
  said_by: string | null;
  state: 'proposed' | 'confirmed' | 'rejected' | 'superseded';
  reviewed_at?: string | null;
  created_at: string;
}
export interface Line {
  id: number;
  speaker_name: string | null;
  is_agent: boolean;
  text: string;
  spoken_at: string;
}
export interface LiveMeeting {
  id: string;
  title: string;
  status: LiveMeetingStatus;
  agent_slug: string;
  host_name: string | null;
  started_at: string | null;
  ended_at: string | null;
  agent_joined_at: string | null;
}
export interface LiveMeetingPayload {
  meeting: LiveMeeting;
  items: AgendaItem[];
  decisions: Decision[];
  lines: Line[];
  viewer: { can_host: boolean; name: string };
  livekit_ready: boolean;
  setup: string[];
}

export const DECISION_LABEL: Record<string, string> = {
  approve: 'Approve',
  cancel: 'Cancel',
  needs_info: 'Needs info',
  hold: 'Hold',
  reassign: 'Reassign',
};

export const liveMeetingsService = {
  async list(orgId: string): Promise<LiveMeetingsPayload> {
    const r = await meetingCall<LiveMeetingsPayload>(`/api/meetings?org_id=${encodeURIComponent(orgId)}`);
    if (isCallFailure(r)) throw new Error(r.error);
    return { provisioned: r.provisioned, can_host: r.can_host, setup: r.setup ?? [], meetings: r.meetings ?? [], note: r.note };
  },

  /** Hosts only: build the agenda of POs pending approval and create the meeting. */
  async create(orgId: string, input: { minDays: number; limit: number; title: string }): Promise<{ id: string; items: number }> {
    const r = await meetingCall<{ id: string; items: number }>(
      '/api/meetings',
      { org_id: orgId, min_days: input.minDays, limit: input.limit, title: input.title },
      { timeoutMs: 60_000 }
    );
    if (isCallFailure(r)) throw new Error(r.error);
    return { id: r.id, items: r.items };
  },

  /** The meeting, agenda, decisions and transcript lines after `after`. */
  async get(id: string, after: number): Promise<LiveMeetingPayload> {
    const r = await meetingCall<LiveMeetingPayload>(`/api/meetings/${encodeURIComponent(id)}?after=${after}`);
    if (isCallFailure(r)) throw new Error(r.error);
    const { ok: _ok, ...payload } = r;
    return payload as LiveMeetingPayload;
  },

  /** Hosts: 'end' closes the room for everyone; 'confirm' / 'reject' settles a proposed decision. */
  async patch(id: string, body: { action: 'end' } | { action: 'confirm' | 'reject'; decision_id: string }): Promise<void> {
    const r = await meetingCall(`/api/meetings/${encodeURIComponent(id)}`, body as Record<string, unknown>, { method: 'PATCH', timeoutMs: 30_000 });
    if (isCallFailure(r)) throw new Error(r.error);
  },
};
