// ============================================================
//  PWA: регистрация service worker + тихое обновление.
//  Установленное приложение обновляется само при следующем
//  открытии — удалять с рабочего стола не нужно.
// ============================================================
'use strict';

const PWA = (() => {
  let readyResolve = null;
  const readyPromise = new Promise(res => { readyResolve = res; });
  let reloaded = false;

  function init() {
    if (!('serviceWorker' in navigator)) return;
    if (!/^https?:$/.test(location.protocol)) return; // file:// — без SW
    const start = async () => {
      try {
        const reg = await navigator.serviceWorker.register('./sw.js', { scope: './' });
        readyResolve(reg);

        // новое приложение установилось и ждёт активации → применяем сразу
        reg.addEventListener('updatefound', () => {
          const nw = reg.installing;
          if (!nw) return;
          nw.addEventListener('statechange', () => {
            if (nw.state === 'installed' && navigator.serviceWorker.controller) {
              nw.postMessage({ cmd: 'skip-wait' });
            }
          });
        });
        // когда новый SW стал активным — перезагрузим один раз
        // (первая регистрация контроллер появляется без нашей вины — без перезагрузки)
        let hadController = !!navigator.serviceWorker.controller;
        navigator.serviceWorker.addEventListener('controllerchange', () => {
          if (!hadController) { hadController = true; return; }
          if (reloaded) return;
          reloaded = true;
          setTimeout(() => location.reload(), 300);
        });
        // фоновая проверка обновлений
        setInterval(() => reg.update().catch(() => {}), 60 * 60 * 1000);
      } catch (e) { readyResolve(null); }
    };
    if (document.readyState === 'complete') start();
    else window.addEventListener('load', start);
  }

  return { init, ready: () => readyPromise };
})();
