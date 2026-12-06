// ============================================================
//  Медиа: выбор фото/видео, пережим фото в JPEG (iPhone даёт
//  HEIC, который Chrome на Windows не показывает), кадр видео,
//  запись аудио (MediaRecorder), миниатюры
// ============================================================
'use strict';

const Media = (() => {
  const MAX_SIDE = 2048;        // длинная сторона фото
  const JPEG_Q = 0.82;
  const THUMB_SIDE = 320;       // локальная миниатюра для карточек
  const THUMB_Q = 0.6;
  const MAX_SYNC_SIZE = 95 * 1024 * 1024;   // лимит блоба GitHub — 100 МБ, оставляем запас

  // ---------- выбор файлов (нативный пикер iOS: камера + библиотека) ----------
  function pick(accept, multiple) {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = accept;
      if (multiple !== false) input.multiple = true;
      input.style.display = 'none';
      document.body.appendChild(input);
      let done = false;
      const finish = (files) => {
        if (done) return;
        done = true;
        input.remove();
        resolve(Array.from(files || []));
      };
      input.onchange = () => finish(input.files);
      // если окно отменено — iOS не даёт событие, страхуемся по visibilitychange
      const onVis = () => { if (document.visibilityState === 'visible') setTimeout(() => { if (!done && !input.files.length) finish([]); document.removeEventListener('visibilitychange', onVis); }, 1200); };
      document.addEventListener('visibilitychange', onVis);
      input.click();
    });
  }

  // ---------- миниатюра из blob → dataURL ----------
  function makeThumb(blob, maxSide, q) {
    return new Promise(async (resolve) => {
      try {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        let w, h, source;
        try {
          source = await createImageBitmap(blob);
          w = source.width; h = source.height;
        } catch (e) {
          // страховка: <img> (Safari декодирует HEIC нативно)
          const img = await new Promise((res, rej) => {
            const i = new Image();
            i.onload = () => res(i);
            i.onerror = rej;
            i.src = URL.createObjectURL(blob);
          });
          w = img.naturalWidth; h = img.naturalHeight;
          source = img;
        }
        const k = Math.min(1, maxSide / Math.max(w, h));
        canvas.width = Math.max(1, Math.round(w * k));
        canvas.height = Math.max(1, Math.round(h * k));
        ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', q));
      } catch (e) {
        resolve(null);
      }
    });
  }

  // ---------- фото: HEIC/HEIF → JPEG ----------
  async function prepareImage(file) {
    let blob = file;
    let ok = true;
    try {
      const bmp = await createImageBitmap(file).catch(() => null);
      let src = bmp, w = 0, h = 0;
      if (!bmp) {
        src = await new Promise((res, rej) => {
          const i = new Image();
          i.onload = () => res(i);
          i.onerror = rej;
          i.src = URL.createObjectURL(file);
        });
        w = src.naturalWidth; h = src.naturalHeight;
      } else { w = bmp.width; h = bmp.height; }
      const k = Math.min(1, MAX_SIDE / Math.max(w, h));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(w * k);
      canvas.height = Math.round(h * k);
      canvas.getContext('2d').drawImage(src, 0, 0, canvas.width, canvas.height);
      const out = await new Promise(res => canvas.toBlob(res, 'image/jpeg', JPEG_Q));
      if (out && out.size < file.size * 1.2) blob = out; else blob = file; // PNG-скриншоты могут стать больше
    } catch (e) {
      ok = false; // не смогли декодировать — оставляем как есть
    }
    const thumb = await makeThumb(blob, THUMB_SIDE, THUMB_Q);
    return { blob, thumb, decoded: ok };
  }

  // ---------- видео: как есть (H.264 MOV/MP4), кадр-миниатюра ----------
  async function prepareVideo(file) {
    let thumb = null, duration = null;
    try {
      const url = URL.createObjectURL(file);
      const v = document.createElement('video');
      v.muted = true;
      v.preload = 'metadata';
      v.playsInline = true;
      v.src = url;
      await new Promise((res, rej) => {
        v.onloadedmetadata = () => res();
        v.onerror = () => rej(new Error('no meta'));
        setTimeout(() => rej(new Error('timeout')), 8000);
      });
      duration = v.duration;
      const t = Math.min(1.5, (v.duration || 2) / 2);
      await new Promise((res) => {
        v.onseeked = () => res();
        v.currentTime = t;
        setTimeout(res, 4000);
      });
      thumb = await makeThumb(v, THUMB_SIDE, THUMB_Q);
      URL.revokeObjectURL(url);
    } catch (e) { thumb = null; }
    return { blob: file, thumb, duration };
  }

  // ---------- аудио: запись ----------
  async function startRecording(onTick) {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mimes = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];
    const mime = mimes.find(m => { try { return MediaRecorder.isTypeSupported(m); } catch (e) { return false; } }) || '';
    const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    const chunks = [];
    rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
    rec.start(1000);
    const started = Date.now();
    const timer = setInterval(() => { if (onTick) onTick((Date.now() - started) / 1000); }, 250);

    const cleanup = () => { clearInterval(timer); stream.getTracks().forEach(t => t.stop()); };

    return {
      stop: () => new Promise((resolve) => {
        rec.onstop = () => {
          cleanup();
          const type = (rec.mimeType || mime || 'audio/mp4').split(';')[0];
          resolve({ blob: new Blob(chunks, { type }), duration: (Date.now() - started) / 1000 });
        };
        try { rec.stop(); } catch (e) { cleanup(); resolve(null); }
      }),
      cancel: () => {
        try { rec.stop(); } catch (e) { /* уже остановлен */ }
        cleanup();
      }
    };
  }

  async function audioDuration(blob) {
    try {
      const a = new Audio();
      a.preload = 'metadata';
      a.src = URL.createObjectURL(blob);
      await new Promise((res) => {
        a.onloadedmetadata = res;
        a.onerror = res;
        setTimeout(res, 4000);
      });
      const d = a.duration;
      URL.revokeObjectURL(a.src);
      return isFinite(d) ? d : null;
    } catch (e) { return null; }
  }

  // ---------- запись в модели ----------
  function typeOf(file) {
    const t = (file.type || '').toLowerCase();
    if (t.startsWith('image/')) return 'image';
    if (t.startsWith('video/')) return 'video';
    if (t.startsWith('audio/')) return 'audio';
    return '';
  }

  function extFor(type, mime, name) {
    mime = (mime || '').toLowerCase();
    const m = (name || '').match(/\.([a-z0-9]{2,5})$/i);
    if (type === 'image') return 'jpg';
    if (type === 'video') {
      if (mime.includes('mp4') || /mp4|m4v$/i.test(name || '')) return 'mp4';
      return 'mov';
    }
    if (type === 'audio') {
      if (mime.includes('mp4') || mime.includes('aac') || mime.includes('m4a')) return 'm4a';
      if (mime.includes('webm')) return 'webm';
      if (mime.includes('ogg')) return 'ogg';
      return m ? m[1].toLowerCase() : 'm4a';
    }
    return m ? m[1].toLowerCase() : 'bin';
  }

  // локальный миниатюра-кэш (не синхронизируется): kv 'thumb_'+id
  async function cachedThumb(m) {
    if (m.thumb) return m.thumb;
    const key = 'thumb_' + m.id;
    let t = await DB.kvGet(key, null);
    if (t) return t;
    const blob = await ensureBlob(m);
    if (!blob) return null;
    t = await makeThumb(blob, THUMB_SIDE, THUMB_Q);
    if (t) await DB.kvSet(key, t);
    return t;
  }

  async function ensureBlob(m) {
    if (!m) return null;
    const rec = await DB.get('blobs', m.id);
    if (rec && rec.blob) return rec.blob;
    if (m.sha && !m.localOnly) {
      const blob = await Sync.downloadMedia(m);   // подтянем с GitHub
      if (blob) return blob;
    }
    return null;
  }

  async function saveBlob(id, blob) {
    await DB.put('blobs', { id, blob });
  }

  return {
    pick, prepareImage, prepareVideo, startRecording, audioDuration,
    typeOf, extFor, cachedThumb, ensureBlob, saveBlob, makeThumb,
    MAX_SYNC_SIZE, THUMB_SIDE
  };
})();
