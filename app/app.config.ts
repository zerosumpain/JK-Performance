import { existsSync } from 'node:fs';
import type { ExpoConfig } from 'expo/config';

/**
 * runtimeVersion says which store builds an over-the-air update may reach.
 * Raise it whenever native code changes (a new native package, a permission,
 * an Expo upgrade), then send a store build. `npm run check:native` catches a
 * forgotten bump. Docs: docs/app-updates.md
 */
const RUNTIME = '2';
/** What the stores show. It must match the version in App Store Connect; raise it for each store release. */
const VERSION = '1.0.0';
const apiUrl = (process.env.JK_API_URL ?? 'https://jk.strangeramblings.com').replace(/\/$/, '');
const local = apiUrl.startsWith('http://');
const build = process.env.JK_BUILD_NUMBER ?? '1';
const firebase = process.env.GOOGLE_SERVICES_FILE ?? './google-services.json';

const health = 'JK Performance reads your steps, sleep, heart rate, active energy, weight, distance and workouts so your habits and progress fill in automatically and, if you choose to share, your coach can see your activity and recovery.';

const config: ExpoConfig = {
  name: 'JK Performance',
  slug: 'jk-performance',
  scheme: 'jkperformance',
  version: VERSION,
  runtimeVersion: RUNTIME,
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'dark',
  backgroundColor: '#0A0A0A',
  platforms: ['ios', 'android', 'web'],
  extra: { apiUrl },
  updates: {
    url: `${apiUrl}/api/updates/manifest`,
    checkAutomatically: 'ON_LOAD',
    // Open at once on what's on the phone; a new version is fetched behind it.
    fallbackToCacheTimeout: 0,
    codeSigningCertificate: './certs/certificate.pem',
    codeSigningMetadata: { keyid: 'main', alg: 'rsa-v1_5-sha256' },
  },
  ios: {
    bundleIdentifier: 'com.jkperformance.app',
    buildNumber: build,
    supportsTablet: false,
    usesAppleSignIn: true,
    entitlements: { 'aps-environment': 'production' },
    infoPlist: {
      ITSAppUsesNonExemptEncryption: false,
      UIRequiresFullScreen: true,
      ...(local ? { NSAppTransportSecurity: { NSAllowsArbitraryLoads: true } } : {}),
    },
    privacyManifests: {
      NSPrivacyTracking: false,
      NSPrivacyTrackingDomains: [],
      NSPrivacyCollectedDataTypes: ['Name', 'EmailAddress', 'UserID', 'Health', 'Fitness', 'EmailsOrTextMessages', 'OtherUserContent', 'DeviceID', 'PurchaseHistory'].map(t => ({
        NSPrivacyCollectedDataType: `NSPrivacyCollectedDataType${t}`,
        NSPrivacyCollectedDataTypeLinked: true,
        NSPrivacyCollectedDataTypeTracking: false,
        NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality',
          // Opt-in notifications about news and offers use the token.
          ...(t === 'DeviceID' ? ['NSPrivacyCollectedDataTypePurposeDeveloperAdvertising'] : [])],
      })),
    },
  },
  android: {
    package: 'com.jkperformance.app',
    versionCode: Number(build),
    adaptiveIcon: { foregroundImage: './assets/android-foreground.png', monochromeImage: './assets/android-monochrome.png', backgroundColor: '#0A0A0A' },
    // Off: with it on, Back closes the app on Android 13 to 15 (React Native 0.88 only listens for it on 16).
    predictiveBackGestureEnabled: false,
    allowBackup: false,
    ...(existsSync(firebase) ? { googleServicesFile: firebase } : {}),
    permissions: [
      'android.permission.POST_NOTIFICATIONS',
      ...['STEPS', 'ACTIVE_CALORIES_BURNED', 'RESTING_HEART_RATE', 'WEIGHT', 'DISTANCE', 'SLEEP', 'HEART_RATE', 'EXERCISE'].map(p => `android.permission.health.READ_${p}`),
    ],
    blockedPermissions: ['android.permission.SYSTEM_ALERT_WINDOW', 'android.permission.RECORD_AUDIO', 'android.permission.CAMERA', 'android.permission.READ_EXTERNAL_STORAGE', 'android.permission.WRITE_EXTERNAL_STORAGE'],
  },
  web: { bundler: 'metro', output: 'single', favicon: './assets/icon.png' },
  plugins: [
    'expo-router',
    'expo-apple-authentication',
    ['expo-secure-store', { faceIDPermission: false }],
    ['expo-notifications', { icon: './assets/notification.png', color: '#D9D9D9', defaultChannel: 'coach' }],
    ['expo-splash-screen', { image: './assets/mark.png', imageWidth: 120, backgroundColor: '#0A0A0A' }],
    ['@kingstinct/react-native-healthkit', { background: false, NSHealthShareUsageDescription: health, NSHealthUpdateUsageDescription: 'JK Performance does not write to Apple Health. It only reads the data listed above, with your permission.' }],
    'react-native-health-connect',
    // Plays JK's voice notes, on screen only. Nothing records; Apple still wants the microphone line because the package can.
    ['expo-audio', { microphonePermission: 'JK Performance only plays voice notes. It does not record you.', recordAudioAndroid: false, enableBackgroundPlayback: false }],
    'expo-sharing',
    './plugins/with-signing',
    // Health Connect needs Android 8. Plain http only for a build pointed at the local test server.
    ['expo-build-properties', { android: { minSdkVersion: 26, usesCleartextTraffic: local } }],
  ],
  experiments: { typedRoutes: true },
};
export default config;
