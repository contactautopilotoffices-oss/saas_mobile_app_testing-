# Live ticket alerts: build plan

Owner request 2026-11-21, with the Figma zip `mobile-studio/design-workspace/figma/Live-ticket-alerts.zip`
(15 screens, "08 Live ticket alerts"): a ride-app style incoming ticket (ring, 30 s countdown, swipe to accept),
a Blinkit-style running tracker on the lock screen and in the notification panel, SLA warnings, the client's
live tracker, an "on break" state and a settings page.

Rules that still apply: Figma sets the look (in dark teal #1D4E56, never the navy/black of the mock-ups);
the web app sets the flow; access rules come from the web server; no real accept / complete / submit while testing.

---

## 1. What we already have (checked in code, 2026-11-21)

| Piece | Status |
|-------|--------|
| `@notifee/react-native` 9 in package.json and app.json plugins | Installed. Does full-screen alerts, looping ringtone, ongoing pinned notifications, progress bar, countdown timer, action buttons, scheduled reminders. Not yet used by any code. |
| `@react-native-firebase/messaging` 24 | Installed. Lets the app wake up for a data push even when it is closed. |
| Server push (`saas_mobileApp_server/lib/notificationService.ts`) | Sends through Firebase Admin with a `notification` block + channel `default` / `critical`. Assignment push = type `TICKET_ASSIGNED` (`lib/ticketing/notifications.ts → afterTicketAssigned`). |
| "Accept" on the web | `saas_one POST /api/tickets/[id]/accept`: assignee only → status `in_progress`, `accepted_at`, `work_started_at`, activity `accepted`. Mobile server has the same idea as `POST /api/tickets/[id]/start-work` (no `accepted_at` yet). |
| "Pick it up now" | Mobile server `POST /api/tickets/[id]/claim` (staff, open / waitlist only) = web PATCH assigned_to self. |
| Skip / decline / "back to open after 30 s" | **Not on the web.** No decline route, no timeout. |
| On shift / on break | Check-in exists (attendance on dashboards); **no break status** anywhere. |
| SLA | `sla_deadline` on tickets. No scheduled job in the mobile server. |
| iPhone Live Activity / Dynamic Island | Needs an Apple widget extension (native code + iOS build). Nothing yet. |
| Build | No Android SDK on this PC; the dev app is built with EAS (`eas.json` profile `development`). |

---

## 2. Screen by screen: how we build it

| # | Screen | How on Android (owner's realme) | Needs |
|---|--------|----------------------------------|-------|
| 01 | Incoming ticket, full screen, ringing | Data push `TICKET_ASSIGNED` → app (even closed) shows a Notifee notification with `fullScreenAction` → our own RN screen `incoming-ticket` opens over the lock screen: countdown ring, priority, title, place, SLA, **Swipe to accept**, Skip. Looping ringtone + long vibration on a new `ticket_ring` channel. | Rebuild (permission `USE_FULL_SCREEN_INTENT`, ringtone file), server sends data-only push for the assignee |
| 02 | Banner over another app | Same notification when the phone is unlocked shows as a heads-up banner with **Accept** / **Skip** buttons (Android does this automatically for full-screen notifications while in use). | Same as 01 |
| 03 | Accepted, start work | Accept (swipe, or the button) calls the accept / start-work route → `showSuccess` burst → "Neha Joshi has been told you are coming" → tracker starts (05/07). | Server: add `accepted_at` + activity `accepted` to mobile start-work, same as web accept; tell the raiser |
| 04 | Not accepted in time | After 30 s the ring stops; the alert turns into a normal "You missed a ticket" notification. **What happens to the ticket is the owner's decision (see 4).** | Decision |
| 05 | Lock screen live tracker | Ongoing Notifee notification, visible on the lock screen: "38 min left · Water leak · Floor 4", SLA progress bar, Android's own countdown timer to `sla_deadline` (keeps ticking with the app closed). | No rebuild |
| 06 | Lock screen expanded | Expanded view of the same notification: stage line Raised → Assigned → Working → Check → Done, buttons **Add photo**, **Open ticket**. | No rebuild |
| 07 | Notification panel ongoing ticket | Same pinned notification in the panel; buttons **Add photo**, **Complete task** (opens the complete flow in the app; never completes silently). | No rebuild |
| 08–09 | iPhone top pill | iOS Live Activity + Dynamic Island. | Phase 4 (Apple widget extension, iOS build) |
| 10 | SLA almost late, full screen | When work starts, the phone schedules its own reminder at `sla_deadline − 15 min` (Notifee trigger), full screen with ring. Cancelled when the ticket is done. | Rebuild (same as 01) |
| 11 | Admin: SLA breached on lock screen | Server job every few minutes finds newly breached tickets → push to property admins → notification with **Call Ravi** and **Reassign**. | Server job (phase 3) |
| 12 | Client live tracker | Raiser gets an ongoing notification "Ravi is fixing it" + latest comment, updated by pushes on start work / comment. | Server pushes for the raiser |
| 13 | Client: fixed, check it | On `pending_validation` the raiser gets a notification with **Looks good** / **Not resolved** → opens the existing validate flow in the app (no silent approve). | Server push exists (`afterTicketPendingValidation`) |
| 14 | On break, alerts paused | "Pause alerts" switch in the app: rings stop, tickets still arrive as quiet notifications, banner "2 waiting". Uses check-in if the web adds breaks later. | App only (phase 2) |
| 15 | Ticket alert settings | New screen under Settings: Ring for new tickets, Live tracker on lock screen, Time to accept, Ringtone, Vibrate, Critical rings on silent, Quiet when off shift. Saved on the phone. | App only |

---

## 3. Build order

**Phase 1: works with the current app, no rebuild**
1. Notifee setup: channels `ticket_ring`, `ticket_live` (low, silent, ongoing), `ticket_sla`.
2. Live tracker (05, 06, 07): starts when I accept / start work, updates on status change and when the app opens, countdown to SLA, stage line, Add photo / Open ticket / Complete task buttons. Ends on resolve / close.
3. Incoming ticket screen (01, 03, 04) as an in-app screen: when a `TICKET_ASSIGNED` push for me arrives while the app is open, the full ringing screen opens; Swipe to accept.
4. Ticket alert settings (15) and Pause alerts (14).

**Phase 2: one new app build (EAS development build, needs owner's go-ahead)**
1. Full-screen ring when the phone is locked or the app is closed (01, 02, 10): `USE_FULL_SCREEN_INTENT`, ringtone file, background push handler.
2. Mobile server: data-only push for the assignee's `TICKET_ASSIGNED` (so the app draws the ringing alert instead of a plain system notification); `accepted_at` on start-work.
3. SLA "almost late" reminder (10), scheduled on the phone.

**Phase 3: server**
1. SLA breach job → admin alert with Call / Reassign (11).
2. Raiser tracker pushes (12) and Fixed-check-it actions (13).
3. Whatever the owner decides for Skip / timeout (04).

**Phase 4: iPhone**
1. Live Activity + Dynamic Island (08, 09) with an Apple widget extension, iOS build.

---

## 4. Decisions for the owner

1. **Skip and the 30-second timeout.** The web has no decline. Options:
   - (a) Skip / timeout only stops the ring; the ticket stays assigned to the technician (matches web today).
   - (b) Skip / timeout un-assigns and puts the ticket back in open tickets for anyone to pick up (new rule on the server, and the web should get it too).
2. **New app build for Phase 2** uses your EAS account (one development build, then install on the phone).
3. **Ringtone:** use a short Autopilot bell we add to the app, or the phone's default ringtone.

## 5. Testing without touching real work

- Use a test ticket on the test property, assigned to the test login; the ring screen can also be opened from a "Preview ring" button in Ticket alert settings (no server call).
- Never press Accept / Complete / Looks good on a real ticket while testing (memory rule: device testing, never submit).

---

## 6. Update 2026-11-21 (owner + second zip "10 Ticket assigned alerts")

- Tickets are auto-assigned, so **no Accept and no countdown**. The alert has two buttons, **View ticket** and **Reassign**, plus **Silence ringing**. Skip / timeout question is closed: the ticket simply stays assigned.
- Who sees what: the **assignee** gets the ringing alert + live tracker; the **raiser** gets the live tracker ("Ravi is fixing it", "Fixed, please check"); **anyone who opts in** (e.g. property admin) picks "Live alerts for other tickets: Off / Critical only / All" in Ticket alert settings and gets the live cards without ringing. The server's /api/query keeps the usual access rules.
- Built (phase 1, no new app build): `lib/liveTickets/*` (settings, Notifee setup, tracker, sync, assigned alert, background), `components/liveTickets/LiveTicketsHost.tsx`, screens `app/ticket-alert.tsx` (02 rings, 04 +1 more, 06 reassign, 07 reassigned, 09 assigned while away) and `app/ticket-alert-settings.tsx` (10 + 15, with Preview ring). Re-ring every minute for 10 minutes until opened (screen 08) is local alarms on the phone. Opening the ticket from anywhere stops its ringing.
- Still needs the new app build: waking the screen / full-screen over the lock screen and over other apps (01 always-on chip, 02 when locked, 03 over YouTube): permission `USE_FULL_SCREEN_INTENT` and "Display over other apps"; plus the server sending a data-only push for the assignee.
- Still needs a server rule (not in the web today): the 10-minute backup (tell the Property Admin + WhatsApp). Shown as "Coming soon" in settings. On shift / on break per person for the reassign list also needs attendance data.
- Phone fully switched off: nothing can ring; on the next app open the alerts for unopened assigned tickets ring together (screen 09).

---

## 7. Phase 2 build, prepared 2026-11-21 (not built yet)

**What changed (app)**
- `android/app/src/main/java/com/autopilotoffices/fms/AlertActivity.kt` + manifest entry: the only screen allowed over the lock screen (`showWhenLocked`, `turnScreenOn`, own task). Renders the JS component `ticket_alert` = `components/liveTickets/LockAlert.tsx`. View ticket hands off to the main app, so Android asks to unlock first; Reassign works from the lock screen (Figma 06).
- Manifest + app.json permissions: `USE_FULL_SCREEN_INTENT`, `SCHEDULE_EXACT_ALARM`, `ACCESS_NOTIFICATION_POLICY`, `WAKE_LOCK`, `POST_NOTIFICATIONS`.
- New native libraries: `expo-audio` (ring on the media stream, so Critical / High ring in silent mode) and `expo-task-manager` (background push task).
- New entry `index.js` (package.json `main`): registers the lock alert component, Notifee background events and the push task (`lib/liveTickets/headless.ts`) before expo-router.
- `lib/liveTickets/ring.ts`: one ring for both alerts; `isRingCapableBuild()` turns everything new off on older builds (checked on the current phone build: app starts, preview works).
- Push token registers as `fcm-android-ring1` on the new build.

**What changed (server, saas_mobileApp_server)**
- `lib/notificationService.ts`: `ring` + `extraData` on the payload; for `ring` pushes, tokens whose `browser` starts with `fcm-android-ring` get a data-only high-priority message (title, place, SLA, raised by…); all other tokens get the same notification as before. No database change.
- `lib/ticketing/notifications.ts → afterTicketAssigned`: the assignee's push uses `ring: true` with the ticket details. Team pushes unchanged.
- Deploy the server together with (or before) handing out the new app.

**Build and install (owner runs, uses the EAS account)**
1. `cd mono-repo/saas_mobile_app`
2. `eas build --profile development --platform android` (same profile as today's dev app)
3. Install the APK from the EAS link on the realme; open the app once and sign in (registers the ring-capable token).
4. On the phone: Settings → Apps → Autopilot → allow "Full screen notifications" (Android 14+), and turn off battery optimisation (Ticket alerts → Allow alerts when the app is closed).

**Test plan (no real tickets touched)**
- Ticket alerts → Preview the ring: in-app alert, Silence, Reassign preview.
- Lock the phone, then from another device assign a TEST ticket on the test property to the test login → the screen wakes and rings; View ticket asks to unlock and opens the ticket; Reassign sheet works from the lock screen.
- Phone on silent, Critical test ticket → rings through media volume; Medium → vibrates only.
- Not opened → rings again every minute (10 times); opening the ticket stops it.
