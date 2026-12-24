# Nexus for iPhone

A native iOS app (via [Capacitor](https://capacitorjs.com)) containing the whole
site: planner, daily digest and dashboards. It runs the same code, bundled into
the app, and syncs through the same account.

What the app adds to the website:

- Sign-in through the system sign-in sheet.
- Your sign-in, Google tokens and Anthropic key are kept in the Keychain. The
  rest is saved in native storage, which iOS doesn't clear.
- Exported files open the share sheet (Files, AirDrop, Mail…).
- Reminders appear on the Lock Screen and in Notification Center with the app
  closed, even offline. Turn this on under Planner → Notifications. The phone
  schedules them itself, so reminders set on another device are added the next
  time you open the app.

## One-time setup

1. **Allow the app to sign in.** In Supabase → Authentication → URL
   Configuration → Redirect URLs, add `io.github.kaboom82ash.nexus://signin`.
   Without it, sign-in ends on the website instead of returning to the app.
2. **Gmail, Calendar and Drive.** On the website, open Planner → Settings and
   press **Keep me signed in**. The app then uses that connection; Google doesn't
   allow its own sign-in window inside apps like this one.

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
   Sign-in keeps working.
2. Plug in the iPhone, choose it as the run destination, and press **Run**.
3. First time only: on the phone, enable Settings → Privacy & Security →
   **Developer Mode**, and trust your certificate under General → VPN & Device
   Management.

With a free Apple ID the app stops opening after 7 days, until you press Run
again. A paid Apple Developer account extends that to a year, and lets you use
TestFlight (Product → Archive → Distribute App).

The app does not update itself when the website changes: pull the new code, run
`npm run ios:sync`, and press Run again.

### No Mac?

Open the site in Safari → Share → **Add to Home Screen**.

## Not available in the app

- Printing / saving as PDF, and separate pop-out windows.
- Connecting OneDrive, and folders on a computer.
- The emailed sign-in link (it would open Safari).

## Where things are

- `ios/App/App/NexusNativePlugin.swift`: Keychain and sign-in sheet
- `src/lib/native.ts`: sign-in, file sharing and Google requests
- `src/lib/nativeStorage.ts`: saved data
- `.github/workflows/ios.yml`: builds and launches the app in a simulator
