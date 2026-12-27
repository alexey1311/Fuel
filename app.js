'use strict';

const LS_KEY = 'fuel_records_v2';
let records = [];

// ---------- Хранилище ----------
function load() {
  try { records = JSON.parse(localStorage.getItem(LS_KEY)) || []; }
  catch { records = []; }
  records.sort((a, b) => a.date - b.date);
}
function save() { localStorage.setItem(LS_KEY, JSON.stringify(records)); }

// ---------- Утилиты ----------
const fmt = (n, d = 1) => Number(n).toFixed(d).replace('.', ',');
const $ = id => document.getElementById(id);

function toast(text) {
  const t = $('toast');
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.remove('show'), 2200);
}

// Анимированный счётчик
function animateNumber(el, from, to, decimals = 1, suffix = '') {
  const start = performance.now();
  const dur = 700;
  function frame(now) {
    const p = Math.min((now - start) / dur, 1);
    const ease = 1 - Math.pow(1 - p, 3);
    el.textContent = fmt(from + (to - from) * ease, decimals) + suffix;
    if (p < 1) requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

// ---------- Добавление ----------
$('addBtn').addEventListener('click', () => {
  const liters = parseFloat($('liters').value.replace(',', '.'));
  const km = parseFloat($('km').value.replace(',', '.'));

  if (!liters || liters <= 0) { toast('Укажи литры 🛢️'); shake($('liters').closest('.input-wrap')); return; }
  if (!km || km <= 0) { toast('Укажи километры 🛣️'); shake($('km').closest('.input-wrap')); return; }

  const cons = (liters / km) * 100;

  records.push({ id: Date.now(), date: Date.now(), liters, km, cons });
  save();

  // сброс формы
  $('liters').value = '';
  $('km').value = '';

  // анимация кнопки
  const btn = $('addBtn');
  btn.classList.add('loading');
  setTimeout(() => btn.classList.remove('loading'), 500);

  render(true);
  toast(`Заправка: ${fmt(cons)} л/100 км ✅`);
});

function shake(el) {
  el.animate(
    [{ transform: 'translateX(0)' }, { transform: 'translateX(-6px)' }, { transform: 'translateX(6px)' }, { transform: 'translateX(-4px)' }, { transform: 'translateX(0)' }],
    { duration: 320 }
  );
}

// ---------- Рендер ----------
function render(pop = false) {
  renderStats();
  renderResult(pop);
  renderChart();
  renderHistory();
}

function renderStats() {
  if (!records.length) {
    $('stAvg').textContent = '—';
    $('stBest').textContent = '—';
    animateNumber($('stLiters'), parseFloat($('stLiters').textContent.replace(',', '.')) || 0, 0, 1);
    animateNumber($('stKm'), parseFloat($('stKm').textContent.replace(',', '.')) || 0, 0, 0);
    return;
  }
  const avg = records.reduce((s, r) => s + r.cons, 0) / records.length;
  const best = Math.min(...records.map(r => r.cons));
  const liters = records.reduce((s, r) => s + r.liters, 0);
  const km = records.reduce((s, r) => s + r.km, 0);

  animateNumber($('stAvg'), parseFloat(($('stAvg').textContent.replace(' л', '') || '0').replace(',', '.')) || 0, avg, 1);
  $('stBest').textContent = fmt(best) + ' л';
  animateNumber($('stLiters'), parseFloat(($('stLiters').textContent.replace(' л', '')) || '0'.replace(',', '.')) || 0, liters, 1);
  animateNumber($('stKm'), parseInt(($('stKm').textContent.replace(' км', '') || '0').replace(/\s/g, '')) || 0, km, 0);

  $('stAvg').textContent = fmt(avg) + ' л';
  $('stBest').textContent = fmt(best) + ' л';
  $('stLiters').textContent = fmt(liters, 1) + ' л';
  $('stKm').textContent = km.toLocaleString('ru-RU') + ' км';
}

function renderResult(pop) {
  const card = $('resultCard');
  if (!records.length) { card.classList.add('hidden'); return; }
  card.classList.remove('hidden');

  const last = records[records.length - 1];
  const avg = records.reduce((s, r) => s + r.cons, 0) / records.length;

  $('lastCons').textContent = fmt(last.cons);
  const ring = $('ringFg');
  const C = 2 * Math.PI * 52;
  const ratio = Math.min(last.cons / (avg * 1.6 || 12), 1);
  ring.style.strokeDashoffset = C * (1 - ratio);
  ring.className = 'ring-fg ' + (last.cons <= avg ? 'good' : 'bad');

  const diff = ((last.cons - avg) / avg) * 100;
  $('resultCaption').textContent =
    Math.abs(diff) < 2 ? 'На уровне среднего' :
    diff < 0 ? `${fmt(Math.abs(diff))}% экономнее среднего 🍃` :
    `${fmt(diff)}% больше среднего`;

  if (pop) {
    card.classList.remove('pop');
    void card.offsetWidth;
    card.classList.add('pop');
  }
}

function renderChart() {
  const chart = $('chart');
  chart.innerHTML = '';
  if (!records.length) {
    $('chartCard').classList.add('hidden');
    return;
  }
  $('chartCard').classList.remove('hidden');

  const shown = records.slice(-14);
  const max = Math.max(...shown.map(r => r.cons));
  const avg = records.reduce((s, r) => s + r.cons, 0) / records.length;

  shown.forEach((r, i) => {
    const col = document.createElement('div');
    col.className = 'bar-col' + (r.id === records[records.length - 1].id ? ' selected' : '');
    col.style.animationDelay = (i * 0.04) + 's';

    const num = document.createElement('span');
    num.className = 'bar-num';
    num.textContent = fmt(r.cons);

    const bar = document.createElement('div');
    bar.className = 'bar' + (r.cons <= avg ? ' good' : r.cons > avg * 1.25 ? ' bad' : '');
    const h = Math.max((r.cons / max) * 100, 8);
    requestAnimationFrame(() => { bar.style.height = h + '%'; });
    bar.style.height = '0%';

    col.appendChild(num);
    col.appendChild(bar);
    col.title = `${new Date(r.date).toLocaleDateString('ru-RU')}: ${fmt(r.liters)} л / ${fmt(r.km, 0)} км`;
    chart.appendChild(col);
  });

  $('avgChartVal').textContent = fmt(avg);
}

function renderHistory() {
  const list = $('history');
  const empty = $('empty');
  const clear = $('clearBtn');
  list.innerHTML = '';

  if (!records.length) {
    empty.classList.remove('hidden');
    clear.classList.add('hidden');
    return;
  }
  empty.classList.add('hidden');
  clear.classList.remove('hidden');

  const avg = records.reduce((s, r) => s + r.cons, 0) / records.length;

  [...records].reverse().forEach((r, i) => {
    const li = document.createElement('li');
    li.style.animationDelay = (i * 0.035) + 's';

    const d = new Date(r.date).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });

    li.innerHTML = `
      <div class="row-icon">⛽️</div>
      <div class="row-main">
        <div class="row-title">${d}</div>
        <div class="row-sub">${fmt(r.liters)} л · ${fmt(r.km, 0)} км</div>
      </div>
      <div class="row-cons ${r.cons <= avg ? 'good' : 'bad'}">
        ${fmt(r.cons)}
        <span class="row-unit">л/100 км</span>
      </div>
      <button class="row-del" aria-label="Удалить">✕</button>`;

    li.querySelector('.row-del').addEventListener('click', () => {
      li.classList.add('removing');
      setTimeout(() => {
        records = records.filter(x => x.id !== r.id);
        save();
        render();
        toast('Запись удалена');
      }, 280);
    });

    list.appendChild(li);
  });
}

// ---------- Очистка ----------
$('clearBtn').addEventListener('click', () => {
  if (!confirm('Удалить все заправки? Действие необратимо.')) return;
  records = [];
  save();
  render();
  toast('История очищена');
});

// ---------- Экспорт CSV ----------
$('exportBtn').addEventListener('click', () => {
  if (!records.length) { toast('Пока нечего экспортировать'); return; }
  const rows = [['Дата', 'Литры', 'Километры', 'Расход л/100км']];
  records.forEach(r => rows.push([
    new Date(r.date).toLocaleDateString('ru-RU'),
    r.liters, r.km, r.cons.toFixed(2)
  ]));
  const csv = '\uFEFF' + rows.map(r => r.join(';')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'fuel-' + new Date().toISOString().slice(0, 10) + '.csv';
  a.click();
  URL.revokeObjectURL(a.href);
  toast('CSV сохранён 📁');
});

// ---------- Старт ----------
load();
render();

// Регистрация сервис-воркера
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
