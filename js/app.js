// ============================================================
//  Приложение: загрузка, навигация, тема, статус синхронизации
// ============================================================
'use strict';

const App = (() => {
  const version = '1.0.0';
  let view = 'journal';
  const VIEWS = [
    { id: 'journal', icon: 'journal', label: 'Лента' },
    { id: 'search', icon: 'search', label: 'Поиск' },
    { id: 'stats', icon: 'stats', label: 'Статистика' },
    { id: 'settings', icon: 'gear', label: 'Настройки' }
  ];

  function boot() {
    applyTheme();
    PWA.init();
    document.documentElement.classList.add('boot');

    DB.open().then(async () => {
      await Store.init();
      // видимость хранилища для iOS (данные не чистятся в установленном PWA)
      if (navigator.storage && navigator.storage.persist) {
        navigator.storage.persist().catch(() => {});
      }

      renderChrome();
      go(location.hash ? (location.hash.slice(1) || 'journal') : 'journal', true);

      Sync.setOnStatus(refreshSyncDot);
      refreshSyncDot(Sync.statusInfo());
      Sync.startAuto();

      Lock.init();
      wireViewport();

      Store.settings.firstRun = false;
      Store.saveSettings();
    }).catch(err => {
      document.body.innerHTML = '<div style="font:16px -apple-system,sans-serif;padding:40px;text-align:center">Не удалось открыть базу данных: ' + U.esc(err.message || err) + '</div>';
    });
  }

  // ---------- каркас: топбар, таббар, FAB ----------
  function renderChrome() {
    const topbar = U.$('#topbar');
    topbar.innerHTML =
      '<div class="tb-side"></div>' +
      '<div class="tb-title" id="tb-title">Дневник</div>' +
      '<div class="tb-side tb-right">' +
      '<button class="icon-btn" id="tb-sync" title="Синхронизация">' + U.icon('cloud', 21) + '<span class="sync-dot" id="sync-dot"></span></button>' +
      '<button class="icon-btn" id="tb-new" title="Новая запись">' + U.icon('plus', 21) + '</button>' +
      '</div>';
    U.$('#tb-new').onclick = () => Editor.open({});
    U.$('#tb-sync').onclick = () => Sync.syncNow(false);

    const tabs = U.$('#tabbar');
    tabs.innerHTML = VIEWS.map(v =>
      '<button class="tab" data-view="' + v.id + '">' + U.icon(v.icon, 22) + '<span>' + v.label + '</span></button>').join('');
    tabs.addEventListener('click', (e) => {
      const b = e.target.closest('.tab');
      if (b) go(b.dataset.view);
    });

    const fab = U.$('#fab');
    fab.innerHTML = U.icon('plus', 26);
    fab.onclick = () => Editor.open({});
  }

  function go(v, silent) {
    if (!VIEWS.some(x => x.id === v)) v = 'journal';
    view = v;
    location.hash = v;
    U.$$('#tabbar .tab').forEach(b => b.classList.toggle('on', b.dataset.view === v));
    const titles = { journal: 'Дневник', search: 'Поиск', stats: 'Статистика', settings: 'Настройки' };
    U.$('#tb-title').textContent = titles[v];
    const c = U.$('#content');
    c.scrollTop = 0;
    Views.render(v);
    if (!silent) U.haptic();
  }

  function rerender() { Views.render(view); }

  // ---------- тема ----------
  function applyTheme() {
    const t = Store.settings.theme || 'auto';
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const set = () => {
      const dark = t === 'dark' || (t === 'auto' && mq.matches);
      document.documentElement.dataset.theme = dark ? 'dark' : 'light';
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.content = dark ? '#000000' : '#F2F2F7';
    };
    set();
    mq.removeEventListener('change', set);
    mq.addEventListener('change', set);
    window._applyTheme = set;
  }

  // ---------- индикатор синхронизации ----------
  function refreshSyncDot(info) {
    const dot = U.$('#sync-dot');
    if (!dot) return;
    dot.className = 'sync-dot show-' + (
      !info.configured ? 'grey' :
      info.state === 'error' ? 'red' :
      info.state === 'syncing' ? 'amber' :
      info.downloading > 0 ? 'blue' : 'green');
    dot.title = !info.configured ? 'Синхронизация не настроена' :
      info.state === 'error' ? ('Ошибка: ' + (info.lastError || '')) :
      info.downloading > 0 ? ('Скачивание медиа: ' + info.downloading) : 'Синхронизировано';
  }

  // ---------- клавиатура iOS: подгоняем шторки ----------
  function wireViewport() {
    if (!window.visualViewport) return;
    const upd = () => {
      document.documentElement.style.setProperty('--vvh', window.visualViewport.height + 'px');
    };
    window.visualViewport.addEventListener('resize', upd);
    upd();
  }

  return { boot, go, rerender, applyTheme, version };
})();

document.addEventListener('DOMContentLoaded', App.boot);
