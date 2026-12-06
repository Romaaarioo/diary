// ============================================================
//  Экраны: Лента · Поиск · Статистика · Настройки
// ============================================================
'use strict';

const Views = (() => {
  const state = {
    search: { q: '', from: '', to: '', fav: false, tag: '' },
    expanded: new Set()
  };

  let io = null; // IntersectionObserver для миниатюр

  function render(view) {
    const c = U.$('#content');
    if (!c) return;
    c.innerHTML = '';
    if (io) { io.disconnect(); io = null; }
    if (view === 'journal') c.appendChild(journal());
    else if (view === 'search') c.appendChild(search());
    else if (view === 'stats') c.appendChild(stats());
    else if (view === 'settings') c.appendChild(settings());
  }

  // ============================================================
  //  ЛЕНТА
  // ============================================================
  function journal() {
    const wrap = U.el('<div class="view view-journal"></div>');
    const entries = Store.sortedByDay();

    // сгруппируем по дням
    const groups = [];
    for (const e of entries) {
      const last = groups[groups.length - 1];
      if (last && last.day === e.day) last.items.push(e);
      else groups.push({ day: e.day, items: [e] });
    }

    if (!groups.length) {
      wrap.appendChild(U.el(
        '<div class="empty">' +
        '<div class="empty-ic">' + U.icon('journal', 44) + '</div>' +
        '<div class="empty-t">Здесь появятся ваши записи</div>' +
        '<div class="empty-s">Нажмите «+», чтобы записать день: текст, фото, видео или голос</div>' +
        '</div>'));
      return wrap;
    }

    const maxShow = Number(state.journalLimit || 40);
    for (const g of groups.slice(0, maxShow)) {
      wrap.appendChild(dayGroup(g));
    }
    if (groups.length > maxShow) {
      const more = U.el('<button class="btn btn-ghost btn-block show-more">Показать ещё · осталось ' + (groups.length - maxShow) + '</button>');
      more.onclick = () => { state.journalLimit = maxShow + 40; App.rerender(); };
      wrap.appendChild(more);
    }
    return wrap;
  }

  function dayGroup(g) {
    const rates = g.items.filter(e => e.rating > 0).map(e => e.rating);
    const avg = rates.length ? (rates.reduce((a, b) => a + b, 0) / rates.length) : 0;
    const title = U.fmtDay(g.day);
    const n = g.items.length;
    const card = U.el(
      '<section class="day-card">' +
      '<header class="day-head">' +
      '<div class="day-title">' + U.esc(title) + '</div>' +
      '<div class="day-sub">' + n + ' ' + U.plural(n, 'запись', 'записи', 'записей') +
      (avg ? ' · <span class="day-avg">' + U.starsSVG(Math.round(avg), 5, 12) + '</span>' : '') + '</div>' +
      '</header>' +
      '<div class="day-body"></div>' +
      '</section>'
    );
    const body = card.querySelector('.day-body');
    g.items.forEach(e => body.appendChild(entryCard(e)));
    return card;
  }

  function entryCard(e) {
    const time = U.fmtTime(e.createdAt);
    const card = U.el(
      '<article class="entry' + (e.fav ? ' is-fav' : '') + '" tabindex="0">' +
      '<div class="entry-top">' +
      '<span class="entry-time">' + time + '</span>' +
      '<button class="icon-btn entry-fav" title="В избранное">' + U.icon('star', 17) + '</button>' +
      '</div>' +
      (e.title ? '<h3 class="entry-title">' + U.esc(e.title) + '</h3>' : '') +
      (e.text ? '<div class="entry-text' + (state.expanded.has(e.id) ? '' : ' clamp') + '">' + U.esc(e.text) + '</div>' : '') +
      (e.text && e.text.length > 220 ? '<button class="entry-more">' + (state.expanded.has(e.id) ? 'свернуть' : 'ещё') + '</button>' : '') +
      '<div class="entry-media"></div>' +
      '<div class="entry-meta"></div>' +
      '</article>'
    );

    // избранное
    card.querySelector('.entry-fav').onclick = async (ev) => {
      ev.stopPropagation();
      e.fav = !e.fav;
      await Store.putEntry(e);
      App.rerender();
      U.haptic();
      scheduleSync();
    };

    // раскрытие текста
    const moreBtn = card.querySelector('.entry-more');
    if (moreBtn) moreBtn.onclick = (ev) => {
      ev.stopPropagation();
      if (state.expanded.has(e.id)) state.expanded.delete(e.id); else state.expanded.add(e.id);
      App.rerender();
    };

    // медиа
    const mediaBox = card.querySelector('.entry-media');
    const medias = (e.media || []);
    medias.forEach((m, idx) => {
      if (m.type === 'audio') {
        const pill = U.el('<button class="audio-pill" data-mid="' + m.id + '">' +
          '<span class="ap-mini">' + U.icon('play', 13) + '</span>' +
          '<span class="audio-pill-name">Аудио</span>' +
          (m.duration ? '<span class="audio-pill-dur">' + U.fmtDur(m.duration) + '</span>' : '') +
          (m.localOnly ? '' : '') +
          '</button>');
        pill.onclick = (ev) => { ev.stopPropagation(); UI.viewer(m); };
        mediaBox.appendChild(pill);
        return;
      }
      const cell = U.el('<div class="e-thumb' + (m.type === 'video' ? ' is-video' : '') + '" data-mid="' + m.id + '">' +
        '<div class="e-thumb-img"><span class="e-thumb-ph">' + U.icon(m.type === 'video' ? 'video' : 'photo', 20) + '</span></div>' +
        (m.type === 'video' ? '<span class="e-play">' + U.icon('play', 14) + '</span>' : '') +
        '</div>');
      cell.onclick = (ev) => { ev.stopPropagation(); UI.viewer(m); };
      mediaBox.appendChild(cell);
      lazyThumb(cell.querySelector('.e-thumb-img'), m);
    });
    if (medias.length > 0) mediaBox.classList.add('has');

    // мета: оценка + теги
    const meta = card.querySelector('.entry-meta');
    let mh = '';
    if (e.rating > 0) mh += U.starsSVG(e.rating, 5, 13);
    if ((e.tags || []).length) {
      mh += '<span class="entry-tags">' + e.tags.map(t => '<span class="tag-mini">#' + U.esc(t) + '</span>').join('') + '</span>';
    }
    if (mh) meta.innerHTML = mh;

    card.addEventListener('click', () => Editor.open({ entryId: e.id }));
    card.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') Editor.open({ entryId: e.id }); });
    return card;
  }

  async function lazyThumb(holder, m) {
    if (!io) {
      io = new IntersectionObserver((entries) => {
        entries.forEach(en => {
          if (en.isIntersecting) {
            const h = en.target;
            io.unobserve(h);
            loadThumb(h, h._media);
          }
        });
      }, { rootMargin: '300px' });
    }
    holder._media = m;
    io.observe(holder);
  }

  async function loadThumb(holder, m) {
    if (m.thumb) { holder.innerHTML = '<img src="' + m.thumb + '" alt="">'; return; }
    const t = await Media.cachedThumb(m);
    if (t && holder.isConnected) holder.innerHTML = '<img src="' + t + '" alt="">';
    // нет миниатюры → остаётся иконка-заглушка
  }

  // ============================================================
  //  ПОИСК
  // ============================================================
  function search() {
    const s = state.search;
    const wrap = U.el('<div class="view view-search"></div>');

    wrap.appendChild(U.el(
      '<div class="search-box">' +
      '<div class="search-input">' + U.icon('search', 18) +
      '<input id="sq" type="search" placeholder="Слова в записях…" autocomplete="off" value="' + U.esc(s.q) + '">' +
      (s.q ? '<button class="search-x" id="sq-x">' + U.icon('close', 15) + '</button>' : '') +
      '</div>' +
      '<div class="search-dates">' +
      '<input type="date" id="sd-from" value="' + U.esc(s.from) + '" title="С даты">' +
      '<span class="sep">—</span>' +
      '<input type="date" id="sd-to" value="' + U.esc(s.to) + '" title="По дату">' +
      '</div>' +
      '<div class="search-chips" id="schips"></div>' +
      '</div>'
    ));

    const q = wrap.querySelector('#sq');
    const doSearch = U.debounce(() => { s.q = q.value; renderResults(); }, 180);
    q.addEventListener('input', doSearch);
    q.addEventListener('search', () => { s.q = q.value; renderResults(); });
    const x = wrap.querySelector('#sq-x');
    if (x) x.onclick = () => { s.q = ''; q.value = ''; renderResults(); };

    const from = wrap.querySelector('#sd-from');
    const to = wrap.querySelector('#sd-to');
    from.onchange = () => { s.from = from.value; renderResults(); };
    to.onchange = () => { s.to = to.value; renderResults(); };

    const chips = wrap.querySelector('#schips');
    function renderChips() {
      const tags = Store.tagsList().slice(0, 14);
      let h = '<button class="chip' + (s.fav ? ' on' : '') + '" data-chip="fav">' + U.icon('star', 13) + ' Избранное</button>';
      for (const t of tags) {
        h += '<button class="chip' + (s.tag === t ? ' on' : '') + '" data-chip-tag="' + U.esc(t) + '">#' + U.esc(t) + '</button>';
      }
      chips.innerHTML = h;
    }
    chips.addEventListener('click', (e) => {
      const fav = e.target.closest('[data-chip="fav"]');
      if (fav) { s.fav = !s.fav; s.tag = ''; }
      const tag = e.target.closest('[data-chip-tag]');
      if (tag) { const t = tag.dataset.chipTag; s.tag = (s.tag === t ? '' : t); }
      U.haptic();
      renderChips();
      renderResults();
    });
    renderChips();

    const results = U.el('<div class="search-results"></div>');
    wrap.appendChild(results);

    function renderResults() {
      results.innerHTML = '';
      let list = Store.sortedByDay();
      const q = s.q.trim().toLowerCase();
      if (q) {
        list = list.filter(e =>
          (e.title || '').toLowerCase().includes(q) ||
          (e.text || '').toLowerCase().includes(q) ||
          (e.tags || []).some(t => t.toLowerCase().includes(q)));
      }
      if (s.from) list = list.filter(e => e.day >= s.from);
      if (s.to) list = list.filter(e => e.day <= s.to);
      if (s.fav) list = list.filter(e => e.fav);
      if (s.tag) list = list.filter(e => (e.tags || []).includes(s.tag));

      if (!list.length) {
        const nothing = Store.active().length === 0;
        results.appendChild(U.el('<div class="empty"><div class="empty-ic">' + U.icon('search', 40) + '</div>' +
          '<div class="empty-t">' + (nothing ? 'Пока нет записей' : 'Ничего не нашлось') + '</div>' +
          '<div class="empty-s">' + (nothing ? 'Сделайте первую запись — и она появится здесь' : 'Попробуйте другие слова или период') + '</div></div>'));
        return;
      }
      const groups = [];
      for (const e of list) {
        const last = groups[groups.length - 1];
        if (last && last.day === e.day) last.items.push(e);
        else groups.push({ day: e.day, items: [e] });
      }
      for (const g of groups) results.appendChild(dayGroup(g));
    }
    renderResults();
    return wrap;
  }

  // ============================================================
  //  СТАТИСТИКА
  // ============================================================
  function stats() {
    const wrap = U.el('<div class="view view-stats"></div>');
    const c = Store.counts();
    const streak = Store.streak();

    // стрик
    const streakCard = U.el(
      '<section class="card hero">' +
      '<div class="hero-num">' + streak + '</div>' +
      '<div class="hero-l">' + U.plural(streak, 'день подряд', 'дня подряд', 'дней подряд') + '</div>' +
      '<div class="hero-s">' + (streak > 0 ? 'Не разрывайте цепочку 🔥' : 'Напишите сегодня — начнётся цепочка') + '</div>' +
      '</section>');
    wrap.appendChild(streakCard);

    // плитки
    const rated = c.rated ? c.ratingSum / c.rated : 0;
    wrap.appendChild(U.el(
      '<div class="tile-row">' +
      tile('Записей', c.entries, 'doc') +
      tile('Дней', c.days, 'calendar') +
      tile('Ср. оценка', rated ? rated.toFixed(1).replace('.', ',') : '—', 'star') +
      '</div>' +
      '<div class="tile-row">' +
      tile('Фото', c.photos, 'photo') +
      tile('Видео', c.videos, 'video') +
      tile('Аудио', c.audio, 'mic') +
      '</div>'));

    // активность по месяцам
    const act = Store.monthlyActivity(12);
    const max = Math.max(1, ...act.map(a => a.count));
    let bars = '';
    for (const a of act) {
      const h = Math.round((a.count / max) * 100);
      bars += '<div class="bar-col" title="' + U.monthName(a.m) + ' ' + a.y + ': ' + a.count + '">' +
        '<div class="bar-val">' + (a.count || '') + '</div>' +
        '<div class="bar-track"><div class="bar-fill" style="height:' + Math.max(a.count ? 8 : 2, h) + '%"></div></div>' +
        '<div class="bar-l">' + ['Я','Ф','М','А','М','И','И','А','С','О','Н','Д'][a.m] + '</div></div>';
    }
    wrap.appendChild(U.el('<section class="card"><div class="card-t">Активность</div><div class="chart">' + bars + '</div></section>'));

    // распределение оценок
    const dist = Store.ratingDistribution();
    const dmax = Math.max(1, ...dist);
    let rows = '';
    for (let i = 5; i >= 1; i--) {
      rows += '<div class="dist-row"><span class="dist-s">' + U.starsSVG(i, 5, 12) + '</span>' +
        '<div class="dist-track"><div class="dist-fill" style="width:' + Math.round(dist[i - 1] / dmax * 100) + '%"></div></div>' +
        '<span class="dist-n">' + dist[i - 1] + '</span></div>';
    }
    wrap.appendChild(U.el('<section class="card"><div class="card-t">Оценки</div>' + rows + '</section>'));

    wrap.appendChild(U.el('<div class="stats-note">В избранном: ' + c.fav + ' ' + U.plural(c.fav, 'запись', 'записи', 'записей') + '</div>'));

    function tile(label, val, ic) {
      return '<div class="tile">' + U.icon(ic, 16) + '<div class="tile-v">' + val + '</div><div class="tile-l">' + label + '</div></div>';
    }
    return wrap;
  }

  // ============================================================
  //  НАСТРОЙКИ
  // ============================================================
  function settings() {
    const wrap = U.el('<div class="view view-settings"></div>');
    const st = Store.settings;

    // --- Синхронизация ---
    const info = Sync.statusInfo();
    const stTxt = !info.configured ? 'Не настроена'
      : info.state === 'error' ? 'Ошибка: ' + (info.lastError || '')
      : info.state === 'syncing' ? 'Синхронизация…'
      : 'Подключена' + (info.lastSyncAt ? ' · ' + U.fmtDateTime(info.lastSyncAt) : '');
    const dotCls = !info.configured ? 'grey' : info.state === 'error' ? 'red' : info.state === 'syncing' ? 'amber' : 'green';
    const syncRow = group(
      row('sync-status', U.icon('cloud', 19), 'Синхронизация', stTxt, { dot: dotCls, chev: true }),
      row('sync-now', U.icon('sync', 19), 'Синхронизировать сейчас', '', { tap: true })
    );

    // --- Оформление ---
    const themeSeg = '<div class="seg" id="theme-seg">' +
      '<button data-v="auto" class="' + (st.theme === 'auto' ? 'on' : '') + '">Авто</button>' +
      '<button data-v="light" class="' + (st.theme === 'light' ? 'on' : '') + '">Светлая</button>' +
      '<button data-v="dark" class="' + (st.theme === 'dark' ? 'on' : '') + '">Тёмная</button></div>';
    syncRow.appendChild(group(rowPlain(U.icon('moon', 19), 'Тема', themeSeg)));

    // --- Безопасность ---
    const hasPin = !!st.pinHash;
    syncRow.appendChild(group(
      row('pin-toggle', U.icon('lock', 19), 'Код-блокировка', hasPin ? 'Включена' : 'Выключена', { chev: true, dot: hasPin ? 'green' : 'grey' })
    ));

    // --- Напоминание ---
    const rem = st.reminder;
    syncRow.appendChild(group(
      rowPlain(U.icon('bell', 19), 'Напоминание писать',
        UI.toggle('rem-toggle', rem.enabled) + '<input type="time" class="time-mini" id="rem-time" value="' + U.esc(rem.time || '21:00') + '">')
    ));

    // --- Данные ---
    syncRow.appendChild(group(
      row('export-btn', U.icon('download', 19), 'Резервная копия (ZIP)', '', { chev: true }),
      rowPlain(U.icon('doc', 19), 'Записей на устройстве', '<span class="row-val">' + Store.counts().entries + '</span>')
    ));

    // --- О приложении ---
    syncRow.appendChild(group(
      rowPlain(U.icon('journal', 19), 'Дневник', '<span class="row-val">v' + App.version + '</span>'),
      rowPlain(U.icon('eye', 19), 'Приватность', '<span class="row-val">данные только ваши</span>')
    ));

    wrap.appendChild(
      U.el('<div class="settings-head">Дневник</div>'),
    );
    wrap.appendChild(U.el('<div class="settings-sub">Личный дневник с синхронизацией через ваш GitHub</div>'));
    wrap.appendChild(syncRow);

    // ---------- обработчики ----------
    wrap.querySelector('#sync-status').onclick = () => openSyncSheet();
    wrap.querySelector('#sync-now').onclick = () => { Sync.syncNow(false); };
    wrap.querySelector('#theme-seg').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      st.theme = b.dataset.v;
      Store.saveSettings();
      App.applyTheme();
      App.rerender();
    });
    wrap.querySelector('#pin-toggle').onclick = () => openPinSheet();
    wrap.querySelector('#rem-toggle').addEventListener('change', (e) => Reminder.setEnabled(e.target.checked));
    wrap.querySelector('#rem-time').addEventListener('change', (e) => Reminder.setTime(e.target.value));
    wrap.querySelector('#export-btn').onclick = exportZip;

    return wrap;
  }

  function row(id, ic, title, sub, opts) {
    opts = opts || {};
    const dot = opts.dot ? '<span class="dot dot-' + opts.dot + '"></span>' : '';
    const el = U.el(
      '<button class="row" id="' + id + '">' +
      '<span class="row-ic">' + U.icon(ic, 19) + '</span>' +
      '<span class="row-body"><span class="row-t">' + dot + U.esc(title) + '</span>' +
      (sub ? '<span class="row-s">' + U.esc(sub) + '</span>' : '') + '</span>' +
      (opts.chev ? '<span class="row-chev">' + U.icon('chev', 16) + '</span>' : '') +
      '</button>');
    if (opts.tap) el.classList.add('tap');
    return el;
  }
  function rowPlain(ic, title, rightHtml) {
    return '<div class="row row-plain">' +
      '<span class="row-ic">' + U.icon(ic, 19) + '</span>' +
      '<span class="row-body"><span class="row-t">' + U.esc(title) + '</span></span>' +
      '<span class="row-r">' + (rightHtml || '') + '</span></div>';
  }
  function group() {
    const g = U.el('<div class="group"></div>');
    Array.from(arguments).forEach(x => { if (x) g.appendChild(x.nodeType ? x : U.el(x)); });
    return g;
  }

  // ---------- шторка синхронизации ----------
  function openSyncSheet() {
    const c = Store.settings.sync;
    const info = Sync.statusInfo();
    if (!info.configured) {
      const s = UI.sheet(
        '<div class="dlg">' +
        '<div class="dlg-title">Подключить синхронизацию</div>' +
        '<div class="dlg-text">Вставьте GitHub-ключ (Personal Access Token).<br>' +
        'Для классического токена нужны scope <b>gist</b> и <b>repo</b>.<br>' +
        'Ключ хранится только на этом устройстве и никуда не отправляется, кроме api.github.com.</div>' +
        '<input type="password" id="tok" class="inp" placeholder="github_pat… или ghp_…" autocomplete="off" spellcheck="false">' +
        '<div class="dlg-actions"><button class="btn btn-ghost" data-x="c">Отмена</button>' +
        '<button class="btn btn-primary" id="tok-go">Подключить</button></div></div>',
        { cls: 'sheet-dialog' }
      );
      const inp = s.root.querySelector('#tok');
      inp.focus();
      s.root.querySelector('[data-x="c"]').onclick = () => s.close();
      s.root.querySelector('#tok-go').onclick = async () => {
        const ok = await Sync.connect(inp.value.trim());
        if (ok) s.close();
      };
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') s.root.querySelector('#tok-go').click(); });
      return;
    }
    // уже подключена
    const s = UI.sheet(
      '<div class="dlg">' +
      '<div class="dlg-title">Синхронизация</div>' +
      '<div class="dlg-list">' +
      dl('Статус', info.state === 'error' ? 'Ошибка: ' + (info.lastError || '') : info.state === 'syncing' ? 'Выполняется…' : 'Готово') +
      dl('Последняя синхронизация', info.lastSyncAt ? U.fmtDateTime(info.lastSyncAt) : '—') +
      dl('Gist', c.gistId || '—') +
      dl('Репозиторий медиа', c.mediaRepo || '—') +
      '</div>' +
      '<label class="dlg-check">' + UI.toggle('auto-sync', c.auto !== false) + '<span>Автосинхронизация</span></label>' +
      '<div class="dlg-actions col">' +
      '<button class="btn btn-primary" id="sync-now2">Синхронизировать сейчас</button>' +
      '<button class="btn btn-ghost btn-danger-txt" id="sync-off">Отключить</button>' +
      '</div></div>',
      { cls: 'sheet-dialog' }
    );
    s.root.querySelector('#auto-sync').addEventListener('change', (e) => {
      Store.settings.sync.auto = e.target.checked;
      Store.saveSettings();
    });
    s.root.querySelector('#sync-now2').onclick = () => { Sync.syncNow(false); };
    s.root.querySelector('#sync-off').onclick = async () => {
      const ok = await UI.confirm('Отключить синхронизацию?', 'Записи останутся на устройстве, но перестанут переноситься между iPhone и ПК', { okText: 'Отключить', danger: true });
      if (ok) { Sync.disconnect(); s.close(); }
    };

    function dl(k, v) { return '<div class="dl"><span>' + U.esc(k) + '</span><span class="dl-v">' + U.esc(String(v)).slice(0, 44) + '</span></div>'; }
  }

  // ---------- шторка PIN ----------
  function openPinSheet() {
    const st = Store.settings;
    if (st.pinHash) {
      const s = UI.sheet(
        '<div class="dlg">' +
        '<div class="dlg-title">Код-блокировка</div>' +
        '<div class="dlg-text">Код включён. Введите старый код, чтобы изменить или убрать.</div>' +
        '<input type="password" id="pin-old" class="inp center" inputmode="numeric" maxlength="8" placeholder="Старый код">' +
        '<div class="dlg-actions col">' +
        '<button class="btn btn-primary" id="pin-edit">Изменить код</button>' +
        '<button class="btn btn-ghost btn-danger-txt" id="pin-off">Убрать код</button>' +
        '</div></div>', { cls: 'sheet-dialog' });
      const oldInp = s.root.querySelector('#pin-old');
      oldInp.focus();
      const verify = async () => U.sha256Hex(st.pinSalt + oldInp.value) === st.pinHash;
      s.root.querySelector('#pin-off').onclick = async () => {
        if (!(await verify())) { UI.toast('Неверный код', { type: 'warn' }); return; }
        st.pinHash = ''; st.pinSalt = '';
        Store.saveSettings();
        s.close(); App.rerender();
        UI.toast('Код-блокировка снята');
      };
      s.root.querySelector('#pin-edit').onclick = async () => {
        if (!(await verify())) { UI.toast('Неверный код', { type: 'warn' }); return; }
        s.close();
        setPinFlow();
      };
      return;
    }
    setPinFlow();
  }

  function setPinFlow() {
    let first = '';
    const s = UI.sheet(
      '<div class="dlg">' +
      '<div class="dlg-title" id="pin-t">Придумайте код</div>' +
      '<input type="password" id="pin-in" class="inp center big" inputmode="numeric" maxlength="8" placeholder="4–8 цифр">' +
      '<div class="dlg-actions"><button class="btn btn-ghost" data-x="c">Отмена</button>' +
      '<button class="btn btn-primary" id="pin-next">Далее</button></div></div>', { cls: 'sheet-dialog' });
    const inp = s.root.querySelector('#pin-in');
    inp.focus();
    s.root.querySelector('[data-x="c"]').onclick = () => s.close();
    const next = s.root.querySelector('#pin-next');
    next.onclick = async () => {
      const v = inp.value.trim();
      if (!/^\d{4,8}$/.test(v)) { UI.toast('Код: от 4 до 8 цифр', { type: 'warn' }); return; }
      if (!first) {
        first = v;
        s.root.querySelector('#pin-t').textContent = 'Повторите код';
        inp.value = '';
        return;
      }
      if (first !== v) { UI.toast('Коды не совпадают', { type: 'warn' }); first = ''; s.root.querySelector('#pin-t').textContent = 'Придумайте код'; inp.value = ''; return; }
      Store.settings.pinSalt = U.uid('s');
      Store.settings.pinLen = v.length;
      Store.settings.pinHash = await U.sha256Hex(Store.settings.pinSalt + v);
      Store.saveSettings();
      s.close(); App.rerender();
      UI.toast('Код-блокировка включена');
    };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') next.click(); });
  }

  // ============================================================
  //  Экспорт: ZIP (store, без сжатия) с записями и медиа
  // ============================================================
  async function exportZip() {
    UI.toast('Собираю архив…');
    try {
      const files = [];
      const entries = Store.active();
      files.push({ name: 'entries.json', data: new TextEncoder().encode(JSON.stringify({ app: 'diary', version: 1, exportedAt: new Date().toISOString(), entries }, null, 2)).slice().buffer });
      let i = 0;
      for (const e of entries) {
        for (const m of (e.media || [])) {
          i++;
          const blob = await Media.ensureBlob(m);
          if (!blob) continue;
          files.push({ name: 'media/' + m.id + '.' + (m.ext || 'bin'), data: await blob.arrayBuffer() });
        }
      }
      const zip = zipFiles(files);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(zip);
      a.download = 'diary-backup-' + U.today() + '.zip';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
      UI.toast('Архив готов ✓ (' + i + ' медиафайлов)');
    } catch (e) {
      UI.toast('Ошибка экспорта: ' + (e.message || e), { type: 'warn' });
    }
  }

  function zipFiles(files) {
    const chunks = [];
    const central = [];
    let offset = 0;
    const enc = new TextEncoder();
    const table = (() => {
      const t = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        t[n] = c >>> 0;
      }
      return t;
    })();
    function crc32(buf) {
      let c = 0xFFFFFFFF;
      const b = new Uint8Array(buf);
      for (let i = 0; i < b.length; i++) c = table[(c ^ b[i]) & 0xFF] ^ (c >>> 8);
      return (c ^ 0xFFFFFFFF) >>> 0;
    }
    const u16 = v => new Uint8Array([v & 255, (v >> 8) & 255]);
    const u32 = v => new Uint8Array([v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255]);
    const cat = arrs => { const len = arrs.reduce((s, a) => s + a.length, 0); const out = new Uint8Array(len); let o = 0; for (const a of arrs) { out.set(a, o); o += a.length; } return out; };
    const dosTime = (() => {
      const d = new Date();
      return { time: u16((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)), date: u16(((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) };
    })();

    for (const f of files) {
      const nameBytes = enc.encode(f.name);
      const crc = crc32(f.data);
      const size = f.data.byteLength;
      const head = cat([u32(0x04034b50), u16(20), u16(0), u16(0), dosTime.time, dosTime.date, u32(crc), u32(size), u32(size), u16(nameBytes.length), u16(0), nameBytes]);
      chunks.push(head, new Uint8Array(f.data));
      central.push({ nameBytes, crc, size, offset });
      offset += head.length + size;
    }
    const cdStart = offset;
    const cdParts = [];
    for (const cFile of central) {
      cdParts.push(cat([u32(0x02014b50), u16(20), u16(20), u16(0), u16(0), dosTime.time, dosTime.date, u32(cFile.crc), u32(cFile.size), u32(cFile.size), u16(cFile.nameBytes.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(cFile.offset), cFile.nameBytes]));
    }
    const cd = cat(cdParts);
    const eocd = cat([u32(0x06054b50), u16(0), u16(0), u16(central.length), u16(central.length), u32(cd.length), u32(cdStart), u16(0)]);
    const all = cat(chunks.concat([cd, eocd]));
    return new Blob([all.buffer], { type: 'application/zip' });
  }

  return { render, entryCard, exportZip };
})();
