# Iron Tide for Android

Native Android app (API 33+, Android 13+) built with Kotlin, Jetpack Compose, OpenGL ES 3.0, and Jetpack WindowManager for phones, tablets, and foldables.

## Architecture

- **Shared rules & bridge:** Runs the shared TypeScript rules engine and bridge ([packages/bridge/src/bridge.ts](../../packages/bridge/src/bridge.ts)) in AndroidX `JavaScriptEngine` (V8).
- **Generated assets & tokens:** Gradle tasks (`generate*IronTideTokens`, `generate*IronTideAssets`) generate `Tokens.kt`, `engine.js`, `rulebook.json`, `map.json`, `relief.jpg`, `pieces/`, and `battle2d/` into `app/build/` at build time.
- **Dependencies:** AndroidX Compose, WindowManager, JavaScriptEngine, Credential Manager, and Firebase Cloud Messaging. Networking uses `HttpURLConnection` and a small Kotlin WebSocket client (`/ws`); images use `BitmapFactory`.
- **Cross-platform server:** Connects to `https://irontide1942.com` (Debug builds include a `Prod` / `Staging` / `Local` server switcher in the Account dialog; Release builds enforce `https://` and hide the server switcher) supporting native Sign in with Google, 6-digit emailed sign-in codes, rotating refresh tokens, in-app account deletion (`DELETE /me`), `/ws` live push, group lobbies, matchmaking, friends/invites, power roster, server-side blocks/reports, FCM push notifications, and idempotent `requestId` actions.

## Build and test locally

No keystore, Google Cloud credentials, or `google-services.json` are required to build, run, or test locally:

```bash
pnpm android:build      # cd apps/android && ./gradlew assembleDebug
pnpm android:test       # cd apps/android && ./gradlew testDebugUnitTest
```

- **Local sign-in:** Emailed 6-digit code sign-in works immediately on any local debug build (against `https://irontide1942.com` or a local `apps/server`).
- **Live cross-platform integration test:**

```bash
pnpm --filter @game/server dev
IRONTIDE_TEST_SERVER_URL=http://127.0.0.1:3001 pnpm android:test
```

Debug builds accept `-e demo solo`, `-e demo hotseat`, or `-e demo home` as launch intent extras.

## Release signing, Google Sign-In, and Push Notifications

Secrets and keystores are **never committed** to this repository (`*.keystore`, `*.jks`, `keystore.properties`, and `app/google-services.json` are gitignored).

1. **Create one private Upload Keystore & configure GitHub `release` environment:**
   - Generate a private upload keystore once on a maintainer machine (never commit it):
     ```bash
     keytool -genkeypair -v -keystore release-upload.jks -alias irontide-upload \
       -keyalg RSA -keysize 2048 -validity 10000
     # Print the Upload Key SHA-1 (optional, for testing direct CI APKs with Google Sign-In):
     keytool -list -v -keystore release-upload.jks -alias irontide-upload | grep SHA1
     # Base64-encode for GitHub Secrets:
     base64 -w0 release-upload.jks
     ```
   - In GitHub repository settings, create an **Environment** named `release` (recommended: restrict deployment branches to `main` and require maintainer approval) and add these **Environment Secrets**:
     - `ANDROID_UPLOAD_KEYSTORE_BASE64`
     - `ANDROID_KEYSTORE_PASSWORD`
     - `ANDROID_KEY_ALIAS` (`irontide-upload`)
     - `ANDROID_KEY_PASSWORD`
     - `ANDROID_GOOGLE_SERVICES_JSON` (optional until FCM is enabled; see step 3)
   - Run the manual `.github/workflows/android-release.yml` workflow (or place credentials in gitignored `apps/android/keystore.properties` / `IRONTIDE_KEYSTORE_*` env vars) to build signed release `.aab` and `.apk` artifacts with R8 minification enabled.
2. **Google Play App Signing & Sign in with Google (GCP OAuth):**
   - In Google Play Console, create app `com.johntyler.irontide`, enable **Play App Signing**, upload the signed `.aab` from `android-release.yml`, and copy Google's **App signing key certificate SHA-1**.
   - In the same GCP project as `GOOGLE_WEB_CLIENT_ID`, create an **Android OAuth 2.0 Client ID** for package `com.johntyler.irontide` with the **Play App Signing SHA-1** (and optionally a second Android OAuth client for the Upload Key SHA-1 so direct APK downloads from GitHub Actions also support Sign in with Google).
   - No server code or Railway env changes are required: Credential Manager requests `GOOGLE_WEB_CLIENT_ID` as its `serverClientId`, so Google Play Services verifies the APK's SHA-1 and issues an ID token accepted by `POST /auth/google`.
3. **Android Push Notifications (FCM HTTP v1):**
   - Link the GCP project in Firebase Console, add Android app `com.johntyler.irontide`, and download `google-services.json`.
   - Store its contents in the GitHub `release` environment secret `ANDROID_GOOGLE_SERVICES_JSON` (or drop into gitignored `apps/android/app/google-services.json` locally). Gradle applies `com.google.gms.google-services` when that file is present and skips it when absent.
   - Create a GCP service account with minimal IAM role `roles/firebasecloudmessaging.admin`, generate a JSON key, and set `FCM_SERVICE_ACCOUNT_JSON` in Railway (`staging` and `production`) so `apps/server/src/push.ts` delivers turn, invite, friend, end-of-war, and chat pushes to Android devices registered at `POST /me/devices`.
