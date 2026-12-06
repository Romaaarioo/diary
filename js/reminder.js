// ============================================================
//  Напоминание: подписка на web-push.
//  Отправку делает GitHub Action (см. .github/workflows и README):
//  он читает подписку из Gist и пушит в установленное приложение.
// ============================================================
'use strict';

const Reminder = (() => {

  function supported() {
    return 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window;
  }

  function b64ToUint8(b64) {
    const s = b64.replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(s);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  async function setEnabled(on) {
    const st = Store.settings;
    st.reminder.enabled = on;
    Store.saveSettings();
    if (!on) {
      // отписка
      try {
        const reg = await navigator.serviceWorker.getRegistration();
        const sub = reg && await reg.pushManager.getSubscription();
        if (sub) await sub.unsubscribe();
      } catch (e) { /* не страшно */ }
      st.reminder.subs = [];
      st.reminder.rev = (st.reminder.rev || 0) + 1;
      Store.saveSettings();
      Store.markDirty();
      UI.toast('Напоминание выключено');
      return;
    }
    if (!supported()) { UI.toast('Браузер не поддерживает уведомления', { type: 'warn' }); revert(); return; }
    let perm = Notification.permission;
    if (perm === 'default') perm = await Notification.requestPermission();
    if (perm !== 'granted') { UI.toast('Разрешение на уведомления не выдано', { type: 'warn' }); revert(); return; }

    // на iOS подписка работает только внутри установленного приложения
    if (navigator.standalone === undefined && /iPhone|iPad/.test(navigator.userAgent) && window.matchMedia('(display-mode: standalone)').matches === false) {
      UI.toast('Для напоминаний на iPhone добавьте Дневник на рабочий стол (Поделиться → На экран «Домой»)', { ms: 5200 });
    }

    // подтягиваем свежий VAPID-ключ из Gist
    if (Store.settings.sync.token) await Sync.syncNow(true);
    const vapid = st.reminder.vapidPub;
    if (!vapid) {
      UI.toast('Нужен VAPID-ключ: запустите workflow напоминаний (см. README), затем включите снова', { ms: 5600, type: 'warn' });
      revert();
      return;
    }
    try {
      const reg = await PWA.ready();
      const existing = await reg.pushManager.getSubscription();
      if (existing) await existing.unsubscribe();
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: b64ToUint8(vapid)
      });
      const plain = sub.toJSON();
      st.reminder.subs = (st.reminder.subs || []).filter(x => x.endpoint !== plain.endpoint);
      st.reminder.subs.push({ endpoint: plain.endpoint, keys: plain.keys });
      st.reminder.rev = (st.reminder.rev || 0) + 1;
      Store.saveSettings();
      Store.markDirty();
      UI.toast('☁️ Напоминание включено — «' + (st.reminder.time || '21:00') + '» каждый день');
      Sync.syncNow(true);
    } catch (e) {
      UI.toast('Не удалось подписаться: ' + (e.message || e), { type: 'warn' });
      revert();
    }

    function revert() {
      st.reminder.enabled = false;
      Store.saveSettings();
      App.rerender();
    }
  }

  function setTime(v) {
    if (!v) return;
    Store.settings.reminder.time = v;
    Store.saveSettings();
    Store.markDirty();
    UI.toast('Время напоминания: ' + v);
    if (Store.settings.sync.token) Sync.syncNow(true);
  }

  return { setEnabled, setTime, supported };
})();
