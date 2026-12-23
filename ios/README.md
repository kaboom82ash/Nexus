# Nexus for iPhone

A native iOS app (via [Capacitor](https://capacitorjs.com)) with the whole
dashboard inside it: every widget, tab, setting and import/export. It runs the
same code as the website, bundled into the app, in a layout made for phones.

What the app shell adds:

- **Gmail sign-in** through the system sign-in sheet. The app stays signed in.
- **Secrets in the Keychain** (Anthropic key, Google tokens); tabs and widgets
  are saved in native app storage.
- **Export** through the share sheet, and a refresh when you return to the app.

The dashboard on the phone is separate from the one in your browser; nothing
syncs. To copy it over: **Export** on the computer, get the file to the phone
(AirDrop, iCloud Drive, email), then ⚙ → **Import**. API keys and sign-ins are
not in the file, so enter those once on the phone.

## Put it on your iPhone

You need a Mac with Xcode 26+, Node 22+, and an Apple ID.

```bash
npm install
npm run ios:sync     # build the web app and copy it into the Xcode project
npm run ios:open     # open Xcode
```

In Xcode:

1. Select the **App** target → **Signing & Capabilities** → pick your **Team**.
   If the bundle ID is reported as taken, change it to something of your own.
2. Plug in the iPhone, choose it as the run destination, and press **Run**.
3. First time only: on the phone, enable Settings → Privacy & Security →
   **Developer Mode**, and trust your certificate under General → VPN & Device
   Management.

With a free Apple ID the app stops opening after 7 days, until you press Run
again. A paid Apple Developer account extends that to a year, and lets you use
TestFlight (Product → Archive → Distribute App).

Run `npm run ios:sync` again after changing the web code.

### No Mac?

Open the hosted site in Safari → Share → **Add to Home Screen**. You get the
same phone layout, full screen with its own icon, using the browser sign-in.

## Connect Gmail

The app needs its own Google OAuth client; the website's won't work.

1. In [Google Cloud Console](https://console.cloud.google.com/), in the same
   project as the website's client, create an **OAuth client ID** of type
   **iOS** with bundle ID `io.github.kaboom82ash.nexus` (or your own).
2. Paste it into ⚙ in the app and tap **Connect Gmail**. To build it in
   instead, set `VITE_GOOGLE_IOS_CLIENT_ID` in `.env` before `ios:sync`.

While the Google consent screen is in **Testing** status, only listed test users
can sign in, and Google ends each sign-in after 7 days.

## Where things are

- `ios/App/App/NexusNativePlugin.swift` — Keychain and sign-in sheet
- `src/lib/native.ts`, `kv.ts`, `nativeAuth.ts` — the web side of the above
- `src/lib/hooks.ts`, and "Phone layout" in `src/index.css` — phone layout
- `.github/workflows/ios.yml` — builds and launches the app in a simulator
