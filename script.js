// ═══════════════ 1. CONFIGURACIÓN DE SUPABASE ═══════════════
const SUPABASE_URL = "https://rbtpoimqjkvqjavyhraq.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_fMl9t_40foHczMLT2yS2QA_mpKbIPkG";

const { createClient } = supabase;
const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

let currentUserId = null;

// Gráficos (se guardan para poder destruirlos y redibujarlos)
let chartMensual = null;
let chartDonut = null;
let chartBars = null;
let financeData = { year: 0, month: 0, rows: [] };   // movimientos del mes mostrado
let chartCardio = null;
let gymState = null;   // datos del gym del usuario (localStorage)
let gymDay = 1;        // día del mes seleccionado en el Gym tracker
let lastModel = null;   // último cálculo mensual (para redibujar el gráfico al cambiar de tema)

// Datos fijos del proyecto
const SUBCLASES = {
  Ahorros: ['Prestamos', 'Sobrante'],
  Gastos: ['Despensa', 'Gustos', 'Compras', 'Servicios', 'Transporte', 'Restaurantes'],
  Ingresos: ['Transferencia', 'Otros'],
  Prestamos: ['Joza', 'Esteban']
};


const SECTION_LABELS = {
  dashboard: 'Dashboard',
  habitos: 'Track de hábitos',
  finanzas: 'Finanzas',
  gym: 'Gym tracker',
  calendario: 'Calendario',
  info: 'Información de la página',
  cesta: 'Cesta de productos'
};

// ═══════════════ 2. UTILIDADES ═══════════════
const $ = (id) => document.getElementById(id);

function dateToStr(d) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function todayStr() { return dateToStr(new Date()); }

function formatMoney(n) {
  return (n + 0).toLocaleString('es-MX', { style: 'currency', currency: 'MXN', maximumFractionDigits: 2 });
}

// Lee un color de la paleta de una sección (definida en styles.css)
function sectionColor(viewName, varName) {
  const value = getComputedStyle($('view-' + viewName)).getPropertyValue(varName).trim();
  return value || '#888888';
}

function showMessage(el, text, type) {
  el.textContent = text;
  el.className = 'message message--' + type;
}

function clearMessage(el) {
  el.textContent = '';
  el.className = 'message';
}

// Crea un elemento DOM de forma segura (sin interpretar HTML del usuario)
function makeEl(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

// ═══════════════ 2b. TEMA CLARO / OSCURO ═══════════════
// Lee una variable CSS del tema actual (se usa para los colores de las gráficas)
function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function applyTheme(theme, redraw) {
  document.documentElement.setAttribute('data-theme', theme);
  try { localStorage.setItem('theme', theme); } catch (e) { /* sin almacenamiento: no pasa nada */ }

  document.querySelectorAll('.theme-switch__btn').forEach(b => {
    b.classList.toggle('theme-switch__btn--active', b.dataset.themeValue === theme);
  });

  Chart.defaults.color = cssVar('--chart-text');

  // Las gráficas ya dibujadas guardan sus colores: hay que redibujarlas
  if (redraw && currentUserId) {
    if (lastModel) renderMonthChart(lastModel);
    if (financeData.year) renderFinanzas();
    if (gymState) renderGymCardio();
  }
}

document.querySelectorAll('.theme-switch__btn').forEach(btn => {
  btn.addEventListener('click', () => applyTheme(btn.dataset.themeValue, true));
});

let savedTheme = 'light';
try { savedTheme = localStorage.getItem('theme') === 'dark' ? 'dark' : 'light'; } catch (e) {}
applyTheme(savedTheme, false);

// ═══════════════ 3. AUTENTICACIÓN (LOGIN / REGISTRO / RECUPERAR) ═══════════════
const loginView = $('login-view');
const appView = $('app-view');
const loginTabsBar = $('login-tabs');
const loginTabs = document.querySelectorAll('.login__tab');
const authForms = document.querySelectorAll('.form');

function activateForm(formId) {
  authForms.forEach(f => f.classList.toggle('form--active', f.id === formId));
  loginTabs.forEach(t => t.classList.toggle('login__tab--active', t.dataset.target === formId));
  loginTabsBar.hidden = (formId === 'forgot-form');
}

loginTabs.forEach(tab => tab.addEventListener('click', () => activateForm(tab.dataset.target)));

$('forgot-link').addEventListener('click', (e) => { e.preventDefault(); activateForm('forgot-form'); });
$('back-to-login-link').addEventListener('click', (e) => { e.preventDefault(); activateForm('login-form'); });

// Entrar
$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = $('login-message');
  const btn = e.target.querySelector('button[type="submit"]');
  btn.disabled = true;
  clearMessage(msg);

  const { data, error } = await client.auth.signInWithPassword({
    email: $('login-email').value,
    password: $('login-password').value
  });

  btn.disabled = false;
  if (error) {
    showMessage(msg, error.message, 'error');
  } else {
    enterApp(data.user);
  }
});

// Crear cuenta
$('signup-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = $('signup-message');
  const btn = e.target.querySelector('button[type="submit"]');
  btn.disabled = true;
  clearMessage(msg);

  const { error } = await client.auth.signUp({
    email: $('signup-email').value,
    password: $('signup-password').value
  });

  btn.disabled = false;
  if (error) {
    showMessage(msg, error.message, 'error');
  } else {
    showMessage(msg, 'Cuenta creada. Revisa tu correo para confirmar (si tu proyecto lo requiere) y luego entra.', 'success');
  }
});

// Recuperar contraseña
$('forgot-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = $('forgot-message');
  const btn = e.target.querySelector('button[type="submit"]');
  btn.disabled = true;
  clearMessage(msg);

  const baseUrl = window.location.origin + window.location.pathname.replace(/[^/]*$/, '');
  const { error } = await client.auth.resetPasswordForEmail($('forgot-email').value, {
    redirectTo: baseUrl + 'reset-password.html'
  });

  btn.disabled = false;
  if (error) {
    showMessage(msg, error.message, 'error');
  } else {
    showMessage(msg, 'Si ese correo existe, te enviamos un enlace para restablecer tu contraseña.', 'success');
  }
});

// Cerrar sesión
$('logout-btn').addEventListener('click', async () => {
  await client.auth.signOut();
  currentUserId = null;
  gymState = null;
  gymDrafts = {};
  appView.hidden = true;
  loginView.hidden = false;
  document.querySelectorAll('.form').forEach(f => f.reset());
  activateForm('login-form');
});

// Pasar de la vista de login a la aplicación
function enterApp(user) {
  currentUserId = user.id;
  loginView.hidden = true;
  appView.hidden = false;
  setView('dashboard');
  loadProfile(user.email);
  const { year, month } = getPeriod();
  activeDay = defaultActiveDay(year, month);
  loadHabitos().then(loadDashboardHabits);
  loadFinanzas();
  initGym();
}

// ═══════════════ 4. NAVEGACIÓN ENTRE SECCIONES ═══════════════
function setView(name) {
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('view--active', v.id === 'view-' + name));
  document.querySelectorAll('.sidebar__btn').forEach(b => b.classList.toggle('sidebar__btn--active', b.dataset.view === name));
  document.querySelector('.topbar__logo').classList.toggle('topbar__logo--active', name === 'info');
  document.querySelector('.topbar__basket').classList.toggle('topbar__basket--active', name === 'cesta');

  // Indicador de ubicación: la paleta del contenedor sigue a la sección activa
  appView.dataset.section = name;
  $('location-label').textContent = SECTION_LABELS[name] || '';

  // Los gráficos dibujados mientras estaban ocultos necesitan recalcular su tamaño
  [chartMensual, chartDonut, chartBars, chartCardio].forEach(c => { if (c) c.resize(); });

  if (name === 'calendario') renderCalendar();
  $('app-view').querySelector('.content').scrollTop = 0;
}

// Cualquier elemento con data-view (logo, cesta, botones laterales, atajos del dashboard)
document.querySelectorAll('[data-view]').forEach(btn => {
  btn.addEventListener('click', () => setView(btn.dataset.view));
});

// ═══════════════ 5. PERFIL ═══════════════
async function loadProfile(email) {
  $('greeting-name').textContent = email;

  const { data, error } = await client
    .from('profiles')
    .select('full_name')
    .eq('id', currentUserId)
    .single();

  if (!error && data) {
    $('full-name').value = data.full_name || '';
    if (data.full_name) $('greeting-name').textContent = data.full_name;
  }
}

$('save-btn').addEventListener('click', async () => {
  const btn = $('save-btn');
  const msg = $('save-message');
  btn.disabled = true;

  const name = $('full-name').value.trim();
  const { error } = await client.from('profiles').update({ full_name: name }).eq('id', currentUserId);

  btn.disabled = false;
  if (error) {
    showMessage(msg, 'No se pudo guardar: ' + error.message, 'error');
  } else {
    showMessage(msg, 'Guardado.', 'success');
    if (name) $('greeting-name').textContent = name;
  }
});

// ═══════════════ 6. HÁBITOS: PERIODO (MES / AÑO) Y DATOS ═══════════════
const MONTH_NAMES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const periodMonth = $('period-month');
const periodYear = $('period-year');

MONTH_NAMES.forEach((name, i) => {
  const opt = makeEl('option', '', name);
  opt.value = String(i + 1);
  periodMonth.appendChild(opt);
});
for (let y = 2024; y <= 2030; y++) {
  const opt = makeEl('option', '', String(y));
  opt.value = String(y);
  periodYear.appendChild(opt);
}
{
  // Por defecto: mes actual y año actual (2026)
  const t = new Date();
  periodMonth.value = String(t.getMonth() + 1);
  periodYear.value = String(Math.min(2030, Math.max(2024, t.getFullYear())));
}

// Datos del mes mostrado: hábitos definidos, registros (fecha|hábito → hecho) y objetivos
let habitData = { year: 0, month: 0, habits: [], logs: new Map(), objectives: [] };
let activeDay = 1;   // día sobre el que actúan los rectángulos 1 y 2 (hoy por defecto)

function getPeriod() {
  return { year: Number(periodYear.value), month: Number(periodMonth.value) };
}

// Primer día, último día y nº de días (28, 29, 30 o 31) del mes
function monthRange(year, month) {
  const days = new Date(year, month, 0).getDate();
  return {
    days,
    first: dateToStr(new Date(year, month - 1, 1)),
    last: dateToStr(new Date(year, month - 1, days))
  };
}

function defaultActiveDay(year, month) {
  const t = new Date();
  return (t.getFullYear() === year && t.getMonth() + 1 === month) ? t.getDate() : 1;
}

function activeFecha() {
  return dateToStr(new Date(habitData.year, habitData.month - 1, activeDay));
}
function activeIsFuture() { return activeFecha() > todayStr(); }

function fmtPct(value, digits = 0) {
  if (value === null || value === undefined) return '-';
  return value.toLocaleString('es-ES', { maximumFractionDigits: digits }) + '%';
}

async function fetchMonthData(year, month) {
  const { first, last } = monthRange(year, month);

  const [defs, logs, objs] = await Promise.all([
    client.from('habit_definitions').select('id, nombre')
      .eq('user_id', currentUserId).eq('anio', year).eq('mes', month).order('created_at'),
    client.from('habit_logs').select('fecha, habito, hecho')
      .eq('user_id', currentUserId).gte('fecha', first).lte('fecha', last),
    client.from('habit_objectives').select('id, fecha, objetivo, hecho')
      .eq('user_id', currentUserId).gte('fecha', first).lte('fecha', last).order('created_at')
  ]);

  const habits = defs.data || [];
  const names = new Set(habits.map(h => h.nombre));
  const logMap = new Map();
  // Solo cuentan los registros de hábitos que existen en este mes
  (logs.data || []).forEach(l => { if (names.has(l.habito)) logMap.set(l.fecha + '|' + l.habito, l.hecho); });

  return { year, month, habits, logs: logMap, objectives: objs.data || [], error: defs.error || logs.error || objs.error };
}

async function loadHabitos() {
  if (!currentUserId) return;
  const { year, month } = getPeriod();
  const data = await fetchMonthData(year, month);

  // Si el usuario cambió de mes mientras cargaba, se descarta este resultado
  const now = getPeriod();
  if (now.year !== year || now.month !== month) return;

  habitData = data;
  if (data.error) showMessage($('habit-message'), 'No se pudieron cargar los datos: ' + data.error.message, 'error');
  renderHabitos();
  if (isRealCurrentMonth()) refreshDashboardHabits(habitData);
}

function isRealCurrentMonth() {
  const t = new Date();
  return habitData.year === t.getFullYear() && habitData.month === t.getMonth() + 1;
}

function onPeriodChange() {
  const { year, month } = getPeriod();
  activeDay = defaultActiveDay(year, month);
  clearMessage($('habit-message'));
  clearMessage($('objective-message'));
  clearMessage($('finance-message'));
  loadHabitos();
  loadFinanzas();
  onGymPeriodChange();
}
periodMonth.addEventListener('change', onPeriodChange);
periodYear.addEventListener('change', onPeriodChange);

// ═══════════════ 7. HÁBITOS: CÁLCULOS ═══════════════
function average(values) {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
}

// Calcula toda la matriz del mes: celdas por día, porcentajes diarios y totales
function computeMonth(data) {
  const { days } = monthRange(data.year, data.month);
  const today = todayStr();
  const totalHabits = data.habits.length;
  const rows = [];

  for (let d = 1; d <= days; d++) {
    const fecha = dateToStr(new Date(data.year, data.month - 1, d));
    const future = fecha > today;
    const dayObjectives = data.objectives.filter(o => o.fecha === fecha);
    const hasHabitLog = data.habits.some(h => data.logs.has(fecha + '|' + h.nombre));

    // Día evaluado = no es futuro y tiene algún registro (hábito u objetivo)
    const evaluated = !future && (hasHabitLog || dayObjectives.length > 0);

    const cells = {};   // true = ✓, false = ✕, null = "-"
    let done = 0;
    data.habits.forEach(h => {
      const ok = data.logs.get(fecha + '|' + h.nombre) === true;
      if (ok) done++;
      cells[h.nombre] = evaluated ? ok : null;
    });

    const habPct = (evaluated && totalHabits > 0) ? (done / totalHabits) * 100 : null;
    const objPct = (evaluated && dayObjectives.length > 0)
      ? (dayObjectives.filter(o => o.hecho).length / dayObjectives.length) * 100
      : null;

    // Calificación del día = promedio de ambos cumplimientos (si falta uno, cuenta el otro)
    let calif = null;
    if (habPct !== null && objPct !== null) calif = (habPct + objPct) / 2;
    else if (habPct !== null) calif = habPct;
    else if (objPct !== null) calif = objPct;

    rows.push({ day: d, fecha, future, evaluated, cells, habPct, objPct, calif });
  }

  // Columna TOTAL: solo sobre días evaluados
  const evaluatedDays = rows.filter(r => r.evaluated);
  const perHabit = {};
  data.habits.forEach(h => {
    perHabit[h.nombre] = evaluatedDays.length
      ? (evaluatedDays.filter(r => r.cells[h.nombre] === true).length / evaluatedDays.length) * 100
      : null;
  });

  let best = null;
  let worst = null;
  data.habits.forEach(h => {
    const v = perHabit[h.nombre];
    if (v === null) return;
    if (!best || v > best.value) best = { name: h.nombre, value: v };
    if (!worst || v < worst.value) worst = { name: h.nombre, value: v };
  });

  const totals = {
    habits: average(evaluatedDays.map(r => r.habPct).filter(v => v !== null)),
    objectives: average(evaluatedDays.map(r => r.objPct).filter(v => v !== null)),
    calif: average(evaluatedDays.map(r => r.calif).filter(v => v !== null)),
    evaluatedDays: evaluatedDays.length,
    perHabit,
    best,
    worst
  };

  return { rows, totals };
}

// ═══════════════ 8. HÁBITOS: PINTAR LA PANTALLA ═══════════════
function setText(ids, text) {
  ids.forEach(id => { $(id).textContent = text; });
}

function renderHabitos() {
  const model = computeMonth(habitData);
  lastModel = model;

  $('habit-period-label').textContent =
    MONTH_NAMES[habitData.month - 1] + ' de ' + habitData.year +
    '. Marca hábitos y objetivos del día seleccionado (hoy por defecto); pulsa el número de un día en la tabla para cambiar de día.';

  renderHabitList();
  renderObjectiveList();
  renderMetrics(model);
  renderMonthChart(model);
  renderMatrix(model);
}

function updateProgress(prefix, marked, total) {
  const pct = total > 0 ? (marked / total) * 100 : 0;
  const label = activeFecha() === todayStr() ? 'Progreso de hoy:' : 'Progreso del ' + activeDay + '/' + habitData.month + ':';
  $(prefix + '-progress-label').textContent = label;
  $(prefix + '-progress-text').textContent = fmtPct(pct, 2) + ' de realización';
  $(prefix + '-progress-bar').style.width = pct + '%';
}

function makeRemoveButton(label, onClick) {
  const btn = makeEl('button', 'check-row__remove', '✕');
  btn.type = 'button';
  btn.title = label;
  btn.setAttribute('aria-label', label);
  btn.addEventListener('click', onClick);
  return btn;
}

// Rectángulo 1: hábitos
function renderHabitList() {
  const list = $('habit-list');
  list.innerHTML = '';
  const fecha = activeFecha();
  const locked = activeIsFuture();

  if (habitData.habits.length === 0) {
    list.appendChild(makeEl('p', 'empty-note', 'Todavía no hay hábitos en este mes.'));
    const copyBtn = makeEl('button', 'btn btn--ghost btn--small', 'Copiar del mes anterior');
    copyBtn.type = 'button';
    copyBtn.addEventListener('click', copyPreviousMonthHabits);
    list.appendChild(copyBtn);
  }

  habitData.habits.forEach(h => {
    const row = makeEl('section', 'check-row');

    const box = makeEl('input', 'check-row__box');
    box.type = 'checkbox';
    box.id = 'habit-box-' + h.id;
    box.checked = habitData.logs.get(fecha + '|' + h.nombre) === true;
    box.disabled = locked;
    box.addEventListener('change', () => setHabitLog(h.nombre, fecha, box.checked));

    const label = makeEl('label', 'check-row__label', h.nombre);
    label.htmlFor = box.id;

    row.append(box, label, makeRemoveButton('Eliminar hábito', () => removeHabit(h)));
    list.appendChild(row);
  });

  const marked = habitData.habits.filter(h => habitData.logs.get(fecha + '|' + h.nombre) === true).length;
  updateProgress('habit', marked, habitData.habits.length);
}

// Rectángulo 2: objetivos del día seleccionado
function renderObjectiveList() {
  const list = $('objective-list');
  list.innerHTML = '';
  const fecha = activeFecha();
  const locked = activeIsFuture();
  const items = habitData.objectives.filter(o => o.fecha === fecha);

  if (items.length === 0) {
    list.appendChild(makeEl('p', 'empty-note', locked ? 'Este día todavía no ha llegado.' : 'Sin objetivos para este día.'));
  }

  items.forEach(o => {
    const row = makeEl('section', 'check-row');

    const box = makeEl('input', 'check-row__box');
    box.type = 'checkbox';
    box.id = 'objective-box-' + o.id;
    box.checked = o.hecho;
    box.disabled = locked;
    box.addEventListener('change', () => toggleObjective(o, box.checked));

    const label = makeEl('label', 'check-row__label', o.objetivo);
    label.htmlFor = box.id;

    row.append(box, label, makeRemoveButton('Eliminar objetivo', () => removeObjective(o)));
    list.appendChild(row);
  });

  $('objective-input').disabled = locked;
  $('objective-form').querySelector('button').disabled = locked;
  updateProgress('objective', items.filter(o => o.hecho).length, items.length);
}

// Rectángulo 3: estadísticas generales
function renderMetrics(model) {
  const t = model.totals;
  $('metric-total').textContent = fmtPct(t.calif, 2);
  $('metric-days').textContent = t.evaluatedDays + (t.evaluatedDays === 1 ? ' día' : ' días');
  $('metric-best').textContent = t.best ? t.best.name : '-';
  $('metric-worst').textContent = t.worst ? t.worst.name : '-';
}

// Rectángulo 4: gráfico de líneas con la etiqueta del % sobre cada punto
const valueLabelsPlugin = {
  id: 'valueLabels',
  afterDatasetsDraw(chart) {
    const ctx = chart.ctx;
    const points = chart.getDatasetMeta(0).data;
    ctx.save();
    ctx.font = '600 11px Inter, sans-serif';
    ctx.fillStyle = cssVar('--chart-legend');
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    points.forEach((point, i) => {
      const value = chart.data.datasets[0].data[i];
      if (value === null || value === undefined) return;
      ctx.fillText(Math.round(value) + '%', point.x, point.y - 8);
    });
    ctx.restore();
  }
};

function renderMonthChart(model) {
  const color = sectionColor('habitos', '--section');
  const chartText = cssVar('--chart-text');

  if (chartMensual) chartMensual.destroy();
  chartMensual = new Chart($('chart-mensual'), {
    type: 'line',
    data: {
      labels: model.rows.map(r => String(r.day)),
      datasets: [{
        label: '% de Cumplimiento',
        data: model.rows.map(r => r.habPct),
        borderColor: color,
        backgroundColor: color + '26',
        pointBackgroundColor: color,
        pointRadius: 4,
        tension: 0.25,
        fill: true,
        spanGaps: true
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      layout: { padding: { top: 24, right: 8 } },
      scales: {
        y: { min: 0, max: 100, ticks: { color: chartText, callback: v => v + '%' }, grid: { color: cssVar('--chart-grid') } },
        x: { ticks: { color: chartText }, grid: { display: false } }
      },
      plugins: { legend: { display: false } }
    },
    plugins: [valueLabelsPlugin]
  });
}

// Rectángulo 5: matriz de cumplimiento mensual
function renderMatrix(model) {
  const wrap = $('matrix-wrap');
  wrap.innerHTML = '';
  const { rows, totals } = model;
  const columns = rows.length + 2;

  const table = makeEl('table', 'matrix');

  // Cabecera: HÁBITOS | 1..N | TOTAL
  const thead = makeEl('thead');
  const headRow = makeEl('tr');
  headRow.appendChild(makeEl('th', 'matrix__name', 'HÁBITOS'));
  rows.forEach(r => {
    const th = makeEl('th', 'matrix__head' + (r.day === activeDay ? ' matrix__head--active' : ''));
    const btn = makeEl('button', 'matrix__day', String(r.day));
    btn.type = 'button';
    btn.disabled = r.future;
    btn.title = r.future ? 'Día futuro' : 'Seleccionar este día';
    btn.addEventListener('click', () => { activeDay = r.day; renderHabitos(); });
    th.appendChild(btn);
    headRow.appendChild(th);
  });
  headRow.appendChild(makeEl('th', 'matrix__head', 'TOTAL'));
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = makeEl('tbody');

  // Una fila por hábito del mes
  habitData.habits.forEach(h => {
    const tr = makeEl('tr');
    tr.appendChild(makeEl('td', 'matrix__name', h.nombre));

    rows.forEach(r => {
      const value = r.cells[h.nombre];
      let cls = 'matrix__cell';
      if (value === true) cls += ' matrix__cell--done';
      else if (value === false) cls += ' matrix__cell--missed';
      if (r.day === activeDay) cls += ' matrix__cell--active-col';
      if (!r.future) cls += ' matrix__cell--editable';

      const td = makeEl('td', cls, value === true ? '✓' : value === false ? '✕' : '-');
      if (!r.future) {
        td.tabIndex = 0;
        td.setAttribute('role', 'button');
        td.title = 'Marcar / desmarcar';
        const toggle = () => setHabitLog(h.nombre, r.fecha, value !== true);
        td.addEventListener('click', toggle);
        td.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); }
        });
      }
      tr.appendChild(td);
    });

    tr.appendChild(makeEl('td', 'matrix__total', fmtPct(totals.perHabit[h.nombre], 2)));
    tbody.appendChild(tr);
  });

  // Filas de resumen
  const summaryRow = (label, valueOf, total) => {
    const tr = makeEl('tr', 'matrix__row--summary');
    tr.appendChild(makeEl('td', 'matrix__name', label));
    rows.forEach(r => tr.appendChild(makeEl('td', 'matrix__cell', fmtPct(valueOf(r), 0))));
    tr.appendChild(makeEl('td', 'matrix__total', fmtPct(total, 2)));
    return tr;
  };

  tbody.appendChild(summaryRow('% de Cumplimiento', r => r.habPct, totals.habits));

  const separator = makeEl('tr', 'matrix__separator');
  const sepCell = makeEl('td', '', 'OBJETIVOS DEL DIA');
  sepCell.colSpan = columns;
  separator.appendChild(sepCell);
  tbody.appendChild(separator);

  tbody.appendChild(summaryRow('% de Cumplimiento', r => r.objPct, totals.objectives));
  tbody.appendChild(summaryRow('Calificación del dia', r => r.calif, totals.calif));

  table.appendChild(tbody);
  wrap.appendChild(table);
}

// ═══════════════ 9. HÁBITOS: GUARDADO (AUTOMÁTICO AL INSTANTE) ═══════════════
// Tras cualquier cambio se repinta todo al momento y se guarda en Supabase en segundo plano
function afterHabitChange() {
  renderHabitos();
  if (isRealCurrentMonth()) refreshDashboardHabits(habitData);
}

async function setHabitLog(habito, fecha, value) {
  habitData.logs.set(fecha + '|' + habito, value);
  afterHabitChange();

  const { error } = await client.from('habit_logs')
    .upsert({ user_id: currentUserId, fecha, habito, hecho: value }, { onConflict: 'user_id,fecha,habito' });

  if (error) {
    showMessage($('habit-message'), 'No se pudo guardar: ' + error.message, 'error');
    await loadHabitos();   // volver al estado real de la base de datos
  } else {
    clearMessage($('habit-message'));
  }
}

$('habit-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('habit-input');
  const nombre = input.value.trim();
  if (!nombre) return;

  if (habitData.habits.some(h => h.nombre.toLowerCase() === nombre.toLowerCase())) {
    showMessage($('habit-message'), 'Ese hábito ya existe en este mes.', 'error');
    return;
  }

  const { error } = await client.from('habit_definitions')
    .insert({ user_id: currentUserId, anio: habitData.year, mes: habitData.month, nombre });

  if (error) {
    showMessage($('habit-message'), 'No se pudo añadir: ' + error.message, 'error');
    return;
  }
  input.value = '';
  clearMessage($('habit-message'));
  await loadHabitos();
});

async function removeHabit(habit) {
  if (!confirm('¿Eliminar "' + habit.nombre + '" de este mes? También se borrarán sus registros del mes.')) return;

  const { first, last } = monthRange(habitData.year, habitData.month);

  // Actualización inmediata en pantalla
  habitData.habits = habitData.habits.filter(h => h.id !== habit.id);
  [...habitData.logs.keys()].filter(k => k.endsWith('|' + habit.nombre)).forEach(k => habitData.logs.delete(k));
  afterHabitChange();

  const { error: logsError } = await client.from('habit_logs').delete()
    .eq('user_id', currentUserId).eq('habito', habit.nombre).gte('fecha', first).lte('fecha', last);
  const { error } = await client.from('habit_definitions').delete().eq('id', habit.id);

  if (error || logsError) {
    showMessage($('habit-message'), 'No se pudo eliminar: ' + (error || logsError).message, 'error');
    await loadHabitos();
  }
}

async function copyPreviousMonthHabits() {
  const { year, month } = habitData;
  const prevMonth = month === 1 ? 12 : month - 1;
  const prevYear = month === 1 ? year - 1 : year;

  const { data, error } = await client.from('habit_definitions').select('nombre')
    .eq('user_id', currentUserId).eq('anio', prevYear).eq('mes', prevMonth).order('created_at');

  if (error) { showMessage($('habit-message'), 'No se pudo copiar: ' + error.message, 'error'); return; }
  if (!data || data.length === 0) { showMessage($('habit-message'), 'El mes anterior no tiene hábitos.', 'error'); return; }

  const { error: insertError } = await client.from('habit_definitions')
    .insert(data.map(d => ({ user_id: currentUserId, anio: year, mes: month, nombre: d.nombre })));

  if (insertError) { showMessage($('habit-message'), 'No se pudo copiar: ' + insertError.message, 'error'); return; }
  clearMessage($('habit-message'));
  await loadHabitos();
}

// Objetivos (independientes por día)
$('objective-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('objective-input');
  const objetivo = input.value.trim();
  if (!objetivo || activeIsFuture()) return;

  const { data, error } = await client.from('habit_objectives')
    .insert({ user_id: currentUserId, fecha: activeFecha(), objetivo, hecho: false })
    .select('id, fecha, objetivo, hecho')
    .single();

  if (error) {
    showMessage($('objective-message'), 'No se pudo añadir: ' + error.message, 'error');
    return;
  }
  habitData.objectives.push(data);
  input.value = '';
  clearMessage($('objective-message'));
  afterHabitChange();
});

async function toggleObjective(objective, value) {
  objective.hecho = value;
  afterHabitChange();

  const { error } = await client.from('habit_objectives').update({ hecho: value }).eq('id', objective.id);
  if (error) {
    showMessage($('objective-message'), 'No se pudo guardar: ' + error.message, 'error');
    await loadHabitos();
  }
}

async function removeObjective(objective) {
  habitData.objectives = habitData.objectives.filter(o => o.id !== objective.id);
  afterHabitChange();

  const { error } = await client.from('habit_objectives').delete().eq('id', objective.id);
  if (error) {
    showMessage($('objective-message'), 'No se pudo eliminar: ' + error.message, 'error');
    await loadHabitos();
  }
}

// ═══════════════ 10. DASHBOARD: RESUMEN DE HOY ═══════════════
function refreshDashboardHabits(data) {
  const today = todayStr();
  const total = data.habits.length;
  const marked = data.habits.filter(h => data.logs.get(today + '|' + h.nombre) === true).length;
  const objectives = data.objectives.filter(o => o.fecha === today);

  const pctH = total > 0 ? (marked / total) * 100 : 0;
  const pctO = objectives.length > 0 ? (objectives.filter(o => o.hecho).length / objectives.length) * 100 : 0;
  const calif = objectives.length > 0 ? (pctH + pctO) / 2 : pctH;

  setText(['dash-habitos'], fmtPct(pctH, 0));
  setText(['dash-objetivos'], fmtPct(pctO, 0));
  setText(['dash-calificacion'], fmtPct(calif, 0));
}

// Si la pestaña de hábitos muestra otro mes, el dashboard necesita los datos del mes real
async function loadDashboardHabits() {
  const t = new Date();
  const year = t.getFullYear();
  const month = t.getMonth() + 1;
  const data = (habitData.year === year && habitData.month === month)
    ? habitData
    : await fetchMonthData(year, month);
  refreshDashboardHabits(data);
}

// ═══════════════ 11. FINANZAS ═══════════════
const FIN_CATEGORIES = ['Ingresos', 'Gastos', 'Prestamos', 'Ahorros'];
const FIN_LABELS = { Ingresos: 'Ingresos', Gastos: 'Gastos', Prestamos: 'Préstamos', Ahorros: 'Ahorros' };
// Convención de signos: Gastos y Ahorros restan; Ingresos y Préstamos suman
const FIN_SIGN = { Ingresos: 1, Prestamos: 1, Gastos: -1, Ahorros: -1 };

function signedAmount(clase, cantidad) {
  return FIN_SIGN[clase] * Math.abs(Number(cantidad));
}

function moneyClass(value) {
  return value > 0 ? 'money--pos' : value < 0 ? 'money--neg' : '';
}

// Escribe un importe en un elemento y le aplica el color según su signo
function setMoney(el, value) {
  el.textContent = formatMoney(value);
  el.classList.remove('money--pos', 'money--neg');
  const cls = moneyClass(value);
  if (cls) el.classList.add(cls);
}

// Suma por categoría y balance neto (suma algebraica respetando signos)
function computeFinance(rows) {
  const totals = { Ingresos: 0, Gastos: 0, Prestamos: 0, Ahorros: 0 };
  rows.forEach(r => { totals[r.clase] += r.monto; });
  const net = FIN_CATEGORIES.reduce((sum, c) => sum + totals[c], 0);
  return { totals, net };
}

// ── Carga de datos del mes seleccionado ──
async function loadFinanzas() {
  if (!currentUserId) return;
  const { year, month } = getPeriod();
  const { first, last } = monthRange(year, month);

  const { data, error } = await client
    .from('accounting_entries')
    .select('id, fecha, clase, subclase, cantidad, comentario, imagen_url')
    .eq('user_id', currentUserId)
    .gte('fecha', first)
    .lte('fecha', last)
    .order('fecha', { ascending: false })
    .order('created_at', { ascending: false });

  // Si el usuario cambió de mes mientras cargaba, se descarta este resultado
  const now = getPeriod();
  if (now.year !== year || now.month !== month) return;

  if (error) showMessage($('finance-message'), 'No se pudieron cargar los movimientos: ' + error.message, 'error');

  financeData = {
    year,
    month,
    rows: (data || []).map(r => ({ ...r, monto: signedAmount(r.clase, r.cantidad) }))
  };
  renderFinanzas();
}

function renderFinanzas() {
  const { totals, net } = computeFinance(financeData.rows);
  const periodText = MONTH_NAMES[financeData.month - 1] + ' de ' + financeData.year;

  $('finance-period-label').textContent = 'Movimientos de ' + periodText + ' (cambia el mes en la cabecera).';
  $('dash-finanzas-title').textContent = 'Finanzas · ' + periodText;

  // Tarjeta 3 y dashboard: totales por categoría
  setMoney($('fin-ingresos'), totals.Ingresos);
  setMoney($('fin-gastos'), totals.Gastos);
  setMoney($('fin-prestamos'), totals.Prestamos);
  setMoney($('fin-ahorros'), totals.Ahorros);
  setMoney($('dash-ingresos'), totals.Ingresos);
  setMoney($('dash-gastos'), totals.Gastos);
  setMoney($('dash-prestamos'), totals.Prestamos);
  setMoney($('dash-ahorros'), totals.Ahorros);

  renderMovements();
  renderDonut(totals, net);
  renderBars(totals);
  renderDetail();
}

// ── Tarjeta 1: lista de movimientos ──
function renderMovements() {
  const list = $('movimientos-list');
  list.innerHTML = '';

  if (financeData.rows.length === 0) {
    list.appendChild(makeEl('p', 'empty-note', 'No hay movimientos en este mes.'));
    return;
  }

  financeData.rows.forEach(r => {
    const row = makeEl('section', 'movement');

    const remove = makeEl('button', 'movement__remove', '✕');
    remove.type = 'button';
    remove.title = 'Eliminar movimiento';
    remove.setAttribute('aria-label', 'Eliminar movimiento');
    remove.addEventListener('click', () => removeMovement(r));

    const main = makeEl('section', 'movement__main');
    main.appendChild(makeEl('span', 'movement__cat', FIN_LABELS[r.clase] + ' — ' + r.subclase));
    main.appendChild(makeEl('span', 'movement__meta', r.fecha + (r.comentario ? ' · ' + r.comentario : '')));

    const side = makeEl('section', 'movement__side');
    if (r.imagen_url) {
      const link = makeEl('span', 'movement__link', 'Ver imagen');
      link.addEventListener('click', async () => {
        const { data, error } = await client.storage.from('recibos').createSignedUrl(r.imagen_url, 60);
        if (!error && data) window.open(data.signedUrl, '_blank');
      });
      side.appendChild(link);
    }
    const amount = makeEl('span', 'movement__amount ' + moneyClass(r.monto), formatMoney(r.monto));
    side.appendChild(amount);

    row.append(remove, main, side);
    list.appendChild(row);
  });
}

async function removeMovement(row) {
  if (!confirm('¿Eliminar este movimiento (' + FIN_LABELS[row.clase] + ' — ' + row.subclase + ')?')) return;

  // Actualización inmediata de lista, gráficos y totales
  financeData.rows = financeData.rows.filter(r => r.id !== row.id);
  renderFinanzas();

  const { error } = await client.from('accounting_entries').delete().eq('id', row.id);
  if (error) {
    showMessage($('finance-message'), 'No se pudo eliminar: ' + error.message, 'error');
    await loadFinanzas();
    return;
  }
  clearMessage($('finance-message'));
  if (row.imagen_url) await client.storage.from('recibos').remove([row.imagen_url]);
}

// ── Descarga CSV (se abre directamente en Excel) ──
function downloadMovements() {
  const rows = financeData.rows;
  const msg = $('finance-message');
  if (rows.length === 0) {
    showMessage(msg, 'No hay movimientos este mes para descargar.', 'error');
    return;
  }
  clearMessage(msg);

  // Los textos que empiezan por = + - @ se neutralizan para que Excel no los trate como fórmula
  const text = (v) => {
    let t = String(v === null || v === undefined ? '' : v);
    if (/^[=+\-@\t\r]/.test(t)) t = "'" + t;
    return '"' + t.replace(/"/g, '""') + '"';
  };
  const number = (n) => '"' + n.toFixed(2).replace('.', ',') + '"';

  const lines = [['Fecha', 'Categoría', 'Subtipo', 'Monto', 'Nota', 'Imagen'].map(text).join(';')];
  rows.forEach(r => {
    lines.push([
      text(r.fecha),
      text(FIN_LABELS[r.clase]),
      text(r.subclase),
      number(r.monto),
      text(r.comentario),
      text(r.imagen_url ? 'Sí' : 'No')
    ].join(';'));
  });

  const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'movimientos_' + financeData.year + '-' + String(financeData.month).padStart(2, '0') + '.csv';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
$('download-btn').addEventListener('click', downloadMovements);

// ── Tarjeta 2: anillo de distribución (pesos sobre valores absolutos) ──
function renderDonut(totals, net) {
  const absValues = FIN_CATEGORIES.map(c => Math.abs(totals[c]));
  const empty = absValues.every(v => v === 0);
  const colors = ['--cat-ingresos', '--cat-gastos', '--cat-prestamos', '--cat-ahorros'].map(cssVar);

  // Texto en el centro del anillo: "Total" y el balance neto con su color
  const centerText = {
    id: 'centerText',
    afterDraw(chart) {
      const area = chart.chartArea;
      const x = (area.left + area.right) / 2;
      const y = (area.top + area.bottom) / 2;
      const inner = Math.min(area.right - area.left, area.bottom - area.top) * 0.68;
      const valueText = formatMoney(net);
      const size = Math.max(12, Math.min(22, Math.floor((inner * 0.85) / (valueText.length * 0.58))));
      const ctx = chart.ctx;

      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = cssVar('--text-muted');
      ctx.font = '500 12px Inter, sans-serif';
      ctx.fillText('Total', x, y - size * 0.8);
      ctx.fillStyle = net > 0 ? cssVar('--money-pos') : net < 0 ? cssVar('--money-neg') : cssVar('--text');
      ctx.font = '600 ' + size + 'px Fraunces, Georgia, serif';
      ctx.fillText(valueText, x, y + size * 0.45);
      ctx.restore();
    }
  };

  if (chartDonut) chartDonut.destroy();
  chartDonut = new Chart($('chart-donut'), {
    type: 'doughnut',
    data: {
      labels: FIN_CATEGORIES.map(c => FIN_LABELS[c]),
      datasets: [{
        data: empty ? [1] : absValues,
        backgroundColor: empty ? [cssVar('--border')] : colors,
        borderColor: cssVar('--surface'),
        borderWidth: 2
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      cutout: '68%',
      plugins: {
        legend: { display: false },
        tooltip: {
          enabled: !empty,
          callbacks: {
            label: (ctx) => FIN_LABELS[FIN_CATEGORIES[ctx.dataIndex]] + ': ' + formatMoney(totals[FIN_CATEGORIES[ctx.dataIndex]])
          }
        }
      }
    },
    plugins: [centerText]
  });
}

// ── Tarjeta 4: barras verticales con la línea base en 0 en el centro ──
const barLabelsPlugin = {
  id: 'barLabels',
  afterDatasetsDraw(chart) {
    const ctx = chart.ctx;
    const values = chart.data.datasets[0].data;
    ctx.save();
    ctx.font = '600 11px Inter, sans-serif';
    ctx.textAlign = 'center';
    chart.getDatasetMeta(0).data.forEach((bar, i) => {
      const v = values[i];
      const label = (v > 0 ? '+' : '') + formatMoney(v);
      ctx.fillStyle = v < 0 ? cssVar('--money-neg') : v > 0 ? cssVar('--money-pos') : cssVar('--chart-text');
      if (v < 0) {                       // negativas: valor debajo de la barra
        ctx.textBaseline = 'top';
        ctx.fillText(label, bar.x, bar.y + 6);
      } else {                           // positivas: valor encima de la barra
        ctx.textBaseline = 'bottom';
        ctx.fillText(label, bar.x, bar.y - 6);
      }
    });
    ctx.restore();
  }
};

// Redondea hacia arriba a un número "bonito" para que el 0 quede justo en el centro del eje
function niceLimit(raw) {
  const magnitude = Math.pow(10, Math.floor(Math.log10(raw)));
  return Math.ceil(raw / magnitude) * magnitude;
}

function renderBars(totals) {
  const values = FIN_CATEGORIES.map(c => totals[c]);
  const maxAbs = Math.max(1, ...values.map(Math.abs));
  const limit = niceLimit(maxAbs * 1.4);   // margen para las etiquetas de valor
  const chartText = cssVar('--chart-text');

  if (chartBars) chartBars.destroy();
  chartBars = new Chart($('chart-bars'), {
    type: 'bar',
    data: {
      labels: FIN_CATEGORIES.map(c => FIN_LABELS[c]),
      datasets: [{
        label: 'Total',
        data: values,
        backgroundColor: values.map(v => v < 0 ? cssVar('--money-neg') : cssVar('--money-pos')),
        borderRadius: 4,
        maxBarThickness: 64
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      scales: {
        y: {
          min: -limit,
          max: limit,
          ticks: {
            color: chartText,
            callback: v => (v < 0 ? '-' : '') + '$' + Math.abs(v).toLocaleString('es-MX', { maximumFractionDigits: 0 })
          },
          grid: {
            color: ctx => ctx.tick.value === 0 ? chartText : cssVar('--chart-grid'),
            lineWidth: ctx => ctx.tick.value === 0 ? 2 : 1
          }
        },
        x: { ticks: { color: chartText }, grid: { display: false } }
      },
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { label: ctx => formatMoney(ctx.parsed.y) } }
      }
    },
    plugins: [barLabelsPlugin]
  });
}

// ── Tarjeta 5: detalle por estadística y subtipo ──
function renderDetail() {
  const clase = $('detail-clase').value;
  const classRows = financeData.rows.filter(r => r.clase === clase);

  // Subtipos únicos registrados en esa categoría durante el mes
  const subtipos = [...new Set(classRows.map(r => r.subclase))].sort((a, b) => a.localeCompare(b, 'es'));
  const select = $('detail-subtipo');
  const previous = select.value;

  select.innerHTML = '';
  ['Todos', ...subtipos].forEach(name => {
    const opt = makeEl('option', '', name);
    opt.value = name;
    select.appendChild(opt);
  });
  select.value = subtipos.includes(previous) ? previous : 'Todos';

  // Si "Todos": suma toda la categoría; si no: solo ese subtipo
  const filtered = select.value === 'Todos' ? classRows : classRows.filter(r => r.subclase === select.value);
  const total = filtered.reduce((sum, r) => sum + r.monto, 0);

  setMoney($('detail-total'), total);
  $('detail-subtitle').textContent = 'Total ' + FIN_LABELS[clase] + ' Seleccionados';

  // Desglose por subtipo
  const bySubtype = new Map();
  filtered.forEach(r => bySubtype.set(r.subclase, (bySubtype.get(r.subclase) || 0) + r.monto));

  const breakdown = $('detail-breakdown');
  breakdown.innerHTML = '';
  if (bySubtype.size === 0) {
    breakdown.appendChild(makeEl('p', 'empty-note', 'Sin movimientos en esta selección.'));
  }
  [...bySubtype.entries()].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).forEach(([name, amount]) => {
    const row = makeEl('section', 'detail__row');
    row.appendChild(makeEl('span', 'detail__name', name));
    row.appendChild(makeEl('span', 'detail__amount ' + moneyClass(amount), formatMoney(amount)));
    breakdown.appendChild(row);
  });

  const n = filtered.length;
  $('detail-count').textContent = n + (n === 1 ? ' movimiento registrado' : ' movimientos registrados');
}

$('detail-clase').addEventListener('change', () => {
  $('detail-subtipo').value = 'Todos';
  renderDetail();
});
$('detail-subtipo').addEventListener('change', renderDetail);

// ── Formulario de nuevo movimiento ──
const modalOverlay = $('modal-overlay');
const modalForm = $('modal-form');
const modalClase = $('modal-clase');
const modalSubclase = $('modal-subclase');
const modalMessage = $('modal-message');

// Fecha por defecto: hoy si está dentro del mes mostrado; si no, el día 1 de ese mes
function defaultMovementDate() {
  const { year, month } = getPeriod();
  const { first, last } = monthRange(year, month);
  const today = todayStr();
  return (today >= first && today <= last) ? today : first;
}

$('open-modal-btn').addEventListener('click', () => {
  modalForm.reset();
  modalSubclase.innerHTML = '<option value="" disabled selected>Selecciona una categoría primero</option>';
  $('modal-fecha').value = defaultMovementDate();
  clearMessage(modalMessage);
  modalOverlay.classList.add('modal--active');
});

$('close-modal-btn').addEventListener('click', () => modalOverlay.classList.remove('modal--active'));
modalOverlay.addEventListener('click', (e) => {
  if (e.target === modalOverlay) modalOverlay.classList.remove('modal--active');
});

// Los subtipos dependen de la categoría elegida
modalClase.addEventListener('change', () => {
  modalSubclase.innerHTML = '<option value="" disabled selected>Selecciona un subtipo</option>';
  (SUBCLASES[modalClase.value] || []).forEach(name => {
    const opt = makeEl('option', '', name);
    opt.value = name;
    modalSubclase.appendChild(opt);
  });
});

modalForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = modalForm.querySelector('button[type="submit"]');
  btn.disabled = true;
  clearMessage(modalMessage);

  // Imagen opcional: se sube a Storage dentro de la carpeta del usuario
  let imagenPath = null;
  const file = $('modal-imagen').files[0];
  if (file) {
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const path = currentUserId + '/' + Date.now() + '_' + safeName;
    const { error: uploadError } = await client.storage.from('recibos').upload(path, file);
    if (uploadError) {
      btn.disabled = false;
      showMessage(modalMessage, 'No se pudo subir la imagen: ' + uploadError.message, 'error');
      return;
    }
    imagenPath = path;
  }

  const fecha = $('modal-fecha').value;
  const { error } = await client.from('accounting_entries').insert({
    user_id: currentUserId,
    fecha,
    clase: modalClase.value,
    subclase: modalSubclase.value,
    cantidad: signedAmount(modalClase.value, $('modal-cantidad').value),   // signo según la categoría
    comentario: $('modal-comentario').value.trim() || null,
    imagen_url: imagenPath
  });

  btn.disabled = false;
  if (error) {
    showMessage(modalMessage, 'No se pudo guardar: ' + error.message, 'error');
    return;
  }

  modalOverlay.classList.remove('modal--active');

  // Si la fecha cae en otro mes, se avisa de dónde quedó guardado
  const { first, last } = monthRange(getPeriod().year, getPeriod().month);
  if (fecha < first || fecha > last) {
    const d = new Date(fecha + 'T00:00:00');
    showMessage($('finance-message'), 'Guardado en ' + MONTH_NAMES[d.getMonth()] + ' de ' + d.getFullYear() + '. Cambia el mes en la cabecera para verlo.', 'success');
  } else {
    clearMessage($('finance-message'));
  }
  await loadFinanzas();
});

// ═══════════════ 11b. GYM TRACKER ═══════════════
// Persistencia: localStorage, en una clave propia para cada usuario ("lifestyle.gym.<id>")
const GYM_GROUPS = ['Pecho', 'Espalda', 'Pierna', 'Hombro', 'Brazo', 'Core'];
const SERIES_COUNT = 4;

// Icono de cada grupo muscular (se usa como miniatura cuando el ejercicio no tiene imagen propia)
const GROUP_STYLE = {
  Pecho:   { color: '#D08068', path: 'M4 12h16M7 8v8M17 8v8M2.5 10v4M21.5 10v4' },
  Espalda: { color: '#6B7BB5', path: 'M12 4v10M8 10l4 4 4-4M6 19h12' },
  Pierna:  { color: '#3E9C7A', path: 'M4 19h4v-4h4v-4h4V7h4' },
  Hombro:  { color: '#CBA85A', path: 'M12 19V8M8 12l4-4 4 4M5 5h14' },
  Brazo:   { color: '#9187BC', path: 'M6 18c0-6 4-10 12-10M18 8v5' },
  Core:    { color: '#7FA88F', path: 'M12 4l7 8-7 8-7-8z' }
};

function groupIcon(grupo) {
  const g = GROUP_STYLE[grupo] || GROUP_STYLE.Core;
  const svg = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'>" +
    "<rect width='24' height='24' rx='5' fill='" + g.color + "' fill-opacity='0.2'/>" +
    "<path d='" + g.path + "' fill='none' stroke='" + g.color + "' stroke-width='1.7' stroke-linecap='round' stroke-linejoin='round'/></svg>";
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
}

// Base de datos de ejercicios predefinidos
const GYM_CATALOG = [
  { id: 'press-banca', nombre: 'Press de banca', grupo: 'Pecho' },
  { id: 'press-inclinado', nombre: 'Press inclinado con mancuernas', grupo: 'Pecho' },
  { id: 'aperturas', nombre: 'Aperturas con mancuernas', grupo: 'Pecho' },
  { id: 'fondos', nombre: 'Fondos en paralelas', grupo: 'Pecho' },
  { id: 'cruces-polea', nombre: 'Cruces en polea', grupo: 'Pecho' },
  { id: 'dominadas', nombre: 'Dominadas', grupo: 'Espalda' },
  { id: 'remo-barra', nombre: 'Remo con barra', grupo: 'Espalda' },
  { id: 'jalon-pecho', nombre: 'Jalón al pecho', grupo: 'Espalda' },
  { id: 'remo-polea', nombre: 'Remo en polea baja', grupo: 'Espalda' },
  { id: 'peso-muerto', nombre: 'Peso muerto', grupo: 'Espalda' },
  { id: 'sentadilla', nombre: 'Sentadilla', grupo: 'Pierna' },
  { id: 'prensa', nombre: 'Prensa de piernas', grupo: 'Pierna' },
  { id: 'peso-muerto-rumano', nombre: 'Peso muerto rumano', grupo: 'Pierna' },
  { id: 'zancadas', nombre: 'Zancadas', grupo: 'Pierna' },
  { id: 'curl-femoral', nombre: 'Curl femoral', grupo: 'Pierna' },
  { id: 'elevacion-gemelos', nombre: 'Elevación de gemelos', grupo: 'Pierna' },
  { id: 'press-militar', nombre: 'Press militar', grupo: 'Hombro' },
  { id: 'elevaciones-laterales', nombre: 'Elevaciones laterales', grupo: 'Hombro' },
  { id: 'pajaros', nombre: 'Pájaros', grupo: 'Hombro' },
  { id: 'face-pull', nombre: 'Face pull', grupo: 'Hombro' },
  { id: 'curl-barra', nombre: 'Curl con barra', grupo: 'Brazo' },
  { id: 'curl-martillo', nombre: 'Curl martillo', grupo: 'Brazo' },
  { id: 'extension-triceps', nombre: 'Extensión de tríceps en polea', grupo: 'Brazo' },
  { id: 'press-frances', nombre: 'Press francés', grupo: 'Brazo' },
  { id: 'plancha', nombre: 'Plancha', grupo: 'Core' },
  { id: 'crunch', nombre: 'Crunch abdominal', grupo: 'Core' },
  { id: 'elevacion-piernas', nombre: 'Elevación de piernas', grupo: 'Core' },
  { id: 'rueda-abdominal', nombre: 'Rueda abdominal', grupo: 'Core' }
];

let gymDrafts = {};          // fecha → filas en edición (aún sin guardar)
let gymDirty = new Set();    // fechas con cambios sin guardar
let gymProgressEx = null;    // ejercicio elegido en "Progreso por ejercicio"

// ── Utilidades ──
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

function fmtDMY(fecha) {
  const [y, m, d] = fecha.split('-');
  return d + '/' + m + '/' + y;
}

function gymFecha() {
  const { year, month } = getPeriod();
  return dateToStr(new Date(year, month - 1, gymDay));
}

function cloneRows(rows) { return JSON.parse(JSON.stringify(rows)); }

let toastTimer = null;
function showToast(text) {
  const el = $('toast');
  el.textContent = text;
  el.classList.add('toast--visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('toast--visible'), 2600);
}

function allExercises() { return [...GYM_CATALOG, ...gymState.customExercises]; }
function getExercise(id) {
  return allExercises().find(e => e.id === id) || { id, nombre: 'Ejercicio eliminado', grupo: 'Core' };
}
function exerciseImg(ex) { return ex.img || groupIcon(ex.grupo); }

function makeThumb(ex, small) {
  const img = makeEl('img', 'thumb' + (small ? ' thumb--small' : ''));
  img.src = exerciseImg(ex);
  img.alt = ex.nombre;
  img.loading = 'lazy';
  return img;
}

// ── Guardado / carga (localStorage por usuario) ──
function gymStorageKey() { return 'lifestyle.gym.' + currentUserId; }

function saveGym() {
  try {
    localStorage.setItem(gymStorageKey(), JSON.stringify(gymState));
    return true;
  } catch (e) {
    showToast('No se pudo guardar en este navegador (almacenamiento lleno o bloqueado).');
    return false;
  }
}

function loadGym() {
  let parsed = null;
  try { parsed = JSON.parse(localStorage.getItem(gymStorageKey())); } catch (e) { parsed = null; }
  if (parsed && parsed.version === 1) {
    gymState = parsed;
  } else {
    gymState = buildSeed();
    saveGym();
  }
}

// Datos de ejemplo realistas (se generan respecto a hoy, para que la vista luzca completa)
function buildSeed() {
  const state = {
    version: 1,
    sample: true,
    customExercises: [],
    sessions: {},
    cardio: {},
    imc: { peso: 74, altura: 176, edad: 28, sexo: 'Hombre' }
  };

  // [ejercicio, kg base, incremento, repeticiones por serie]
  const routines = [
    [['press-banca', 60, 2.5, [10, 10, 8, 6]], ['press-inclinado', 22, 1, [12, 10, 10, 8]],
     ['elevaciones-laterales', 8, 0.5, [15, 12, 12, 10]], ['extension-triceps', 25, 2.5, [12, 12, 10, 10]]],
    [['dominadas', '—', 0, [8, 8, 6, 5]], ['remo-barra', 50, 2.5, [10, 10, 8, 8]],
     ['curl-barra', 25, 1.25, [12, 10, 10, 8]], ['face-pull', 20, 2.5, [15, 15, 12, 12]]],
    [['sentadilla', 80, 5, [10, 8, 8, 6]], ['prensa', 140, 10, [12, 12, 10, 10]],
     ['peso-muerto-rumano', 70, 2.5, [10, 10, 8, 8]], ['elevacion-gemelos', 60, 5, [15, 15, 12, 12]]]
  ];
  const feelings = ['up', 'flat', 'up', 'up', 'down', 'up'];
  const fmtKg = (n) => String(Math.round(n * 100) / 100);

  const today = new Date();
  const total = 15;                       // una sesión cada 2 días, de la más antigua a la más reciente
  const occurrences = [0, 0, 0];

  for (let i = total - 1; i >= 0; i--) {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (1 + i * 2));
    const fecha = dateToStr(date);
    const r = (total - 1 - i) % 3;
    const k = occurrences[r]++;

    state.sessions[fecha] = {
      rows: routines[r].map(([id, base, step, reps], idx) => {
        const feeling = feelings[(k + idx) % feelings.length];
        return {
          id: uid(),
          exerciseId: id,
          series: reps.map((rp, s) => ({
            kg: base === '—' ? '—' : fmtKg(base + k * step + s * step),
            reps: Math.max(1, rp - (feeling === 'down' ? 1 : 0))
          })),
          feeling,
          obs: feeling === 'down' ? 'Poco descanso' : (idx === 0 && k % 2 === 0 ? 'Buen ritmo' : '')
        };
      })
    };

    if (i % 3 === 0) {
      state.cardio[fecha] = [{ id: uid(), km: Math.round((4 + (i % 4) * 0.7) * 10) / 10, min: 30 + (i % 3) * 3 }];
    }
  }
  return state;
}

// ── Borradores de la sesión del día seleccionado ──
function getRows(fecha) {
  if (!gymDrafts[fecha]) {
    gymDrafts[fecha] = gymState.sessions[fecha] ? cloneRows(gymState.sessions[fecha].rows) : [];
  }
  return gymDrafts[fecha];
}

function newRow(exerciseId) {
  return {
    id: uid(),
    exerciseId,
    series: Array.from({ length: SERIES_COUNT }, () => ({ kg: '', reps: 0 })),
    feeling: 'flat',
    obs: ''
  };
}

function updateDirtyIndicator() {
  $('gym-dirty').hidden = !gymDirty.has(gymFecha());
}

function markDirty(fecha) {
  gymDirty.add(fecha);
  updateDirtyIndicator();
}

// "62,5" → "62.5", "-" → "—" (peso corporal), texto no válido → vacío
function normalizeKg(raw) {
  const t = String(raw).trim();
  if (t === '') return '';
  if (/^[-–—]+$/.test(t)) return '—';
  const n = parseFloat(t.replace(',', '.'));
  if (!isFinite(n) || n < 0) return '';
  return String(Math.round(n * 100) / 100);
}

// Resumen compacto: 60kg×10 · 65kg×10 (PC = peso corporal)
function seriesSummary(row) {
  const parts = row.series
    .filter(s => s.kg !== '' || s.reps > 0)
    .map(s => (s.kg === '—' ? 'PC' : s.kg === '' ? '?' : s.kg + 'kg') + '×' + s.reps);
  return parts.length ? parts.join(' · ') : 'Sin series registradas';
}

function sessionScore(row) {
  return row.series.reduce((sum, s) => sum + (s.kg === '—' ? 1 : (parseFloat(s.kg) || 0)) * s.reps, 0);
}

function previousRow(exerciseId, fecha) {
  const dates = Object.keys(gymState.sessions).filter(d => d < fecha).sort().reverse();
  for (const d of dates) {
    const found = gymState.sessions[d].rows.find(r => r.exerciseId === exerciseId);
    if (found) return found;
  }
  return null;
}

// Estado que se muestra junto a cada ejercicio
function statusFor(row, fecha) {
  if (row.feeling === 'up') {
    const prev = previousRow(row.exerciseId, fecha);
    const better = prev && sessionScore(row) > sessionScore(prev);
    return { arrow: '↑', cls: 'feeling--up', label: better ? 'Excelente' : 'Sólido' };
  }
  if (row.feeling === 'down') return { arrow: '↓', cls: 'feeling--down', label: 'Fatiga' };
  return { arrow: '—', cls: 'feeling--flat', label: 'Estable' };
}

// ── Pintar todo ──
function renderGym() {
  if (!gymState) return;
  $('gym-clear-sample').hidden = !gymState.sample;
  renderGymDays();
  renderGymPlanning();
  renderGymHistory();
  renderGymCardio();
  renderGymCardioList();
  renderGymImc();
  renderGymProgress();
}

// Al cambiar de día solo se repinta lo que depende del día
function renderGymDay() {
  renderGymDays();
  renderGymPlanning();
  renderGymHistory();
  renderGymCardioList();
}

function renderGymDays() {
  const { year, month } = getPeriod();
  const { days } = monthRange(year, month);
  const today = todayStr();
  const wrap = $('gym-days');
  wrap.innerHTML = '';

  for (let d = 1; d <= days; d++) {
    const fecha = dateToStr(new Date(year, month - 1, d));
    const session = gymState.sessions[fecha];
    let cls = 'daybar__btn';
    if (d === gymDay) cls += ' daybar__btn--active';
    if (session && session.rows.length > 0) cls += ' daybar__btn--has';
    if (fecha === today) cls += ' daybar__btn--today';

    const btn = makeEl('button', cls, String(d));
    btn.type = 'button';
    btn.title = fmtDMY(fecha);
    btn.addEventListener('click', () => { gymDay = d; renderGymDay(); });
    wrap.appendChild(btn);
  }
}

// Tabla de planificación del día seleccionado
function renderGymPlanning() {
  const fecha = gymFecha();
  const rows = getRows(fecha);
  const table = $('gym-table');
  table.innerHTML = '';

  const thead = makeEl('thead');
  const headRow = makeEl('tr');
  headRow.appendChild(makeEl('th', '', ''));
  ['GRUPO', 'EJERCICIO'].forEach(t => headRow.appendChild(makeEl('th', '', t)));
  for (let s = 1; s <= SERIES_COUNT; s++) {
    const th = makeEl('th', '', 'SERIE ' + s);
    th.appendChild(makeEl('span', 'gym-table__sub', '(Kg / Reps)'));
    headRow.appendChild(th);
  }
  ['FEELING', 'OBSERVACIÓN'].forEach(t => headRow.appendChild(makeEl('th', '', t)));
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = makeEl('tbody');

  if (rows.length === 0) {
    const tr = makeEl('tr');
    const td = makeEl('td', 'gym-table__empty', 'Sesión vacía para el ' + fmtDMY(fecha) + ': añade ejercicios para planificarla.');
    td.colSpan = 4 + SERIES_COUNT + 1;
    tr.appendChild(td);
    tbody.appendChild(tr);
  }

  rows.forEach(row => {
    const ex = getExercise(row.exerciseId);
    const tr = makeEl('tr');

    // Eliminar
    const tdRemove = makeEl('td');
    const remove = makeEl('button', 'gym-table__remove', '✕');
    remove.type = 'button';
    remove.title = 'Quitar ejercicio de la sesión';
    remove.setAttribute('aria-label', 'Quitar ejercicio de la sesión');
    remove.addEventListener('click', () => {
      gymDrafts[fecha] = getRows(fecha).filter(r => r.id !== row.id);
      markDirty(fecha);
      renderGymPlanning();
    });
    tdRemove.appendChild(remove);
    tr.appendChild(tdRemove);

    // Grupo y ejercicio
    const tdGroup = makeEl('td');
    tdGroup.appendChild(makeEl('span', 'group-tag', ex.grupo));
    tr.appendChild(tdGroup);

    const tdEx = makeEl('td', 'gym-table__left');
    const exBox = makeEl('section', 'gym-ex');
    exBox.appendChild(makeThumb(ex, true));
    exBox.appendChild(makeEl('span', '', ex.nombre));
    tdEx.appendChild(exBox);
    tr.appendChild(tdEx);

    // Series: peso (arriba) y repeticiones con - / + (abajo)
    row.series.forEach((serie, idx) => {
      const td = makeEl('td');
      const box = makeEl('section', 'serie');

      const kg = makeEl('input', 'serie__kg');
      kg.type = 'text';
      kg.inputMode = 'decimal';
      kg.placeholder = 'Kg';
      kg.value = serie.kg;
      kg.setAttribute('aria-label', 'Peso en kg de la serie ' + (idx + 1));
      kg.addEventListener('change', () => {
        serie.kg = normalizeKg(kg.value);
        kg.value = serie.kg;
        markDirty(fecha);
      });

      const stepper = makeEl('section', 'stepper');
      const minus = makeEl('button', 'stepper__btn', '−');
      const value = makeEl('span', 'stepper__value', String(serie.reps));
      const plus = makeEl('button', 'stepper__btn', '+');
      minus.type = 'button';
      plus.type = 'button';
      minus.setAttribute('aria-label', 'Menos repeticiones');
      plus.setAttribute('aria-label', 'Más repeticiones');
      minus.addEventListener('click', () => {
        serie.reps = Math.max(0, serie.reps - 1);
        value.textContent = String(serie.reps);
        markDirty(fecha);
      });
      plus.addEventListener('click', () => {
        serie.reps += 1;
        value.textContent = String(serie.reps);
        markDirty(fecha);
      });
      stepper.append(minus, value, plus);

      box.append(kg, stepper);
      td.appendChild(box);
      tr.appendChild(td);
    });

    // Feeling
    const tdFeel = makeEl('td');
    const select = makeEl('select', 'feeling-select feeling-select--' + row.feeling);
    select.setAttribute('aria-label', 'Feeling del ejercicio');
    [['up', '↑'], ['flat', '—'], ['down', '↓']].forEach(([val, text]) => {
      const opt = makeEl('option', '', text);
      opt.value = val;
      select.appendChild(opt);
    });
    select.value = row.feeling;
    select.title = 'Verde: buen rendimiento · Gris: neutro · Rojo: fatiga';
    select.addEventListener('change', () => {
      row.feeling = select.value;
      select.className = 'feeling-select feeling-select--' + row.feeling;
      markDirty(fecha);
    });
    tdFeel.appendChild(select);
    tr.appendChild(tdFeel);

    // Observación
    const tdObs = makeEl('td');
    const obs = makeEl('input', 'gym-obs');
    obs.type = 'text';
    obs.maxLength = 60;
    obs.placeholder = 'Nota breve';
    obs.value = row.obs;
    obs.setAttribute('aria-label', 'Observación');
    obs.addEventListener('input', () => { row.obs = obs.value; markDirty(fecha); });
    tdObs.appendChild(obs);
    tr.appendChild(tdObs);

    tbody.appendChild(tr);
  });

  table.appendChild(tbody);
  updateDirtyIndicator();
}

// Guardar la sesión del día
$('gym-save-btn').addEventListener('click', () => {
  const fecha = gymFecha();
  const rows = getRows(fecha);

  if (rows.length === 0) {
    if (!gymState.sessions[fecha]) {
      showToast('Añade al menos un ejercicio antes de guardar.');
      return;
    }
    delete gymState.sessions[fecha];   // la sesión se vació: se elimina ese día
  } else {
    gymState.sessions[fecha] = { rows: cloneRows(rows) };
  }

  gymDirty.delete(fecha);
  if (saveGym()) showToast(rows.length === 0 ? 'Sesión eliminada ✓' : 'Sesión del ' + fmtDMY(fecha) + ' guardada ✓');
  renderGymDays();
  renderGymHistory();
  renderGymProgress();
  updateDirtyIndicator();
});

// ── Historial de ejercicios (columna derecha) ──
function renderGymHistory() {
  const fecha = gymFecha();
  const saved = gymState.sessions[fecha];
  const list = $('gym-history');
  const chips = $('gym-groups');
  list.innerHTML = '';
  chips.innerHTML = '';

  let items = [];   // { fecha, row }
  if (saved && saved.rows.length > 0) {
    items = saved.rows.map(row => ({ fecha, row }));
  } else {
    // Sin sesión guardada ese día: últimos ejercicios registrados del mes mostrado
    const { year, month } = getPeriod();
    const { first, last } = monthRange(year, month);
    const seen = new Set();
    Object.keys(gymState.sessions)
      .filter(d => d >= first && d <= last)
      .sort().reverse()
      .forEach(d => {
        gymState.sessions[d].rows.forEach(row => {
          if (!seen.has(row.exerciseId) && items.length < 12) {
            seen.add(row.exerciseId);
            items.push({ fecha: d, row });
          }
        });
      });
  }

  if (items.length === 0) {
    list.appendChild(makeEl('p', 'empty-note', 'Todavía no hay entrenamientos guardados en este mes.'));
    return;
  }

  // Distribución muscular: nº de ejercicios por grupo
  const counts = {};
  items.forEach(({ row }) => {
    const g = getExercise(row.exerciseId).grupo;
    counts[g] = (counts[g] || 0) + 1;
  });
  GYM_GROUPS.filter(g => counts[g]).forEach(g => chips.appendChild(makeEl('span', 'chip', g + ' · ' + counts[g])));

  items.forEach(({ fecha: itemDate, row }) => {
    const ex = getExercise(row.exerciseId);
    const status = statusFor(row, itemDate);

    const card = makeEl('section', 'history__item');
    const main = makeEl('section', 'history__main');
    main.appendChild(makeEl('span', 'history__name', ex.nombre));
    main.appendChild(makeEl('span', 'history__meta', 'Última sesión: ' + fmtDMY(itemDate)));
    main.appendChild(makeEl('span', 'history__series', seriesSummary(row)));
    main.appendChild(makeEl('span', 'history__status ' + status.cls, status.arrow + ' ' + status.label));
    card.append(main, makeThumb(ex, false));
    list.appendChild(card);
  });
}

// ── Ventana para elegir / crear ejercicios ──
const gymModal = $('gym-modal');

function renderPicker() {
  const group = $('gym-ex-group').value;
  const list = $('gym-ex-list');
  list.innerHTML = '';

  allExercises()
    .filter(e => group === 'Todos' || e.grupo === group)
    .forEach(ex => {
      const btn = makeEl('button', 'picker__item');
      btn.type = 'button';
      btn.append(makeThumb(ex, true), makeEl('span', 'picker__name', ex.nombre), makeEl('span', 'group-tag', ex.grupo));
      btn.addEventListener('click', () => addExerciseToDay(ex.id));
      list.appendChild(btn);
    });
}

function closeGymModal() { gymModal.classList.remove('modal--active'); }

$('gym-add-btn').addEventListener('click', () => {
  $('gym-new-form').reset();
  clearMessage($('gym-modal-message'));
  renderPicker();
  gymModal.classList.add('modal--active');
});
$('gym-modal-close').addEventListener('click', closeGymModal);
gymModal.addEventListener('click', (e) => { if (e.target === gymModal) closeGymModal(); });
$('gym-ex-group').addEventListener('change', renderPicker);

function addExerciseToDay(exerciseId) {
  const fecha = gymFecha();
  const rows = getRows(fecha);
  if (rows.some(r => r.exerciseId === exerciseId)) {
    showMessage($('gym-modal-message'), 'Ese ejercicio ya está en la sesión de este día.', 'error');
    return;
  }
  rows.push(newRow(exerciseId));
  markDirty(fecha);
  closeGymModal();
  renderGymPlanning();
}

// Reduce la imagen a una miniatura cuadrada (para que quepa en localStorage)
function resizeImageToDataURL(file, size) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const side = Math.min(img.width, img.height);
      canvas.getContext('2d').drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/jpeg', 0.8));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Imagen no válida')); };
    img.src = url;
  });
}

$('gym-new-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = $('gym-modal-message');
  clearMessage(msg);

  const nombre = $('gym-new-name').value.trim();
  const grupo = $('gym-new-group').value;
  if (!nombre) return;
  if (allExercises().some(x => x.nombre.toLowerCase() === nombre.toLowerCase())) {
    showMessage(msg, 'Ya existe un ejercicio con ese nombre.', 'error');
    return;
  }

  const ex = { id: 'custom-' + uid(), nombre, grupo };
  const file = $('gym-new-image').files[0];
  if (file) {
    try {
      ex.img = await resizeImageToDataURL(file, 128);
    } catch (err) {
      showMessage(msg, 'No se pudo leer la imagen. Prueba con otra o créalo sin imagen.', 'error');
      return;
    }
  }

  gymState.customExercises.push(ex);
  if (!saveGym()) { gymState.customExercises.pop(); return; }
  renderGymProgress();
  addExerciseToDay(ex.id);
  showToast('Ejercicio "' + nombre + '" creado ✓');
});

// ── Cardio ──
function cardioSpeed(entries) {
  if (!entries || entries.length === 0) return null;
  const km = entries.reduce((sum, e) => sum + e.km, 0);
  const min = entries.reduce((sum, e) => sum + e.min, 0);
  return min > 0 ? km / (min / 60) : null;   // km/h = km / (min / 60)
}

const cardioLabelsPlugin = {
  id: 'cardioLabels',
  afterDatasetsDraw(chart) {
    const ctx = chart.ctx;
    ctx.save();
    ctx.font = '600 11px Inter, sans-serif';
    ctx.fillStyle = cssVar('--chart-legend');
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    chart.getDatasetMeta(0).data.forEach((point, i) => {
      const v = chart.data.datasets[0].data[i];
      if (v === null || v === undefined) return;
      ctx.fillText(v.toFixed(1), point.x, point.y - 8);
    });
    ctx.restore();
  }
};

function renderGymCardio() {
  const { year, month } = getPeriod();
  const { days } = monthRange(year, month);
  const labels = [];
  const data = [];
  for (let d = 1; d <= days; d++) {
    labels.push(String(d));
    data.push(cardioSpeed(gymState.cardio[dateToStr(new Date(year, month - 1, d))]));
  }

  const color = sectionColor('gym', '--section');
  const chartText = cssVar('--chart-text');
  const maxValue = Math.max(0, ...data.filter(v => v !== null));
  const yMax = Math.max(14, Math.ceil(maxValue + 2));

  if (chartCardio) chartCardio.destroy();
  chartCardio = new Chart($('chart-cardio'), {
    type: 'line',
    data: {
      labels,
      datasets: [{
        label: 'Velocidad media (km/h)',
        data,
        borderColor: color,
        pointBackgroundColor: color,
        pointRadius: 4,
        tension: 0.4,
        spanGaps: true,
        fill: true,
        // Área degradada suave bajo la línea
        backgroundColor: (context) => {
          const { chart } = context;
          if (!chart.chartArea) return color + '22';
          const g = chart.ctx.createLinearGradient(0, chart.chartArea.top, 0, chart.chartArea.bottom);
          g.addColorStop(0, color + '66');
          g.addColorStop(1, color + '05');
          return g;
        }
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      layout: { padding: { top: 24, right: 8 } },
      scales: {
        y: {
          min: 0,
          max: yMax,
          title: { display: true, text: 'km/h', color: chartText },
          ticks: { color: chartText },
          grid: { color: cssVar('--chart-grid') }
        },
        x: { ticks: { color: chartText }, grid: { display: false } }
      },
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { label: ctx => ctx.parsed.y.toFixed(1) + ' km/h' } }
      }
    },
    plugins: [cardioLabelsPlugin]
  });
}

// Registros cardio del día seleccionado (con opción de borrarlos)
function renderGymCardioList() {
  const fecha = gymFecha();
  const entries = gymState.cardio[fecha] || [];
  const list = $('cardio-day-list');
  list.innerHTML = '';

  if (entries.length === 0) {
    list.appendChild(makeEl('p', 'empty-note', 'Sin cardio registrado el ' + fmtDMY(fecha) + '. Se añadirá a este día.'));
    return;
  }

  entries.forEach(entry => {
    const row = makeEl('section', 'cardio-item');
    const remove = makeEl('button', 'check-row__remove', '✕');
    remove.type = 'button';
    remove.title = 'Eliminar registro';
    remove.setAttribute('aria-label', 'Eliminar registro de cardio');
    remove.addEventListener('click', () => {
      gymState.cardio[fecha] = entries.filter(x => x.id !== entry.id);
      if (gymState.cardio[fecha].length === 0) delete gymState.cardio[fecha];
      saveGym();
      renderGymCardio();
      renderGymCardioList();
    });
    const speed = (entry.km / (entry.min / 60)).toFixed(1);
    row.append(
      remove,
      makeEl('span', '', fmtDMY(fecha) + ' · ' + entry.km + ' km en ' + entry.min + ' min →'),
      makeEl('span', 'cardio-item__speed', speed + ' km/h')
    );
    list.appendChild(row);
  });
}

$('cardio-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const msg = $('cardio-message');
  clearMessage(msg);

  const km = parseFloat($('cardio-km').value);
  const min = parseFloat($('cardio-min').value);
  if (!(km > 0) || !(min > 0)) {
    showMessage(msg, 'Escribe una distancia y un tiempo mayores que 0.', 'error');
    return;
  }

  const fecha = gymFecha();
  if (!gymState.cardio[fecha]) gymState.cardio[fecha] = [];
  gymState.cardio[fecha].push({ id: uid(), km, min });
  saveGym();

  e.target.reset();
  renderGymCardio();
  renderGymCardioList();
  showToast('Cardio añadido: ' + (km / (min / 60)).toFixed(1) + ' km/h');
});

// ── IMC y métricas corporales ──
function computeImc({ peso, altura, edad, sexo }) {
  const h = altura / 100;
  const imc = peso / (h * h);
  const man = sexo === 'Hombre';
  return {
    imc,
    pesoMin: 18.5 * h * h,
    pesoMax: 24.9 * h * h,
    tmb: 10 * peso + 6.25 * altura - 5 * edad + (man ? 5 : -161),                // Mifflin-St Jeor
    grasa: 1.2 * imc + 0.23 * edad - 10.8 * (man ? 1 : 0) - 5.4                    // Deurenberg
  };
}

function imcCategory(imc) {
  if (imc < 18.5) return { label: 'Bajo peso', cls: 'badge--low' };
  if (imc < 25) return { label: 'Peso Normal', cls: 'badge--ok' };
  if (imc < 30) return { label: 'Sobrepeso', cls: 'badge--high' };
  return { label: 'Obesidad', cls: 'badge--high' };
}

function renderGymImc() {
  const data = gymState.imc;
  const badge = $('imc-badge');
  const marker = $('imc-marker');

  if (!data) {
    ['imc-value', 'imc-ideal', 'imc-tmb', 'imc-grasa'].forEach(id => { $(id).textContent = '–'; });
    badge.textContent = 'Sin calcular';
    badge.className = 'badge';
    marker.hidden = true;
    return;
  }

  $('imc-peso').value = data.peso;
  $('imc-altura').value = data.altura;
  $('imc-edad').value = data.edad;
  $('imc-sexo').value = data.sexo;

  const r = computeImc(data);
  const cat = imcCategory(r.imc);

  $('imc-value').textContent = r.imc.toFixed(1);
  $('imc-ideal').textContent = r.pesoMin.toFixed(1) + ' – ' + r.pesoMax.toFixed(1) + ' kg';
  $('imc-tmb').textContent = Math.round(r.tmb).toLocaleString('es-MX') + ' kcal/día';
  $('imc-grasa').textContent = Math.max(0, r.grasa).toFixed(1) + '%';
  badge.textContent = cat.label;
  badge.className = 'badge ' + cat.cls;

  // Posición del marcador sobre la escala 15 – 35
  const pct = Math.min(100, Math.max(0, ((r.imc - 15) / 20) * 100));
  marker.style.left = pct + '%';
  marker.hidden = false;
}

$('imc-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const msg = $('imc-message');
  clearMessage(msg);

  const data = {
    peso: parseFloat($('imc-peso').value),
    altura: parseFloat($('imc-altura').value),
    edad: parseFloat($('imc-edad').value),
    sexo: $('imc-sexo').value
  };

  if (!(data.peso >= 20 && data.peso <= 400) || !(data.altura >= 100 && data.altura <= 250) || !(data.edad >= 10 && data.edad <= 100)) {
    showMessage(msg, 'Revisa los datos: peso 20–400 kg, altura 100–250 cm y edad 10–100.', 'error');
    return;
  }

  gymState.imc = data;
  saveGym();
  renderGymImc();
  showToast('IMC calculado ✓');
});

// ── Progreso por ejercicio ──
function formatSeriesCell(serie) {
  if (!serie || (serie.kg === '' && serie.reps === 0)) return '—';
  return (serie.kg === '—' ? 'PC' : serie.kg === '' ? '?' : serie.kg) + ' × ' + serie.reps;
}

function renderGymProgress() {
  const select = $('gym-progress-ex');
  select.innerHTML = '';
  GYM_GROUPS.forEach(group => {
    const list = allExercises().filter(e => e.grupo === group);
    if (list.length === 0) return;
    const og = document.createElement('optgroup');
    og.label = group;
    list.forEach(ex => {
      const opt = makeEl('option', '', ex.nombre);
      opt.value = ex.id;
      og.appendChild(opt);
    });
    select.appendChild(og);
  });

  // Por defecto: el primer ejercicio que ya tenga sesiones guardadas
  if (!gymProgressEx || !allExercises().some(e => e.id === gymProgressEx)) {
    const used = allExercises().find(e =>
      Object.values(gymState.sessions).some(s => s.rows.some(r => r.exerciseId === e.id)));
    gymProgressEx = (used || allExercises()[0]).id;
  }
  select.value = gymProgressEx;

  // Las 5 sesiones más recientes de ese ejercicio
  const records = [];
  Object.keys(gymState.sessions).sort().reverse().forEach(fecha => {
    const row = gymState.sessions[fecha].rows.find(r => r.exerciseId === gymProgressEx);
    if (row) records.push({ fecha, row });
  });
  const recent = records.slice(0, 5);

  const table = $('gym-progress-table');
  table.innerHTML = '';

  const thead = makeEl('thead');
  const headRow = makeEl('tr');
  ['Fecha', 'Serie 1', 'Serie 2', 'Serie 3', 'Serie 4', 'Estado / Observación'].forEach(t => headRow.appendChild(makeEl('th', '', t)));
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = makeEl('tbody');
  if (recent.length === 0) {
    const tr = makeEl('tr');
    const td = makeEl('td', 'gym-table__empty', 'Aún no hay sesiones guardadas de este ejercicio.');
    td.colSpan = 6;
    tr.appendChild(td);
    tbody.appendChild(tr);
  }

  recent.forEach(({ fecha, row }) => {
    const status = statusFor(row, fecha);
    const tr = makeEl('tr');
    tr.appendChild(makeEl('td', '', fmtDMY(fecha)));
    for (let i = 0; i < SERIES_COUNT; i++) tr.appendChild(makeEl('td', '', formatSeriesCell(row.series[i])));

    const tdState = makeEl('td', 'gym-table__left');
    tdState.appendChild(makeEl('span', status.cls, status.arrow + ' ' + status.label));
    if (row.obs) tdState.appendChild(makeEl('span', 'history__meta', ' · ' + row.obs));
    tr.appendChild(tdState);
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);
}

$('gym-progress-ex').addEventListener('change', () => {
  gymProgressEx = $('gym-progress-ex').value;
  renderGymProgress();
});

// ── Datos de ejemplo ──
$('gym-clear-sample').addEventListener('click', () => {
  if (!confirm('Se borrarán todos los registros del Gym tracker (los de ejemplo y los que hayas añadido). Tus ejercicios creados se conservan. ¿Continuar?')) return;
  gymState = { version: 1, sample: false, customExercises: gymState.customExercises, sessions: {}, cardio: {}, imc: null };
  gymDrafts = {};
  gymDirty = new Set();
  saveGym();
  renderGym();
  showToast('Datos de ejemplo borrados');
});

// ── Arranque y cambio de mes/año ──
function initGym() {
  gymDrafts = {};
  gymDirty = new Set();
  gymProgressEx = null;
  loadGym();
  const { year, month } = getPeriod();
  gymDay = defaultActiveDay(year, month);
  renderGym();
}

function onGymPeriodChange() {
  if (!gymState) return;
  const { year, month } = getPeriod();
  gymDay = defaultActiveDay(year, month);
  renderGym();
}

// ═══════════════ 12. CALENDARIO ═══════════════
let calDate = new Date();
calDate.setDate(1);

$('cal-prev').addEventListener('click', () => { calDate.setMonth(calDate.getMonth() - 1); renderCalendar(); });
$('cal-next').addEventListener('click', () => { calDate.setMonth(calDate.getMonth() + 1); renderCalendar(); });

async function renderCalendar() {
  if (!currentUserId) return;

  const year = calDate.getFullYear();
  const month = calDate.getMonth();
  $('cal-title').textContent = calDate.toLocaleDateString('es-ES', { month: 'long', year: 'numeric' });

  const first = dateToStr(new Date(year, month, 1));
  const last = dateToStr(new Date(year, month + 1, 0));

  const { data: habitData } = await client
    .from('habit_logs')
    .select('fecha')
    .eq('user_id', currentUserId)
    .eq('hecho', true)
    .gte('fecha', first)
    .lte('fecha', last);

  const { data: moneyData } = await client
    .from('accounting_entries')
    .select('fecha')
    .eq('user_id', currentUserId)
    .gte('fecha', first)
    .lte('fecha', last);

  const habitDays = new Set((habitData || []).map(r => r.fecha));
  const moneyDays = new Set((moneyData || []).map(r => r.fecha));

  const grid = $('cal-grid');
  grid.innerHTML = '';

  ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'].forEach(d => {
    grid.appendChild(makeEl('span', 'calendar__weekday', d));
  });

  // La semana empieza en lunes
  const offset = (new Date(year, month, 1).getDay() + 6) % 7;
  for (let i = 0; i < offset; i++) grid.appendChild(makeEl('span', 'calendar__day calendar__day--blank'));

  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const today = todayStr();

  for (let day = 1; day <= daysInMonth; day++) {
    const str = dateToStr(new Date(year, month, day));
    let cls = 'calendar__day';
    if (str === today) cls += ' calendar__day--today';
    if (habitDays.has(str)) cls += ' calendar__day--habit';
    if (moneyDays.has(str)) cls += ' calendar__day--money';
    grid.appendChild(makeEl('span', cls, String(day)));
  }
}

// ═══════════════ 13. ARRANQUE: ¿YA HAY SESIÓN ABIERTA? ═══════════════
client.auth.getSession().then(({ data }) => {
  if (data.session) enterApp(data.session.user);
});
