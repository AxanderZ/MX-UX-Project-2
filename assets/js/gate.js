// Login page. Nothing else in StripeRide is built or loaded until a verified
// Middlesex account is signed in, and signing out tears it all down again.
//
// This keeps people out of the app, but the files on a static site are public. Anything
// private (the van's real location) must live in Firestore behind firestore.rules, never
// in this repo or in an API the page can call without a signed-in user.

import { onUser, signIn, isDemo, isLoaded } from './auth.js?v=3';

const gate = document.querySelector('[data-gate]');
const button = gate.querySelector('[data-gate-signin]');
const note = gate.querySelector('[data-gate-error]');
let opened = false;

function ask(message = '') {
  gate.dataset.state = 'ask';
  note.textContent = message;
}

async function open() {
  if (opened) return;
  opened = true;
  document.body.append(document.querySelector('[data-app]').content.cloneNode(true));
  try {
    await Promise.all([import('./main.js?v=9'), import('./account.js?v=4')]);
  } catch (err) {
    console.warn('App unavailable', err);
    ask('StripeRide didn’t finish loading. Reload the page to try again.');
    button.hidden = true;
    return;
  }
  gate.classList.add('is-leaving');
  setTimeout(() => gate.remove(), 400);
}

button.addEventListener('click', async () => {
  // Google's code never arrived (offline or blocked): start over.
  if (!isLoaded()) { location.reload(); return; }
  note.textContent = '';
  button.disabled = true;
  try {
    await signIn();
  } catch (err) {
    console.warn('Sign-in failed', err);
    ask('Sign-in didn’t finish. Try again.');
  }
  button.disabled = false;
});

if (isDemo) {
  // No Firebase config means nobody can be verified, so nobody gets in.
  ask('Sign-in isn’t set up yet.');
  button.hidden = true;
} else {
  onUser((user, error) => {
    if (user) open();
    else if (opened) location.reload();
    else ask(error || '');
  });
  setTimeout(() => {
    if (gate.dataset.state === 'checking') ask('This is taking a while. Check your connection and try again.');
  }, 10000);
}
