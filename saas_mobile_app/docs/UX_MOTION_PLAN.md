# Mobile app: motion, loading, onboarding and input plan

Owner request 2026-11-21: take the motion rules, transitions, onboarding, loader and input patterns from the reels the owner shared and say where each one goes in our app, so the app feels production-ready and easy to use.

Rules that still apply:
- Figma sets the look. The web app (saas_one) sets fields, steps and rules. No new fields or steps come from this plan.
- Colours stay as they are: dark teal (#1D4E56), never black.
- These are React Native / Expo patterns. Where a reel names an iOS SwiftUI API (NavigationStack, `.navigationTransition(.zoom)`), we use the Expo Router / Reanimated equivalent.

Status key: **Have** = already in the app · **Part** = in some screens only · **To do** = not started.

---

## 1. The 19 motion rules: where each goes

| # | Rule | Where in our app | Status |
|---|------|------------------|--------|
| 1 | **Exaggeration** | Only for big moments: ticket closed, quote approved, material received, vendor tagged, all checklist slots done today. Not on every tap. | Part (success burst exists; checklist "all done" missing) |
| 2 | **Origin awareness** | ⋯ menus grow from the button (PopoverMenu). Next: the speed-dial "+" actions fan out from the "+"; sheets slide from the bottom; the photo viewer opens from the tapped photo. | Part |
| 3 | **Staggering** | List rows come in one after another (25–40 ms apart, first 8 rows only) on: dashboard widgets, ticket list, checklist Today slots, All runs, material requests, notifications. | To do |
| 4 | **Squash and stretch** | Buttons shrink slightly when pressed (0.97) and spring back: primary buttons, Start / Late entry pills, speed-dial "+", bottom-bar tabs, chips. | Part (PressableScale in some places) |
| 5 | **Rubber banding** | Lists over-scroll and spring back (native). Sheets: pulling up past the top stretches and springs back; pulling down closes. | Part (lists native; sheets no) |
| 6 | **Doherty threshold (under 400 ms)** | Every tap shows something within 400 ms: a press state, a haptic, a spinner in the button, or an optimistic update (chat send, checklist tick, status change). Slow API? The button shows a spinner, never a frozen screen. | Part |
| 7 | **Anticipation** | Long-press actions fill up before they fire (e.g. "hold to close ticket" for MST on the phone, "hold to delete"); the send button in chat tilts slightly before the message flies. | To do |
| 8 | **Fitts's law** | Main action at the bottom within thumb reach, full width, 52 px tall: Raise ticket, Submit checklist, Create material request, Save checklist. Tap targets at least 44 × 44. Kill tiny icon rows (done in checklist Templates, next: ticket detail top icons, assets list, stock rows). | Part |
| 9 | **Slow in, slow out** | All motion uses ease-out or springs, never linear. Already in the motion kit; check old screens that still use `Animated.timing` with linear easing. | Part |
| 10 | **Hick's law** | Fewer choices on screen: the "+" speed dial shows the 3–4 actions for that role only; filters live in one sheet; ⋯ menus hold rare actions; raise-ticket picks the category with AI, so the user doesn't scroll a long list. | Part |
| 11 | **Follow-through** | After the success tick lands, the ring keeps expanding for a beat (done). Next: the bottom-bar active dot overshoots slightly; a count badge bounces once when it changes. | Part |
| 12 | **Arcs** | Items that move to another place travel on a curve: a material item "flying" into the cart in the catalog, a photo thumbnail moving into the step after capture. | To do |
| 13 | **Von Restorff effect** | Exactly one thing per screen looks different: the overdue / SLA-breached ticket row gets the red edge, the "Due now" checklist slot is the only amber card, the one primary button is the only filled teal button. | Part |
| 14 | **Timing (under 300 ms)** | Screen and UI animations 180–300 ms. Exceptions: number count-ups (data, 600–750 ms) and the success burst (should drop from 1.4 s to about 0.9 s). | To do: shorten burst |
| 15 | **Interruptible motion** | Sheets can be dragged back mid-open; a tap on the backdrop during a burst closes it; "Undo" in the toast for deletes (done for material requests; next: ticket comment delete, checklist template delete, stock moves). | Part |
| 16 | **Secondary action** | A small flourish that backs the main action: a haptic + the count chip ticking down when a ticket closes; the step number turning into a tick in the checklist runner; the camera button pulsing once after a photo is saved. | Part |
| 17 | **Solid drawing** | Cards have a soft shadow and lift slightly on press; the hero cards keep the teal gradient; the bottom sheet has a shadow edge. | Have (Ops kit) |
| 18 | **Frequency of use** | Things used 50 times a day get almost no animation: checklist step ticks, chat send, filter chips, tab switches (fade only). The big burst is only for rare, important actions. Count-ups run on first load, not on every refresh with the same number. | Have (rule to keep) |
| 19 | **Peak-end rule** | Make the ending of each main job feel good: ticket closed → burst + "Closed in 2 h 10 m"; checklist submitted → score ring + "On time"; material request sent → "Request sent!" screen (done); end of day for MST → "You closed 6 tickets today" card. | Part |

---

## 2. The 6 screen transitions: where each goes

| Transition | Use it for | Screens | Status |
|------------|-----------|---------|--------|
| **Push** (slide in from the right, swipe back works even with our own header) | Going deeper | Ticket list → ticket detail; More → Settings → sub-pages; Assets → asset detail; Material requests → request detail; Checklist All runs → run detail | Part: check that swipe-back is on everywhere we hide the header (`gestureEnabled: true`) |
| **Drawer** (sheet only as tall as its content, page stays visible behind) | Small tasks that need the page behind | Reassign ticket, change status, tag vendor, add comment, filters, pick property, checklist "missing items", date picker, ⋯ actions that need a form | Part: OpsSheet has a fixed max height; make it size to content |
| **Zoom** (card grows into its page) | Opening cards from a grid | Dashboard widget tiles → module page; More tiles → module; photo grid → photo viewer | To do (Reanimated shared transition is experimental: try on one screen first) |
| **Matched** (same element on card and page grows into place) | Card and page share one element | Ticket row photo → ticket detail hero photo; asset thumbnail → asset hero; MR item photo → MR detail | To do (same caution as Zoom) |
| **Fade** (0.2 s ease-out, no slide) | Quick swaps on the same page | Tabs (All runs / Templates / Settings), filter chips, Segmented controls, ticket list Opened / Closed, dashboard hero carousel content | Part |
| **Bloom** (blur, cards fly out of the tab icon one after another, 0.02 s apart) | The app's one "aha" moment | Use once: the "+" speed dial opening (actions fly out of the "+"), or the first time a role opens its dashboard. Closing goes back faster. | To do |

---

## 3. Onboarding (8 patterns)

Today a new user goes login → `/onboarding` (pick organisation / property) → dashboard. There is no "what can I do here" help.

| Pattern | Where in our app | Priority |
|---------|------------------|----------|
| **01 Carousel** | 3 slides before login on first install only: "Raise a ticket in 10 seconds", "Checklists with photo proof", "See your building live". Skip button. Not shown again. | Low |
| **02 Coach mark** | One pointer per role on first dashboard visit: tenant → "Tap + to raise a ticket"; MST → "Your tickets for today"; property admin → "Tap a number to see the list". One at a time, never more than 3 in total. | High |
| **03 Checklist** | "Get started" card on the dashboard for new users (hides when done): set a profile photo, turn on notifications, raise or view your first ticket, (admin) add a checklist template. With a progress bar. | Medium |
| **04 Product tour** | Only for property admin / ops super admin dashboards (many widgets): a 4-step tour of the hero cards, widgets, bottom bar and "+". | Low |
| **05 Permission priming** | Explain before the phone asks. Notifications: done. Still to do: camera (first photo in raise ticket / checklist), microphone (voice note, meetings), location (attendance / check-in), photos (gallery upload). One short card: why, and "Not now". | High |
| **06 Interests** | Not a feed app, so skip. Closest use: MST picks the skills they handle (electrical, plumbing…) only if the web has this field. | Skip |
| **07 Empty state** | One clear button on every empty list: tickets ("Raise a ticket"), checklists ("New checklist"), material requests ("New request"), assets, visitors, petty cash. Mostly done via OpsEmpty; audit the old screens. | Medium |
| **08 Setup wizard** | Turn `/onboarding` into one question per step: organisation → property → role confirm → notifications. Progress dots at the top, Back on each step. Same data as now. | Medium |

---

## 4. Loading states (8 patterns)

| Loader | Where in our app | Status |
|--------|------------------|--------|
| **01 Spinner** | Only inside buttons while saving (Send, Approve, Save) and for waits under 1 s. Never a full-screen spinner on a page that has a layout. | Part: about 230 files still use ActivityIndicator, many full-screen; replace those with skeletons |
| **02 Typing dots** | Ticket chat while the other side is typing (if the server sends it), and Cassandra / HR assistant while the AI writes. | Part |
| **03 Progress bar** | Photo and video uploads (checklist runner, raise ticket, MR photos), CSV report download, bulk import. Show real percent. | To do |
| **04 Skeleton screen** | Every list and detail page: tickets, ticket detail, checklist, material requests, assets, stock, users, visitors, petty cash, notifications. | Part (OpsSkeleton in about 10 screens; old screens still spin) |
| **05 AI shimmer** | Wherever AI is thinking: raise-ticket category guess, AI checklist photo scoring, AI Layout (floor plan → checklists), Cassandra answers, AI classification card. A soft shimmer over the card instead of a spinner. | To do |
| **06 Progress ring** | Checklist Today ring and run score (done); next: ticket SLA ring on ticket detail (time left), PPM completion, attendance for the month. | Part |
| **07 Pull to refresh** | Every list. Same teal colour everywhere; haptic tick when it triggers. | Part: about 115 files have it; make the colour consistent |
| **08 Shape morph** | The startup splash only: the Autopilot logo morphs into the loading dot, on the teal splash. | To do (low) |

---

## 5. Input fields (8 patterns)

| Pattern | Where in our app | Priority |
|---------|------------------|----------|
| **01 Floating label** | The shared input (OInput): the label moves up when you type, so the hint never disappears. Use in raise ticket, checklist form, material request, petty cash, visitor entry, profile, settings. | High |
| **02 Password** | Login already has show / hide. Add caps-lock style hint and "Forgot password" link check. Strength meter only if the app has a set / change password screen. | Low |
| **03 Search** | Live suggestions with the matching part in bold, recent searches, clear (×): ticket list, assets, stock items, material catalog, people pickers (reassign, assign checklist), property switcher. | High |
| **04 Validation** | Inline, right under the field, as soon as the user leaves it: "Name is needed", "Pick an end time after the start", "Amount must be more than 0". Save button stays tappable and scrolls to the first error. Use in every form. | High |
| **05 One-time code** | Only if login moves to OTP (not today). Also usable for visitor pass / gate codes if the web has them. | Skip for now |
| **06 Stepper** | Quantity with − and + buttons: material request catalog, stock move / issue, petty cash item count, PPM spares. Long-press + to count fast. | High |
| **07 Tags** | Checklist checkpoints and clean-photo labels (type, Enter makes a chip), ticket tags, asset tags, meeting attendees. | Medium |
| **08 Date mask / picker** | Never ask people to type dates or HH:MM: native date and time pickers (done in checklist form and history), next in petty cash, visitors, PPM schedule, leave / HR, reports date ranges. Where typing is needed, auto-format (DD/MM/YYYY). | Medium |

---

## 6. Build order

Each phase is small enough to test on the phone and commit on its own.

**Phase A: quick wins (shared code, every screen benefits)**
1. Shorten the success burst to about 0.9 s; screen animations to 300 ms or less (rule 14).
2. Press feedback on every button, chip and card: shrink + spring + light haptic (rules 4, 6).
3. Stagger list rows on first load (rule 3).
4. Fade for tab, filter and segmented changes (Fade transition).
5. Swipe-back on every pushed screen with a custom header (Push transition).

**Phase B: forms and inputs**
1. Floating-label OInput + inline validation, used first in raise ticket, checklist form, material request.
2. Stepper for quantities (catalog, stock).
3. Search with live suggestions (tickets, assets, stock, people picker).
4. Native date / time pickers everywhere a date is typed.
5. Tags input for checkpoints and labels.

**Phase C: loading**
1. Replace full-screen spinners with skeletons, module by module.
2. Upload progress bar for photos and videos.
3. AI shimmer for AI steps.
4. One pull-to-refresh colour across the app.

**Phase D: onboarding**
1. Permission priming for camera, microphone, location, photos.
2. One coach mark per role on the first dashboard visit.
3. "Get started" checklist card for new users.
4. `/onboarding` as a one-question-per-step wizard.

**Phase E: polish (try on one screen first, keep only if smooth on the realme)**
1. Sheets sized to their content with rubber banding.
2. Zoom / matched photo from ticket row into ticket detail.
3. Bloom for the "+" speed dial.
4. Peak-end cards (ticket closed time, end-of-day summary for MST).
5. Hold-to-confirm for risky actions (anticipation).

---

## 7. Guard rails

- Respect the phone's "Reduce motion" setting (motion kit already does).
- Things used many times a day stay quiet: no burst on a checklist step tick, no count-up on every refresh.
- Test on the low-end realme, not just a fast phone: if an animation drops frames, cut it.
- Device testing: never submit, send, approve or delete while checking (memory rule).
