'use strict';

/* ---------- helpers ---------- */
const el = id => document.getElementById(id);
const fmt = (n, d = 1) => (n == null || !isFinite(n)) ? '—' : Number(n).toFixed(d).replace('.', ',');
const dateStr = iso => { const [y, m, d] = iso.split('-'); return d + '.' + m + '.' + y; };
const escapeHtml = s => s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');

let toastTimer;
function showToast(text, ms) {
  const t = el('toast');
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms || 2500);
}

function animateValue(node, target, decimals, suffix) {
  const from = parseFloat(node.dataset.v || '0') || 0;
  node.dataset.v = target == null ? '0' : String(target);
  if (target == null || !isFinite(target)) { node.textContent = '—' + (suffix || ''); return; }
  const t0 = performance.now(), dur = 600;
  function frame(t) {
    const p = Math.min(1, (t - t0) / dur);
    const eased = 1 - Math.pow(1 - p, 3);
    node.textContent = (from + (target - from) * eased).toFixed(decimals) + (suffix || '');
    if (p < 1) requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

/* ---------- version / auto-update ---------- */
const APP_VERSION_KEY = 'fuelAppVersion';
let updating = false;
async function checkVersion() {
  if (updating) return;
  try {
    const res = await fetch('app-version.json', { cache: 'no-store' });
    const data = await res.json();
    const prev = localStorage.getItem(APP_VERSION_KEY);
    localStorage.setItem(APP_VERSION_KEY, data.version);
    if (el('app-ver')) el('app-ver').textContent = 'v' + data.version;
    if (prev && prev !== data.version) {
      updating = true;
      showToast('Обновляем до новой версии…');
      try {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map(r => r.update()));
      } catch (e) {}
      setTimeout(() => location.reload(), 1200);
    }
  } catch (e) { /* офлайн — работаем из кэша */ }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkVersion(); });

/* ---------- IndexedDB ---------- */
const DB = {
  db: null,
  open() {
    return new Promise((res, rej) => {
      const rq = indexedDB.open('fuel-db', 1);
      rq.onupgradeneeded = () => {
        const d = rq.result;
        if (!d.objectStoreNames.contains('records')) d.createObjectStore('records', { keyPath: 'id', autoIncrement: true });
        if (!d.objectStoreNames.contains('settings')) d.createObjectStore('settings');
      };
      rq.onsuccess = () => { DB.db = rq.result; res(); };
      rq.onerror = () => rej(rq.error);
    });
  },
  st(name, mode) { return DB.db.transaction(name, mode || 'readonly').objectStore(name); },
  getAll() {
    return new Promise(res => { const rq = DB.st('records').getAll(); rq.onsuccess = () => res(rq.result || []); });
  },
  add(r) {
    return new Promise(res => { const rq = DB.st('records', 'readwrite').add(r); rq.onsuccess = () => res(rq.result); });
  },
  del(id) {
    return new Promise(res => { const rq = DB.st('records', 'readwrite').delete(id); rq.onsuccess = rq.onerror = res; });
  },
  setSetting(k, v) {
    return new Promise(res => { const rq = DB.st('settings', 'readwrite').put(v, k); rq.onsuccess = rq.onerror = res; });
  },
  getSetting(k) {
    return new Promise(res => { const rq = DB.st('settings').get(k); rq.onsuccess = () => res(rq.result); });
  }
};

/* ---------- state ---------- */
let records = []; // по возрастанию даты
let settings = { tankVolume: 50, lastBackup: null };
let reminderShown = false;

async function loadAll() {
  records = (await DB.getAll()).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.id || 0) - (b.id || 0)));
  const tv = await DB.getSetting('tankVolume');
  if (typeof tv === 'number' && tv > 0) settings.tankVolume = tv;
  settings.lastBackup = (await DB.getSetting('lastBackup')) || null;
}

async function migrateOld() {
  const have = (await DB.getAll()).length;
  const old = localStorage.getItem('fuelRecords');
  if (old && have === 0) {
    try {
      const arr = JSON.parse(old);
      for (const r of arr) {
        if (r && isFinite(+r.liters) && isFinite(+r.km)) {
          await DB.add({ date: r.date, liters: +r.liters, km: +r.km, station: r.station || '', fuel: r.fuel || '' });
        }
      }
      localStorage.removeItem('fuelRecords');
    } catch (e) {}
  }
}

/* ---------- математика ---------- */
const valid = list => list.filter(r => r.liters > 0 && r.km > 0);

function computeStats(list) {
  const v = valid(list);
  const cons = v.map(r => r.liters / r.km * 100);
  const totalL = v.reduce((s, r) => s + r.liters, 0);
  const totalKm = v.reduce((s, r) => s + r.km, 0);
  return {
    n: v.length,
    cons,
    totalL,
    totalKm,
    avg: totalKm > 0 ? totalL / totalKm * 100 : null,
    last: cons.length ? cons[cons.length - 1] : null,
    best: cons.length ? Math.min.apply(null, cons) : null
  };
}

function linreg(xs, ys) {
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx, dy = ys[i] - my;
    sxy += dx * dy; sxx += dx * dx; syy += dy * dy;
  }
  const slope = sxx > 0 ? sxy / sxx : 0;
  const intercept = my - slope * mx;
  const r2 = (sxx > 0 && syy > 0) ? (sxy * sxy) / (sxx * syy) : 0;
  return { slope, intercept, r2 };
}

function median(arr) {
  const a = arr.slice().sort((x, y) => x - y);
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

function medianGapDays(v) {
  if (v.length < 2) return null;
  const gaps = [];
  for (let i = 1; i < v.length; i++) gaps.push((new Date(v[i].date) - new Date(v[i - 1].date)) / 86400000);
  return median(gaps);
}

/* ---------- рендер: обзор ---------- */
function renderHome() {
  const s = computeStats(records);
  animateValue(el('stat-avg'), s.avg, 1, '');
  animateValue(el('stat-last'), s.last, 2, '');
  animateValue(el('stat-best'), s.best, 2, '');
  animateValue(el('stat-km'), s.totalKm, 0, '');
  renderRing(s);
  renderChart(s);
}

function renderRing(s) {
  const fg = el('ring-fg');
  const C = 2 * Math.PI * 48;
  if (s.last == null || !s.avg) {
    fg.style.strokeDashoffset = C;
    el('ring-num').textContent = '—';
    el('ring-label').textContent = 'Последний бак';
    el('ring-verdict').textContent = '';
    return;
  }
  const ratio = s.last / s.avg;
  const p = Math.min(ratio, 1.15) / 1.15;
  fg.style.strokeDashoffset = C * (1 - p);
  fg.style.stroke = ratio <= 1 ? 'var(--green)' : 'var(--red)';
  el('ring-num').textContent = fmt(s.last, 2);
  el('ring-label').textContent = 'л/100км последний бак';
  const diff = (s.last - s.avg) / s.avg * 100;
  el('ring-verdict').textContent =
    diff <= -0.5 ? 'на ' + fmt(Math.abs(diff), 0) + '% экономнее среднего 🍃' :
    diff >= 0.5 ? 'на ' + fmt(diff, 0) + '% выше среднего' : 'на уровне среднего';
}

function renderChart(s) {
  const chart = el('chart');
  const v = valid(records);
  if (!v.length) { chart.innerHTML = '<p class="hint">Пока нет данных</p>'; return; }
  const max = Math.max.apply(null, s.cons);
  chart.innerHTML = '';
  v.forEach((r, i) => {
    const col = document.createElement('div');
    col.className = 'col';
    const bar = document.createElement('div');
    bar.className = 'bar ' + (s.avg && s.cons[i] <= s.avg ? 'good' : 'bad');
    const h = s.cons[i] / max * 100;
    requestAnimationFrame(() => requestAnimationFrame(() => { bar.style.height = h + '%'; }));
    bar.innerHTML = '<span class="bar-val">' + fmt(s.cons[i], 1) + '</span><span class="bar-date">' + r.date.slice(8, 10) + '.' + r.date.slice(5, 7) + '</span>';
    col.appendChild(bar);
    col.addEventListener('click', () => showToast(dateStr(r.date) + ': ' + fmt(r.liters, 1) + ' л / ' + fmt(r.km, 0) + ' км = ' + fmt(s.cons[i], 2) + ' л/100км'));
    chart.appendChild(col);
  });
}

/* ---------- рендер: история ---------- */
function renderHistory() {
  const list = el('history-list');
  if (!records.length) {
    list.innerHTML = '<div class="card empty">Пока пусто. Нажми + и добавь первую заправку.</div>';
    return;
  }
  const consById = new Map();
  valid(records).forEach(r => consById.set(r.id, r.liters / r.km * 100));
  list.innerHTML = '';
  records.slice().reverse().forEach(r => {
    const c = consById.get(r.id);
    const row = document.createElement('div');
    row.className = 'card rec';
    row.innerHTML =
      '<div class="rec-date">' + dateStr(r.date) + '</div>' +
      '<button class="del-btn" aria-label="Удалить">✕</button>' +
      '<div class="rec-cons">' + (c != null ? fmt(c, 2) + ' л/100км' : '—') + '</div>' +
      '<div class="rec-info">' + fmt(r.liters, 1) + ' л · ' + fmt(r.km, 0) + ' км' +
      (r.station ? ' · ' + escapeHtml(r.station) : '') + (r.fuel ? ' · ' + escapeHtml(r.fuel) : '') + '</div>';
    row.querySelector('.del-btn').addEventListener('click', async () => {
      row.classList.add('removing');
      setTimeout(async () => {
        await DB.del(r.id);
        await loadAll();
        renderAll();
        showToast('Заправка удалена');
      }, 280);
    });
    list.appendChild(row);
  });
}

/* ---------- рендер: анализ (ML) ---------- */
function buildInsights() {
  const cards = [];
  const v = valid(records);
  const s = computeStats(records);
  el('ml-n').textContent = v.length;
  if (v.length < 3) {
    cards.push({ icon: '🧠', title: 'Мало данных', text: 'Добавь хотя бы 3–4 заправки — и здесь появятся тренд, аномалии и прогнозы.' });
    return cards;
  }

  /* тренд: линейная регрессия по дням */
  const x0 = new Date(v[0].date).getTime();
  const xs = v.map(r => (new Date(r.date).getTime() - x0) / 86400000);
  const { slope, intercept, r2 } = linreg(xs, s.cons);
  const perMonth = slope * 30;
  if (Math.abs(perMonth) < 0.15) {
    cards.push({ icon: '📈', title: 'Расход стабильный', text: 'Тренд почти нулевой (' + fmt(perMonth, 2) + ' л/100км в месяц). Машина ведёт себя предсказуемо.' });
  } else {
    const conf = r2 >= 0.6 ? 'уверенный тренд' : r2 >= 0.25 ? 'умеренный тренд' : 'слабый тренд — мало данных';
    cards.push({
      icon: perMonth > 0 ? '📈' : '📉',
      title: 'Расход ' + (perMonth > 0 ? 'растёт' : 'снижается'),
      text: 'На ' + fmt(Math.abs(perMonth), 2) + ' л/100км в месяц (' + conf + ', R² = ' + fmt(r2, 2) + ').' +
        (perMonth > 0 ? ' Проверь давление в шинах, фильтры и стиль езды.' : ' Отлично — так держать!')
    });
  }

  /* аномалии: z-оценка */
  const mean = s.cons.reduce((a, b) => a + b, 0) / s.cons.length;
  const sd = Math.sqrt(s.cons.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / s.cons.length);
  if (sd > 0 && s.cons.length >= 4) {
    const flagged = v.map((r, i) => ({ r, z: (s.cons[i] - mean) / sd })).filter(o => Math.abs(o.z) > 1.7);
    flagged.slice(-3).forEach(o => {
      const up = o.z > 0;
      cards.push({
        icon: up ? '🚨' : '✨',
        title: up ? 'Аномально высокий расход' : 'Аномально экономный бак',
        text: dateStr(o.r.date) + ': ' + fmt(o.r.liters / o.r.km * 100, 2) + ' л/100км — это ' + fmt(Math.abs(o.z), 1) +
          'σ ' + (up ? 'выше' : 'ниже') + ' среднего.' +
          (up ? ' Пробки, прогревы, стиль езды — или стоит проверить машину?' : ' Длинная трасса? Так и запомни этот бак.')
      });
    });
  }

  /* сезонность */
  const WINTER = [10, 11, 0, 1, 2]; // ноябрь–март
  const winter = [], summer = [];
  v.forEach(r => {
    const m = new Date(r.date + 'T00:00:00').getMonth();
    (WINTER.indexOf(m) !== -1 ? winter : summer).push(r.liters / r.km * 100);
  });
  if (winter.length >= 2 && summer.length >= 2) {
    const wm = winter.reduce((a, b) => a + b, 0) / winter.length;
    const sm = summer.reduce((a, b) => a + b, 0) / summer.length;
    const diff = (wm - sm) / sm * 100;
    if (Math.abs(diff) >= 5) {
      cards.push({ icon: '❄️', title: 'Зимний расход', text: 'Зимой расход ' + (diff > 0 ? 'выше' : 'ниже') + ' на ' + fmt(Math.abs(diff), 0) + '% (' + fmt(wm, 1) + ' против ' + fmt(sm, 1) + ' л/100км).' });
    }
  }

  /* прогноз следующего бака */
  const gap = medianGapDays(v);
  if (gap) {
    const nextX = xs[xs.length - 1] + gap;
    const pred = Math.max(0, intercept + slope * nextX);
    cards.push({ icon: '🔮', title: 'Прогноз следующего бака', text: 'Ожидаем около ' + fmt(pred, 1) + ' л/100км. Прогноз по линейной регрессии — чем ровнее история, тем точнее.' });
  }

  /* следующая заправка */
  if (v.length >= 3 && gap) {
    const lastDate = new Date(v[v.length - 1].date + 'T00:00:00');
    lastDate.setDate(lastDate.getDate() + Math.round(gap));
    cards.push({ icon: '📅', title: 'Следующая заправка', text: 'Судя по твоему ритму — примерно ' + lastDate.toLocaleDateString('ru-RU') + ' (медианный интервал ' + Math.round(gap) + ' дн.).' });
  }

  /* запас хода */
  if (s.avg) {
    const range = settings.tankVolume / s.avg * 100;
    cards.push({ icon: '🛣️', title: 'Запас хода на полном баке', text: 'При среднем расходе ' + fmt(s.avg, 1) + ' л/100км и баке ' + fmt(settings.tankVolume, 0) + ' л — около ' + Math.round(range) + ' км.' });
  }

  return cards;
}

function renderInsights() {
  const cards = buildInsights();
  el('insights-list').innerHTML = cards.map((c, i) =>
    '<div class="card insight" style="animation-delay:' + i * 60 + 'ms">' +
    '<div class="ins-head"><span class="ins-ico">' + c.icon + '</span><h3>' + c.title + '</h3></div>' +
    '<p>' + c.text + '</p></div>').join('');
}

/* ---------- рендер: настройки ---------- */
function renderSettings() {
  el('s-tank').value = settings.tankVolume;
  const stale = records.length > 0 && (!settings.lastBackup || Date.now() - settings.lastBackup > 14 * 86400000);
  const w = el('backup-warning');
  w.classList.toggle('hidden', !stale);
  if (stale) {
    w.textContent = settings.lastBackup ? 'Копии больше двух недель — сохрани свежую' : 'Резервной копии ещё нет — сохрани, чтобы не потерять историю';
  }
}

function renderAll() {
  renderHome();
  renderHistory();
  renderInsights();
  renderSettings();
}

/* ---------- вкладки ---------- */
const TITLES = {
  home: ['Обзор', 'Расход и статистика'],
  history: ['История', 'Все заправки'],
  insights: ['Анализ', 'ML-инсайты по твоим данным'],
  settings: ['Настройки', 'Копии и параметры']
};
function switchTab(name) {
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + name));
  document.querySelectorAll('.tabbar button').forEach(b => b.classList.toggle('active', b.dataset.view === name));
  el('page-title').textContent = TITLES[name][0];
  el('page-sub').textContent = TITLES[name][1];
  window.scrollTo(0, 0);
  renderAll();
}

/* ---------- форма (шторка) ---------- */
function openSheet() {
  const d = new Date();
  el('f-date').value = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  el('sheet').classList.add('open');
}
function closeSheet() {
  el('sheet').classList.remove('open');
  el('refuel-form').reset();
}

el('refuel-form').addEventListener('submit', async e => {
  e.preventDefault();
  const liters = parseFloat(el('f-liters').value.replace(',', '.'));
  const km = parseFloat(el('f-km').value.replace(',', '.'));
  const date = el('f-date').value;
  let ok = true;
  const check = (id, cond) => { el(id).classList.toggle('err', !cond); if (!cond) ok = false; };
  check('f-liters', isFinite(liters) && liters > 0);
  check('f-km', isFinite(km) && km > 0);
  check('f-date', !!date);
  if (!ok) return;
  await DB.add({ date, liters, km, fuel: el('f-fuel').value, station: el('f-station').value.trim() });
  await loadAll();
  renderAll();
  closeSheet();
  showToast('Заправка сохранена ✅');
});
['f-liters', 'f-km'].forEach(id => el(id).addEventListener('input', () => el(id).classList.remove('err')));

/* ---------- настройки ---------- */
el('save-tank').addEventListener('click', async () => {
  const v = parseFloat(el('s-tank').value.replace(',', '.'));
  if (isFinite(v) && v >= 5 && v <= 500) {
    settings.tankVolume = v;
    await DB.setSetting('tankVolume', v);
    showToast('Объём бака сохранён');
    renderAll();
  } else {
    el('s-tank').classList.add('err');
    showToast('Введи объём от 5 до 500 л');
  }
});

/* ---------- резервная копия ---------- */
async function backupData() {
  const data = { app: 'fuel-analyzer', records, settings: { tankVolume: settings.tankVolume }, exportedAt: new Date().toISOString() };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'fuel-backup-' + new Date().toISOString().slice(0, 10) + '.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  settings.lastBackup = Date.now();
  await DB.setSetting('lastBackup', settings.lastBackup);
  showToast('Копия сохранена в загрузки 💾');
  renderSettings();
}

function restoreData(file) {
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const data = JSON.parse(reader.result);
      if (!data || !Array.isArray(data.records)) throw new Error('bad format');
      for (const r of records) await DB.del(r.id);
      for (const r of data.records) {
        if (r && isFinite(+r.liters) && isFinite(+r.km) && r.date) {
          await DB.add({ date: r.date, liters: +r.liters, km: +r.km, station: r.station || '', fuel: r.fuel || '' });
        }
      }
      if (data.settings && isFinite(+data.settings.tankVolume) && +data.settings.tankVolume > 0) {
        settings.tankVolume = +data.settings.tankVolume;
        await DB.setSetting('tankVolume', settings.tankVolume);
      }
      settings.lastBackup = Date.now();
      await DB.setSetting('lastBackup', settings.lastBackup);
      await loadAll();
      renderAll();
      showToast('Данные восстановлены ✅');
    } catch (e) {
      showToast('Не удалось прочитать файл копии');
    }
  };
  reader.readAsText(file);
}

function exportCsv() {
  const rows = [['Дата', 'Литры', 'Км', 'л/100км', 'Топливо', 'АЗС']];
  valid(records).forEach(r => rows.push([r.date, r.liters, r.km, (r.liters / r.km * 100).toFixed(2), r.fuel || '', r.station || '']));
  const csv = '\uFEFF' + rows.map(r => r.join(';')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'fuel-history.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  showToast('CSV скачан');
}

/* ---------- напоминание о копии ---------- */
function checkBackupReminder() {
  if (reminderShown || !records.length) return;
  const stale = !settings.lastBackup || Date.now() - settings.lastBackup > 14 * 86400000;
  if (stale) {
    reminderShown = true;
    setTimeout(() => showToast('Прошло время без резервной копии — сохрани её в настройках'), 1500);
  }
}

/* ---------- init ---------- */
el('fab').addEventListener('click', openSheet);
el('sheet-cancel').addEventListener('click', closeSheet);
el('sheet-backdrop').addEventListener('click', closeSheet);
el('btn-backup').addEventListener('click', backupData);
el('file-restore').addEventListener('change', e => { if (e.target.files[0]) restoreData(e.target.files[0]); });
el('btn-csv').addEventListener('click', exportCsv);
document.querySelectorAll('.tabbar button').forEach(b => b.addEventListener('click', () => switchTab(b.dataset.view)));

(async function init() {
  if (navigator.storage && navigator.storage.persist) {
    try { await navigator.storage.persist(); } catch (e) {}
  }
  if ('serviceWorker' in navigator) {
    try { await navigator.serviceWorker.register('sw.js'); } catch (e) {}
  }
  await DB.open();
  await migrateOld();
  await loadAll();
  renderAll();
  checkVersion();
  checkBackupReminder();
})();
