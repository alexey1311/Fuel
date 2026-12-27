// ===== Хранилище =====
const KEY = 'fuelRecords';
let records = [];
try { records = JSON.parse(localStorage.getItem(KEY) || '[]'); } catch(e){ records = []; }
const save = () => localStorage.setItem(KEY, JSON.stringify(records));

const $ = id => document.getElementById(id);

// ===== Тост =====
let toastTimer;
function showToast(text, ms = 2200){
  const t = $('toast');
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

// ===== Анимация счётчиков =====
function animateValue(el, target, suffix){
  if(!isFinite(target)){ el.textContent = '—'; return; }
  const from = parseFloat(el.dataset.value || '0') || 0;
  el.dataset.value = target;
  const start = performance.now(), dur = 700;
  const fmt = v => (v >= 1000 ? Math.round(v).toLocaleString('ru-RU') : (Math.round(v*10)/10).toString().replace('.',','));
  function tick(now){
    const p = Math.min(1,(now-start)/dur), e = 1-Math.pow(1-p,3);
    el.textContent = fmt(from+(target-from)*e) + (suffix||'');
    if(p<1) requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
}

// ===== Расчёты =====
function perRecord(){ return records.map(r => ({...r, cons: r.km>0 ? r.liters/r.km*100 : null})); }

function renderStats(list){
  const totalL = list.reduce((s,r)=>s+r.liters,0);
  const totalKm = list.reduce((s,r)=>s+r.km,0);
  const avg = totalKm>0 ? totalL/totalKm*100 : null;
  const withCons = list.filter(r=>r.cons!=null);
  const last = withCons.length ? withCons[withCons.length-1].cons : null;
  const best = withCons.length ? Math.min(...withCons.map(r=>r.cons)) : null;

  animateValue($('stAvg'), avg ?? 0, avg!=null?'':'—');
  animateValue($('stLast'), last ?? 0, '');
  animateValue($('stBest'), best ?? 0, '');
  animateValue($('stTotalL'), totalL, '');
  animateValue($('stTotalKm'), totalKm, '');
  animateValue($('stCount'), records.length, '');
  if(last==null) $('stLast').textContent='—';
  if(best==null) $('stBest').textContent='—';

  const ringCard = $('ringCard');
  if(last!=null && avg){
    ringCard.hidden = false;
    const diff = (last-avg)/avg;
    const pct = Math.min(1, Math.abs(diff)*2 + 0.15);
    const fg = $('ringFg');
    fg.style.strokeDashoffset = 326.7*(1-pct);
    fg.style.stroke = diff<=0 ? 'var(--green)' : 'var(--red)';
    $('ringText').textContent = last.toFixed(1).replace('.',',');
    const sign = diff<0?'экономнее':'дороже';
    const pctTxt = Math.abs(Math.round(diff*100));
    $('ringNote').textContent = pctTxt>0 ? `Последний бак на ${pctTxt}% ${sign} среднего ${diff<0?'🍃':'⛽'}` : 'Последний бак на уровне среднего';
  } else ringCard.hidden = true;
}

function renderChart(list){
  const chart = $('chart');
  chart.innerHTML = '';
  if(list.length < 2){ chart.innerHTML = '<p class="empty">Добавьте две заправки — здесь появится график</p>'; return; }
  const avg = list.reduce((s,r)=>s+r.liters,0)/list.reduce((s,r)=>s+r.km,0)*100;
  const max = Math.max(...list.map(r=>r.cons), avg*1.2);
  const mid = document.createElement('div');
  mid.className='bar-mid'; mid.style.bottom = (avg/max*100)+'%';
  chart.appendChild(mid);
  list.slice(-12).forEach((r,i)=>{
    const bar = document.createElement('div');
    bar.className = 'bar ' + (r.cons<=avg?'good':'bad');
    const fill = document.createElement('div');
    fill.className='bar-fill';
    fill.style.height = (r.cons/max*100)+'%';
    fill.style.animationDelay = (i*40)+'ms';
    const val = document.createElement('div');
    val.className='bar-val';
    val.textContent = r.cons.toFixed(1).replace('.',',');
    bar.appendChild(fill); bar.appendChild(val);
    bar.addEventListener('click', ()=>showToast(`Бак: ${r.liters} л на ${r.km} км = ${r.cons.toFixed(1).replace('.',',')} л/100км`));
    chart.appendChild(bar);
  });
}

function renderHistory(){
  const h = $('history');
  h.innerHTML = '';
  if(!records.length){ h.innerHTML='<p class="empty">Пока пусто</p>'; return; }
  records.slice().reverse().forEach(r=>{
    const cons = r.km>0 ? r.liters/r.km*100 : null;
    const totalKm = records.reduce((s,x)=>s+x.km,0);
    const avg = totalKm>0 ? records.reduce((s,x)=>s+x.liters,0)/totalKm*100 : null;
    const div = document.createElement('div');
    div.className='record';
    const date = new Date(r.ts).toLocaleDateString('ru-RU',{day:'numeric',month:'short'});
    const sub = [r.fuel, r.station].filter(Boolean).join(' · ');
    div.innerHTML = `
      <div class="record-main">
        <span class="record-top">${r.liters} л · ${r.km} км</span>
        <span class="record-sub">${date}${sub?' · '+sub:''}</span>
      </div>
      <span class="record-val ${cons!=null && avg ? (cons<=avg?'good':'bad'):''}">${cons!=null?cons.toFixed(1).replace('.',','):'—'} л/100км</span>
      <button class="del-btn" title="Удалить">✕</button>`;
    div.querySelector('.del-btn').addEventListener('click', ()=>{
      div.classList.add('removing');
      setTimeout(()=>{
        records = records.filter(x=>x.ts!==r.ts);
        save(); renderAll();
      }, 280);
    });
    h.appendChild(div);
  });
}

function renderAll(){ renderStats(perRecord()); renderChart(perRecord()); renderHistory(); }

$('addForm').addEventListener('submit', e=>{
  e.preventDefault();
  const liters = parseFloat(($('liters').value||'').replace(',','.'));
  const km = parseFloat(($('km').value||'').replace(',','.'));
  let ok = true;
  if(!(liters>0)){ mark($('liters')); ok=false; }
  if(!(km>0)){ mark($('km')); ok=false; }
  if(!ok) return;
  records.push({ ts:Date.now(), liters, km, fuel:$('fuel').value, station:$('station').value.trim() });
  save();
  e.target.reset();
  renderAll();
  showToast('Заправка добавлена ✓');
});
function mark(el){ el.classList.remove('invalid'); void el.offsetWidth; el.classList.add('invalid'); }

$('exportBtn').addEventListener('click', ()=>{
  if(!records.length){ showToast('Пока нечего экспортировать'); return; }
  const rows = ['дата;литры;км;расход л/100км;топливо;АЗС'];
  records.forEach(r=>rows.push([
    new Date(r.ts).toLocaleDateString('ru-RU'),
    r.liters, r.km,
    r.km>0 ? (r.liters/r.km*100).toFixed(2).replace('.',',') : '',
    r.fuel||'', (r.station||'').replace(/;/g,',')
  ].join(';')));
  const blob = new Blob(['\ufeff'+rows.join('\n')], {type:'text/csv;charset=utf-8'});
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'fuel-history.csv';
  a.click();
  showToast('CSV сохранён ✓');
});

renderAll();

// ===== Автообновление версии =====
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js');

    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing) return;
      refreshing = true;
      showToast('Обновляем до новой версии…');
      setTimeout(() => location.reload(), 900);
    });
  });
}
