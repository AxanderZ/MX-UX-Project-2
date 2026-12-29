# StripeRide Driver

The iPhone app for the shuttle's phone. It sends the van's position to Firebase so signed-in Middlesex students can see it on the StripeRide website. It is not for students.

## What it does

- Sends the position every 10 seconds, also while the phone is locked or another app is open.
- Shares only during service hours, only near the route, and only while not paused. Otherwise it removes the last position.
- Keeps one position, never a history.
- Notifies the driver if the van has been off the map for 10 minutes during service, or if sharing has been paused for 30.
- Uses the shuttle's own account. The password is typed once and not stored.

Swiping the app closed stops sharing until someone opens it again. After restarting the phone, open the app once.

## Set up Firebase (once)

1. **Project settings → Your apps → Add app → iOS.** Bundle ID: `com.striperide.driver`. Download `GoogleService-Info.plist`, open it, and copy the `API_KEY` value into `apiKey` in `Core/Config.swift`. The rest of that file isn't needed.
2. **Authentication → Sign-in method:** turn on Email/Password. Students still can't use it: the website and the rules accept only verified @mxschool.edu accounts.
3. **Authentication → Users → Add user:** create the shuttle account with an email the tech office controls and a long password. Copy its User UID.
4. **Firestore Database → Rules:** paste `firestore.rules` from this repo and publish.
5. **Firestore Database → Data:** start a collection named `drivers`. Use the User UID as the document ID. One field is enough, for example `name: shuttle phone`.

To retire a phone, delete its document in `drivers`.

## Set up the phone

1. Install the app and sign in with the shuttle account.
2. Tap Continue, then allow location. In Settings → StripeRide Driver → Location, choose **Always** and keep **Precise Location** on.
3. When the van first shares, the phone asks about notifications. Allow them, or the driver won't hear when sharing stops.
4. Keep the phone charging in the van.

## Build

Open `StripeRideDriver.xcodeproj` in Xcode 26 or later. Under Signing & Capabilities, choose the school's team. Then Product → Archive → Distribute App. The phone needs iOS 16 or later.

Without Xcode, `swift test` in this folder checks the sharing logic.

## Layout

- `Core/`: hours, area, sign-in and sending. No iPhone-only code, so it can be tested on any Mac.
- `App/`: screens, GPS and Keychain.
- `Core/Shared/`: copies of the website's `roads.js`, `trip.js` and `roads.json`, which work out the next stop and notice skipped ones, and `learn.js`, which keeps averages of drive times and waits. Change the originals in `assets/`, then run `./sync.sh` and `node ../tests/make-trips.mjs`.
- Service hours are in `Core/ServiceHours.swift`. Keep them the same as `assets/js/schedule.js`.
- The service area is in `Core/Fix.swift`. Keep it the same as `firestore.rules`.
