# LiveTracker v2.0 — Premium Android & Web Application
> Designed & Engineered by **Gangadhar**  
> Package: `com.gangadhar.livetracker`

**LiveTracker** is a modern, privacy-respecting real-time location sharing and tracking application built with a native Android experience (Capacitor) and a high-performance Node.js / Socket.IO backend.

---

## 📱 Generated Android APK

The compiled debug APK is ready in the root directory:
- **Direct APK**: [`LiveTracker.apk`](file:///D:/live-location-tracker-master/LiveTracker.apk) (4.16 MB)
- **Gradle Build Output**: `android/app/build/outputs/apk/debug/app-debug.apk`

---

## ✨ Features

- **Material Design 3 Android Experience**: Sleek dark and light themes, subtle glassmorphism, 48dp touch targets, Inter/Roboto typography.
- **Splash Screen**: Animated radar pulse logo with tagline *"Stay connected. Share securely."*
- **5-Tab Fixed Bottom Navigation**:
  1. **Home**: Welcome dashboard, server connectivity badge, active devices counter, quick actions, authorized active devices cards.
  2. **Map**: Fullscreen interactive Leaflet map with OpenStreetMap tiles, custom radar-pulse marker, historical polyline route trail, auto-follow toggle, recenter button, and an expandable bottom sheet.
  3. **Share**: Transparent, informed-consent location sharing with customizable durations (15m, 1h, 8h, Until Stopped), live transmission indicators, and a 1-tap "Stop Sharing" button.
  4. **Devices**: Authorized session manager with real-time search, active/expired filters, status badges, and revocation controls.
  5. **Settings**: Appearance (Dark / Light / System), backend server URL configurator (with connection test button for Android APKs), location permissions inspector, and user account controls.
- **Privacy & Security**:
  - Transparent consent: No hidden or deceptive tracking.
  - Token-authenticated sessions with cryptographic token generation (`crypto.randomBytes`).
  - Strict coordinate validation (-90° to 90° Lat, -180° to 180° Lng).
  - Sanitized server logs (no raw GPS coordinates leaked to console).
  - Toast notification system replacing browser popups.

---

## 🛠️ Project Structure

```text
live-location-tracker-master/
├── LiveTracker.apk           # Compiled ready-to-install Android APK
├── android/                  # Native Android Capacitor Project
│   ├── app/
│   │   ├── build.gradle      # Android App configuration (JDK 17, SDK 36)
│   │   └── src/main/
│   │       ├── AndroidManifest.xml # Location & Network permissions
│   │       └── res/          # Native app icons & strings
│   └── gradlew.bat           # Gradle build wrapper
├── backend/                  # Server & API Layer
│   ├── config.js             # Server port, admin credentials, app metadata
│   ├── router.js             # REST API & Socket.IO session manager
│   └── server.js             # Express server, Socket.io, Cloudflare Tunnel
├── frontend/                 # Clean Decoupled Client Assets (Web & APK)
│   ├── css/
│   │   └── style.css         # Material Design 3 Design System
│   ├── js/
│   │   └── app.js            # Single Page Application controller
│   └── index.html            # Main SPA Shell with 5 Bottom Tabs
├── capacitor.config.json     # Capacitor configuration
├── package.json              # Project dependencies & scripts
└── README.md
```

---

## 🚀 How to Run Backend Server

### 1. Install Dependencies
```bash
npm install
```

### 2. Start Server
```bash
npm start
```
- **Local Dashboard**: `http://localhost:6589`
- **Remote Cloudflare Tunnel**: Displayed in console upon startup
- **Default Credentials**:
  - Username: `admin`
  - Password: `admin`

---

## 🔨 How to Rebuild the Android APK

If you make modifications to the frontend or configuration, rebuild the APK anytime with:

```bash
# 1. Sync web assets into Android project
npx cap sync android

# 2. Compile APK with Gradle
cd android
.\gradlew.bat assembleDebug
```
The output APK will be generated at `android/app/build/outputs/apk/debug/app-debug.apk`.
# location_tracker
# location_tracker
