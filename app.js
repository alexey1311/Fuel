'use strict';

/* ================= УТИЛИТЫ ================= */
function pad2(n){ return String(n).padStart(2,'0'); }
function isoOf(d){ return d.getFullYear() + '-' + pad2(d.getMonth()+1) + '-' + pad2(d.getDate()); }
function dateOf(s){
  if(typeof s !== 'string') return null;
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if(!m) return null;
  var y = +m[1], mo = +m[2], d = +m[3];
  var dt = new Date(y, mo-1, d);
  if(dt.getFullYear() !== y || dt.getMonth() !== mo-1 || dt.getDate() !== d) return null;
  return dt;
}
function fmtDate(d){ return d.toLocaleDateString('ru-RU', {day:'numeric', month:'short', year:'numeric'}); }
function fmtNum(x, dec){
  if(dec === undefined) dec = 2;
  return x.toLocaleString('ru-RU', {minimumFractionDigits:dec, maximumFractionDigits:dec});
}
function parseNum(v){
  if(typeof v !== 'string') return null;
  v = v.replace(/\s+/g, '').replace(',', '.');
  if(!v) return null;
  var n = Number(v);
  if(!isFinite(n) || n <= 0) return null;
  return n;
}
function parseNumOrNull(v){
  if(typeof v !== 'string') return null;
  v = v.replace(/\s+/g, '').replace(',', '.');
  if(!v) return null;
  var n = Number(v);
  if(!isFinite(n) || n <= 0) return null;
  return n;
}
function plural(n, forms){
  var m10 = n % 10, m100 = n % 100;
  if(m10 === 1 && m100 !== 11) return forms[0];
  if(m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return forms[1];
  return forms[2];
}
function daysBetween(d1, d2){ return Math.round((d2 - d1) / 86400000); }
function addDays(d, n){ var r = new Date(d); r.setDate(r.getDate() + n); return r; }
function median(arr){
  if(!arr.length) return null;
  var s = arr.slice().sort(function(a,b){ return a-b; });
  var mid = Math.floor(s.length/2);
  return s.length % 2 ? s[mid] : (s[mid-1]+s[mid])/2;
}

/* ================= ХРАНИЛИЩЕ (IndexedDB) ================= */
var db = null;
var fills = [];
var settings = { tank: 50 };

function openDB(){
  return new Promise(function(resolve, reject){
    var req = indexedDB.open('fuel-analyzer', 1);
    req.onupgradeneeded = function(e){
      var d = e.target.result;
      if(!d.objectStoreNames.contains('fills')){
        d.createObjectStore('fills', {keyPath:'id', autoIncrement:true});
      }
      if(!d.objectStoreNames.contains('settings')){
        d.createObjectStore('settings');
      }
    };
    req.onsuccess = function(){ resolve(req.result); };
    req.onerror = function(){ reject(req.error); };
  });
}
function tx(store, mode, fn){
  return new Promise(function(resolve, reject){
    var t = db.transaction(store, mode);
    var s = t.objectStore(store);
    var out = fn(s);
    t.oncomplete = function(){ resolve(out && out.result !== undefined ? out.result : undefined); };
    t.onerror = function(){ reject(t.error); };
  });
}
function dbGetAll(){
  return new Promise(function(resolve, reject){
    var t = db.transaction('fills');
    var req = t.objectStore('fills').getAll();
    req.onsuccess = function(){ resolve(req.result || []); };
    req.onerror = function(){ reject(req.error); };
  });
}
function dbAdd(rec){
  return new Promise(function(resolve, reject){
    var t = db.transaction('fills', 'readwrite');
    var req = t.objectStore('fills').add(rec);
    req.onsuccess = function(){ resolve(req.result); };
    req.onerror = function(){ reject(req.error); };
  });
}
function dbDelete(id){
  return new Promise(function(resolve, reject){
    var t = db.transaction('fills', 'readwrite');
    var req = t.objectStore('fills').delete(id);
    req.onsuccess = function(){ resolve(); };
    req.onerror = function(){ reject(req.error); };
  });
}
function dbClear(){
  return new Promise(function(resolve, reject){
    var t = db.transaction('fills', 'readwrite');
    var req = t.objectStore('fills').clear();
    req.onsuccess = function(){ resolve(); };
    req.onerror = function(){ reject(req.error); };
  });
}
function settingsGet(){
  return new Promise(function(resolve){
    try{
      var req = db.transaction('settings').objectStore('settings').get('main');
      req.onsuccess = function(){ resolve(req.result || {tank:50}); };
      req.onerror = function(){ resolve({tank:50}); };
    }catch(e){ resolve({tank:50}); }
  });
}
function settingsSet(s){
  return new Promise(function(resolve){
    try{
      var t = db.transaction('settings', 'readwrite');
      t.objectStore('settings').put(s, 'main');
      t.oncomplete = resolve; t.onerror = resolve;
    }catch(e){ resolve(); }
  });
}

/* ================= РАСЧЁТЫ ================= */
function consumption(f){
  if(!f) return null;
  var l = +f.liters, km = +f.km;
  if(km > 0 && l > 0) return l / km * 100;
  return null;
}
function sortedFills(list){
  return list.slice().sort(function(a,b){
    var da = dateOf(a.date), db_ = dateOf(b.date);
    if(da && db_) return da - db_;
    if(da) return -1;
    if(db_) return 1;
    return 0;
  });
}
function computeStats(list){
  var valid = list.filter(function(f){ return consumption(f) != null; });
  var sumL = 0, sumKm = 0;
  valid.forEach(function(f){ sumL += +f.liters; sumKm += +f.km; });
  var avg = sumKm > 0 ? sumL / sumKm * 100 : null;
  var best = null;
  valid.forEach(function(f){ var c = consumption(f); if(best === null || c < best) best = c; });
  var last = null;
  valid.forEach(function(f){
    if(!last || dateOf(f.date) > dateOf(last.date)) last = f;
  });
  return {
    avg: avg,
    best: best,
    last: last,
    lastConsumption: last ? consumption(last) : null,
    sumL: sumL,
    sumKm: sumKm,
    valid: valid
  };
}
function linearTrend(points){
  var n = points.length;
  if(n < 3) return null;
  var sx=0, sy=0, sxx=0, sxy=0;
  for(var i=0;i<n;i++){
    sx += points[i].x; sy += points[i].y;
    sxx += points[i].x * points[i].x;
    sxy += points[i].x * points[i].y;
  }
  var denom = n * sxx - sx * sx;
  if(denom === 0) return null;
  var b = (n * sxy - sx * sy) / denom;
  var a = (sy - b * sx) / n;
  var meanY = sy / n, ssTot = 0, ssRes = 0;
  for(var j=0;j<n;j++){
    var pred = a + b * points[j].x;
    ssTot += Math.pow(points[j].y - meanY, 2);
    ssRes += Math.pow(points[j].y - pred, 2);
  }
  var r2 = ssTot > 0 ? 1 - ssRes / ssTot : 0;
  return { a:a, b:b, r2:r2, slopeMonth: b * 30.4375 };
}
function findAnomalies(list, avg){
  if(!list.length) return [];
  var vals = list.map(consumption);
  var mean = vals.reduce(function(s,v){ return s+v; }, 0) / vals.length;
  var variance = vals.reduce(function(s,v){ return s + Math.pow(v-mean,2); }, 0) / vals.length;
  var std = Math.sqrt(variance);
  var out = [];
  if(std === 0) return out;
  list.forEach(function(f, i){
    var z = (vals[i] - mean) / std;
    if(z > 1.7){
      out.push({fill:f, cons:vals[i], z:z, icon:'🚨', kind:'high'});
    } else if(z < -1.7){
      out.push({fill:f, cons:vals[i], z:z, icon:'✨', kind:'low'});
    }
  });
  return out;
}
function seasonality(sortedValid){
  var winter = [], warm = [];
  sortedValid.forEach(function(f){
    var d = dateOf(f.date);
    if(!d) return;
    var m = d.getMonth();
    if(m === 10 || m === 11 || m === 0 || m === 1 || m === 2) winter.push(consumption(f));
    else warm.push(consumption(f));
  });
  if(winter.length < 2 || warm.length < 2) return null;
  var avgW = winter.reduce(function(s,v){return s+v;},0)/winter.length;
  var avgWm = warm.reduce(function(s,v){return s+v;},0)/warm.length;
  if(avgWm === 0) return null;
  return { winterAvg:avgW, warmAvg:avgWm, diffPct:(avgW - avgWm)/avgWm*100 };
}
function nextFillForecast(sortedValid){
  if(sortedValid.length < 3) return null;
  var intervals = [];
  for(var i=1;i<sortedValid.length;i++){
    var d1 = dateOf(sortedValid[i-1].date), d2 = dateOf(sortedValid[i].date);
    if(d1 && d2){
      var gap = daysBetween(d1, d2);
      if(gap > 0) intervals.push(gap);
    }
  }
  if(!intervals.length) return null;
  var med = median(intervals);
  var lastDate = dateOf(sortedValid[sortedValid.length-1].date);
  if(!lastDate) return null;
  return { medianInterval: med, nextDate: addDays(lastDate, med) };
}
function buildInsights(){
  var out = [];
  var sorted = sortedFills(fills);
  var stats = computeStats(fills);
  var validSorted = sorted.filter(function(f){ return consumption(f) != null; });

  if(validSorted.length >= 3){
    /* --- тренд --- */
    var points = [];
    var first = dateOf(validSorted[0].date);
    validSorted.forEach(function(f){
      points.push({ x: daysBetween(first, dateOf(f.date)), y: consumption(f) });
    });
    var tr = linearTrend(points);
    if(tr && tr.slopeMonth !== 0){
      var abs = Math.abs(tr.slopeMonth);
      var dir = tr.slopeMonth > 0 ? 'растёт' : 'снижается';
      var conf = tr.r2 > 0.7 ? 'уверенный тренд' : (tr.r2 > 0.4 ? 'умеренный тренд' : 'слабый тренд');
      var tip = tr.slopeMonth > 0
        ? ' Стоит проверить давление в шинах и стиль езды.'
        : ' Отличная динамика — так держать.';
      out.push({icon:'📈', text:'Тренд: расход ' + dir + ' примерно на ' + fmtNum(abs,2) + ' л/100км в месяц (' + conf + ').' + tip});
    }

    /* --- аномалии --- */
    var anomalies = findAnomalies(validSorted, stats.avg);
    anomalies.forEach(function(an){
      if(an.kind === 'high'){
        out.push({icon:'🚨', text: fmtDate(dateOf(an.fill.date)) + ' — бак ' + fmtNum(an.cons) + ' л/100км, заметно выше среднего (' + fmtNum(stats.avg) + '). Пробки, прогревы или стоит проверить машину?'});
      } else {
        out.push({icon:'✨', text: fmtDate(dateOf(an.fill.date)) + ' — бак ' + fmtNum(an.cons) + ' л/100км: аномально экономный. Может, трасса?'});
      }
    });

    /* --- сезонность --- */
    var season = seasonality(validSorted);
    if(season){
      if(season.diffPct > 5){
        out.push({icon:'❄️', text:'Зимой расход выше примерно на ' + fmtNum(season.diffPct,0) + '% — это нормально для холодов.'});
      } else if(season.diffPct < -5){
        out.push({icon:'☀️', text:'Зимой расход ниже примерно на ' + fmtNum(-season.diffPct,0) + '% — необычно.'});
      } else {
        out.push({icon:'🔄', text:'Зимний и летний расход примерно одинаковые — сезонность не выражена.'});
      }
    }

    /* --- прогнозы --- */
    var nf = nextFillForecast(validSorted);
    if(nf){
      out.push({icon:'📅', text:'Следующая заправка примерно ' + fmtDate(nf.nextDate) + ' (обычно заправляешься раз в ' + fmtNum(nf.medianInterval,1) + ' дн.).'});
      if(tr){
        var lastFill = validSorted[validSorted.length-1];
        var xLast = daysBetween(first, dateOf(lastFill.date));
        var pred = tr.a + tr.b * (xLast + nf.medianInterval);
        if(pred > 0 && pred < 50){
          out.push({icon:'🔮', text:'Прогноз следующего бака: ~' + fmtNum(pred) + ' л/100км.'});
        }
      }
    }
    if(stats.avg && settings.tank > 0){
      var range = settings.tank / stats.avg * 100;
      out.push({icon:'🛣', text:'На полном баке (' + fmtNum(settings.tank,0) + ' л) — примерно ' + fmtNum(range,0) + ' км хода.'});
    }
  }
  return out;
}

/* ================= РЕНДЕР ================= */
var el = function(id){ return document.getElementById(id); };
var TAB_TITLES = {overview:'Обзор', history:'История', analysis:'Анализ', settings:'Настройки'};

function animateValue(node, to, dec){
  var from = parseFloat(node.dataset.v || '0') || 0;
  node.dataset.v = String(to);
  var start = null;
  var dur = 600;
  function step(ts){
    if(!start) start = ts;
    var p = Math.min((ts - start) / dur, 1);
    p = 1 - Math.pow(1 - p, 3);
    node.textContent = fmtNum(from + (to - from) * p, dec);
    if(p < 1) requestAnimationFrame(step);
  }
  requestAnimationFrame(step);
}

function renderStats(stats){
  var has = stats.valid.length >= 2;
  el('overviewEmpty').hidden = has;
  if(has){
    animateValue(el('stAvg'), stats.avg || 0, 2);
    animateValue(el('stLast'), stats.lastConsumption || 0, 2);
    animateValue(el('stBest'), stats.best || 0, 2);
    animateValue(el('stTotalL'), stats.sumL, 1);
  }
}

function renderRing(stats){
  var ringFg = el('ringFg');
  var C = 282.74;
  if(!stats.lastConsumption || !stats.avg){
    ringFg.style.strokeDashoffset = C;
    el('ringText').innerHTML = '';
    return;
  }
  var c = stats.lastConsumption, avg = stats.avg;
  var maxRef = Math.max.apply(null, stats.valid.map(consumption).concat([avg * 1.2]));
  var pct = Math.min(Math.max(c / maxRef, 0.04), 1);
  ringFg.style.strokeDashoffset = String(C * (1 - pct));
  var color, label;
  if(c < avg * 0.95){
    color = 'var(--green)';
    label = 'На ' + fmtNum((1 - c/avg)*100, 0) + '% экономнее среднего';
  } else if(c > avg * 1.05){
    color = 'var(--red)';
    label = 'На ' + fmtNum((c/avg - 1)*100, 0) + '% выше среднего';
  } else {
    color = 'var(--accent)';
    label = 'На уровне среднего';
  }
  ringFg.style.stroke = color;
  el('ringValue').textContent = fmtNum(c);
  el('ringText').innerHTML = '<b>' + label + '</b>';
}

function renderChart(stats){
  var chart = el('chart');
  chart.innerHTML = '';
  var detail = el('chartDetail');
  detail.textContent = '';
  if(stats.valid.length < 2) return;
  var bars = stats.valid.slice(-14);
  var cons = bars.map(consumption);
  var maxC = Math.max.apply(null, cons);
  bars.forEach(function(f, i){
    var c = cons[i];
    var d = document.createElement('div');
    d.className = 'bar';
    var h = Math.max(c / maxC * 100, 4);
    d.style.height = h + '%';
    if(stats.avg){
      if(c < stats.avg * 0.95) d.classList.add('b-green');
      else if(c > stats.avg * 1.05) d.classList.add('b-red');
    }
    d.title = fmtDate(dateOf(f.date));
    d.addEventListener('click', function(){
      detail.textContent = fmtDate(dateOf(f.date)) + ' — ' + fmtNum(+f.liters,1) + ' л, ' + fmtNum(+f.km,0) + ' км, ' + fmtNum(c) + ' л/100км';
    });
    d.style.animationDelay = (i * 40) + 'ms';
    chart.appendChild(d);
  });
}

function dotColor(c, avg){
  if(!avg) return 'd-blue';
  if(c < avg * 0.95) return 'd-green';
  if(c > avg * 1.05) return 'd-red';
  return 'd-blue';
}

function renderHistory(stats){
  var list = el('historyList');
  list.innerHTML = '';
  var sorted = sortedFills(fills).reverse();
  el('historyEmpty').hidden = sorted.length > 0;
  sorted.forEach(function(f){
    var c = consumption(f);
    var row = document.createElement('div');
    row.className = 'h-row';

    var dot = document.createElement('span');
    dot.className = 'badge-dot ' + dotColor(c, stats.avg);

    var info = document.createElement('div');
    info.className = 'h-info';
    var d1 = document.createElement('div');
    d1.className = 'h-date';
    var dd = dateOf(f.date);
    d1.textContent = dd ? fmtDate(dd) : String(f.date);
    var sub = document.createElement('div');
    sub.className = 'h-sub';
    var parts = [fmtNum(+f.liters,1) + ' л', fmtNum(+f.km,0) + ' км'];
    if(f.fuel) parts.push(f.fuel);
    if(f.station) parts.push(f.station);
    sub.textContent = parts.join(' · ');

    var cons = document.createElement('div');
    cons.className = 'h-cons';
    cons.textContent = c != null ? fmtNum(c) + ' л/100км' : '—';

    var del = document.createElement('button');
    del.type = 'button';
    del.className = 'h-del';
    del.setAttribute('aria-label', 'Удалить заправку');
    del.textContent = '✕';
    del.addEventListener('click', function(){
      if(confirm('Удалить заправку от ' + (dd ? fmtDate(dd) : f.date) + '?')){
        dbDelete(f.id).then(function(){
          fills = fills.filter(function(x){ return x.id !== f.id; });
          renderAll();
          showToast('Заправка удалена');
        }).catch(function(){ showToast('Не удалось удалить'); });
      }
    });

    info.appendChild(d1); info.appendChild(sub);
    row.appendChild(dot); row.appendChild(info); row.appendChild(cons); row.appendChild(del);
    list.appendChild(row);
  });
}

function renderInsights(){
  var list = el('insightsList');
  list.innerHTML = '';
  var insights = buildInsights();
  el('analysisEmpty').hidden = fills.length >= 3;
  el('mlNote').textContent = 'Модель обучена на твоих ' + fills.length + ' ' + plural(fills.length, ['заправке','заправках','заправках']) + ' — всё считается на устройстве, без интернета.';
  insights.forEach(function(ins){
    var row = document.createElement('div');
    row.className = 'insight';
    var ic = document.createElement('span');
    ic.className = 'insight-icon';
    ic.textContent = ins.icon;
    var tx = document.createElement('span');
    tx.textContent = ins.text;
    row.appendChild(ic); row.appendChild(tx);
    list.appendChild(row);
  });
}

function renderSettings(){
  el('sTank').value = settings.tank ? String(settings.tank).replace('.', ',') : '';
  var n = fills.length;
  el('dataCount').textContent = 'Записей: ' + n + ' ' + plural(n, ['заправка','заправки','заправок']) + '. Данные хранятся только на этом устройстве.';
  el('versionNote').textContent = 'Заправки v' + window.APP_VERSION + ' · офлайн-приложение';
  var lb = localStorage.getItem('lastBackup');
  el('lastBackupNote').textContent = lb ? 'Последняя копия: ' + lb : 'Резервную копию ещё не сохраняли.';
}

function renderAll(){
  var stats = computeStats(fills);
  renderStats(stats);
  renderRing(stats);
  renderChart(stats);
  renderHistory(stats);
  renderInsights();
  renderSettings();
}

/* ================= ФОРМА ================= */
var sheetOverlay, currentEditing = null;

function openSheet(){
  el('fDate').value = isoOf(new Date());
  el('fLiters').value = '';
  el('fKm').value = '';
  el('fFuel').value = '';
  el('fStation').value = '';
  el('fPreview').textContent = '';
  el('formError').textContent = '';
  sheetOverlay.hidden = false;
  sheetOverlay.classList.remove('closing');
  setTimeout(function(){ el('fLiters').focus({preventScroll:true}); }, 350);
}
function closeSheet(){
  sheetOverlay.classList.add('closing');
  setTimeout(function(){
    sheetOverlay.hidden = true;
    sheetOverlay.classList.remove('closing');
  }, 220);
}
function updatePreview(){
  var l = parseNumOrNull(el('fLiters').value);
  var km = parseNumOrNull(el('fKm').value);
  if(l && km){
    el('fPreview').textContent = 'Расход этой заправки: ' + fmtNum(l / km * 100) + ' л/100км';
  } else {
    el('fPreview').textContent = '';
  }
}

function saveFill(){
  var err = el('formError');
  err.textContent = '';
  var dateStr = el('fDate').value;
  var d = dateOf(dateStr);
  if(!d){
    err.textContent = 'Выбери дату заправки';
    el('fDate').classList.add('shake');
    setTimeout(function(){ el('fDate').classList.remove('shake'); }, 450);
    return;
  }
  var liters = parseNumOrNull(el('fLiters').value);
  if(!liters){
    err.textContent = 'Введи количество литров — например 42,5';
    el('fLiters').classList.add('shake');
    setTimeout(function(){ el('fLiters').classList.remove('shake'); }, 450);
    return;
  }
  var km = parseNumOrNull(el('fKm').value);
  if(!km){
    err.textContent = 'Введи пройденные километры — например 510';
    el('fKm').classList.add('shake');
    setTimeout(function(){ el('fKm').classList.remove('shake'); }, 450);
    return;
  }
  var rec = {
    date: isoOf(d),
    liters: liters,
    km: km,
    fuel: el('fFuel').value.trim().slice(0, 40),
    station: el('fStation').value.trim().slice(0, 60)
  };
  dbAdd(rec).then(function(id){
    rec.id = id;
    fills.push(rec);
    closeSheet();
    renderAll();
    showToast('Заправка сохранена ✅');
  }).catch(function(){
    err.textContent = 'Не удалось сохранить. Попробуй ещё раз.';
  });
}

/* ================= ВКЛАДКИ ================= */
function switchTab(name){
  document.querySelectorAll('.tab-panel').forEach(function(p){ p.classList.remove('active'); });
  var panel = el('tab-' + name);
  if(panel) panel.classList.add('active');
  document.querySelectorAll('.tab').forEach(function(t){
    t.classList.toggle('active', t.dataset.tab === name);
  });
  el('pageTitle').textContent = TAB_TITLES[name] || 'Обзор';
  window.scrollTo(0, 0);
}

/* ================= ЭКСПОРТ / КОПИИ ================= */
function csvEscape(v){
  v = String(v);
  if(v.indexOf(';') !== -1 || v.indexOf('"') !== -1) v = '"' + v.replace(/"/g, '""') + '"';
  return v;
}
function exportCsv(){
  if(!fills.length){ showToast('Нет данных для экспорта'); return; }
  var rows = [['Дата','Литры','Километры','Расход, л/100км','Топливо','АЗС']];
  sortedFills(fills).forEach(function(f){
    var c = consumption(f);
    var dd = dateOf(f.date);
    rows.push([
      dd ? dd.toLocaleDateString('ru-RU') : f.date,
      String(+f.liters).replace('.', ','),
      String(+f.km).replace('.', ','),
      c != null ? fmtNum(c).replace(/\s/g, ' ') : '',
      f.fuel || '', f.station || ''
    ]);
  });
  var csv = '\uFEFF' + rows.map(function(r){ return r.map(csvEscape).join(';'); }).join('\r\n');
  downloadFile('zapravki.csv', csv, 'text/csv;charset=utf-8');
}
function downloadFile(name, content, mime){
  var blob = new Blob([content], {type: mime});
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(function(){ URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
function saveBackup(){
  var payload = {
    app: 'fuel-analyzer',
    version: window.APP_VERSION,
    exported: new Date().toISOString(),
    settings: settings,
    fills: fills
  };
  downloadFile('fuel-analyzer-backup.json', JSON.stringify(payload, null, 2), 'application/json');
  localStorage.setItem('lastBackup', fmtDate(new Date()));
  renderSettings();
  showToast('Копия сохранена в загрузки 💾');
}
function restoreBackup(file){
  var reader = new FileReader();
  reader.onload = function(){
    var data;
    try{
      data = JSON.parse(String(reader.result));
    }catch(e){
      showToast('Файл копии повреждён');
      return;
    }
    if(!data || !Array.isArray(data.fills)){
      showToast('Это не копия приложения');
      return;
    }
    if(!confirm('Заменить все текущие данные на копию из ' + data.fills.length + ' ' + plural(data.fills.length, ['заправки','заправок','заправок']) + '?')) return;
    dbClear().then(function(){
      var chain = Promise.resolve();
      data.fills.forEach(function(f){
        chain = chain.then(function(){
          return dbAdd({
            date: f.date, liters: +f.liters, km: +f.km,
            fuel: f.fuel || '', station: f.station || ''
          });
        });
      });
      return chain;
    }).then(function(){
      return dbGetAll();
    }).then(function(all){
      fills = all;
      if(data.settings && +data.settings.tank > 0){
        settings = {tank: +data.settings.tank};
        return settingsSet(settings);
      }
    }).then(function(){
      renderAll();
      showToast('Копия восстановлена ✅');
    }).catch(function(){
      showToast('Ошибка восстановления');
    });
  };
  reader.readAsText(file);
}

/* ================= TOAST ================= */
var toastTimer = null;
function showToast(msg, ms){
  var t = el('toast');
  t.textContent = msg;
  t.hidden = false;
  t.classList.remove('out');
  if(toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(function(){
    t.classList.add('out');
    setTimeout(function(){ t.hidden = true; }, 260);
  }, ms || 2200);
}

/* ================= ОБНОВЛЕНИЕ ================= */
var swReg = null;
var updateToastShown = false;
function registerSW(){
  if(!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('sw.js').then(function(r){ swReg = r; }).catch(function(){});
}
function checkVersion(){
  if(!navigator.onLine) return;
  if(updateToastShown) return;
  fetch('app-version.json?ts=' + Date.now(), {cache:'no-store'})
    .then(function(r){ return r.ok ? r.json() : null; })
    .then(function(j){
      if(!j || !j.version) return;
      if(j.version === window.APP_VERSION) return;
      if(j.version === sessionStorage.getItem('lastUpdateReload')) return;
      updateToastShown = true;
      sessionStorage.setItem('lastUpdateReload', j.version);
      showToast('Обновляем до новой версии…', 5000);
      var p = swReg ? swReg.update() : Promise.resolve();
      p.catch(function(){}).then(function(){
        setTimeout(function(){ location.reload(); }, 1400);
      });
    })
    .catch(function(){});
}

/* ================= ИНИЦИАЛИЗАЦИЯ ================= */
function init(){
  sheetOverlay = el('sheetOverlay');

  /* вкладки */
  document.querySelectorAll('.tab').forEach(function(t){
    t.addEventListener('click', function(){ switchTab(t.dataset.tab); });
  });

  /* форма */
  el('addBtn').addEventListener('click', openSheet);
  el('saveBtn').addEventListener('click', saveFill);
  sheetOverlay.addEventListener('click', function(e){
    if(e.target === sheetOverlay) closeSheet();
  });
  el('fLiters').addEventListener('input', updatePreview);
  el('fKm').addEventListener('input', updatePreview);

  /* экспорт и настройки */
  el('exportCsvBtn').addEventListener('click', exportCsv);
  el('backupBtn').addEventListener('click', saveBackup);
  el('restoreBtn').addEventListener('click', function(){ el('restoreFile').click(); });
  el('restoreFile').addEventListener('change', function(e){
    if(e.target.files && e.target.files[0]) restoreBackup(e.target.files[0]);
    e.target.value = '';
  });
  el('clearAllBtn').addEventListener('click', function(){
    if(!confirm('Удалить все заправки безвозвратно? Сначала сохрани копию.')) return;
    dbClear().then(function(){
      fills = [];
      renderAll();
      showToast('Все данные удалены');
    });
  });
  el('sTank').addEventListener('change', function(){
    var v = parseNumOrNull(el('sTank').value);
    if(v && v > 0 && v < 500){
      settings = {tank: v};
      settingsSet(settings);
      renderAll();
    }
  });

  registerSW();
  window.addEventListener('online', checkVersion);
  document.addEventListener('visibilitychange', function(){
    if(!document.hidden) checkVersion();
  });
  setTimeout(checkVersion, 3000);
  setInterval(checkVersion, 90000);

  openDB().then(function(d){
    db = d;
    if(navigator.storage && navigator.storage.persist){
      navigator.storage.persist().catch(function(){});
    }
    return Promise.all([dbGetAll(), settingsGet()]);
  }).then(function(res){
    fills = res[0] || [];
    settings = res[1] || {tank: 50};
    renderAll();
  }).catch(function(){
    showToast('Ошибка хранилища: открой сайт в обычной вкладке');
    renderAll();
  });
}

if(document.readyState === 'loading'){
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
