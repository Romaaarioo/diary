// ============================================================
//  UI: тосты, шторки (bottom sheet), диалоги, переключатели
// ============================================================
'use strict';

const UI = (() => {
  let sheetStack = [];

  // ---------- тосты ----------
  function toast(msg, opts) {
    opts = opts || {};
    const root = U.$('#toast-root');
    if (!root) return;
    const t = U.el('<div class="toast ' + (opts.type || '') + '">' + U.esc(msg) + '</div>');
    root.appendChild(t);
    requestAnimationFrame(() => t.classList.add('show'));
    setTimeout(() => {
      t.classList.remove('show');
      setTimeout(() => t.remove(), 320);
    }, opts.ms || 3200);
  }

  // ---------- шторка (на ПК — центрированное окно) ----------
  function sheet(html, opts) {
    opts = opts || {};
    const root = U.$('#modal-root');
    const wrap = U.el(
      '<div class="sheet-wrap' + (opts.cls ? ' ' + opts.cls : '') + '">' +
      '<div class="sheet-backdrop"></div>' +
      '<div class="sheet" role="dialog" aria-modal="true">' +
      (opts.plain ? '' : '<div class="sheet-grab"></div>') +
      '<div class="sheet-body">' + html + '</div>' +
      '</div></div>'
    );
    root.appendChild(wrap);
    sheetStack.push(wrap);
    requestAnimationFrame(() => wrap.classList.add('open'));

    const close = (skipAnim) => {
      const i = sheetStack.indexOf(wrap);
      if (i >= 0) sheetStack.splice(i, 1);
      if (skipAnim) { wrap.remove(); if (opts.onClose) opts.onClose(); return; }
      wrap.classList.remove('open');
      setTimeout(() => { wrap.remove(); if (opts.onClose) opts.onClose(); }, 280);
    };
    wrap._close = close;
    wrap.querySelector('.sheet-backdrop').addEventListener('click', () => close());
    return { root: wrap, close, body: wrap.querySelector('.sheet-body') };
  }

  function closeAllSheets() {
    while (sheetStack.length) sheetStack.pop()._close(true);
  }

  // ---------- диалог подтверждения ----------
  function confirm(title, text, opts) {
    opts = opts || {};
    return new Promise((resolve) => {
      const s = sheet(
        '<div class="dlg">' +
        '<div class="dlg-title">' + U.esc(title) + '</div>' +
        (text ? '<div class="dlg-text">' + U.esc(text) + '</div>' : '') +
        '<div class="dlg-actions">' +
        '<button class="btn btn-ghost" data-x="no">' + U.esc(opts.cancelText || 'Отмена') + '</button>' +
        '<button class="btn ' + (opts.danger ? 'btn-danger' : 'btn-primary') + '" data-x="yes">' + U.esc(opts.okText || 'Хорошо') + '</button>' +
        '</div></div>',
        { cls: 'sheet-dialog', onClose: () => resolve(false) }
      );
      s.root.querySelector('[data-x="no"]').onclick = () => s.close();
      s.root.querySelector('[data-x="yes"]').onclick = () => { resolve(true); s.close(); };
    });
  }

  // ---------- iOS-переключатель ----------
  function toggle(id, checked) {
    return '<label class="switch"><input type="checkbox" id="' + id + '"' + (checked ? ' checked' : '') + '><span class="slider"></span></label>';
  }

  // ---------- шапка шторки ----------
  function sheetHeader(title, right) {
    return '<div class="sheet-head"><div class="sheet-title">' + U.esc(title) + '</div>' +
      '<div class="sheet-head-r">' + (right || '') + '</div></div>';
  }

  // ---------- просмотр медиа ----------
  let activeAudio = null;
  function stopAudio() {
    if (activeAudio) { try { activeAudio.pause(); } catch (e) { /* ничего */ } activeAudio = null; }
  }

  async function viewer(m) {
    if (!m) return;
    stopAudio();
    if (m.type === 'image') {
      const blob = await Media.ensureBlob(m);
      if (!blob) { toast('Файл ещё не скачался — подождите синхронизацию', { type: 'warn' }); return; }
      const url = URL.createObjectURL(blob);
      const s = sheet('<div class="viewer viewer-img"><img src="' + url + '" alt=""></div>', {
        cls: 'sheet-viewer',
        onClose: () => URL.revokeObjectURL(url)
      });
      s.root.querySelector('.sheet').addEventListener('click', () => s.close());
      return;
    }
    if (m.type === 'video') {
      const blob = await Media.ensureBlob(m);
      if (!blob) { toast('Видео ещё не скачалось — подождите синхронизацию', { type: 'warn' }); return; }
      const url = URL.createObjectURL(blob);
      const s = sheet(
        '<div class="viewer">' +
        '<video controls autoplay playsinline src="' + url + '"></video>' +
        '<div class="viewer-cap">' + U.esc(m.name || 'Видео') + ' · ' + U.fmtSize(m.size) + '</div></div>', {
        cls: 'sheet-viewer',
        onClose: () => { const v = s.root.querySelector('video'); if (v) v.pause(); URL.revokeObjectURL(url); }
      });
      return;
    }
    if (m.type === 'audio') {
      const blob = await Media.ensureBlob(m);
      if (!blob) { toast('Запись ещё не скачалась — подождите синхронизацию', { type: 'warn' }); return; }
      const url = URL.createObjectURL(blob);
      const s = sheet(
        '<div class="viewer viewer-audio">' +
        '<div class="ap">' +
        '<button class="ap-btn" id="ap-toggle">' + U.icon('play', 26) + '</button>' +
        '<div class="ap-body"><div class="ap-title">' + U.esc(m.name || 'Аудиозапись') + '</div>' +
        '<div class="ap-bar"><div class="ap-fill" id="ap-fill"></div></div>' +
        '<div class="ap-time"><span id="ap-cur">0:00</span><span id="ap-dur">' + (m.duration ? U.fmtDur(m.duration) : '–:––') + '</span></div>' +
        '</div></div></div>', {
        cls: 'sheet-audio',
        onClose: () => { stopAudio(); URL.revokeObjectURL(url); }
      });
      const a = new Audio(url);
      activeAudio = a;
      const btn = s.root.querySelector('#ap-toggle');
      const fill = s.root.querySelector('#ap-fill');
      const cur = s.root.querySelector('#ap-cur');
      const dur = s.root.querySelector('#ap-dur');
      btn.onclick = () => {
        if (a.paused) { a.play(); } else { a.pause(); }
      };
      a.onplay = () => { btn.innerHTML = U.icon('pause', 26); };
      a.onpause = () => { btn.innerHTML = U.icon('play', 26); };
      a.ontimeupdate = () => {
        if (a.duration) fill.style.width = (a.currentTime / a.duration * 100) + '%';
        cur.textContent = U.fmtDur(a.currentTime);
      };
      a.onloadedmetadata = () => { if (isFinite(a.duration)) dur.textContent = U.fmtDur(a.duration); };
      a.play().catch(() => { /* пользователь нажмёт сам */ });
      return;
    }
  }

  return { toast, sheet, closeAllSheets, confirm, toggle, sheetHeader, viewer, stopAudio };
})();
