// Tries to read and fake the van's position against a local copy of Firestore.
import { test, before, beforeEach, after } from 'node:test';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, deleteDoc, getDocs, collection, serverTimestamp, Timestamp } from 'firebase/firestore';

let env;
const van = (o = {}) => ({ active: true, lat: 42.4585, lng: -71.354, accuracy: 8, recordedAt: Timestamp.now(), updatedAt: serverTimestamp(), ...o });
const without = (o, k) => { const c = { ...o }; delete c[k]; return c; };
const DAY = 86400, ago = (days) => Math.floor(Date.now() / 1000 - days * DAY);
const as = (uid, email, verified = true, signedIn = ago(0)) => env.authenticatedContext(uid, { email, email_verified: verified, auth_time: signedIn }).firestore();
const at = (db) => doc(db, 'shuttle/current');
const student = () => as('s1', 'student@mxschool.edu');
const phone = () => as('van', 'shuttle@example.com', false);

before(async () => { env = await initializeTestEnvironment({ projectId: 'demo-striperide', firestore: { rules: readFileSync('firestore.rules', 'utf8'), host: '127.0.0.1', port: 8089 } }); });
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (c) => { await setDoc(doc(c.firestore(), 'drivers/van'), { name: 'phone' }); await setDoc(at(c.firestore()), van()); });
});
after(() => env.cleanup());

test('Middlesex students can read the position', () => assertSucceeds(getDoc(at(student()))));
test('nobody else can', async () => {
  await assertFails(getDoc(at(env.unauthenticatedContext().firestore())));
  await assertFails(getDoc(at(as('x', 'a@gmail.com'))));
  await assertFails(getDoc(at(as('x', 'fake@mxschool.edu', false))));
  await assertFails(getDoc(at(as('x', 'a@mxschool.edu.evil.com'))));
  await assertFails(getDoc(at(as('x', 'a@notmxschool.edu'))));
});
test('a sign-in stops working after 30 days', async () => {
  const mx = (days) => as('s1', 'student@mxschool.edu', true, ago(days));
  await assertSucceeds(getDoc(at(mx(29.9))));
  await assertFails(getDoc(at(mx(30.1))));
  await assertFails(getDoc(at(mx(400))));
  await assertFails(getDoc(at(as('s1', 'student@mxschool.edu', true, 'never'))));
});
test('the phone keeps sharing long after it signed in', () =>
  assertSucceeds(setDoc(at(as('van', 'shuttle@example.com', false, ago(400))), van())));
test('the approved phone can share, and stop sharing', async () => {
  await assertSucceeds(setDoc(at(phone()), van()));
  await assertSucceeds(setDoc(at(phone()), van({ speed: 9.5, heading: 180 })));
  await assertSucceeds(setDoc(at(phone()), van({ next: 2, at: 1 })));
  await assertSucceeds(setDoc(at(phone()), van({ next: 0 })));
  await assertSucceeds(setDoc(at(phone()), van({ next: 1, likely: true })));
  await assertSucceeds(setDoc(at(phone()), { active: false, updatedAt: serverTimestamp() }));
});
test('nobody else can fake the position', async () => {
  for (const db of [student(), as('x', 'shuttle@example.com', false), env.unauthenticatedContext().firestore()]) {
    await assertFails(setDoc(at(db), van()));
    await assertFails(setDoc(at(db), { active: false, updatedAt: serverTimestamp() }));
    await assertFails(deleteDoc(at(db)));
  }
});
test('nobody can approve themselves or see the approved list', async () => {
  for (const db of [student(), phone()]) {
    await assertFails(setDoc(doc(db, 'drivers/s1'), { name: 'me' }));
    await assertFails(getDoc(doc(db, 'drivers/van')));
    await assertFails(getDocs(collection(db, 'drivers')));
  }
});
test('the phone can only store one valid position near the route', async () => {
  const bad = [van({ lat: 42.36 }), van({ lng: -71.06 }), van({ lat: '42.4585' }), van({ accuracy: 500 }), van({ accuracy: -1 }), van({ note: 'x' }), van({ next: 3 }), van({ next: '1' }), van({ next: 1, likely: 'yes' }), van({ at: -1 }),
    van({ speed: 'fast' }), van({ updatedAt: Timestamp.fromMillis(0) }), van({ recordedAt: 'now' }), without(van(), 'lat'), without(van(), 'updatedAt'),
    without(van(), 'active'), van({ active: false })];
  for (const b of bad) await assertFails(setDoc(at(phone()), b));
  await assertFails(setDoc(doc(phone(), 'shuttle/history1'), van()));
  await assertFails(getDocs(collection(student(), 'shuttle')));
});
test('averages: students read them, only the phone writes them', async () => {
  const a = (db) => doc(db, 'shuttle/averages'), good = { model: '{"v":1}', updatedAt: serverTimestamp() };
  await assertFails(setDoc(a(student()), good));
  await assertSucceeds(setDoc(a(phone()), good));
  await assertSucceeds(getDoc(a(student())));
  await assertSucceeds(getDoc(a(phone())));
  await assertFails(getDoc(a(env.unauthenticatedContext().firestore())));
  await assertFails(getDoc(a(as('x', 'a@gmail.com'))));
  await assertFails(getDoc(a(as('s1', 'student@mxschool.edu', true, ago(31)))));
  for (const b of [{ ...good, lat: 42 }, { ...good, model: 5 }, { ...good, model: 'x'.repeat(60001) }, { model: '{}' }]) await assertFails(setDoc(a(phone()), b));
  await assertFails(deleteDoc(a(phone())));
});
test('pickup sign-ups are closed, and so is everything else', async () => {
  const p = { uid: 's1', name: 'Sam', email: 'student@mxschool.edu', stop: 'stop1', date: '2027-01-04', time: '15:52', createdAt: serverTimestamp() };
  await env.withSecurityRulesDisabled(async (c) => { await setDoc(doc(c.firestore(), 'pickups/a'), p); });
  for (const db of [student(), phone(), env.unauthenticatedContext().firestore()]) {
    await assertFails(setDoc(doc(db, 'pickups/b'), p));
    await assertFails(getDoc(doc(db, 'pickups/a')));
    await assertFails(getDocs(collection(db, 'pickups')));
    await assertFails(deleteDoc(doc(db, 'pickups/a')));
    await assertFails(setDoc(doc(db, 'other/x'), { a: 1 }));
  }
});
