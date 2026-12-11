# iOS Build & Release Checklist — Autopilot

**Date:** 2026-11-24 · **Status:** Apple Developer account is active and paid
**App:** `saas_mobile_app` · Bundle ID `com.autopilotoffices.fms` · Version 1.0.1
**Build method:** Expo EAS cloud build from Windows. **No Mac needed.**

Each step is marked with who does it:
- **[You]** steps happen in the Apple, Firebase or Supabase websites and need your logins.
- **[Dev]** steps are code changes in this project.

Work top to bottom. Each phase depends on the one before it.

---

## Phase 1 — Apple account setup  [You]  (~30 min)

- [ ] **1.1 Check your membership.** At developer.apple.com → Account → Membership, note the **Team ID** (10 characters). Check that the entity name is the one you want shown as the seller on the App Store.
- [ ] **1.2 Create the APNs key (needed for push notifications).**
  Certificates, IDs & Profiles → **Keys** → **+** → name it "Autopilot Push" → tick **Apple Push Notifications service (APNs)** → Continue → Register → **Download the `.p8` file**.
  ⚠ Apple lets you download this file **only once**. Store it safely and note the **Key ID**.
- [ ] **1.3 Create an App Store Connect API key (lets EAS upload builds without 2FA prompts).**
  appstoreconnect.apple.com → Users and Access → **Integrations** → App Store Connect API → **Team Keys** → **+** → name "EAS", role **App Manager** → Generate → **download the `.p8`** (also one-time). Note the **Key ID** and the **Issuer ID** shown at the top of the page.
- [ ] **1.4 Create the app record.**
  App Store Connect → **Apps** → **+** → **New App**:
  - Platform: iOS
  - Name: *Autopilot* (must be unique on the App Store; if it is taken, try e.g. "Autopilot FMS" or "Autopilot Offices")
  - Primary language: English
  - Bundle ID: `com.autopilotoffices.fms`. If it is not in the dropdown yet, register it first under Certificates, IDs & Profiles → Identifiers → **+** → App IDs → explicit ID `com.autopilotoffices.fms`, with capabilities **Push Notifications** and **Sign in with Apple** ticked.
  - SKU: `autopilot-fms-ios`
  - After creating it, note the **Apple ID** number under App Information. This is the `ascAppId`.

## Phase 2 — Firebase (push notifications)  [You]  (~15 min)

- [ ] **2.1** Open the Firebase console, select the same project as the Android app, then Project settings → **Add app** → **iOS** → bundle ID `com.autopilotoffices.fms`.
- [ ] **2.2** Download **`GoogleService-Info.plist`** and send it to the dev, or save it in `mono-repo/saas_mobile_app/`.
- [ ] **2.3** Go to Project settings → **Cloud Messaging** → Apple app configuration → **Upload APNs Authentication Key**. Use the `.p8` from step 1.2, its Key ID, and your Team ID.

## Phase 3 — Supabase (Sign in with Apple)  [You + Dev]  (~15 min)

Apple requires a "Sign in with Apple" button because the app offers Google and Zoho login (App Review guideline 4.8).

- [ ] **3.1 [You]** Supabase dashboard → Authentication → **Providers** → **Apple** → Enable. Under **Client IDs**, add `com.autopilotoffices.fms`. This is enough for the native iPhone sign-in described in 4.6.
- [ ] **3.2 [You]** Under Authentication → URL Configuration → **Redirect URLs**, check that `autopilot://**` is listed. The Google and Zoho login on iPhone needs it.

## Phase 4 — Code changes  [Dev]  (~2–3 days)

- [ ] **4.1 Add the Firebase iOS file.** Put `GoogleService-Info.plist` in `saas_mobile_app/` and add `"googleServicesFile": "./GoogleService-Info.plist"` to the `ios` block (see 4.2).
- [ ] **4.2 Complete the `ios` block in `app.json`:**
  ```json
  "ios": {
    "supportsTablet": false,
    "bundleIdentifier": "com.autopilotoffices.fms",
    "googleServicesFile": "./GoogleService-Info.plist",
    "icon": "./assets/images/autopilot-icon-ios.png",
    "usesAppleSignIn": true,
    "config": { "usesNonExemptEncryption": false },
    "infoPlist": {
      "NSPhotoLibraryUsageDescription": "Autopilot needs your photos so you can attach pictures to tickets, checklists and reports.",
      "NSLocationWhenInUseUsageDescription": "Autopilot uses your location to confirm you are on site for attendance and checklists.",
      "NSFaceIDUsageDescription": "Autopilot uses Face ID so you can sign in quickly and securely."
    }
  }
  ```
  `supportsTablet: false` means no iPad screenshots or iPad layout review. iPhone apps still run on iPad.
- [ ] **4.3 Fix the microphone and camera texts.** In the `expo-camera` plugin in `app.json`, change `microphonePermission` to: *"Autopilot uses the microphone to record voice notes and meetings and for the voice assistant."* The current text says "video recording", which is not what the app does.
- [ ] **4.4 Make an icon without transparency.** The current icon has a transparent layer, which Apple rejects. Run this in `saas_mobile_app/`:
  ```powershell
  node -e "require('sharp')('./assets/images/autopilot-icon-white.png').flatten({background:'#FFFFFF'}).toFile('./assets/images/autopilot-icon-ios.png')"
  ```
- [ ] **4.5 Set the production server URLs as EAS environment variables.** `.env` is git-ignored, so the cloud build **does not receive it**. The current `EXPO_PUBLIC_MOBILE_SERVER_URL` is also `http://localhost`, which would fail on iPhone. Run each of these:
  ```powershell
  eas env:create --environment production --name EXPO_PUBLIC_MOBILE_SERVER_URL --value https://<your-production-server> --visibility plaintext
  ```
  ```powershell
  eas env:create --environment production --name EXPO_PUBLIC_SUPABASE_URL --value <value from .env> --visibility plaintext
  ```
  ```powershell
  eas env:create --environment production --name EXPO_PUBLIC_SUPABASE_ANON_KEY --value <value from .env> --visibility sensitive
  ```
  Do the same for `EXPO_PUBLIC_CASSANDRA_API_URL`, `EXPO_PUBLIC_VOICE_API_URL` and `EXPO_PUBLIC_AUTOPILOT_ORG_ID`. Then add `"environment": "production"` to the `production` profile in `eas.json`.
  **Decision needed [You]:** which HTTPS server is production? `.env` has `saas-testing-mu.vercel.app` commented out. Is that the right one?
- [ ] **4.6 Add the "Continue with Apple" button (iPhone only).** Install `expo-apple-authentication`, show the button in `app/(auth)/login.tsx` next to Google and Zoho, and sign in with `supabase.auth.signInWithIdToken({ provider: 'apple', token })`. This replaces the browser-based `signInWithApple()` in `services/authService.ts`, which is never shown today. Remove the unused `@invertase/react-native-apple-authentication`.
- [ ] **4.7 Add in-app account deletion.** Apple requires it because users can sign up in the app (guideline 5.1.1(v)). No delete-account option exists today. Add *More → Settings → Delete account*: confirmation, then a server endpoint that deletes or anonymises the user, then sign out. Follow the access rules from the web server.
- [ ] **4.8 Add an AI consent notice.** Before the first Cassandra chat or voice use, show a one-time screen saying messages are processed by OpenAI, with Agree / Not now (guideline 5.1.2). Remember the choice.
- [ ] **4.9 Make Live Tickets safe on iOS.** Full-screen alerts, foreground service and the headless task (`lib/liveTickets/headless.ts`, `LockAlert.tsx`, Notifee calls) are Android-only. Wrap them in `Platform.OS === 'android'`; on iOS, a normal push notification is enough.
- [ ] **4.10 Fix the Sentry token.** In `eas.json` production, `SENTRY_AUTH_TOKEN` is the literal text "SENTRY_AUTH_TOKEN". Either store the real token (`eas env:create --environment production --name SENTRY_AUTH_TOKEN --value <token> --visibility secret`) and remove the placeholder, or set `"SENTRY_DISABLE_AUTO_UPLOAD": "true"`.
- [ ] **4.11 Remove unused native libraries.** Uninstall `react-native-vision-camera` and `react-native-worklets-core`; nothing in the code imports them.
- [ ] **4.12 Add the submit settings to `eas.json`.** These let `eas submit` run without questions:
  ```json
  "submit": {
    "production": {
      "ios": {
        "ascAppId": "<Apple ID number from step 1.4>",
        "appleTeamId": "<Team ID from step 1.1>",
        "ascApiKeyPath": "./keys/AuthKey_XXXX.p8",
        "ascApiKeyId": "<Key ID from 1.3>",
        "ascApiKeyIssuerId": "<Issuer ID from 1.3>"
      }
    }
  }
  ```
  Add `keys/` to `.gitignore`. **Never commit the `.p8` files.**

## Phase 5 — Build  [Dev, from Windows]  (~30–60 min per build)

Run each command from `mono-repo/saas_mobile_app`:

- [ ] **5.1**
  ```powershell
  eas login
  ```
- [ ] **5.2** Sign in with the Apple account when asked. Let EAS **create the distribution certificate and provisioning profile**, and choose to **use the existing APNs key** from 1.2.
  ```powershell
  eas credentials -p ios
  ```
- [ ] **5.3** Build the app. It queues on Expo's Macs; the link shows progress. If it fails, open the build log and fix the error.
  ```powershell
  eas build -p ios --profile production
  ```
- [ ] **5.4** Upload the build to App Store Connect. It appears in TestFlight after 15–30 minutes of processing.
  ```powershell
  eas submit -p ios --latest
  ```

## Phase 6 — Test on real iPhones (TestFlight)  [You + Dev]  (~1–2 days)

- [ ] **6.1** App Store Connect → TestFlight → add **internal testers** (team Apple IDs). They install the **TestFlight** app and accept the invite.
- [ ] **6.2** Test all 4 roles (property admin, technician/MST, tenant/client, vendor):
  - [ ] Login: email, Google, Zoho, **Apple**, biometric
  - [ ] Push notifications arrive (app closed and app open)
  - [ ] Camera, photo attach, saving QR images to Photos
  - [ ] Voice notes, meeting recording, Cassandra chat and voice
  - [ ] PDF generate and share
  - [ ] Live Tickets: no crash on iPhone
  - [ ] Delete account works (use a throwaway account)
  - [ ] Each permission prompt shows the correct text
- [ ] **6.3** Fix any issues, then rebuild (5.3) and resubmit (5.4). The build number goes up automatically.

## Phase 7 — App Store listing & review  [You]  (~1 day + 1–3 days review)

- [ ] **7.1 Privacy Policy URL**, a public page that names the data collected: name, email, phone, photos, audio, location, crash logs (Sentry), and AI chat sent to OpenAI.
- [ ] **7.2 Support URL.**
- [ ] **7.3 App Privacy questionnaire** (App Store Connect → App Privacy). Declare: Contact Info, User Content (photos/audio), Location, Identifiers, Diagnostics. Mark it as linked to the user and not used for tracking.
- [ ] **7.4 Screenshots:** iPhone **6.9"** (1320×2868), 3–10 images. They can be taken on a large iPhone through TestFlight.
- [ ] **7.5 Listing text:** subtitle, description, keywords, category **Business**, age rating questionnaire (likely 4+).
- [ ] **7.6 App Review information:**
  - Demo logins for a **tenant** and a **property admin**, with sample tickets and data
  - Notes explaining the roles, and that it is a facility-management app for Autopilot Offices clients
  - Contact phone and email
- [ ] **7.7 Distribution:** public, or **Unlisted** (link-only, good for client-only apps). Choose countries.
- [ ] **7.8** Select the build → **Add for Review** → **Submit**.
- [ ] **7.9** If Apple rejects it, read the note in App Store Connect, fix it, rebuild and resubmit.

---

## Information I need from you to start Phase 4

1. `GoogleService-Info.plist` (step 2.2)
2. Production HTTPS server URL (step 4.5)
3. Team ID, the App Store Connect API key `.p8`, Key ID, Issuer ID, and the app's Apple ID number (steps 1.1, 1.3, 1.4)
4. Whether the app should be **public** or **unlisted**

## Time estimate

| Phase | Who | Time |
|------|-----|------|
| 1–3 Accounts / Firebase / Supabase | You | ~1 hour |
| 4 Code changes | Dev | 2–3 days |
| 5 Build & upload | Dev | ~1 hour |
| 6 TestFlight testing | You + Dev | 1–2 days |
| 7 Listing + Apple review | You | 1 day + 1–3 days review |
| **Total** | | **about 1–1.5 weeks** |
