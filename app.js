"use strict";
/* Анализатор заправок — вся логика. Данные: IndexedDB, офлайн-режим. */

/* ================= ХРАНИЛИЩЕ ================= */
const DB_NAME = "fuelDB", DB_VERSION = 1;
let db = null;

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const d = e.target.result;
      if (!d.objectStoreNames.contains("refuelings")) d.createObjectStore("refuelings", { autoIncrement: true });
      if (!d.objectStoreNames.contains("settings")) d.createObjectStore("settings");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function dbGetAll(store) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readonly");
    const rq = tx.objectStore(store).getAll();
    rq.onsuccess = () => resolve(rq.result);
    rq.onerror = () => reject(rq.error);
  });
}
function dbGetAllKeys(store) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readonly");
    const rq = tx.objectStore(store).getAllKeys();
    rq.onsuccess = () => resolve(rq.result);
    rq.onerror = () => reject(rq.error);
  });
}
function dbPut(store, value, key) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readwrite");
    const rq = key === undefined ? tx.objectStore(store).put(value) : tx.objectStore(store).put(value, key);
    rq.onsuccess = () => resolve(rq.result);
    rq.onerror = () => reject(rq.error);
  });
}
function dbDelete(store, key) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readwrite");
    const rq = tx.objectStore(store).delete(key);
    rq.onsuccess = () => resolve();
    rq.onerror = () => reject(rq.error);
  });
}
function dbClear(store) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readwrite");
    const rq = tx.objectStore(store).clear();
    rq.onsuccess = () => resolve();
    rq.onerror = () => reject(rq.error);
  });
}

let records = [];      // {id, date:'YYYY-MM-DD', liters, km, fuel, station}
let settings = { tankVolume: 50, lastBackup: 0 };

async function persistStorage() {
  if (navigator.storage && navigator.storage.persist) {
    try { await navigator.storage.persist(); } catch (e) { /* не критично */ }
  }
}

async function loadAll() {
  const rows = await dbGetAll("refuelings");
  const keys = await dbGetAllKeys("refuelings");
  records = rows.map((r, i) => ({ ...r, id: keys[i] }));
  const s = await dbGetAll("settings");
  if (s && s.length) settings = { ...settings, ...s[0] };
  renderAll();
}

async function saveSettings() {
  // settings храним как единый объект под фиксированным ключом 0
  await dbPut("settings", settings, 0);
}

/* ================= УТИЛИТЫ ================= */
function parseNum(str) {
  if (typeof str !== "string") return NaN;
  const s = str.trim().replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(s)) return NaN;
  return parseFloat(s);
}
function fmt(n, digits) {
  if (!isFinite(n)) return "—";
  return n.toLocaleString("ru-RU", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
function todayStr() {
  const d = new Date();
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}
function fmtDate(iso) {
  const [y, m, dd] = iso.split("-").map(Number);
  const months = ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
  return dd + " " + months[m - 1] + " " + y;
}
function daysBetween(iso1, iso2) {
  return Math.round((new Date(iso2) - new Date(iso1)) / 86400000);
}
function isValidDate(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

/* ================= МОДЕЛЬ ДАННЫХ ================= */
function validRecords() {
  return records.filter(r => r.liters > 0 && r.km > 0);
}
// отсортированные по дате (по возрастанию); одинаковые даты — в порядке добавления
function sortedRecords() {
  const v = validRecords().slice();
  v.sort((a, b) => a.date === b.date ? a.id - b.id : (a.date < b.date ? -1 : 1));
  return v;
}
// расход каждой заправки: литры / км * 100
function consumption(r) { return r.liters / r.km * 100; }

function computeStats() {
  const v = sortedRecords();
  const totalL = v.reduce((s, r) => s + r.liters, 0);
  const totalKm = v.reduce((s, r) => s + r.km, 0);
  const avg = totalKm > 0 ? totalL / totalKm * 100 : NaN;
  const last = v.length ? v[v.length - 1] : null; // самый свежий по дате
  const lastCons = last ? consumption(last) : NaN;
  let best = null;
  for (const r of v) {
    const c = consumption(r);
    if (!best || c < consumption(best)) best = r;
  }
  return { v, totalL, totalKm, avg, last, lastCons, bestCons: best ? consumption(best) : NaN, best };
}

/* ================= ML: РЕГРЕССИЯ, АНОМАЛИИ, СЕЗОНЫ, ПРОГНОЗЫ ================= */
function linearTrend(v) {
  // x — дни от первой заправки, y — расход. Возвращает {slopePerMonth, intercept, r2, n}
  if (v.length < 3) return null;
  const t0 = new Date(v[0].date).getTime();
  const xs = v.map(r => (new Date(r.date).getTime() - t0) / 86400000);
  const ys = v.map(consumption);
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
    syy += (ys[i] - my) ** 2;
  }
  if (sxx === 0) return null;
  const slope = sxy / sxx;                 // л/100км в день
  const intercept = my - slope * mx;
  const r2 = syy === 0 ? 0 : (sxy * sxy) / (sxx * syy);
  return { slopePerMonth: slope * 30, intercept, r2, n };
}

function detectAnomalies(v) {
  if (v.length < 4) return [];
  const cs = v.map(consumption);
  const mean = cs.reduce((a, b) => a + b, 0) / cs.length;
  const variance = cs.reduce((s, c) => s + (c - mean) ** 2, 0) / cs.length;
  const std = Math.sqrt(variance);
  if (std === 0) return [];
  return v
    .map((r, i) => ({ r, z: (cs[i] - mean) / std, c: cs[i] }))
    .filter(o => Math.abs(o.z) > 1.7);
}

function seasonalAnalysis(v) {
  if (v.length < 6) return null;
  const winter = [], warm = [];
  for (const r of v) {
    const m = Number(r.date.split("-")[1]);
    (m === 11 || m === 12 || m === 1 || m === 2 ? winter : warm).push(consumption(r));
  }
  if (winter.length < 2 || warm.length < 2) return null;
  const mw = winter.reduce((a, b) => a + b, 0) / winter.length;
  const ma = warm.reduce((a, b) => a + b, 0) / warm.length;
  if (ma === 0) return null;
  return { diffPct: (mw - ma) / ma * 100, winterAvg: mw, warmAvg: ma };
}

function median(arr) {
  const s = arr.slice().sort((a, b) => a - b);
  const n = s.length;
  if (!n) return null;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
}

function predictNextTank(v) {
  const trend = linearTrend(v);
  if (!trend || v.length < 4) return null;
  const t0 = new Date(v[0].date).getTime();
  const last = v[v.length - 1];
  const intervals = [];
  for (let i = 1; i < v.length; i++) intervals.push(daysBetween(v[i - 1].date, v[i].date));
  const gap = median(intervals);
  if (gap === null || gap <= 0) return null;
  const nextDate = new Date(new Date(last.date).getTime() + gap * 86400000);
  const dayX = (nextDate.getTime() - t0) / 86400000;
  let pred = trend.intercept + trend.slopePerMonth / 30 * dayX;
  const cs = v.map(consumption);
  const lo = Math.min(...cs) * 0.85, hi = Math.max(...cs) * 1.15;
  pred = Math.min(hi, Math.max(lo, pred));
  return { date: nextDate.toISOString().slice(0, 10), cons: pred, r2: trend.r2, gapDays: Math.round(gap) };
}

function predictNextRefuel(v) {
  if (v.length < 3) return null;
  const intervals = [];
  for (let i = 1; i < v.length; i++) intervals.push(daysBetween(v[i - 1].date, v[i].date));
  const gap = median(intervals);
  if (gap === null || gap <= 0) return null;
  const last = v[v.length - 1];
  const d = new Date(new Date(last.date).getTime() + gap * 86400000);
  return { date: d.toISOString().slice(0, 10), gapDays: Math.round(gap) };
}

function buildInsights() {
  const v = sortedRecords();
  const out = [];
  if (v.length < 2) {
    out.push({ icon: "🧠", title: "Модель собирает данные", text: "Добавьте ещё несколько заправок — и здесь появятся тренды, аномалии и прогнозы." });
    return out;
  }
  // Тренд
  const tr = linearTrend(v);
  if (tr) {
    const q = tr.r2 >= 0.5 ? "уверенный" : tr.r2 >= 0.2 ? "заметный" : "слабый";
    const dir = tr.slopePerMonth > 0.05 ? "растёт" : tr.slopePerMonth < -0.05 ? "снижается" : "стабилен";
    let text = "Расход " + dir + ": " + (tr.slopePerMonth > 0 ? "+" : "") + fmt(tr.slopePerMonth, 2) + " л/100км в месяц (" + q + " тренд). ";
    if (tr.slopePerMonth > 0.3 && tr.r2 >= 0.3) text += "Стоит проверить давление в шинах и воздушный фильтр.";
    else if (tr.slopePerMonth < -0.3 && tr.r2 >= 0.3) text += "Отличная динамика — машина отвечает на заботу!";
    out.push({ icon: "📈", title: "Тренд расхода", text });
  }
  // Аномалии
  const anoms = detectAnomalies(v);
  for (const a of anoms) {
    if (a.z > 0) out.push({ icon: "🚨", title: "Аномалия: " + fmtDate(a.r.date), text: "Расход " + fmt(a.c, 2) + " л/100км — заметно выше обычного. Пробки, прогревы или проблемы с машиной?" });
    else out.push({ icon: "✨", title: "Рекорд экономии: " + fmtDate(a.r.date), text: "Расход " + fmt(a.c, 2) + " л/100км — значительно ниже обычного. Трасса или попутный ветер?" });
  }
  // Сезонность
  const seas = seasonalAnalysis(v);
  if (seas) {
    const t = seas.diffPct > 0 ? "зимой расход выше на " + fmt(seas.diffPct, 0) + "%" : "зимой расход ниже на " + fmt(-seas.diffPct, 0) + "%";
    out.push({ icon: "❄️", title: "Сезонность", text: t + " (зима " + fmt(seas.winterAvg, 2) + " против тёплого сезона " + fmt(seas.warmAvg, 2) + " л/100км)." });
  }
  // Прогноз следующей заправки
  const pr = predictNextRefuel(v);
  if (pr) out.push({ icon: "🗓", title: "Следующая заправка", text: "По вашему ритму примерно " + fmtDate(pr.date) + " (в среднем раз в " + pr.gapDays + " дн.)." });
  // Прогноз следующего бака
  const pt = predictNextTank(v);
  if (pt) out.push({ icon: "🔮", title: "Прогноз следующего бака", text: "Ожидается около " + fmt(pt.cons, 2) + " л/100км" + (pt.r2 >= 0.3 ? "" : " (прогноз приблизительный — данных пока мало)") + "." });
  // Запас хода
  const st = computeStats();
  if (isFinite(st.avg) && settings.tankVolume > 0) {
    out.push({ icon: "⛽", title: "Запас хода", text: "На полном баке (" + fmt(settings.tankVolume, 0) + " л) проедете примерно " + fmt(settings.tankVolume / st.avg * 100, 0) + " км." });
  }
  return out;
}

/* ================= РЕНДЕР ================= */
const $ = (id) => document.getElementById(id);
let animateTimers = new Map();

function animateNumber(el, target, digits) {
  if (!isFinite(target)) { el.textContent = "—"; return; }
  const from = parseFloat(el.dataset.val || "0") || 0;
  if (animateTimers.has(el)) cancelAnimationFrame(animateTimers.get(el));
  const t0 = performance.now(), dur = 600;
  function step(t) {
    const p = Math.min(1, (t - t0) / dur);
    const ease = 1 - Math.pow(1 - p, 3);
    const val = from + (target - from) * ease;
    el.textContent = fmt(val, digits);
    if (p < 1) animateTimers.set(el, requestAnimationFrame(step));
    else el.dataset.val = String(target);
  }
  animateTimers.set(el, requestAnimationFrame(step));
}

function renderOverview() {
  const st = computeStats();
  animateNumber($("statAvg"), st.avg, 2);
  animateNumber($("statLast"), st.lastCons, 2);
  animateNumber($("statBest"), st.bestCons, 2);
  animateNumber($("statTotal"), st.totalL, 1);

  // Кольцо последнего бака против среднего
  const ring = $("ringFg"), C = 326.7;
  if (isFinite(st.lastCons) && isFinite(st.avg) && st.avg > 0) {
    const ratio = st.lastCons / st.avg;
    const pct = Math.max(0.05, Math.min(1.4, ratio)) / 1.4;
    ring.style.strokeDashoffset = String(C * (1 - pct));
    ring.classList.toggle("good", ratio < 0.98);
    ring.classList.toggle("bad", ratio > 1.02);
    $("ringValue").textContent = fmt(st.lastCons, 2);
    const diff = Math.round((ratio - 1) * 100);
    $("ringNote").textContent = diff <= -1 ? "На " + Math.abs(diff) + "% экономнее среднего 🍃"
      : diff >= 1 ? "На " + diff + "% прожорливее среднего"
      : "На уровне среднего";
  } else {
    ring.style.strokeDashoffset = String(C);
    $("ringValue").textContent = "—";
    $("ringNote").textContent = "Добавьте две заправки, чтобы начать";
  }

  // График
  const chart = $("chart");
  chart.innerHTML = "";
  const v = st.v;
  if (v.length) {
    $("chartHint").textContent = "Столбец — один бак. Нажмите, чтобы увидеть детали.";
    const maxC = Math.max(...v.map(consumption));
    v.forEach((r, i) => {
      const c = consumption(r);
      const bar = document.createElement("div");
      bar.className = "chart-bar" + (c < st.avg - 0.01 ? " good" : c > st.avg + 0.01 ? " bad" : "");
      bar.style.height = Math.max(4, Math.round(c / maxC * 130)) + "px";
      bar.style.animationDelay = (i * 0.04) + "s";
      bar.addEventListener("click", () => showDetail(r));
      chart.appendChild(bar);
    });
  } else {
    $("chartHint").textContent = "График появится после первой заправки.";
  }
}

function renderHistory() {
  const list = $("historyList");
  list.innerHTML = "";
  const v = sortedRecords().slice().reverse(); // свежие сверху
  if (!v.length) {
    const p = document.createElement("p");
    p.className = "setting-hint";
    p.textContent = "Пока пусто. Нажмите «+», чтобы добавить первую заправку.";
    list.appendChild(p);
    return;
  }
  const st = computeStats();
  v.forEach(r => {
    const c = consumption(r);
    const row = document.createElement("div");
    row.className = "record";
    const meta = r.liters + " л · " + r.km + " км · " + r.fuel + (r.station ? " · " + r.station : "");
    row.innerHTML =
      '<div class="record-info"><div class="record-date">' + fmtDate(r.date) + '</div>' +
      '<div class="record-meta">' + meta + '</div></div>' +
      '<div class="record-cons ' + (c < st.avg - 0.01 ? "good" : c > st.avg + 0.01 ? "bad" : "") + '">' + fmt(c, 2) + '</div>';
    const del = document.createElement("button");
    del.className = "record-del";
    del.setAttribute("aria-label", "Удалить");
    del.textContent = "✕";
    del.addEventListener("click", async () => {
      row.classList.add("removing");
      setTimeout(async () => {
        await dbDelete("refuelings", r.id);
        await loadAll();
        toast("Запись удалена");
      }, 280);
    });
    row.appendChild(del);
    list.appendChild(row);
  });
}

function renderAnalysis() {
  const insights = buildInsights();
  const box = $("insights");
  box.innerHTML = "";
  insights.forEach((ins, i) => {
    const div = document.createElement("div");
    div.className = "insight";
    div.style.animationDelay = (i * 0.06) + "s";
    div.innerHTML = '<div class="insight-icon">' + ins.icon + '</div><div><div class="insight-title">' + ins.title + '</div><div class="insight-text">' + ins.text + '</div></div>';
    box.appendChild(div);
  });
  $("mlNote").textContent = "Модель обучена на ваших " + sortedRecords().length + " заправках · вычисления выполняются на устройстве";
}

function renderBackupHint() {
  const last = settings.lastBackup || 0;
  const days = last ? Math.floor((Date.now() - last) / 86400000) : null;
  const el = $("backupHint");
  if (days === null) el.textContent = "Совет: сохраните копию, чтобы данные пережили очистку браузера.";
  else if (days >= 14) el.textContent = "Копии уже " + days + " дн. — стоит обновить.";
  else el.textContent = "Последняя копия: " + days + " дн. назад.";
}

function renderAll() {
  renderOverview();
  renderHistory();
  renderAnalysis();
  renderBackupHint();
  $("versionLabel").textContent = APP_VERSION;
}

/* ================= ДЕТАЛИ ЗАПРАВКИ ================= */
function showDetail(r) {
  closeDetail();
  const c = consumption(r);
  const st = computeStats();
  const diff = isFinite(st.avg) ? Math.round((c / st.avg - 1) * 100) : null;
  const el = document.createElement("div");
  el.className = "detail-sheet";
  el.id = "detailSheet";
  el.innerHTML =
    '<div class="sheet-grip"></div>' +
    '<h2 class="sheet-title">' + fmtDate(r.date) + '</h2>' +
    '<div class="detail-row"><span>Литров</span><span>' + fmt(r.liters, 2) + '</span></div>' +
    '<div class="detail-row"><span>Пробег</span><span>' + fmt(r.km, 0) + ' км</span></div>' +
    '<div class="detail-row"><span>Расход</span><span>' + fmt(c, 2) + ' л/100км' + (diff !== null ? (diff > 0 ? ' (+' + diff + '%' : ' (' + diff + '%') + ' к среднему)' : '') + '</span></div>' +
    '<div class="detail-row"><span>Топливо</span><span>' + r.fuel + '</span></div>' +
    (r.station ? '<div class="detail-row"><span>АЗС</span><span>' + r.station + '</span></div>' : '');
  el.addEventListener("click", closeDetail);
  document.body.appendChild(el);
  requestAnimationFrame(() => el.classList.add("open"));
}
function closeDetail() {
  const el = $("detailSheet");
  if (el) {
    el.classList.remove("open");
    setTimeout(() => el.remove(), 300);
  }
}

/* ================= ФОРМА ВВОДА ================= */
const sheet = $("sheet"), backdrop = $("sheetBackdrop");

function openSheet() {
  $("inpDate").value = todayStr();
  $("inpLiters").value = "";
  $("inpKm").value = "";
  $("inpStation").value = "";
  $("livePreview").textContent = "";
  hideError();
  sheet.classList.add("open");
  backdrop.classList.add("open");
  setTimeout(() => $("inpLiters").focus(), 350);
}
function closeSheet() {
  sheet.classList.remove("open");
  backdrop.classList.remove("open");
}
$("fab").addEventListener("click", openSheet);
backdrop.addEventListener("click", closeSheet);

function livePreview() {
  const l = parseNum($("inpLiters").value);
  const k = parseNum($("inpKm").value);
  if (l > 0 && k > 0) $("livePreview").textContent = "Расход этой заправки: " + fmt(l / k * 100, 2) + " л/100км";
  else $("livePreview").textContent = "";
}
$("inpLiters").addEventListener("input", livePreview);
$("inpKm").addEventListener("input", livePreview);

function showError(msg) {
  const el = $("formError");
  el.textContent = msg;
  el.classList.remove("hidden");
  const form = $("refuelForm");
  form.classList.remove("shake");
  void form.offsetWidth; // перезапуск анимации
  form.classList.add("shake");
}
function hideError() { $("formError").classList.add("hidden"); }

$("refuelForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  hideError();
  const liters = parseNum($("inpLiters").value);
  const km = parseNum($("inpKm").value);
  const date = $("inpDate").value;
  if (!isValidDate(date)) { showError("Проверьте дату"); $("inpDate").focus(); return; }
  if (!(liters > 0)) { showError("Введите количество литров — например 42,5"); $("inpLiters").focus(); return; }
  if (!(km > 0)) { showError("Введите пройденные километры — например 510"); $("inpKm").focus(); return; }
  if (liters > 500) { showError("Слишком много литров — проверьте значение"); return; }
  if (km > 20000) { showError("Слишком большой пробег между заправками — проверьте значение"); return; }
  const rec = {
    date, liters, km,
    fuel: $("inpFuel").value,
    station: $("inpStation").value.trim().slice(0, 40)
  };
  await dbPut("refuelings", rec);
  await loadAll();
  closeSheet();
  toast("Заправка сохранена ✓");
  switchTab("overview");
});

/* ================= ВКЛАДКИ ================= */
const TABS = ["overview", "history", "analysis", "settings"];
const TAB_TITLES = { overview: "Обзор", history: "История", analysis: "Анализ", settings: "Настройки" };
function switchTab(name) {
  for (const t of TABS) {
    $("tab-" + t).classList.toggle("hidden", t !== name);
  }
  document.querySelectorAll(".tabbar button").forEach(b => b.classList.toggle("active", b.dataset.tab === name));
  $("headerTitle").textContent = TAB_TITLES[name];
}

/* ================= РЕЗЕРВНЫЕ КОПИИ / ЭКСПОРТ ================= */
function downloadFile(name, text, type) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

$("btnBackup").addEventListener("click", exportBackup);
$("btnExport").addEventListener("click", exportBackup);
async function exportBackup() {
  const data = { app: "fuel-analyzer", version: APP_VERSION, exportedAt: new Date().toISOString(), records, settings };
  const stamp = new Date().toISOString().slice(0, 10);
  downloadFile("fuel-backup-" + stamp + ".json", JSON.stringify(data, null, 2), "application/json");
  settings.lastBackup = Date.now();
  await saveSettings();
  renderBackupHint();
  toast("Копия сохранена в загрузки ✓");
}

$("btnImport").addEventListener("click", () => $("importFile").click());
$("importFile").addEventListener("change", (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const data = JSON.parse(reader.result);
      if (!data || !Array.isArray(data.records)) throw new Error("bad");
      await dbClear("refuelings");
      for (const r of data.records) {
        if (r && isValidDate(r.date) && r.liters > 0 && r.km > 0) {
          await dbPut("refuelings", { date: r.date, liters: Number(r.liters), km: Number(r.km), fuel: r.fuel || "", station: r.station || "" });
        }
      }
      if (data.settings && typeof data.settings === "object") {
        settings = { ...settings, ...data.settings };
        await saveSettings();
      }
      await loadAll();
      toast("Данные восстановлены ✓");
    } catch (err) {
      toast("Не удалось прочитать файл копии");
    }
    $("importFile").value = "";
  };
  reader.readAsText(file);
});

$("btnCsv").addEventListener("click", () => {
  const v = sortedRecords();
  if (!v.length) { toast("Нет данных для экспорта"); return; }
  const q = (s) => '"' + String(s).replace(/"/g, '""') + '"';
  let csv = "\uFEFFДата;Литры;Км;Расход л/100км;Топливо;АЗС\n";
  for (const r of v) {
    csv += [q(r.date), q(fmt(r.liters, 2)), q(fmt(r.km, 0)), q(fmt(consumption(r), 2)), q(r.fuel), q(r.station)].join(";") + "\n";
  }
  downloadFile("fuel-records.csv", csv, "text/csv;charset=utf-8");
  toast("CSV сохранён ✓");
});

/* Объём бака */
$("tankVolume").addEventListener("change", async (e) => {
  const v = parseNum(e.target.value);
  if (isFinite(v) && v > 0 && v <= 200) {
    settings.tankVolume = v;
    await saveSettings();
    renderAnalysis();
    toast("Объём бака: " + fmt(v, 0) + " л");
  } else {
    e.target.value = fmt(settings.tankVolume, 0);
    toast("Введите объём от 1 до 200 л");
  }
});

/* ================= ТОСТ ================= */
let toastTimer = null;
function toast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.add("show");
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
}

/* ================= АВТООБНОВЛЕНИЕ ================= */
const APP_VERSION = "8.0.0";

function setupAutoUpdate() {
  if (!("serviceWorker" in navigator)) return;
  let reloading = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (reloading) return;
    reloading = true;
    toast("Обновляем до новой версии…");
    setTimeout(() => location.reload(), 1200);
  });
  navigator.serviceWorker.register("./sw.js").then(reg => {
    // проверяем версию на сервере и запускаем обновление, если вышла новая
    fetch("./app-version.json?ts=" + Date.now())
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        const seen = localStorage.getItem("fa_version");
        if (data && data.version && seen && seen !== data.version) reg.update();
        if (data && data.version) localStorage.setItem("fa_version", data.version);
      })
      .catch(() => {});
    // периодическая проверка раз в 30 минут
    setInterval(() => reg.update().catch(() => {}), 30 * 60 * 1000);
  }).catch(() => {});
}

/* ================= СТАРТ ================= */
(async function init() {
  await persistStorage();
  db = await openDB();
  setupAutoUpdate();
  // таб-бар строим из JS, чтобы не дублировать разметку
  const bar = document.createElement("nav");
  bar.className = "tabbar";
  const defs = [["overview", "📊", "Обзор"], ["history", "🗒", "История"], ["analysis", "🧠", "Анализ"], ["settings", "⚙️", "Настройки"]];
  for (const [id, ico, label] of defs) {
    const b = document.createElement("button");
    b.dataset.tab = id;
    b.innerHTML = '<span class="tab-ico">' + ico + '</span>' + label;
    b.addEventListener("click", () => switchTab(id));
    bar.appendChild(b);
  }
  document.body.appendChild(bar);
  $("tankVolume").value = fmt(settings.tankVolume, 0);
  await loadAll();
})();
