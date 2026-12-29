// Sign-in and pickup storage. Uses Firebase (Google sign-in + Firestore) when
// firebase-config.js is filled in, and a browser-only demo backend until then,
// so the pages work the same either way.

import { firebaseConfig, ALLOWED_DOMAIN } from './firebase-config.js';

export const isDemo = !firebaseConfig.apiKey;
export const allowedDomain = ALLOWED_DOMAIN;

const SDK = 'https://www.gstatic.com/firebasejs/10.12.2';
const SESSION_DAYS = 30; // how long a sign-in lasts; keep the same as firestore.rules
const listeners = new Set();
let current = null;
let known = false;
let fb = null;
let rejected = null; // why the last account was turned away

function emit(user, error = null) {
  current = user;
  known = true;
  listeners.forEach((fn) => fn(user, error));
}

/** Calls fn(user, error) now (once the sign-in state is known) and on every change. */
export function onUser(fn) {
  listeners.add(fn);
  if (known) fn(current, null);
  return () => listeners.delete(fn);
}
export const currentUser = () => current;
export const isLoaded = () => fb !== null;

const read = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
};
const write = (key, value) => {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ }
};

const ready = (async () => {
  if (isDemo) { emit(read('striperide.demoUser', null)); return; }
  const [app, auth, fs] = await Promise.all([
    import(`${SDK}/firebase-app.js`), import(`${SDK}/firebase-auth.js`), import(`${SDK}/firebase-firestore.js`),
  ]);
  const instance = app.initializeApp(firebaseConfig);
  fb = { auth, fs, a: auth.getAuth(instance), db: fs.getFirestore(instance) };
  // Runs on sign-in, sign-out, and about once an hour while the app is open.
  auth.onIdTokenChanged(fb.a, async (u) => {
    const no = u && (isAllowed(u)
      ? await isExpired(u) && `It’s been ${SESSION_DAYS} days, so please sign in again.`
      : `That isn’t a Middlesex account. Use your @${ALLOWED_DOMAIN} email.`);
    if (u && fb.a.currentUser !== u) return; // signed out or switched while checking
    if (no) {
      // Signing out fires this again with no user, which reports the reason.
      rejected = no;
      await auth.signOut(fb.a);
      return;
    }
    if (u && current?.uid === u.uid) return; // the hourly check, nothing new to say
    const why = rejected;
    rejected = null;
    emit(u ? { uid: u.uid, name: u.displayName || u.email, email: u.email, photo: u.photoURL } : null, u ? null : why);
  });
  auth.getRedirectResult(fb.a).catch((e) => { if (!fb.a.currentUser) emit(null, friendlyError(e)); });
})().catch((e) => {
  console.warn('Sign-in unavailable', e);
  emit(null, 'Couldn’t reach Google. Check your connection and try again.');
});

/**
 * Whether the last Google sign-in is too long ago. Both times come from Google, so a wrong
 * clock on the phone doesn't matter. firestore.rules enforces the same limit; this one ends
 * two hours early so people are asked to sign in rather than seeing the map stop.
 */
async function isExpired(u) {
  try {
    const { claims } = await fb.auth.getIdTokenResult(u);
    return !(Number(claims.iat) - Number(claims.auth_time) < SESSION_DAYS * 86400 - 7200);
  } catch (e) {
    // Offline: the timetable can still open, and the van's position can't be reached anyway.
    return e?.code !== 'auth/network-request-failed';
  }
}

// A verified Middlesex address. firestore.rules checks the same thing on Google's servers.
function isAllowed(u) {
  return u.emailVerified === true && !!ALLOWED_DOMAIN && !!u.email?.toLowerCase().endsWith(`@${ALLOWED_DOMAIN}`);
}

function friendlyError(e) {
  if (e?.code === 'auth/unauthorized-domain') return 'This web address isn’t allowed to sign in yet. Add it under Firebase → Authentication → Settings → Authorized domains.';
  if (e?.code === 'auth/network-request-failed') return 'Couldn’t reach Google. Check your connection and try again.';
  return 'Sign-in didn’t finish. Try again.';
}

export async function signIn() {
  await ready;
  if (isDemo) {
    const user = { uid: 'demo-student', name: 'Demo Student', email: 'demo@example.com', photo: null };
    write('striperide.demoUser', user);
    emit(user);
    return;
  }
  const provider = new fb.auth.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account', ...(ALLOWED_DOMAIN ? { hd: ALLOWED_DOMAIN } : {}) });
  try {
    await fb.auth.signInWithPopup(fb.a, provider);
  } catch (e) {
    if (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment') {
      await fb.auth.signInWithRedirect(fb.a, provider);
    } else if (e.code !== 'auth/popup-closed-by-user' && e.code !== 'auth/cancelled-popup-request') {
      emit(null, friendlyError(e));
    }
  }
}

export async function signOut() {
  await ready;
  if (isDemo) {
    try { localStorage.removeItem('striperide.demoUser'); } catch { /* ignore */ }
    emit(null);
    return;
  }
  await fb.auth.signOut(fb.a);
}

/* ---------- The van ----------
   One document, shuttle/current, written only by the shuttle's phone (see driver-app/):
   { active, lat, lng, speed, heading, accuracy, recordedAt, updatedAt }. */

/**
 * Calls cb({ exists, data }) now and on every change. `data.updatedAt` is in milliseconds.
 * Returns a function that stops it.
 */
export function watchShuttle(cb) {
  if (isDemo) { cb({ exists: false }); return () => {}; }
  let stopped = false, stop = null;
  ready.then(() => {
    if (stopped || !fb) return;
    const { fs, db } = fb;
    stop = fs.onSnapshot(fs.doc(db, 'shuttle', 'current'), (snap) => {
      // Offline, Firestore answers "nothing here" from an empty cache. That isn't an answer.
      if (!snap.exists()) { if (!snap.metadata.fromCache) cb({ exists: false }); return; }
      const d = snap.data();
      cb({ exists: true, data: { ...d, updatedAt: d.updatedAt?.toMillis() ?? Date.now(), recordedAt: d.recordedAt?.toMillis() } });
    }, (err) => {
      // Until the new rules are published, the database refuses this.
      console.info('No shuttle position available:', err.code);
      cb({ exists: false });
    });
  });
  return () => { stopped = true; stop?.(); };
}

/** What the shuttle's phone has learned from past rides (see learn.js), or null. */
export async function readAverages() {
  if (isDemo) return null;
  await ready;
  const { fs, db } = fb;
  try {
    const model = (await fs.getDoc(fs.doc(db, 'shuttle', 'averages'))).data()?.model;
    return typeof model === 'string' ? model : null;
  } catch (err) {
    console.info('No averages available:', err.code ?? err); // the usual drive times still work
    return null;
  }
}

/* ---------- Pickups ----------
   One document per request: { uid, name, email, stop: 'stop1' | 'stop2',
   date: 'YYYY-MM-DD', time: 'HH:MM', createdAt }. */

const demoBus = new Set();
const demoAll = () => read('striperide.pickups', []);
const demoSave = (list) => { write('striperide.pickups', list); demoBus.forEach((fn) => fn()); };
window.addEventListener('storage', (e) => { if (e.key === 'striperide.pickups') demoBus.forEach((fn) => fn()); });

/** Live list of every pickup on `date`. Returns an unsubscribe function. */
export function watchPickups(date, cb) {
  if (isDemo) {
    const push = () => cb(demoAll().filter((p) => p.date === date));
    demoBus.add(push);
    push();
    return () => demoBus.delete(push);
  }
  let unsub = () => {};
  let stopped = false;
  ready.then(() => {
    if (stopped) return;
    const { fs, db } = fb;
    const q = fs.query(fs.collection(db, 'pickups'), fs.where('date', '==', date));
    unsub = fs.onSnapshot(q, (snap) => cb(snap.docs.map((d) => ({ id: d.id, ...d.data() }))), () => cb(null));
  });
  return () => { stopped = true; unsub(); };
}

export async function addPickup({ stop, date, time, name }) {
  await ready;
  const user = current;
  if (!user) throw new Error('Sign in to save a pickup.');
  const entry = { uid: user.uid, name: name.trim().slice(0, 60), email: user.email, stop, date, time };
  if (isDemo) {
    demoSave([...demoAll(), { ...entry, id: `demo-${Date.now()}`, createdAt: Date.now() }]);
    return;
  }
  const { fs, db } = fb;
  await fs.addDoc(fs.collection(db, 'pickups'), { ...entry, createdAt: fs.serverTimestamp() });
}

export async function cancelPickup(id) {
  await ready;
  if (isDemo) { demoSave(demoAll().filter((p) => p.id !== id)); return; }
  const { fs, db } = fb;
  await fs.deleteDoc(fs.doc(db, 'pickups', id));
}
