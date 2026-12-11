import * as admin from 'firebase-admin';
import { supabaseAdmin } from './supabaseAdmin';

/**
 * Owner 2026-10-20 — the bell (and phone push) for Task Manager events, next to the WhatsApp alert:
 * a task given to you, handed over to you, a task you gave is done, your daily overdue summary, a task you hold was
 * edited / deleted / got a note by someone else, and a superuser's reply to your request.
 *
 * Mobile server copy of web task-manager/taskBell.ts + the parts of web NotificationService.send it relies on:
 *  - ONE `notifications` row per person, same columns as web (property_id = the org's first property, like web), and
 *    `deep_link` = the WEB page (web taskManagerLink), so the web bell keeps opening the right page whoever made the row.
 *  - a push to the person's active devices (newest token per `browser`, like web). Phones (`browser` starting with
 *    "fcm-", as the app registers) get the MOBILE link in `data.deepLink`: `/tasks` or `/tasks/<taskId>`
 *    (or `/tasks?tab=send` for support requests). Browsers get the web link. `data.webLink` always carries the web link.
 * Never throws and never blocks: a failed bell must not fail the task change.
 */

export type TaskBellKind = 'TASK_ASSIGNED' | 'TASK_HANDOVER' | 'TASK_COMPLETED' | 'TASK_OVERDUE' | 'TASK_CHANGED' | 'TASK_UPDATE' | 'TASK_DEPENDENCY' | 'TASK_REMINDER';

/** Where the Task Manager lives on WEB for this person (null = no known page; the bell still shows). Same as web. */
export function taskManagerLink(orgId: string | null, membershipRole: string | null, departmentName: string | null): string | null {
    if (orgId && membershipRole === 'org_super_admin') return `/${orgId}/dashboard?tab=tasks`;
    const dept = (departmentName || '').toLowerCase();
    if (orgId && (/\bhr\b/.test(dept) || dept.includes('human'))) return `/${orgId}/hr-tickets?tab=tasks`;
    if (dept.includes('procure')) return '/procurement?tab=tasks';
    return null;
}

/** The mobile app's route for a Task Manager notification. */
export function mobileTaskLink(input: { taskId?: string | null; tab?: 'send' | null }): string {
    if (input.taskId) return `/tasks/${input.taskId}`;
    if (input.tab) return `/tasks?tab=${input.tab}`;
    return '/tasks';
}

function firebase(): typeof admin | null {
    if (!admin.apps.length) {
        // Same env and init as lib/notificationService.ts (whichever runs first initialises the default app)
        if (!process.env.FIREBASE_PROJECT_ID) return null;
        try {
            admin.initializeApp({
                credential: admin.credential.cert({
                    projectId: process.env.FIREBASE_PROJECT_ID,
                    clientEmail: process.env.FIREBASE_CLIENT_EMAIL!,
                    privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n')!,
                }),
            });
        } catch (err) {
            console.error('[taskBell] Firebase Admin init error:', err instanceof Error ? err.message : err);
            return null;
        }
    }
    return admin;
}

export async function taskBell(input: {
    userId: string; kind: TaskBellKind; title: string; message: string; departmentName?: string | null;
    /** Mobile only: open this task's screen. Leave out when the person may not see the task (e.g. "pending on you"). */
    taskId?: string | null;
    /** Mobile only: open a tab of the module instead (support requests live on the Send tab). */
    tab?: 'send' | null;
}): Promise<void> {
    try {
        if (!input.userId) return;
        const { data: m } = await supabaseAdmin.from('organization_memberships').select('organization_id, role').eq('user_id', input.userId).limit(1).maybeSingle();
        const orgId = (m?.organization_id as string | undefined) ?? null;
        const webLink = taskManagerLink(orgId, (m?.role as string | undefined) ?? null, input.departmentName ?? null);
        const mobileLink = mobileTaskLink(input);
        const title = input.title.slice(0, 120);
        const message = input.message.replace(/\s+/g, ' ').trim().slice(0, 500);

        // web NotificationService.send: the org's first property (or any property) so property-filtered bells show it
        let propertyId: string | null = null;
        if (orgId) {
            const { data: p } = await supabaseAdmin.from('properties').select('id').eq('organization_id', orgId).limit(1).maybeSingle();
            propertyId = (p?.id as string | undefined) ?? null;
        }
        if (!propertyId) {
            const { data: p } = await supabaseAdmin.from('properties').select('id').limit(1).maybeSingle();
            propertyId = (p?.id as string | undefined) ?? null;
        }

        const { data: notification, error } = await supabaseAdmin.from('notifications').insert({
            user_id: input.userId,
            ticket_id: null,
            booking_id: null,
            property_id: propertyId,
            organization_id: orgId,
            notification_type: input.kind,
            title,
            message,
            deep_link: webLink,
            is_read: false,
        }).select('id').single();
        if (error || !notification) {
            console.error('[taskBell] bell row not saved:', error?.message);
            return;
        }

        const { data: tokenRows } = await supabaseAdmin.from('push_tokens')
            .select('token, browser, updated_at, is_active')
            .eq('user_id', input.userId).eq('is_active', true)
            .order('updated_at', { ascending: false });
        if (!tokenRows?.length) return;
        const fb = firebase();
        if (!fb) return;

        const seenBrowsers = new Set<string>();
        for (const t of tokenRows as Array<{ token: string | null; browser: string | null }>) {
            if (!t.token) continue;
            if (t.browser) {
                if (seenBrowsers.has(t.browser)) continue;
                seenBrowsers.add(t.browser);
            }
            const isPhone = String(t.browser || '').startsWith('fcm-');
            const { data: delivery } = await supabaseAdmin.from('notification_delivery')
                .insert({ notification_id: notification.id, push_token: t.token, delivery_status: 'PENDING' }).select('id').single();
            try {
                await fb.messaging().send({
                    token: t.token,
                    notification: { title, body: message },
                    data: {
                        notificationId: String(notification.id),
                        type: input.kind,
                        deepLink: isPhone ? mobileLink : (webLink || ''),
                        webLink: webLink || '',
                        taskId: input.taskId || '',
                        ticketId: '',
                        bookingId: '',
                        propertyId: propertyId || '',
                    },
                    android: { priority: 'normal', notification: { channelId: 'default', clickAction: 'FLUTTER_NOTIFICATION_CLICK' } },
                    apns: { payload: { aps: { sound: 'default', 'content-available': 1 } } },
                });
                if (delivery) await supabaseAdmin.from('notification_delivery').update({ delivery_status: 'SENT' }).eq('id', delivery.id);
            } catch (err) {
                const code = (err as { code?: string })?.code;
                console.warn('[taskBell] push not sent:', code || (err instanceof Error ? err.message : err));
                if (delivery) await supabaseAdmin.from('notification_delivery').update({ delivery_status: 'FAILED' }).eq('id', delivery.id);
                if (code === 'messaging/invalid-registration-token' || code === 'messaging/registration-token-not-registered') {
                    await supabaseAdmin.from('push_tokens').update({ is_active: false }).eq('token', t.token);
                }
            }
        }
    } catch (err) {
        console.error('[taskBell] skipped:', err instanceof Error ? err.message : err);
    }
}

/** "A, B and 3 more" — short task lists for a bell line. */
export function shortList(titles: string[], max = 3): string {
    const t = titles.filter(Boolean);
    return t.length <= max ? t.join(', ') : `${t.slice(0, max).join(', ')} and ${t.length - max} more`;
}
