// ============================================================
//  Код-блокировка: экран с кодом при открытии и после паузы
// ============================================================
'use strict';

const Lock = (() => {
  const HIDE_AFTER_MIN = 3; // блокируем заново после 3 минут в фоне
  let hiddenAt = 0;
  let unlocked = false;
  let overlayEl = null;

  function enabled() { return !!Store.settings.pinHash; }

  function init() {
    if (enabled() && !unlocked) show();
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        hiddenAt = Date.now();
      } else if (enabled() && unlocked && hiddenAt && Date.now() - hiddenAt > HIDE_AFTER_MIN * 60 * 1000) {
        show();
      }
    });
  }

  function show() {
    if (overlayEl) return;
    unlocked = false;
    const pinLen = Store.settings.pinLen || 4;
    overlayEl = U.el(
      '<div class="lock">' +
      '<div class="lock-ic">' + U.icon('lock', 30) + '</div>' +
      '<div class="lock-t">Введите код</div>' +
      '<div class="lock-dots" id="lock-dots"></div>' +
      '<div class="lock-err" id="lock-err"></div>' +
      '<div class="lock-pad" id="lock-pad"></div>' +
      '</div>');
    document.body.appendChild(overlayEl);
    const dots = overlayEl.querySelector('#lock-dots');
    const err = overlayEl.querySelector('#lock-err');
    const pad = overlayEl.querySelector('#lock-pad');
    let code = '';

    for (let i = 1; i <= 9; i++) pad.appendChild(key(String(i)));
    pad.appendChild(key(''));
    pad.appendChild(key('0'));
    pad.appendChild(key('del', '⌫'));

    function key(v, label) {
      const b = U.el('<button class="lock-key">' + (label || v) + '</button>');
      if (!v) { b.disabled = true; b.classList.add('ghost'); }
      b.onclick = () => {
        U.haptic(6);
        if (v === 'del') code = code.slice(0, -1);
        else if (code.length < pinLen) code += v;
        renderDots();
        if (code.length >= pinLen) check();
      };
      return b;
    }

    function renderDots() {
      let h = '';
      for (let i = 0; i < pinLen; i++) h += '<span class="' + (i < code.length ? 'on' : '') + '"></span>';
      dots.innerHTML = h;
    }
    renderDots();

    let checking = false;
    async function check() {
      if (checking) return;
      checking = true;
      const hash = await U.sha256Hex(Store.settings.pinSalt + code);
      if (hash === Store.settings.pinHash) {
        unlocked = true;
        overlayEl.classList.add('out');
        setTimeout(() => { overlayEl.remove(); overlayEl = null; }, 240);
      } else {
        err.textContent = 'Неверный код';
        code = '';
        renderDots();
        setTimeout(() => { err.textContent = ''; }, 1600);
      }
      checking = false;
    }
  }

  return { init, enabled };
})();
