'use strict';
/*CALC-START*/
const Calc = {
  parseNum(v) {
    if (typeof v === 'number') return isFinite(v) ? v : NaN;
    if (typeof v !== 'string') return NaN;
    const s = v.trim().replace(/\s/g, '').replace(',', '.');
    if (!/^\d+(\.\d+)?$/.test(s)) return NaN;
    const n = parseFloat(s);
    return isFinite(n) ? n : NaN;
  },
  valid(r) {
    if (!r || r.liters == null || r.km == null) return false;
    return Calc.parseNum(r.liters) > 0 && Calc.parseNum(r.km) > 0;
  },
  consumption(liters, km) {
    return Calc.parseNum(liters) / Calc.parseNum(km) * 100;
  },
  clean(records) {
    return (records || []).filter(Calc.valid)
      .map(r => ({
        ...r,
        cons: Calc.consumption(r.liters, r.km),
        t: new Date(r.date + 'T00:00:00').getTime()
      }))
      .sort((a, b) => a.t - b.t || (a.id || 0) - (b.id || 0));
  },
  stats(records) {
    const v = Calc.clean(records);
    if (!v.length) return null;
    const totalL = v.reduce((s, r) => s + Calc.parseNum(r.liters), 0);
    const totalK = v.reduce((s, r) => s + Calc.parseNum(r.km), 0);
    const avg = totalL / totalK * 100;
    let last = v[0];
    for (const r of v) if (r.t > last.t || (r.t === last.t && r.id > last.id)) last = r;
    const best = v.reduce((a, b) => b.cons < a.cons ? b : a);
    return { count: v.length, avg, last, best, totalL, totalK };
  },
  std(arr) {
    if (!arr.length) return 0;
    const m = arr.reduce((s, x) => s + x, 0) / arr.length;
    return Math.sqrt(arr.reduce((s, x) => s + (x - m) * (x - m), 0) / arr.length);
  },
  median(arr) {
    if (!arr.length) return null;
    const s = [...arr].sort((a, b) => a - b);
    const mid = s.length >> 1;
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  },
  regression(points) {
    const n = points.length;
    if (n < 2) return null;
    let sx = 0, sy = 0, sxy = 0, sxx = 0;
    for (const p of points) { sx += p.x; sy += p.y; sxy += p.x * p.y; sxx += p.x * p.x; }
    const denom = n * sxx - sx * sx;
    if (Math.abs(denom) < 1e-9) return null;
    const b = (n * sxy - sx * sy) / denom;
    const a = (sy - b * sx) / n;
    const ym = sy / n;
    let ssr = 0, sst = 0;
    for (const p of points) {
      const e = p.y - (a + b * p.x);
      ssr += e * e;
      sst += (p.y - ym) * (p.y - ym);
    }
    const r2 = sst > 0 ? Math.max(0, Math.min(1, 1 - ssr / sst)) : 0;
    return { a, b, r2 };
  },
  trend(records) {
    const v = Calc.clean(records);
    if (v.length < 3) return null;
    const t0 = v[0].t;
    const points = v.map(r => ({ x: (r.t - t0) / 86400000, y: r.cons }));
    const reg = Calc.regression(points);
    if (!reg) return null;
    return { perMonth: reg.b * 30.44, r2: reg.r2, a: reg.a, b: reg.b, strength: reg.r2 >= 0.5 ? 'уверенный' : (reg.r2 >= 0.3 ? 'заметный' : 'слабый') };
  },
  anomalies(records, threshold) {
    const th = threshold || 1.7;
    const v = Calc.clean(records);
    if (v.length < 5) return [];
    const cons = v.map(r => r.cons);
    const m = cons.reduce((s, x) => s + x, 0) / cons.length;
    const sd = Calc.std(cons);
    if (sd < 1e-9) return [];
    return v.map(r => ({ ...r, z: (r.cons - m) / sd }))
      .filter(r => Math.abs(r.z) > th)
      .map(r => ({ ...r, pct: (r.cons / m - 1) * 100 }));
  },
  season(records) {
    const v = Calc.clean(records);
    const winter = [], warm = [];
    for (const r of v) {
      const m = new Date(r.t).getMonth();
      if (m === 11 || m <= 1) winter.push(r.cons);
      else if (m >= 4 && m <= 8) warm.push(r.cons);
    }
    if (winter.length < 2 || warm.length < 2) return null;
    const wm = winter.reduce((s, x) => s + x, 0) / winter.length;
    const tm = warm.reduce((s, x) => s + x, 0) / warm.length;
    if (tm <= 0) return null;
    return { winter: wm, warm: tm, pct: (wm / tm - 1) * 100 };
  },
  nextFillInterval(records) {
    const v = Calc.clean(records);
    if (v.length < 3) return null;
    const days = [];
    for (let i = 1; i < v.length; i++) days.push((v[i].t - v[i - 1].t) / 86400000);
    return Calc.median(days);
  },
  predictTank(records) {
    const v = Calc.clean(records);
    const trend = Calc.trend(records);
    const interval = Calc.nextFillInterval(records);
    if (!trend || !interval || v.length < 3) return null;
    const x = (v[v.length - 1].t - v[0].t) / 86400000 + interval;
    const val = trend.a + trend.b * x;
    if (!isFinite(val)) return null;
    return { value: Math.min(30, Math.max(3, val)) };
  },
  nextFillDate(records) {
    const v = Calc.clean(records);
    const interval = Calc.nextFillInterval(records);
    if (!interval || !v.length) return null;
    return new Date(v[v.length - 1].t + interval * 86400000);
  },
  range(records, tank) {
    const s = Calc.stats(records);
    if (!s || !tank || tank <= 0 || s.avg <= 0) return null;
    return tank / s.avg * 100;
  },
  fmt(n, d) {
    const dd = d == null ? 2 : d;
    if (typeof n !== 'number' || !isFinite(n)) return '—';
    return n.toFixed(dd).replace('.', ',');
  },
  fmtInt(n) {
    if (typeof n !== 'number' || !isFinite(n)) return '—';
    return Math.round(n).toLocaleString('ru-RU');
  },
  fmtDate(d) {
    if (!(d instanceof Date) || isNaN(d)) return '—';
    return String(d.getDate()).padStart(2, '0') + '.' + String(d.getMonth() + 1).padStart(2, '0') + '.' + d.getFullYear();
  },
  csv(records) {
    const v = Calc.clean(records);
    const rows = [['Дата', 'Литры', 'Км', 'Расход л/100км', 'Топливо', 'АЗС']];
    for (const r of v) {
      rows.push([
        r.date,
        String(Calc.parseNum(r.liters)).replace('.', ','),
        String(Calc.parseNum(r.km)).replace('.', ','),
        Calc.fmt(r.cons),
        r.fuel || '',
        r.station || ''
      ]);
    }
    return '\ufeff' + rows.map(row => row.map(c => '"' + String(c).replace(/"/g, '""') + '"').join(';')).join('\r\n');
  }
};
/*CALC-END*/

/* ---------- IndexedDB ---------- */
const DB_NAME = 'fuel-analyzer', DB_STORE = 'refuels';
let db = null;

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(DB_STORE)) {
        req.result.createObjectStore(DB_STORE, { keyPath: 'id', autoIncrement: true });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
function idbAll(store) {
  return new Promise((resolve, reject) => {
    const req = store.getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}
function idbClear(store) {
  return new Promise((resolve, reject) => {
    const req = store.clear();
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}
async function withStore(mode, fn) {
  const tx = db.transaction(DB_STORE, mode);
  const res = await fn(tx.objectStore(DB_STORE));
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(res);
    tx.onerror = () => reject(tx.error);
  });
}
const dbGetAll = () => withStore('readonly', idbAll);
const dbAdd = r => withStore('readwrite', s => s.add(r));
const dbDelete = id => withStore('readwrite', s => s.delete(id));
const dbClear = () => withStore('readwrite', idbClear);

/* ---------- Состояние ---------- */
let records = [];
let tank = 50;
try { tank = parseFloat(localStorage.getItem('TANK')) || 50; } catch (e) {}

const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- Тост ---------- */
let toastTimer = null;
function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.hidden = false;
  requestAnimationFrame(() => el.classList.add('show'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.remove('show');
    setTimeout(() => { el.hidden = true; }, 350);
  }, 2600);
}

/* ---------- Анимация цифр ---------- */
function animateNumber(el, target, decimals) {
  if (!el) return;
  const from = 0, d = decimals == null ? 2 : decimals;
  const start = performance.now(), dur = 600;
  function step(now) {
    const p = Math.min(1, (now - start) / dur);
    const eased = 1 - Math.pow(1 - p, 3);
    el.textContent = d === 0 ? Calc.fmtInt(from + (target - from) * eased) : Calc.fmt(from + (target - from) * eased, d);
    if (p < 1) requestAnimationFrame(step);
  }
  requestAnimationFrame(step);
}

/* ---------- Вкладки ---------- */
function initTabs() {
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.tab').forEach(t => {
        const on = t.id === 'tab-' + tab;
        if (on === t.classList.contains('active')) return;
        if (on) {
          t.classList.add('active');
          t.querySelectorAll('.card').forEach(c => {
            c.style.animation = 'none';
            void c.offsetWidth;
            c.style.animation = '';
            c.style.animation = 'rise .45s cubic-bezier(.2,.8,.2,1) both';
          });
        } else {
          t.classList.remove('active');
        }
      });
      $('main').scrollTo({ top: 0, behavior: 'smooth' });
    });
  });
}

/* ---------- Рендер обзора ---------- */
function renderOverview() {
  const s = Calc.stats(records);
  if (!s) {
    ['stat-avg', 'stat-last', 'stat-total-l', 'stat-total-k'].forEach(id => { if ($(id)) $(id).textContent = '—'; });
    if ($('ring')) { $('ring').style.setProperty('--p', 0); }
    const rv = $('ring-value'); if (rv) rv.textContent = '—';
    if ($('ring-caption')) $('ring-caption').textContent = 'Добавь две заправки, чтобы видеть, как едет машина';
    if ($('chart')) $('chart').innerHTML = '';
    if ($('avg-line')) $('avg-line').hidden = true;
    return;
  }
  animateNumber($('stat-avg'), s.avg, 2);
  animateNumber($('stat-last'), s.last.cons, 2);
  animateNumber($('stat-total-l'), s.totalL, 0);
  animateNumber($('stat-total-k'), s.totalK, 0);

  const ring = $('ring');
  const diff = (s.last.cons / s.avg - 1) * 100;
  const good = diff <= 0;
  ring.style.setProperty('--ring-color', good ? 'var(--green)' : 'var(--red)');
  ring.style.setProperty('--p', Math.min(100, s.last.cons / (s.avg * 1.5) * 100));
  $('ring-value').textContent = Calc.fmt(s.last.cons);
  const adverb = Math.abs(diff) < 3 ? 'на уровне среднего'
    : (good ? 'экономнее среднего' : 'выше среднего');
  const sign = Math.abs(diff) < 3 ? '' : (good ? ' на ' + Calc.fmt(Math.abs(diff), 0) + '%' : ' на ' + Calc.fmt(Math.abs(diff), 0) + '%');
  $('ring-caption').innerHTML = esc('Заправка ' + Calc.fmtDate(new Date(s.last.date + 'T00:00:00')) + ' — ' + adverb + sign) + (good ? ' 🍃' : ' 🚨');

  renderChart(s);
}

function renderChart(s) {
  const chart = $('chart');
  const v = Calc.clean(records);
  const maxC = Math.max(...v.map(r => r.cons), s.avg * 1.2);
  chart.innerHTML = '';
  for (const r of v) {
    const bar = document.createElement('div');
    bar.className = 'bar' + (r.cons > s.avg ? ' over' : '');
    bar.style.height = Math.max(6, r.cons / maxC * 100) + '%';
    bar.setAttribute('role', 'button');
    bar.title = Calc.fmtDate(new Date(r.t)) + ': ' + Calc.fmt(r.cons) + ' л/100км';
    bar.addEventListener('click', () => {
      toast(Calc.fmtDate(new Date(r.t)) + ' · ' + Calc.fmt(r.cons) + ' л/100км · ' + Calc.fmt(r.liters) + ' л / ' + Calc.fmt(r.km, 0) + ' км');
    });
    chart.appendChild(bar);
    const h = Math.max(6, r.cons / maxC * 100) + '%';
    requestAnimationFrame(() => requestAnimationFrame(() => { bar.style.height = h; }));
  }
  const line = $('avg-line');
  line.hidden = false;
  line.style.bottom = (s.avg / maxC * 100) + '%';
  line.dataset.label = 'среднее ' + Calc.fmt(s.avg);
}

/* ---------- Рендер истории ---------- */
function renderHistory() {
  const ul = $('history');
  const v = Calc.clean(records).slice().reverse();
  const s = Calc.stats(records);
  ul.innerHTML = '';
  $('history-empty').hidden = v.length > 0;
  for (const r of v) {
    const li = document.createElement('li');
    const over = s && r.cons > s.avg;
    li.innerHTML =
      '<div class="h-main"><div class="h-date">' + esc(Calc.fmtDate(new Date(r.t))) + '</div>' +
      '<div class="h-sub">' + esc(Calc.fmt(r.liters) + ' л · ' + Calc.fmt(r.km, 0) + ' км' + (r.fuel ? ' · ' + r.fuel : '') + (r.station ? ' · ' + r.station : '')) + '</div></div>' +
      '<span class="h-cons' + (over ? ' over' : '') + '">' + esc(Calc.fmt(r.cons)) + '</span>';
    const del = document.createElement('button');
    del.className = 'h-del';
    del.type = 'button';
    del.setAttribute('aria-label', 'Удалить заправку');
    del.textContent = '✕';
    del.addEventListener('click', async () => {
      try { await dbDelete(r.id); } catch (e) {}
      records = records.filter(x => x.id !== r.id);
      renderAll();
      toast('Заправка удалена');
    });
    li.appendChild(del);
    ul.appendChild(li);
  }
}

/* ---------- Рендер анализа (ML) ---------- */
function renderInsights() {
  const box = $('insights');
  const n = Calc.clean(records).length;
  $('insights-empty').hidden = n >= 3;
  box.innerHTML = '';
  if (n < 3) return;

  const cards = [];

  const trend = Calc.trend(records);
  if (trend) {
    const dir = trend.perMonth > 0.02 ? 'растёт' : (trend.perMonth < -0.02 ? 'снижается' : 'стабилен');
    let advice = '';
    if (trend.perMonth > 0.05 && trend.r2 >= 0.3) advice = 'Расход ползёт вверх — проверь давление в шинах, воздушный фильтр и стиль езды.';
    if (trend.perMonth < -0.05 && trend.r2 >= 0.3) advice = 'Красиво! Похоже, стиль езды стал плавнее.';
    cards.push({
      ico: trend.perMonth > 0.02 ? '📈' : (trend.perMonth < -0.02 ? '📉' : '➡️'),
      title: 'Тренд расхода',
      html: 'Расход <b>' + dir + '</b> на ' + Calc.fmt(Math.abs(trend.perMonth)) + ' л/100км в месяц <span class="hint">(' + trend.strength + ' тренд, R² = ' + Calc.fmt(trend.r2) + ')</span>' + (advice ? '<div class="advice">' + esc(advice) + '</div>' : '')
    });
  }

  const ano = Calc.anomalies(records);
  if (ano.length) {
    const items = ano.map(r => '<li>' + esc(Calc.fmtDate(new Date(r.t)) + ' — ' + Calc.fmt(r.cons) + ' л/100км (на ' + Calc.fmt(Math.abs(r.pct), 0) + '% ' + (r.pct > 0 ? 'выше' : 'ниже') + ' среднего)') + (r.pct > 0 ? ' 🚨' : ' ✨') + '</li>').join('');
    cards.push({
      ico: '🚨',
      title: 'Аномальные баки',
      html: '<ul>' + items + '</ul><div class="advice">Выброс выше среднего: пробки, прогревы или проблемы с машиной. Ниже — повезло с трассой.</div>'
    });
  } else if (n >= 5) {
    cards.push({ ico: '✨', title: 'Аномальные баки', html: 'Аномалий не найдено — расход ровный, машина в порядке.' });
  }

  const season = Calc.season(records);
  if (season) {
    const up = season.pct > 0;
    cards.push({
      ico: '🌦',
      title: 'Сезонность',
      html: 'Зимой расход <b>' + (up ? 'выше на ' : 'ниже на ') + Calc.fmt(Math.abs(season.pct), 0) + '%</b>: зима ' + Calc.fmt(season.winter) + ' против тёплого сезона ' + Calc.fmt(season.warm) + ' л/100км.'
    });
  }

  const pred = Calc.predictTank(records);
  const nextDate = Calc.nextFillDate(records);
  const rng = Calc.range(records, tank);
  if (pred || nextDate || rng) {
    let html = '<ul>';
    if (pred) html += '<li>Следующий бак: около <b>' + Calc.fmt(pred.value) + ' л/100км</b></li>';
    if (nextDate) html += '<li>Следующая заправка: примерно <b>' + esc(Calc.fmtDate(nextDate)) + '</b></li>';
    if (rng) html += '<li>Запас хода на полном баке (' + esc(Calc.fmtInt(tank)) + ' л): <b>~' + Calc.fmtInt(rng) + ' км</b></li>';
    html += '</ul>';
    cards.push({ ico: '🔮', title: 'Прогнозы', html });
  }

  cards.forEach((c, i) => {
    const div = document.createElement('div');
    div.className = 'card insight';
    div.style.animationDelay = (i * 0.08) + 's';
    div.innerHTML = '<div class="ico">' + c.ico + '</div><h3>' + esc(c.title) + '</h3><p>' + c.html + '</p>';
    box.appendChild(div);
  });
  const note = document.createElement('p');
  note.className = 'ml-note';
  note.textContent = 'Модель обучена на твоих ' + n + ' заправках · считается локально';
  box.appendChild(note);
}

/* ---------- Форма ввода ---------- */
function openSheet() {
  $('overlay').hidden = false;
  requestAnimationFrame(() => $('overlay').classList.add('open'));
  $('sheet').classList.add('open');
  $('fab').style.display = 'none';
  setTimeout(() => $('f-liters').focus(), 380);
}
function closeSheet() {
  $('overlay').classList.remove('open');
  $('sheet').classList.remove('open');
  setTimeout(() => { $('overlay').hidden = true; }, 320);
  $('fab').style.display = '';
}

function updatePreview() {
  const l = Calc.parseNum($('f-liters').value);
  const k = Calc.parseNum($('f-km').value);
  const p = $('preview');
  if (!isFinite(l) || !isFinite(k) || l <= 0 || k <= 0) {
    p.hidden = true;
    return;
  }
  p.hidden = false;
  const cons = l / k * 100;
  const s = Calc.stats(records);
  p.classList.remove('over', 'good');
  let extra = '';
  if (s) {
    if (cons > s.avg) { p.classList.add('over'); extra = ' · выше среднего'; }
    else { p.classList.add('good'); extra = ' · экономно'; }
  }
  p.innerHTML = 'Расход этой заправки: <b>' + esc(Calc.fmt(cons)) + '</b> л/100км' + esc(extra);
}

function initForm() {
  ['f-liters', 'f-km'].forEach(id => $(id).addEventListener('input', updatePreview));

  $('add-form').addEventListener('submit', async e => {
    e.preventDefault();
    const litersRaw = $('f-liters').value.trim();
    const kmRaw = $('f-km').value.trim();
    const liters = Calc.parseNum(litersRaw);
    const km = Calc.parseNum(kmRaw);
    let ok = true;
    const mark = (id, bad) => { $(id).closest('.field').classList.toggle('error', bad); if (bad) ok = false; };
    mark('f-liters', !(liters > 0 && liters <= 500));
    mark('f-km', !(km > 0 && km <= 2000));
    if (!ok) { toast('Проверь литры и километры — числа больше нуля'); return; }

    const rec = {
      date: $('f-date').value || new Date().toISOString().slice(0, 10),
      liters, km,
      fuel: $('f-fuel').value,
      station: $('f-station').value.trim()
    };
    try {
      const id = await dbAdd(rec);
      rec.id = id;
      records.push(rec);
      $('add-form').reset();
      $('f-date').value = new Date().toISOString().slice(0, 10);
      $('preview').hidden = true;
      closeSheet();
      renderAll();
      toast('Сохранено: ' + Calc.fmt(liters / km * 100) + ' л/100км');
    } catch (err) {
      toast('Не удалось сохранить: ' + err.message);
    }
  });

  $('sheet-close').addEventListener('click', closeSheet);
  $('overlay').addEventListener('click', closeSheet);
}

/* ---------- Настройки ---------- */
function initSettings() {
  const tankInput = $('set-tank');
  tankInput.value = Calc.fmt(tank, tank % 1 ? 1 : 0);
  tankInput.addEventListener('input', () => {
    const t = Calc.parseNum(tankInput.value);
    if (t > 0 && t <= 200) {
      tank = t;
      try { localStorage.setItem('TANK', String(t)); } catch (e) {}
      renderInsights();
    }
  });

  $('btn-backup').addEventListener('click', () => {
    const data = { app: 'fuel-analyzer', version: 1, exported: new Date().toISOString(), tank, records };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'fuel-backup-' + new Date().toISOString().slice(0, 10) + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    try { localStorage.setItem('LAST_BACKUP', String(Date.now())); } catch (e) {}
    toast('Копия сохранена в загрузки');
    renderBackupHint();
  });

  $('btn-restore').addEventListener('click', () => $('file-restore').click());
  $('file-restore').addEventListener('change', async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      if (!data || !Array.isArray(data.records)) throw new Error('не похож на файл копии');
      await dbClear();
      records = [];
      for (const r of data.records) {
        if (!Calc.valid(r)) continue;
        const rec = { date: String(r.date).slice(0, 10), liters: Calc.parseNum(r.liters), km: Calc.parseNum(r.km), fuel: r.fuel || '', station: r.station || '' };
        const id = await dbAdd(rec);
        rec.id = id;
        records.push(rec);
      }
      if (Calc.parseNum(data.tank) > 0) {
        tank = Calc.parseNum(data.tank);
        try { localStorage.setItem('TANK', String(tank)); } catch (err) {}
        $('set-tank').value = Calc.fmt(tank, tank % 1 ? 1 : 0);
      }
      renderAll();
      toast('Восстановлено записей: ' + records.length);
    } catch (err) {
      toast('Не получилось: ' + err.message);
    }
  });

  $('btn-csv').addEventListener('click', () => {
    if (!Calc.clean(records).length) { toast('Сначала добавь заправки'); return; }
    const blob = new Blob([Calc.csv(records)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'fuel-report-' + new Date().toISOString().slice(0, 10) + '.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
  });

  $('btn-clear').addEventListener('click', async () => {
    if (!confirm('Удалить все заправки? Это нельзя отменить. Сохрани копию, если данные нужны.')) return;
    await dbClear();
    records = [];
    renderAll();
    toast('Все данные удалены');
  });
}

function renderBackupHint() {
  let last = 0;
  try { last = parseInt(localStorage.getItem('LAST_BACKUP') || '0', 10) || 0; } catch (e) {}
  const hint = $('backup-hint');
  if (!Calc.clean(records).length) {
    hint.textContent = 'Копию стоит сохранять раз в пару недель — она спасёт данные, если браузер почистит хранилище.';
    return;
  }
  if (!last || Date.now() - last > 14 * 86400000) {
    hint.innerHTML = '<b>Копии давно не было</b> — сохрани её, чтобы данные не пропали при очистке браузера.';
  } else {
    hint.textContent = 'Последняя копия: ' + Calc.fmtDate(new Date(last)) + '. Всё под контролем.';
  }
}

async function renderStorageLine() {
  const el = $('storage-line');
  try {
    if (navigator.storage && navigator.storage.persisted) {
      const p = await navigator.storage.persisted();
      el.textContent = 'Хранилище: ' + (p ? 'постоянное — данные защищены от автоочистки' : 'обычное — сохрани копию на всякий случай');
    } else {
      el.textContent = 'Хранилище: локальное на телефоне';
    }
  } catch (e) {
    el.textContent = 'Хранилище: локальное на телефоне';
  }
}

/* ---------- Автообновление ---------- */
let swReloaded = false;
function initUpdate() {
  if (!('serviceWorker' in navigator)) return;
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (swReloaded || !hadController) return;
    swReloaded = true;
    toast('Обновляем до новой версии…');
    setTimeout(() => location.reload(), 900);
  });
  navigator.serviceWorker.register('sw.js').then(async reg => {
    try {
      const res = await fetch('app-version.json?nocache=' + Date.now(), { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        const cur = localStorage.getItem('APP_VERSION');
        if (cur && cur !== data.version && reg && reg.update) await reg.update();
        localStorage.setItem('APP_VERSION', data.version);
      }
    } catch (e) {}
  }).catch(() => {});
}

/* ---------- Запуск ---------- */
function renderAll() {
  renderOverview();
  renderHistory();
  renderInsights();
  renderBackupHint();
}

async function init() {
  initTabs();
  initForm();
  initSettings();
  $('f-date').value = new Date().toISOString().slice(0, 10);
  $('fab').addEventListener('click', openSheet);

  db = await openDB();
  records = await dbGetAll();
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}
  renderAll();
  renderStorageLine();
  initUpdate();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => init().catch(err => console.error(err)));
} else {
  init().catch(err => console.error(err));
}
