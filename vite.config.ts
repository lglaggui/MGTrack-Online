import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

/**
 * ============================================================================
 * MGTrack Native Mobile Packaging Guide (Android APK / AAB & iOS IPA)
 * ============================================================================
 *
 * This Vite configuration builds the MGTrack Progressive Web App (`dist/`)
 * using `vite-plugin-pwa` with offline map-tile caching, service worker assets,
 * and `/?app=mobile` as the mobile entry route.
 *
 * Because Android (`.apk` / `.aab`) and iOS (`.ipa`) binaries require native
 * SDK toolchains (Android Studio / Gradle and macOS Xcode), package the PWA
 * outside the web container using Capacitor (recommended) or Bubblewrap TWA.
 *
 * ----------------------------------------------------------------------------
 * OPTION A: Turnkey Capacitor Project Export (Fastest — Live Hybrid Shell)
 * ----------------------------------------------------------------------------
 * MGTrack serves a pre-configured native wrapper project at:
 *   GET /api/mobile/native-project.zip  ->  mgtrack-capacitor-app.zip
 * Unzip it and follow `README.md` (includes `.github/workflows/build-android-apk.yml`
 * for cloud Android APK builds without installing Android Studio locally).
 *
 * ----------------------------------------------------------------------------
 * OPTION B: Package `dist/` Directly with Capacitor (Offline-Bundled Assets)
 * ----------------------------------------------------------------------------
 * 1. Install Capacitor CLI, core runtime, native platforms, and Geolocation:
 *      npm install @capacitor/core @capacitor/android @capacitor/ios @capacitor/geolocation
 *      npm install -D @capacitor/cli
 *
 * 2. Initialize Capacitor pointing `webDir` to Vite's build output (`dist`):
 *      npx cap init "MGTrack" "com.mgmultigas.mgtrack" --web-dir dist
 *
 *    In `capacitor.config.ts`, set:
 *      - `webDir: 'dist'`
 *      - `server: { androidScheme: 'https' }`
 *      - Optional hybrid API base / live URL if bundling assets locally:
 *        set `VITE_API_BASE_URL` or configure `server.url` to your deployed HTTPS origin.
 *
 * 3. Build the production PWA bundle and generate native projects:
 *      npm run build
 *      npx cap add android
 *      npx cap add ios        # macOS only
 *      npx cap sync
 *
 *    Re-run `npm run build && npx cap sync` after every frontend update.
 *
 * 4. Configure Required Native GPS & Camera Permissions:
 *    - Android (`android/app/src/main/AndroidManifest.xml`, above `<application>`):
 *        <uses-permission android:name="android.permission.INTERNET" />
 *        <uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />
 *        <uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />
 *        <uses-permission android:name="android.permission.ACCESS_BACKGROUND_LOCATION" />
 *        <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
 *        <uses-permission android:name="android.permission.FOREGROUND_SERVICE_LOCATION" />
 *        <uses-permission android:name="android.permission.WAKE_LOCK" />
 *
 *    - iOS (`ios/App/App/Info.plist`, inside `<dict>`):
 *        NSLocationWhenInUseUsageDescription
 *        NSLocationAlwaysAndWhenInUseUsageDescription
 *        NSCameraUsageDescription
 *        UIBackgroundModes -> ["location"]
 *      Also enable `Signing & Capabilities -> Background Modes -> Location updates` in Xcode.
 *
 * 5. Build Distribution Binaries:
 *    - Android Debug APK (QA sideloading):
 *        cd android && ./gradlew assembleDebug
 *        Output: android/app/build/outputs/apk/debug/app-debug.apk
 *
 *    - Android Production Release APK & Play Store AAB:
 *        keytool -genkey -v -keystore mgtrack-release.keystore -alias mgtrack -keyalg RSA -keysize 2048 -validity 10000
 *        Configure `signingConfigs.release` in `android/app/build.gradle`, then run:
 *        cd android && ./gradlew assembleRelease   # signed APK for MDM / direct install
 *        cd android && ./gradlew bundleRelease     # signed AAB for Google Play Store
 *
 *    - iOS Production IPA (requires macOS + Apple Developer account + Xcode):
 *        npx cap open ios
 *        Select your Team & Provisioning Profile, then `Product -> Archive -> Distribute App`
 *        (or `xcodebuild archive` + `xcodebuild -exportArchive -exportOptionsPlist ExportOptions.plist`)
 *        to produce a signed `.ipa` for TestFlight, App Store, or Ad-Hoc distribution.
 *
 * ----------------------------------------------------------------------------
 * OPTION C: Android Trusted Web Activity (Bubblewrap CLI, Live HTTPS PWA)
 * ----------------------------------------------------------------------------
 * For Android-only wrapping without native plugins:
 *   npx @bubblewrap/cli init --manifest https://<your-domain>/manifest.webmanifest
 *   npx @bubblewrap/cli build
 * Produces a signed Play-Store-ready `.apk` and `.aab` backed by Chrome Custom Tabs.
 */
export default defineConfig(() => {
  return {
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      sourcemap: false,
    },
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: [
          'icon.svg',
          'apple-touch-icon.png',
          'pwa-192x192.png',
          'pwa-512x512.png',
          'pwa-maskable-512x512.png',
          'assets/mg-multigas-logo.jpg',
        ],
        manifest: {
          id: '/',
          name: 'MGTrack Fleet & Delivery Tracker',
          short_name: 'MGTrack',
          description:
            'Real-time LPG fleet GPS tracking, offline delivery routing, geofencing, and dispatch control.',
          theme_color: '#12334b',
          background_color: '#f4f7f9',
          display: 'standalone',
          start_url: '/?app=mobile',
          scope: '/',
          categories: ['business', 'navigation', 'productivity'],
          shortcuts: [
            {
              name: 'Driver App',
              short_name: 'Driver',
              description: 'Open driver stops, live GPS route, and offline POD',
              url: '/?app=mobile',
            },
            {
              name: 'Live Fleet Map',
              short_name: 'Live Map',
              description: 'Open fleet live map and dispatch view',
              url: '/',
            },
          ],
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          globPatterns: ['**/*.{js,css,html,ico,png,jpg,svg,woff,woff2}'],
          navigateFallbackDenylist: [/^\/api\//, /^\/ws/],
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365},
                cacheableResponse: {statuses: [0, 200]},
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365},
                cacheableResponse: {statuses: [0, 200]},
              },
            },
            {
              urlPattern: /^https:\/\/([a-c]\.tile\.openstreetmap\.org|server\.arcgisonline\.com)\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'mgtrack-map-tiles',
                expiration: {maxEntries: 1200, maxAgeSeconds: 60 * 60 * 24 * 30},
                cacheableResponse: {statuses: [0, 200]},
              },
            },
          ],
        },
        devOptions: {
          enabled: true,
          type: 'module',
        },
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
