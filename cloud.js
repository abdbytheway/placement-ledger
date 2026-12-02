import { firebaseConfig } from './firebase-config.js';

const ledger = window.placementLedger;
let guest = ledger.getData();
const id = name => document.getElementById(name);
const status = id('cloud-status');
const account = id('cloud-account');
const migrate = id('cloud-migrate');
const retry = id('cloud-retry');
const reload = id('cloud-reload');
const restore = id('data-restore');
const picker = id('data-file');
const dialog = id('cloud-dialog');
const login = id('cloud-form');
const encoder = new TextEncoder();
const payloadLimit = 950 * 1024;
let session = null;
let generation = 0;

function validated(value) {
  const validName = name => typeof name === 'string' && name.trim() && name.length <= 100;
  const validDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
  const fields = new Set(['bid', 'maxCpa', 'adjustment', 'impressions', 'clicks', 'ctr', 'cost',
    'cpc', 'purchases', 'sales', 'acos', 'roas']);
  if (!Array.isArray(value?.products) || !value.products.every(product =>
    validName(product?.name) && Array.isArray(product.campaigns) && product.campaigns.every(campaign =>
      validName(campaign?.name) && Array.isArray(campaign.weeks) && campaign.weeks.every(week =>
        validDate(week?.start) && validDate(week.end) && week.start <= week.end &&
        Array.isArray(week.rows) && week.rows.length === 3 && week.rows.every(row =>
          row && typeof row === 'object' && !Array.isArray(row) && Object.entries(row).every(([field, number]) =>
            fields.has(field) && typeof number === 'string' &&
            (number === '' || (Number.isFinite(Number(number)) && Number(number) >= 0)))))))) {
    throw new Error('Choose a valid Placement Ledger backup.');
  }
  const products = structuredClone(value.products);
  for (const product of products) {
    for (const campaign of product.campaigns) {
      campaign.weeks.sort((a, b) => a.start.localeCompare(b.start));
      if (campaign.weeks.some((week, index) => index > 0 && week.start <= campaign.weeks[index - 1].end)) {
        throw new Error('The backup has overlapping weeks.');
      }
    }
  }
  return {products, selection: products.length ? [0, products[0].campaigns.length ? 0 : null] : []};
}
function backup() {
  const url = URL.createObjectURL(new Blob([JSON.stringify(ledger.getData(), null, 2)], {type:'application/json'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'placement-ledger-backup.json';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
id('data-backup').onclick = backup;
restore.onclick = () => picker.click();
picker.onchange = async () => {
  const file = picker.files[0];
  picker.value = '';
  if (!file) return;
  const current = session;
  try {
    const next = validated(JSON.parse(await file.text()));
    if (current !== session || restore.disabled) return;
    if (ledger.getData().products.length && !confirm('Replace this workspace with the backup? Download a backup first if you need to keep its current data.')) return;
    const old = ledger.getData();
    ledger.useData(next, current);
    if (ledger.save()) {
      if (!current) {
        guest = next;
        status.textContent = 'Backup restored in this browser';
      }
    } else {
      ledger.useData(old, current);
      status.textContent = 'The backup could not be saved.';
    }
  } catch (error) {
    status.textContent = error.message;
  }
};

function setBusy(busy) {
  document.querySelector('aside').inert = busy;
  id('workspace').inert = busy;
  account.disabled = busy;
  restore.disabled = busy;
  id('data-backup').disabled = busy;
}
function show(message, {failed = false, conflict = false, migration = false} = {}) {
  status.textContent = message;
  retry.hidden = !failed;
  reload.hidden = !conflict;
  migrate.hidden = !migration;
}
function openSession(user, db, api) {
  const cacheKey = 'placement-ledger-cloud:' + firebaseConfig.projectId + ':' + user.uid;
  const ref = api.doc(db, 'placementLedgers', user.uid);
  let cached;
  try { cached = JSON.parse(localStorage.getItem(cacheKey) || 'null'); } catch {}
  let baseline = null;
  let revision = 0;
  let timer;
  let working = false;
  let changed = false;
  let conflicted = false;
  const isCurrent = () => session === current;
  function remember(payload, pending) {
    try {
      localStorage.setItem(cacheKey, JSON.stringify({payload, pending, revision, selection: ledger.getData().selection}));
      return true;
    } catch { return false; }
  }
  function renderPayload(payload, selection) {
    const state = payload === null ? {products: [], selection: []} : validated(JSON.parse(payload));
    if (Array.isArray(selection)) state.selection = selection;
    ledger.useData(state, current);
    return JSON.stringify(state.products.length ? {products: state.products} : {products: []});
  }
  async function sync() {
    if (!isCurrent() || working || conflicted || !changed) return;
    working = true;
    const next = JSON.stringify({products: ledger.getData().products});
    try {
      show('Syncing…');
      if (encoder.encode(next).length > payloadLimit) throw new Error('ledger-size');
      const updatedRevision = await api.runTransaction(db, async tx => {
        const stored = await tx.get(ref);
        const remoteRevision = stored.exists() ? stored.data().revision : 0;
        if (remoteRevision !== revision) throw new Error('ledger-conflict');
        tx.set(ref, {payload: next, revision: revision + 1});
        return revision + 1;
      });
      if (!isCurrent()) return;
      revision = updatedRevision;
      baseline = next;
      const latest = JSON.stringify({products: ledger.getData().products});
      changed = latest !== next;
      remember(latest, changed);
      show(changed ? 'Sync pending' : 'Saved to Firebase');
      if (changed) timer = setTimeout(sync, 400);
    } catch (error) {
      if (!isCurrent()) return;
      conflicted = error.message === 'ledger-conflict';
      if (conflicted) show('Cloud data changed. Back up this copy before loading the cloud version.', {conflict:true});
      else if (error.message === 'ledger-size') show('This ledger exceeds the cloud size limit. Download a JSON backup.');
      else show('Cloud sync failed. Your changes are saved in this browser.', {failed:true});
    } finally { working = false; }
  }
  const current = {
    async load(discardPending = false) {
      clearTimeout(timer);
      const remote = await api.getDocFromServer(ref);
      if (!isCurrent()) return;
      const record = remote.exists() ? remote.data() : null;
      if (!discardPending && cached?.pending) {
        revision = cached.revision;
        baseline = record?.payload ?? null;
        renderPayload(cached.payload, cached.selection);
        changed = true;
        if (revision !== (record?.revision ?? 0)) {
          conflicted = true;
          show('Cloud data changed. Back up this copy before loading the cloud version.', {conflict:true});
        } else await sync();
      } else {
        revision = record?.revision ?? 0;
        baseline = renderPayload(record?.payload ?? null, cached?.selection);
        changed = conflicted = false;
        remember(baseline, false);
        show(record ? 'Saved to Firebase' : 'Firebase ready', {migration: !record && guest.products.length > 0});
      }
    },
    save() {
      const value = JSON.stringify({products: ledger.getData().products});
      const pending = changed || value !== baseline;
      if (!remember(value, pending)) return false;
      changed = pending;
      if (changed && !conflicted) {
        show('Sync pending');
        clearTimeout(timer);
        timer = setTimeout(sync, 300);
      }
      return true;
    },
    sync,
    stop() { clearTimeout(timer); }
  };
  return current;
}

async function connect() {
  if (!firebaseConfig.apiKey || !firebaseConfig.projectId || !firebaseConfig.appId) return;
  const cdn = 'https://www.gstatic.com/firebasejs/13.4.0/';
  try {
    show('Connecting to Firebase…');
    const [appApi, authApi, dbApi] = await Promise.all([
      import(cdn + 'firebase-app.js'), import(cdn + 'firebase-auth.js'), import(cdn + 'firebase-firestore.js')
    ]);
    const app = appApi.initializeApp(firebaseConfig);
    const auth = authApi.getAuth(app);
    const db = dbApi.getFirestore(app);
    account.hidden = false;
    account.onclick = () => auth.currentUser ? authApi.signOut(auth).catch(() => show('Sign-out failed.')) : dialog.showModal();
    id('cloud-cancel').onclick = () => dialog.close();
    login.onsubmit = async event => {
      event.preventDefault();
      const fields = new FormData(login);
      const submit = login.querySelector('button.primary');
      submit.disabled = true;
      id('cloud-error').textContent = '';
      try {
        await authApi.signInWithEmailAndPassword(auth, fields.get('email'), fields.get('password'));
        dialog.close();
        login.reset();
      } catch {
        id('cloud-error').textContent = 'Sign-in failed. Check your Firebase account and try again.';
      } finally { submit.disabled = false; }
    };
    authApi.onAuthStateChanged(auth, async user => {
      const operation = ++generation;
      session?.stop();
      session = null;
      ledger.useData(guest);
      account.textContent = user ? 'Sign out' : 'Sign in';
      show(user ? 'Loading Firebase…' : 'Browser storage · Sign in to sync');
      if (!user) { setBusy(false); return; }
      setBusy(true);
      const current = openSession(user, db, dbApi);
      session = current;
      try { await current.load(); }
      catch {
        if (session === current) {
          session = null;
          show('Firebase could not load. Sign out and back in to retry.');
        }
      } finally {
        if (operation === generation) setBusy(false);
      }
    });
    migrate.onclick = () => {
      if (!session || !guest.products.length || ledger.getData().products.length) return;
      const current = session;
      ledger.useData(structuredClone(guest), current);
      if (!ledger.save()) {
        ledger.useData({products:[], selection:[]}, current);
        show('Could not copy browser data.', {migration:true});
      }
    };
    retry.onclick = () => session?.sync();
    reload.onclick = async () => {
      if (!session || !confirm('Load the cloud version and replace unsynced changes in this browser?')) return;
      try { await session.load(true); }
      catch { show('The cloud copy could not be loaded.', {conflict:true}); }
    };
  } catch {
    show('Firebase could not connect. Browser storage is available.');
  }
}
connect();
