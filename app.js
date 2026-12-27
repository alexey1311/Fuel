const $ = (id) => document.getElementById(id);
const KEY = 'fuelAnalyzer_v1';
let records = [];

document.addEventListener('DOMContentLoaded', () => {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(()=>{});
  }
  const saved = localStorage.getItem(KEY);
  if (saved) { try { records = JSON.parse(saved); } catch(e) { records = []; } }
  $('fDate').value = new Date().toISOString().slice(0,10);
  $('fillForm').addEventListener('submit', onSubmit);
  $('exportBtn').addEventListener('click', exportCSV);
  $('clearBtn').addEventListener('click', clearAll);
  render();
});

function save(){ localStorage.setItem(KEY, JSON.stringify(records)); }

function onSubmit(e){
  e.preventDefault();
  const rec = {
    date: $('fDate').value,
    odo: parseFloat($('fOdo').value),
    liters: parseFloat($('fLiters').value),
    price: parseFloat($('fPrice').value),
    fuel: $('fFuel').value,
    station: $('fStation').value.trim(),
    full: $('fFull').checked
  };
  if (records.some(r => r.date === rec.date && r.odo === rec.odo)) {
    alert('Заправка с такой датой и одометром уже есть');
    return;
  }
  records.push(rec);
  records.sort((a,b) => a.odo - b.odo || a.date.localeCompare(b.date));
  save();
  e.target.reset();
  $('fDate').value = new Date().toISOString().slice(0,10);
  $('fFull').checked = true;
  render();
}

function calcStats(){
  const fulls = [];
  let pending = 0;
  for (const r of records) {
    pending += r.liters;
    if (r.full) fulls.push({...r, litersTotal: pending, pendingLiters: 0});
    else fulls.push({...r, litersTotal: null, pendingLiters: pending});
  }
  // пересчёт pending корректно: литры копятся от последней полной к следующей полной
  const tanks = [];
  let acc = 0, startRec = null;
  for (const r of records) {
    acc += r.liters;
    if (!startRec) startRec = r;
    if (r.full) {
      const km = r.odo - startRec.odo;
      if (km > 0) tanks.push({ from: startRec, to: r, km, liters: acc, l100: acc / km * 100, cost: acc * r.price });
      acc = 0; startRec = null;
    }
  }
  const avg = tanks.length ? tanks.reduce((s,t)=>s+t.l100,0)/tanks.length : null;
  const best = tanks.length ? Math.min(...tanks.map(t=>t.l100)) : null;
  const totalSpent = records.reduce((s,r)=>s + r.liters*r.price, 0);
  const totalKm = records.length > 1 ? records[records.length-1].odo - records[0].odo : 0;
  const costKm = (avg != null && records[0]) ? avg/100 * (records.reduce((s,r)=>s+r.liters*r.price,0) / Math.max(records.reduce((s,r)=>s+r.liters,0),0.01)) : null;
  const last = tanks.length ? tanks[tanks.length-1].l100 : null;
  return { tanks, avg, best, last, totalSpent, totalKm, costKm };
}

function fmt(n, d=1){ return n == null ? '—' : n.toFixed(d); }

function render(){
  const s = calcStats();
  $('avgL100').textContent = fmt(s.avg);
  $('lastL100').textContent = fmt(s.last);
  $('bestL100').textContent = fmt(s.best);
  $('totalSpent').textContent = s.totalSpent ? Math.round(s.totalSpent).toLocaleString('ru-RU') : '—';
  $('totalKm').textContent = s.totalKm ? s.totalKm.toLocaleString('ru-RU') : '—';
  $('costKm').textContent = s.costKm != null ? s.costKm.toFixed(2) : '—';

  const chart = $('chartWrap');
  if (!s.tanks.length) {
    chart.innerHTML = '<p class="hint">График появится после второй заправки «до полного»</p>';
  } else {
    const maxL = Math.max(...s.tanks.map(t=>t.l100));
    chart.innerHTML = s.tanks.map((t,i) => `
      <div class="bar-row">
        <span class="lbl">#${i+1}</span>
        <div class="bar-track"><div class="bar-fill" style="width:${(t.l100/maxL*100).toFixed(1)}%"></div></div>
        <span class="val">${t.l100.toFixed(1)} л</span>
      </div>`).join('') +
      (s.avg ? `<div class="bar-avg">среднее: ${s.avg.toFixed(1)} л/100 км</div>` : '');
  }

  const hist = $('historyList');
  if (!records.length) hist.innerHTML = '<p class="hint">Заправок пока нет</p>';
  else hist.innerHTML = records.slice().reverse().map((r,i) => {
    const idx = records.length - 1 - i;
    const cost = (r.liters * r.price).toFixed(0);
    const badge = r.full ? '<span class="badge">полный</span>' : '';
    return `<div class="record">
      <div class="main">
        <div class="top">${r.fuel} · ${r.liters} л × ${r.price} ₽ = ${cost} ₽ ${badge}</div>
        <div class="sub">${r.date} · одометр ${r.odo.toLocaleString('ru-RU')} км${r.station ? ' · ' + r.station : ''}</div>
      </div>
      <button class="del" data-i="${idx}" title="Удалить">✕</button>
    </div>`;
  }).join('');
  hist.querySelectorAll('.del').forEach(btn =>
    btn.addEventListener('click', () => {
      records.splice(parseInt(btn.dataset.i), 1);
      save(); render();
    })
  );
}

function exportCSV(){
  if (!records.length) { alert('Нет данных для экспорта'); return; }
  let csv = '\ufeffДата;Одометр,км;Литры;Цена ₽/л;Стоимость ₽;Топливо;АЗС;До полного\n';
  for (const r of records) {
    csv += [r.date, r.odo, r.liters, r.price, (r.liters*r.price).toFixed(2), r.fuel, r.station || '', r.full ? 'да' : 'нет'].join(';') + '\n';
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], {type:'text/csv;charset=utf-8'}));
  a.download = 'zapravki.csv';
  a.click();
}

function clearAll(){
  if (!records.length) return;
  if (confirm('Удалить все заправки безвозвратно?')) {
    records = [];
    save(); render();
  }
}
