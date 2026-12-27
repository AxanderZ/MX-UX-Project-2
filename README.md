# StripeRide

A landing page for the Middlesex School town shuttle: a live 3D map of the shuttle's route from Curtis Center into Concord center, with the next stop and arrival time always on screen.

**Live site:** https://axanderz.github.io/MX-UX-Project-2/

## What's here

- `index.html`: the login page, and the app it opens after sign-in: a full-screen live map with three tabs (Live, Stops, Times)
- `pickup.html`: redirects old links to the app
- `assets/css/styles.css`: styles (black, white, and Middlesex red `#D31245`)
- `assets/js/gate.js`: the login gate. The app is not built or loaded until a verified @mxschool.edu account signs in
- `assets/js/main.js`: tabs, the next-stop sheet, the Stops and Times panels, and the intro motion (GSAP)
- `assets/js/map.js`: the 3D map (Three.js)
- `assets/js/schedule.js`: the shuttle timing model (simulated until real GPS is connected)
- `assets/js/pickup.js`, `assets/css/pickup.css`: pickup sign-up, paused and not loaded (its page markup is in commit 5406a1c)
- `assets/js/auth.js`, `assets/js/firebase-config.js`: Google sign-in (@mxschool.edu only) and pickup storage in Firestore
- `firestore.rules`: who can read and write pickups and the van's position
- `driver-app/`: the iPhone app for the shuttle phone, which shares the van's position (in progress, see its README)
- `tests/`, `.github/workflows/`: GitHub test-builds the driver app and tries to break the Firestore rules on every push to the `driver-app` branch
- `assets/data/concord.json`: streets, buildings, water, and the route, from OpenStreetMap
- `manifest.webmanifest`, `sw.js`, `assets/img/icons/`: make it installable as an app (Add to Home Screen on iPhone, Install on Android and desktop Chrome). The service worker is network-first, so it never serves stale files while online; it only falls back to the cache offline.

## Privacy

The login keeps people out of the app, but this repo and the files on a static site are public. Never put the van's real location in either. It belongs in Firestore, where `firestore.rules` lets only signed-in Middlesex accounts read it.

## Status

Work in progress for UX class. The shuttle's position is simulated from the clock (it leaves Curtis Center when service opens, then every 20 minutes).

Preview options: add `?speed=20` to the URL to run the shuttle 20x faster, or `?offset=8` to jump 8 minutes into the loop.

## Credits

Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, available under the ODbL.
