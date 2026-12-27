'use strict';
/* Заправки — автономный анализатор расхода. Данные только на устройстве. v12 */
(function () {
  var L = {};

  L.MONTHS = ['янв','фев','мар','апр','май','июн','июл','авг','сен','окт','ноя','дек'];

  L.parseNum = function (v) {
    if (typeof v !== 'string' && typeof v !== 'number') return NaN;
    var s = String(v).trim().replace(/\s+/g, '').replace(',', '.');
    if (!s || !/^-?\d*\.?\d+$/.test(s)) return NaN;
    var n = parseFloat(s);
    return isFinite(n) ? n : NaN;
  };

  L.dateOf = function (iso) {
    if (typeof iso !== 'string') return null;
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    if (!m) return null;
    var y = +m[1], mo = +m[2], d = +m[3];
    var dt = new Date(y, mo - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
    return dt;
  };

  L.sortByDate = function (list) {
    return list.slice().sort(function (a, b) {
      return a.date < b.date ? -1 : a.date > b.date ? 1 : 0;
    });
  };

  L.validTank = function (r) {
    return L.parseNum(r.liters) > 0 && L.parseNum(r.km) > 0 && !!L.dateOf(r.date);
  };

  L.consumption = function (liters, km) { return liters / km * 100; };

  L.stats = function (records) {
    var tanks = L.sortByDate(records).filter(L.validTank);
    if (!tanks.length) return null;
    var totalL = 0, totalK = 0, cons = [];
    tanks.forEach(function (r) {
      totalL += L.parseNum(r.liters);
      totalK += L.parseNum(r.km);
      cons.push(L.consumption(L.parseNum(r.liters), L.parseNum(r.km)));
    });
    return {
      count: tanks.length,
      avg: totalL / totalK * 100,
      last: cons[cons.length - 1],
      best: Math.min.apply(null, cons),
      totalLiters: totalL,
      totalKm: totalK,
      lastDate: tanks[tanks.length - 1].date,
      tanks: tanks,
      cons: cons
    };
  };

  L.linearTrend = function (records) {
    var tanks = L.sortByDate(records).filter(L.validTank);
    if (tanks.length < 3) return null;
    var t0 = L.dateOf(tanks[0].date);
    if (!t0) return null;
    var pts = tanks.map(function (r) {
      var d = L.dateOf(r.date);
      return { x: Math.round((d - t0) / 86400000), y: L.consumption(L.parseNum(r.liters), L.parseNum(r.km)) };
    });
    var n = pts.length, sx = 0, sy = 0, sxx = 0, sxy = 0;
    pts.forEach(function (p) { sx += p.x; sy += p.y; sxx += p.x * p.x; sxy += p.x * p.y; });
    var denom = n * sxx - sx * sx;
    if (denom === 0) return null;
    var slope = (n * sxy - sx * sy) / denom;
    var intercept = (sy - slope * sx) / n;
    var meanY = sy / n, ssTot = 0, ssRes = 0;
    pts.forEach(function (p) { var f = intercept + slope * p.x; ssRes += (p.y - f) * (p.y - f); ssTot += (p.y - meanY) * (p.y - meanY); });
    var r2 = ssTot > 0 ? 1 - ssRes / ssTot : 0;
    return {
      slopePerMonth: slope * 30,
      r2: r2,
      predictAt: function (x) { return intercept + slope * x; },
      lastX: pts[pts.length - 1].x
    };
  };

  L.anomalies = function (records) {
    var tanks = L.sortByDate(records).filter(L.validTank);
    if (tanks.length < 4) return [];
    var cons = tanks.map(function (r) { return L.consumption(L.parseNum(r.liters), L.parseNum(r.km)); });
    var mean = cons.reduce(function (a, b) { return a + b; }, 0) / cons.length;
    var varSum = cons.reduce(function (a, b) { return a + (b - mean) * (b - mean); }, 0);
    var std = Math.sqrt(varSum / cons.length);
    if (std < 1e-9) return [];
    var out = [];
    tanks.forEach(function (r, i) {
      var z = (cons[i] - mean) / std;
      if (Math.abs(z) >= 1.7 && Math.abs(cons[i] - mean) >= 0.5) {
        out.push({ date: r.date, value: cons[i], z: z, high: z > 0 });
      }
    });
    return out;
  };

  L.seasonality = function (records) {
    var tanks = L.sortByDate(records).filter(L.validTank);
    var win = [], sum = [];
    tanks.forEach(function (r) {
      var d = L.dateOf(r.date);
      if (!d) return;
      var m = d.getMonth();
      var c = L.consumption(L.parseNum(r.liters), L.parseNum(r.km));
      if (m === 10 || m === 11 || m <= 2) win.push(c);
      if (m >= 4 && m <= 8) sum.push(c);
    });
    if (win.length < 2 || sum.length < 2) return null;
    var avg = function (a) { return a.reduce(function (x, y) { return x + y; }, 0) / a.length; };
    var w = avg(win), s = avg(sum);
    if (s < 1e-9) return null;
    return { winter: w, summer: s, diffPct: (w - s) / s * 100 };
  };

  L.medianIntervalDays = function (records) {
    var tanks = L.sortByDate(records).filter(L.validTank);
    if (tanks.length < 2) return null;
    var diffs = [];
    for (var i = 1; i < tanks.length; i++) {
      var a = L.dateOf(tanks[i - 1].date), b = L.dateOf(tanks[i].date);
      var d = Math.round((b - a) / 86400000);
      if (d > 0) diffs.push(d);
    }
    if (!diffs.length) return null;
    diffs.sort(function (x, y) { return x - y; });
    var mid = Math.floor(diffs.length / 2);
    return diffs.length % 2 ? diffs[mid] : (diffs[mid - 1] + diffs[mid]) / 2;
  };

  L.forecasts = function (records, tankVol) {
    var st = L.stats(records);
    if (!st) return null;
    var gap = L.medianIntervalDays(records);
    var tr = L.linearTrend(records);
    var out = {};
    if (gap && gap > 0) {
      var lastD = L.dateOf(st.lastDate);
      var nd = new Date(lastD.getTime() + gap * 86400000);
      out.nextDate = nd.getFullYear() + '-' + String(nd.getMonth() + 1).padStart(2, '0') + '-' + String(nd.getDate()).padStart(2, '0');
    }
    if (tr) out.nextTank = tr.predictAt(tr.lastX + (gap || 7));
    else out.nextTank = st.last;
    if (st.avg > 0 && tankVol > 0) out.rangeKm = tankVol / st.avg * 100;
    return out;
  };

  L.buildCSV = function (records) {
    var q = function (s) { s = String(s == null ? '' : s); return /[";\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    var rows = ['Дата;Литры;Пробег,км;Расход л/100км;Топливо;АЗС'];
    L.sortByDate(records).filter(L.validTank).forEach(function (r) {
      var c = L.consumption(L.parseNum(r.liters), L.parseNum(r.km));
      rows.push([r.date, q(String(L.parseNum(r.liters))), q(String(L.parseNum(r.km))), c.toFixed(2).replace('.', ','), q(r.fuel || ''), q(r.station || '')].join(';'));
    });
    return '\uFEFF' + rows.join('\r\n');
  };

  L.validate = function (f) {
    if (!L.dateOf(f.date)) return 'Выберите корректную дату';
    var l = L.parseNum(f.liters);
    if (!(l > 0)) return 'Введите количество литров — например 42,5';
    if (l > 1000) return 'Слишком много литров — проверьте значение';
    var k = L.parseNum(f.km);
    if (!(k > 0)) return 'Введите пройденные километры — например 510';
    if (k > 200000) return 'Слишком большой пробег — проверьте значение';
    return null;
  };

  /* ===== Тесты/экспорт ===== */
  if (typeof module !== 'undefined' && module.exports) { module.exports = L; return; }
  if (typeof document === 'undefined') { globalThis.__FUEL_LOGIC__ = L; return; }

  /* ===== DOM ===== */
  var $ = function (id) { return document.getElementById(id); };
  var records = [];
  var settings = { tankVol: 50 };

  function fmt(n, d) { return (isFinite(n) ? n : 0).toFixed(d == null ? 2 : d).replace('.', ','); }
  function fmtDate(iso) {
    var d = L.dateOf(iso);
    if (!d) return iso || '';
    var y = new Date().getFullYear();
    return d.getDate() + ' ' + L.MONTHS[d.getMonth()] + (d.getFullYear() !== y ? ' ' + d.getFullYear() : '');
  }

  /* --- хранилище: IndexedDB с запасным путём --- */
  function idbOpen() {
    return new Promise(function (res, rej) {
      var rq = indexedDB.open('fuel-analyzer', 1);
      rq.onupgradeneeded = function () { rq.result.createObjectStore('records', { keyPath: 'id' }); };
      rq.onsuccess = function () { res(rq.result); };
      rq.onerror = function () { rej(rq.error || new Error('IndexedDB недоступна')); };
      rq.onblocked = function () { rej(new Error('База заблокирована другой вкладкой')); };
    });
  }
  function idbAll(db) {
    return new Promise(function (res, rej) {
      var rq = db.transaction('records').objectStore('records').getAll();
      rq.onsuccess = function () { res(rq.result || []); };
      rq.onerror = function () { rej(rq.error); };
    });
  }
  async function loadAll() {
    try {
      var db = await idbOpen();
      return await idbAll(db);
    } catch (e) {
      try { return JSON.parse(localStorage.getItem('fuel_records_fb') || '[]'); }
      catch (_) { return []; }
    }
  }
  function localAll() {
    try { return JSON.parse(localStorage.getItem('fuel_records_fb') || '[]'); }
    catch (_) { return []; }
  }
  async function saveOne(rec) {
    try {
      var db = await idbOpen();
      await new Promise(function (res, rej) {
        var tx = db.transaction('records', 'readwrite');
        tx.objectStore('records').put(rec);
        tx.oncomplete = res;
        tx.onerror = function () { rej(tx.error || new Error('ошибка записи')); };
        tx.onabort = function () { rej(tx.error || new Error('запись прервана')); };
      });
      return 'idb';
    } catch (e) {
      var arr = localAll();
      var i = arr.findIndex(function (r) { return r.id === rec.id; });
      if (i >= 0) arr[i] = rec; else arr.push(rec);
      try { localStorage.setItem('fuel_records_fb', JSON.stringify(arr)); }
      catch (_) { throw new Error('хранилище переполнено'); }
      return 'local';
    }
  }
  async function removeOne(id) {
    try {
      var db = await idbOpen();
      await new Promise(function (res, rej) {
        var tx = db.transaction('records', 'readwrite');
        tx.objectStore('records').delete(id);
        tx.oncomplete = res;
        tx.onerror = function () { rej(tx.error); };
      });
    } catch (e) {
      localStorage.setItem('fuel_records_fb', JSON.stringify(localAll().filter(function (r) { return r.id !== id; })));
    }
  }

  /* --- UI --- */
  function setMsg(text, isErr) {
    var el = $('f-msg');
    el.textContent = text || '';
    el.classList.toggle('err', !!isErr);
  }
  function toast(text) {
    var t = $('toast');
    t.textContent = text;
    t.classList.add('show');
    setTimeout(function () { t.classList.remove('show'); }, 2600);
  }
  function openSheet() {
    var d = L.dateOf($('f-date').value);
    if (!d) {
      var n = new Date();
      $('f-date').value = n.getFullYear() + '-' + String(n.getMonth() + 1).padStart(2, '0') + '-' + String(n.getDate()).padStart(2, '0');
    }
    $('sheet').classList.add('open');
    $('sheet-backdrop').classList.add('show');
    setMsg('');
  }
  function closeSheet() {
    $('sheet').classList.remove('open');
    $('sheet-backdrop').classList.remove('show');
  }
  function clearForm() {
    $('f-liters').value = '';
    $('f-km').value = '';
    $('f-station').value = '';
    $('f-preview').textContent = '';
  }

  function renderAll() { renderOverview(); renderHistory(); renderAnalysis(); renderBackupNote(); }

  function renderOverview() {
    var st = L.stats(records);
    var g = $('stats-grid');
    if (!st) {
      g.innerHTML = '<p class="empty">Заправок пока нет. Нажмите «+», чтобы добавить первую.</p>';
      $('ring-val').textContent = '—';
      $('ring-fg').style.strokeDashoffset = 327;
      $('ring-note').textContent = 'Добавьте первую заправку';
      $('chart').innerHTML = '';
      return;
    }
    g.innerHTML =
      cell(fmt(st.avg), 'л/100км, средний') +
      cell(fmt(st.last), 'последний бак') +
      cell(fmt(st.best), 'лучший бак') +
      cell(fmt(st.totalLiters, 1), 'литров всего');
    var ratio = Math.max(0, Math.min(2, st.last / st.avg));
    var fg = $('ring-fg');
    fg.style.strokeDasharray = '327';
    fg.style.strokeDashoffset = String(327 - 327 * Math.min(ratio, 1) / 2 * 1);
    fg.style.stroke = ratio < 0.95 ? '#30d158' : ratio > 1.05 ? '#ff453a' : '#0a84ff';
    $('ring-val').textContent = fmt(st.last);
    $('ring-note').textContent = st.last < st.best + 1e-9 ? 'Лучший бак! 🎉' : st.last > st.avg * 1.1 ? 'Хуже среднего на ' + fmt((st.last / st.avg - 1) * 100, 0) + '%' : 'На уровне среднего';
    renderChart(st);
  }
  function cell(v, lbl) { return '<div class="stat"><b>' + v + '</b><span>' + lbl + '</span></div>'; }

  function renderChart(st) {
    var c = $('chart');
    var items = st.tanks.slice(-14);
    var max = Math.max.apply(null, st.cons.slice(-14));
    c.innerHTML = '';
    items.forEach(function (r, i) {
      var v = st.cons[st.cons.length - items.length + i];
      var b = document.createElement('div');
      b.className = 'bar' + (v < st.avg - 1e-9 ? ' good' : v > st.avg * 1.1 ? ' bad' : '');
      b.style.height = Math.max(8, v / max * 130) + 'px';
      b.innerHTML = '<span class="bar-v">' + fmt(v, 1) + '</span><span class="bar-d">' + L.dateOf(r.date).getDate() + '.' + String(L.dateOf(r.date).getMonth() + 1) + '</span>';
      b.addEventListener('click', function () {
        $('chart-hint').textContent = fmtDate(r.date) + ': ' + fmt(v) + ' л/100км · ' + fmt(L.parseNum(r.liters), 1) + ' л на ' + fmt(L.parseNum(r.km), 0) + ' км' + (r.station ? ' · ' + r.station : '');
      });
      c.appendChild(b);
    });
  }

  function renderHistory() {
    var el = $('history-list');
    var tanks = L.sortByDate(records).reverse();
    if (!tanks.length) { el.innerHTML = '<p class="empty">История пуста</p>'; return; }
    el.innerHTML = '';
    tanks.forEach(function (r) {
      var card = document.createElement('div');
      card.className = 'card row';
      var c = L.validTank(r) ? L.consumption(L.parseNum(r.liters), L.parseNum(r.km)) : null;
      card.innerHTML = '<div><b>' + fmtDate(r.date) + '</b><span>' + fmt(L.parseNum(r.liters), 1) + ' л · ' + fmt(L.parseNum(r.km), 0) + ' км' + (c ? ' · ' + fmt(c) + ' л/100км' : '') + (r.station ? ' · ' + r.station : '') + '</span></div>';
      var del = document.createElement('button');
      del.className = 'del';
      del.type = 'button';
      del.textContent = '✕';
      del.addEventListener('click', async function () {
        if (!confirm('Удалить заправку ' + fmtDate(r.date) + '?')) return;
        await removeOne(r.id);
        records = records.filter(function (x) { return x.id !== r.id; });
        renderAll();
        toast('Удалено');
      });
      card.appendChild(del);
      el.appendChild(card);
    });
  }

  function insightCard(icon, title, text) {
    return '<div class="card insight"><h2>' + icon + ' ' + title + '</h2><p>' + text + '</p></div>';
  }
  function renderAnalysis() {
    var el = $('insights');
    var n = records.filter(L.validTank).length;
    if (n < 3) { el.innerHTML = '<div class="card insight"><h2>🧠 Анализ</h2><p>Добавьте хотя бы 3 заправки — и здесь появится прогноз расхода, тренд, аномалии и сезонность. Модель обучается на ваших данных прямо на телефоне.</p></div>'; return; }
    var html = '<div class="card insight"><h2>🧠 Модель</h2><p>Обучена на ваших ' + n + ' заправках · всё считается локально</p></div>';
    var tr = L.linearTrend(records);
    if (tr) {
      var dir = tr.slopePerMonth < -0.05 ? 'снижается' : tr.slopePerMonth > 0.05 ? 'растёт' : 'стабилен';
      var q = tr.r2 > 0.5 ? 'уверенный' : tr.r2 > 0.2 ? 'заметный' : 'слабый';
      var t = 'Расход ' + dir + ' на ' + fmt(Math.abs(tr.slopePerMonth), 2) + ' л/100км в месяц (' + q + ' тренд). ';
      if (tr.slopePerMonth > 0.1) t += 'Совет: проверьте давление в шинах и стиль езды.';
      else if (tr.slopePerMonth < -0.1) t += 'Так держать!';
      html += insightCard('📈', 'Тренд', t);
    }
    var an = L.anomalies(records);
    an.forEach(function (a) {
      html += insightCard(a.high ? '🚨' : '✨', a.high ? 'Аномально высокий бак' : 'Аномально экономный бак',
        fmtDate(a.date) + ': ' + fmt(a.value) + ' л/100км — ' + (a.high ? 'пробки, прогревы или проблемы с машиной?' : 'отличная езда или трасса.'));
    });
    var se = L.seasonality(records);
    if (se) html += insightCard('❄️', 'Сезонность', 'Зимой расход ' + (se.diffPct >= 0 ? 'выше на ' : 'ниже на ') + fmt(Math.abs(se.diffPct), 0) + '%, чем летом (' + fmt(se.winter) + ' против ' + fmt(se.summer) + ').');
    var fc = L.forecasts(records, settings.tankVol);
    if (fc) {
      var f = [];
      if (isFinite(fc.nextTank)) f.push('следующий бак ≈ <b>' + fmt(fc.nextTank) + ' л/100км</b>');
      if (fc.nextDate) f.push('следующая заправка ≈ <b>' + fmtDate(fc.nextDate) + '</b>');
      if (fc.rangeKm) f.push('запас хода на полном баке (' + fmt(settings.tankVol, 0) + ' л) ≈ <b>' + fmt(fc.rangeKm, 0) + ' км</b>');
      html += insightCard('🔮', 'Прогнозы', f.join('<br>'));
    }
    el.innerHTML = html;
  }

  function renderBackupNote() {
    var last = localStorage.getItem('fa_last_backup');
    $('backup-note').textContent = last ? 'Последняя копия: ' + last : 'Копию ещё не делали';
  }

  /* --- сохранение --- */
  async function onSave() {
    var f = {
      date: $('f-date').value,
      liters: $('f-liters').value,
      km: $('f-km').value,
      fuel: $('f-fuel').value,
      station: $('f-station').value
    };
    var err = L.validate(f);
    if (err) { setMsg(err, true); return; }
    var btn = $('f-save');
    btn.disabled = true;
    try {
      var rec = {
        id: 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
        date: f.date,
        liters: L.parseNum(f.liters),
        km: L.parseNum(f.km),
        fuel: f.fuel.trim() || 'ДТ',
        station: f.station.trim(),
        created: new Date().toISOString()
      };
      var mode = await saveOne(rec);
      records.push(rec);
      clearForm();
      closeSheet();
      renderAll();
      toast(mode === 'local' ? 'Сохранено (резервное хранилище)' : 'Сохранено ✓');
    } catch (e) {
      setMsg('Не удалось сохранить: ' + (e && e.message ? e.message : 'неизвестная ошибка'), true);
    } finally {
      btn.disabled = false;
    }
  }

  /* --- вкладки --- */
  var TITLES = { overview: 'Обзор', history: 'История', analysis: 'Анализ', settings: 'Настройки' };
  function switchTab(name) {
    document.querySelectorAll('.tab-btn').forEach(function (b) { b.classList.toggle('active', b.dataset.tab === name); });
    document.querySelectorAll('.panel').forEach(function (p) { p.classList.toggle('active', p.dataset.panel === name); });
    $('tab-title').textContent = TITLES[name] || '';
  }

  /* --- файлы --- */
  function download(name, text, type) {
    var blob = new Blob([text], { type: type });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  }

  /* --- автообновление --- */
  async function checkUpdate() {
    try {
      var r = await fetch('app-version.json', { cache: 'no-store' });
      var j = await r.json();
      var cur = localStorage.getItem('fa_version');
      if (cur && cur !== j.version) {
        localStorage.setItem('fa_version', j.version);
        toast('Обновляем до новой версии…');
        setTimeout(function () { location.reload(); }, 1200);
      } else if (!cur) {
        localStorage.setItem('fa_version', j.version);
      }
    } catch (e) { /* офлайн — молча */ }
  }

  function init() {
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
    try { settings.tankVol = L.parseNum(localStorage.getItem('fa_tank')) || 50; } catch (_) {}
    $('s-tank').value = String(settings.tankVol).replace('.', ',');

    document.querySelectorAll('.tab-btn').forEach(function (b) {
      b.addEventListener('click', function () { switchTab(b.dataset.tab); });
    });
    $('fab').addEventListener('click', openSheet);
    $('sheet-backdrop').addEventListener('click', closeSheet);
    $('f-save').addEventListener('click', onSave);
    ['f-liters', 'f-km'].forEach(function (id) {
      $(id).addEventListener('input', function () {
        var l = L.parseNum($('f-liters').value), k = L.parseNum($('f-km').value);
        $('f-preview').textContent = l > 0 && k > 0 ? 'Расход этой заправки: ' + fmt(L.consumption(l, k)) + ' л/100км' : '';
      });
    });
    $('s-save').addEventListener('click', function () {
      var v = L.parseNum($('s-tank').value);
      if (!(v > 0 && v < 500)) { toast('Введите объём бака в литрах'); return; }
      settings.tankVol = v;
      localStorage.setItem('fa_tank', String(v));
      $('s-tank').classList.remove('invalid');
      renderAll();
      toast('Сохранено ✓');
    });
    $('btn-csv').addEventListener('click', function () {
      if (!records.length) { toast('Пока нет данных'); return; }
      download('zapravki-' + new Date().toISOString().slice(0, 10) + '.csv', L.buildCSV(records), 'text/csv;charset=utf-8');
    });
    $('s-csv2').addEventListener('click', function () {
      if (!records.length) { toast('Пока нет данных'); return; }
      download('zapravki-' + new Date().toISOString().slice(0, 10) + '.csv', L.buildCSV(records), 'text/csv;charset=utf-8');
    });
    $('s-backup').addEventListener('click', function () {
      var data = { app: 'fuel-analyzer', exported: new Date().toISOString(), settings: settings, records: records };
      download('fuel-backup-' + new Date().toISOString().slice(0, 10) + '.json', JSON.stringify(data, null, 2), 'application/json');
      localStorage.setItem('fa_last_backup', fmtDate(new Date().toISOString().slice(0, 10)));
      renderBackupNote();
      toast('Копия сохранена ✓');
    });
    $('s-restore').addEventListener('click', function () { $('s-file').click(); });
    $('s-file').addEventListener('change', async function (e) {
      var file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        var data = JSON.parse(await file.text());
        if (!data || !Array.isArray(data.records)) throw new Error('неверный формат файла');
        for (var i = 0; i < data.records.length; i++) await saveOne(data.records[i]);
        records = await loadAll();
        if (data.settings && L.parseNum(data.settings.tankVol) > 0) {
          settings.tankVol = L.parseNum(data.settings.tankVol);
          localStorage.setItem('fa_tank', String(settings.tankVol));
        }
        renderAll();
        toast('Восстановлено: ' + data.records.length + ' заправок ✓');
      } catch (err) {
        toast('Не удалось восстановить: ' + (err.message || 'ошибка'));
      }
      e.target.value = '';
    });

    loadAll().then(function (recs) {
      records = recs || [];
      renderAll();
      checkUpdate();
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
