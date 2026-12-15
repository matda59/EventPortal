/* =====================================================================
   Event Portal — Admin dashboard
   Cookie-gated CRUD for events, quizzes, questions, and media volumes.
   ===================================================================== */

(function () {
  'use strict';

  const COLOR_THEMES = {
    pink: {
      label: 'Pink',
      theme: {
        primaryRed:    '#C2185B',
        accentOrange:  '#EC407A',
        highlightPink: '#F48FB1',
        bgEarth:       '#FDF4F7',
        surfaceCard:   '#FFFFFF',
        textDark:      '#3A1528',
      },
    },
    blue: {
      label: 'Blue',
      theme: {
        primaryRed:    '#1565C0',
        accentOrange:  '#1E88E5',
        highlightPink: '#64B5F6',
        bgEarth:       '#F3F8FC',
        surfaceCard:   '#FFFFFF',
        textDark:      '#0D2137',
      },
    },
    gold: {
      label: 'Gold',
      theme: {
        primaryRed:    '#B8860B',
        accentOrange:  '#D4A017',
        highlightPink: '#E8C547',
        bgEarth:       '#FBF6EA',
        surfaceCard:   '#FFFFFF',
        textDark:      '#2C2410',
      },
    },
    silver: {
      label: 'Silver',
      theme: {
        primaryRed:    '#5A6570',
        accentOrange:  '#8A96A3',
        highlightPink: '#B7C0C8',
        bgEarth:       '#F5F6F8',
        surfaceCard:   '#FFFFFF',
        textDark:      '#1C2328',
      },
    },
    rose: {
      label: 'Rose',
      theme: {
        primaryRed:    '#8B2942',
        accentOrange:  '#C4A574',
        highlightPink: '#D4A5B8',
        bgEarth:       '#F7F3EE',
        surfaceCard:   '#FFFFFF',
        textDark:      '#2C2428',
      },
    },
    navy: {
      label: 'Navy',
      theme: {
        primaryRed:    '#1B3A5F',
        accentOrange:  '#3D6B99',
        highlightPink: '#7FA3C4',
        bgEarth:       '#F3F5F8',
        surfaceCard:   '#FFFFFF',
        textDark:      '#121A26',
      },
    },
    forest: {
      label: 'Forest',
      theme: {
        primaryRed:    '#165B3A',
        accentOrange:  '#3D8B5C',
        highlightPink: '#C4A35A',
        bgEarth:       '#F3F0E7',
        surfaceCard:   '#FFFFFF',
        textDark:      '#1F2A24',
      },
    },
    sunset: {
      label: 'Sunset',
      theme: {
        primaryRed:    '#B83B26',
        accentOrange:  '#D96B27',
        highlightPink: '#D86B81',
        bgEarth:       '#FBF6EF',
        surfaceCard:   '#FFFFFF',
        textDark:      '#2B2121',
      },
    },
  };

  const DEFAULT_THEME = Object.assign({}, COLOR_THEMES.pink.theme);
  const DEFAULT_EVENT = {
    status: 'draft',
    enableQuiz: true,
    enableLeaderboard: true,
    enableGallery: true,
    enableMusic: true,
    enableGuestbook: true,
    enableRsvp: true,
    occasionType: 'Birthday',
    themePreset: 'pink',
    theme: DEFAULT_THEME,
  };

  const OCCASIONS = [
    { value: 'Birthday' },
    { value: 'Wedding' },
    { value: 'Anniversary' },
    { value: 'Retirement' },
    { value: 'Kids party' },
    { value: 'Holiday' },
  ];

  const HEADER_EMOJIS = [
    '🎉', '🥳', '🎈', '🎂', '🎁', '🥂', '🍾',
    '💍', '💐', '💕', '💖', '🌹', '💒',
    '🌅', '🎄', '❄️', '🦄', '⭐', '✨',
    '🎓', '👶', '🏠', '⛳', '🎵', '📸', '👑',
  ];

  const THEME_FIELDS = [
    ['primaryRed',    'Primary'],
    ['accentOrange',  'Accent'],
    ['highlightPink', 'Highlight'],
    ['bgEarth',       'Background'],
    ['surfaceCard',   'Card'],
    ['textDark',      'Text'],
  ];

  const DEFAULT_TIERS = [
    { minPercent: 0,  maxPercent: 40,  title: 'Getting started', message: 'A warm-up round — try again!' },
    { minPercent: 41, maxPercent: 75,  title: 'Solid effort',    message: 'You know them pretty well.' },
    { minPercent: 76, maxPercent: 89,  title: 'Close friend',    message: 'Impressive — only a few slipped by.' },
    { minPercent: 90, maxPercent: 100, title: 'Inner circle',    message: 'Legendary score.' },
  ];

  const state = {
    authed: false,
    view: 'events',
    eventId: null,
    tab: 'event',
    events: [],
    eventsLoaded: false,
    detail: null,
    media: { images: [], music: [] },
    staged: [],
    picker: null,
    busy: false,
  };

  const $app   = document.getElementById('app');
  const $toast = document.getElementById('toast');
  const $modal = document.getElementById('modal-root');

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function adminAvatar(avatar) {
    const value = String(avatar || '');
    if (!value) return '';
    if (value.startsWith('/images/')) return `<img class="gb-admin-avatar" src="${esc(value)}" alt="" />`;
    return `<span class="gb-admin-avatar" aria-hidden="true">${esc(value)}</span>`;
  }

  function toast(msg, kind) {
    $toast.textContent = msg;
    $toast.className = 'toast show' + (kind === 'err' ? ' err' : '');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { $toast.className = 'toast'; }, 2800);
  }

  function isMediaVideo(src) {
    return /\.(mp4|webm|ogg|mov)(\?|$)/i.test(src || '');
  }

  function mediaThumbHtml(src) {
    if (!src) return '';
    if (isMediaVideo(src)) return `<video src="${esc(src)}" muted playsinline></video>`;
    return `<img src="${esc(src)}" alt="">`;
  }

  const MAX_POLAROIDS = 8;
  const DEFAULT_POLAROIDS = 6;
  const MAX_BACKGROUNDS = 8;
  let bgPreviewTimer = null;

  function polaroidScale(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return 100;
    return Math.min(200, Math.max(60, Math.round(n)));
  }

  function polaroidWidth(scale) {
    return Math.round(polaroidScale(scale) * 1.1);
  }

  function storedPolaroids(list) {
    const photos = Array.isArray(list) ? list : [];
    return photos
      .filter((p) => p && (String(p.src || '').trim() || String(p.caption || '').trim()))
      .slice(0, MAX_POLAROIDS)
      .map((p) => ({
        src: p.src || '',
        caption: p.caption || '',
        size: polaroidScale(p.size),
      }));
  }

  function ensurePolaroidList() {
    if (!state.detail) state.detail = { event: {}, quiz: { ecard: {} }, questions: [] };
    if (!state.detail.quiz) state.detail.quiz = { ecard: {} };
    if (!state.detail.quiz.ecard) state.detail.quiz.ecard = {};
    if (!state.detail._polaroidsReady) {
      const stored = storedPolaroids(state.detail.quiz.ecard.photos);
      state.detail.quiz.ecard.photos = stored.length
        ? stored
        : Array.from({ length: DEFAULT_POLAROIDS }, () => ({ src: '', caption: '', size: 100 }));
      state.detail._polaroidsReady = true;
    }
    if (!Array.isArray(state.detail.quiz.ecard.photos)) state.detail.quiz.ecard.photos = [];
    return state.detail.quiz.ecard.photos;
  }

  function readPolaroidsFromDom() {
    return Array.from(document.querySelectorAll('#look-stage [data-polaroid]')).map((fig) => {
      const src = fig.querySelector('[data-photo-src]');
      const cap = fig.querySelector('[data-photo-cap]');
      const range = fig.querySelector('[data-polaroid-size]');
      const size = fig.querySelector('[data-photo-size]');
      return {
        src: src ? src.value : '',
        caption: cap ? cap.value : '',
        size: polaroidScale(range ? range.value : (size ? size.value : fig.getAttribute('data-size'))),
      };
    });
  }

  function syncEventDraft() {
    if (!document.getElementById('ev-name')) return;
    ensurePolaroidList();
    const ev = state.detail.event || (state.detail.event = {});
    ev.name = val('ev-name');
    ev.slug = val('ev-slug');
    ev.description = val('ev-description');
    const occasionSel = val('ev-occasion');
    ev.occasionType = occasionSel === 'Other' ? (val('ev-occasion-custom').trim() || 'Other') : occasionSel;
    ev.eventDate = val('ev-date') || '';
    ev.startTime = val('ev-time') || '';
    ev.venue = val('ev-venue') || '';
    ev.status = val('ev-status') || ev.status || 'draft';
    ev.headerEmoji = val('ev-emoji');
    ev.enableQuiz = val('ev-quiz');
    ev.enableLeaderboard = val('ev-hof');
    ev.enableGallery = val('ev-gallery');
    ev.enableMusic = val('ev-music');
    ev.enableGuestbook = val('ev-guestbook');
    ev.enableRsvp = val('ev-rsvp');
    const schedule = readScheduleFromDom();
    if (schedule !== undefined) ev.schedule = schedule;
    ev.themePreset = val('ev-preset') || 'custom';
    ev.theme = readThemeFromForm();
    const photos = document.getElementById('look-stage') ? readPolaroidsFromDom() : null;
    if (photos) state.detail.quiz.ecard.photos = photos;
    const backgrounds = readBackgroundsFromDom();
    if (backgrounds) {
      state.detail.quiz.ecard.backgrounds = backgrounds;
      state.detail.quiz.heroImage = backgrounds[0] || '';
    }
  }

  function readBackgroundsFromDom() {
    const strip = document.getElementById('bg-strip');
    if (!strip) return null;
    return Array.from(strip.querySelectorAll('[data-bg-src]'))
      .map((el) => el.getAttribute('data-bg-src'))
      .filter(Boolean)
      .slice(0, MAX_BACKGROUNDS);
  }

  function backgroundList() {
    if (!state.detail) state.detail = { event: {}, quiz: { ecard: {} }, questions: [] };
    if (!state.detail.quiz) state.detail.quiz = { ecard: {} };
    if (!state.detail.quiz.ecard) state.detail.quiz.ecard = {};
    if (!Array.isArray(state.detail.quiz.ecard.backgrounds)) {
      state.detail.quiz.ecard.backgrounds = state.detail.quiz.heroImage
        ? [state.detail.quiz.heroImage]
        : [];
    }
    return state.detail.quiz.ecard.backgrounds.filter(Boolean).slice(0, MAX_BACKGROUNDS);
  }

  function eventLookHtml(opts) {
    const photos = (opts && opts.photos) || [];
    const backgrounds = (opts && opts.backgrounds) || [];
    const name = (opts && opts.name) || 'Event name';
    const desc = (opts && opts.description) || '';
    const polaroids = photos.map((p, i) => {
      const scale = polaroidScale(p.size);
      return `
      <figure class="intro-polaroid intro-pos-${i + 1} polaroid-edit ${p.src ? 'has-photo' : ''}" data-polaroid="${i}" data-size="${scale}" style="width:${polaroidWidth(scale)}px">
        <button type="button" class="polaroid-clear" data-remove-polaroid="${i}" aria-label="Remove polaroid">×</button>
        <button type="button" class="intro-polaroid-photo" data-polaroid-photo="${i}" title="${p.src ? 'View larger' : 'Add a photo'}">${mediaThumbHtml(p.src)}</button>
        <input class="polaroid-cap" data-photo-cap value="${esc(p.caption || '')}" placeholder="Caption" maxlength="80" />
        <label class="polaroid-size">
          <span>Size</span>
          <input type="range" min="60" max="200" value="${scale}" data-polaroid-size="${i}" aria-label="Polaroid ${i + 1} size" />
        </label>
        <input type="hidden" data-photo-size value="${scale}" />
        <button type="button" class="polaroid-change" data-pick-polaroid="${i}" ${p.src ? '' : 'hidden'}>Replace</button>
        <input type="hidden" data-photo-src value="${esc(p.src || '')}" />
      </figure>`;
    }).join('');
    const thumbs = backgrounds.map((url, i) => `
      <figure class="bg-thumb">
        ${isMediaVideo(url) ? `<video src="${esc(url)}" muted></video>` : `<img src="${esc(url)}" alt="" />`}
        <button type="button" data-remove-bg="${i}" data-bg-src="${esc(url)}" aria-label="Remove background">×</button>
      </figure>`).join('');
    return `
      <div class="intro-preview intro-preview-edit">
        <div class="intro-preview-stage" id="look-stage">
          <div class="stage-bg" id="stage-bg-a"></div>
          <div class="stage-bg" id="stage-bg-b"></div>
          ${polaroids}
          <div class="intro-preview-card polaroid-center">
            <div class="intro-preview-headline" id="look-name">${esc(name)}</div>
            <div class="intro-preview-note" id="look-desc">${esc(desc || 'Guests see your description here.')}</div>
            <div class="bg-strip" id="bg-strip">${thumbs || '<span class="hint">No background yet</span>'}</div>
            <div class="look-bg-actions">
              <button type="button" class="btn btn-ghost btn-sm" id="add-bg" ${backgrounds.length >= MAX_BACKGROUNDS ? 'disabled' : ''}>Add background</button>
            </div>
          </div>
        </div>
        <div class="polaroid-toolbar">
          <button type="button" class="btn btn-ghost btn-sm" id="add-polaroid" ${photos.length >= MAX_POLAROIDS ? 'disabled' : ''}>Add polaroid</button>
          <span class="hint">${photos.length} of ${MAX_POLAROIDS}. Click a frame to add a photo. A caption without a photo stays here and is not shown to guests. Backgrounds fade through on a loop.</span>
        </div>
      </div>`;
  }

  async function api(path, opts) {
    const res = await fetch('/api/admin' + path, {
      credentials: 'same-origin',
      ...opts,
      headers: {
        ...(opts && opts.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
        ...(opts && opts.headers),
      },
    });
    let data = null;
    try { data = await res.json(); } catch { data = null; }
    if (res.status === 401) {
      state.authed = false;
      if (path !== '/session' && path !== '/login') showSessionExpired();
    }
    if (!res.ok) {
      const err = new Error((data && data.error) || `Request failed (${res.status})`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function showSessionExpired() {
    if (document.getElementById('session-expired')) return;
    $modal.innerHTML = `
      <div class="modal-backdrop" id="session-expired">
        <div class="modal" role="dialog" aria-modal="true" aria-labelledby="session-expired-title">
          <h2 id="session-expired-title">Sign in again</h2>
          <p class="hint">Your admin session ended. Sign in to keep this page. Nothing here is cleared until you do.</p>
          <form id="relogin-form">
            <label for="relogin-token">Admin token</label>
            <input id="relogin-token" type="password" autocomplete="current-password" required minlength="8" />
            <p id="relogin-error" class="login-error" role="alert" hidden></p>
            <div class="row" style="margin-top:14px">
              <button class="btn btn-primary" type="submit">Sign in</button>
            </div>
          </form>
        </div>
      </div>`;
    const input = document.getElementById('relogin-token');
    input?.focus();
    document.getElementById('relogin-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('relogin-error');
      if (errEl) errEl.hidden = true;
      try {
        const res = await fetch('/api/admin/login', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: input ? input.value : '' }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error((data && data.error) || 'Could not sign in.');
        state.authed = true;
        $modal.innerHTML = '';
        toast('Signed in again');
      } catch (err) {
        if (errEl) {
          errEl.textContent = err.message;
          errEl.hidden = false;
        }
        input?.setAttribute('aria-invalid', 'true');
        input?.focus();
      }
    });
  }

  const STATUS_LABELS = { draft: 'Draft', active: 'Live', ended: 'Ended' };
  function statusLabel(status) {
    return STATUS_LABELS[status] || status || 'Draft';
  }

  function slugify(name) {
    return String(name || '').toLowerCase()
      .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
  }

  function parseRoute() {
    const parts = location.pathname.replace(/\/+$/, '').split('/').filter(Boolean);
    // ['admin'] | ['admin','media'] | ['admin','new'] | ['admin','events', id]
    state.view = 'events';
    state.eventId = null;
    if (parts[1] === 'media') {
      history.replaceState(null, '', '/admin');
    } else if (parts[1] === 'new') { state.view = 'editor'; state.eventId = 'new'; }
    else if (parts[1] === 'events' && parts[2]) { state.view = 'editor'; state.eventId = parts[2]; }
  }

  function go(path) {
    if (location.pathname !== path) history.pushState(null, '', path);
    parseRoute();
    loadView();
  }

  window.addEventListener('popstate', () => { parseRoute(); loadView(); });

  function nav(active) {
    return `
      <aside class="sidebar">
        <div class="brand">Event Portal</div>
        <button class="nav-link ${active === 'events' ? 'active' : ''}" data-go="/admin">Events</button>
        <div class="sidebar-spacer"></div>
        <button class="nav-link" id="logout-btn" type="button">Log out</button>
      </aside>`;
  }

  function val(id) {
    const el = document.getElementById(id);
    if (!el) return '';
    if (el.type === 'checkbox') return el.checked;
    return el.value;
  }

  function readThemeFromForm() {
    const theme = {};
    THEME_FIELDS.forEach(([key]) => {
      const v = val('theme-' + key);
      if (v) theme[key] = v;
    });
    return theme;
  }

  function hexEq(a, b) {
    return String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
  }

  function themesEqual(a, b) {
    return THEME_FIELDS.every(([key]) => hexEq(a && a[key], b && b[key]));
  }

  function resolveColorThemeId(ev) {
    const theme = ev && ev.theme;
    if (theme) {
      const match = Object.entries(COLOR_THEMES).find(([, p]) => themesEqual(p.theme, theme));
      if (match) return match[0];
    }
    const id = ev && ev.themePreset;
    if (id && COLOR_THEMES[id]) return id;
    return 'custom';
  }

  // ── Login ──────────────────────────────────────────────────────────
  function renderLogin() {
    $app.innerHTML = `
      <div class="login-wrap">
        <form class="login-card" id="login-form">
          <h1>Admin sign in</h1>
          <p>Enter the <code>ADMIN_TOKEN</code> set on the server. Public quizzes at <code>/e/:slug</code> stay open.</p>
          <label for="admin-token">Admin token</label>
          <input id="admin-token" class="text-input" type="password" autocomplete="current-password" required minlength="8" aria-describedby="login-error" />
          <p id="login-error" class="login-error" role="alert" hidden></p>
          <button class="btn btn-primary" type="submit" style="width:100%;margin-top:18px">Sign in</button>
        </form>
      </div>`;
    document.getElementById('login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('login-error');
      const input = document.getElementById('admin-token');
      const btn = e.target.querySelector('button[type="submit"]');
      errEl.hidden = true;
      input?.removeAttribute('aria-invalid');
      if (btn) btn.disabled = true;
      try {
        await api('/login', { method: 'POST', body: JSON.stringify({ token: val('admin-token') }) });
        state.authed = true;
        parseRoute();
        render();
        loadView();
      } catch (err) {
        errEl.textContent = err.message;
        errEl.hidden = false;
        input?.setAttribute('aria-invalid', 'true');
        input?.focus();
        if (btn) btn.disabled = false;
      }
    });
  }

  // ── Events list ────────────────────────────────────────────────────
  function flagChip(on, label) {
    return `<span class="flag ${on ? 'is-on' : 'is-off'}">${esc(label)}</span>`;
  }

  function renderEvents() {
    const cards = !state.eventsLoaded
      ? '<p class="empty">Loading events…</p>'
      : (state.events.length ? state.events.map((ev) => `
      <article class="card">
        <div class="row" style="justify-content:space-between">
          <h2>${esc(ev.headerEmoji || '')} ${esc(ev.name)}</h2>
          <span class="pill pill-${esc(ev.status)}">${esc(statusLabel(ev.status))}</span>
        </div>
        <p class="meta" style="margin-top:6px">
          <a href="/e/${esc(ev.slug)}" target="_blank" rel="noopener">/e/${esc(ev.slug)}</a>
          · ${esc(ev.occasionType || 'Occasion')}
          ${ev.eventDate ? ' · ' + esc(ev.eventDate) : ''}
        </p>
        <p class="flag-row">
          ${flagChip(ev.enableQuiz, 'Quiz')}
          ${flagChip(ev.enableGallery !== false, 'Photos')}
          ${flagChip(ev.enableMusic !== false, 'Music')}
          ${flagChip(ev.enableLeaderboard, 'Hall of Fame')}
          ${flagChip(!!ev.enableGuestbook, 'Guest book')}
          ${flagChip(ev.enableRsvp !== false, 'RSVP')}
        </p>
        <p class="meta">
          ${ev.questionCount || 0} question${ev.questionCount === 1 ? '' : 's'}
          · ${ev.scoreCount || 0} score${ev.scoreCount === 1 ? '' : 's'}
        </p>
        <div class="card-actions">
          <button class="btn btn-primary btn-sm" data-go="/admin/events/${esc(ev.id)}">Edit</button>
          <a class="btn btn-ghost btn-sm" href="/e/${esc(ev.slug)}" target="_blank" rel="noopener">Open quiz</a>
          <button class="btn btn-ghost btn-sm" type="button" data-copy="/e/${esc(ev.slug)}">Copy link</button>
          <button class="btn btn-ghost btn-sm" type="button" data-qr-id="${esc(ev.id)}" data-qr-slug="${esc(ev.slug)}" data-qr-name="${esc(ev.name)}">QR</button>
          <button class="btn btn-ghost btn-sm" type="button" data-duplicate="${esc(ev.id)}">Duplicate</button>
          <button class="btn btn-ghost btn-sm" data-delete-event="${esc(ev.id)}" data-slug="${esc(ev.slug)}">Delete</button>
        </div>
      </article>`).join('') : '<p class="empty">No events yet. Create one to get a public quiz at /e/your-slug.</p>');

    $app.innerHTML = `
      <div class="shell">
        ${nav('events')}
        <main class="content">
          <div class="page-head">
            <div>
              <h1>Events</h1>
              <p class="sub">Each event is a public quiz at <code>/e/:slug</code>.</p>
            </div>
            <button class="btn btn-primary" data-go="/admin/new">New event</button>
          </div>
          <div class="grid grid-2">${cards}</div>
        </main>
      </div>`;
    bindShell();
    $app.querySelectorAll('[data-copy]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const url = location.origin + btn.getAttribute('data-copy');
        try {
          await navigator.clipboard.writeText(url);
          toast('Copied guest link');
        } catch {
          toast(url);
        }
      });
    });
    $app.querySelectorAll('[data-qr-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const slug = btn.getAttribute('data-qr-slug') || '';
        showQrModal(
          btn.getAttribute('data-qr-id'),
          btn.getAttribute('data-qr-name') || 'Event',
          location.origin + '/e/' + slug,
        );
      });
    });
    $app.querySelectorAll('[data-duplicate]').forEach((btn) => {
      btn.addEventListener('click', () => duplicateEvent(btn.getAttribute('data-duplicate')));
    });
    $app.querySelectorAll('[data-delete-event]').forEach((btn) => {
      btn.addEventListener('click', () => deleteEvent(btn.getAttribute('data-delete-event'), btn.getAttribute('data-slug')));
    });
  }

  async function deleteEvent(id, slug) {
    const typed = prompt(`Delete this event and its quiz, questions, and scores?\nType the slug to confirm:`, '');
    if (typed !== slug) return;
    try {
      await api('/events/' + id, { method: 'DELETE' });
      toast('Event deleted');
      state.events = state.events.filter((e) => e.id !== id);
      renderEvents();
    } catch (err) { toast(err.message, 'err'); }
  }

  async function duplicateEvent(id) {
    const ev = state.events.find((item) => item.id === id)
      || (state.detail && state.detail.event && state.detail.event.id === id ? state.detail.event : null);
    const name = (ev && ev.name) || 'this event';
    if (!confirm(`Copy “${name}” as a new draft? Scores are not copied.`)) return;
    try {
      const created = await api('/events/' + id + '/duplicate', { method: 'POST' });
      toast('Copied as a draft — edit before going live');
      go('/admin/events/' + created.event.id);
    } catch (err) { toast(err.message, 'err'); }
  }

  async function showQrModal(eventId, title, url) {
    let qrSrc = '';
    try {
      const res = await fetch('/api/admin/events/' + encodeURIComponent(eventId) + '/qr.png', { credentials: 'same-origin' });
      if (!res.ok) throw new Error('Could not build the QR code.');
      const blob = await res.blob();
      qrSrc = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Could not build the QR code.'));
        reader.readAsDataURL(blob);
      });
    } catch (err) {
      toast(err.message || 'Could not build the QR code.', 'err');
      return;
    }
    $modal.innerHTML = `
      <div class="modal-backdrop" data-close-modal>
        <div class="modal qr-modal" role="dialog" aria-modal="true" aria-label="QR code">
          <h2>${esc(title)}</h2>
          <p class="hint">Guests scan this to open the event. Print it for the night.</p>
          <img class="qr-img" src="${esc(qrSrc)}" alt="QR code for ${esc(url)}" width="240" height="240" />
          <p class="qr-url"><code>${esc(url)}</code></p>
          <div class="row" style="justify-content:center;gap:8px;margin-top:14px">
            <button class="btn btn-primary" type="button" id="qr-print">Print</button>
            <button class="btn btn-ghost" type="button" id="qr-copy">Copy link</button>
            <button class="btn btn-ghost" type="button" id="qr-close" data-close-modal>Close</button>
          </div>
        </div>
      </div>`;
    const closeQr = () => {
      document.removeEventListener('keydown', onQrKey);
      $modal.innerHTML = '';
    };
    function onQrKey(e) {
      if (e.key === 'Escape') closeQr();
    }
    document.addEventListener('keydown', onQrKey);
    $modal.querySelectorAll('[data-close-modal]').forEach((el) => {
      el.addEventListener('click', (e) => {
        if (e.target === el) closeQr();
      });
    });
    document.getElementById('qr-close')?.focus();
    document.getElementById('qr-copy')?.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(url); toast('Copied guest link'); }
      catch { toast(url); }
    });
    document.getElementById('qr-print')?.addEventListener('click', () => {
      const w = window.open('', '_blank', 'width=420,height=560');
      if (!w) { toast('Allow pop-ups to print', 'err'); return; }
      w.document.write(`<!DOCTYPE html><html><head><title>${esc(title)} QR</title>
        <style>body{font-family:Segoe UI,sans-serif;text-align:center;padding:32px} img{width:280px;height:280px} code{font-size:13px}</style>
        </head><body><h1>${esc(title)}</h1><img src="${esc(qrSrc)}" alt="QR"><p><code>${esc(url)}</code></p></body></html>`);
      w.document.close();
      w.focus();
      setTimeout(() => w.print(), 400);
    });
  }

  // ── Editor ─────────────────────────────────────────────────────────
  function scheduleEditorRows(items) {
    const list = (Array.isArray(items) && items.length) ? items : [{ time: '', title: '', note: '' }];
    return list.map((item) => `
      <div class="schedule-edit" data-schedule-row>
        <input type="time" class="sch-time" value="${esc(item.time || '')}" aria-label="Time" />
        <input class="sch-title" value="${esc(item.title || '')}" placeholder="Speeches, cake, dancing…" maxlength="80" aria-label="What happens" />
        <input class="sch-note" value="${esc(item.note || '')}" placeholder="Note (optional)" maxlength="160" aria-label="Note" />
        <button type="button" class="btn btn-ghost btn-sm" data-remove-schedule>Remove</button>
      </div>`).join('');
  }

  function readScheduleFromDom() {
    if (!document.getElementById('schedule-editor')) return undefined;
    return [...document.querySelectorAll('[data-schedule-row]')].map((row) => ({
      time: (row.querySelector('.sch-time') || {}).value || '',
      title: ((row.querySelector('.sch-title') || {}).value || '').trim(),
      note: ((row.querySelector('.sch-note') || {}).value || '').trim(),
    })).filter((row) => row.title);
  }

  function eventFields(ev, isNew) {
    const theme = Object.assign({}, DEFAULT_THEME, ev.theme || {});
    const selectedTheme = resolveColorThemeId(ev);
    const colors = THEME_FIELDS.map(([key, label]) => `
      <div class="field">
        <label>${esc(label)}</label>
        <div class="color-row">
          <input type="color" id="theme-${key}-picker" value="${esc(theme[key] || '#000000')}" data-sync="theme-${key}" />
          <input type="text" id="theme-${key}" value="${esc(theme[key] || '')}" />
        </div>
      </div>`).join('');
    const themeCards = Object.entries(COLOR_THEMES).map(([id, p]) => {
      const t = p.theme;
      return `
        <button type="button" class="theme-card ${selectedTheme === id ? 'selected' : ''}" data-theme="${esc(id)}" role="radio" aria-checked="${selectedTheme === id ? 'true' : 'false'}">
          <span class="theme-swatch" aria-hidden="true">
            <span style="background:${esc(t.primaryRed)}"></span>
            <span style="background:${esc(t.accentOrange)}"></span>
            <span style="background:${esc(t.highlightPink)}"></span>
            <span style="background:${esc(t.bgEarth)}"></span>
          </span>
          <strong>${esc(p.label)}</strong>
        </button>`;
    }).join('');

    return `
      <div class="form-grid">
        <div class="field span-2">
          <label for="ev-name">Name</label>
          <input id="ev-name" value="${esc(ev.name || '')}" ${isNew ? 'data-slug-source' : ''} required />
        </div>
        <div class="field span-2">
          <label for="ev-description">Description</label>
          <textarea id="ev-description" placeholder="A short welcome guests see on the event home page.">${esc(ev.description || '')}</textarea>
        </div>
        <div class="span-2">
          <h2 class="section-title">Photos &amp; background</h2>
          <p class="hint">The Polaroid frames start on the page so you can see where photos go. Click one to add a photo, drag Size, then click the photo to view it larger. Add more than one background and they fade from one to the next. You can set all of this before you save.</p>
          ${eventLookHtml({
            photos: ensurePolaroidList(),
            backgrounds: backgroundList(),
            name: ev.name || 'Event name',
            description: ev.description || '',
          })}
        </div>
        <div class="field">
          <label for="ev-slug">Slug (public URL)</label>
          <input id="ev-slug" value="${esc(ev.slug || '')}" required />
        </div>
        <div class="field">
          <label for="ev-occasion">Occasion</label>
          <select id="ev-occasion">
            ${OCCASIONS.map((o) =>
              `<option value="${esc(o.value)}" ${(ev.occasionType || 'Birthday') === o.value ? 'selected' : ''}>${esc(o.value)}</option>`).join('')}
            <option value="Other" ${ev.occasionType && !OCCASIONS.some((o) => o.value === ev.occasionType) ? 'selected' : ''}>Other</option>
          </select>
        </div>
        <div class="field" id="ev-occasion-custom-wrap" ${ev.occasionType && !OCCASIONS.some((o) => o.value === ev.occasionType) ? '' : 'hidden'}>
          <label for="ev-occasion-custom">Custom occasion</label>
          <input id="ev-occasion-custom" value="${esc(ev.occasionType && !OCCASIONS.some((o) => o.value === ev.occasionType) ? ev.occasionType : '')}" placeholder="Engagement, christening…" />
        </div>
        <div class="field">
          <label for="ev-date">Event date</label>
          <input id="ev-date" type="date" value="${esc(ev.eventDate || '')}" />
        </div>
        <div class="field">
          <label for="ev-time">Start time</label>
          <input id="ev-time" type="time" value="${esc(ev.startTime || '')}" />
        </div>
        <div class="field span-2">
          <label for="ev-venue">Place</label>
          <input id="ev-venue" value="${esc(ev.venue || '')}" placeholder="The backyard, 12 King St…" />
        </div>
        <div class="field span-2">
          <label>Running order</label>
          <p class="hint">Optional. Guests see a Schedule tile once a row has a title. Times are shown as written.</p>
          <div id="schedule-editor">${scheduleEditorRows(ev.schedule)}</div>
          <button type="button" class="btn btn-ghost btn-sm" id="add-schedule">Add a moment</button>
        </div>
        <div class="field">
          <label for="ev-status">Status</label>
          <select id="ev-status">
            ${['draft', 'active', 'ended'].map((s) =>
              `<option value="${s}" ${ev.status === s ? 'selected' : ''}>${esc(statusLabel(s))}</option>`).join('')}
          </select>
        </div>
        <div class="field span-2">
          <label>Header emoji</label>
          <p class="hint">Shown next to the event name. Tap one below — you do not type it.</p>
          <input type="hidden" id="ev-emoji" value="${esc(ev.headerEmoji || '🎉')}" />
          <div class="emoji-grid" id="emoji-grid" role="group" aria-label="Header emoji">
            ${HEADER_EMOJIS.map((em) =>
              `<button type="button" class="emoji-pick ${(ev.headerEmoji || '🎉') === em ? 'selected' : ''}" data-emoji="${esc(em)}" aria-pressed="${(ev.headerEmoji || '🎉') === em ? 'true' : 'false'}">${em}</button>`).join('')}
          </div>
        </div>
        <p class="hint span-2">Draft tells guests the event is not activated yet. Live is open at /e/slug. Ended shows “this event has ended”.</p>
        <div class="span-2">
          <h2 class="section-title">Guest features</h2>
          <p class="hint">Turn on what guests can open from the event home page.</p>
          <div class="feature-grid">
            <label class="feature-card">
              <input type="checkbox" id="ev-quiz" ${ev.enableQuiz !== false ? 'checked' : ''} />
              <span>
                <strong>Quiz</strong>
                <small>Name form and questions</small>
              </span>
            </label>
            <label class="feature-card">
              <input type="checkbox" id="ev-gallery" ${ev.enableGallery !== false ? 'checked' : ''} />
              <span>
                <strong>Photo &amp; video gallery</strong>
                <small>Guests add their own photos and videos</small>
              </span>
            </label>
            <label class="feature-card">
              <input type="checkbox" id="ev-music" ${ev.enableMusic !== false ? 'checked' : ''} />
              <span>
                <strong>Music player</strong>
                <small>Music tile on the event page. Plays MP3s from the Media tab.</small>
              </span>
            </label>
            <label class="feature-card">
              <input type="checkbox" id="ev-hof" ${ev.enableLeaderboard !== false ? 'checked' : ''} />
              <span>
                <strong>Hall of Fame</strong>
                <small>Quiz leaderboard from the event home page</small>
              </span>
            </label>
            <label class="feature-card">
              <input type="checkbox" id="ev-rsvp" ${ev.enableRsvp !== false ? 'checked' : ''} />
              <span>
                <strong>RSVP</strong>
                <small>Guests say if they can come, and how many</small>
              </span>
            </label>
            <label class="feature-card">
              <input type="checkbox" id="ev-guestbook" ${ev.enableGuestbook ? 'checked' : ''} />
              <span>
                <strong>Guest book</strong>
                <small>Guests sign their name and leave a message</small>
              </span>
            </label>
          </div>
          <p class="hint">Guests land on a home page with the event name, description, and tiles for each feature you turn on.</p>
        </div>
        <div class="span-2">
          <h2 class="section-title">Colour theme</h2>
          <p class="hint">Pick a look for the public quiz. Open Advanced if you want to tweak individual colours.</p>
          <input type="hidden" id="ev-preset" value="${esc(selectedTheme)}" />
          <div class="theme-grid" id="theme-grid" role="radiogroup" aria-label="Colour theme">
            ${themeCards}
            <button type="button" class="theme-card ${selectedTheme === 'custom' ? 'selected' : ''}" data-theme="custom" role="radio" aria-checked="${selectedTheme === 'custom' ? 'true' : 'false'}">
              <span class="theme-swatch" aria-hidden="true">
                <span style="background:${esc(theme.primaryRed)}"></span>
                <span style="background:${esc(theme.accentOrange)}"></span>
                <span style="background:${esc(theme.highlightPink)}"></span>
                <span style="background:${esc(theme.bgEarth)}"></span>
              </span>
              <strong>Custom</strong>
            </button>
          </div>
        </div>
        <details class="advanced-colors span-2" id="advanced-colors" ${selectedTheme === 'custom' ? 'open' : ''}>
          <summary>Advanced colours</summary>
          <p class="hint">These fill in from the theme above. Changing them switches the event to Custom.</p>
          <div class="form-grid">${colors}</div>
        </details>
      </div>
      <div class="row" style="margin-top:18px">
        <button class="btn btn-primary" id="save-event" type="button">${isNew ? 'Create event' : 'Save event'}</button>
      </div>`;
  }

  function quizFields(quiz) {
    const q = quiz || {};
    const audio = q.audio || {};
    const tiers = (q.scoreTiers && q.scoreTiers.length) ? q.scoreTiers : [{ minPercent: 0, maxPercent: 100, title: '', message: '' }];
    const musicOpts = (name) => {
      const cur = name || '';
      const files = state.media.music || [];
      const extra = cur && !files.some((f) => f.name === cur) ? `<option value="${esc(cur)}" selected>${esc(cur)}</option>` : '';
      return `<option value="">None</option>${extra}` + files.map((f) =>
        `<option value="${esc(f.name)}" ${f.name === cur ? 'selected' : ''}>${esc(f.name)}</option>`).join('');
    };

    function playlistPicker(selected) {
      const picked = new Set((Array.isArray(selected) ? selected : []).map(String));
      const files = state.media.music || [];
      if (!files.length && !picked.size) {
        return '<p class="hint">Upload MP3s on the Media tab. They play for guests automatically. Tick tracks here only to shorten the playlist.</p>';
      }
      const extra = [...picked].filter((n) => n && !files.some((f) => f.name === n));
      const items = files.map((f) => f.name).concat(extra);
      return `<div class="playlist-picks">${items.map((name) => `
        <label class="check playlist-check">
          <input type="checkbox" class="playlist-track" value="${esc(name)}" ${picked.has(name) ? 'checked' : ''} />
          ${esc(name)}
        </label>`).join('')}</div>`;
    }

    return `
      <h2 class="section-title">Quiz copy</h2>
      <div class="form-grid">
        <div class="field span-2">
          <label for="quiz-title">Title</label>
          <input id="quiz-title" value="${esc(q.title || '')}" />
        </div>
        <div class="field">
          <label for="quiz-subtitle">Subtitle</label>
          <input id="quiz-subtitle" value="${esc(q.subtitle || '')}" />
        </div>
        <div class="field">
          <label for="quiz-honoree">Honoree</label>
          <input id="quiz-honoree" value="${esc(q.honoree || '')}" />
        </div>
        <div class="field span-2">
          <label for="quiz-welcome">Welcome message</label>
          <textarea id="quiz-welcome">${esc(q.welcomeMessage || '')}</textarea>
        </div>
      </div>

      <h2 class="section-title" style="margin-top:28px">Audio cues</h2>
      <p class="hint">Sound effects for this quiz. Upload tracks on the Media tab. Correct and wrong sounds stay out of the guest player unless you tick them below.</p>
      <div class="form-grid">
        <div class="field">
          <label for="audio-bg">Background</label>
          <select id="audio-bg">${musicOpts(audio.backgroundMusic)}</select>
        </div>
        <div class="field">
          <label for="audio-ok">Correct</label>
          <select id="audio-ok">${musicOpts(audio.correctSound)}</select>
        </div>
        <div class="field">
          <label for="audio-bad">Wrong</label>
          <select id="audio-bad">${musicOpts(audio.wrongSound)}</select>
        </div>
      </div>

      <h2 class="section-title" style="margin-top:28px">Guest playlist</h2>
      <p class="hint">Guests get the music player as soon as you upload MP3s and Music player is on. Leave every box unticked to play all of those uploads. Tick tracks only when you want a shorter playlist. Background music is included with a shorter list.</p>
      ${playlistPicker(audio.playlist)}

      <h2 class="section-title" style="margin-top:28px">Score tiers</h2>
      <p class="hint">Guests land on the first tier whose percent range includes their score.</p>
      <div id="tier-list">${tiers.map((t, i) => tierRow(t, i)).join('')}</div>
      <div class="row" style="margin-top:10px">
        <button class="btn btn-ghost btn-sm" type="button" id="add-tier">Add tier</button>
        <button class="btn btn-ghost btn-sm" type="button" id="default-tiers">Insert defaults</button>
      </div>
      <div class="row" style="margin-top:22px">
        <button class="btn btn-primary" id="save-quiz" type="button">Save quiz</button>
      </div>`;
  }

  function tierRow(t, i) {
    return `
      <div class="card" data-tier="${i}" style="margin-bottom:10px">
        <div class="form-grid">
          <div class="field"><label for="tier-min-${i}">Min %</label><input id="tier-min-${i}" type="number" min="0" max="100" class="tier-min" value="${esc(t.minPercent)}" /></div>
          <div class="field"><label for="tier-max-${i}">Max %</label><input id="tier-max-${i}" type="number" min="0" max="100" class="tier-max" value="${esc(t.maxPercent)}" /></div>
          <div class="field span-2"><label for="tier-title-${i}">Title</label><input id="tier-title-${i}" class="tier-title" value="${esc(t.title || '')}" /></div>
          <div class="field span-2"><label for="tier-message-${i}">Message</label><input id="tier-message-${i}" class="tier-message" value="${esc(t.message || '')}" /></div>
        </div>
        <button class="btn btn-ghost btn-sm" type="button" data-remove-tier style="margin-top:10px">Remove</button>
      </div>`;
  }

  function questionCard(q, index, total) {
    const options = (q.options && q.options.length ? q.options : ['', '', '', '']).slice();
    while (options.length < 2) options.push('');
    const letters = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
    return `
      <article class="card q-card" data-qid="${esc(q.id)}">
        <div class="q-head">
          <h3>Question ${index + 1}</h3>
          <div class="row">
            <button class="btn btn-ghost btn-sm" type="button" data-move="up" ${index === 0 ? 'disabled' : ''}>Up</button>
            <button class="btn btn-ghost btn-sm" type="button" data-move="down" ${index === total - 1 ? 'disabled' : ''}>Down</button>
            <button class="btn btn-danger btn-sm" type="button" data-del-q>Delete</button>
          </div>
        </div>
        <div class="form-grid">
          <div class="field span-2">
            <label>Question</label>
            <textarea class="q-text">${esc(q.question || '')}</textarea>
          </div>
          <div class="field">
            <label>Asked by</label>
            <input class="q-by" value="${esc(q.submittedBy || '')}" />
          </div>
          <div class="field">
            <label>Type</label>
            <select class="q-type">
              <option value="text" ${q.type !== 'photo' ? 'selected' : ''}>Text</option>
              <option value="photo" ${q.type === 'photo' ? 'selected' : ''}>Photo</option>
            </select>
          </div>
          <div class="field span-2">
            <label>Image</label>
            <div class="path-pick">
              <input class="q-image" value="${esc(q.image || '')}" placeholder="/images/…" />
              <button class="btn btn-ghost btn-sm" type="button" data-pick="image" data-target-class="q-image">Browse</button>
            </div>
          </div>
          <div class="field">
            <label>Fun fact (shown after answer)</label>
            <input class="q-fact" value="${esc(q.funFact || '')}" />
          </div>
          <div class="field">
            <label>Audio clip</label>
            <input class="q-audio" value="${esc(q.audioClip || '')}" placeholder="optional.mp3" />
          </div>
        </div>
        <p class="hint" style="margin-top:12px">Select the radio next to the correct answer.</p>
        <div class="options-edit">
          ${options.map((opt, i) => `
            <div class="opt-row">
              <input type="radio" name="correct-${esc(q.id)}" ${Number(q.correctIndex) === i ? 'checked' : ''} />
              <input class="q-opt" value="${esc(opt)}" placeholder="Option ${letters[i] || i + 1}" />
              <button class="btn btn-ghost btn-sm" type="button" data-remove-opt ${options.length <= 2 ? 'disabled' : ''}>Remove</button>
            </div>`).join('')}
        </div>
        <div class="row" style="margin-top:10px">
          <button class="btn btn-ghost btn-sm" type="button" data-add-opt>Add option</button>
          <button class="btn btn-primary btn-sm" type="button" data-save-q>Save question</button>
        </div>
      </article>`;
  }

  function scoresPanel(data) {
    if (!data) return '<p class="meta">Loading scores…</p>';
    const rows = data.scores || [];
    const table = rows.length ? `
      <div class="table-wrap">
        <table class="scores-table">
          <thead><tr><th>#</th><th>Name</th><th>Score</th><th>%</th><th>When</th></tr></thead>
          <tbody>
            ${rows.map((s, i) => `
              <tr>
                <td>${i + 1}</td>
                <td>${esc(s.name)}</td>
                <td>${s.score} / ${s.totalQuestions}</td>
                <td>${s.percent}%</td>
                <td class="meta">${esc(formatScoreDate(s.createdAt))}</td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>` : '<p class="empty">No scores yet. Play the public quiz to populate the Hall of Fame.</p>';

    return `
      <div class="row" style="justify-content:space-between;margin-bottom:14px;flex-wrap:wrap;gap:8px">
        <p class="hint" style="margin:0">${data.count || 0} player${(data.count || 0) === 1 ? '' : 's'}</p>
        <div class="row" style="gap:8px">
          <button class="btn btn-ghost btn-sm" type="button" id="scores-csv" ${rows.length ? '' : 'disabled'}>Download CSV</button>
          <button class="btn btn-ghost btn-sm" type="button" id="scores-reset" ${rows.length ? '' : 'disabled'}>Reset scores</button>
        </div>
      </div>
      ${table}`;
  }

  function guestbookPanel(data) {
    if (!data) return '<p class="meta">Loading guest book…</p>';
    const rows = data.entries || [];
    const list = rows.length ? `
      <div class="gb-admin-list">
        ${rows.map((e) => `
          <article class="card">
            <div class="row" style="justify-content:space-between;align-items:flex-start">
              <div>
                <div class="row" style="align-items:center;gap:8px">
                  ${adminAvatar(e.avatar)}
                  <strong>${esc(e.name)}</strong>
                </div>
                <p class="meta">${esc(formatScoreDate(e.createdAt))}</p>
                <p style="margin-top:8px">${esc(e.message)}</p>
              </div>
              <button class="btn btn-ghost btn-sm" type="button" data-del-gb="${esc(e.id)}">Delete</button>
            </div>
          </article>`).join('')}
      </div>` : '<p class="empty">No messages yet. Guests sign when Guest book is turned on.</p>';
    return `
      <p class="hint">Messages guests left on the public page. Delete anything you do not want shown.</p>
      ${list}`;
  }

  function formatScoreDate(iso) {
    if (!iso) return '';
    const d = new Date(iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z');
    if (Number.isNaN(d.getTime())) return String(iso);
    return d.toLocaleString('en-AU');
  }

  async function loadScores() {
    try {
      const data = await api('/events/' + state.eventId + '/scores');
      if (state.detail) {
        state.detail.scores = data;
        if (state.detail.event) state.detail.event.scoreCount = data.count;
      }
    } catch (err) {
      toast(err.message, 'err');
      if (state.detail) state.detail.scores = { count: 0, scores: [] };
    }
  }

  function rsvpPanel(data) {
    if (!data) return '<p class="meta">Loading RSVPs…</p>';
    const summary = data.summary || { yes: 0, no: 0, maybe: 0, coming: 0 };
    const rows = data.entries || [];
    const label = { yes: 'Coming', maybe: 'Maybe', no: 'Can’t come' };
    const list = rows.length ? `
      <div class="gb-admin-list">
        ${rows.map((e) => `
          <article class="card">
            <div class="row" style="justify-content:space-between;align-items:flex-start">
              <div>
                <strong>${esc(e.name)}</strong>
                <p class="meta">${esc(label[e.status] || e.status)}${e.status === 'no' ? '' : ` · ${e.partySize} ${e.partySize === 1 ? 'person' : 'people'}`}</p>
                ${e.note ? `<p style="margin-top:8px">${esc(e.note)}</p>` : ''}
              </div>
              <button class="btn btn-ghost btn-sm" type="button" data-del-rsvp="${esc(e.id)}">Delete</button>
            </div>
          </article>`).join('')}
      </div>` : '<p class="empty">No RSVPs yet. Guests reply from the event page when RSVP is turned on.</p>';
    return `
      <p class="hint">${summary.coming} coming · ${summary.yes} yes · ${summary.maybe} maybe · ${summary.no} no. Notes stay here and are not shown to other guests.</p>
      ${list}`;
  }

  function requestsPanel(data) {
    if (!data) return '<p class="meta">Loading song requests…</p>';
    const rows = data.requests || [];
    const list = rows.length ? `
      <div class="gb-admin-list">
        ${rows.map((e) => `
          <article class="card">
            <div class="row" style="justify-content:space-between;align-items:flex-start">
              <div>
                <strong>${esc(e.title)}</strong>
                <p class="meta">${esc(e.name)}</p>
                ${e.note ? `<p style="margin-top:8px">${esc(e.note)}</p>` : ''}
              </div>
              <button class="btn btn-ghost btn-sm" type="button" data-del-request="${esc(e.id)}">Delete</button>
            </div>
          </article>`).join('')}
      </div>` : '<p class="empty">No song requests yet. Guests can ask for a song from the Music page.</p>';
    return `
      <p class="hint">${rows.length} request${rows.length === 1 ? '' : 's'}. Guests see the same list on the Music page.</p>
      ${list}`;
  }

  async function loadRequests() {
    try {
      const data = await api('/events/' + state.eventId + '/requests');
      if (state.detail) {
        state.detail.requests = data;
        if (state.detail.event) state.detail.event.requestCount = data.count;
      }
    } catch (err) {
      toast(err.message, 'err');
      if (state.detail) state.detail.requests = { count: 0, requests: [] };
    }
  }

  async function loadRsvp() {
    try {
      const data = await api('/events/' + state.eventId + '/rsvp');
      if (state.detail) {
        state.detail.rsvp = data;
        if (state.detail.event && data.summary) state.detail.event.rsvpComing = data.summary.coming || 0;
      }
    } catch (err) {
      toast(err.message, 'err');
      if (state.detail) state.detail.rsvp = { count: 0, summary: { yes: 0, no: 0, maybe: 0, coming: 0 }, entries: [] };
    }
  }

  async function loadGuestbook() {
    try {
      const data = await api('/events/' + state.eventId + '/guestbook');
      if (state.detail) {
        state.detail.guestbook = data;
        if (state.detail.event) state.detail.event.guestbookCount = data.count;
      }
    } catch (err) {
      toast(err.message, 'err');
      if (state.detail) state.detail.guestbook = { count: 0, entries: [] };
    }
  }

  function downloadScoresCsv() {
    const rows = (state.detail && state.detail.scores && state.detail.scores.scores) || [];
    const slug = (state.detail && state.detail.event && state.detail.event.slug) || 'event';
    const lines = ['Name,Score,Total,Percent,Submitted'];
    for (const s of rows) {
      const name = String(s.name || '').replace(/"/g, '""');
      const when = String(s.createdAt || '').replace(/"/g, '""');
      lines.push(`"${name}",${s.score},${s.totalQuestions},${s.percent},"${when}"`);
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = slug + '-scores.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  }

  async function resetScores() {
    const count = (state.detail && state.detail.scores && state.detail.scores.count) || 0;
    if (!confirm(`Permanently delete all ${count} score${count === 1 ? '' : 's'} for this event?`)) return;
    try {
      await api('/events/' + state.eventId + '/scores', { method: 'DELETE' });
      toast('Scores reset');
      await loadScores();
      renderEditor();
    } catch (err) { toast(err.message, 'err'); }
  }

  function renderEditor() {
    const isNew = state.eventId === 'new';
    const detail = state.detail || { event: Object.assign({}, DEFAULT_EVENT), quiz: null, questions: [] };
    const ev = detail.event || {};
    const tabs = isNew ? '' : `
      <div class="tabs">
        <button class="tab ${state.tab === 'event' ? 'active' : ''}" data-tab="event">Event</button>
        <button class="tab ${state.tab === 'quiz' ? 'active' : ''}" data-tab="quiz">Quiz</button>
        <button class="tab ${state.tab === 'questions' ? 'active' : ''}" data-tab="questions">Questions (${(detail.questions || []).length})</button>
        <button class="tab ${state.tab === 'guestbook' ? 'active' : ''}" data-tab="guestbook">Guest book (${ev.guestbookCount || (detail.guestbook && detail.guestbook.count) || 0})</button>
        <button class="tab ${state.tab === 'rsvp' ? 'active' : ''}" data-tab="rsvp">RSVPs (${ev.rsvpComing || (detail.rsvp && detail.rsvp.summary && detail.rsvp.summary.coming) || 0} coming)</button>
        <button class="tab ${state.tab === 'requests' ? 'active' : ''}" data-tab="requests">Song requests (${ev.requestCount || (detail.requests && detail.requests.count) || (detail.requests && detail.requests.requests && detail.requests.requests.length) || 0})</button>
        <button class="tab ${state.tab === 'media' ? 'active' : ''}" data-tab="media">Media</button>
        <button class="tab ${state.tab === 'scores' ? 'active' : ''}" data-tab="scores">Scores (${ev.scoreCount || (detail.scores && detail.scores.count) || 0})</button>
      </div>`;

    let body = '';
    if (isNew || state.tab === 'event') body = eventFields(ev, isNew);
    else if (state.tab === 'quiz') body = quizFields(detail.quiz);
    else if (state.tab === 'scores') body = scoresPanel(detail.scores);
    else if (state.tab === 'guestbook') body = guestbookPanel(detail.guestbook);
    else if (state.tab === 'rsvp') body = rsvpPanel(detail.rsvp);
    else if (state.tab === 'requests') body = requestsPanel(detail.requests);
    else if (state.tab === 'media') body = mediaPanel();
    else {
      const qs = detail.questions || [];
      body = `
        <div class="row" style="margin-bottom:14px">
          <button class="btn btn-primary" type="button" id="add-question">Add question</button>
        </div>
        <div class="grid" style="gap:14px">${qs.map((q, i) => questionCard(q, i, qs.length)).join('') || '<p class="empty">No questions yet.</p>'}</div>`;
    }

    $app.innerHTML = `
      <div class="shell">
        ${nav('events')}
        <main class="content">
          <div class="page-head">
            <div>
              <button class="btn btn-ghost btn-sm" data-go="/admin" style="margin-bottom:8px">← All events</button>
              <h1>${isNew ? 'New event' : esc(ev.name || 'Event')}</h1>
              ${isNew ? '<p class="sub">Name the event, write a short description, pick a colour theme, and choose guest features.</p>' : `<p class="sub"><a href="/e/${esc(ev.slug || '')}" target="_blank" rel="noopener">/e/${esc(ev.slug || '')}</a></p>`}
            </div>
            ${!isNew && ev.slug ? `<div class="row" style="gap:8px;flex-wrap:wrap">
              <a class="btn btn-ghost" href="/e/${esc(ev.slug)}" target="_blank" rel="noopener">Open public quiz</a>
              <button class="btn btn-ghost" type="button" id="editor-qr">QR code</button>
              <button class="btn btn-ghost" type="button" id="editor-dup">Duplicate</button>
            </div>` : ''}
          </div>
          ${tabs}
          ${body}
        </main>
      </div>`;
    bindShell();
    bindEditor(isNew);
  }

  function bindEditor(isNew) {
    $app.querySelectorAll('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        syncEventDraft();
        state.tab = btn.getAttribute('data-tab');
        if (state.tab === 'scores' && !(state.detail && state.detail.scores)) await loadScores();
        if (state.tab === 'guestbook' && !(state.detail && state.detail.guestbook)) await loadGuestbook();
        if (state.tab === 'rsvp' && !(state.detail && state.detail.rsvp)) await loadRsvp();
        if (state.tab === 'requests' && !(state.detail && state.detail.requests)) await loadRequests();
        if (state.tab === 'media') await loadMedia();
        renderEditor();
      });
    });
    const slugSource = $app.querySelector('[data-slug-source]');
    if (slugSource) {
      slugSource.addEventListener('input', () => {
        const slugEl = document.getElementById('ev-slug');
        if (slugEl && !slugEl.dataset.touched) slugEl.value = slugify(slugSource.value);
      });
      const slugEl = document.getElementById('ev-slug');
      if (slugEl) slugEl.addEventListener('input', () => { slugEl.dataset.touched = '1'; });
    }
    $app.querySelectorAll('[data-sync]').forEach((picker) => {
      picker.addEventListener('input', () => {
        const t = document.getElementById(picker.getAttribute('data-sync'));
        if (t) t.value = picker.value;
        markThemeCustomIfTweaked();
      });
    });
    THEME_FIELDS.forEach(([key]) => {
      const text = document.getElementById('theme-' + key);
      if (!text) return;
      text.addEventListener('input', () => {
        const picker = document.getElementById('theme-' + key + '-picker');
        if (picker && /^#[0-9a-fA-F]{6}$/.test(text.value.trim())) picker.value = text.value.trim();
        markThemeCustomIfTweaked();
      });
    });
    $app.querySelectorAll('[data-theme]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-theme');
        if (id === 'custom') {
          const sel = document.getElementById('ev-preset');
          if (sel) sel.value = 'custom';
          markThemeSelected('custom');
          const adv = document.getElementById('advanced-colors');
          if (adv) adv.open = true;
          return;
        }
        applyColorTheme(id);
      });
    });
    $app.querySelectorAll('[data-emoji]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const em = btn.getAttribute('data-emoji');
        const hidden = document.getElementById('ev-emoji');
        if (hidden) hidden.value = em;
        $app.querySelectorAll('[data-emoji]').forEach((b) => {
          const on = b.getAttribute('data-emoji') === em;
          b.classList.toggle('selected', on);
          b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
      });
    });
    bindEventLook();
    const saveEv = document.getElementById('save-event');
    if (saveEv) saveEv.addEventListener('click', () => saveEvent(isNew));
    const occasion = document.getElementById('ev-occasion');
    if (occasion) occasion.addEventListener('change', syncOccasionUi);
    document.getElementById('add-schedule')?.addEventListener('click', () => {
      document.getElementById('schedule-editor')?.insertAdjacentHTML('beforeend', scheduleEditorRows([{}]));
    });
    document.getElementById('schedule-editor')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-remove-schedule]');
      if (!btn) return;
      const row = btn.closest('[data-schedule-row]');
      if (document.querySelectorAll('[data-schedule-row]').length <= 1) {
        row.querySelectorAll('input').forEach((input) => { input.value = ''; });
        return;
      }
      row.remove();
    });

    const saveQuiz = document.getElementById('save-quiz');
    if (saveQuiz) saveQuiz.addEventListener('click', saveQuizCopy);
    const addTier = document.getElementById('add-tier');
    if (addTier) addTier.addEventListener('click', () => {
      document.getElementById('tier-list').insertAdjacentHTML('beforeend', tierRow({ minPercent: 0, maxPercent: 100, title: '', message: '' }, Date.now()));
      bindTiers();
    });
    const defTiers = document.getElementById('default-tiers');
    if (defTiers) defTiers.addEventListener('click', () => {
      document.getElementById('tier-list').innerHTML = DEFAULT_TIERS.map((t, i) => tierRow(t, i)).join('');
      bindTiers();
    });
    bindTiers();

    document.getElementById('editor-qr')?.addEventListener('click', () => {
      const ev = state.detail && state.detail.event;
      if (!ev || !ev.slug) return;
      showQrModal(ev.id, ev.name || 'Event', location.origin + '/e/' + ev.slug);
    });
    document.getElementById('editor-dup')?.addEventListener('click', () => {
      if (state.eventId) duplicateEvent(state.eventId);
    });
    document.getElementById('scores-csv')?.addEventListener('click', downloadScoresCsv);
    document.getElementById('scores-reset')?.addEventListener('click', resetScores);
    if (state.tab === 'media') {
      bindDropzones(true);
      bindMediaDeletes();
    }
    $app.querySelectorAll('[data-del-rsvp]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('Delete this RSVP?')) return;
        try {
          await api('/events/' + state.eventId + '/rsvp/' + btn.getAttribute('data-del-rsvp'), { method: 'DELETE' });
          toast('RSVP deleted');
          await loadRsvp();
          renderEditor();
        } catch (err) { toast(err.message, 'err'); }
      });
    });
    $app.querySelectorAll('[data-del-request]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('Delete this song request?')) return;
        try {
          await api('/events/' + state.eventId + '/requests/' + btn.getAttribute('data-del-request'), { method: 'DELETE' });
          toast('Request deleted');
          await loadRequests();
          renderEditor();
        } catch (err) { toast(err.message, 'err'); }
      });
    });
    $app.querySelectorAll('[data-del-gb]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('Delete this guest book message?')) return;
        try {
          await api('/events/' + state.eventId + '/guestbook/' + btn.getAttribute('data-del-gb'), { method: 'DELETE' });
          toast('Message deleted');
          await loadGuestbook();
          renderEditor();
        } catch (err) { toast(err.message, 'err'); }
      });
    });

    $app.querySelectorAll('[data-pick]').forEach((btn) => {
      btn.addEventListener('click', () => openPicker(btn.getAttribute('data-pick'), (url) => {
        const id = btn.getAttribute('data-target');
        if (id) {
          const el = document.getElementById(id);
          if (el) el.value = url;
          return;
        }
        const card = btn.closest('.q-card');
        const input = card && card.querySelector('.' + btn.getAttribute('data-target-class'));
        if (input) input.value = url;
      }));
    });

    const addQ = document.getElementById('add-question');
    if (addQ) addQ.addEventListener('click', addQuestion);

    $app.querySelectorAll('.q-card').forEach((card) => bindQuestionCard(card));
  }

  function polaroidFigure(i) {
    return document.querySelector('#look-stage [data-polaroid="' + i + '"]');
  }

  function setPolaroidSrc(i, url) {
    const fig = polaroidFigure(i);
    if (!fig) return;
    const hidden = fig.querySelector('[data-photo-src]');
    if (hidden) hidden.value = url || '';
    const photo = fig.querySelector('[data-polaroid-photo]');
    if (photo) {
      photo.innerHTML = mediaThumbHtml(url);
      photo.title = url ? 'View larger' : 'Add a photo';
    }
    fig.classList.toggle('has-photo', !!url);
    const change = fig.querySelector('[data-pick-polaroid]');
    if (change) change.hidden = !url;
    const list = ensurePolaroidList();
    if (list[i]) list[i].src = url || '';
  }

  function setPolaroidSize(i, scale) {
    const size = polaroidScale(scale);
    const fig = polaroidFigure(i);
    if (!fig) return;
    fig.dataset.size = String(size);
    fig.style.width = polaroidWidth(size) + 'px';
    const hidden = fig.querySelector('[data-photo-size]');
    if (hidden) hidden.value = String(size);
    const list = ensurePolaroidList();
    if (list[i]) list[i].size = size;
  }

  function openPhotoLightbox(src, caption) {
    if (!src) return;
    const media = isMediaVideo(src)
      ? `<video src="${esc(src)}" controls playsinline></video>`
      : `<img src="${esc(src)}" alt="${esc(caption || '')}" />`;
    $modal.innerHTML = `
      <div class="modal-backdrop" data-close-modal>
        <div class="modal photo-lightbox" role="dialog" aria-modal="true" aria-label="Photo">
          <button class="btn btn-ghost" type="button" data-close-modal>Close</button>
          ${media}
          ${caption ? `<p>${esc(caption)}</p>` : ''}
        </div>
      </div>`;
    const close = () => { $modal.innerHTML = ''; document.removeEventListener('keydown', onKey); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    $modal.querySelectorAll('[data-close-modal]').forEach((el) => {
      el.addEventListener('click', (e) => {
        if (e.target === el) close();
      });
    });
  }

  function stopBgPreview() {
    if (bgPreviewTimer) {
      clearInterval(bgPreviewTimer);
      bgPreviewTimer = null;
    }
  }

  function paintStageBackgrounds(urls) {
    stopBgPreview();
    const layers = [document.getElementById('stage-bg-a'), document.getElementById('stage-bg-b')];
    if (!layers[0] || !layers[1]) return;
    const list = (urls || []).filter(Boolean);
    const setImg = (el, url) => {
      el.style.backgroundImage = url ? 'url("' + String(url).replace(/"/g, '\\"') + '")' : '';
    };
    layers.forEach((el) => el.classList.remove('is-on'));
    if (!list.length) return;
    setImg(layers[0], list[0]);
    layers[0].classList.add('is-on');
    if (list.length < 2) return;
    let shown = 0;
    bgPreviewTimer = setInterval(() => {
      if (!document.getElementById('stage-bg-a')) {
        stopBgPreview();
        return;
      }
      const next = (shown + 1) % list.length;
      const incoming = layers[0].classList.contains('is-on') ? layers[1] : layers[0];
      const outgoing = incoming === layers[0] ? layers[1] : layers[0];
      setImg(incoming, list[next]);
      incoming.classList.add('is-on');
      outgoing.classList.remove('is-on');
      shown = next;
    }, 5000);
  }

  function refreshPolaroids(next, pickIndex) {
    refreshLook(next, readBackgroundsFromDom() || backgroundList(), pickIndex);
  }

  function refreshLook(photos, backgrounds, pickIndex) {
    syncEventDraft();
    ensurePolaroidList();
    state.detail.quiz.ecard.photos = photos;
    state.detail.quiz.ecard.backgrounds = backgrounds;
    state.detail.quiz.heroImage = (backgrounds && backgrounds[0]) || '';
    state.detail._polaroidsReady = true;
    renderEditor();
    if (pickIndex != null) openPicker('image', (url) => setPolaroidSrc(pickIndex, url));
  }

  function bindEventLook() {
    $app.querySelectorAll('[data-polaroid-photo]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const i = Number(btn.getAttribute('data-polaroid-photo'));
        const fig = polaroidFigure(i);
        const src = fig && fig.querySelector('[data-photo-src]') ? fig.querySelector('[data-photo-src]').value : '';
        if (!src) {
          openPicker('image', (url) => setPolaroidSrc(i, url));
          return;
        }
        const cap = fig.querySelector('[data-photo-cap]');
        openPhotoLightbox(src, cap ? cap.value : '');
      });
    });
    $app.querySelectorAll('[data-polaroid-size]').forEach((input) => {
      const apply = () => setPolaroidSize(Number(input.getAttribute('data-polaroid-size')), input.value);
      input.addEventListener('input', apply);
      input.addEventListener('change', apply);
    });
    $app.querySelectorAll('[data-pick-polaroid]').forEach((btn) => {
      btn.addEventListener('click', () => {
        openPicker('image', (url) => setPolaroidSrc(Number(btn.getAttribute('data-pick-polaroid')), url));
      });
    });
    $app.querySelectorAll('[data-remove-polaroid]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const i = Number(btn.getAttribute('data-remove-polaroid'));
        const list = readPolaroidsFromDom();
        list.splice(i, 1);
        refreshPolaroids(list);
      });
    });
    document.getElementById('add-polaroid')?.addEventListener('click', () => {
      const list = readPolaroidsFromDom();
      if (list.length >= MAX_POLAROIDS) return;
      list.push({ src: '', caption: '', size: 100 });
      refreshPolaroids(list, list.length - 1);
    });
    document.getElementById('add-bg')?.addEventListener('click', () => {
      if (backgroundList().length >= MAX_BACKGROUNDS) return;
      openPicker('image', (url) => {
        const list = readBackgroundsFromDom() || backgroundList();
        if (!url || list.includes(url) || list.length >= MAX_BACKGROUNDS) return;
        list.push(url);
        refreshLook(readPolaroidsFromDom(), list);
      });
    });
    $app.querySelectorAll('[data-remove-bg]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const list = readBackgroundsFromDom() || [];
        list.splice(Number(btn.getAttribute('data-remove-bg')), 1);
        refreshLook(readPolaroidsFromDom(), list);
      });
    });
    paintStageBackgrounds(readBackgroundsFromDom() || backgroundList());
    const name = document.getElementById('ev-name');
    const desc = document.getElementById('ev-description');
    const outName = document.getElementById('look-name');
    const outDesc = document.getElementById('look-desc');
    if (name && outName) name.addEventListener('input', () => { outName.textContent = name.value.trim() || 'Event name'; });
    if (desc && outDesc) desc.addEventListener('input', () => { outDesc.textContent = desc.value.trim() || 'Guests see your description here.'; });
  }

  function bindTiers() {
    document.querySelectorAll('[data-remove-tier]').forEach((btn) => {
      btn.onclick = () => {
        const list = document.getElementById('tier-list');
        if (list.children.length <= 1) return;
        btn.closest('[data-tier]').remove();
      };
    });
  }

  function readTiers() {
    return Array.from(document.querySelectorAll('#tier-list [data-tier]')).map((el) => ({
      minPercent: Number(el.querySelector('.tier-min').value),
      maxPercent: Number(el.querySelector('.tier-max').value),
      title: el.querySelector('.tier-title').value,
      message: el.querySelector('.tier-message').value,
    }));
  }

  function markThemeSelected(id) {
    $app.querySelectorAll('[data-theme]').forEach((btn) => {
      const on = btn.getAttribute('data-theme') === id;
      btn.classList.toggle('selected', on);
      btn.setAttribute('aria-checked', on ? 'true' : 'false');
    });
  }

  function applyColorTheme(id) {
    const preset = COLOR_THEMES[id];
    if (!preset) return false;
    THEME_FIELDS.forEach(([key]) => {
      const hex = preset.theme[key];
      const text = document.getElementById('theme-' + key);
      const picker = document.getElementById('theme-' + key + '-picker');
      if (text && hex) text.value = hex;
      if (picker && hex) picker.value = hex;
    });
    const sel = document.getElementById('ev-preset');
    if (sel) sel.value = id;
    markThemeSelected(id);
    const customCard = $app.querySelector('[data-theme="custom"] .theme-swatch');
    if (customCard) {
      const spans = customCard.querySelectorAll('span');
      const keys = ['primaryRed', 'accentOrange', 'highlightPink', 'bgEarth'];
      keys.forEach((key, i) => { if (spans[i] && preset.theme[key]) spans[i].style.background = preset.theme[key]; });
    }
    return true;
  }

  function markThemeCustomIfTweaked() {
    const current = readThemeFromForm();
    const presetId = val('ev-preset');
    const preset = COLOR_THEMES[presetId];
    if (preset && themesEqual(current, preset.theme)) return;
    const sel = document.getElementById('ev-preset');
    if (sel) sel.value = 'custom';
    markThemeSelected('custom');
    const customCard = $app.querySelector('[data-theme="custom"] .theme-swatch');
    if (customCard) {
      const spans = customCard.querySelectorAll('span');
      ['primaryRed', 'accentOrange', 'highlightPink', 'bgEarth'].forEach((key, i) => {
        if (spans[i] && current[key]) spans[i].style.background = current[key];
      });
    }
  }

  function syncOccasionUi() {
    const v = val('ev-occasion');
    const wrap = document.getElementById('ev-occasion-custom-wrap');
    if (wrap) wrap.hidden = v !== 'Other';
  }

  function isStagedUrl(url) {
    return String(url || '').startsWith('blob:');
  }

  function fileExt(name) {
    const match = String(name || '').toLowerCase().match(/\.[a-z0-9]+$/);
    return match ? match[0] : '';
  }

  function stageFile(kind, file) {
    const ext = fileExt(file && file.name);
    const imageExts = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.mp4', '.webm']);
    if (kind === 'music' && ext !== '.mp3') throw new Error('Only .mp3 files can be added.');
    if (kind !== 'music' && !imageExts.has(ext)) {
      throw new Error('Photos and videos must be jpg, png, gif, webp, mp4, or webm.');
    }
    if (file.size > 25 * 1024 * 1024) throw new Error('File is too large (max 25 MB).');
    const url = URL.createObjectURL(file);
    const item = { name: file.name, url, size: file.size, staged: true, file, kind };
    state.staged.push(item);
    if (kind === 'music') state.media.music = [item].concat(state.media.music || []);
    else state.media.images = [item].concat(state.media.images || []);
    return item;
  }

  function removeStaged(url) {
    const item = state.staged.find((entry) => entry.url === url);
    if (item) URL.revokeObjectURL(item.url);
    state.staged = state.staged.filter((entry) => entry.url !== url);
    state.media.images = (state.media.images || []).filter((entry) => entry.url !== url);
    state.media.music = (state.media.music || []).filter((entry) => entry.url !== url);
  }

  async function attachStagedMedia(payload) {
    if (!state.staged.length) return payload;
    let eventId = state.eventId;
    if (!eventId || eventId === 'new') {
      const created = await api('/events', {
        method: 'POST',
        body: JSON.stringify({
          ...payload,
          photos: (payload.photos || []).map((p) => ({ ...p, src: isStagedUrl(p.src) ? '' : p.src })),
          bgImages: (payload.bgImages || []).filter((url) => !isStagedUrl(url)),
          bgImage: (payload.bgImages || []).find((url) => url && !isStagedUrl(url)) || null,
        }),
      });
      eventId = created.event.id;
      state.eventId = eventId;
      state.detail = created;
    }
    const map = new Map();
    const uploaded = [];
    for (const item of state.staged) {
      const body = new FormData();
      body.append('file', item.file, item.file.name);
      const data = await api('/events/' + eventId + '/media?kind=' + encodeURIComponent(item.kind), { method: 'POST', body });
      uploaded.push([item, item.kind === 'music' ? data.name : data.url]);
    }
    for (const [item, url] of uploaded) {
      map.set(item.url, url);
      URL.revokeObjectURL(item.url);
    }
    state.staged = [];
    state.media.images = (state.media.images || []).filter((entry) => !entry.staged);
    state.media.music = (state.media.music || []).filter((entry) => !entry.staged);
    const rewrite = (url) => map.get(url) || url;
    payload.photos = (payload.photos || []).map((p) => ({ ...p, src: rewrite(p.src) }));
    payload.bgImages = (payload.bgImages || []).map(rewrite).filter((url) => url && !isStagedUrl(url));
    payload.bgImage = payload.bgImages[0] || null;
    document.querySelectorAll('.q-image, .q-audio').forEach((el) => {
      if (map.has(el.value)) el.value = map.get(el.value);
    });
    return payload;
  }

  async function saveEvent(isNew) {
    if (state.busy) return;
    const startedNew = isNew || !state.eventId || state.eventId === 'new';
    const saveBtn = document.getElementById('save-event');
    const idleLabel = saveBtn ? saveBtn.textContent : '';
    state.busy = true;
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = startedNew ? 'Creating…' : 'Saving…';
    }
    const occasionSel = val('ev-occasion');
    let payload = {
      name: val('ev-name'),
      slug: val('ev-slug'),
      occasionType: occasionSel === 'Other' ? (val('ev-occasion-custom').trim() || 'Other') : occasionSel,
      eventDate: val('ev-date') || null,
      startTime: val('ev-time') || null,
      venue: val('ev-venue') || '',
      schedule: readScheduleFromDom() || [],
      enableRsvp: val('ev-rsvp'),
      status: val('ev-status'),
      headerEmoji: val('ev-emoji'),
      description: val('ev-description'),
      enableQuiz: val('ev-quiz'),
      enableLeaderboard: val('ev-hof'),
      enableGallery: val('ev-gallery'),
      enableMusic: val('ev-music'),
      enableGuestbook: val('ev-guestbook'),
      themePreset: val('ev-preset') || 'custom',
      theme: readThemeFromForm(),
      bgImages: readBackgroundsFromDom() || backgroundList(),
      photos: document.getElementById('look-stage') ? readPolaroidsFromDom() : ensurePolaroidList(),
    };
    payload.bgImage = payload.bgImages[0] || null;
    ensurePolaroidList();
    state.detail.quiz.ecard.photos = payload.photos;
    state.detail.quiz.ecard.backgrounds = payload.bgImages;
    try {
      payload = await attachStagedMedia(payload);
      if (state.detail && state.detail.quiz) {
        if (!state.detail.quiz.ecard) state.detail.quiz.ecard = {};
        state.detail.quiz.ecard.photos = payload.photos;
        state.detail.quiz.ecard.backgrounds = payload.bgImages;
        state.detail.quiz.heroImage = payload.bgImage || '';
        state.detail._polaroidsReady = true;
      }
      if (!state.eventId || state.eventId === 'new') {
        const created = await api('/events', { method: 'POST', body: JSON.stringify(payload) });
        toast('Event created. Add questions on the Quiz tab when you are ready.');
        state.detail = created;
        state.tab = 'event';
        go('/admin/events/' + created.event.id);
      } else {
        const updated = await api('/events/' + state.eventId, { method: 'PUT', body: JSON.stringify(payload) });
        state.detail.event = Object.assign(state.detail.event || {}, updated.event);
        if (updated.quiz) {
          state.detail.quiz = updated.quiz;
          state.detail._polaroidsReady = false;
        }
        if (startedNew) {
          toast('Event created. Add questions on the Quiz tab when you are ready.');
          state.tab = 'event';
          go('/admin/events/' + state.eventId);
        } else {
          toast('Event saved');
          renderEditor();
        }
      }
    } catch (err) {
      toast(err.message, 'err');
      if (startedNew && state.eventId && state.eventId !== 'new') {
        const path = '/admin/events/' + state.eventId;
        if (location.pathname !== path) history.replaceState(null, '', path);
        parseRoute();
        renderEditor();
      }
    } finally {
      state.busy = false;
      if (saveBtn && saveBtn.isConnected) {
        saveBtn.disabled = false;
        saveBtn.textContent = idleLabel;
      }
    }
  }

  async function saveQuizCopy() {
    if (state.busy) return;
    const saveBtn = document.getElementById('save-quiz');
    state.busy = true;
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving…';
    }
    const existing = (state.detail && state.detail.quiz) || {};
    const ecard = existing.ecard || {};
    const payload = {
      title: val('quiz-title'),
      subtitle: val('quiz-subtitle'),
      honoree: val('quiz-honoree'),
      welcomeMessage: val('quiz-welcome'),
      heroImage: (ecard.backgrounds && ecard.backgrounds[0]) || existing.heroImage || null,
      audio: {
        backgroundMusic: val('audio-bg'),
        correctSound: val('audio-ok'),
        wrongSound: val('audio-bad'),
        playlist: Array.from(document.querySelectorAll('.playlist-track:checked')).map((el) => el.value),
      },
      ecard: {
        greeting: ecard.greeting || '',
        subGreeting: ecard.subGreeting || '',
        message: ecard.message || '',
        buttonText: ecard.buttonText || '',
        photos: Array.isArray(ecard.photos) ? ecard.photos : [],
        backgrounds: Array.isArray(ecard.backgrounds) ? ecard.backgrounds : [],
      },
      scoreTiers: readTiers(),
    };
    try {
      const data = await api('/events/' + state.eventId + '/quiz', { method: 'PUT', body: JSON.stringify(payload) });
      state.detail.quiz = data.quiz;
      toast('Quiz saved');
    } catch (err) { toast(err.message, 'err'); }
    finally {
      state.busy = false;
      if (saveBtn && saveBtn.isConnected) {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save quiz';
      }
    }
  }

  function readQuestionCard(card) {
    const opts = Array.from(card.querySelectorAll('.q-opt')).map((el) => el.value.trim());
    const filled = [];
    const radios = Array.from(card.querySelectorAll('input[type="radio"]'));
    let correctIndex = 0;
    let marked = false;
    opts.forEach((opt, i) => {
      if (!opt) return;
      if (radios[i] && radios[i].checked) {
        correctIndex = filled.length;
        marked = true;
      }
      filled.push(opt);
    });
    return {
      question: card.querySelector('.q-text').value,
      submittedBy: card.querySelector('.q-by').value,
      type: card.querySelector('.q-type').value,
      image: card.querySelector('.q-image').value,
      funFact: card.querySelector('.q-fact').value,
      audioClip: card.querySelector('.q-audio').value,
      options: filled,
      correctIndex,
      marked,
    };
  }

  function bindQuestionCard(card) {
    card.querySelector('[data-save-q]').addEventListener('click', async () => {
      const body = readQuestionCard(card);
      if (!body.marked) {
        toast('Mark which answer is correct.', 'err');
        return;
      }
      const btn = card.querySelector('[data-save-q]');
      if (btn) btn.disabled = true;
      try {
        const data = await api('/questions/' + card.getAttribute('data-qid'), {
          method: 'PUT',
          body: JSON.stringify(body),
        });
        const idx = state.detail.questions.findIndex((q) => q.id === data.question.id);
        if (idx >= 0) state.detail.questions[idx] = data.question;
        toast('Question saved');
      } catch (err) { toast(err.message, 'err'); }
      finally { if (btn && btn.isConnected) btn.disabled = false; }
    });
    card.querySelector('[data-del-q]').addEventListener('click', async () => {
      if (!confirm('Delete this question?')) return;
      try {
        await api('/questions/' + card.getAttribute('data-qid'), { method: 'DELETE' });
        state.detail.questions = state.detail.questions.filter((q) => q.id !== card.getAttribute('data-qid'));
        toast('Question deleted');
        renderEditor();
      } catch (err) { toast(err.message, 'err'); }
    });
    card.querySelector('[data-add-opt]').addEventListener('click', () => {
      const box = card.querySelector('.options-edit');
      if (box.querySelectorAll('.opt-row').length >= 8) return;
      const id = card.getAttribute('data-qid');
      box.insertAdjacentHTML('beforeend', `
        <div class="opt-row">
          <input type="radio" name="correct-${esc(id)}" />
          <input class="q-opt" value="" placeholder="Option" />
          <button class="btn btn-ghost btn-sm" type="button" data-remove-opt>Remove</button>
        </div>`);
      bindOptRemove(card);
    });
    bindOptRemove(card);
    card.querySelector('[data-move="up"]').addEventListener('click', () => moveQuestion(card.getAttribute('data-qid'), -1));
    card.querySelector('[data-move="down"]').addEventListener('click', () => moveQuestion(card.getAttribute('data-qid'), 1));
  }

  function bindOptRemove(card) {
    card.querySelectorAll('[data-remove-opt]').forEach((btn) => {
      btn.onclick = () => {
        const rows = card.querySelectorAll('.opt-row');
        if (rows.length <= 2) return;
        const row = btn.closest('.opt-row');
        const wasChecked = row.querySelector('input[type="radio"]')?.checked;
        row.remove();
        if (wasChecked) {
          const first = card.querySelector('input[type="radio"]');
          if (first) first.checked = true;
        }
      };
    });
  }

  async function addQuestion() {
    try {
      const data = await api('/events/' + state.eventId + '/questions', {
        method: 'POST',
        body: JSON.stringify({
          question: 'New question',
          options: ['Option A', 'Option B', 'Option C', 'Option D'],
          correctIndex: 0,
          type: 'text',
        }),
      });
      state.detail.questions.push(data.question);
      toast('Question added');
      renderEditor();
    } catch (err) { toast(err.message, 'err'); }
  }

  async function moveQuestion(id, dir) {
    const ids = state.detail.questions.map((q) => q.id);
    const i = ids.indexOf(id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    try {
      const data = await api('/events/' + state.eventId + '/questions/reorder', {
        method: 'PUT',
        body: JSON.stringify({ ids }),
      });
      state.detail.questions = data.questions;
      renderEditor();
    } catch (err) { toast(err.message, 'err'); }
  }

  // ── Per-event media ────────────────────────────────────────────────
  function mediaPanel() {
    const images = (state.media && state.media.images) || [];
    const music = (state.media && state.media.music) || [];
    return `
      <h2 class="section-title">This event’s media</h2>
      <p class="hint">Guests add photos and videos from the Gallery on the event page. Those show up here so you can remove them. Host uploads are for Polaroids, the page background, and question pictures. MP3s you add here play in the guest music player when that feature is on.</p>
      <div class="grid grid-2">
        <section>
          <h2 class="section-title">Photos &amp; videos</h2>
          ${dropzone('image')}
          <div class="media-grid">${mediaCards(images, 'image')}</div>
        </section>
        <section>
          <h2 class="section-title">Music (MP3)</h2>
          ${dropzone('music')}
          <div class="media-grid">${mediaCards(music, 'music')}</div>
        </section>
      </div>`;
  }

  function dropzone(kind) {
    const accept = kind === 'music' ? '.mp3,audio/mpeg' : 'image/jpeg,image/png,image/gif,image/webp,video/mp4,video/webm,.jpg,.jpeg,.png,.gif,.webp,.mp4,.webm';
    return `
      <div class="drop" data-kind="${kind}">
        Drop ${kind === 'music' ? 'MP3s' : 'photos or videos'} here or
        <label class="btn btn-ghost btn-sm" style="display:inline-flex;margin-left:6px">
          Browse
          <input type="file" accept="${accept}" hidden data-upload="${kind}" />
        </label>
      </div>`;
  }

  function mediaCards(items, kind) {
    if (!items || !items.length) return '<p class="empty">Nothing uploaded for this event yet.</p>';
    return items.map((f) => `
      <article class="media-item">
        ${kind === 'image'
          ? (/\.(mp4|webm)$/i.test(f.name || f.url || '')
            ? `<video src="${esc(f.url)}" muted></video>`
            : `<img src="${esc(f.url)}" alt="" />`)
          : `<div style="padding:28px 10px;text-align:center;background:#0f172a;color:#fff;font-weight:700">MP3</div>`}
        <div class="body">
          <div class="name">${esc(f.name)}</div>
          <p class="meta">${esc(f.staged ? 'Uploads when you save the event' : (f.guest ? ('Guest upload' + (f.guestName ? ' · ' + f.guestName : '')) : (f.legacy ? 'Already used on this event' : f.url)))}</p>
          <div class="card-actions">
            <button class="btn btn-ghost btn-sm" data-copy="${esc(kind === 'music' ? f.name : f.url)}">Copy path</button>
            ${f.legacy ? '' : `<button class="btn btn-ghost btn-sm" data-del-media="${esc(kind)}" data-name="${esc(f.name)}" ${f.staged ? `data-staged="1" data-url="${esc(f.url)}"` : ''}>Delete</button>`}
          </div>
        </div>
      </article>`).join('');
  }

  function bindDropzones(refreshAfter) {
    const root = refreshAfter ? $app : ($modal.querySelector('.modal') || $app);
    root.querySelectorAll('.drop').forEach((zone) => {
      if (zone.dataset.bound) return;
      zone.dataset.bound = '1';
      const kind = zone.getAttribute('data-kind');
      ['dragenter', 'dragover'].forEach((ev) => zone.addEventListener(ev, (e) => {
        e.preventDefault(); zone.classList.add('over');
      }));
      ['dragleave', 'drop'].forEach((ev) => zone.addEventListener(ev, (e) => {
        e.preventDefault(); zone.classList.remove('over');
      }));
      zone.addEventListener('drop', (e) => {
        const file = e.dataTransfer.files && e.dataTransfer.files[0];
        if (file) uploadFile(kind, file, refreshAfter).catch((err) => toast(err.message, 'err'));
      });
    });
    root.querySelectorAll('[data-upload]').forEach((input) => {
      if (input.dataset.bound) return;
      input.dataset.bound = '1';
      input.addEventListener('change', () => {
        const file = input.files && input.files[0];
        if (file) uploadFile(input.getAttribute('data-upload'), file, refreshAfter).catch((err) => toast(err.message, 'err'));
        input.value = '';
      });
    });
  }

  function bindMediaDeletes() {
    $app.querySelectorAll('[data-copy]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(btn.getAttribute('data-copy')); toast('Path copied'); }
        catch { toast('Could not copy', 'err'); }
      });
    });
    $app.querySelectorAll('[data-del-media]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (btn.hasAttribute('data-staged')) {
          removeStaged(btn.getAttribute('data-url'));
          toast('Removed');
          renderEditor();
          return;
        }
        if (!confirm('Delete this file from this event?')) return;
        const kind = btn.getAttribute('data-del-media');
        const name = btn.getAttribute('data-name');
        try {
          await api('/events/' + state.eventId + '/media/' + kind + '/' + encodeURIComponent(name), { method: 'DELETE' });
          toast('Deleted');
          await loadMedia();
          renderEditor();
        } catch (err) { toast(err.message, 'err'); }
      });
    });
  }

  async function uploadFile(kind, file, refreshAfter) {
    if (!state.eventId || state.eventId === 'new') {
      const item = stageFile(kind, file);
      toast(file.name + ' will upload when you save the event.');
      if (refreshAfter && state.tab === 'media') renderEditor();
      return { kind, name: item.name, url: item.url, staged: true };
    }
    const body = new FormData();
    body.append('file', file);
    const data = await api('/events/' + state.eventId + '/media?kind=' + encodeURIComponent(kind), { method: 'POST', body });
    toast('Uploaded ' + file.name);
    await loadMedia();
    if (refreshAfter && state.tab === 'media') renderEditor();
    return data;
  }

  function pickerThumb(f) {
    if (/\.(mp4|webm)$/i.test(f.name || f.url || '')) {
      return `<video src="${esc(f.url)}" muted></video>`;
    }
    return `<img src="${esc(f.url)}" alt="" />`;
  }

  function openPicker(kind, onPick) {
    if (openPicker._onKey) document.removeEventListener('keydown', openPicker._onKey);
    const items = kind === 'music' ? state.media.music : state.media.images;
    $modal.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal" role="dialog" aria-modal="true" aria-label="${kind === 'music' ? 'Choose an MP3' : 'Choose a photo'}">
          <div class="page-head">
            <h2>Choose ${kind === 'music' ? 'an MP3' : 'a photo'}</h2>
            <button class="btn btn-ghost btn-sm" type="button" id="close-modal">Close</button>
          </div>
          <p class="hint">Pick from this event’s media, or upload from this computer. New files stay with this draft until you save.</p>
          ${dropzone(kind)}
          <div class="grid" style="gap:8px">
            ${(items || []).map((f) => `
              <button class="picker-item" type="button" data-url="${esc(kind === 'music' ? f.name : f.url)}">
                ${kind === 'image' ? pickerThumb(f) : ''}
                <span>${esc(f.name)}</span>
              </button>`).join('') || '<p class="empty">Upload a file first.</p>'}
          </div>
        </div>
      </div>`;
    const closePicker = () => {
      document.removeEventListener('keydown', onPickerKey);
      openPicker._onKey = null;
      $modal.innerHTML = '';
    };
    function onPickerKey(e) {
      if (e.key === 'Escape') closePicker();
    }
    openPicker._onKey = onPickerKey;
    document.addEventListener('keydown', onPickerKey);
    document.getElementById('close-modal').onclick = closePicker;
    document.getElementById('close-modal').focus();
    $modal.querySelector('.modal-backdrop').addEventListener('click', (e) => {
      if (e.target.classList.contains('modal-backdrop')) closePicker();
    });
    $modal.querySelectorAll('[data-url]').forEach((btn) => {
      btn.addEventListener('click', () => { onPick(btn.getAttribute('data-url')); closePicker(); });
    });
    const zone = $modal.querySelector('.drop');
    const k = zone.getAttribute('data-kind');
    async function takeFile(file) {
      if (!file) return;
      try {
        const data = await uploadFile(k, file);
        const picked = kind === 'music' ? (data && data.name) : (data && data.url);
        if (picked) {
          onPick(picked);
          closePicker();
          return;
        }
      } catch (err) { toast(err.message, 'err'); return; }
      document.removeEventListener('keydown', onPickerKey);
      openPicker(kind, onPick);
    }
    zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('over'); });
    zone.addEventListener('drop', async (e) => {
      e.preventDefault(); zone.classList.remove('over');
      await takeFile(e.dataTransfer.files && e.dataTransfer.files[0]);
    });
    $modal.querySelector('[data-upload]').addEventListener('change', async (e) => {
      await takeFile(e.target.files && e.target.files[0]);
    });
  }

  function bindShell() {
    $app.querySelectorAll('[data-go]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.preventDefault();
        go(el.getAttribute('data-go'));
      });
    });
    const logout = document.getElementById('logout-btn');
    if (logout) logout.addEventListener('click', async () => {
      try { await api('/logout', { method: 'POST' }); } catch { /* ignore */ }
      state.authed = false;
      state.eventsLoaded = false;
      render();
    });
  }

  function render() {
    stopBgPreview();
    $modal.innerHTML = '';
    if (!state.authed) return renderLogin();
    if (state.view === 'editor') return renderEditor();
    renderEvents();
  }

  async function loadMedia() {
    const stagedImages = (state.media.images || []).filter((file) => file.staged);
    const stagedMusic = (state.media.music || []).filter((file) => file.staged);
    if (!state.eventId || state.eventId === 'new') {
      state.media = { images: stagedImages, music: stagedMusic };
      return;
    }
    try {
      const remote = await api('/events/' + state.eventId + '/media');
      state.media = {
        images: stagedImages.concat(remote.images || []),
        music: stagedMusic.concat(remote.music || []),
      };
    } catch {
      state.media = { images: stagedImages, music: stagedMusic };
    }
  }

  async function loadView() {
    if (!state.authed) return;
    try {
      if (state.view === 'events') {
        state.events = await api('/events');
        state.eventsLoaded = true;
        renderEvents();
      } else if (state.view === 'editor' && state.eventId !== 'new') {
        $app.innerHTML = `<div class="shell">${nav('events')}<main class="content"><p class="meta">Loading event…</p></main></div>`;
        bindShell();
        await loadMedia();
        state.detail = await api('/events/' + state.eventId);
        renderEditor();
      } else if (state.view === 'editor') {
        await loadMedia();
        state.detail = { event: Object.assign({}, DEFAULT_EVENT), quiz: null, questions: [] };
        renderEditor();
      }
    } catch (err) {
      toast(err.message, 'err');
      if (state.view === 'events') {
        state.eventsLoaded = true;
        renderEvents();
      }
      if (err.status === 404) go('/admin');
    }
  }

  async function boot() {
    parseRoute();
    try {
      await api('/session');
      state.authed = true;
    } catch {
      state.authed = false;
    }
    render();
    if (state.authed) loadView();
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
