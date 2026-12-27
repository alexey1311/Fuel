/* ============================================================
   Заправки — AI-аналитика расхода топлива
   Всё офлайн: данные в IndexedDB на телефоне, ML — локальные расчёты
   ============================================================ */
'use strict';
const APP_VERSION = '6.0.0';

/* ---------- Хранилище: IndexedDB + fallback + persistence ---------- */
let db = null, useLocal = false;

function idbOpen(){
  return new Promise((res, rej) => {
    if (!('indexedDB' in window)) return rej(new Error('no idb'));
    const r = indexedDB.open('fuel-analyzer', 1);
    r.onupgradeneeded = e => {
      const d = e.target.result;
      if (!d.objectStoreNames.contains('refuels')) d.createObjectStore('refuels', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('settings')) d.createObjectStore('settings', { keyPath: 'key' });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

async function initStore(){
  try {
    db = await idbOpen();
    if (navigator.storage && navigator.storage.persist) {
      try { await navigator.storage.persist(); } catch(e){}
    }
  } catch(e) {
    useLocal = true;
  }
}

async function getAllRecords(){
  if (useLocal) return JSON.parse(localStorage.getItem('fa_records') || '[]');
  return new Promise(res => {
    const rq = db.transaction('refuels','readonly').objectStore('refuels').getAll();
    rq.onsuccess = () => res(rq.result || []);
    rq.onerror = () => res([]);
  });
}

async function saveRecord(rec){
  if (useLocal) {
    const arr = JSON.parse(localStorage.getItem('fa_records') || '[]');
    const i = arr.findIndex(r => r.id === rec.id);
    if (i >= 0) arr[i] = rec; else arr.push(rec);
    localStorage.setItem('fa_records', JSON.stringify(arr));
    return;
  }
  return new Promise((res) => {
    const tx = db.transaction('refuels','readwrite');
    tx.objectStore('refuels').put(rec);
    tx.oncomplete = res; tx.onerror = res;
  });
}

async function removeRecord(id){
  if (useLocal) {
    const arr = JSON.parse(localStorage.getItem('fa_records') || '[]').filter(r => r.id !== id);
    localStorage.setItem('fa_records', JSON.stringify(arr));
    return;
  }
  return new Promise(res => {
    const tx = db.transaction('refuels','readwrite');
    tx.objectStore('refuels').delete(id);
    tx.oncomplete = res; tx.onerror = res;
  });
}

async function getSetting(key, def){
  if (useLocal) {
    const s = JSON.parse(localStorage.getItem('fa_settings') || '{}');
    return key in s ? s[key] : def;
  }
  return new Promise(res => {
    const rq = db.transaction('settings','readonly').objectStore('settings').get(key);
    rq.onsuccess = () => res(rq.result ? rq.result.value : def);
    rq.onerror = () => res(def);
  });
}

async function setSetting(key, value){
  if (useLocal) {
    const s = JSON.parse(localStorage.getItem('fa_settings') || '{}');
    s[key] = value;
    localStorage.setItem('fa_settings', JSON.stringify(s));
    return;
  }
  return new Promise(res => {
    const tx = db.transaction('settings','readwrite');
    tx.objectStore('settings').put({ key, value });
    tx.oncomplete = res; tx.onerror = res;
  });
}

/* ---------- Утилиты ---------- */
const $ = s => document.querySelector(s);
const fmt = (n, d = 1) => (Number.isFinite(n) ? n.toFixed(d).replace('.', ',') : '—');
const fmtDate = iso => new Date(iso + 'T00:00:00').toLocaleDateString('ru-RU', { day:'numeric', month:'short' });
const fmtDateFull = iso => new Date(iso + 'T00:00:00').toLocaleDateString('ru-RU', { day:'numeric', month:'long' });
const fmtISO = d => d.toISOString().slice(0,10);

let toastTimer;
function toast(msg, ms = 2400){
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  requestAnimationFrame(() => t.classList.add('show'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.classList.remove('show'); setTimeout(()=> t.hidden = true, 320); }, ms);
}

/* ---------- Данные ---------- */
let records = [];
let tank = 50;

const cons = r => (r.km > 0 ? r.liters / r.km * 100 : null);
const sortedRecords = () => [...records].sort((a,b) => a.date.localeCompare(b.date));

/* ============================================================
   ML-модуль: регрессия, аномалии, прогнозы — всё локально
   ============================================================ */
function linearRegression(xs, ys){
  const n = xs.length;
  if (n < 2) return null;
  const mx = xs.reduce((s,v)=>s+v,0)/n, my = ys.reduce((s,v)=>s+v,0)/n;
  let num = 0, den = 0;
  for (let i = 0; i < n; i++){ num += (xs[i]-mx)*(ys[i]-my); den += (xs[i]-mx)**2; }
  if (den === 0) return null;
  const b = num/den, a = my - b*mx;
  const ssRes = ys.reduce((s,y,i)=>s+(y-(a+b*xs[i]))**2,0);
  const ssTot = ys.reduce((s,y)=>s+(y-my)**2,0);
  const r2 = ssTot > 0 ? Math.max(0, 1 - ssRes/ssTot) : 0;
  return { a, b, r2 };
}

function meanStd(arr){
  if (!arr.length) return { mean: NaN, std: NaN };
  const m = arr.reduce((s,v)=>s+v,0)/arr.length;
  const std = arr.length > 1
    ? Math.sqrt(arr.reduce((s,v)=>s+(v-m)**2,0)/(arr.length-1))
    : 0;
  return { mean: m, std };
}

const daysBetween = (a, b) => Math.round((new Date(b+'T00:00:00') - new Date(a+'T00:00:00')) / 864e5);

function analyze(list){
  const recs = sortedRecords();
  const cs = recs.map(cons).filter(v => v !== null);
  const out = { count: recs.length, has: cs.length > 0 };
  if (!cs.length) return out;

  const { mean, std } = meanStd(cs);
  out.mean = mean; out.std = std;
  out.last = cs[cs.length-1];
  out.best = Math.min(...cs);
  out.totalKm = recs.reduce((s,r)=>s+r.km,0);
  out.totalL = recs.reduce((s,r)=>s+r.liters,0);

  if (recs.length >= 3) {
    const x0 = new Date(recs[0].date+'T00:00:00').getTime();
    const xs = recs.map(r => (new Date(r.date+'T00:00:00').getTime() - x0) / 864e5);
    const reg = linearRegression(xs, cs);
    if (reg) {
      out.trendPerMonth = reg.b * 30;
      out.trendR2 = reg.r2;
      const steps = xs.length > 1 ? xs[xs.length-1] - xs[xs.length-2] : 30;
      out.predNext = Math.max(1, reg.a + reg.b * (xs[xs.length-1] + steps));
    }
  }

  if (cs.length >= 5 && std > 0.01) {
    const z = (out.last - mean) / std;
    if (Math.abs(z) > 1.7) out.anomaly = { z, up: z > 0 };
  }

  if (recs.length >= 6) {
    const winter = [], summer = [];
    recs.forEach(r => {
      const m = new Date(r.date+'T00:00:00').getMonth();
      ([10,11,0,1].includes(m) ? winter : summer).push(cons(r));
    });
    const w = meanStd(winter), s = meanStd(summer);
    if (Number.isFinite(w.mean) && Number.isFinite(s.mean) && winter.length >= 2 && summer.length >= 2) {
      out.season = { winter: w.mean, rest: s.mean };
    }
  }

  const gaps = [];
  for (let i = 1; i < recs.length; i++) {
    const d = daysBetween(recs[i-1].date, recs[i].date);
    if (d > 0) gaps.push(d);
  }
  if (gaps.length) {
    gaps.sort((a,b)=>a-b);
    out.medianGap = gaps[Math.floor(gaps.length/2)];
    out.nextDate = new Date(new Date(recs[recs.length-1].date+'T00:00:00').getTime() + out.medianGap*864e5);
  }

  if (mean > 0 && tank > 0) out.rangeFull = tank / mean * 100;
  return out;
}

/* ---------- Инсайты (rule-based поверх ML) ---------- */
function buildInsights(a){
  const tips = [];
  if (!a.has) return tips;

  if (a.count < 3) {
    tips.push({ ico:'🧠', html:`<b>Накопление данных.</b> Добавьте ещё ${3 - a.count} заправки — модель начнёт искать тренды и прогнозировать расход.` });
  }

  if (a.trendPerMonth !== undefined) {
    const t = a.trendPerMonth;
    const conf = a.trendR2 > 0.5 ? 'уверенный' : 'слабый';
    if (t > 0.15) tips.push({ ico:'📈', html:`<b>Расход растёт.</b> Регрессия показывает +${fmt(t,2)} л/100км в месяц (${conf} тренд). Проверьте давление в шинах, воздушный фильтр и стиль вождения.` });
    else if (t < -0.15) tips.push({ ico:'📉', html:`<b>Расход снижается.</b> Тренд ${fmt(t,2)} л/100км в месяц (${conf}). Так держать 👏` });
    else tips.push({ ico:'⚖️', html:`<b>Расход стабилен.</b> Модель не видит значимого тренда — автомобиль ведёт себя предсказуемо.` });
  }

  if (a.anomaly) {
    const z = a.anomaly.z;
    if (a.anomaly.up)
      tips.push({ ico:'🚨', html:`<b>Аномалия.</b> Последний бак (${fmt(a.last)} л/100км) выбивается на ${fmt(Math.abs(z),1)}σ выше нормы. Пробки, прогревы или проблемы с машиной?` });
    else
      tips.push({ ico:'✨', html:`<b>Аномально экономный бак.</b> ${fmt(a.last)} л/100км — на ${fmt(Math.abs(z),1)}σ ниже нормы. Трасса? Запомните этот маршрут.` });
  }

  if (a.season) {
    const diff = a.season.winter - a.season.rest;
    if (diff > 0.6) tips.push({ ico:'❄️', html:`<b>Зимний эффект.</b> В холодные месяцы расход выше на ${fmt(diff)} л/100км (~${fmt(diff/a.season.rest*100,0)}%). Прогревы и печка — держите в уме.` });
    else if (diff < -0.6) tips.push({ ico:'☀️', html:`<b>Зимой экономнее.</b> Расход в холодные месяцы ниже на ${fmt(Math.abs(diff))} л/100км — возможно, больше трассовых поездок.` });
  }

  if (a.rangeFull) tips.push({ ico:'🛣️', html:`<b>Запас хода.</b> На полном баке (~${fmt(tank,0)} л) модель прогнозирует ${fmt(a.rangeFull,0)} км.` });

  if (a.medianGap) {
    tips.push({ ico:'📅', html:`<b>Следующая заправка.</b> По вашему ритму (медиана ${a.medianGap} дн.) — примерно <b>${fmtDateFull(fmtISO(a.nextDate))}</b>.` });
  }

  if (a.count >= 3) {
    tips.push({ ico:'🏆', html:`<b>Лучший бак.</b> ${fmt(a.best)} л/100км — воспроизводите этот режим.` });
    if (a.last < a.mean)
      tips.push({ ico:'🍃', html:`<b>Последний бак экономнее среднего на ${fmt((1-a.last/a.mean)*100,0)}%.</b>` });
  }
  return tips;
}

/* ---------- Рендер ---------- */
function countUp(el, target, decimals){
  if (!Number.isFinite(target)) { el.textContent = '—'; return; }
  const start = parseFloat(el.dataset.v || '0');
  const t0 = performance.now(), dur = 650;
  function frame(t){
    const p = Math.min(1, (t - t0)/dur);
    const eased = 1 - Math.pow(1-p, 3);
    const v = start + (target - start)*eased;
    el.textContent = fmt(v, decimals);
    if (p < 1) requestAnimationFrame(frame); else el.dataset.v = target;
  }
  requestAnimationFrame(frame);
}

function render(){
  const a = analyze(records);
  const has = a.has;

  $('#empty-state').hidden = records.length > 0;
  $('#stats').hidden = !has;
  $('#insights-card').hidden = !has;
  $('#forecast-card').hidden = !has;
  $('#chart-card').hidden = !has;
  $('#history-card').hidden = records.length === 0;

  if (!has) return;

  countUp($('#st-avg'), a.mean, 1);
  countUp($('#st-last'), a.last, 1);
  countUp($('#st-best'), a.best, 1);
  countUp($('#st-km'), a.totalKm, 0);

  const tips = buildInsights(a);
  const ul = $('#insights-list');
  ul.innerHTML = '';
  tips.forEach((t, i) => {
    const li = document.createElement('li');
    li.style.animationDelay = (i*0.07) + 's';
    li.innerHTML = `<span class="ico">${t.ico}</span><span>${t.html}</span>`;
    ul.appendChild(li);
  });
  $('#insights-note').textContent = `Модель обучена на ${a.count} заправках · регрессия + z-оценки · всё считается на устройстве`;

  const ratio = a.mean > 0 ? a.last / a.mean : 1;
  const ring = $('#ring-fg');
  const good = ratio <= 1.02;
  ring.style.stroke = good ? 'var(--green)' : 'var(--red)';
  const pct = Math.min(1, Math.max(0.03, ratio));
  requestAnimationFrame(() => ring.style.strokeDashoffset = 314 * (1 - pct));
  $('#ring-value').textContent = fmt(a.last);
  $('#ring-value').style.color = good ? 'var(--green)' : 'var(--red)';

  const fl = $('#forecast-list');
  fl.innerHTML = '';
  const rows = [];
  if (a.predNext !== undefined) rows.push(['Прогноз следующего бака', `${fmt(a.predNext)} л/100км`]);
  if (a.nextDate) rows.push(['Ожидаемая заправка', fmtDateFull(fmtISO(a.nextDate))]);
  if (a.rangeFull) rows.push(['Хватит на полном баке', `≈ ${fmt(a.rangeFull,0)} км`]);
  if (a.totalL) rows.push(['Всего залито', `${fmt(a.totalL,0)} л`]);
  rows.forEach(([k,v]) => {
    const li = document.createElement('li');
    li.innerHTML = `<span>${k}</span><span>${v}</span>`;
    fl.appendChild(li);
  });

  renderChart(a);
  renderHistory();
  renderBackupMeta();
}

/* ---------- График ---------- */
function renderChart(a){
  const chart = $('#chart');
  chart.innerHTML = '';
  const recs = sortedRecords().slice(-14);
  const maxC = Math.max(...recs.map(cons), a.mean * 1.2) || 1;
  recs.forEach((r, i) => {
    const c = cons(r);
    const wrap = document.createElement('div');
    wrap.className = 'bar-wrap';
    const bar = document.createElement('div');
    bar.className = 'bar' + (c < a.mean ? ' good' : ' bad');
    bar.style.height = Math.max(4, c / maxC * 100) + '%';
    bar.style.animationDelay = (i*0.05) + 's';
    const label = document.createElement('div');
    label.className = 'bar-label';
    label.textContent = fmtDate(r.date);
    wrap.appendChild(bar); wrap.appendChild(label);
    bar.addEventListener('click', e => showChartTip(e, r, c));
    chart.appendChild(wrap);
  });
}

function showChartTip(e, r, c){
  const tip = $('#chart-tip');
  const a = analyze(records);
  const diff = (c - a.mean)/a.mean*100;
  tip.innerHTML = `${fmtDateFull(r.date)}<br><b>${fmt(c)} л/100км</b><br><span style="color:var(--text-2)">${c < a.mean ? 'экономнее' : 'дороже'} среднего на ${fmt(Math.abs(diff),0)}%${r.station ? '<br>' + r.station : ''}</span>`;
  tip.hidden = false;
  const rect = e.target.getBoundingClientRect();
  tip.style.left = (rect.left + rect.width/2) + 'px';
  tip.style.top = rect.top + 'px';
  clearTimeout(showChartTip.t);
  showChartTip.t = setTimeout(() => tip.hidden = true, 2600);
}

/* ---------- История ---------- */
function renderHistory(){
  const list = $('#history');
  list.innerHTML = '';
  const a = analyze(records);
  $('#history-count').textContent = records.length;
  const lastRec = sortedRecords()[sortedRecords().length-1];
  [...records].sort((x,y) => y.date.localeCompare(x.date)).forEach(r => {
    const c = cons(r);
    const li = document.createElement('li');
    const d = new Date(r.date+'T00:00:00');
    const flag = (a.has && a.anomaly && r === lastRec) ? (a.anomaly.up ? '🚨' : '✨') : '';
    li.innerHTML = `
      <div class="h-date"><b>${d.getDate()}</b><span>${d.toLocaleDateString('ru-RU',{month:'short'})}</span></div>
      <div class="h-main">
        <div class="h-cons">${fmt(c)} <small>л/100км</small></div>
        <div class="h-meta">${fmt(r.liters)} л · ${fmt(r.km,0)} км${r.fuel ? ' · ' + r.fuel : ''}${r.station ? ' · ' + r.station : ''}</div>
      </div>
      <span class="h-flag">${flag}</span>
      <button class="h-del" title="Удалить">✕</button>`;
    li.querySelector('.h-del').addEventListener('click', async () => {
      await removeRecord(r.id);
      records = await getAllRecords();
      toast('Запись удалена');
      render();
    });
    list.appendChild(li);
  });
}

/* ---------- Форма ---------- */
const form = $('#refuel-form');

function updatePreview(){
  const l = parseFloat($('#f-liters').value);
  const k = parseFloat($('#f-km').value);
  const pl = $('#preview-line');
  if (l > 0 && k > 0) {
    pl.hidden = false;
    $('#preview-val').textContent = fmt(l/k*100);
  } else pl.hidden = true;
}
$('#f-liters').addEventListener('input', updatePreview);
$('#f-km').addEventListener('input', updatePreview);

form.addEventListener('submit', async e => {
  e.preventDefault();
  const liters = parseFloat($('#f-liters').value);
  const km = parseFloat($('#f-km').value);
  if (!(liters > 0) || !(km > 0)) { shake($('#f-liters')); return; }
  const rec = {
    id: crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now() + '-' + Math.random().toString(36).slice(2),
    date: $('#f-date').value || new Date().toISOString().slice(0,10),
    liters, km,
    fuel: $('#f-fuel').value,
    station: $('#f-station').value.trim()
  };
  await saveRecord(rec);
  records = await getAllRecords();
  form.reset();
  initDate();
  $('#preview-line').hidden = true;
  toast('Заправка добавлена ✓');
  render();
});

function shake(el){
  el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake');
}
function initDate(){ $('#f-date').value = new Date().toISOString().slice(0,10); }
$('#btn-empty-add').addEventListener('click', () => $('#f-liters').focus());

/* ---------- Экспорт / импорт / бэкап ---------- */
function download(name, text, type){
  const blob = new Blob([text], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

$('#btn-export').addEventListener('click', async () => {
  if (!records.length) return toast('Сначала добавьте заправки');
  let csv = '\uFEFFДата;Топливо;Литры;Км;Расход л/100км;АЗС\n';
  sortedRecords().forEach(r => {
    csv += [r.date, r.fuel || '', fmt(r.liters,2).replace(',','.'), r.km, fmt(cons(r),2).replace(',','.'), (r.station||'').replace(/;/g,',')].join(';') + '\n';
  });
  download('fuel-analyzer.csv', csv, 'text/csv');
  toast('CSV сохранён ✓');
});

async function makeBackup(){
  const data = {
    app: 'fuel-analyzer', version: APP_VERSION,
    exported: new Date().toISOString(),
    tank,
    records: sortedRecords()
  };
  await setSetting('lastBackup', Date.now());
  download(`fuel-backup-${new Date().toISOString().slice(0,10)}.json`, JSON.stringify(data, null, 2), 'application/json');
  toast('Копия сохранена ✓');
  renderBackupMeta();
}

$('#btn-backup-save').addEventListener('click', makeBackup);
$('#btn-backup-load').addEventListener('click', () => $('#import-file').click());
$('#btn-import').addEventListener('click', () => $('#import-file').click());

$('#import-file').addEventListener('change', e => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const data = JSON.parse(reader.result);
      if (!Array.isArray(data.records)) throw new Error('bad');
      let added = 0;
      for (const r of data.records) {
        if (r && r.date && r.liters > 0 && r.km > 0) {
          r.id = r.id || (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now() + '-' + Math.random().toString(36).slice(2));
          await saveRecord(r);
          added++;
        }
      }
      if (data.tank) { tank = data.tank; await setSetting('tank', tank); }
      records = await getAllRecords();
      toast(`Восстановлено ${added} заправок ✓`);
      render();
    } catch(err) { toast('Не удалось прочитать файл 😕'); }
  };
  reader.readAsText(file);
  e.target.value = '';
});

async function renderBackupMeta(){
  const last = await getSetting('lastBackup', 0);
  const meta = $('#backup-meta');
  let msg = '';
  if (last) {
    const days = Math.round((Date.now() - last)/864e5);
    msg = `Последняя копия: ${days === 0 ? 'сегодня' : days + ' дн. назад'}`;
    if (records.length >= 3 && days >= 14) msg += ' · рекомендую обновить';
  } else if (records.length >= 3) {
    msg = 'Копии ещё не было — сохраните первую';
  }
  meta.textContent = msg;
}

/* ---------- Автообновление ---------- */
async function checkVersion(){
  try {
    const r = await fetch('app-version.json?ts=' + Date.now());
    const j = await r.json();
    if (j.version && j.version !== APP_VERSION) {
      toast('Обновляем до новой версии…');
      if (navigator.serviceWorker) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg) { await reg.update(); }
      }
      caches.keys().then(ks => Promise.all(ks.map(k => k !== 'fuel-analyzer-v6' ? caches.delete(k) : null)))
        .finally(() => setTimeout(() => location.reload(), 900));
    }
  } catch(e){}
}

/* ---------- Старт ---------- */
(async function start(){
  await initStore();
  tank = await getSetting('tank', 50);
  records = await getAllRecords();
  initDate();
  render();
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js');
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (checkVersion.reloaded) return; checkVersion.reloaded = true;
      setTimeout(() => location.reload(), 400);
    });
    navigator.serviceWorker.ready.then(() => checkVersion());
  }
})();
