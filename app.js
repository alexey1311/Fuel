'use strict';
// ===== PURE LOGIC (begin) =====
// Все функции ниже — чистые, без обращения к DOM. Тестируются независимо.

function fmt(n, d) {
  d = (d === undefined) ? 2 : d;
  if (!isFinite(n)) return '—';
  return Number(n).toFixed(d);
}

// Расход одной заправки: литры на 100 км. null, если данные некорректны.
function computeConsumption(liters, km) {
  if (!(liters > 0) || !(km > 0)) return null;
  var c = liters / km * 100;
  if (!isFinite(c)) return null;
  return c;
}

// Отбираем записи, по которым расход вообще считается.
function validRecords(records) {
  return (records || []).filter(function (r) {
    return computeConsumption(r.liters, r.km) !== null;
  });
}

function parseDate(s) {
  // 'YYYY-MM-DD' -> Date (локальная полночь). null при ошибке.
  if (!s || typeof s !== 'string') return null;
  var m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  var y = +m[1], mo = +m[2], d = +m[3];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  var dt = new Date(y, mo - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
  return dt;
}

function daysBetween(d1, d2) {
  // d2 - d1 в днях
  return (d2 - d1) / 86400000;
}

function sortByDate(records) {
  return (records || []).slice().sort(function (a, b) {
    var da = parseDate(a.date), db = parseDate(b.date);
    if (!da && !db) return 0;
    if (!da) return 1;
    if (!db) return -1;
    return da - db;
  });
}

// Статистика. Средний расход = сумма литров / сумма км (взвешенная), честнее среднего по записям.
function calcStats(records) {
  var valid = sortByDate(validRecords(records));
  var totalLiters = 0, totalKm = 0;
  var consumptions = [];
  for (var i = 0; i < valid.length; i++) {
    totalLiters += valid[i].liters;
    totalKm += valid[i].km;
    consumptions.push(computeConsumption(valid[i].liters, valid[i].km));
  }
  var avg = (totalKm > 0) ? totalLiters / totalKm * 100 : null;
  var last = consumptions.length ? consumptions[consumptions.length - 1] : null;
  var best = consumptions.length ? Math.min.apply(null, consumptions) : null;
  return {
    count: records ? records.length : 0,
    validCount: valid.length,
    totalLiters: totalLiters,
    totalKm: totalKm,
    avg: avg,
    last: last,
    best: best,
    consumptions: consumptions
  };
}

function mean(a) {
  if (!a.length) return null;
  var s = 0;
  for (var i = 0; i < a.length; i++) s += a[i];
  return s / a.length;
}

function stdDev(a) {
  if (a.length < 2) return 0;
  var m = mean(a), s = 0;
  for (var i = 0; i < a.length; i++) s += (a[i] - m) * (a[i] - m);
  return Math.sqrt(s / (a.length - 1));
}

function median(a) {
  if (!a.length) return null;
  var s = a.slice().sort(function (x, y) { return x - y; });
  var mid = Math.floor(s.length / 2);
  return (s.length % 2) ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

// Линейная регрессия y = a + b*x + шум. Возвращает {slope, intercept, r2}.
function linearRegression(xs, ys) {
  var n = xs.length;
  if (n < 2) return { slope: null, intercept: null, r2: null };
  var mx = mean(xs), my = mean(ys);
  var sxy = 0, sxx = 0;
  for (var i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) * (xs[i] - mx);
  }
  if (sxx === 0) return { slope: null, intercept: null, r2: null };
  var b = sxy / sxx;
  var a = my - b * mx;
  // R^2
  var ssRes = 0, ssTot = 0;
  for (i = 0; i < n; i++) {
    var pred = a + b * xs[i];
    ssRes += (ys[i] - pred) * (ys[i] - pred);
    ssTot += (ys[i] - my) * (ys[i] - my);
  }
  var r2 = (ssTot > 0) ? 1 - ssRes / ssTot : null;
  return { slope: b, intercept: a, r2: r2 };
}

// Тренд расхода по календарным дням -> за месяц. Нужен минимум 3 валидных записи.
function trendInsight(records) {
  var valid = validRecords(records);
  if (valid.length < 3) return null;
  var d0 = parseDate(sortByDate(valid)[0].date);
  var xs = [], ys = [];
  for (var i = 0; i < valid.length; i++) {
    var d = parseDate(valid[i].date);
    xs.push(daysBetween(d0, d));
    ys.push(computeConsumption(valid[i].liters, valid[i].km));
  }
  var reg = linearRegression(xs, ys);
  if (reg.slope === null || reg.r2 === null) return null;
  var slopePerMonth = reg.slope * 30.44; // дней в месяце
  var q;
  if (reg.r2 >= 0.5) q = 'уверенный';
  else if (reg.r2 >= 0.2) q = 'заметный';
  else q = 'слабый';
  return {
    slopePerMonth: slopePerMonth,
    r2: reg.r2,
    quality: q,
    text: (slopePerMonth > 0
      ? 'Расход растёт примерно на ' + fmt(Math.abs(slopePerMonth), 2) + ' л/100км в месяц (' + q + ' тренд)'
      : slopePerMonth < 0
        ? 'Расход снижается примерно на ' + fmt(Math.abs(slopePerMonth), 2) + ' л/100км в месяц (' + q + ' тренд)'
        : 'Расход стабилен'),
    advice: slopePerMonth > 0.3
      ? 'Проверьте давление в шинах, фильтры и стиль езды'
      : (slopePerMonth < -0.3 ? 'Отличная динамика — похоже, вы нашли свой оптимальный режим' : null)
  };
}

// Аномалии по z-оценке. Порог 1.7 сигмы, нужен хотя бы один ненулевой разброс.
function detectAnomalies(records) {
  var valid = sortByDate(validRecords(records));
  var cs = valid.map(function (r) { return computeConsumption(r.liters, r.km); });
  if (cs.length < 4) return [];
  var m = mean(cs), sd = stdDev(cs);
  if (!sd || !isFinite(sd) || sd < 1e-9) return [];
  var out = [];
  for (var i = 0; i < valid.length; i++) {
    var z = (cs[i] - m) / sd;
    if (z > 1.7) {
      out.push({ record: valid[i], z: z, type: 'high', text: 'Расход ' + fmt(cs[i]) + ' л/100км сильно выше среднего — пробки, прогревы или проблемы с машиной?' });
    } else if (z < -1.7) {
      out.push({ record: valid[i], z: z, type: 'low', text: 'Расход ' + fmt(cs[i]) + ' л/100км аномально низкий — трасса или очень спокойный режим ✨' });
    }
  }
  return out;
}

// Сезонность: зима (12,1,2) против лета (6,7,8).
function seasonalityInsight(records) {
  var valid = validRecords(records);
  if (valid.length < 6) return null;
  var winter = [], summer = [];
  for (var i = 0; i < valid.length; i++) {
    var d = parseDate(valid[i].date);
    if (!d) continue;
    var mo = d.getMonth() + 1;
    if (mo === 12 || mo === 1 || mo === 2) winter.push(computeConsumption(valid[i].liters, valid[i].km));
    else if (mo === 6 || mo === 7 || mo === 8) summer.push(computeConsumption(valid[i].liters, valid[i].km));
  }
  if (winter.length < 2 || summer.length < 2) return null;
  var wm = mean(winter), sm = mean(summer);
  if (!wm || !sm || sm <= 0) return null;
  var diff = (wm - sm) / sm * 100;
  return {
    winterAvg: wm,
    summerAvg: sm,
    diffPct: diff,
    text: diff > 0
      ? 'Зимой расход выше на ' + fmt(Math.abs(diff), 0) + '% (зима ' + fmt(wm) + ' против лета ' + fmt(sm) + ')'
      : 'Летом расход выше на ' + fmt(Math.abs(diff), 0) + '% (необычно, но бывает: кондиционер, пробки)'
  };
}

function forecastInsights(records, tankVolume) {
  var valid = sortByDate(validRecords(records));
  var res = {};
  // Дата следующей заправки: медианный интервал между датами
  if (valid.length >= 3) {
    var gaps = [];
    for (var i = 1; i < valid.length; i++) {
      var a = parseDate(valid[i - 1].date), b = parseDate(valid[i].date);
      if (a && b) {
        var g = daysBetween(a, b);
        if (g > 0) gaps.push(g);
      }
    }
    if (gaps.length >= 2) {
      var med = median(gaps);
      var lastDate = parseDate(valid[valid.length - 1].date);
      if (med > 0 && lastDate) {
        var next = new Date(lastDate.getTime() + med * 86400000);
        res.nextDate = next;
        res.intervalDays = med;
      }
    }
  }
  // Прогноз следующего бака: регрессия, если она осмысленная, иначе среднее трёх последних
  var trend = trendInsight(records);
  var stats = calcStats(records);
  if (valid.length >= 4 && trend && trend.r2 !== null && trend.r2 >= 0.3) {
    var d0 = parseDate(valid[0].date);
    var xNext = daysBetween(d0, nextDateAfter(valid));
    res.nextTank = Math.max(0, trend.intercept + trend.slope * xNext);
    res.nextTankNote = 'по тренду';
  } else if (valid.length >= 3) {
    var last3 = valid.slice(-3).map(function (r) { return computeConsumption(r.liters, r.km); });
    res.nextTank = mean(last3);
    res.nextTankNote = 'по трём последним бакам';
  }
  // Запас хода на полном баке
  var vol = Number(tankVolume);
  if (vol > 0 && stats.avg) {
    res.rangeKm = vol * 100 / stats.avg;
    res.tankVolume = vol;
  }
  return res;
}

function nextDateAfter(records) {
  // Дата, следующая за последней (для прогноза по тренду)
  var last = parseDate(records[records.length - 1].date);
  if (!last) return null;
  var gaps = [];
  for (var i = 1; i < records.length; i++) {
    var a = parseDate(records[i - 1].date), b = parseDate(records[i].date);
    if (a && b && daysBetween(a, b) > 0) gaps.push(daysBetween(a, b));
  }
  var med = gaps.length ? median(gaps) : 7;
  return new Date(last.getTime() + med * 86400000);
}

// CSV с экранированием
function csvEscape(v) {
  if (v === null || v === undefined) return '';
  v = String(v);
  if (/[",;\n]/.test(v)) return '"' + v.replace(/"/g, '""') + '"';
  return v;
}

function recordsToCsv(records) {
  var rows = [['Дата', 'Литры', 'Км', 'Расход л/100км', 'Топливо', 'АЗС']];
  var sorted = sortByDate(records);
  for (var i = 0; i < sorted.length; i++) {
    var r = sorted[i];
    var c = computeConsumption(r.liters, r.km);
    rows.push([
      csvEscape(r.date),
      csvEscape(fmt(r.liters)),
      csvEscape(fmt(r.km)),
      c === null ? '' : csvEscape(fmt(c)),
      csvEscape(r.fuelType || ''),
      csvEscape(r.station || '')
    ]);
  }
  return rows.map(function (row) { return row.join(';'); }).join('\n');
}

// Валидация формы
function validateFill(liters, km, dateStr) {
  if (!dateStr) return 'Укажите дату';
  if (parseDate(dateStr) === null) return 'Некорректная дата';
  var l = Number(String(liters).replace(',', '.'));
  var k = Number(String(km).replace(',', '.'));
  if (!(l > 0)) return 'Литры должны быть больше нуля';
  if (!(k > 0)) return 'Километры должны быть больше нуля';
  if (l > 200) return 'Слишком много литров — проверьте значение';
  if (k > 3000) return 'Слишком много километров — проверьте значение';
  return null;
}
// ===== PURE LOGIC (end) =====

// ===== APP (UI + storage) =====
var APP_VERSION_FILE = 'app-version.json';

// ---------- IndexedDB ----------
var DB_NAME = 'fuel-analyzer', DB_STORE = 'fills';
function openDB() {
  return new Promise(function (resolve, reject) {
    var req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = function () {
      var db = req.result;
      if (!db.objectStoreNames.contains(DB_STORE)) {
        db.createObjectStore(DB_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = function () { resolve(req.result); };
    req.onerror = function () { reject(req.error); };
  });
}
function dbAll(db) {
  return new Promise(function (resolve) {
    var tx = db.transaction(DB_STORE, 'readonly');
    var rq = tx.objectStore(DB_STORE).getAll();
    rq.onsuccess = function () { resolve(rq.result || []); };
  });
}
function dbPut(db, rec) {
  return new Promise(function (resolve) {
    var tx = db.transaction(DB_STORE, 'readwrite');
    tx.objectStore(DB_STORE).put(rec);
    tx.oncomplete = function () { resolve(); };
  });
}
function dbDelete(db, id) {
  return new Promise(function (resolve) {
    var tx = db.transaction(DB_STORE, 'readwrite');
    tx.objectStore(DB_STORE).delete(id);
    tx.oncomplete = function () { resolve(); };
  });
}
function dbClear(db) {
  return new Promise(function (resolve) {
    var tx = db.transaction(DB_STORE, 'readwrite');
    tx.objectStore(DB_STORE).clear();
    tx.oncomplete = function () { resolve(); };
  });
}

// ---------- Настройки ----------
var SETTINGS_KEY = 'fa_settings';
function loadSettings() {
  try {
    return JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
  } catch (e) { return {}; }
}
function saveSettings(s) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
}

// ---------- Состояние ----------
var state = { records: [], settings: {} };

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function toast(msg, ms) {
  var t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  t.classList.add('show');
  clearTimeout(toast._timer);
  toast._timer = setTimeout(function () {
    t.classList.remove('show');
    setTimeout(function () { t.classList.add('hidden'); }, 300);
  }, ms || 2200);
}

// ---------- Рендер ----------
function render() {
  renderStats();
  renderRing();
  renderChart();
  renderHistory();
  renderInsights();
  renderBackupHint();
}

function renderStats() {
  var s = calcStats(state.records);
  var grid = document.getElementById('statsGrid');
  var items = [
    { label: 'Средний расход', value: s.avg === null ? '—' : fmt(s.avg), unit: 'л/100км' },
    { label: 'Последний бак', value: s.last === null ? '—' : fmt(s.last), unit: 'л/100км' },
    { label: 'Лучший бак', value: s.best === null ? '—' : fmt(s.best), unit: 'л/100км' },
    { label: 'Всего литров', value: fmt(s.totalLiters, 1), unit: 'л' },
    { label: 'Всего пройдено', value: fmt(s.totalKm, 0), unit: 'км' },
    { label: 'Заправок', value: String(s.validCount), unit: '' }
  ];
  var html = '';
  for (var i = 0; i < items.length; i++) {
    html += '<div class="stat"><div class="stat-value">' + items[i].value +
            '</div><div class="stat-label">' + items[i].label + '</div>' +
            (items[i].unit ? '<div class="stat-unit">' + items[i].unit + '</div>' : '') + '</div>';
  }
  grid.innerHTML = html;
  grid.classList.add('entered');
}

function renderRing() {
  var s = calcStats(state.records);
  var fg = document.getElementById('ringFg');
  var val = document.getElementById('ringValue');
  var lbl = document.getElementById('ringLabel');
  var com = document.getElementById('ringComment');
  if (s.last === null || s.avg === null) {
    val.textContent = '—';
    lbl.textContent = 'нет данных';
    fg.style.strokeDashoffset = 326.7; // полный круг пустой
    com.textContent = '';
    return;
  }
  var diffPct = (s.last - s.avg) / s.avg * 100;
  val.textContent = fmt(s.last);
  lbl.textContent = 'л/100км';
  // Кольцо: 0 отклонение = половина круга; хуже среднего -> красное дуговое заполнение
  var clamped = Math.max(-30, Math.min(30, diffPct));
  var frac = (clamped + 30) / 60; // 0..1
  var C = 2 * Math.PI * 52;
  fg.style.strokeDasharray = C;
  fg.style.strokeDashoffset = String(C * (1 - frac));
  fg.style.stroke = diffPct > 5 ? 'var(--red)' : (diffPct < -5 ? 'var(--green)' : 'var(--blue)');
  var better = diffPct < 0;
  com.textContent = diffPct > 5
    ? 'На ' + fmt(Math.abs(diffPct), 0) + '% дороже среднего'
    : better
      ? 'На ' + fmt(Math.abs(diffPct), 0) + '% экономнее среднего 🍃'
      : 'На уровне среднего';
}

function renderChart() {
  var chart = document.getElementById('chart');
  var valid = sortByDate(validRecords(state.records));
  if (!valid.length) {
    chart.innerHTML = '<div class="chart-empty">Добавьте заправки — здесь появится график</div>';
    return;
  }
  var cs = valid.map(function (r) { return computeConsumption(r.liters, r.km); });
  var max = Math.max.apply(null, cs);
  var min = Math.min.apply(null, cs);
  var span = (max - min) || 1;
  var avg = mean(cs);
  var html = '';
  for (var i = 0; i < valid.length; i++) {
    var c = cs[i];
    // высота от min до max
    var h = 18 + (c - min) / span * 82;
    var cls = avg && c > avg * 1.05 ? 'bar red' : (avg && c < avg * 0.95 ? 'bar green' : 'bar');
    html += '<div class="bar-wrap" data-i="' + i + '" style="--h:' + h.toFixed(1) + '%">' +
            '<div class="' + cls + '"></div>' +
            '<div class="bar-date">' + (valid[i].date || '').slice(8) + '.' + (valid[i].date || '').slice(5, 7) + '</div></div>';
  }
  html = '<div class="bars" style="--avg-pos:' + (100 - (avg - min) / span * 100).toFixed(1) + '%">' + html + '</div>';
  chart.innerHTML = html;
  var tip = document.getElementById('chartTip');
  var wraps = chart.querySelectorAll('.bar-wrap');
  for (i = 0; i < wraps.length; i++) {
    wraps[i].addEventListener('click', function (e) {
      var el = e.currentTarget;
      var idx = +el.getAttribute('data-i');
      var r = valid[idx];
      tip.classList.remove('hidden');
      tip.innerHTML = '<b>' + r.date + '</b> — ' + fmt(r.liters, 1) + ' л за ' + fmt(r.km, 0) +
        ' км = <b>' + fmt(cs[idx]) + ' л/100км</b>' +
        (r.station ? ' · ' + escapeHtml(r.station) : '') +
        (r.fuelType ? ' · ' + escapeHtml(r.fuelType) : '');
    });
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function renderHistory() {
  var list = document.getElementById('historyList');
  var empty = document.getElementById('historyEmpty');
  var sorted = sortByDate(state.records).reverse();
  if (!sorted.length) {
    list.innerHTML = '';
    empty.classList.remove('hidden');
    return;
  }
  empty.classList.add('hidden');
  var html = '';
  for (var i = 0; i < sorted.length; i++) {
    var r = sorted[i];
    var c = computeConsumption(r.liters, r.km);
    html += '<div class="list-item" data-id="' + r.id + '">' +
      '<div class="li-main"><div class="li-date">' + r.date + '</div>' +
      '<div class="li-sub">' + fmt(r.liters, 1) + ' л · ' + fmt(r.km, 0) + ' км' +
      (r.fuelType ? ' · ' + escapeHtml(r.fuelType) : '') +
      (r.station ? ' · ' + escapeHtml(r.station) : '') + '</div></div>' +
      '<div class="li-right"><div class="li-cons">' + (c === null ? '—' : fmt(c)) + '</div>' +
      '<div class="li-unit">л/100км</div></div>' +
      '<button class="li-del" aria-label="Удалить" data-id="' + r.id + '">' +
      '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg></button>' +
      '</div>';
  }
  list.innerHTML = html;
  var dels = list.querySelectorAll('.li-del');
  for (i = 0; i < dels.length; i++) {
    dels[i].addEventListener('click', onDelete);
  }
}

function onDelete(e) {
  var id = e.currentTarget.getAttribute('data-id');
  openDB().then(function (db) {
    return dbDelete(db, id);
  }).then(function () {
    state.records = state.records.filter(function (r) { return r.id !== id; });
    render();
    toast('Запись удалена');
  });
}

function renderInsights() {
  var wrap = document.getElementById('insights');
  var empty = document.getElementById('insightsEmpty');
  var badge = document.getElementById('mlBadge');
  var valid = validRecords(state.records);
  badge.textContent = 'ML · модель обучена на ' + valid.length + ' заправках';
  if (valid.length < 2) {
    wrap.innerHTML = '';
    empty.classList.remove('hidden');
    return;
  }
  empty.classList.add('hidden');
  var blocks = [];
  var trend = trendInsight(state.records);
  if (trend) {
    blocks.push({ icon: '📈', title: 'Тренд', text: trend.text, advice: trend.advice });
  }
  var anom = detectAnomalies(state.records);
  for (var i = 0; i < anom.length; i++) {
    var d = parseDate(anom[i].record.date);
    var ds = d ? d.toLocaleDateString('ru-RU') : anom[i].record.date;
    blocks.push({ icon: anom[i].type === 'high' ? '🚨' : '✨', title: 'Аномалия · ' + ds, text: anom[i].text });
  }
  var season = seasonalityInsight(state.records);
  if (season) {
    blocks.push({ icon: '🌦', title: 'Сезонность', text: season.text });
  }
  var fc = forecastInsights(state.records, state.settings.tankVolume || 50);
  var fcParts = [];
  if (fc.nextTank) {
    fcParts.push('Прогноз следующего бака: ~' + fmt(fc.nextTank) + ' л/100км (' + fc.nextTankNote + ')');
  }
  if (fc.nextDate) {
    fcParts.push('Следующая заправка примерно: ' + fc.nextDate.toLocaleDateString('ru-RU') + ' (обычно раз в ' + fmt(fc.intervalDays, 0) + ' дн.)');
  }
  if (fc.rangeKm) {
    fcParts.push('Запас хода на полном баке (' + fc.tankVolume + ' л): ~' + fmt(fc.rangeKm, 0) + ' км');
  }
  if (fcParts.length) {
    blocks.push({ icon: '🔮', title: 'Прогнозы', text: fcParts.join('<br>'), html: true });
  }
  if (!blocks.length) {
    wrap.innerHTML = '';
    return;
  }
  var html = '';
  for (i = 0; i < blocks.length; i++) {
    var b = blocks[i];
    html += '<div class="insight"><div class="insight-icon">' + b.icon + '</div>' +
      '<div class="insight-body"><div class="insight-title">' + b.title + '</div>' +
      '<div class="insight-text">' + b.text + '</div>' +
      (b.advice ? '<div class="insight-advice">Совет: ' + b.advice + '</div>' : '') +
      '</div></div>';
  }
  wrap.innerHTML = html;
}

function renderBackupHint() {
  var el = document.getElementById('backupHint');
  var last = state.settings.lastBackup;
  if (!last) { el.textContent = 'Копия ещё не сохранялась'; return; }
  var days = Math.floor((Date.now() - last) / 86400000);
  if (days >= 14) {
    el.textContent = 'Копии ' + days + ' дней — пора обновить!';
    el.classList.add('warn');
  } else {
    el.textContent = 'Последняя копия: ' + days + ' дн. назад';
    el.classList.remove('warn');
  }
}

// ---------- Форма ----------
function openSheet() {
  document.getElementById('sheetOverlay').classList.remove('hidden');
  var sh = document.getElementById('sheet');
  sh.classList.add('open');
  var d = new Date();
  document.getElementById('fDate').value = d.toISOString().slice(0, 10);
  setTimeout(function () { document.getElementById('fLiters').focus(); }, 250);
}
function closeSheet() {
  document.getElementById('sheetOverlay').classList.add('hidden');
  document.getElementById('sheet').classList.remove('open');
}

function shake(id) {
  var el = document.getElementById(id);
  el.classList.remove('shake');
  void el.offsetWidth;
  el.classList.add('shake');
}

function onAddSubmit(e) {
  e.preventDefault();
  var liters = document.getElementById('fLiters').value;
  var km = document.getElementById('fKm').value;
  var dateStr = document.getElementById('fDate').value;
  var err = validateFill(liters, km, dateStr);
  if (err) {
    toast(err);
    shake('fLiters');
    shake('fKm');
    return;
  }
  var rec = {
    id: uid(),
    date: dateStr,
    liters: Number(String(liters).replace(',', '.')),
    km: Number(String(km).replace(',', '.')),
    fuelType: document.getElementById('fFuel').value,
    station: (document.getElementById('fStation').value || '').trim()
  };
  openDB().then(function (db) {
    return dbPut(db, rec);
  }).then(function () {
    state.records.push(rec);
    closeSheet();
    render();
    toast('Добавлено ✓');
    document.getElementById('addForm').reset();
  });
}

// ---------- Экспорт ----------
function downloadFile(name, content, type) {
  var blob = new Blob([content], { type: type });
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(function () {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 100);
}

function onCsv() {
  if (!state.records.length) { toast('Нет данных для экспорта'); return; }
  downloadFile('zapravki-' + new Date().toISOString().slice(0, 10) + '.csv',
    '\uFEFF' + recordsToCsv(state.records), 'text/csv;charset=utf-8');
}

function onBackup() {
  var payload = {
    app: 'fuel-analyzer',
    version: 1,
    exportedAt: new Date().toISOString(),
    records: state.records,
    settings: state.settings
  };
  downloadFile('zapravki-backup-' + new Date().toISOString().slice(0, 10) + '.json',
    JSON.stringify(payload, null, 2), 'application/json');
  state.settings.lastBackup = Date.now();
  saveSettings(state.settings);
  renderBackupHint();
  toast('Копия сохранена ✓');
}

function onRestoreFile(e) {
  var file = e.target.files && e.target.files[0];
  if (!file) return;
  var reader = new FileReader();
  reader.onload = function () {
    try {
      var data = JSON.parse(reader.result);
      if (!data || data.app !== 'fuel-analyzer' || !Array.isArray(data.records)) {
        throw new Error('bad');
      }
      openDB().then(function (db) {
        return dbClear(db);
      }).then(function () {
        state.records = data.records.filter(function (r) {
          return r && r.id && validateFill(r.liters, r.km, r.date) === null;
        });
        var txPromises = state.records.map(function (r) { return dbPut(db, r); });
        return Promise.all(txPromises);
      }).then(function () {
        if (data.settings && typeof data.settings === 'object') {
          state.settings = data.settings;
          saveSettings(state.settings);
          if (state.settings.tankVolume) {
            document.getElementById('tankVolume').value = state.settings.tankVolume;
          }
        }
        render();
        toast('Восстановлено: ' + state.records.length + ' заправок ✓');
      });
    } catch (err) {
      toast('Файл повреждён или не подходит');
    }
    e.target.value = '';
  };
  reader.readAsText(file);
}

// ---------- Вкладки ----------
function switchTab(name) {
  var tabs = document.querySelectorAll('.tab');
  for (var i = 0; i < tabs.length; i++) tabs[i].classList.remove('active');
  document.getElementById('tab-' + name).classList.add('active');
  var btns = document.querySelectorAll('.tabbar-btn');
  for (i = 0; i < btns.length; i++) btns[i].classList.remove('active');
  var btn = document.querySelector('.tabbar-btn[data-tab="' + name + '"]');
  if (btn) btn.classList.add('active');
  window.scrollTo(0, 0);
}

// ---------- Автообновление ----------
var _updatePending = false;
function initAutoUpdate() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('./sw.js').then(function (reg) {
    // проверяем версию приложения
    fetch(APP_VERSION_FILE + '?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        if (!data || !data.version) return;
        var known = localStorage.getItem('fa_app_version');
        if (known && known !== data.version) {
          _updatePending = true;
          toast('Обновляем до новой версии…', 3000);
          reg.update();
        }
        localStorage.setItem('fa_app_version', data.version);
        var vl = document.getElementById('versionLabel');
        if (vl) vl.textContent = 'Версия ' + data.version;
      })
      .catch(function () {});
    // пока приложение живо — периодическая проверка
    setInterval(function () {
      if (navigator.onLine) reg.update();
    }, 60000);
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (_updatePending) {
        // не перезагружаем, пока пользователь что-то вводит
        var sheetOpen = document.getElementById('sheet').classList.contains('open');
        if (!sheetOpen) location.reload();
        else {
          document.getElementById('sheetOverlay').addEventListener('transitionend', function once() {
            location.reload();
          }, { once: true });
        }
      }
    });
  }).catch(function () {});
}

// ---------- Инициализация ----------
document.addEventListener('DOMContentLoaded', function () {
  // persist storage
  if (navigator.storage && navigator.storage.persist) {
    navigator.storage.persist().catch(function () {});
  }
  state.settings = loadSettings();
  var tv = document.getElementById('tankVolume');
  if (state.settings.tankVolume) tv.value = state.settings.tankVolume;
  tv.addEventListener('change', function () {
    var v = Number(tv.value);
    if (v > 0 && v <= 300) {
      state.settings.tankVolume = v;
      saveSettings(state.settings);
      render();
    } else {
      tv.value = state.settings.tankVolume || 50;
    }
  });

  openDB().then(function (db) {
    return dbAll(db);
  }).then(function (records) {
    state.records = records.filter(function (r) {
      return validateFill(r.liters, r.km, r.date) === null;
    });
    render();
  });

  document.getElementById('fab').addEventListener('click', openSheet);
  document.getElementById('sheetOverlay').addEventListener('click', closeSheet);
  document.getElementById('addForm').addEventListener('submit', onAddSubmit);
  document.getElementById('exportBtn').addEventListener('click', onCsv);
  document.getElementById('csvBtn').addEventListener('click', onCsv);
  document.getElementById('backupBtn').addEventListener('click', onBackup);
  document.getElementById('restoreBtn').addEventListener('click', function () {
    document.getElementById('restoreFile').click();
  });
  document.getElementById('restoreFile').addEventListener('change', onRestoreFile);

  var btns = document.querySelectorAll('.tabbar-btn');
  for (var i = 0; i < btns.length; i++) {
    btns[i].addEventListener('click', function (e) {
      switchTab(e.currentTarget.getAttribute('data-tab'));
    });
  }

  initAutoUpdate();
});
