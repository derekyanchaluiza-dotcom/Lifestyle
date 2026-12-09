// ═══════════════ 1. CONFIGURACIÓN DE SUPABASE ═══════════════
const SUPABASE_URL = "https://rbtpoimqjkvqjavyhraq.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_fMl9t_40foHczMLT2yS2QA_mpKbIPkG";

const { createClient } = supabase;
const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

let currentUserId = null;

// Gráficos (se guardan para poder destruirlos y redibujarlos)
let chartMensual = null;
let chartClase = null;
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
  return n.toLocaleString('es-MX', { style: 'currency', currency: 'MXN', maximumFractionDigits: 2 });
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
    loadFinanzas();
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
  [chartMensual, chartClase].forEach(c => { if (c) c.resize(); });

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
  loadHabitos();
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
const modalOverlay = $('modal-overlay');
const modalForm = $('modal-form');
const modalClase = $('modal-clase');
const modalSubclase = $('modal-subclase');
const modalMessage = $('modal-message');

$('open-modal-btn').addEventListener('click', () => {
  modalForm.reset();
  modalSubclase.innerHTML = '<option value="" disabled selected>Selecciona una clase primero</option>';
  clearMessage(modalMessage);
  modalOverlay.classList.add('modal--active');
});

$('close-modal-btn').addEventListener('click', () => modalOverlay.classList.remove('modal--active'));
modalOverlay.addEventListener('click', (e) => {
  if (e.target === modalOverlay) modalOverlay.classList.remove('modal--active');
});

// Las subclases dependen de la clase elegida
modalClase.addEventListener('change', () => {
  modalSubclase.innerHTML = '<option value="" disabled selected>Selecciona una subclase</option>';
  (SUBCLASES[modalClase.value] || []).forEach(s => {
    const opt = makeEl('option', '', s);
    opt.value = s;
    modalSubclase.appendChild(opt);
  });
});

// Guardar movimiento (con imagen opcional)
modalForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = modalForm.querySelector('button[type="submit"]');
  btn.disabled = true;
  clearMessage(modalMessage);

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

  const { error } = await client.from('accounting_entries').insert({
    user_id: currentUserId,
    clase: modalClase.value,
    subclase: modalSubclase.value,
    cantidad: parseFloat($('modal-cantidad').value),
    comentario: $('modal-comentario').value.trim() || null,
    imagen_url: imagenPath
  });

  btn.disabled = false;
  if (error) {
    showMessage(modalMessage, 'No se pudo guardar: ' + error.message, 'error');
    return;
  }

  modalOverlay.classList.remove('modal--active');
  await loadFinanzas();
});

async function loadFinanzas() {
  const { data: entries } = await client
    .from('accounting_entries')
    .select('id, fecha, clase, subclase, cantidad, comentario, imagen_url')
    .eq('user_id', currentUserId)
    .order('fecha', { ascending: false })
    .order('created_at', { ascending: false });

  const rows = entries || [];

  // Totales por clase
  const totales = { Ahorros: 0, Gastos: 0, Ingresos: 0, Prestamos: 0 };
  rows.forEach(r => { totales[r.clase] = (totales[r.clase] || 0) + Number(r.cantidad); });

  setText(['stat-ahorros', 'dash-ahorros'], formatMoney(totales.Ahorros));
  setText(['stat-gastos', 'dash-gastos'], formatMoney(totales.Gastos));
  setText(['stat-ingresos', 'dash-ingresos'], formatMoney(totales.Ingresos));
  setText(['stat-prestamos', 'dash-prestamos'], formatMoney(totales.Prestamos));

  if (chartClase) chartClase.destroy();
  const finColor = sectionColor('finanzas', '--section');
  const finColor2 = sectionColor('finanzas', '--section-2');

  chartClase = new Chart($('chart-clase'), {
    type: 'line',
    data: {
      labels: ['Ahorros', 'Gastos', 'Ingresos', 'Prestamos'],
      datasets: [{
        label: 'Total',
        data: [totales.Ahorros, totales.Gastos, totales.Ingresos, totales.Prestamos],
        borderColor: finColor,
        backgroundColor: finColor + '26',
        pointBackgroundColor: finColor2,
        pointBorderColor: finColor,
        pointRadius: 5,
        tension: 0.25,
        fill: true
      }]
    },
    options: {
      scales: {
        y: { ticks: { color: cssVar('--chart-text') }, grid: { color: cssVar('--chart-grid') } },
        x: { ticks: { color: cssVar('--chart-text') }, grid: { display: false } }
      },
      plugins: { legend: { display: false } }
    }
  });

  // Lista de movimientos recientes
  const list = $('movimientos-list');
  list.innerHTML = '';

  if (rows.length === 0) {
    list.appendChild(makeEl('p', 'empty-note', 'Todavía no hay movimientos registrados.'));
    return;
  }

  rows.slice(0, 15).forEach(r => {
    const row = makeEl('section', 'movement');

    const main = makeEl('section', 'movement__main');
    main.appendChild(makeEl('span', 'movement__cat', r.clase + ' — ' + r.subclase));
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
    side.appendChild(makeEl('span', 'movement__amount', formatMoney(Number(r.cantidad))));

    row.append(main, side);
    list.appendChild(row);
  });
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
