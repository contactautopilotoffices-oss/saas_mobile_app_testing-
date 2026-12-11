# iOS Deployment Report — Autopilot mobile app

**Date:** 2026-11-24
**App:** Autopilot (`saas_mobile_app`), Expo SDK 58 / React Native 0.88, EAS project `23a9e583-…`
**Bundle ID already set:** `com.autopilotoffices.fms` (same as Android package)
**Current version:** 1.0.1, `runtimeVersion` 1.0.1

---

## 1. Summary

The app can be built for iOS **without a Mac**. Expo EAS Build compiles it on Expo's cloud Macs, and `eas submit` uploads it to Apple, all from this Windows machine.

The code is mostly ready, since it is the same Expo project that already ships on Android. What is missing falls into three groups:

1. **Apple account and store setup.** Developer Program membership, App Store Connect record, privacy policy, screenshots, reviewer login. This is owner work and has the longest lead time.
2. **iOS config gaps in the project.** Firebase iOS file, permission texts, app icon, a plain-HTTP server URL. These are 1–2 days of dev work.
3. **App Review rule risks.** Sign in with Apple, in-app account deletion, AI data disclosure. These cause most first-time rejections and must be fixed before submitting.

**Rough timeline:** 1–3 weeks. Most of that is waiting on Apple and the D-U-N-S number. The engineering work is about 3–5 days.

---

## 2. What the owner must arrange (non-code)

| # | Item | Details | Cost / lead time |
|---|------|---------|------------------|
| O1 | **Apple Developer Program, enrolled as an Organization** | Enroll as *Autopilot Offices* (not as an individual), so the company name shows as the seller on the App Store. | **USD 99 / year**. Approval takes 1–7 days. |
| O2 | **D-U-N-S number** | Apple needs it for organization enrollment. Free from Dun & Bradstreet (Apple has a lookup page). | Free. **Up to about 2 weeks**, so start this first. |
| O3 | **Legal entity details** | Registered company name, address, website on the company domain, and a company email (not Gmail) for the Apple ID. | — |
| O4 | **App Store Connect access** | Add the developer as *App Manager*, or create an API key (Users and Access → Integrations) so EAS can submit without a 2FA prompt each time. | — |
| O5 | **Privacy Policy URL** (public web page) | Must list what the app collects: name, email, phone, photos, audio recordings, location, crash data (Sentry), and AI chat content sent to OpenAI. | Required |
| O6 | **Support URL** and marketing URL | A simple page on the website is enough. | Required |
| O7 | **App Review demo accounts** | Apple reviewers must be able to log in. Give working logins for at least one **tenant/client** and one **property admin**, with sample data, and explain in the notes what each role does. Apple **rejects** apps it cannot log into. | Required |
| O8 | **Screenshots** | iPhone 6.9" (1320×2868) is mandatory. iPad 13" is also mandatory **if iPad support stays on** (see C9). | — |
| O9 | **Store listing text** | App name (30 chars), subtitle, description, keywords, category (*Business* or *Productivity*), age rating questionnaire. | — |
| O10 | **Pricing / availability** | Free, choose countries (India + others). If the app is only for your own clients, consider **Unlisted** distribution or **Apple Business Manager custom app**. Both still go through review. | — |

---

## 3. Project / config work (engineering)

Findings come from `app.json`, `eas.json`, `package.json` and the source code.

| # | Gap found | Why it matters on iOS | Fix |
|---|-----------|----------------------|-----|
| C1 | **No `GoogleService-Info.plist`**. Only Android `google-services.json` exists, but `@react-native-firebase/app` and `messaging` are installed. | The iOS build **will fail or crash on launch** without it. | Add the iOS app in the Firebase console (bundle `com.autopilotoffices.fms`), download the plist, and set `"ios.googleServicesFile": "./GoogleService-Info.plist"`. |
| C2 | **No APNs key** | iOS push (FCM and Expo notifications) only works through Apple Push. | In the Apple Developer portal, create an **APNs Auth Key (.p8)**. Upload it to Firebase → Cloud Messaging. Let EAS manage push credentials. |
| C3 | **Missing iOS permission texts** (`NSxxxUsageDescription`). Only camera, mic (camera plugin) and photo-save are set. | iOS **crashes** when a permission is asked without a text, and Apple rejects vague texts. | Add to `ios.infoPlist` or the plugin configs:<br>• `NSPhotoLibraryUsageDescription` (expo-image-picker, used in 32 files)<br>• `NSLocationWhenInUseUsageDescription` (expo-location in `hooks/usePermissionManager.ts`)<br>• `NSFaceIDUsageDescription` (biometric login, `lib/biometric.ts`)<br>• `NSMicrophoneUsageDescription` for voice notes and meeting recording (expo-audio). Reword the current text, which says "video recording".<br>Each text should say the real reason, e.g. "Attach photos of the issue to your ticket." |
| C4 | **App icon has an alpha (transparent) channel**. `autopilot-icon-white.png` is 1024×1024 with transparency. | App Store Connect **rejects icons with alpha**. | Export a flat 1024×1024 PNG with no transparency and set it as `ios.icon`. |
| C5 | **`EXPO_PUBLIC_MOBILE_SERVER_URL` uses `http://`** (LAN dev address in `.env`). | iOS App Transport Security **blocks plain HTTP**, so every ticket/user API call would fail. | Production builds must point to the deployed **HTTPS** server. Put the prod URLs in `eas.json` → `production.env` (or EAS environment variables), not in the local `.env`. |
| C6 | **`SENTRY_AUTH_TOKEN` in `eas.json` is the literal text `"SENTRY_AUTH_TOKEN"`** | The Sentry source-map upload will fail and can break the production build. | Store the real token as an EAS secret (`eas env:create`) and remove the placeholder. Or set `SENTRY_DISABLE_AUTO_UPLOAD=true` like the preview profile. |
| C7 | **Android-only behaviour in Live Tickets**: Notifee full-screen alerts, foreground service, headless task (`lib/liveTickets/headless.ts`, `LockAlert.tsx`). | iOS has no full-screen intents or Android-style foreground services. Code that calls them must not crash. | Test on an iPhone. Guard Android-only calls with `Platform.OS === 'android'`. On iOS use a normal (or *time-sensitive*) push notification instead. |
| C8 | **Supabase OAuth redirect** (Google, Zoho, Apple) uses the `autopilot://` scheme. | The login round-trip must return to the app on iOS. | Check that the `autopilot://` redirect is in the Supabase Auth allow-list and test Google/Zoho login on iOS. |
| C9 | **`supportsTablet: true`** | Apple then reviews the app on iPad and needs iPad screenshots. Layouts made for phones often get rejected for broken iPad UI. | Recommended: set `supportsTablet: false` for the first release. iPhone-only apps still run on iPad in compatibility mode. |
| C10 | **Export compliance** | Apple asks about encryption on every upload. | Add `"ios.config.usesNonExemptEncryption": false` (the app only uses standard HTTPS). |
| C11 | **Unused native libraries** (`react-native-vision-camera`, `react-native-worklets-core`, Apple-auth package; no imports found) | They add build time and can bring extra permission or review questions. | Remove them from `package.json`, or keep them knowingly. |
| C12 | **Build number** | `appVersionSource: remote` with `autoIncrement` is already set. | EAS manages the iOS `buildNumber` automatically. |

---

## 4. App Review risks (likely rejection reasons)

| # | Risk | Apple rule | What to do |
|---|------|-----------|------------|
| R1 | **Login offers Google and Zoho but no Apple button.** `authService.signInWithApple()` exists, but `login.tsx` shows no Apple button. | **Guideline 4.8:** apps with third-party login must also offer Sign in with Apple (or an equal privacy-focused option). | Add a **"Continue with Apple"** button on iOS. Set up the Apple provider in Supabase (Services ID + key). Add `"ios.usesAppleSignIn": true`. Hiding Google/Zoho on iOS is the other option, but the button is cleaner. |
| R2 | **No in-app account deletion found.** The app has self sign-up. | **Guideline 5.1.1(v):** apps that let users create accounts must let them delete the account inside the app. | Add *Settings → Delete account*, which calls a server endpoint that deletes or anonymises the user. A "request deletion" flow is fine if it is clearly explained. |
| R3 | **AI features (Cassandra / OpenAI chat, voice).** | **Guideline 5.1.2:** personal data sent to a third-party AI must be disclosed, with the user's permission. | Show a one-time consent notice before the first AI chat, and name OpenAI in the privacy policy. |
| R4 | **Privacy "nutrition labels"** in App Store Connect | Must match what the app actually collects. | Declare contact info, user content (photos/audio), location, identifiers, diagnostics (Sentry). |
| R5 | **Reviewer cannot log in or sees empty screens** | **Guideline 2.1** (app completeness) | Provide demo accounts with data (O7). Make sure the production backend is live during review. |
| R6 | **Permission asked at launch with no reason given** | **Guideline 5.1.1** | Ask for each permission only when its feature is used. The existing `usePermissionManager` mostly does this, so check that onboarding does not ask for all of them at once. |
| R7 | **Business/B2B app open to the public** | **Guideline 3.2** | If only your clients will use it, choose Unlisted or Custom App distribution (O10) and say so in the review notes. |

---

## 5. Step-by-step release flow (from Windows)

```powershell
npm install -g eas-cli
```
```powershell
eas login
```
```powershell
eas credentials -p ios
```
Sign in with the Apple Developer account here. EAS creates the distribution certificate, provisioning profile and push key for you.

```powershell
eas build -p ios --profile preview
```
This is an internal test build. Register testers' iPhones with `eas device:create` first. You can also skip it and go straight to TestFlight.

```powershell
eas build -p ios --profile production
```
```powershell
eas submit -p ios --latest
```
This uploads the build to App Store Connect, where it appears in **TestFlight** after processing (about 15–30 minutes).

Then:
1. **TestFlight:** test all 4 roles on real iPhones (login, tickets, photos, push, voice, PDF share, biometric).
2. In App Store Connect, fill in the listing, privacy labels, demo accounts and screenshots, then **Submit for Review**.
3. Review usually takes **1–3 days**. Fix any rejection notes and resubmit.

Add a `submit.production.ios` block to `eas.json` (Apple ID / `ascAppId` / API key) so later submits run without prompts.

---

## 6. Checklist

**Owner**
- [ ] D-U-N-S number requested
- [ ] Apple Developer Program (Organization) paid and approved
- [ ] App Store Connect app record created (`com.autopilotoffices.fms`)
- [ ] Privacy policy and support pages live
- [ ] Demo accounts (tenant + admin) with sample data
- [ ] Screenshots and listing text

**Engineering**
- [ ] C1 GoogleService-Info.plist added
- [ ] C2 APNs key uploaded to Firebase
- [ ] C3 All iOS permission texts added
- [ ] C4 Flat (no alpha) app icon
- [ ] C5 Production HTTPS server URLs in EAS env
- [ ] C6 Sentry token fixed
- [ ] C7 Live Tickets / Notifee iOS-safe
- [ ] C8 OAuth redirect tested on iOS
- [ ] C9 `supportsTablet` decision
- [ ] C10 Encryption flag set
- [ ] R1 Sign in with Apple button
- [ ] R2 In-app account deletion
- [ ] R3 AI data consent notice
- [ ] TestFlight pass on all 4 roles

---

## 7. Costs at a glance

| Item | Cost |
|------|------|
| Apple Developer Program | USD 99 / year |
| D-U-N-S number | Free |
| EAS Build | Free tier has limited iOS builds per month with queue wait. Paid plans start around USD 19/month for faster, more builds. |
| Mac hardware | **Not needed** (EAS cloud build) |
| Test iPhone | Recommended: at least one real iPhone for TestFlight testing |
