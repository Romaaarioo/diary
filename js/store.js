// ============================================================
//  Данные: записи дневника, настройки
//  Записи — в IndexedDB (в памяти тоже, объём личный, небольшой)
//  Настройки — в localStorage (токен и PIN не синхронизируются!)
// ============================================================
'use strict';

const Store = (() => {
  const LS = 'diary.settings.v1';

  const DEFAULTS = {
    theme: 'auto',                                  // auto | light | dark
    pinHash: '', pinSalt: '',                       // PIN — только на устройстве
    sync: { token: '', gistId: '', mediaRepo: '', mediaBranch: 'main', auto: true, intervalMin: 5 },
    reminder: { enabled: false, time: '21:00', subs: [], vapidPub: '', lastSentDay: '' },
    firstRun: true
  };

  let list = [];          // все записи, включая «могильщики» (deleted: true)
  let byId = new Map();
  let settings = loadSettings();

  // ---------- настройки ----------
  function loadSettings() {
    let s = {};
    try { s = JSON.parse(localStorage.getItem(LS) || '{}'); } catch (e) { s = {}; }
    return deepMerge(structuredClone(DEFAULTS), s);
  }

  function deepMerge(base, patch) {
    for (const k in patch) {
      const v = patch[k];
      if (v && typeof v === 'object' && !Array.isArray(v) && typeof base[k] === 'object' && base[k] !== null && !Array.isArray(base[k])) {
        deepMerge(base[k], v);
      } else {
        base[k] = v;
      }
    }
    return base;
  }

  function saveSettings() {
    // токен никуда не уходит: он живёт только в localStorage этого устройства
    try { localStorage.setItem(LS, JSON.stringify(settings)); } catch (e) { /* приватный режим */ }
  }

  // ---------- загрузка ----------
  async function init() {
    const all = await DB.getAll('entries');
    all.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    list = all;
    byId = new Map(all.map(e => [e.id, e]));
  }

  // ---------- записи ----------
  const active = () => list.filter(e => !e.deleted);
  const byIdGet = (id) => byId.get(id);

  function sortedByDay() {
    return active().sort((a, b) =>
      a.day === b.day ? (b.createdAt || 0) - (a.createdAt || 0) : (a.day < b.day ? 1 : -1));
  }

  async function putEntry(entry) {
    entry.updatedAt = Date.now();
    byId.set(entry.id, entry);
    const i = list.findIndex(e => e.id === entry.id);
    if (i >= 0) list[i] = entry; else list.unshift(entry);
    await DB.put('entries', entry);
    markDirty();
    return entry;
  }

  function newEntry(preset) {
    const now = Date.now();
    return Object.assign({
      id: U.uid('e'),
      day: U.today(),
      title: '',
      text: '',
      rating: 0,
      tags: [],
      fav: false,
      media: [],
      createdAt: now,
      updatedAt: now
    }, preset || {});
  }

  async function softDelete(id) {
    const e = byIdGet(id);
    if (!e) return;
    e.deleted = true;
    e.deletedAt = Date.now();
    e.updatedAt = Date.now();
    await DB.put('entries', e);
    markDirty();
  }

  // применяем записи с другого устройства (merge в sync.js, тут — запись)
  async function applyRemote(remoteEntries) {
    let changed = false;
    const batch = [];
    for (const r of remoteEntries) {
      const l = byIdGet(r.id);
      if (!l || (r.updatedAt || 0) > (l.updatedAt || 0)) {
        byId.set(r.id, r);
        const i = list.findIndex(e => e.id === r.id);
        if (i >= 0) list[i] = r; else list.unshift(r);
        batch.push(r);
        changed = true;
      }
    }
    if (batch.length) await DB.bulkPut('entries', batch);
    return changed;
  }

  // чистим «могильщики» старше 60 дней (и на всех устройствах они уже давно пришли)
  async function purgeTombstones() {
    const cutoff = Date.now() - 60 * 24 * 3600 * 1000;
    const old = list.filter(e => e.deleted && (e.deletedAt || 0) < cutoff);
    if (!old.length) return;
    for (const e of old) {
      byId.delete(e.id);
      const i = list.findIndex(x => x.id === e.id);
      if (i >= 0) list.splice(i, 1);
      await DB.del('entries', e.id);
    }
  }

  // ---------- производные ----------
  function tagsList() {
    const map = new Map();
    for (const e of active()) for (const t of (e.tags || [])) map.set(t, (map.get(t) || 0) + 1);
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]).map(x => x[0]);
  }

  function daysSet() {
    const s = new Set();
    for (const e of active()) s.add(e.day);
    return s;
  }

  function streak() {
    const days = daysSet();
    let start = U.today();
    if (!days.has(start)) {
      start = U.addDays(start, -1);
      if (!days.has(start)) return 0;
    }
    let n = 0;
    while (days.has(start)) { n++; start = U.addDays(start, -1); }
    return n;
  }

  function counts() {
    const c = { entries: 0, days: 0, photos: 0, videos: 0, audio: 0, fav: 0, rated: 0, ratingSum: 0 };
    const days = new Set();
    for (const e of active()) {
      c.entries++;
      days.add(e.day);
      if (e.fav) c.fav++;
      if (e.rating > 0) { c.rated++; c.ratingSum += e.rating; }
      for (const m of (e.media || [])) {
        if (m.type === 'image') c.photos++;
        else if (m.type === 'video') c.videos++;
        else if (m.type === 'audio') c.audio++;
      }
    }
    c.days = days.size;
    c.avgRating = c.rated ? (c.ratingSum / c.rated) : 0;
    return c;
  }

  // активность по месяцам (последние N месяцев, для графика)
  function monthlyActivity(nMonths) {
    const map = new Map();
    for (const e of active()) {
      const k = String(e.day).slice(0, 7);
      map.set(k, (map.get(k) || 0) + 1);
    }
    const out = [];
    const now = new Date();
    for (let i = nMonths - 1; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const k = d.getFullYear() + '-' + U.pad2(d.getMonth() + 1);
      out.push({ key: k, y: d.getFullYear(), m: d.getMonth(), count: map.get(k) || 0 });
    }
    return out;
  }

  function ratingDistribution() {
    const d = [0, 0, 0, 0, 0];
    for (const e of active()) if (e.rating >= 1 && e.rating <= 5) d[e.rating - 1]++;
    return d;
  }

  // ---------- «грязные» данные (нужен push) ----------
  let dirty = false;
  function markDirty() { dirty = true; }
  function takeDirty() { const d = dirty; dirty = false; return d; }

  return {
    init, settings, saveSettings,
    active, byIdGet, sortedByDay, putEntry, newEntry, softDelete, applyRemote, purgeTombstones,
    tagsList, daysSet, streak, counts, monthlyActivity, ratingDistribution,
    markDirty, takeDirty
  };
})();
