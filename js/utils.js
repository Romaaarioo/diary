// ============================================================
//  Утилиты: DOM, даты, форматирование, base64, hash, иконки
// ============================================================
'use strict';

const U = (() => {

  // ---------- DOM ----------
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function el(html) {
    const t = document.createElement('template');
    t.innerHTML = html.trim();
    return t.content.firstElementChild;
  }

  // ---------- id / random ----------
  function uid(prefix) {
    let s = '';
    if (crypto.randomUUID) return prefix + '_' + crypto.randomUUID();
    for (let i = 0; i < 4; i++) s += Math.random().toString(36).slice(2, 10);
    return prefix + '_' + s;
  }

  // ---------- даты ----------
  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  // 'YYYY-MM-DD' в локальном времени (без UTC-сдвигов)
  function dayKey(d) {
    d = d || new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function today() { return dayKey(new Date()); }

  function dayFromKey(key) {
    const [y, m, d] = String(key).split('-').map(Number);
    return new Date(y, (m || 1) - 1, d || 1);
  }

  function addDays(key, n) {
    const d = dayFromKey(key);
    d.setDate(d.getDate() + n);
    return dayKey(d);
  }

  const MONTHS = ['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря'];
  const MONTHS_NOM = ['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];
  const WD = ['вс','пн','вт','ср','чт','пт','сб'];

  // «Сегодня» / «Вчера» / «30 ноября, пн» / «12 марта 2024, ср»
  function fmtDay(key) {
    const t = today();
    if (key === t) return 'Сегодня';
    if (key === addDays(t, -1)) return 'Вчера';
    if (key === addDays(t, 1)) return 'Завтра';
    const d = dayFromKey(key);
    const y = d.getFullYear();
    const base = d.getDate() + ' ' + MONTHS[d.getMonth()];
    return y !== new Date().getFullYear() ? base + ' ' + y + ', ' + WD[d.getDay()] : base + ', ' + WD[d.getDay()];
  }

  // «30 ноября 2026»
  function fmtDayLong(key) {
    const d = dayFromKey(key);
    return d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear();
  }

  function fmtTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function fmtDateTime(ts) {
    if (!ts) return '';
    return fmtDay(dayKey(new Date(ts))) + ', ' + fmtTime(ts);
  }

  function monthName(idx) { return MONTHS_NOM[idx]; }

  // ---------- размеры ----------
  function fmtSize(bytes) {
    if (bytes == null) return '';
    if (bytes < 1024) return bytes + ' Б';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(bytes < 10240 ? 1 : 0) + ' КБ';
    return (bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0) + ' МБ';
  }

  function fmtDur(sec) {
    if (sec == null || isNaN(sec)) return '';
    sec = Math.round(sec);
    const m = Math.floor(sec / 60), s = sec % 60;
    return m + ':' + pad2(s);
  }

  // ---------- misc ----------
  function debounce(fn, ms) {
    let t = null;
    return function () {
      clearTimeout(t);
      const args = arguments, self = this;
      t = setTimeout(() => fn.apply(self, args), ms);
    };
  }

  function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }

  function plural(n, one, few, many) {
    const m10 = n % 10, m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return one;
    if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 > 20)) return few;
    return many;
  }

  // ---------- base64 ----------
  // Blob → base64 (без data:-префикса)
  function blobToB64(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onerror = () => reject(new Error('Не удалось прочитать файл'));
      r.onload = () => {
        const s = String(r.result);
        resolve(s.slice(s.indexOf(',') + 1));
      };
      r.readAsDataURL(blob);
    });
  }

  function b64ToBytes(b64) {
    const bin = atob(b64);
    const len = bin.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  async function sha256Hex(str) {
    const data = new TextEncoder().encode(str);
    const digest = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
  }

  // ---------- иконки (инлайн-SVG, stroke = currentColor) ----------
  const P = {
    plus: '<path d="M12 5v14M5 12h14"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20.5 20.5L16.7 16.7"/>',
    cloud: '<path d="M6.5 19a4.5 4.5 0 1 1 .7-8.95A6 6 0 0 1 18.8 12 3.75 3.75 0 0 1 17.75 19z"/>',
    star: '<path d="M12 3.3l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.5l5.9-.8z"/>',
    book: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15.5H6.5A2.5 2.5 0 0 0 4 21z"/><path d="M4 18.5V21M20 18.5H6.5A2.5 2.5 0 0 0 4 21M8.5 7.5h7M8.5 11h5"/>',
    journal: '<path d="M6 4.5A1.5 1.5 0 0 1 7.5 3H19a1 1 0 0 1 1 1v13.5a1 1 0 0 1-1 1H7.5A1.5 1.5 0 0 0 6 20z"/><path d="M6 20a1.5 1.5 0 0 1 1.5-1.5H20"/><path d="M9.5 7.5h7M9.5 11h4.5"/>',
    stats: '<path d="M4 20V10M10 20V4M16 20v-7M21 20H3"/>',
    gear: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1.5 14h5M9.5 8h5M17.5 16h5"/>',
    mic: '<rect x="9" y="2.5" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7"/>',
    photo: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="9.5" r="1.6"/><path d="M4.5 17.5l4.7-4.7a1.5 1.5 0 0 1 2.1 0l3.2 3.2 1.9-1.9a1.5 1.5 0 0 1 2.1 0l3 3"/>',
    video: '<rect x="2.5" y="5" width="14" height="14" rx="3"/><path d="M16.5 10.5l4.2-2.4a.7.7 0 0 1 1.05.6v6.6a.7.7 0 0 1-1.05.6l-4.2-2.4"/>',
    play: '<path d="M8 5.5v13l11-6.5z" fill="currentColor" stroke="none"/>',
    pause: '<rect x="7" y="5" width="3.6" height="14" rx="1.2" fill="currentColor" stroke="none"/><rect x="13.4" y="5" width="3.6" height="14" rx="1.2" fill="currentColor" stroke="none"/>',
    trash: '<path d="M4 6.5h16M9.5 6.5V4.8a1.3 1.3 0 0 1 1.3-1.3h2.4a1.3 1.3 0 0 1 1.3 1.3v1.7M6 6.5l.8 12.2a2 2 0 0 0 2 1.8h6.4a2 2 0 0 0 2-1.8L18 6.5M10 10.5v6M14 10.5v6"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    check: '<path d="M4.5 12.5l5 5 10-11"/>',
    lock: '<rect x="5" y="10.5" width="14" height="10" rx="3"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5M12 14.5v2.5"/>',
    calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
    tag: '<path d="M3.5 11.2V5a1.5 1.5 0 0 1 1.5-1.5h6.2a2 2 0 0 1 1.4.6l7.3 7.3a2 2 0 0 1 0 2.8l-5.6 5.6a2 2 0 0 1-2.8 0l-7.3-7.3a2 2 0 0 1-.7-1.3z"/><circle cx="8" cy="8" r="1.4"/>',
    download: '<path d="M12 3.5v11M7.5 10.5l4.5 4.5 4.5-4.5M4 20.5h16"/>',
    chev: '<path d="M9 6l6 6-6 6"/>',
    back: '<path d="M15 6l-6 6 6 6"/>',
    sync: '<path d="M20 11.5A8 8 0 0 0 5.6 7.1L4 9M4 12.5A8 8 0 0 0 18.4 17l1.6-1.9M4 4.5V9h4.5M20 19.5V15h-4.5"/>',
    key: '<circle cx="8" cy="14.5" r="4.5"/><path d="M11.2 11.3L20 2.5M16 6.5l2.8 2.8M13.5 9l2.8 2.8"/>',
    moon: '<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5z"/>',
    sun: '<circle cx="12" cy="12" r="4.5"/><path d="M12 2.5v2M12 19.5v2M4.8 4.8l1.4 1.4M17.8 17.8l1.4 1.4M2.5 12h2M19.5 12h2M4.8 19.2l1.4-1.4M17.8 6.2l1.4-1.4"/>',
    dot: '<circle cx="12" cy="12" r="5" fill="currentColor" stroke="none"/>',
    bell: '<path d="M6 10a6 6 0 0 1 12 0c0 4 1.5 5.5 2 6H4c.5-.5 2-2 2-6zM10 19a2.2 2.2 0 0 0 4 0"/>',
    eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
    pin: '<rect x="5" y="10.5" width="14" height="10" rx="3"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',
    audio: '<path d="M4 10v4M8 7v10M12 4v16M16 7.5v9M20 10v4"/>',
    doc: '<path d="M6 3.5h8L19 8.5V20a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1z"/><path d="M13.5 3.5V9H19M9 12.5h6M9 16h6"/>'
  };

  function icon(name, size, cls) {
    size = size || 22;
    return '<svg class="ic ' + (cls || '') + '" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (P[name] || '') + '</svg>';
  }

  // ---------- звёзды ----------
  function starsSVG(n, total, size) {
    total = total || 5;
    size = size || 15;
    let out = '<span class="stars" style="--sz:' + size + 'px">';
    for (let i = 1; i <= total; i++) {
      out += '<svg width="' + size + '" height="' + size + '" viewBox="0 0 24 24" class="star' + (i <= n ? ' on' : '') + '" fill="' + (i <= n ? 'currentColor' : 'none') + '" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M12 3.3l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.5l5.9-.8z"/></svg>';
    }
    return out + '</span>';
  }

  function haptic(ms) {
    try { if (navigator.vibrate) navigator.vibrate(ms || 8); } catch (e) { /* нет вибрации — не страшно */ }
  }

  return {
    $, $$, esc, el, uid, dayKey, today, dayFromKey, addDays,
    fmtDay, fmtDayLong, fmtTime, fmtDateTime, monthName, fmtSize, fmtDur,
    debounce, clamp, plural, blobToB64, b64ToBytes, sha256Hex,
    icon, starsSVG, haptic, pad2
  };
})();
