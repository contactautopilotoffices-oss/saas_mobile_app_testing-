/**
 * MEETINGS — the LiveKit side. Mobile port of web backend/lib/meetings/livekit.ts (2026-11-17).
 *
 * Same settings as web (LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET, MEETING_AGENT_SECRET). The mobile server does
 * not have `livekit-server-sdk` (no new dependencies), so closing a room calls LiveKit's own RoomService HTTP endpoint
 * (the call the SDK's RoomServiceClient.deleteRoom makes) with a short admin token signed here (HS256, node:crypto).
 * Join tokens are NOT made on mobile: the app has no LiveKit audio client, so people join the room from the web app.
 */

import crypto from 'crypto';

export function liveKitConfig(): { url: string; apiKey: string; apiSecret: string } | null {
    const url = (process.env.LIVEKIT_URL ?? '').trim();
    const apiKey = (process.env.LIVEKIT_API_KEY ?? '').trim();
    const apiSecret = (process.env.LIVEKIT_API_SECRET ?? '').trim();
    return url && apiKey && apiSecret ? { url, apiKey, apiSecret } : null;
}

/** What is missing, in words, so the page can say it instead of failing. */
export function setupGaps(): string[] {
    const gaps: string[] = [];
    if (!liveKitConfig()) gaps.push('LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET are not set, so nobody can join a room yet.');
    if (!(process.env.MEETING_AGENT_SECRET ?? '').trim()) gaps.push('MEETING_AGENT_SECRET is not set, so the agent cannot read the agenda or record decisions.');
    return gaps;
}

const b64url = (input: Buffer | string) => Buffer.from(input).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');

/** A LiveKit access token (JWT, HS256) with only the room-admin grants needed to delete one room. Valid 1 minute. */
function adminToken(apiKey: string, apiSecret: string, room: string): string {
    const now = Math.floor(Date.now() / 1000);
    const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const payload = b64url(JSON.stringify({ iss: apiKey, sub: apiKey, nbf: now - 5, exp: now + 60, video: { roomCreate: true, roomAdmin: true, room } }));
    const sig = b64url(crypto.createHmac('sha256', apiSecret).update(`${header}.${payload}`).digest());
    return `${header}.${payload}.${sig}`;
}

/** Disconnects everyone, Ira included. A room that is already gone is fine. */
export async function closeRoom(room: string): Promise<void> {
    const cfg = liveKitConfig();
    if (!cfg) return;
    const http = cfg.url.replace(/^wss:/, 'https:').replace(/^ws:/, 'http:').replace(/\/+$/, '');
    const res = await fetch(`${http}/twirp/livekit.RoomService/DeleteRoom`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken(cfg.apiKey, cfg.apiSecret, room)}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ room }),
        signal: AbortSignal.timeout(15_000),
    });
    if (res.ok) return;
    const text = await res.text().catch(() => '');
    if (res.status === 404 || /not.?found|does not exist/i.test(text)) return;
    throw new Error(`LiveKit answered ${res.status}`);
}
