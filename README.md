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
- `assets/js/tracker.js`: where the van is: live, signal lost, not sharing, or demo. It reads the position the driver app sends to Firestore
- `assets/js/route.js`, `van.js`, `freshness.js`: place a GPS reading on the route, move the van smoothly between readings, and tell how old a reading is
- `assets/js/demo.js`: **temporary** made-up van, labeled Demo (see below)
- `assets/js/schedule.js`: service hours, days off and typical drive times, always in Concord time
- `assets/data/days-off.json`: school breaks and cancelled days (see below)
- `assets/js/boot.js`: small fixes that run before the page is drawn
- `assets/js/learn.js`: averages of past rides, made by the phone and read by the site
- `assets/js/rides.js`: predicts the next three rides from where the van is
- `assets/js/pickup.js`, `assets/css/pickup.css`: pickup sign-up, paused and not loaded (its page markup is in commit 5406a1c)
- `assets/js/auth.js`, `assets/js/firebase-config.js`: Google sign-in (@mxschool.edu only), and reading the van's position from Firestore
- `firestore.rules`: who can read and write the van's position. Everything else is closed, pickups included
- `driver-app/`: the iPhone app for the shuttle phone, which shares the van's position (in progress, see its README)
- `tests/`, `.github/workflows/`: on every push to the `driver-app` branch, GitHub opens the site in a real browser, tries to break the Firestore rules, and test-builds the driver app if it changed. Push there first; `main` is the live site
- `assets/data/concord.json`: streets, buildings, water, and the route, from OpenStreetMap
- `manifest.webmanifest`, `sw.js`, `assets/img/icons/`: make it installable as an app (Add to Home Screen on iPhone, Install on Android and desktop Chrome). The service worker is network-first, so it never serves stale files while online; it only falls back to the cache offline.

## Breaks and cancelled days

Edit `assets/data/days-off.json`. The site shows the change within about 10 minutes, and says when the shuttle is back:

```json
[
  { "from": "2027-03-06", "to": "2027-03-21", "name": "Spring break" },
  { "from": "2027-04-19", "name": "Holiday" }
]
```

Dates are year-month-day. `to` is the last day off, and can be left out for a single day. `name` is optional. The van is hidden on those days, even if its phone is on. The file is public, so don't put anything private in it.

## Outside services

`index.html` lists every other site the page may load from or talk to, in its Content-Security-Policy. The browser blocks the rest, so a new service has to be added there first. Inline scripts are blocked too.

A page that has been out of sight for a minute stops reading the database, because each position sent to each open page counts toward Firebase's free daily limit.

## Privacy

The login keeps people out of the app, but this repo and the files on a static site are public. Never put the van's real location in either. It belongs in Firestore, where `firestore.rules` lets only signed-in Middlesex accounts read it.

A sign-in lasts 30 days, then people sign in with Google again. Someone whose school account has been closed can't, so they lose access. This only works if the school closes accounts when people leave. The limit is in `firestore.rules` and `assets/js/auth.js`. The shuttle's phone has no limit.

## Status

Work in progress for UX class. The map is ready for the real van, but the driver app isn't on the shuttle's phone yet, so it shows a demo.

**The demo** sends made-up positions every 10 seconds, in the same form as the phone, inside each visitor's own page. Nothing is written to the database. It stops for good once the phone has shared a position. To remove it by hand, set `DEMO` to `false` in `assets/js/demo.js`.

To show the demo after that, add `?demo` to the URL. `?speed=20` runs it 20x faster and `?offset=8` jumps 8 minutes into the loop. `node --test tests/tracker.test.mjs` checks the position matching.

## Credits

Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, available under the ODbL.
