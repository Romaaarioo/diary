// ============================================================
//  Синхронизация через GitHub
//  • текст/структура — приватный Gist (diary-data.json)
//  • фото/видео/аудио — приватный репозиторий (Git Data API,
//    файлы по одному, коммит пачкой)
//  • слияние: last-write-wins по updatedAt каждой записи
//  • токен живёт только в localStorage устройства
// ============================================================
'use strict';

const Sync = (() => {
  const API = 'https://api.github.com';
  const GIST_FILE = 'diary-data.json';
  const APP_TAG = 'diary-app';
  const MEDIA_PREFIX = 'media/';

  let status = 'idle';          // idle | syncing | ok | error
  let lastError = null;
  let lastSyncAt = 0;
  let syncingNow = false;
  let downloading = 0;          // сколько медиа ещё качается
  let onStatus = null;

  // ---------- конфиг ----------
  function cfg() {
    const s = (Store.settings && Store.settings.sync) || {};
    return {
      token: s.token || '',
      gistId: s.gistId || '',
      mediaRepo: s.mediaRepo || 'diary-media',
      mediaBranch: s.mediaBranch || 'main',
      auto: s.auto !== false,
      intervalMin: s.intervalMin || 5
    };
  }

  function setStatus(s, err) {
    status = s;
    lastError = err || null;
    if (s === 'ok') lastSyncAt = Date.now();
    if (onStatus) onStatus(statusInfo());
  }

  function statusInfo() {
    return { state: status, lastError, lastSyncAt, downloading, configured: !!cfg().token };
  }

  // ---------- GitHub API ----------
  function headers(token) {
    return {
      'Authorization': 'Bearer ' + token,
      'Accept': 'application/vnd.github+json',
      'Content-Type': 'application/json'
    };
  }

  async function api(path, opts, timeoutMs) {
    const c = cfg();
    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), timeoutMs || 60000);
    try {
      const res = await fetch(API + path, Object.assign({
        headers: headers(c.token),
        signal: ctrl.signal
      }, opts || {}));
      if (res.status === 401) throw new Error('Неверный или устаревший токен');
      if (res.status === 403) {
        const rem = res.headers.get('x-ratelimit-remaining');
        if (rem === '0') throw new Error('Лимит GitHub API исчерпан — попробуйте позже');
        throw new Error('GitHub запретил операцию (403). Проверьте права токена: нужен доступ к Gists и к репозиторию медиа');
      }
      return res;
    } finally { clearTimeout(to); }
  }

  async function apiJson(path, opts, timeoutMs) {
    const res = await api(path, opts, timeoutMs);
    if (!res.ok) throw new Error('Ошибка GitHub: ' + res.status);
    return res.json();
  }

  // ---------- Gist: данные ----------
  async function findGist(token) {
    for (let page = 1; page <= 3; page++) {
      const res = await api('/gists?per_page=100&page=' + page);
      if (!res.ok) return null;
      const gists = await res.json();
      if (!gists.length) return null;
      const hit = gists.find(g => g.files && g.files[GIST_FILE] && !g.public);
      if (hit) return hit.id;
    }
    return null;
  }

  async function createGist(data) {
    const gist = await apiJson('/gists', {
      method: 'POST',
      body: JSON.stringify({
        description: 'Дневник — данные приложения (не редактировать вручную)',
        public: false,
        files: { [GIST_FILE]: { content: JSON.stringify(data) } }
      })
    });
    return gist.id;
  }

  async function fetchGist(gistId) {
    const gist = await apiJson('/gists/' + gistId);
    const f = gist.files && gist.files[GIST_FILE];
    if (!f || !f.content) return null;
    try { return JSON.parse(f.content); } catch (e) { return null; }
  }

  async function pushGist(gistId, data) {
    await apiJson('/gists/' + gistId, {
      method: 'PATCH',
      body: JSON.stringify({ files: { [GIST_FILE]: { content: JSON.stringify(data) } } })
    }, 120000);
  }

  // ---------- Репозиторий медиа ----------
  async function findOrCreateRepo(login) {
    const c = cfg();
    let name = c.mediaRepo || 'diary-media';
    let res = await api('/repos/' + login + '/' + name);
    if (res.status === 404) {
      // создадим приватный репозиторий; если имя занято — добавим суффикс
      for (let attempt = 0; attempt < 4; attempt++) {
        const r = await api('/user/repos', {
          method: 'POST',
          body: JSON.stringify({
            name,
            private: true,
            auto_init: true,
            description: 'Дневник — медиафайлы (создано приложением)'
          })
        });
        if (r.ok) { name = (await r.json()).name; break; }
        if (r.status === 422) { name = name + '-2'; continue; }
        throw new Error('Не удалось создать репозиторий медиа: ' + r.status);
      }
    } else if (!res.ok) {
      throw new Error('Нет доступа к репозиторию медиа (проверьте токен)');
    } else {
      const info = await res.json();
      name = info.name;
      if (info.permissions && info.permissions.push === false) {
        throw new Error('Токену не хватает прав на запись в репозиторий медиа');
      }
    }
    if (c.mediaRepo !== name) {
      Store.settings.sync.mediaRepo = name;
      Store.saveSettings();
    }
    return name;
  }

  // ---------- Git Data API: коммиты медиа ----------
  async function getHeadCommitSha(repo) {
    const c = cfg();
    try {
      const where = (await ensureLogin()) + '/' + repo;
      const ref = await apiJson('/repos/' + where + '/git/ref/heads/' + c.mediaBranch);
      return ref.object.sha;
    } catch (e) {
      if (/409|404/.test(e.message || '')) return null; // пустой репозиторий
      throw e;
    }
  }

  let _login = '';
  function login() { return _login; }

  // логин по токену — лениво (нужен для путей к репозиторию)
  async function ensureLogin() {
    if (_login) return _login;
    const res = await api('/user');
    if (!res.ok) throw new Error('Не удалось проверить токен: ' + res.status);
    _login = (await res.json()).login;
    return _login;
  }

  async function commitMedia(items, deletes, message) {
    const c = cfg();
    const where = (await ensureLogin()) + '/' + c.mediaRepo;
    const headSha = await getHeadCommitSha(c.mediaRepo);

    // 1. блобы
    const tree = [];
    for (const it of items) {
      const blob = await apiJson('/repos/' + where + '/git/blobs', {
        method: 'POST',
        body: JSON.stringify({ content: it.b64, encoding: 'base64' })
      }, 600000);
      tree.push({ path: it.path, mode: '100644', type: 'blob', sha: blob.sha, _sha: blob.sha, _it: it });
    }
    for (const p of deletes) tree.push({ path: p, mode: '100644', type: 'blob', sha: null });

    // 2. дерево
    const treeBody = { tree };
    if (headSha) {
      const head = await apiJson('/repos/' + where + '/git/commits/' + headSha);
      treeBody.base_tree = head.tree.sha;
    }
    const newTree = await apiJson('/repos/' + where + '/git/trees', {
      method: 'POST',
      body: JSON.stringify(treeBody)
    }, 120000);

    // 3. коммит
    const commit = await apiJson('/repos/' + where + '/git/commits', {
      method: 'POST',
      body: JSON.stringify({
        message: message || (APP_TAG + ': синхронизация медиа'),
        tree: newTree.sha,
        parents: headSha ? [headSha] : []
      })
    });

    // 4. ссылка на ветку
    if (headSha) {
      await apiJson('/repos/' + where + '/git/refs/heads/' + c.mediaBranch, {
        method: 'PATCH',
        body: JSON.stringify({ sha: commit.sha, force: false })
      });
    } else {
      await apiJson('/repos/' + where + '/git/refs', {
        method: 'POST',
        body: JSON.stringify({ ref: 'refs/heads/' + c.mediaBranch, sha: commit.sha })
      });
    }
    return { commitSha: commit.sha, blobs: tree.filter(t => t._sha).map(t => ({ path: t.path, sha: t.sha, _it: t._it })) };
  }

  // ---------- сборка/слияние данных ----------
  function payloadForPush() {
    const entries = Store.active().concat(Store.list.filter(e => e.deleted)).map(e => {
      const m = (e.media || []).map(x => ({
        id: x.id, type: x.type, name: x.name || '', size: x.size || 0,
        mime: x.mime || '', ext: x.ext || '', sha: x.sha || undefined,
        thumb: x.thumb || undefined, duration: x.duration || undefined,
        localOnly: x.localOnly || undefined
      }));
      return {
        id: e.id, day: e.day, title: e.title || '', text: e.text || '',
        rating: e.rating || 0, tags: e.tags || [], fav: !!e.fav,
        media: m, createdAt: e.createdAt, updatedAt: e.updatedAt,
        deleted: e.deleted || undefined, deletedAt: e.deletedAt || undefined
      };
    });
    const s = Store.settings;
    return {
      app: APP_TAG,
      version: 1,
      meta: { rev: ((Store.settings._rev || 0) + 1), syncedAt: new Date().toISOString() },
      entries,
      sync: { gistId: cfg().gistId, mediaRepo: cfg().mediaRepo },
      reminder: {
        rev: s.reminder.rev || 0,
        enabled: !!s.reminder.enabled,
        time: s.reminder.time || '21:00',
        tzOffsetMin: new Date().getTimezoneOffset(),
        subs: (s.reminder.subs || []).map(x => ({ endpoint: x.endpoint, keys: x.keys })),
        vapidPub: s.reminder.vapidPub || ''
      }
    };
  }

  function merge(localPayload, remote) {
    if (!remote || remote.app !== APP_TAG) return localPayload;
    const remoteEntries = Array.isArray(remote.entries) ? remote.entries : [];
    // last-write-wins: применяем в Store, затем отдаём объединённое
    const changed = Store.applyRemote(remoteEntries);

    // sync-идентификаторы: подтягиваем
    if (remote.sync && remote.sync.mediaRepo && !Store.settings.sync.mediaRepo) {
      Store.settings.sync.mediaRepo = remote.sync.mediaRepo;
      Store.saveSettings();
    }

    // напоминания: по ревизии блока
    const rr = (remote.reminder && remote.reminder.rev) || 0;
    const lr = Store.settings.reminder.rev || 0;
    if (rr > lr) {
      const keep = { subs: Store.settings.reminder.subs, rev: Store.settings.reminder.rev };
      Store.settings.reminder = Object.assign({}, remote.reminder, {
        subs: (remote.reminder.subs && remote.reminder.subs.length) ? remote.reminder.subs : keep.subs
      });
      Store.saveSettings();
    }
    // день последней отправки пуша (пишет workflow)
    if (remote.reminder && remote.reminder.lastSentDay) {
      Store.settings.reminder.lastSentDay = remote.reminder.lastSentDay;
      Store.saveSettings();
    }

    const merged = payloadForPush();
    merged.meta.rev = Math.max(remote.meta && remote.meta.rev || 0, Store.settings._rev || 0);
    return { merged, changed };
  }

  // ---------- основной цикл ----------
  async function syncNow(silent) {
    const c = cfg();
    if (syncingNow) return false;
    if (!c.token) {
      if (!silent) UI.toast('Сначала подключите ключ синхронизации', { type: 'warn' });
      return false;
    }
    syncingNow = true;
    setStatus('syncing');
    try {
      await ensureLogin();

      // 1. подтягиваем удалённое
      let remote = null;
      if (c.gistId) {
        try {
          remote = await fetchGist(c.gistId);
        } catch (e) {
          if (/404/.test(e.message || '')) {
            // гист удалили вручную — забудем id, пересоздадим ниже
            Store.settings.sync.gistId = '';
            Store.saveSettings();
            remote = null;
          } else throw e;
        }
      }
      let pushed = false;
      let changed = false;
      if (remote && remote.app === APP_TAG) {
        const r = merge(remote, null);
        changed = r.changed;
        pushed = await pushIfChanged(c, r.merged);
      } else if (remote && remote.app !== APP_TAG) {
        // чужой/старый гист — перезапишем нашими данными
        await pushGist(c.gistId, payloadForPush());
        pushed = true;
      } else if (remote === null && Store.settings.sync.gistId) {
        // гист пуст (содержимое удалено) — восстанавливаем
        await pushGist(Store.settings.sync.gistId, payloadForPush());
        pushed = true;
      }

      // 2. гист не выбран (первое подключение) — найдём/создадим
      if (!Store.settings.sync.gistId) {
        const found = await findGist(c.token);
        const gid = found || await createGist(payloadForPush());
        Store.settings.sync.gistId = gid;
        Store.saveSettings();
        await pushGist(gid, payloadForPush());
      }

      // 3. медиа: загрузка новых
      const up = await uploadPendingMedia();
      // 4. медиа: удаление лишних файлов
      await gcRemoteMedia();

      if (up || pushed) {
        await pushGist(cfg().gistId, payloadForPush());
      }

      // 5. чистим старые «могильники»
      await Store.purgeTombstones();
      gcLocalBlobs().catch(() => {});

      setStatus('ok');
      if (!silent) UI.toast('☁️ Синхронизировано');
      if (changed || up || pushed) App.rerender();
      scheduleDownloads();
      return true;
    } catch (e) {
      setStatus('error', e.message || String(e));
      if (!silent) UI.toast('Ошибка синхронизации: ' + (e.message || e), { type: 'warn' });
      return false;
    } finally {
      syncingNow = false;
    }
  }

  async function pushIfChanged(c, merged) {
    const prev = await DB.kvGet('lastPayload', '');
    const cur = JSON.stringify({ e: merged.entries, r: merged.reminder });
    if (prev === cur) { Store.settings._rev = merged.meta.rev; return false; }
    await pushGist(c.gistId, merged);
    await DB.kvSet('lastPayload', cur);
    Store.settings._rev = merged.meta.rev;
    Store.saveSettings();
    return true;
  }

  // ---------- загрузка медиа ----------
  async function uploadPendingMedia() {
    const c = cfg();
    if (!c.mediaRepo) return false;
    const repo = c.mediaRepo;
    // убеждаемся, что репозиторий есть
    await findOrCreateRepo(await ensureLogin());

    const items = [];
    const touchedEntries = new Set();
    for (const e of Store.list) {
      if (e.deleted) continue;
      for (const m of (e.media || [])) {
        if (m.sha || m.localOnly) continue;
        if (items.some(x => x.path === MEDIA_PREFIX + m.id + '.' + (m.ext || 'bin'))) continue;
        if (m.size > Media.MAX_SYNC_SIZE) {
          m.localOnly = true;
          touchedEntries.add(e);
          UI.toast('«' + (m.name || 'видео') + '» больше 100 МБ — останется только на этом устройстве', { type: 'warn' });
          continue;
        }
        const blob = await DB.get('blobs', m.id);
        if (!blob || !blob.blob) continue;
        items.push({
          path: MEDIA_PREFIX + m.id + '.' + (m.ext || Media.extFor(m.type, m.mime, m.name)),
          b64: await U.blobToB64(blob.blob),
          eid: e.id, mid: m.id, entry: e, m
        });
        if (items.length >= 10) break;
      }
      if (items.length >= 10) break;
    }

    for (const e of touchedEntries) await DB.put('entries', e);

    if (!items.length) return false;

    const res = await commitMedia(items, [], APP_TAG + ': добавлено файлов: ' + items.length);
    for (const b of res.blobs) {
      const item = b._it;
      item.m.sha = b.sha;
      item.m.ext = (item.m.ext || item.path.split('.').pop());
      await DB.put('entries', item.entry);
    }
    return true;
  }

  // ---------- чистка лишних файлов в репо ----------
  async function gcRemoteMedia() {
    const c = cfg();
    const where = (await ensureLogin()) + '/' + c.mediaRepo;
    const headSha = await getHeadCommitSha(c.mediaRepo);
    if (!headSha) return false;
    const head = await apiJson('/repos/' + where + '/git/commits/' + headSha);
    const tree = await apiJson('/repos/' + where + '/git/trees/' + head.tree.sha + '?recursive=1', null, 120000);

    const referenced = new Set();
    for (const e of Store.list) {
      if (e.deleted) continue; // медиа удалённых записей чистим
      for (const m of (e.media || [])) {
        referenced.add(MEDIA_PREFIX + m.id + '.' + (m.ext || 'bin'));
      }
    }
    const extra = (tree.tree || []).filter(t =>
      t.type === 'blob' && t.path.startsWith(MEDIA_PREFIX) && !referenced.has(t.path));
    if (!extra.length) return false;
    await commitMedia([], extra.map(t => t.path), APP_TAG + ': удалено файлов: ' + extra.length);
    return true;
  }

  // ---------- скачивание медиа ----------
  async function scheduleDownloads() {
    const c = cfg();
    if (!c.gistId) return;
    const missing = [];
    for (const e of Store.list) {
      if (e.deleted) continue;
      for (const m of (e.media || [])) {
        if (!m.sha || m.localOnly) continue;
        const rec = await DB.get('blobs', m.id);
        if (!rec) missing.push(m);
      }
    }
    // сначала фото/аудио (лёгкие), потом видео
    missing.sort((a, b) => (a.type === 'video' ? 1 : 0) - (b.type === 'video' ? 1 : 0));
    for (const m of missing) {
      downloading = missing.length - missing.indexOf(m);
      if (onStatus) onStatus(statusInfo());
      try {
        await downloadMedia(m);
      } catch (e) { /* докачаем на следующей синхронизации */ break; }
    }
    downloading = 0;
    if (onStatus) onStatus(statusInfo());
  }

  async function downloadMedia(m) {
    const c = cfg();
    const where = (await ensureLogin()) + '/' + c.mediaRepo;
    const blob = await apiJson('/repos/' + where + '/git/blobs/' + m.sha, null, 600000);
    if (!blob || !blob.content) throw new Error('Пустой блоб');
    const bytes = U.b64ToBytes(blob.content.replace(/\n/g, ''));
    const type = m.mime || (m.type === 'image' ? 'image/jpeg' : m.type === 'video' ? 'video/mp4' : 'audio/mp4');
    await DB.put('blobs', { id: m.id, blob: new Blob([bytes], { type }) });
    return true;
  }

  // ---------- мусор локально ----------
  async function gcLocalBlobs() {
    const used = new Set();
    for (const e of Store.list) {
      if (e.deleted) continue;
      for (const m of (e.media || [])) used.add(m.id);
    }
    const all = await DB.getAll('blobs');
    for (const rec of all) if (!used.has(rec.id)) await DB.del('blobs', rec.id);
  }

  // ---------- подключение ----------
  async function connect(token) {
    if (!token || token.length < 20) { UI.toast('Токен выглядит некорректно', { type: 'warn' }); return false; }
    syncingNow = true;
    setStatus('syncing');
    try {
      const res = await api('/user');
      if (!res.ok) throw new Error('Не удалось проверить токен: ' + res.status);
      const me = await res.json();
      _login = me.login;

      Store.settings.sync.token = token;
      Store.saveSettings();

      // гист
      let gistId = cfg().gistId || await findGist(token);
      // репозиторий медиа
      const repo = await findOrCreateRepo(me.login);
      Store.settings.sync.mediaRepo = repo;
      Store.saveSettings();

      if (gistId) {
        const data = await fetchGist(gistId);
        if (data && data.app === APP_TAG) merge(data, null);
        else await pushGist(gistId, payloadForPush());
      } else {
        gistId = await createGist(payloadForPush());
      }
      Store.settings.sync.gistId = gistId;
      Store.saveSettings();
      await pushGist(gistId, payloadForPush());

      setStatus('ok');
      UI.toast('☁️ Синхронизация подключена — данные уйдут в приватный Gist, медиа в приватный репозиторий «' + repo + '»');
      App.rerender();
      scheduleDownloads().catch(() => {});
      return true;
    } catch (e) {
      setStatus('error', e.message);
      UI.toast(e.message || 'Не удалось подключиться', { type: 'warn' });
      return false;
    } finally {
      syncingNow = false;
    }
  }

  function disconnect() {
    Store.settings.sync.token = '';
    Store.settings.sync.gistId = '';
    Store.saveSettings();
    setStatus('idle');
    UI.toast('Синхронизация отключена (данные на устройстве сохранены)');
    App.rerender();
  }

  // ---------- автосинхронизация ----------
  function startAuto() {
    setTimeout(() => { if (cfg().token && cfg().auto) syncNow(true); }, 2500);
    setInterval(() => {
      if (cfg().token && cfg().auto) syncNow(true);
    }, Math.max(2, cfg().intervalMin) * 60 * 1000);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && cfg().token && cfg().auto) {
        if (Date.now() - lastSyncAt > 3 * 60 * 1000) syncNow(true);
      }
    });
  }

  function setOnStatus(fn) { onStatus = fn; }

  return {
    syncNow, connect, disconnect, startAuto, setOnStatus,
    downloadMedia, statusInfo, login: () => _login
  };
})();
