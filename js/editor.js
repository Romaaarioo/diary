// ============================================================
//  Редактор записи: заголовок, дата, текст, оценка, теги,
//  фото/видео (нативный пикер iOS), запись аудио
// ============================================================
'use strict';

const Editor = (() => {
  let state = null;   // текущий черновик
  let ui = null;      // ссылки на элементы шторки
  let recCtrl = null; // управление записью аудио
  let recTimerEl = null;

  function open(opts) {
    opts = opts || {};
    const entry = opts.entryId ? Store.byIdGet(opts.entryId) : null;
    if (recCtrl) { recCtrl.cancel(); recCtrl = null; }

    state = {
      isNew: !entry,
      original: entry ? JSON.parse(JSON.stringify(entry)) : null,
      id: entry ? entry.id : U.uid('e'),
      day: entry ? entry.day : (opts.day || U.today()),
      title: entry ? (entry.title || '') : '',
      text: entry ? (entry.text || '') : '',
      rating: entry ? (entry.rating || 0) : 0,
      tags: entry ? (entry.tags || []).slice() : [],
      fav: entry ? !!entry.fav : false,
      media: entry ? (entry.media || []).map(m => Object.assign({}, m)) : [],
      createdAt: entry ? entry.createdAt : Date.now(),
      recording: false
    };

    const s = UI.sheet(
      '<div class="ed">' +
      UI.sheetHeader(state.isNew ? 'Новая запись' : 'Редактирование',
        '<button class="icon-btn ed-fav' + (state.fav ? ' on' : '') + '" id="ed-fav" title="В избранное">' + U.icon('star', 20) + '</button>' +
        '<button class="icon-btn" id="ed-close" title="Закрыть">' + U.icon('close', 20) + '</button>') +
      '<div class="ed-scroll">' +
      '<div class="ed-date">' + U.icon('calendar', 16) + '<input type="date" id="ed-day" value="' + U.esc(state.day) + '"></div>' +
      '<input id="ed-title" class="ed-title" type="text" placeholder="Заголовок" maxlength="200" value="' + U.esc(state.title) + '" autocomplete="off">' +
      '<textarea id="ed-text" class="ed-text" placeholder="Как прошёл день?…" rows="3"></textarea>' +
      '<div class="ed-media" id="ed-media"></div>' +
      '<div class="ed-actions-row">' +
      '<button class="chip-btn" id="ed-photo">' + U.icon('photo', 17) + '<span>Фото</span></button>' +
      '<button class="chip-btn" id="ed-video">' + U.icon('video', 17) + '<span>Видео</span></button>' +
      '<button class="chip-btn" id="ed-rec">' + U.icon('mic', 17) + '<span>Аудио</span></button>' +
      '</div>' +
      '<div class="ed-rating-row"><span class="ed-rating-label">Оценка дня</span><div class="ed-stars" id="ed-stars"></div></div>' +
      '<div class="ed-tags-row"><div class="ed-tags" id="ed-tags"></div>' +
      '<input id="ed-tag-input" type="text" placeholder="Тег…" autocomplete="off" list="tag-list">' +
      '<datalist id="tag-list">' + Store.tagsList().map(t => '<option value="' + U.esc(t) + '">').join('') + '</datalist></div>' +
      '</div>' +
      '<div class="ed-foot">' +
      (state.isNew ? '' : '<button class="btn btn-ghost btn-danger-txt" id="ed-del">' + U.icon('trash', 17) + '<span>Удалить</span></button>') +
      '<button class="btn btn-primary" id="ed-save">Сохранить</button>' +
      '</div>' +
      '</div>',
      { cls: 'sheet-editor', onClose: () => { if (recCtrl) { recCtrl.cancel(); recCtrl = null; } } }
    );

    ui = {
      sheet: s,
      title: s.root.querySelector('#ed-title'),
      text: s.root.querySelector('#ed-text'),
      day: s.root.querySelector('#ed-day'),
      media: s.root.querySelector('#ed-media'),
      stars: s.root.querySelector('#ed-stars'),
      tags: s.root.querySelector('#ed-tags'),
      tagInput: s.root.querySelector('#ed-tag-input'),
      favBtn: s.root.querySelector('#ed-fav')
    };

    ui.text.value = state.text;
    autoGrow();
    renderMedia(); renderStars(); renderTags();

    // ---------- события ----------
    s.root.querySelector('#ed-close').onclick = () => maybeClose();
    ui.favBtn.onclick = () => { state.fav = !state.fav; ui.favBtn.classList.toggle('on', state.fav); U.haptic(); };
    ui.title.addEventListener('input', () => { state.title = ui.title.value; });
    ui.text.addEventListener('input', () => { state.text = ui.text.value; autoGrow(); });
    ui.day.addEventListener('change', () => { if (ui.day.value) state.day = ui.day.value; });
    s.root.querySelector('#ed-photo').onclick = () => pickAndPrepare('image/*');
    s.root.querySelector('#ed-video').onclick = () => pickAndPrepare('video/*');
    s.root.querySelector('#ed-rec').onclick = toggleRecording;
    s.root.querySelector('#ed-save').onclick = save;
    const delBtn = s.root.querySelector('#ed-del');
    if (delBtn) delBtn.onclick = doDelete;

    // звёзды
    ui.stars.addEventListener('click', (e) => {
      const st = e.target.closest('.star-btn');
      if (!st) return;
      const i = Number(st.dataset.i);
      state.rating = state.rating === i ? 0 : i;
      U.haptic();
      renderStars();
    });

    // теги
    ui.tagInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ',') {
        e.preventDefault();
        addTag(ui.tagInput.value);
      }
    });
    ui.tagInput.addEventListener('blur', () => addTag(ui.tagInput.value));
    ui.tags.addEventListener('click', (e) => {
      const x = e.target.closest('.tag-x');
      if (!x) return;
      state.tags = state.tags.filter(t => t !== x.dataset.t);
      renderTags();
    });

    setTimeout(() => { if (state.isNew) ui.title.focus(); }, 350);

    function autoGrow() {
      ui.text.style.height = 'auto';
      ui.text.style.height = Math.min(ui.text.scrollHeight, 320) + 'px';
    }
  }

  // ---------- медиа ----------
  async function pickAndPrepare(accept) {
    const files = await Media.pick(accept, true);
    for (const f of files) {
      const type = Media.typeOf(f);
      if (!type) continue;
      if (f.size > Media.MAX_SYNC_SIZE) {
        UI.toast('Файл больше 100 МБ — GitHub не примет. Выберите видео поменьше', { type: 'warn' });
        continue;
      }
      UI.toast('Обрабатываю «' + f.name + '»…', { ms: 1500 });
      let prep;
      if (type === 'image') prep = await Media.prepareImage(f);
      else if (type === 'video') prep = await Media.prepareVideo(f);
      else continue;
      const m = {
        id: U.uid('m'),
        type,
        name: (f.name || '').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) || type + '-' + Date.now(),
        size: prep.blob.size,
        mime: prep.blob.type || f.type || (type === 'image' ? 'image/jpeg' : 'video/mp4'),
        ext: Media.extFor(type, prep.blob.type || f.type, f.name),
        duration: prep.duration || undefined,
        thumb: state.media.length === 0 ? (prep.thumb || undefined) : undefined
      };
      await Media.saveBlob(m.id, prep.blob);
      state.media.push(m);
      renderMedia();
    }
  }

  async function toggleRecording() {
    if (state.recording) {
      state.recording = false;
      const res = recCtrl ? await recCtrl.stop() : null;
      recCtrl = null;
      if (res && res.blob && res.blob.size) {
        const m = {
          id: U.uid('m'),
          type: 'audio',
          name: 'Аудио ' + new Date().toLocaleString('ru-RU'),
          size: res.blob.size,
          mime: res.blob.type || 'audio/mp4',
          ext: Media.extFor('audio', res.blob.type, ''),
          duration: res.duration
        };
        await Media.saveBlob(m.id, res.blob);
        state.media.push(m);
        renderMedia();
      }
      return;
    }
    try {
      recCtrl = await Media.startRecording(sec => {
        if (recTimerEl) recTimerEl.textContent = U.fmtDur(sec);
      });
      state.recording = true;
      U.haptic(20);
      renderMedia();
    } catch (e) {
      UI.toast('Нет доступа к микрофону. Разрешите запись в настройках Safari', { type: 'warn' });
    }
  }

  function renderMedia() {
    if (!ui) return;
    ui.media.innerHTML = '';
    // рекордер-пилюля
    if (state.recording) {
      const pill = U.el('<div class="rec-pill"><span class="rec-dot"></span><span class="rec-timer" >0:00</span><span class="rec-hint">идёт запись…</span></div>');
      recTimerEl = pill.querySelector('.rec-timer');
      ui.media.appendChild(pill);
    }
    state.media.forEach((m, idx) => {
      let node;
      if (m.type === 'audio') {
        node = U.el('<div class="m-audio" data-idx="' + idx + '">' +
          '<button class="m-play" data-play="' + idx + '">' + U.icon('play', 16) + '</button>' +
          '<span class="m-audio-name">Аудио</span><span class="m-dur">' + (m.duration ? U.fmtDur(m.duration) : '') + '</span>' +
          '<button class="m-x" data-del="' + idx + '">' + U.icon('close', 13) + '</button></div>');
      } else {
        const badge = m.type === 'video' ? '<span class="m-play-badge">' + U.icon('play', 15) + '</span>' : '';
        node = U.el('<div class="m-thumb' + (m.type === 'video' ? ' is-video' : '') + '" data-idx="' + idx + '">' +
          '<div class="m-thumb-img" data-thumb="' + idx + '">' + (m.type === 'video' ? U.icon('video', 22) : U.icon('photo', 22)) + '</div>' +
          badge +
          '<button class="m-x" data-del="' + idx + '">' + U.icon('close', 13) + '</button></div>');
      }
      ui.media.appendChild(node);
      if (m.type !== 'audio') fillThumb(node.querySelector('[data-thumb]'), m);
    });
    ui.media.querySelectorAll('[data-del]').forEach(b => {
      b.onclick = (e) => {
        e.stopPropagation();
        const i = Number(b.dataset.del);
        state.media.splice(i, 1);
        if (state.media.length && state.media[0] && !state.media[0].thumb) {
          // переносим обложку на первый элемент при удалении
          Media.cachedThumb(state.media[0]).then(t => {
            if (t) { state.media[0].thumb = t; renderMedia(); }
          });
        }
        renderMedia();
      };
    });
    ui.media.querySelectorAll('[data-play]').forEach(b => {
      b.onclick = (e) => { e.stopPropagation(); UI.viewer(state.media[Number(b.dataset.play)]); };
    });
    ui.media.querySelectorAll('.m-thumb').forEach(n => {
      n.addEventListener('click', (e) => {
        if (e.target.closest('.m-x')) return;
        UI.viewer(state.media[Number(n.dataset.idx)]);
      });
    });
  }

  async function fillThumb(holder, m) {
    if (m.thumb) {
      holder.innerHTML = '<img src="' + m.thumb + '" alt="">';
      return;
    }
    const t = await Media.cachedThumb(m);
    if (t && holder.isConnected) holder.innerHTML = '<img src="' + t + '" alt="">';
  }

  // ---------- звёзды ----------
  function renderStars() {
    let html = '';
    for (let i = 1; i <= 5; i++) {
      html += '<button class="star-btn' + (i <= state.rating ? ' on' : '') + '" data-i="' + i + '">' + U.icon('star', 30) + '</button>';
    }
    ui.stars.innerHTML = html;
  }

  // ---------- теги ----------
  function addTag(raw) {
    const t = String(raw || '').trim().toLowerCase().replace(/^#/, '').replace(/\s+/g, '-');
    if (!t) { if (ui.tagInput.value) ui.tagInput.value = ''; return; }
    if (!state.tags.includes(t) && state.tags.length < 12) {
      state.tags.push(t);
      U.haptic();
    }
    ui.tagInput.value = '';
    renderTags();
  }

  function renderTags() {
    ui.tags.innerHTML = state.tags.map(t =>
      '<span class="tag-chip">' + U.esc(t) + '<button class="tag-x" data-t="' + U.esc(t) + '">' + U.icon('close', 11) + '</button></span>').join('');
  }

  // ---------- сохранение / удаление ----------
  function hasChanges() {
    if (state.isNew) return !!(state.title.trim() || state.text.trim() || state.media.length || state.rating);
    const o = state.original;
    return o.title !== state.title || o.text !== state.text || o.rating !== state.rating ||
      o.fav !== state.fav || o.day !== state.day ||
      JSON.stringify(o.tags || []) !== JSON.stringify(state.tags) ||
      JSON.stringify((o.media || []).map(m => m.id)) !== JSON.stringify(state.media.map(m => m.id));
  }

  function maybeClose() {
    if (!hasChanges()) { ui.sheet.close(); return; }
    UI.confirm('Закрыть без сохранения?', 'Изменения не сохранятся', { okText: 'Закрыть', danger: true })
      .then(yes => { if (yes) ui.sheet.close(); });
  }

  async function save() {
    if (!state.title.trim() && !state.text.trim() && !state.media.length) {
      UI.toast('Запишите что-нибудь: текст, фото или аудио', { type: 'warn' });
      return;
    }
    const entry = {
      id: state.id,
      day: state.day,
      title: state.title.trim(),
      text: state.text.replace(/\r\n/g, '\n'),
      rating: state.rating,
      tags: state.tags.slice(),
      fav: state.fav,
      media: state.media.map(m => Object.assign({}, m)),
      createdAt: state.createdAt,
      updatedAt: Date.now()
    };
    if (state.original) entry.createdAt = state.original.createdAt || entry.createdAt;
    await Store.putEntry(entry);

    if (recCtrl) { recCtrl.cancel(); recCtrl = null; }
    ui.sheet.close(true);
    App.rerender();
    UI.toast(state.isNew ? 'Записано ✓' : 'Сохранено ✓');
    scheduleSync();
  }

  async function doDelete() {
    const ok = await UI.confirm('Удалить запись?', 'Восстановить будет нельзя', { okText: 'Удалить', danger: true });
    if (!ok) return;
    await Store.softDelete(state.id);
    ui.sheet.close(true);
    App.rerender();
    UI.toast('Запись удалена');
    scheduleSync();
  }

  function scheduleSync() {
    if (Store.settings.sync && Store.settings.sync.token) {
      setTimeout(() => Sync.syncNow(true), 3000);
    }
  }

  return { open };
})();
