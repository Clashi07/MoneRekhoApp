# Mobile app (Expo)

`apps/mobile`: Expo SDK 58, expo-router, TypeScript. Screens: Inbox, Sources, Add source, Settings, Login.

## Run

```bash
pnpm --filter @notify-hub/mobile prebuild      # generates android/ (gitignored)
pnpm --filter @notify-hub/mobile android       # needs Android Studio SDK + a device/emulator
```

Set `EXPO_PUBLIC_API_URL` (default `http://10.0.2.2:4000`, the emulator's alias for your PC). Real phones need your PC's LAN IP or a deployed API (https).

### Windows: native build prerequisites

The Android native build hits Windows' 260-character path limit. Two fixes are required (both already applied in this repo / one script away):

1. `nodeLinker: hoisted` in `pnpm-workspace.yaml` (shorter `node_modules` paths; already set).
2. Run `powershell -ExecutionPolicy Bypass -File scripts\setup-windows-native-build.ps1` once after `prebuild`. It swaps the old `ninja 1.10.2` in a **copy** of the SDK's CMake for a long-path-aware release, verifying a pinned SHA-256 first, and sets `cmake.dir` in the gitignored `android/local.properties`. Without it you get `ninja: error: manifest 'build.ninja' still dirty after 100 tries` or `ninja: error: Stat(...)`.

For the emulator only, build one ABI: `cd android && ./gradlew app:assembleDebug -PreactNativeArchitectures=x86_64`.

> A custom native module means this does **not** run in Expo Go. Use a development build (`expo run:android`) or EAS Build.

## Android push (FCM)

1. Firebase console → create project → add Android app `com.monerekho.app` → download `google-services.json` into `apps/mobile/` (gitignored).
2. Project settings → Service accounts → generate a key; give the JSON to the **API** as `FIREBASE_SERVICE_ACCOUNT_JSON` (inline or a file path).
3. In the app: Settings → Enable notifications. The FCM token is registered with the API via `POST /v1/devices`; the API deletes it automatically if FCM reports it unregistered.

## iOS

Expo's `getDevicePushTokenAsync` returns an **APNs** token on iOS, while the API sends through **FCM**. To support iOS add `@react-native-firebase/messaging` (and an APNs key in Firebase), register the FCM token instead, and for E2EE add a Notification Service Extension that opens the sealed blob. Until then `registerForPush()` returns `unsupported` on iOS rather than failing silently. iOS also has no API to read other apps' notifications.

## End-to-end encrypted pushes

Settings → "End-to-end encrypted pushes": the phone generates an X25519 keypair with the pure-JS `@notify-hub/crypto/portable` (byte-compatible with the server's libsodium, proven by interop tests in both directions; no native crypto module, because `react-native-libsodium` fails to build on Windows paths), stores the private key in the Keystore/Keychain, and registers only the public key. The API then sends **data-only** FCM messages carrying one sealed blob; `lib/background.ts` opens it with the private key and posts the local notification. Plain devices get a normal FCM `notification` the OS shows by itself (works even when the app was force-stopped; sealed ones need the app's background task to run).

## Forward other apps' notifications (Android)

`modules/notification-listener` (Kotlin, Expo Modules API) wraps a `NotificationListenerService`:

1. Settings → Grant notification access (system screen; only you can grant it).
2. Tick the apps to forward (default none). Saving creates/reuses a generic source "This phone (forwarded)", hands its ingest URL + token to native code, and adds a *mute-source* rule so forwarded copies stay inbox-only (they're already on this phone).
3. The service skips its own notifications, ongoing/foreground-service ones and group summaries, and posts `{title: "App: title", body, priority: low, dedupeKey}` to the hub. It keeps working when the React Native app is closed.

Play Store note: `BIND_NOTIFICATION_LISTENER_SERVICE` apps are reviewed; state the purpose clearly. Side-loading is unaffected.

## Status of this code

Verified: TypeScript type-checks, `expo prebuild --platform android` runs cleanly, Expo autolinking discovers `expo.modules.notificationlistener.NotificationListenerModule`, and the Kotlin module compiles (`./gradlew :notification-listener:compileDebugKotlin` → BUILD SUCCESSFUL, no warnings in module sources; Gradle 9.4.1, JDK 17). Not verified (compiling is not running): the app has never been run on a device or emulator, FCM delivery has never been exercised against a real Firebase project, and the background decrypt task is untested at runtime. Treat the first device run as the real test.
