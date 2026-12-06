// Отправка ежедневного напоминания через web-push.
// Запускается GitHub Action'ом (reminder.yml) каждый час.
// Читает настройки напоминаний и подписки из Gist приложения,
// при первой настройке генерирует VAPID-ключи и пишет их обратно в Gist.
//
// Требуемые переменные окружения:
//   REMINDER_TOKEN — классический GitHub PAT со scope "gist"
import webpush from 'web-push';

const API = 'https://api.github.com';
const FILE = 'diary-data.json';
const token = process.env.REMOTEINDER_TOKEN || process.env.REMINDER_TOKEN;

if (!token) {
  console.error('Нет REMINDER_TOKEN — добавьте секрет в настройках репозитория (см. README)');
  process.exit(1);
}

const headers = {
  Authorization: 'Bearer ' + token,
  Accept: 'application/vnd.github+json',
  'Content-Type': 'application/json'
};

async function findGist() {
  for (let page = 1; page <= 3; page++) {
    const res = await fetch(`${API}/gists?per_page=100&page=${page}`, { headers });
    if (!res.ok) throw new Error('GitHub API: ' + res.status);
    const gists = await res.json();
    if (!gists.length) return null;
    const hit = gists.find(g => g.files && g.files[FILE] && !g.public);
    if (hit) return hit;
  }
  return null;
}

// локальное время пользователя: app хранит getTimezoneOffset() в минутах
function userNow(tzOffsetMin) {
  return new Date(Date.now() - tzOffsetMin * 60000);
}

async function main() {
  const gist = await findGist();
  if (!gist) { console.log('Гист приложения не найден — нечего напоминать'); return; }
  const raw = gist.files[FILE].content;
  const data = JSON.parse(raw);
  const rem = data.reminder || {};
  if (!rem.enabled) { console.log('Напоминание выключено в приложении'); return; }

  const subs = Array.isArray(rem.subs) ? rem.subs.filter(s => s && s.endpoint && s.keys) : [];
  if (!subs.length) { console.log('Нет подписок (откройте приложение и включите напоминание)'); return; }

  const tz = typeof rem.tzOffsetMin === 'number' ? rem.tzOffsetMin : 0;
  const now = userNow(tz);
  const pad = n => String(n).padStart(2, '0');
  const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const nowHM = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const target = rem.time || '21:00';

  if (rem.lastSentDay === todayStr) { console.log('Уже отправлено сегодня'); return; }
  if (nowHM < target) { console.log(`Локальное время ${nowHM} — до ${target} рано`); return; }

  // VAPID-ключи: генерируем при первом запуске и сохраняем в гист
  let vapidPub = rem.vapidPub, vapidPriv = rem.vapidPriv;
  if (!vapidPub || !vapidPriv) {
    const keys = webpush.generateVAPIDKeys();
    vapidPub = keys.publicKey; vapidPriv = keys.privateKey;
    console.log('Сгенерированы новые VAPID-ключи (записаны в гист)');
  }

  const vapidDetails = { subject: 'mailto:diary@example.com', publicKey: vapidPub, privateKey: vapidPriv };
  const payload = JSON.stringify({ title: 'Дневник', body: 'Пора записать день ✍️', url: './' });

  const alive = [];
  for (const sub of subs) {
    try {
      await webpush.sendNotification(sub, payload, vapidDetails);
      alive.push(sub);
      console.log('Отправлено: ' + sub.endpoint.slice(-24));
    } catch (e) {
      const code = e && (e.statusCode || (e.body && e.statusCode));
      if (code === 404 || code === 410) {
        console.log('Подписка мертва, убираем: ' + sub.endpoint.slice(-24));
      } else {
        console.log('Ошибка отправки (' + (code || '?') + '), оставляем подписку');
        alive.push(sub);
      }
    }
  }

  // обновляем гист: ключи, подписки, день отправки
  rem.vapidPub = vapidPub;
  rem.vapidPriv = vapidPriv;
  rem.subs = alive;
  rem.lastSentDay = todayStr;
  data.reminder = rem;

  await fetch(`${API}/gists/${gist.id}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ files: { [FILE]: { content: JSON.stringify(data) } } })
  });
  console.log('Готово. Напоминание отправлено ' + alive.length + ' устройству(ам)');
}

main().catch(e => { console.error(e); process.exit(1); });
