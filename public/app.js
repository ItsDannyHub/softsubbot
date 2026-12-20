const state = {
  selectedMedia: null,
  jobs: [],
  settings: {},
};

// Tab switching
document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
    if (btn.dataset.tab === 'jobs') loadJobs();
    if (btn.dataset.tab === 'settings') loadSettingsAndGlossary();
  });
});

function switchToTab(name) {
  document.querySelector(`.tab[data-tab="${name}"]`)?.click();
}

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Search Movies / TV / Anime
document.getElementById('search-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = document.getElementById('search-input').value.trim();
  const type = document.getElementById('search-type').value;
  const container = document.getElementById('search-results');
  container.innerHTML = '<p class="muted">در حال جستجو...</p>';

  const res = await fetch(`/api/search?q=${encodeURIComponent(q)}&type=${encodeURIComponent(type)}`);
  const data = await res.json();
  const items = data.results || [];
  if (items.length === 0) {
    container.innerHTML = '<p class="muted">نتیجه‌ای پیدا نشد.</p>';
    return;
  }

  container.innerHTML = '';
  for (const item of items) {
    const card = document.createElement('div');
    card.className = 'media-card';
    const typeLabel = item.mediaType === 'tv' ? 'سریال' : item.mediaType === 'anime' ? 'انیمه' : 'فیلم';
    card.innerHTML = `
      ${item.poster ? `<img class="media-poster" src="${escapeHtml(item.poster)}" alt="" />` : '<div class="media-poster"></div>'}
      <div class="media-body">
        <div class="media-title">${escapeHtml(item.title)}</div>
        <div class="media-tags">
          <span class="pill">${typeLabel}</span>
          ${item.year ? `<span>${item.year}</span>` : ''}
          ${item.imdbId ? `<span class="mono">${escapeHtml(item.imdbId)}</span>` : ''}
        </div>
      </div>
    `;
    card.addEventListener('click', () => selectMedia(item));
    container.appendChild(card);
  }
});

async function selectMedia(item) {
  state.selectedMedia = item;
  const panel = document.getElementById('release-panel');
  panel.classList.remove('hidden');
  document.getElementById('selected-media-title').textContent = item.title;
  document.getElementById('selected-media-meta').textContent =
    `${item.mediaType.toUpperCase()}${item.year ? ` • ${item.year}` : ''}${item.imdbId ? ` • ${item.imdbId}` : ''}`;

  const epControls = document.getElementById('episode-controls');
  if (item.mediaType === 'movie') {
    epControls.classList.add('hidden');
  } else {
    epControls.classList.remove('hidden');
  }
  await fetchReleases();
}

document.getElementById('btn-fetch-releases').addEventListener('click', fetchReleases);

async function fetchReleases() {
  const item = state.selectedMedia;
  if (!item) return;
  const listEl = document.getElementById('release-list');
  listEl.innerHTML = '<p class="muted">در حال جستجوی نسخه‌های قابل دانلود...</p>';

  const params = new URLSearchParams({
    q: item.title,
    type: item.mediaType,
  });
  if (item.imdbId) params.set('imdbId', item.imdbId);
  if (item.mediaType !== 'movie') {
    params.set('season', document.getElementById('rel-season').value || '1');
    params.set('episode', document.getElementById('rel-episode').value || '1');
  }

  const res = await fetch(`/api/releases?${params}`);
  const data = await res.json();
  const releases = data.releases || [];

  if (releases.length === 0) {
    listEl.innerHTML = '<p class="muted">نسخه مستقیمی از منابع عمومی پیدا نشد. می‌توانید مگنت یا فایل محلی را در تب «فایل محلی / لینک» وارد کنید یا Torznab/Prowlarr را در تنظیمات فعال کنید.</p>';
    return;
  }

  listEl.innerHTML = '';
  for (const rel of releases) {
    const row = document.createElement('div');
    row.className = 'release-row';
    row.innerHTML = `
      <div style="flex:1; min-width:260px;">
        <div class="release-title">${escapeHtml(rel.title)}</div>
        <div class="media-tags" style="margin-top:6px;">
          <span class="pill">${escapeHtml(rel.resolution || 'HD')}</span>
          <span class="pill">${escapeHtml(rel.codec || 'x264')}</span>
          ${rel.size ? `<span>حجم: ${escapeHtml(rel.size)}</span>` : ''}
          <span>سیدر: ${rel.seeders}</span>
          <span>منبع: ${escapeHtml(rel.source)}</span>
        </div>
      </div>
      <button class="btn primary">دانلود و سافت‌ساب فارسی</button>
    `;
    row.querySelector('button').addEventListener('click', async () => {
      const payload = {
        input: rel.magnet || rel.torrentUrl,
        title: item.title,
        mediaType: item.mediaType,
        year: item.year,
        imdbId: item.imdbId || rel.imdbId,
        tmdbId: item.tmdbId,
        tvmazeId: item.tvmazeId,
        anilistId: item.anilistId,
        season: item.mediaType !== 'movie' ? Number(document.getElementById('rel-season').value || 1) : null,
        episode: item.mediaType !== 'movie' ? Number(document.getElementById('rel-episode').value || 1) : null,
      };
      await fetch('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      switchToTab('jobs');
    });
    listEl.appendChild(row);
  }
}

const LANG_PREVIEW = {
  fa: { dir: 'rtl', text: 'جایرو تنها هدفش نیست. ما تا نیمه‌شب به شهر می‌رسیم!' },
  en: { dir: 'ltr', text: "Gyro isn't his only target. We'll reach the city before midnight!" },
  zh: { dir: 'ltr', text: '杰洛并不是他唯一的目标。我们会在午夜前赶到城市！' },
  ar: { dir: 'rtl', text: 'جايرو ليس هدفه الوحيد. سنصل إلى المدينة قبل منتصف الليل!' },
  fr: { dir: 'ltr', text: "Gyro n'est pas sa seule cible. Nous atteindrons la ville avant minuit !" },
};

function getCheckedLanguages(containerId) {
  const checked = Array.from(document.querySelectorAll(`#${containerId} input[type="checkbox"]:checked`))
    .map((el) => el.value);
  return checked.length > 0 ? checked : ['fa'];
}

// Direct / Local file submit
document.getElementById('direct-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const payload = {
    input: document.getElementById('direct-input').value.trim(),
    title: document.getElementById('direct-title').value.trim() || null,
    mediaType: document.getElementById('direct-type').value,
    season: document.getElementById('direct-season').value ? Number(document.getElementById('direct-season').value) : null,
    episode: document.getElementById('direct-episode').value ? Number(document.getElementById('direct-episode').value) : null,
    provider: document.getElementById('direct-provider').value,
    targetLanguages: getCheckedLanguages('direct-langs'),
    subtitlePath: document.getElementById('direct-sub').value.trim() || null,
  };
  await fetch('/api/jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  switchToTab('jobs');
});

// Folder batch submit
document.getElementById('folder-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const payload = {
    folderPath: document.getElementById('folder-path').value.trim(),
    title: document.getElementById('folder-title').value.trim() || null,
    mediaType: 'tv',
    provider: document.getElementById('folder-provider').value,
    targetLanguages: getCheckedLanguages('folder-langs'),
  };
  await fetch('/api/jobs/folder', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  switchToTab('jobs');
});

// Jobs queue
async function loadJobs() {
  const res = await fetch('/api/jobs');
  const data = await res.json();
  state.jobs = data.jobs || [];
  renderJobs();
}

function renderJobs() {
  document.getElementById('jobs-badge').textContent = String(state.jobs.length);
  const el = document.getElementById('jobs-list');
  if (state.jobs.length === 0) {
    el.innerHTML = '<p class="muted">هنوز پردازشی ثبت نشده است.</p>';
    return;
  }
  el.innerHTML = '';
  for (const job of state.jobs) {
    const row = document.createElement('div');
    row.className = 'job-row';
    const lastLog = job.logs?.length ? job.logs[job.logs.length - 1].message : '';
    const epTag = job.season ? ` S${String(job.season).padStart(2, '0')}E${String(job.episode || 0).padStart(2, '0')}` : '';
    row.innerHTML = `
      <div style="flex:1; min-width:300px;">
        <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
          <strong>${escapeHtml(job.title)}${epTag}</strong>
          <span class="status-pill status-${escapeHtml(job.status)}">${escapeHtml(job.status)} (${job.progress}%)</span>
          <span class="pill">${escapeHtml(job.provider)}</span>
        </div>
        <div class="muted" style="margin-top:4px;">${escapeHtml(lastLog)}</div>
        ${job.agentJobPath && job.status === 'awaiting_agent' ? `<div class="mono" style="margin-top:4px; color:#fcd34d;">Agent Job: ${escapeHtml(job.agentJobPath)}</div>` : ''}
        ${job.outputPath ? `<div class="mono" style="margin-top:4px; color:#6ee7b7;">MKV: ${escapeHtml(job.outputPath)}</div>` : ''}
        ${job.error ? `<div style="margin-top:4px; color:#fca5a5;">${escapeHtml(job.error)}</div>` : ''}
        <div class="progress-bar"><div class="progress-fill" style="width:${job.progress}%"></div></div>
      </div>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        ${job.status === 'awaiting_agent' ? `<button class="btn success btn-finalize">نهایی‌سازی ایجنت</button>` : ''}
        ${job.faSubPath ? `<a class="btn secondary" href="/api/jobs/${job.id}/download-sub">دانلود .fa.ass</a>` : ''}
        <button class="btn danger btn-delete">حذف</button>
      </div>
    `;
    row.querySelector('.btn-finalize')?.addEventListener('click', async () => {
      await fetch(`/api/jobs/${job.id}/finalize-agent`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      loadJobs();
    });
    row.querySelector('.btn-delete')?.addEventListener('click', async () => {
      await fetch(`/api/jobs/${job.id}`, { method: 'DELETE' });
      loadJobs();
    });
    el.appendChild(row);
  }
}

document.getElementById('btn-refresh-jobs').addEventListener('click', loadJobs);

// Live SSE job updates
const evtSource = new EventSource('/api/events');
evtSource.onmessage = (event) => {
  try {
    const updated = JSON.parse(event.data);
    const idx = state.jobs.findIndex((j) => j.id === updated.id);
    if (idx >= 0) state.jobs[idx] = updated;
    else state.jobs.unshift(updated);
    renderJobs();
  } catch {}
};

// Settings & Glossary
async function loadSettingsAndGlossary() {
  const res = await fetch('/api/settings');
  const data = await res.json();
  state.settings = data.settings || {};

  const fontSel = document.getElementById('set-fontFile');
  fontSel.innerHTML = '';
  for (const f of data.fonts || []) {
    const opt = document.createElement('option');
    opt.value = f.file;
    opt.textContent = f.label || f.file;
    fontSel.appendChild(opt);
  }

  const fields = [
    'provider', 'targetLang', 'fontFile', 'fontSize', 'outlineSize', 'translationTone', 'audioCompatMode', 'preferredResolution',
    'geminiApiKey', 'openaiApiKey', 'openrouterApiKey', 'deepseekApiKey', 'tmdbApiKey',
    'subdlApiKey', 'torznabUrl', 'torznabApiKey',
  ];
  for (const key of fields) {
    const el = document.getElementById(`set-${key}`);
    if (el && state.settings[key] != null) el.value = state.settings[key];
  }
  updateSubtitlePreview();

  // Load glossary keys
  const gRes = await fetch('/api/glossary');
  const gData = await gRes.json();
  const keysEl = document.getElementById('glossary-keys');
  keysEl.innerHTML = '';
  for (const k of gData.keys || []) {
    const btn = document.createElement('button');
    btn.className = 'btn secondary';
    btn.textContent = `${k.media_key} (${k.count})`;
    btn.addEventListener('click', () => loadGlossaryTerms(k.media_key));
    keysEl.appendChild(btn);
  }
  if ((gData.keys || []).length === 0) {
    keysEl.innerHTML = '<p class="muted">هنوز واژه‌نامه‌ای ثبت نشده است. با اولین ترجمه به صورت خودکار ساخته می‌شود.</p>';
  }
}

async function loadGlossaryTerms(mediaKey) {
  const res = await fetch(`/api/glossary?mediaKey=${encodeURIComponent(mediaKey)}`);
  const data = await res.json();
  const el = document.getElementById('glossary-terms');
  el.innerHTML = '';
  for (const t of data.terms || []) {
    const div = document.createElement('div');
    div.className = 'glossary-item';
    div.innerHTML = `<span><strong>${escapeHtml(t.source_term)}</strong> ← ${escapeHtml(t.target_term)} <span class="pill">${escapeHtml(t.category)}</span></span>`;
    el.appendChild(div);
  }
}

function updateSubtitlePreview() {
  const preview = document.getElementById('sub-preview-text');
  const fontFile = document.getElementById('set-fontFile').value || 'AradFD-SemiBold.ttf';
  const targetLang = document.getElementById('set-targetLang')?.value || 'fa';
  const size = Number(document.getElementById('set-fontSize').value || 58);
  const sample = LANG_PREVIEW[targetLang] || LANG_PREVIEW.fa;
  preview.textContent = sample.text;
  preview.dir = sample.dir;
  preview.style.fontSize = `${Math.round(size * 0.48)}px`;
  if (fontFile.includes('Bold') && !fontFile.includes('SemiBold')) preview.style.fontWeight = '700';
  else if (fontFile.includes('SemiBold')) preview.style.fontWeight = '600';
  else if (fontFile.includes('Medium')) preview.style.fontWeight = '500';
  else preview.style.fontWeight = '400';
}

document.getElementById('set-fontFile').addEventListener('change', updateSubtitlePreview);
document.getElementById('set-fontSize').addEventListener('input', updateSubtitlePreview);
document.getElementById('set-targetLang')?.addEventListener('change', updateSubtitlePreview);

document.getElementById('settings-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const patch = {};
  const fields = [
    'provider', 'targetLang', 'fontFile', 'fontSize', 'outlineSize', 'translationTone', 'audioCompatMode', 'preferredResolution',
    'geminiApiKey', 'openaiApiKey', 'openrouterApiKey', 'deepseekApiKey', 'tmdbApiKey',
    'subdlApiKey', 'torznabUrl', 'torznabApiKey',
  ];
  for (const key of fields) {
    const el = document.getElementById(`set-${key}`);
    if (el) patch[key] = el.type === 'number' ? Number(el.value) : el.value;
  }
  await fetch('/api/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  const status = document.getElementById('settings-status');
  status.textContent = 'تنظیمات با موفقیت ذخیره شد.';
  setTimeout(() => (status.textContent = ''), 3000);
});

loadJobs();
