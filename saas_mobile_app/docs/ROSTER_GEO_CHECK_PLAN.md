# Roster on-site check (geo-tagging) — plan

Owner ask (2026-11-22): for properties that use a roster, set each property's location. When someone's
duty starts, the backend checks whether they are on site. If they are not on site 20 minutes after their
shift starts, they get a full-screen ("always-on display") alert: *You are not on site*. Handle real cases
such as someone who arrived at 11:00 and stepped out at 11:20 for work, and make it scale.

**Short answer: yes, it is possible.** About half the pieces already exist (roster tables, the
full-screen alert, ring pushes, `expo-location`). What is missing is the property location, a location
check on the phone, a scheduler and the decision rules below.

---

## 1. What we already have (facts from the code, 2026-11-22)

| Piece | Where | State |
|---|---|---|
| Roster per day | `staff_rosters` (property, user, `roster_date`, `shift_id`, reliever) — web `app/api/roster/*` | ✅ exists, managed on web |
| Shift templates | `shift_configurations` (code A / W/O / Leave, `start_time`, `end_time`, `is_working_day`) | ✅ times are local, no timezone column |
| Duty on / off | `shift_logs` + `resolver_stats.is_checked_in`; mobile `POST /api/users/shift-status` | ✅ but **no location saved**, no link to the roster row |
| "On site now" | mobile server `lib/ops/rosterNow.ts`, app `app/ops/attendance.tsx` | read-only, from the roster only (not real presence) |
| Property location | `properties` has address / city only | ❌ **no lat / lng / radius anywhere** |
| Location on the phone | `expo-location` + `expo-task-manager` installed | ❌ not used; no background permission in the manifest |
| Full-screen alert | Notifee full-screen intent → `AlertActivity` (shows over the lock screen) → JS `ticket_alert` | ✅ built for "ticket assigned"; reuse it |
| Ring push | mobile server `lib/notificationService.ts` sends data-only pushes to `fcm-android-ring*` devices | ✅ only `TICKET_ASSIGNED` uses it today |
| Scheduler | mobile server `vercel.json`: one cron (WhatsApp queue, every minute) | ✅ add one more cron here |
| Known bug | web `roster-coverage` compares UTC check-in time with the local shift time | ❌ "late" can be off by 5½ h |

---

## 2. The idea in one line

**We do not track people all day.** We check presence at a few moments — when the shift starts, at the
20-minute mark, and when someone leaves the site — so the system only works when there is a reason to.
That keeps the battery, the bill and the privacy risk small, and it is the main reason it scales.

---

## 3. Architecture

```mermaid
flowchart LR
  subgraph Phone["Phone (Expo app)"]
    A[Start duty button<br/>+ GPS fix] --> R[POST /api/presence/report]
    G[OS geofence<br/>ENTER / EXIT<br/>(phase 2)] --> R
    P[Probe push handler<br/>gets one GPS fix] --> R
    AL[Full-screen alert<br/>AlertActivity] -->|I'm on site / Running late / On leave| R
  end

  subgraph Server["Mobile server (Next.js on Vercel)"]
    R --> V[Verify: inside fence?<br/>accuracy, mock, speed]
    V --> E[(presence_events)]
    V --> S[(shift_presence<br/>one row per rostered shift)]
    C[Cron every minute<br/>presence-tick] --> S
    C -->|no proof yet| PR[Send probe push]
    C -->|still off site| AP[Send full-screen alert push]
    C -->|still nothing at +45 min| SUP[Tell supervisor]
    RO[Roster saved / changed<br/>trigger] --> S
  end

  subgraph Admin["Web + mobile admin"]
    F[Set property location<br/>pin + radius] --> PG[(property_geofences)]
    D[Attendance board<br/>present / late / away / absent] --> S
  end

  PR -.FCM data push.-> P
  AP -.FCM ring push.-> AL
  PG --> V
```

### 3.1 Tables (new)

| Table | Key columns | Notes |
|---|---|---|
| `property_geofences` | `property_id`, `lat`, `lng`, `radius_m` (default 150), `extra_circles jsonb` (big campuses), `wifi_bssids text[]` (optional), `timezone` (default `Asia/Kolkata`), `updated_by` | One per property. No row = feature off for that property. |
| `shift_presence` | `roster_id` (→ `staff_rosters.id`), `user_id`, `property_id`, `shift_start_at timestamptz`, `shift_end_at timestamptz`, `check_due_at`, `state`, `arrived_at`, `minutes_late`, `away_minutes`, `alerts_sent`, `last_probe_at`, `excuse` | **One row per rostered working shift.** Built when the roster is saved (and refreshed by a nightly job). The cron reads only this table. |
| `presence_events` | `user_id`, `property_id`, `shift_presence_id`, `at`, `source` (`duty_start` / `probe` / `geofence_enter` / `geofence_exit` / `alert_reply` / `manual`), `inside bool`, `distance_m`, `accuracy_m`, `is_mocked`, `device_id` | The evidence. Partition by month, keep **30 days**. |
| `presence_excuses` (or columns on `shift_presence`) | reason (`field_work`, `running_late`, `leave`, `other`), until, approved_by | Lets "went out for work" be normal, not a failure. |

Also add `shift_logs.lat / lng / accuracy_m / inside / shift_presence_id` so a duty start becomes proof of
arrival, and fix the roster-coverage UTC bug while here (store `shift_start_at` as a real timestamp,
worked out from the property timezone).

### 3.2 States of one shift (`shift_presence.state`)

```
scheduled ──(shift start)──► awaiting_arrival
awaiting_arrival ──(inside proof)──► on_site            (arrived_at, minutes_late saved)
awaiting_arrival ──(+20 min, no proof)──► probing        (silent push asks the phone for one fix)
probing ──(fix inside)──► on_site
probing ──(fix outside, or no reply in 3 min)──► alerted (full-screen alert to the person)
alerted ──(+25 min, still nothing)──► escalated          (supervisor / property admin told)
alerted|escalated ──(inside proof)──► on_site (late)
on_site ──(EXIT + outside > 30 min, no excuse)──► away   (phase 2; asks for a reason, never "absent")
away ──(ENTER)──► on_site
any ──(roster changed to W/O / Leave, or reliever set)──► cancelled
(shift end) ──► closed: present / late / partial / absent / unreachable
```

**The most important rule:** *the 20-minute check is an arrival check, not a "where are you right now"
check.* Once someone has arrived, leaving later can never turn them into "not on site / absent". It only
adds away time.

### 3.3 How "inside" is decided (server, not the phone)

1. Distance from the fix to the fence centre (haversine; PostGIS is not needed at this size).
2. **Inside** if `distance ≤ radius`.
   **Outside** only if `distance > radius + 50 m` **and** `accuracy ≤ 100 m`.
   Anything in between, or poor accuracy, is **uncertain**: it is never called "outside".
3. Two readings in a row are needed before anyone is called *outside* (stops GPS jumps near the
   boundary, in lifts and in basements).
4. Fix rejected if `mocked` (Android fake-GPS flag), if it is older than 2 minutes, or if the person would
   have had to travel faster than 150 km/h since their last fix.
5. Optional extra proof: the phone is on the site's Wi-Fi (`wifi_bssids`). Helps in basements.

### 3.4 Phone side — two phases

**Phase 1 (no background permission, easy Play Store approval):**
- **Start duty** asks for one GPS fix with the app open (foreground permission only). It is saved on
  `shift_logs`. If the fix is inside, that is the arrival proof.
- At +20 min, if there is no proof yet, the person gets the **full-screen alert**: *You're not on site
  yet — Shift A at D Mafatlal Chambers started 11:00.* The buttons are:
  - **I'm on site — check me**: the app opens and takes a foreground GPS fix.
  - **Running late (15 min)**: snoozes once and tells the supervisor the ETA.
  - **On leave / other**: asks for a reason and goes to the supervisor.
- Because opening the alert brings the app to the front, **no "Allow all the time" permission is needed**
  in phase 1.

**Phase 2 (automatic, needs "Allow all the time"):**
- On the shift day, register an OS geofence for the rostered property only (Android allows 100 per app;
  we use 1–2). The OS reports **ENTER / EXIT** even when the app is closed, at almost no battery cost.
- ENTER inside the shift window counts as arrival, so most people never see an alert.
- EXIT followed by more than 30 min outside asks, in a quiet notification, *You left at 11:25 — reason?*
  (Site work outside / Lunch / Leaving early). Supervisors see the away time; nothing is marked absent.
- Silent **probe push** at +20 min when there is no ENTER (the OS sometimes drops events). The phone
  takes one fix in the background and reports it.
- realme / Xiaomi / Oppo kill background apps. The duty-time fallback is a **foreground service with a
  visible "On duty at …" notification**, location every 15 min, stopped at shift end. This is the
  Rapido / Uber driver model.

### 3.5 Server jobs

- **`presence-tick` cron, every minute** (mobile server `vercel.json`, because ring pushes already live
  there). It reads
  `shift_presence WHERE state IN (awaiting_arrival, probing, alerted) AND check_due_at <= now()`
  (indexed), takes the next step for each row and sets the next `check_due_at`. The work is proportional
  to the rows that are due, not to all staff.
- **Roster trigger:** when `staff_rosters` rows are saved (web bulk save, import, swap), rebuild that day's
  `shift_presence` rows. If the shift starts within the hour, cancel or move it.
- **Nightly job, 00:05 IST:** build tomorrow's rows, close yesterday's (present / late / partial /
  absent / unreachable) and delete events older than 30 days.

### 3.6 Alerts (reuse what we built)

- New data-push type `PRESENCE_ALERT` next to `TICKET_ASSIGNED` in `lib/liveTickets/headless.ts`, a new
  Notifee channel `duty_alert_v1`, and a new `LockAlert` variant (same `AlertActivity`, so it shows over
  the lock screen).
- Phones without the ring build get a normal high-priority push with the same buttons.
- Never ring at night for a day shift: the alert window is the shift window only.

### 3.7 Admin

- **Set property location** (web + mobile property admin): *Use my current location* while standing at the
  gate, then drag the pin, then a radius slider from 50 to 500 m with a live circle on the map, plus
  optional *Add site Wi-Fi*. It is saved in `property_geofences`. A property with no location shows
  *Location not set — on-site check is off*.
- **Attendance board:** for each rostered person: arrived 10:58 · late 0 · away 25 min · or alerted 11:20,
  arrived 11:45 (late 45) · or unreachable.
- Per-property settings: grace minutes (20), outside-time before asking for a reason (30), escalation
  minutes (+25), who gets escalations.

---

## 4. Real test cases

Shift A = 11:00–20:00 at property P (fence 150 m) unless noted.

| # | Situation | What should happen | Why it does not go wrong |
|---|---|---|---|
| 1 | Arrives 10:52, taps Start duty inside the fence | `on_site`, arrived 10:52, late 0, **no alert** | Duty-start fix is the proof |
| 2 | Arrives 11:12 | No alert (before 11:20), late 12 | Check only at +20 |
| 3 | **Arrives 11:00, goes out at 11:15 for vendor / market work; the backend checks at 11:20** | **Stays `on_site`. No alert. Nothing is marked "not on property".** Phase 2: away from 11:15; if out more than 30 min, asked for a reason → *Site work outside* | The +20 check is an *arrival* check and arrival was already proven at 11:00 |
| 4 | Not there at 11:20 | Probe, then outside, then full-screen alert. At 11:45 still not there → supervisor told. Arrives 11:50 → `on_site`, late 50, open alerts cleared | Escalation ladder |
| 5 | Arrives 10:15, an hour early, and never taps Start duty | Phase 2: geofence ENTER at 10:15 counts (proof window opens 2 h before the shift). Phase 1: alert at 11:20, *I'm on site* → verified in 5 s | Early proof window |
| 6 | Standing at the building edge; GPS jumps 140 m → 210 m → 160 m | Stays inside or uncertain, **never outside** | +50 m buffer and two-reading rule |
| 7 | Works in the basement; fix accuracy 600 m | `uncertain`: asks *tap to confirm*; site Wi-Fi counts as proof | Bad accuracy never counts as outside |
| 8 | Phone dead or no internet at 11:20 | No reply to the probe → alert push queued → at +45 min the supervisor sees **unreachable** (not absent) | "Can't reach" is a different state from "off site" |
| 9 | Location permission denied, or set to "only while using" in phase 2 | The app shows a blocker on the duty screen; state is `no_permission`; the admin sees it | Capability reported at login |
| 10 | Fake-GPS app used to appear at site | Fix rejected (`mocked`), event logged, supervisor flagged | Mock flag plus speed check |
| 11 | Roster changed at 10:50 to W/O, or Leave applied | Row cancelled, no alert | Roster trigger |
| 12 | Reliever covering someone's shift | The reliever is checked; the original person is not | `relieving_user_id` |
| 13 | Night shift 22:00–06:00 | Check at 22:20 on the right date; closes at 06:00 next day | Real `timestamptz` start / end |
| 14 | Staff with no app account (offline roster staff) | Skipped; board shows *not trackable* | No device |
| 15 | Logged in on two phones; the one at home answers *outside* | Any inside proof from any of the user's devices wins; *outside* needs the latest active device | Device-aware rule |
| 16 | Two clients in the same tower (P1 floor 3, P2 floor 9) | Both fences overlap; GPS cannot tell floors apart, so either counts. Add Wi-Fi if it must be strict | Known limit, written down |
| 17 | Large campus, two buildings 400 m apart | `extra_circles` covers both | Multiple circles |
| 18 | Property has no location set | Feature off for it; admin nudged | Opt-in per property |
| 19 | Taps *Running late (15 min)* at 11:20 | One snooze to 11:35; supervisor sees the ETA; second alert at 11:35 if still not there | Snooze limit 1 |
| 20 | realme kills the app; no geofence events all day | Probe gets no reply, so a normal push is sent. Phase 2: the foreground service keeps it alive during duty | OEM fallback |
| 21 | Taps Start duty from home at 10:40 | Duty starts (do not block work), shift row stays `awaiting_arrival`, flagged *started duty off site*, and the +20 check still runs | Duty start is not trusted alone |
| 22 | Leaves at 17:00, shift ends 20:00, does not come back | Phase 2: away 3 h → `partial`; asked for a reason at 17:30 | Away time, not absent |
| 23 | Server clock UTC vs shift time IST | 11:00 IST = 05:30 UTC used everywhere | Property timezone |
| 24 | 3,000 shifts all start at 09:00 | 09:20 tick finds 3,000 due rows, sends probes in batches of 500 with up to 60 s of spread | Batching |

Each row becomes an automated test. The decision rules are written as one pure function,
`decide(shift, events, now, settings) → next state + actions`, so all 24 cases run as unit tests
without a phone. On the device we use Android Studio's emulator location and a mock-location app
**only on a test build**, plus a walk test at one real property (in, out, basement, lift).

---

## 5. Scale

| Staff on roster | Shifts / day | Phase 1 load | Phase 2 load |
|---|---|---|---|
| 1,000 | ~1,000 | ~1,000 duty-start fixes + a few hundred probes / alerts a day | + ~4 geofence events per person ≈ 4,000 rows |
| 10,000 | ~10,000 | ~10–20k small writes a day (~0.2 / s average, peaks at shift start) | ~40k events, plus 320k if the 15-min foreground fallback is on everywhere (~4 / s) |
| 100,000 | ~100,000 | ~200k a day | ~4M a day → needs the changes below |

Up to ~10k staff, plain Postgres (Supabase) and one cron are enough, because:
- the cron reads only due rows from an indexed table;
- raw events are monthly partitions deleted after 30 days;
- there is no continuous tracking by default.

Beyond that:
1. Phones post to a small ingest endpoint that pushes to a queue (Upstash / QStash or Supabase queues);
   a worker batches inserts every second.
2. Keep a hot `presence_last` table (one row per user, upsert) for the board; raw events stay cold.
3. Store distance + inside/outside and drop raw lat/lng after 7 days (privacy and size).
4. Shard the cron by property-id hash if one tick takes more than 30 s.
5. FCM multicast (500 per call) with jitter for the 09:00 / 18:00 peaks.

---

## 6. Privacy, law and Play Store (must do before launch)

- **DPDP Act 2023 (India):**
  - Clear consent screen: what we collect, why (attendance on rostered shifts), when (only in the shift
    window), who sees it (property admin / HR) and how long we keep it (30 days raw, summary 1 year).
  - The employee can see their own records.
- **Never outside the shift window.** No tracking on week-offs or after the shift ends.
- **Phase 2 background location:**
  - Google Play needs a prominent in-app disclosure, a Play Console declaration and a short video.
  - Workforce attendance is an accepted reason.
  - The persistent *On duty* notification is required for the foreground service anyway.
- Our privacy policy already says location is used for "Property check-in verification" (web and app),
  but no code does it yet. This feature makes that line true.

---

## 7. Build order

| Step | What | Size |
|---|---|---|
| P0 | Tables + `property_geofences` + timezone; fix the roster-coverage UTC bug; **Set property location** screen (web + mobile admin) | M |
| P0 | `shift_presence` builder (roster trigger + nightly job) and the pure `decide()` rules + the 24 unit tests | M |
| P1 | Start duty takes a GPS fix → `/api/presence/report` → arrival proof | S |
| P1 | `presence-tick` cron, probe → alert → escalate; `PRESENCE_ALERT` full-screen alert with the 3 buttons | M |
| P1 | Attendance board (present / late / unreachable) on web + mobile | M |
| P1 | Pilot at one property for 2 weeks; tune radius, grace and escalation | — |
| P2 | Background geofence ENTER / EXIT, away time + reason prompt, foreground-service fallback, Play declaration | L |
| P3 | Site Wi-Fi proof, selfie at duty start (we already have BioFRQ face for visitors), payroll / attendance export | M |

**Decisions needed from the owner before P0:**
1. Default radius (150 m?) and grace time (20 min?).
2. Who gets escalations: property admin, soft-service manager, or both?
3. Does phase 1 (alert + tap to confirm) go first, or straight to automatic phase 2?
4. Should a duty start from off site be blocked, or allowed and flagged (the plan says allowed and
   flagged)?
