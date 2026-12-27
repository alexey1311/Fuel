
'use strict';

/* ================= Константы ================= */
var APP_VERSION = '9.0.0';
var DB_NAME = 'fuel-analyzer';
var DB_VERSION = 1;
var STORE = 'refuels';
var FUEL_TYPES = ['ДТ', 'АИ-92', 'АИ-95', 'АИ-98', 'АИ-100', 'Газ', 'Электричество'];
var RING_C = 2 * Math.PI * 52;

/* ================= Состояние ================= */
var db = null;
var records = [];
var settings = { tank: 50, lastBackup: 0 };

/* ================= Утилиты ================= */
function $(id) { return document.getElementById(id); }

function fmt(n, d) {
  if (d === undefined) d = 2;
  if (!isFinite(n)) return '—';
  return n.toLocaleString('ru-RU', { minimumFractionDigits: d, maximumFractionDigits: d });
}

function parseNum(s) {
  s = String(s || '').trim().replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(s)) return NaN;
  var v = parseFloat(s);
  return (v > 0 && isFinite(v)) ? v : NaN;
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function fmtDate(iso) {
  var months = ['янв.', 'февр.', 'марта', 'апр.', 'мая', 'июня', 'июля', 'авг.', 'сент.', 'окт.', 'нояб.', 'дек.'];
  var p = String(iso).split('-').map(Number);
  if (p.length !== 3 || p.some(isNaN)) return String(iso);
  return p[2] + ' ' + months[p[1] - 1] + ' ' + p[0] + ' г.';
}

function todayStr() {
  var d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function byDateAsc(a, b) {
  if (a.date < b.date) return -1;
  if (a.date > b.date) return 1;
  return (a.id || 0) - (b.id || 0);
}

function validRecs(list) {
  return list.filter(function (r) { return r.liters > 0 && r.km > 0; });
}

/* ================= IndexedDB ================= */
function openDB() {
  return new Promise(function (resolve, reject) {
    var req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = function (e) {
      var d = e.target.result;
      if (!d.objectStoreNames.contains(STORE)) {
        var s = d.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
        s.createIndex('date', 'date');
      }
    };
    req.onsuccess = function (e) { resolve(e.target.result); };
    req.onerror = function (e) { reject(e.target.error); };
  });
}

function dbAll() {
  return new Promise(function (res, rej) {
    var rq = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
    rq.onsuccess = function () { res(rq.result || []); };
    rq.onerror = function () { rej(rq.error); };
  });
}

function dbAdd(r) {
  return new Promise(function (res, rej) {
    var rq = db.transaction(STORE, 'readwrite').objectStore(STORE).add(r);
    rq.onsuccess = function () { res(rq.result); };
    rq.onerror = function () { rej(rq.error); };
  });
}

function dbDelete(id) {
  return new Promise(function (res, rej) {
    var rq = db.transaction(STORE, 'readwrite').objectStore(STORE).delete(id);
    rq.onsuccess = function () { res(); };
    rq.onerror = function () { rej(rq.error); };
  });
}

function dbClear() {
  return new Promise(function (res, rej) {
    var rq = db.transaction(STORE, 'readwrite').objectStore(STORE).clear();
    rq.onsuccess = function () { res(); };
    rq.onerror = function () { rej(rq.error); };
  });
}

/* ================= Настройки ================= */
function loadSettings() {
  try {
    var raw = localStorage.getItem('fa_settings');
    if (raw) {
      var s = JSON.parse(raw);
      if (s && typeof s === 'object') {
        if (s.tank > 0 && isFinite(s.tank)) settings.tank = s.tank;
        settings.lastBackup = s.lastBackup || 0;
      }
    }
  } catch (e) { /* повреждённые настройки — используем дефолт */ }
}

function saveSettings() {
  try { localStorage.setItem('fa_settings', JSON.stringify(settings)); } catch (e) { /* приватный режим */ }
}

/* ================= Расчёты ================= */
function calcStats(list) {
  var recs = validRecs(list);
  var out = { count: recs.length, avg: NaN, last: NaN, best: NaN, liters: 0, km: 0, first: null, lastRec: null };
  if (!recs.length) return out;
  out.liters = recs.reduce(function (s, r) { return s + r.liters; }, 0);
  out.km = recs.reduce(function (s, r) { return s + r.km; }, 0);
  out.avg = out.km > 0 ? out.liters / out.km * 100 : NaN;
  var sorted = recs.slice().sort(byDateAsc);
  var lr = sorted[sorted.length - 1];
  out.last = lr.liters / lr.km * 100;
  out.best = Math.min.apply(null, recs.map(function (r) { return r.liters / r.km * 100; }));
  out.first = sorted[0];
  out.lastRec = lr;
  return out;
}

function calcTrend(list) {
  var recs = validRecs(list).slice().sort(byDateAsc);
  if (recs.length < 3) return null;
  var t0 = new Date(recs[0].date + 'T00:00:00').getTime();
  if (!isFinite(t0)) return null;
  var pts = recs.map(function (r) {
    return { x: (new Date(r.date + 'T00:00:00').getTime() - t0) / 86400000, y: r.liters / r.km * 100 };
  });
  var n = pts.length;
  var mx = pts.reduce(function (s, p) { return s + p.x; }, 0) / n;
  var my = pts.reduce(function (s, p) { return s + p.y; }, 0) / n;
  var sxx = 0, sxy = 0, syy = 0;
  pts.forEach(function (p) {
    sxx += (p.x - mx) * (p.x - mx);
    sxy += (p.x - mx) * (p.y - my);
    syy += (p.y - my) * (p.y - my);
  });
  if (sxx <= 0) return null;
  var b = sxy / sxx;
  var a = my - b * mx;
  var r2 = syy > 0 ? (sxy * sxy) / (sxx * syy) : 0;
  return { slopeMonth: b * 30, r2: r2, a: a, b: b };
}

function detectAnomalies(list) {
  var recs = validRecs(list);
  if (recs.length < 4) return [];
  var cons = recs.map(function (r) { return r.liters / r.km * 100; });
  var mean = cons.reduce(function (s, v) { return s + v; }, 0) / cons.length;
  var sd = Math.sqrt(cons.reduce(function (s, v) { return s + (v - mean) * (v - mean); }, 0) / cons.length);
  if (sd <= 1e-9) return [];
  var found = [];
  recs.forEach(function (r, i) {
    var z = (cons[i] - mean) / sd;
    if (Math.abs(z) > 1.7) found.push({ rec: r, cons: cons[i], z: z });
  });
  found.sort(function (a, b) { return Math.abs(b.z) - Math.abs(a.z); });
  return found;
}

function calcSeasonality(list) {
  var recs = validRecs(list);
  if (recs.length < 6) return null;
  var winter = [], warm = [];
  recs.forEach(function (r) {
    var m = Number(String(r.date).slice(5, 7));
    if (m === 12 || m <= 2) winter.push(r.liters / r.km * 100);
    else if (m >= 4 && m <= 10) warm.push(r.liters / r.km * 100);
  });
  if (winter.length < 2 || warm.length < 2) return null;
  var mw = winter.reduce(function (s, v) { return s + v; }, 0) / winter.length;
  var mm = warm.reduce(function (s, v) { return s + v; }, 0) / warm.length;
  if (mm <= 0) return null;
  return { winter: mw, warm: mm, diffPct: (mw - mm) / mm * 100, nW: winter.length, nWarm: warm.length };
}

function median(arr) {
  var a = arr.slice().sort(function (x, y) { return x - y; });
  var n = a.length;
  if (!n) return NaN;
  return n % 2 ? a[(n - 1) / 2] : (a[n / 2 - 1] + a[n / 2]) / 2;
}

function predictNextRefuel(list) {
  var recs = validRecs(list).slice().sort(byDateAsc);
  if (recs.length < 3) return null;
  var gaps = [];
  for (var i = 1; i < recs.length; i++) {
    var d = (new Date(recs[i].date + 'T00:00:00') - new Date(recs[i - 1].date + 'T00:00:00')) / 86400000;
    if (d > 0 && isFinite(d)) gaps.push(d);
  }
  if (gaps.length < 2) return null;
  var med = median(gaps);
  if (!isFinite(med) || med <= 0) return null;
  var lastTime = new Date(recs[recs.length - 1].date + 'T00:00:00').getTime();
  if (!isFinite(lastTime)) return null;
  return { date: new Date(lastTime + med * 86400000), interval: med };
}

function predictNextTank(stats, trend) {
  if (!stats || !stats.count) return null;
  if (trend && stats.first && stats.lastRec) {
    var t0 = new Date(stats.first.date + 'T00:00:00').getTime();
    var days = (new Date(stats.lastRec.date + 'T00:00:00').getTime() - t0) / 86400000;
    if (isFinite(days)) {
      var v = trend.a + trend.b * (days + 1);
      if (isFinite(v) && v > 0) return v;
    }
  }
  return isFinite(stats.avg) ? stats.avg : null;
}

function calcRange(avg, tank) {
  if (!isFinite(avg) || avg <= 0 || !tank || tank <= 0) return null;
  return tank / avg * 100;
}

/* ================= Рендер ================= */
function render() {
  renderStats();
  renderRing();
  renderChart();
  renderHistory();
  renderInsights();
}

function renderStats() {
  var s = calcStats(records);
  $('st-avg').textContent = isFinite(s.avg) ? fmt(s.avg) : '—';
  $('st-last').textContent = isFinite(s.last) ? fmt(s.last) : '—';
  $('st-best').textContent = isFinite(s.best) ? fmt(s.best) : '—';
  $('st-liters').textContent = s.count ? fmt(s.liters, 1) : '—';
}

function renderRing() {
  var s = calcStats(records);
  var fg = $('ringFg');
  var num = $('ringNum');
  var label = $('ringLabel');
  if (!isFinite(s.last)) {
    fg.style.strokeDashoffset = RING_C;
    fg.style.stroke = 'var(--accent)';
    num.textContent = '—';
    label.textContent = 'Добавьте первую заправку';
    return;
  }
  var pct, color, text;
  if (s.count < 2 || !isFinite(s.avg) || s.avg <= 0) {
    pct = 0.35; color = 'var(--accent)'; text = 'Нужна ещё одна заправка для сравнения';
  } else {
    var ratio = s.last / s.avg;
    if (ratio <= 0.95) { color = '#30d158'; text = 'Экономнее среднего на ' + fmt((1 - ratio) * 100, 0) + '% 🍃'; }
    else if (ratio >= 1.05) { color = '#ff453a'; text = 'Расход выше среднего на ' + fmt((ratio - 1) * 100, 0) + '%'; }
    else { color = 'var(--accent)'; text = 'На уровне среднего'; }
    pct = Math.min(ratio, 1.5) / 1.5;
  }
  fg.style.stroke = color;
  fg.style.strokeDashoffset = String(RING_C * (1 - pct));
  num.textContent = fmt(s.last);
  label.textContent = text;
}

function chartRecords() {
  return validRecs(records).slice().sort(byDateAsc).slice(-14);
}

function renderChart() {
  var wrap = $('chart');
  var recs = chartRecords();
  if (!recs.length) {
    wrap.innerHTML = '<div class="chart-empty">Добавьте заправки — здесь появится график</div>';
    $('chartTip').classList.remove('show');
    return;
  }
  var cons = recs.map(function (r) { return r.liters / r.km * 100; });
  var max = Math.max.apply(null, cons);
  var avg = calcStats(records).avg;
  wrap.innerHTML = recs.map(function (r, i) {
    var h = Math.max(8, cons[i] / max * 100);
    var cls = 'bar';
    if (isFinite(avg)) {
      if (cons[i] < avg * 0.95) cls = 'bar good';
      else if (cons[i] > avg * 1.05) cls = 'bar bad';
    }
    var d = r.date.slice(8, 10) + '.' + r.date.slice(5, 7);
    return '<div class="bar-wrap" data-i="' + i + '">' +
      '<div class="' + cls + '" style="height:' + h.toFixed(1) + '%"></div>' +
      '<span class="bar-date">' + d + '</span></div>';
  }).join('');
}

function renderHistory() {
  var list = $('historyList');
  var recs = validRecs(records).slice().sort(byDateAsc).reverse();
  if (!recs.length) {
    list.innerHTML = '<div class="empty">Пока пусто. Нажмите «+», чтобы добавить заправку</div>';
    return;
  }
  var avg = calcStats(records).avg;
  list.innerHTML = recs.map(function (r) {
    var cons = r.liters / r.km * 100;
    var cls = '';
    if (isFinite(avg)) {
      if (cons < avg * 0.95) cls = 'good';
      else if (cons > avg * 1.05) cls = 'bad';
    }
    var meta = [r.fuel, r.station, r.liters + ' л · ' + r.km + ' км'].filter(Boolean).join(' · ');
    return '<div class="rec"><div class="rec-info">' +
      '<div class="rec-date">' + fmtDate(r.date) + '</div>' +
      '<div class="rec-meta">' + esc(meta) + '</div></div>' +
      '<div class="rec-cons ' + cls + '">' + fmt(cons) + '</div>' +
      '<button class="rec-del" data-del="' + r.id + '" aria-label="Удалить">✕</button></div>';
  }).join('');
}

function renderInsights() {
  var box = $('insights');
  var stats = calcStats(records);
  if (stats.count < 3) {
    box.innerHTML = '<div class="empty">Добавьте минимум 3 заправки — и здесь появятся выводы</div>';
    return;
  }
  var parts = [];
  var trend = calcTrend(records);
  if (trend && Math.abs(trend.slopeMonth) > 0.05) {
    var dir = trend.slopeMonth > 0 ? 'растёт' : 'снижается';
    var q = trend.r2 >= 0.5 ? 'Уверенный' : trend.r2 >= 0.25 ? 'Умеренный' : 'Слабый';
    var advice = trend.slopeMonth > 0
      ? 'Стоит проверить давление в шинах, фильтры и стиль езды.'
      : 'Отличная динамика — так держать!';
    parts.push('<div class="insight"><span class="insight-ico">📈</span><div>' +
      '<b>Тренд: расход ' + dir + ' на ' + fmt(Math.abs(trend.slopeMonth)) + ' л/100км в месяц</b>' +
      '<p>' + q + ' тренд (надёжность ' + fmt(trend.r2 * 100, 0) + '%). ' + advice + '</p></div></div>');
  }
  detectAnomalies(records).forEach(function (an) {
    var bad = an.z > 0;
    parts.push('<div class="insight"><span class="insight-ico">' + (bad ? '🚨' : '✨') + '</span><div>' +
      '<b>' + (bad ? 'Аномально высокий расход' : 'Аномально экономный бак') + ': ' + fmt(an.cons) + ' л/100км — ' + fmtDate(an.rec.date) + '</b>' +
      '<p>Отклонение ' + fmt(Math.abs(an.z), 1) + 'σ от нормы. ' +
      (bad ? 'Возможные причины: пробки, прогревы, багажник на крыше или проблемы с машиной.'
           : 'Возможно, была спокойная трасса — в среднем всё в норме.') + '</p></div></div>');
  });
  var season = calcSeasonality(records);
  if (season) {
    var higher = season.diffPct > 0;
    parts.push('<div class="insight"><span class="insight-ico">❄️</span><div>' +
      '<b>Сезонность: зимой расход ' + (higher ? 'выше' : 'ниже') + ' на ' + fmt(Math.abs(season.diffPct), 0) + '%</b>' +
      '<p>Зима: ' + fmt(season.winter) + ' л/100км (заправок: ' + season.nW + '), тёплые месяцы: ' + fmt(season.warm) + ' л/100км (заправок: ' + season.nWarm + ').</p></div></div>');
  }
  var nextTank = predictNextTank(stats, trend);
  var nextRefuel = predictNextRefuel(records);
  var range = calcRange(stats.avg, settings.tank);
  var pred = [];
  if (nextTank !== null) pred.push('следующий бак ≈ ' + fmt(nextTank) + ' л/100км');
  if (nextRefuel) pred.push('следующая заправка ≈ ' + nextRefuel.date.getDate() + '.' + String(nextRefuel.date.getMonth() + 1).padStart(2, '0') + '.' + nextRefuel.date.getFullYear() + ' (обычно раз в ' + Math.round(nextRefuel.interval) + ' дн.)');
  if (range !== null) pred.push('запас хода на баке ' + fmt(settings.tank, 0) + ' л ≈ ' + fmt(range, 0) + ' км');
  if (pred.length) {
    parts.push('<div class="insight"><span class="insight-ico">🔮</span><div>' +
      '<b>Прогнозы</b><p>' + pred.join(' · ') + '. Модель обучена на ваших ' + stats.count + ' заправках.</p></div></div>');
  }
  box.innerHTML = parts.length ? parts.join('') : '<div class="empty">Пока мало данных для выводов</div>';
}

/* ================= Вкладки ================= */
var TITLES = { overview: 'Обзор', history: 'История', analysis: 'Анализ', settings: 'Настройки' };

function switchTab(name) {
  document.querySelectorAll('.tab').forEach(function (t) {
    t.classList.toggle('active', t.id === 'tab-' + name);
  });
  document.querySelectorAll('.tabbar button').forEach(function (b) {
    b.classList.toggle('active', b.dataset.tab === name);
  });
  $('pageTitle').textContent = TITLES[name] || name;
  window.scrollTo(0, 0);
}

/* ================= Шторка ================= */
function openSheet() {
  $('f-date').value = todayStr();
  $('f-liters').value = '';
  $('f-km').value = '';
  $('f-station').value = '';
  clearErrors();
  updatePreview();
  $('backdrop').classList.add('show');
  $('sheet').classList.add('show');
}

function closeSheet() {
  $('backdrop').classList.remove('show');
  $('sheet').classList.remove('show');
}

function clearErrors() {
  document.querySelectorAll('.field.error').forEach(function (f) { f.classList.remove('error'); });
}

function showErr(inputId, msg) {
  var field = $(inputId).closest('.field');
  if (field) {
    field.classList.add('error');
    var err = field.querySelector('.err');
    if (err && msg) err.textContent = msg;
  }
}

function updatePreview() {
  var l = parseNum($('f-liters').value);
  var k = parseNum($('f-km').value);
  $('form-preview').textContent = (l && k) ? '≈ ' + fmt(l / k * 100) + ' л/100км' : 'Заполните литры и километры';
}

/* ================= Тост ================= */
var toastTimer = null;
function toast(msg, ms) {
  var t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { t.classList.remove('show'); }, ms || 2400);
}

/* ================= Экспорт / копии ================= */
function downloadBlob(content, mime, name) {
  var blob = new Blob([content], { type: mime });
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
}

function exportCsv() {
  var recs = validRecs(records).slice().sort(byDateAsc);
  if (!recs.length) { toast('Нет данных для экспорта'); return; }
  var rows = [['Дата', 'Литры', 'Километры', 'Расход л/100км', 'Топливо', 'АЗС']];
  recs.forEach(function (r) {
    rows.push([
      r.date,
      String(r.liters).replace('.', ','),
      String(r.km).replace('.', ','),
      (r.liters / r.km * 100).toFixed(2).replace('.', ','),
      r.fuel || '',
      r.station || ''
    ]);
  });
  var csv = '\ufeff' + rows.map(function (row) {
    return row.map(function (v) { return '"' + String(v).replace(/"/g, '""') + '"'; }).join(';');
  }).join('\r\n');
  downloadBlob(csv, 'text/csv;charset=utf-8', 'fuel-' + todayStr() + '.csv');
  toast('CSV сохранён в загрузки');
}

function doBackup() {
  var data = {
    app: 'fuel-analyzer',
    version: APP_VERSION,
    exportedAt: new Date().toISOString(),
    records: records,
    settings: settings
  };
  downloadBlob(JSON.stringify(data, null, 2), 'application/json', 'fuel-backup-' + todayStr() + '.json');
  settings.lastBackup = Date.now();
  saveSettings();
  updateBackupHint();
  toast('Копия сохранена в загрузки');
}

function updateBackupHint() {
  var hint = $('backupHint');
  if (records.length && settings.lastBackup) {
    var days = Math.floor((Date.now() - settings.lastBackup) / 86400000);
    hint.textContent = days > 13
      ? 'Последняя копия была ' + days + ' дн. назад — стоит обновить. Данные хранятся только на этом устройстве.'
      : 'Данные хранятся только на этом устройстве. Последняя копия: ' + days + ' дн. назад.';
  } else {
    hint.textContent = 'Данные хранятся только на этом устройстве. Советую сохранять копию раз в пару недель.';
  }
}

async function restoreBackup(file) {
  try {
    var text = await file.text();
    var data = JSON.parse(text);
    if (!data || !Array.isArray(data.records)) { toast('Это не копия приложения'); return; }
    var clean = [];
    data.records.forEach(function (r) {
      if (r && typeof r.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.date)) {
        var l = Number(r.liters), k = Number(r.km);
        if (l > 0 && k > 0 && isFinite(l) && isFinite(k)) {
          clean.push({ date: r.date, liters: l, km: k, fuel: r.fuel || '', station: r.station || '' });
        }
      }
    });
    if (!clean.length) { toast('В копии нет корректных заправок'); return; }
    await dbClear();
    for (var i = 0; i < clean.length; i++) await dbAdd(clean[i]);
    if (data.settings && data.settings.tank > 0) {
      settings.tank = data.settings.tank;
      settings.lastBackup = data.settings.lastBackup || 0;
      saveSettings();
    }
    records = await dbAll();
    render();
    updateBackupHint();
    toast('Восстановлено: ' + clean.length + ' заправок');
  } catch (e) {
    toast('Не удалось прочитать файл копии');
  }
}

/* ================= Автообновление ================= */
async function checkUpdate() {
  try {
    var res = await fetch('app-version.json?ts=' + Date.now(), { cache: 'no-store' });
    if (!res.ok) return;
    var data = await res.json();
    if (!data || !data.version) return;
    var stored = null;
    try { stored = localStorage.getItem('fa_version'); } catch (e) { /* приватный режим */ }
    if (stored && stored !== data.version) {
      toast('Обновляем до новой версии…', 4000);
      if ('caches' in window) {
        var keys = await caches.keys();
        await Promise.all(keys.map(function (k) { return caches.delete(k); }));
      }
      if (navigator.serviceWorker) {
        var regs = await navigator.serviceWorker.getRegistrations();
        regs.forEach(function (r) { r.update(); });
      }
      try { localStorage.setItem('fa_version', data.version); } catch (e) { /* ignore */ }
      setTimeout(function () { location.reload(); }, 1200);
    } else if (!stored) {
      try { localStorage.setItem('fa_version', data.version); } catch (e) { /* ignore */ }
    }
  } catch (e) { /* офлайн — тихо пропускаем */ }
}

/* ================= Привязка событий ================= */
function bindUI() {
  document.querySelectorAll('.tabbar button').forEach(function (b) {
    b.addEventListener('click', function () { switchTab(b.dataset.tab); });
  });

  $('fab').addEventListener('click', openSheet);
  $('backdrop').addEventListener('click', closeSheet);

  $('form-add').addEventListener('submit', async function (e) {
    e.preventDefault();
    clearErrors();
    var liters = parseNum($('f-liters').value);
    var km = parseNum($('f-km').value);
    var date = $('f-date').value;
    var ok = true;
    if (!date) { showErr('f-date', 'Укажите дату'); ok = false; }
    if (!liters) { showErr('f-liters', 'Введите литры — например 42,5'); ok = false; }
    if (!km) { showErr('f-km', 'Введите километры — например 510'); ok = false; }
    if (!ok) return;
    await dbAdd({
      date: date,
      liters: liters,
      km: km,
      fuel: $('f-fuel').value,
      station: $('f-station').value.trim()
    });
    records = await dbAll();
    render();
    updateBackupHint();
    closeSheet();
    toast('Заправка добавлена');
    switchTab('overview');
  });

  $('f-liters').addEventListener('input', updatePreview);
  $('f-km').addEventListener('input', updatePreview);

  $('historyList').addEventListener('click', async function (e) {
    var btn = e.target.closest('[data-del]');
    if (!btn) return;
    await dbDelete(Number(btn.dataset.del));
    records = await dbAll();
    render();
    updateBackupHint();
    toast('Запись удалена');
  });

  $('chart').addEventListener('click', function (e) {
    var w = e.target.closest('.bar-wrap');
    if (!w) return;
    var recs = chartRecords();
    var r = recs[Number(w.dataset.i)];
    if (!r) return;
    var tip = $('chartTip');
    tip.textContent = fmtDate(r.date) + ': ' + r.liters + ' л / ' + r.km + ' км → ' +
      fmt(r.liters / r.km * 100) + ' л/100км' +
      (r.fuel ? ' · ' + r.fuel : '') + (r.station ? ' · ' + r.station : '');
    tip.classList.add('show');
  });

  $('btnCsvTop').addEventListener('click', exportCsv);
  $('btnCsv').addEventListener('click', exportCsv);
  $('btnBackup').addEventListener('click', doBackup);
  $('btnRestore').addEventListener('click', function () { $('fileRestore').click(); });
  $('fileRestore').addEventListener('change', function (e) {
    if (e.target.files && e.target.files[0]) restoreBackup(e.target.files[0]);
    e.target.value = '';
  });
  $('btnWipe').addEventListener('click', async function () {
    if (!confirm('Удалить все заправки без возможности восстановления? Рекомендую сначала сохранить копию.')) return;
    await dbClear();
    records = [];
    render();
    updateBackupHint();
    toast('Все данные удалены');
  });

  $('btnSaveTank').addEventListener('click', function () {
    var v = parseNum($('set-tank').value);
    if (!v) { toast('Введите объём бака — например 55'); return; }
    settings.tank = v;
    saveSettings();
    render();
    toast('Объём бака сохранён');
  });

  $('verText').textContent = APP_VERSION;
}

/* ================= Инициализация ================= */
(async function init() {
  var sel = $('f-fuel');
  FUEL_TYPES.forEach(function (t) {
    var o = document.createElement('option');
    o.value = t; o.textContent = t;
    sel.appendChild(o);
  });
  sel.value = 'АИ-95';

  loadSettings();
  $('set-tank').value = fmt(settings.tank, 0);

  try {
    db = await openDB();
    records = await dbAll();
  } catch (e) {
    toast('Не удалось открыть базу данных — проверьте, не запрещён ли доступ к хранилищу', 5000);
  }
  bindUI();
  render();
  updateBackupHint();

  if (navigator.storage && navigator.storage.persist) {
    navigator.storage.persist().catch(function () { /* не критично */ });
  }
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(function () { /* офлайн не критичен */ });
  }
  checkUpdate();
})();
