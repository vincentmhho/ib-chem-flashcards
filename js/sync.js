// Firebase wrapper. Loaded lazily so the app still runs offline (or if the CDN is unreachable).
import { FIREBASE_CONFIG, FIREBASE_SDK } from './config.js';

let fb = null;
export async function loadFirebase() {
  if (fb) return fb;
  const [appM, authM, fsM] = await Promise.all([
    import(`${FIREBASE_SDK}/firebase-app.js`),
    import(`${FIREBASE_SDK}/firebase-auth.js`),
    import(`${FIREBASE_SDK}/firebase-firestore.js`),
  ]);
  const app = appM.initializeApp(FIREBASE_CONFIG);
  const auth = authM.getAuth(app);
  const db = fsM.getFirestore(app);
  fb = { app, auth, db, authM, fsM };
  return fb;
}

/** Resolves with the signed-in user (or null) once Firebase has restored any saved session. */
export async function currentUser() {
  const { auth, authM } = await loadFirebase();
  return new Promise((resolve) => { const off = authM.onAuthStateChanged(auth, (u) => { off(); resolve(u); }); });
}
export async function onUserChange(cb) {
  const { auth, authM } = await loadFirebase();
  return authM.onAuthStateChanged(auth, cb);
}
export async function signIn(email, password) {
  const { auth, authM } = await loadFirebase();
  const cred = await authM.signInWithEmailAndPassword(auth, email.trim(), password);
  return cred.user;
}
export async function signOut() {
  const { auth, authM } = await loadFirebase();
  await authM.signOut(auth);
}
export async function sendReset(email) {
  const { auth, authM } = await loadFirebase();
  await authM.sendPasswordResetEmail(auth, email.trim());
}

export async function pullState(uid) {
  const { db, fsM } = await loadFirebase();
  const snap = await fsM.getDoc(fsM.doc(db, 'users', uid));
  return snap.exists() ? snap.data().state || null : null;
}
export async function pushState(uid, state, appVersion = '') {
  const { db, fsM } = await loadFirebase();
  await fsM.setDoc(fsM.doc(db, 'users', uid), {
    state: JSON.parse(JSON.stringify(state)),
    savedAt: fsM.serverTimestamp(),
    app: appVersion,
  });
}
export async function watchState(uid, cb, onError) {
  const { db, fsM } = await loadFirebase();
  return fsM.onSnapshot(fsM.doc(db, 'users', uid), (snap) => {
    const d = snap.exists() ? snap.data() : null;
    cb(d ? d.state : null, d?.savedAt?.toDate?.() || null);
  }, onError);
}

export function friendlyAuthError(err) {
  const code = err?.code || '';
  if (code.includes('invalid-credential') || code.includes('wrong-password') || code.includes('user-not-found')) return 'Email or password is incorrect.';
  if (code.includes('too-many-requests')) return 'Too many attempts. Wait a minute and try again.';
  if (code.includes('network')) return 'No internet connection. Connect and try again.';
  if (code.includes('invalid-email')) return 'That email address doesn’t look right.';
  return 'Sign-in failed (' + (code || err?.message || 'unknown error') + ').';
}
