// ═══════════════ 1. CONFIGURACIÓN DE SUPABASE ═══════════════
const SUPABASE_URL = "https://rbtpoimqjkvqjavyhraq.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_fMl9t_40foHczMLT2yS2QA_mpKbIPkG";

const { createClient } = supabase;
const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// Cualquier escritura (insert / update / upsert / delete) pasa por track(): alimenta el indicador "Guardando… / Sincronizado"
(function trackWrites() {
  try {
    const proto = Object.getPrototypeOf(client.from('_'));
    ['insert', 'update', 'upsert', 'delete'].forEach(method => {
      const original = proto[method];
      if (typeof original !== 'function') return;
      proto[method] = function () {
        const builder = original.apply(this, arguments);
        const originalThen = builder.then;
        builder.then = function (onFulfilled, onRejected) {
          return track(originalThen.call(builder)).then(onFulfilled, onRejected);
        };
        return builder;
      };
    });
  } catch (e) { /* sin indicador de guardado: la app sigue funcionando igual */ }
})();

let currentUserId = null;
let settings = null;          // fila de user_settings (nube + caché)
let wishlist = [];            // cesta de productos
let syncPending = 0;          // escrituras en curso
let syncLastFailed = false;   // la última operación terminó con error

// Gráficos (se guardan para poder destruirlos y redibujarlos)
let chartMensual = null;
let chartDonut = null;
let chartBars = null;
let financeData = { year: 0, month: 0, rows: [] };   // movimientos del mes mostrado
let chartCardio = null;
let gymState = null;   // datos del gym del usuario (localStorage)
let gymDay = 1;        // día del mes seleccionado en el Gym tracker
let lastModel = null;   // último cálculo mensual (para redibujar el gráfico al cambiar de tema)
let chartDashDonut = null;
let chartDashMonth = null;
let finSubtypes = null;   // subtipos de finanzas del usuario (localStorage)
let eventosDia = {};      // eventos de un día concreto (localStorage)
let eventosAnuales = {};  // eventos que se repiten cada año, por MM-DD (localStorage)
let horarioSemanal = {};  // actividades del horario, por fecha (localStorage)
let dashTimer = null;     // refresca el calendario de hoy cada minuto
let calSelected = null;   // día seleccionado en el calendario
let calMarks = { habitDays: new Set(), moneyDays: new Set() };
let dashToday = { hab: 0, obj: 0, calif: 0 };   // métricas de hoy para el Dashboard

// Datos fijos del proyecto
const SUBCLASES = {
  Ahorros: ['Prestamos', 'Sobrante'],
  Gastos: ['Despensa', 'Gustos', 'Compras', 'Servicios', 'Transporte', 'Restaurantes'],
  Ingresos: ['Transferencia', 'Otros'],
  Prestamos: ['Banco', 'Otros']
};


// Claves de traducción del nombre de cada sección (indicador de ubicación de la cabecera)
const SECTION_KEYS = {
  dashboard: 'nav.dashboard',
  habitos: 'nav.habitos',
  finanzas: 'nav.finanzas',
  gym: 'nav.gym',
  calendario: 'nav.calendario',
  info: 'nav.info',
  cesta: 'nav.cesta'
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

// Nombre traducido de un subtipo de finanzas, grupo muscular o ejercicio (los datos propios se muestran tal cual)
function subLabel(name) { return tr('sub', name); }
function grpLabel(group) { return tr('grp', group); }
function exLabel(ex) {
  if (ex.id && ex.id.indexOf('custom-') !== 0) {
    const name = tr('ex', ex.id);
    return name !== ex.id ? name : ex.nombre;
  }
  return ex.nombre;   // ejercicio creado por el usuario: se muestra tal cual
}
// Nombre de mes en minúsculas solo para español (en inglés se escribe con mayúscula)
function monthLower(index) { return getLang() === 'en' ? MONTH_NAMES[index] : MONTH_NAMES[index].toLowerCase(); }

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

function applyTheme(theme, redraw, persist) {
  document.documentElement.setAttribute('data-theme', theme);
  try { localStorage.setItem('theme', theme); } catch (e) { /* sin almacenamiento: no pasa nada */ }

  document.querySelectorAll('[data-theme-value]').forEach(b => {
    b.classList.toggle('theme-switch__btn--active', b.dataset.themeValue === theme);
  });

  Chart.defaults.color = cssVar('--chart-text');

  // Las gráficas ya dibujadas guardan sus colores: hay que redibujarlas
  if (redraw && currentUserId) {
    if (lastModel) { renderMonthChart(lastModel); renderDashMonthChart(lastModel); }
    if (financeData.year) renderFinanzas();
    if (gymState) renderGymCardio();
  }

  if (persist && currentUserId && settings && settings.theme !== theme) saveSettings({ theme });
}

// Selector de la pestaña Información (Oscuro / Claro)
document.querySelectorAll('[data-theme-value]').forEach(btn => {
  btn.addEventListener('click', () => applyTheme(btn.dataset.themeValue, true, true));
});

// Interruptor rápido (cabecera y pantalla de acceso): alterna entre oscuro y claro
document.querySelectorAll('[data-theme-toggle]').forEach(btn => {
  btn.addEventListener('click', () => {
    applyTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark', true, true);
  });
});

// Tema oscuro por defecto; solo se usa el claro si el usuario lo eligió
let savedTheme = 'dark';
try { savedTheme = localStorage.getItem('theme') === 'light' ? 'light' : 'dark'; } catch (e) {}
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
    showMessage(msg, t('msg.signup_ok'), 'success');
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
    showMessage(msg, t('msg.reset_sent'), 'success');
  }
});

// Cerrar sesión
$('logout-btn').addEventListener('click', async () => {
  await client.auth.signOut();
  leaveApp();
});

// Limpia el estado en memoria y la caché local del usuario y vuelve a la pantalla de acceso
function leaveApp() {
  if (!currentUserId && appView.hidden) return;
  if (currentUserId) {
    try { ['settings', 'gym', 'calendar', 'wishlist'].forEach(n => localStorage.removeItem(cacheKey(n))); } catch (e) { /* nada que limpiar */ }
  }
  currentUserId = null;
  settings = null;
  wishlist = [];
  gymState = null;
  gymDrafts = {};
  gymDirty = new Set();
  finSubtypes = null;
  eventosDia = {};
  eventosAnuales = {};
  horarioSemanal = {};
  lastModel = null;
  financeData = { year: 0, month: 0, rows: [] };
  habitData = { year: 0, month: 0, habits: [], logs: new Map(), objectives: [] };
  dashToday = { hab: 0, obj: 0, calif: 0 };
  clearInterval(dashTimer);
  appView.hidden = true;
  loginView.hidden = false;
  document.querySelectorAll('.form').forEach(f => f.reset());
  activateForm('login-form');
}

// Pasar de la vista de login a la aplicación
function enterApp(user) {
  if (currentUserId === user.id && !appView.hidden) return;   // ya estamos dentro (onAuthStateChange puede repetir el aviso)
  currentUserId = user.id;
  loginView.hidden = true;
  appView.hidden = false;
  setView('dashboard');
  loadProfile(user.email);
  hydrateFromCache();   // ajustes, gym, agenda y cesta al instante desde la caché local
  renderDashCalendar();
  renderSchedule();     // número de semana y bloques, en el idioma activo
  renderWishlist();
  clearInterval(dashTimer);
  dashTimer = setInterval(renderDashCalendar, 60000);
  const { year, month } = getPeriod();
  activeDay = defaultActiveDay(year, month);
  loadHabitos().then(loadDashboardHabits);
  loadFinanzas();
  initGym();
  syncFromCloud();      // y después se descarga la versión de la nube y se repinta
}

// ═══════════════ 4. NAVEGACIÓN ENTRE SECCIONES ═══════════════
function resizeCharts() {
  [chartMensual, chartDonut, chartBars, chartCardio, chartDashDonut, chartDashMonth].forEach(c => { if (c) c.resize(); });
}

function setView(name) {
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('view--active', v.id === 'view-' + name));
  document.querySelectorAll('.sidebar__btn').forEach(b => b.classList.toggle('sidebar__btn--active', b.dataset.view === name));
  document.querySelector('.topbar__logo').classList.toggle('topbar__logo--active', name === 'info');
  document.querySelector('.topbar__basket').classList.toggle('topbar__basket--active', name === 'cesta');

  // Indicador de ubicación: la paleta del contenedor sigue a la sección activa
  appView.dataset.section = name;
  $('location-label').textContent = SECTION_KEYS[name] ? t(SECTION_KEYS[name]) : '';

  // Los gráficos dibujados mientras estaban ocultos necesitan recalcular su tamaño
  resizeCharts();

  if (name === 'calendario') renderCalendar();
  $('app-view').querySelector('.content').scrollTop = 0;
  window.scrollTo(0, 0);   // en móvil el que se desplaza es la página entera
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
    showMessage(msg, t('err.save', { msg: error.message }), 'error');
  } else {
    showMessage(msg, t('msg.saved'), 'success');
    if (name) $('greeting-name').textContent = name;
  }
});

// ═══════════════ 6. HÁBITOS: PERIODO (MES / AÑO) Y DATOS ═══════════════
const MONTH_NAMES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
MONTH_NAMES.splice(0, 12, ...tList('months'));   // en el idioma elegido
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
  return value.toLocaleString(localeTag(), { maximumFractionDigits: digits }) + '%';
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
  if (data.error) showMessage($('habit-message'), t('err.load_data', { msg: data.error.message }), 'error');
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
  calSelected = null;
  loadHabitos();
  loadFinanzas();
  onGymPeriodChange();
  if ($('view-calendario').classList.contains('view--active')) renderCalendar();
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

  $('habit-period-label').textContent = t('habits.period_hint', {
    period: t('fmt.month_year', { month: MONTH_NAMES[habitData.month - 1], year: habitData.year })
  });

  renderHabitList();
  renderObjectiveList();
  renderMetrics(model);
  renderMonthChart(model);
  renderMatrix(model);
  renderDashMonthChart(model);
  renderDashHabitMetrics();
}

function updateProgress(prefix, marked, total) {
  const pct = total > 0 ? (marked / total) * 100 : 0;
  const label = activeFecha() === todayStr() ? t('habits.progress_today') : t('habits.progress_day', { d: activeDay, m: habitData.month });
  $(prefix + '-progress-label').textContent = label;
  $(prefix + '-progress-text').textContent = t('habits.completion', { pct: fmtPct(pct, 2) });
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
    list.appendChild(makeEl('p', 'empty-note', t('habits.none')));
    const copyBtn = makeEl('button', 'btn btn--ghost btn--small', t('habits.copy_prev'));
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

    row.append(box, label, makeRemoveButton(t('habits.remove'), () => removeHabit(h)));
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
    list.appendChild(makeEl('p', 'empty-note', locked ? t('habits.future_day') : t('habits.no_goals')));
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

    row.append(box, label, makeRemoveButton(t('goals.remove'), () => removeObjective(o)));
    list.appendChild(row);
  });

  $('objective-input').disabled = locked;
  $('objective-form').querySelector('button').disabled = locked;
  updateProgress('objective', items.filter(o => o.hecho).length, items.length);
}

// Rectángulo 3: estadísticas generales
function renderMetrics(model) {
  const tot = model.totals;
  $('metric-total').textContent = fmtPct(tot.calif, 2);
  $('metric-days').textContent = tp('days', tot.evaluatedDays);
  $('metric-best').textContent = tot.best ? tot.best.name : '-';
  $('metric-worst').textContent = tot.worst ? tot.worst.name : '-';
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

function buildMonthChart(canvasId, model, section, previous) {
  const color = sectionColor(section, '--section');
  const chartText = cssVar('--chart-text');

  if (previous) previous.destroy();
  return new Chart($(canvasId), {
    type: 'line',
    data: {
      labels: model.rows.map(r => String(r.day)),
      datasets: [{
        label: t('matrix.completion'),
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

function renderMonthChart(model) {
  chartMensual = buildMonthChart('chart-mensual', model, 'habitos', chartMensual);
}
// Dashboard: mismo gráfico de cumplimiento diario, con la paleta del Dashboard
function renderDashMonthChart(model) {
  chartDashMonth = buildMonthChart('chart-dash-mes', model, 'dashboard', chartDashMonth);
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
  headRow.appendChild(makeEl('th', 'matrix__name', t('matrix.habits')));
  rows.forEach(r => {
    const th = makeEl('th', 'matrix__head' + (r.day === activeDay ? ' matrix__head--active' : ''));
    const btn = makeEl('button', 'matrix__day', String(r.day));
    btn.type = 'button';
    btn.disabled = r.future;
    btn.title = r.future ? t('matrix.future_day') : t('matrix.select_day');
    btn.addEventListener('click', () => { activeDay = r.day; renderHabitos(); });
    th.appendChild(btn);
    headRow.appendChild(th);
  });
  headRow.appendChild(makeEl('th', 'matrix__head', t('matrix.total')));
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
        td.title = t('matrix.toggle');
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

  tbody.appendChild(summaryRow(t('matrix.completion'), r => r.habPct, totals.habits));

  const separator = makeEl('tr', 'matrix__separator');
  const sepCell = makeEl('td', '', t('matrix.objectives'));
  sepCell.colSpan = columns;
  separator.appendChild(sepCell);
  tbody.appendChild(separator);

  tbody.appendChild(summaryRow(t('matrix.completion'), r => r.objPct, totals.objectives));
  tbody.appendChild(summaryRow(t('matrix.score'), r => r.calif, totals.calif));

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
    showMessage($('habit-message'), t('err.save', { msg: error.message }), 'error');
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
    showMessage($('habit-message'), t('habits.exists'), 'error');
    return;
  }

  const { error } = await client.from('habit_definitions')
    .insert({ user_id: currentUserId, anio: habitData.year, mes: habitData.month, nombre });

  if (error) {
    showMessage($('habit-message'), t('err.add', { msg: error.message }), 'error');
    return;
  }
  input.value = '';
  clearMessage($('habit-message'));
  await loadHabitos();
});

async function removeHabit(habit) {
  if (!confirm(t('habits.confirm_remove', { name: habit.nombre }))) return;

  const { first, last } = monthRange(habitData.year, habitData.month);

  // Actualización inmediata en pantalla
  habitData.habits = habitData.habits.filter(h => h.id !== habit.id);
  [...habitData.logs.keys()].filter(k => k.endsWith('|' + habit.nombre)).forEach(k => habitData.logs.delete(k));
  afterHabitChange();

  const { error: logsError } = await client.from('habit_logs').delete()
    .eq('user_id', currentUserId).eq('habito', habit.nombre).gte('fecha', first).lte('fecha', last);
  const { error } = await client.from('habit_definitions').delete().eq('id', habit.id);

  if (error || logsError) {
    showMessage($('habit-message'), t('err.delete', { msg: (error || logsError).message }), 'error');
    await loadHabitos();
  }
}

async function copyPreviousMonthHabits() {
  const { year, month } = habitData;
  const prevMonth = month === 1 ? 12 : month - 1;
  const prevYear = month === 1 ? year - 1 : year;

  const { data, error } = await client.from('habit_definitions').select('nombre')
    .eq('user_id', currentUserId).eq('anio', prevYear).eq('mes', prevMonth).order('created_at');

  if (error) { showMessage($('habit-message'), t('err.copy', { msg: error.message }), 'error'); return; }
  if (!data || data.length === 0) { showMessage($('habit-message'), t('habits.prev_empty'), 'error'); return; }

  const { error: insertError } = await client.from('habit_definitions')
    .insert(data.map(d => ({ user_id: currentUserId, anio: year, mes: month, nombre: d.nombre })));

  if (insertError) { showMessage($('habit-message'), t('err.copy', { msg: insertError.message }), 'error'); return; }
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
    showMessage($('objective-message'), t('err.add', { msg: error.message }), 'error');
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
    showMessage($('objective-message'), t('err.save', { msg: error.message }), 'error');
    await loadHabitos();
  }
}

async function removeObjective(objective) {
  habitData.objectives = habitData.objectives.filter(o => o.id !== objective.id);
  afterHabitChange();

  const { error } = await client.from('habit_objectives').delete().eq('id', objective.id);
  if (error) {
    showMessage($('objective-message'), t('err.delete', { msg: error.message }), 'error');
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

  dashToday = { hab: pctH, obj: pctO, calif };
  renderDashHabitMetrics();
}

// "Hábitos de hoy": 3 métricas del día real + días completados del mes mostrado
function renderDashHabitMetrics() {
  setText(['dash-habitos'], fmtPct(dashToday.hab, 0));
  setText(['dash-objetivos'], fmtPct(dashToday.obj, 0));
  setText(['dash-calificacion'], fmtPct(dashToday.calif, 0));
  const days = lastModel ? lastModel.totals.evaluatedDays : 0;
  setText(['dash-dias'], tp('days', days));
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
const FIN_LABELS = { Ingresos: 'Ingresos', Gastos: 'Gastos', Prestamos: 'Préstamos', Ahorros: 'Ahorros' };   // se actualiza al cambiar de idioma
Object.keys(FIN_LABELS).forEach(c => { FIN_LABELS[c] = t('cat.' + c); });
// Convención de signos: solo los Gastos restan
const FIN_SIGN = { Ingresos: 1, Prestamos: 1, Gastos: -1, Ahorros: 1 };

function signedAmount(clase, cantidad) {
  const n = Number(cantidad);
  // Préstamos: se respeta el signo escrito (+ me prestan dinero, − presto o devuelvo)
  if (clase === 'Prestamos') return n;
  return FIN_SIGN[clase] * Math.abs(n);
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

  if (error) showMessage($('finance-message'), t('err.load_moves', { msg: error.message }), 'error');

  financeData = {
    year,
    month,
    rows: (data || []).map(r => ({ ...r, monto: signedAmount(r.clase, r.cantidad) }))
  };
  renderFinanzas();
}

function renderFinanzas() {
  const { totals, net } = computeFinance(financeData.rows);
  const periodText = t('fmt.month_year', { month: MONTH_NAMES[financeData.month - 1], year: financeData.year });

  $('finance-period-label').textContent = t('fin.period_hint', { period: periodText });
  $('dash-fin-period').textContent = periodText;

  // Tarjeta 3: totales por categoría
  setMoney($('fin-ingresos'), totals.Ingresos);
  setMoney($('fin-gastos'), totals.Gastos);
  setMoney($('fin-prestamos'), totals.Prestamos);
  setMoney($('fin-ahorros'), totals.Ahorros);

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
    list.appendChild(makeEl('p', 'empty-note', t('fin.none')));
    return;
  }

  financeData.rows.forEach(r => {
    const row = makeEl('section', 'movement');

    const remove = makeEl('button', 'movement__remove', '✕');
    remove.type = 'button';
    remove.title = t('fin.remove');
    remove.setAttribute('aria-label', t('fin.remove'));
    remove.addEventListener('click', () => removeMovement(r));

    const main = makeEl('section', 'movement__main');
    main.appendChild(makeEl('span', 'movement__cat', FIN_LABELS[r.clase] + ' — ' + subLabel(r.subclase)));
    main.appendChild(makeEl('span', 'movement__meta', r.fecha + (r.comentario ? ' · ' + r.comentario : '')));

    const side = makeEl('section', 'movement__side');
    if (r.imagen_url) {
      const link = makeEl('span', 'movement__link', t('fin.view_image'));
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
  if (!confirm(t('fin.confirm_remove', { label: FIN_LABELS[row.clase] + ' — ' + subLabel(row.subclase) }))) return;

  // Actualización inmediata de lista, gráficos y totales
  financeData.rows = financeData.rows.filter(r => r.id !== row.id);
  renderFinanzas();

  const { error } = await client.from('accounting_entries').delete().eq('id', row.id);
  if (error) {
    showMessage($('finance-message'), t('err.delete', { msg: error.message }), 'error');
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
    showMessage(msg, t('fin.no_download'), 'error');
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

  const lines = [[t('csv.date'), t('csv.category'), t('csv.subtype'), t('csv.amount'), t('csv.note'), t('csv.image')].map(text).join(';')];
  rows.forEach(r => {
    lines.push([
      text(r.fecha),
      text(FIN_LABELS[r.clase]),
      text(subLabel(r.subclase)),
      number(r.monto),
      text(r.comentario),
      text(r.imagen_url ? t('csv.yes') : t('csv.no'))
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
function buildDonut(canvasId, totals, net, previous) {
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
      ctx.fillText(t('fin.total'), x, y - size * 0.8);
      ctx.fillStyle = net > 0 ? cssVar('--money-pos') : net < 0 ? cssVar('--money-neg') : cssVar('--text');
      ctx.font = '600 ' + size + 'px Fraunces, Georgia, serif';
      ctx.fillText(valueText, x, y + size * 0.45);
      ctx.restore();
    }
  };

  if (previous) previous.destroy();
  return new Chart($(canvasId), {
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

// El mismo anillo se dibuja en Finanzas y en el Dashboard
function renderDonut(totals, net) {
  chartDonut = buildDonut('chart-donut', totals, net, chartDonut);
  chartDashDonut = buildDonut('chart-dash-donut', totals, net, chartDashDonut);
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
        label: t('fin.total'),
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
    const opt = makeEl('option', '', name === 'Todos' ? t('fin.all') : subLabel(name));
    opt.value = name;
    select.appendChild(opt);
  });
  select.value = subtipos.includes(previous) ? previous : 'Todos';

  // Si "Todos": suma toda la categoría; si no: solo ese subtipo
  const filtered = select.value === 'Todos' ? classRows : classRows.filter(r => r.subclase === select.value);
  const total = filtered.reduce((sum, r) => sum + r.monto, 0);

  setMoney($('detail-total'), total);
  $('detail-subtitle').textContent = t('fin.selected_total', { cat: FIN_LABELS[clase] });

  // Desglose por subtipo
  const bySubtype = new Map();
  filtered.forEach(r => bySubtype.set(r.subclase, (bySubtype.get(r.subclase) || 0) + r.monto));

  const breakdown = $('detail-breakdown');
  breakdown.innerHTML = '';
  if (bySubtype.size === 0) {
    breakdown.appendChild(makeEl('p', 'empty-note', t('fin.no_selection')));
  }
  [...bySubtype.entries()].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).forEach(([name, amount]) => {
    const row = makeEl('section', 'detail__row');
    row.appendChild(makeEl('span', 'detail__name', subLabel(name)));
    row.appendChild(makeEl('span', 'detail__amount ' + moneyClass(amount), formatMoney(amount)));
    breakdown.appendChild(row);
  });

  const n = filtered.length;
  $('detail-count').textContent = tp('mov', n);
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

// ── Subtipos personalizados (por usuario; se guardan en user_settings.fin_subtypes) ──
function loadSubtypes() {
  const base = JSON.parse(JSON.stringify(SUBCLASES));   // valores por defecto
  const saved = settings && settings.fin_subtypes;
  if (saved && typeof saved === 'object') {
    FIN_CATEGORIES.forEach(c => {
      if (Array.isArray(saved[c])) base[c] = saved[c].filter(x => typeof x === 'string' && x.trim() !== '');
    });
  }
  finSubtypes = base;
}

function saveSubtypes() {
  saveSettings({ fin_subtypes: finSubtypes });
  return true;
}

function subtypesFor(clase) {
  if (!finSubtypes) loadSubtypes();
  return finSubtypes[clase] || [];
}

// Rellena el desplegable de subtipos de la categoría elegida (mismo <select> de siempre)
function fillSubclaseSelect(selected) {
  const clase = modalClase.value;
  modalSubclase.innerHTML = '';
  const placeholder = makeEl('option', '', clase ? t('fin.select_subtype') : t('fin.select_category_first'));
  placeholder.value = '';
  placeholder.disabled = true;
  modalSubclase.appendChild(placeholder);

  subtypesFor(clase).forEach(name => {
    const opt = makeEl('option', '', subLabel(name));
    opt.value = name;
    modalSubclase.appendChild(opt);
  });
  modalSubclase.value = subtypesFor(clase).includes(selected) ? selected : '';
}

// Préstamos admite montos positivos y negativos; el resto se escribe en positivo
function applyAmountRules() {
  const input = $('modal-cantidad');
  if (modalClase.value === 'Prestamos') {
    input.removeAttribute('min');
    input.placeholder = '+200 / -200';
    $('modal-hint').textContent = t('fin.hint_loan');
  } else {
    input.min = '0.01';
    input.placeholder = '0.00';
    $('modal-hint').textContent = t('fin.hint_default');
  }
}

$('open-modal-btn').addEventListener('click', () => {
  modalForm.reset();
  fillSubclaseSelect('');
  applyAmountRules();
  $('modal-fecha').value = defaultMovementDate();
  clearMessage(modalMessage);
  clearMessage($('subtype-message'));
  modalOverlay.classList.add('modal--active');
});

$('subtype-add').addEventListener('click', () => {
  const msg = $('subtype-message');
  clearMessage(msg);
  const clase = modalClase.value;
  const input = $('subtype-new');
  const name = input.value.trim();

  if (!clase) { showMessage(msg, t('sub.choose_category'), 'error'); return; }
  if (!name) return;
  if (subtypesFor(clase).some(x => x.toLowerCase() === name.toLowerCase())) {
    showMessage(msg, t('sub.exists', { cat: FIN_LABELS[clase] }), 'error');
    return;
  }

  finSubtypes[clase].push(name);
  if (!saveSubtypes()) { finSubtypes[clase].pop(); return; }
  input.value = '';
  fillSubclaseSelect(name);
  showMessage(msg, t('sub.added', { name }), 'success');
});

// Enter en el campo de subtipo lo añade (sin enviar el formulario del movimiento)
$('subtype-new').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); $('subtype-add').click(); }
});

$('subtype-remove').addEventListener('click', () => {
  const msg = $('subtype-message');
  clearMessage(msg);
  const clase = modalClase.value;
  const name = modalSubclase.value;

  if (!clase || !name) { showMessage(msg, t('sub.choose_remove'), 'error'); return; }
  if (!confirm(t('sub.confirm_remove', { name: subLabel(name), cat: FIN_LABELS[clase] }))) return;

  finSubtypes[clase] = finSubtypes[clase].filter(x => x !== name);
  saveSubtypes();
  fillSubclaseSelect('');
  showMessage(msg, t('sub.removed'), 'success');
});

$('close-modal-btn').addEventListener('click', () => modalOverlay.classList.remove('modal--active'));
modalOverlay.addEventListener('click', (e) => {
  if (e.target === modalOverlay) modalOverlay.classList.remove('modal--active');
});

// Los subtipos dependen de la categoría elegida
modalClase.addEventListener('change', () => {
  fillSubclaseSelect('');
  applyAmountRules();
  clearMessage($('subtype-message'));
});

modalForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearMessage(modalMessage);

  const amount = parseFloat($('modal-cantidad').value);
  if (!isFinite(amount) || amount === 0) {
    showMessage(modalMessage, t('fin.amount_zero'), 'error');
    return;
  }
  const btn = modalForm.querySelector('button[type="submit"]');
  btn.disabled = true;

  // Imagen opcional: se sube a Storage dentro de la carpeta del usuario
  let imagenPath = null;
  const file = $('modal-imagen').files[0];
  if (file) {
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const path = currentUserId + '/' + Date.now() + '_' + safeName;
    const { error: uploadError } = await client.storage.from('recibos').upload(path, file);
    if (uploadError) {
      btn.disabled = false;
      showMessage(modalMessage, t('err.upload', { msg: uploadError.message }), 'error');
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
    cantidad: signedAmount(modalClase.value, amount),   // signo según la categoría (Préstamos: el que escribas)
    comentario: $('modal-comentario').value.trim() || null,
    imagen_url: imagenPath
  });

  btn.disabled = false;
  if (error) {
    showMessage(modalMessage, t('err.save', { msg: error.message }), 'error');
    return;
  }

  modalOverlay.classList.remove('modal--active');

  // Si la fecha cae en otro mes, se avisa de dónde quedó guardado
  const { first, last } = monthRange(getPeriod().year, getPeriod().month);
  if (fecha < first || fecha > last) {
    const d = new Date(fecha + 'T00:00:00');
    showMessage($('finance-message'), t('fin.saved_other_month', { period: t('fmt.month_year', { month: MONTH_NAMES[d.getMonth()], year: d.getFullYear() }) }), 'success');
  } else {
    clearMessage($('finance-message'));
  }
  await loadFinanzas();
});

// ═══════════════ 11a. SINCRONIZACIÓN CON SUPABASE + CACHÉ LOCAL ═══════════════
// Supabase es la fuente de verdad. localStorage solo es una caché de lectura rápida:
// al entrar se pinta lo guardado en la caché y enseguida se descarga y se repinta la versión de la nube.
function cacheKey(name) { return 'lifestyle.cache.' + name + '.' + currentUserId; }
function cacheGet(name) { try { return JSON.parse(localStorage.getItem(cacheKey(name))); } catch (e) { return null; } }
function cacheSet(name, data) { try { localStorage.setItem(cacheKey(name), JSON.stringify(data)); } catch (e) { /* caché llena: no pasa nada */ } }

function newId() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0;
    return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
  });
}

// Indicador discreto de estado: saving | synced | error
function setSync(state) {
  const el = $('sync-status');
  if (!el) return;
  el.dataset.state = state;
  const label = t('sync.' + state);
  $('sync-label').textContent = label;
  el.title = label;
}

function track(promise) {
  syncPending++;
  setSync('saving');
  return Promise.resolve(promise)
    .then(
      res => { syncLastFailed = !!(res && res.error); return res; },
      err => { syncLastFailed = true; return { data: null, error: err instanceof Error ? err : new Error(String(err)) }; }
    )
    .finally(() => {
      syncPending--;
      if (syncPending === 0) setSync(syncLastFailed ? 'error' : 'synced');
    });
}

// Espera una escritura y avisa si falla (el indicador ya lo gestiona track)
async function cloud(promise) {
  const res = await promise;
  if (res && res.error) showToast(t('err.sync', { msg: res.error.message }));
  return res || {};
}

function saveSettings(patch) {
  settings = Object.assign({}, settings, patch);
  cacheSet('settings', settings);
  return cloud(client.from('user_settings').upsert(Object.assign({ user_id: currentUserId }, patch), { onConflict: 'user_id' }));
}

function applySettingsToUi(s) {
  if (!s) return;
  if (s.theme && s.theme !== document.documentElement.getAttribute('data-theme')) applyTheme(s.theme, true, false);
  if (s.lang && s.lang !== getLang()) setLang(s.lang);
}

// Descarga todas las filas de un usuario (pagina de 1000 en 1000)
async function fetchAll(table, columns, orders) {
  const out = [];
  const size = 1000;
  for (let from = 0; ; from += size) {
    let q = client.from(table).select(columns).eq('user_id', currentUserId);
    orders.forEach(o => { q = q.order(o, { ascending: true }); });
    const { data, error } = await q.range(from, from + size - 1);
    if (error) return { data: null, error };
    out.push(...data);
    if (data.length < size) break;
  }
  return { data: out, error: null };
}

async function bulkWrite(table, rows, onConflict) {
  for (let i = 0; i < rows.length; i += 500) {
    const res = await cloud(client.from(table).upsert(rows.slice(i, i + 500), { onConflict }));
    if (res.error) return false;
  }
  return true;
}

// ── Caché → memoria (antes de que llegue la nube) ──
function hydrateFromCache() {
  settings = cacheGet('settings');
  loadSubtypes();
  const g = cacheGet('gym');
  gymState = (g && Array.isArray(g.catalog)) ? g : emptyGymState();
  const c = cacheGet('calendar');
  eventosDia = (c && c.dia) || {};
  eventosAnuales = (c && c.anual) || {};
  horarioSemanal = (c && c.horario) || {};
  wishlist = cacheGet('wishlist') || [];
  applySettingsToUi(settings);
}

// ── Datos antiguos de localStorage (versión anterior de la app): se suben una sola vez ──
function readLegacyLocal(userId) {
  const get = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } };
  const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v)) ? v : null;
  let dia = obj(get('lifestyle.eventosDia.' + userId));
  if (!dia) dia = obj(get('lifestyle.events.' + userId));   // formato todavía anterior
  return {
    gym: obj(get('lifestyle.gym.' + userId)),
    subtypes: obj(get('lifestyle.finance.subtypes.' + userId)),
    dia,
    anual: obj(get('lifestyle.eventosAnuales.' + userId)),
    horario: obj(get('lifestyle.horarioSemanal.' + userId))
  };
}

// Usuario nuevo en la nube: catálogo base + valores por defecto (+ migración de lo que hubiera en localStorage)
async function initializeCloudUser(row) {
  const userId = currentUserId;
  const legacy = readLegacyLocal(userId);
  const lg = (legacy.gym && legacy.gym.version === 1) ? legacy.gym : null;

  const catalog = GYM_CATALOG.map((e, i) => Object.assign({}, e, { pos: i + 1 }));
  if (lg) (lg.customExercises || []).forEach(x => catalog.push(Object.assign({}, x, { pos: catalog.length + 1 })));
  const sessions = (lg && !lg.sample) ? (lg.sessions || {}) : {};   // los datos de ejemplo antiguos no se suben
  const cardio = (lg && !lg.sample) ? (lg.cardio || {}) : {};

  const catRows = catalog.map(e => ({
    user_id: userId, id: e.id, nombre: e.nombre, grupo: e.grupo, img: e.img || null,
    es_personalizado: String(e.id).indexOf('custom-') === 0, pos: e.pos
  }));
  const sesRows = Object.keys(sessions).filter(f => sessions[f] && Array.isArray(sessions[f].rows) && sessions[f].rows.length > 0).map(f => ({
    user_id: userId, fecha: f, n: sessionSeriesCount(sessions[f]), rows: sessions[f].rows
  }));
  const carRows = [];
  Object.keys(cardio).forEach(f => (cardio[f] || []).forEach(e => {
    if (e && e.km > 0 && e.min > 0) carRows.push({ user_id: userId, id: String(e.id || uid()), fecha: f, distancia_km: e.km, tiempo_min: e.min });
  }));

  const evRows = [];
  const dia = legacy.dia || {};
  Object.keys(dia).forEach(f => (Array.isArray(dia[f]) ? dia[f] : []).forEach(e => {
    if (e && e.title) evRows.push({ user_id: userId, id: String(e.id || uid()), kind: 'dia', fecha: f, md: null, hora: e.time || null, inicio: null, fin: null, titulo: e.title });
  }));
  const anual = legacy.anual || {};
  Object.keys(anual).forEach(k => (Array.isArray(anual[k]) ? anual[k] : []).forEach(e => {
    if (e && e.title) evRows.push({ user_id: userId, id: String(e.id || uid()), kind: 'anual', fecha: null, md: k, hora: e.time || null, inicio: null, fin: null, titulo: e.title });
  }));
  const horario = legacy.horario || {};
  Object.keys(horario).forEach(f => (Array.isArray(horario[f]) ? horario[f] : []).forEach(a => {
    if (a && a.title && a.start && a.end) evRows.push({ user_id: userId, id: String(a.id || uid()), kind: 'horario', fecha: f, md: null, hora: null, inicio: a.start, fin: a.end, titulo: a.title });
  }));

  const settingsRow = {
    user_id: userId,
    theme: (row && row.theme) || document.documentElement.getAttribute('data-theme') || 'dark',
    lang: (row && row.lang) || getLang(),
    imc: (row && row.imc) || (lg && lg.imc) || null,
    fin_subtypes: (row && row.fin_subtypes) || legacy.subtypes || null,
    initialized: true
  };

  const ok = (await Promise.all([
    bulkWrite('gym_catalog', catRows, 'user_id,id'),
    bulkWrite('gym_sessions', sesRows, 'user_id,fecha'),
    bulkWrite('gym_cardio', carRows, 'user_id,id'),
    bulkWrite('calendar_events', evRows, 'user_id,id')
  ])).every(Boolean);
  // Solo se marca como inicializado si todo se subió: si falla, se reintenta en el próximo inicio de sesión
  if (ok) await cloud(client.from('user_settings').upsert(settingsRow, { onConflict: 'user_id' }));
  else settingsRow.initialized = false;

  return { settings: settingsRow, tables: { cat: catRows, ses: sesRows, car: carRows, ev: evRows, wish: [] } };
}

// Filas de la base de datos → estructuras que usa la interfaz
function buildCloudData(row, tb) {
  const catalog = (tb.cat || []).map(r => ({ id: r.id, nombre: r.nombre, grupo: r.grupo, img: r.img || undefined, pos: r.pos }));

  const sessions = {};
  (tb.ses || []).forEach(r => { sessions[r.fecha] = { n: r.n, rows: Array.isArray(r.rows) ? r.rows : [] }; });

  const cardio = {};
  (tb.car || []).forEach(r => {
    if (!cardio[r.fecha]) cardio[r.fecha] = [];
    cardio[r.fecha].push({ id: r.id, km: Number(r.distancia_km), min: Number(r.tiempo_min) });
  });

  const dia = {}, anual = {}, horario = {};
  (tb.ev || []).forEach(r => {
    if (r.kind === 'dia') (dia[r.fecha] = dia[r.fecha] || []).push({ id: r.id, time: r.hora || '', title: r.titulo });
    else if (r.kind === 'anual') (anual[r.md] = anual[r.md] || []).push({ id: r.id, time: r.hora || '', title: r.titulo });
    else if (r.kind === 'horario') (horario[r.fecha] = horario[r.fecha] || []).push({ id: r.id, start: r.inicio, end: r.fin, title: r.titulo });
  });

  return {
    gym: { catalog, sessions, cardio, imc: row.imc || null },
    cal: { dia, anual, horario },
    wishlist: (tb.wish || []).map(r => ({ id: r.id, nombre: r.nombre, comprado: !!r.comprado }))
  };
}

async function syncFromCloud() {
  const userId = currentUserId;
  const res = await track(Promise.all([
    client.from('user_settings').select('*').eq('user_id', userId).maybeSingle(),
    fetchAll('gym_catalog', 'id,nombre,grupo,img,pos', ['pos', 'created_at']),
    fetchAll('gym_sessions', 'fecha,n,rows', ['fecha']),
    fetchAll('gym_cardio', 'id,fecha,distancia_km,tiempo_min', ['created_at', 'id']),
    fetchAll('calendar_events', 'id,kind,fecha,md,hora,inicio,fin,titulo', ['created_at', 'id']),
    fetchAll('wishlist_items', 'id,nombre,comprado', ['created_at'])
  ]).then(list => ({ data: list, error: (list.find(r => r && r.error) || {}).error || null })));

  if (userId !== currentUserId) return;   // se cerró sesión mientras tanto
  if (res.error) { showToast(t('err.sync_load', { msg: res.error.message })); return; }

  const [setRes, catRes, sesRes, carRes, evRes, wishRes] = res.data;
  let row = setRes.data;
  let tables = { cat: catRes.data, ses: sesRes.data, car: carRes.data, ev: evRes.data, wish: wishRes.data };

  if (!row || !row.initialized) {
    const init = await initializeCloudUser(row);
    if (userId !== currentUserId) return;
    row = init.settings;
    tables = init.tables;
  }
  applyCloudData(row, buildCloudData(row, tables));
}

function applyCloudData(row, data) {
  settings = row;
  cacheSet('settings', settings);
  gymState = data.gym;
  cacheGym();
  eventosDia = data.cal.dia;
  eventosAnuales = data.cal.anual;
  horarioSemanal = data.cal.horario;
  cacheCalendar();
  wishlist = data.wishlist;
  cacheSet('wishlist', wishlist);

  loadSubtypes();
  Object.keys(gymDrafts).forEach(f => { if (!gymDirty.has(f)) delete gymDrafts[f]; });   // los borradores sin guardar se respetan
  applySettingsToUi(settings);

  renderGym();
  refreshCalendarViews();
  renderWishlist();
  if (modalOverlay.classList.contains('modal--active')) fillSubclaseSelect(modalSubclase.value);
}

// ── Calendario: caché y escrituras ──
function cacheCalendar() { if (currentUserId) cacheSet('calendar', { dia: eventosDia, anual: eventosAnuales, horario: horarioSemanal }); }
function cloudAddEvent(row) {
  cacheCalendar();
  return cloud(client.from('calendar_events').insert(Object.assign({ user_id: currentUserId }, row)));
}
function cloudDeleteEvent(id) {
  cacheCalendar();
  return cloud(client.from('calendar_events').delete().eq('user_id', currentUserId).eq('id', id));
}

// ── Cesta de productos ──
function cacheWishlist() { cacheSet('wishlist', wishlist); }

function renderWishlist() {
  const list = $('wish-list');
  if (!list) return;
  list.innerHTML = '';
  if (wishlist.length === 0) list.appendChild(makeEl('p', 'empty-note', t('ui.tu_cesta_esta_vacia_por_ahora')));

  wishlist.forEach(item => {
    const row = makeEl('section', 'check-row');
    const box = makeEl('input', 'check-row__box');
    box.type = 'checkbox';
    box.id = 'wish-box-' + item.id;
    box.checked = !!item.comprado;
    box.addEventListener('change', () => {
      item.comprado = box.checked;
      cacheWishlist();
      cloud(client.from('wishlist_items').update({ comprado: item.comprado }).eq('user_id', currentUserId).eq('id', item.id));
      renderWishlist();
    });
    const label = makeEl('label', 'check-row__label' + (item.comprado ? ' check-row__label--done' : ''), item.nombre);
    label.htmlFor = box.id;
    row.append(box, label, makeRemoveButton(t('wish.remove'), () => {
      wishlist = wishlist.filter(x => x.id !== item.id);
      cacheWishlist();
      renderWishlist();
      cloud(client.from('wishlist_items').delete().eq('user_id', currentUserId).eq('id', item.id));
    }));
    list.appendChild(row);
  });
}

$('wish-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = $('wish-input');
  const nombre = input.value.trim();
  if (!nombre) return;
  const item = { id: newId(), nombre, comprado: false };
  wishlist.push(item);
  input.value = '';
  cacheWishlist();
  renderWishlist();
  cloud(client.from('wishlist_items').insert({ id: item.id, user_id: currentUserId, nombre, comprado: false }));
});

// ═══════════════ 11b. GYM TRACKER ═══════════════
// Persistencia: localStorage, en una clave propia para cada usuario ("lifestyle.gym.<id>")
const GYM_GROUPS = ['Pecho', 'Espalda', 'Pierna', 'Hombro', 'Brazo', 'Core'];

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

function allExercises() { return gymState.catalog; }

// Si un ejercicio ya no está en el catálogo, el historial lo muestra con la copia de nombre/grupo guardada en cada registro
function getExercise(id, row) {
  const found = allExercises().find(e => e.id === id);
  if (found) return found;
  if (row && row.exName) return { id, nombre: row.exName, grupo: row.exGrupo || 'Core', img: row.exImg };
  const standard = GYM_CATALOG.find(e => e.id === id);
  if (standard) return standard;
  return { id, nombre: t('gym.deleted_exercise'), grupo: 'Core' };
}
function exerciseImg(ex) { return ex.img || groupIcon(ex.grupo); }

function makeThumb(ex, small) {
  const img = makeEl('img', 'thumb' + (small ? ' thumb--small' : ''));
  img.src = exerciseImg(ex);
  img.alt = exLabel(ex);
  img.loading = 'lazy';
  return img;
}

// ── Estado del gym: se guarda en Supabase (gym_catalog, gym_sessions, gym_cardio, user_settings.imc) ──
function cacheGym() { if (currentUserId && gymState) cacheSet('gym', gymState); }

function emptyGymState() {
  return { catalog: GYM_CATALOG.map((e, i) => Object.assign({}, e, { pos: i + 1 })), sessions: {}, cardio: {}, imc: null };
}

// Guarda (o borra, si quedó vacía) la sesión de un día
function cloudSaveSession(fecha) {
  cacheGym();
  const session = gymState.sessions[fecha];
  if (!session) return cloud(client.from('gym_sessions').delete().eq('user_id', currentUserId).eq('fecha', fecha));
  return cloud(client.from('gym_sessions').upsert(
    { user_id: currentUserId, fecha, n: session.n, rows: session.rows }, { onConflict: 'user_id,fecha' }));
}

// ── Borradores de la sesión del día seleccionado ──
// Cada borrador guarda sus ejercicios (rows) y el nº de series común a todos ellos (n)
const DEFAULT_SERIES = 4;

function sessionSeriesCount(session) {
  if (!session) return DEFAULT_SERIES;
  if (session.n) return session.n;
  return Math.max(1, ...session.rows.map(r => r.series.length));
}

// Hace que todos los ejercicios tengan exactamente n series
function syncSeriesLength(draft) {
  draft.rows.forEach(row => {
    while (row.series.length < draft.n) row.series.push({ kg: '', reps: 0 });
    while (row.series.length > draft.n) row.series.pop();
  });
}

function getDraft(fecha) {
  if (!gymDrafts[fecha]) {
    const saved = gymState.sessions[fecha];
    gymDrafts[fecha] = { n: sessionSeriesCount(saved), rows: saved ? cloneRows(saved.rows) : [] };
    syncSeriesLength(gymDrafts[fecha]);
  }
  return gymDrafts[fecha];
}

function getRows(fecha) { return getDraft(fecha).rows; }

function newRow(ex, n) {
  return {
    id: uid(),
    exerciseId: ex.id,
    exName: ex.nombre,      // copia: el historial sigue legible aunque el ejercicio se borre del catálogo
    exGrupo: ex.grupo,
    series: Array.from({ length: n }, () => ({ kg: '', reps: 0 })),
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
  return parts.length ? parts.join(' · ') : t('gym.no_series');
}

function sessionScore(row) {
  return row.series.reduce((sum, s) => sum + (s.kg === '—' ? 1 : (parseFloat(s.kg) || 0)) * s.reps, 0);
}

// Último registro GUARDADO del ejercicio en un día anterior a "fecha" (ignora borradores y el mismo día)
function lastSavedBefore(exerciseId, fecha) {
  const dates = Object.keys(gymState.sessions).filter(d => d < fecha).sort().reverse();
  for (const d of dates) {
    const row = gymState.sessions[d].rows.find(r => r.exerciseId === exerciseId);
    if (row) return { fecha: d, row };
  }
  return null;
}

function previousRow(exerciseId, fecha) {
  const found = lastSavedBefore(exerciseId, fecha);
  return found ? found.row : null;
}

// Estado que se muestra junto a cada ejercicio
function statusFor(row, fecha) {
  if (row.feeling === 'up') {
    const prev = previousRow(row.exerciseId, fecha);
    const better = prev && sessionScore(row) > sessionScore(prev);
    return { arrow: '↑', cls: 'feeling--up', label: better ? t('gym.st_excellent') : t('gym.st_solid') };
  }
  if (row.feeling === 'down') return { arrow: '↓', cls: 'feeling--down', label: t('gym.st_fatigue') };
  return { arrow: '—', cls: 'feeling--flat', label: t('gym.st_stable') };
}

// ── Pintar todo ──
function renderGym() {
  if (!gymState) return;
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

// ── Series dinámicas: × quita la última serie, + añade una (para todos los ejercicios del día) ──
function addSeries(fecha) {
  const draft = getDraft(fecha);
  draft.n += 1;
  syncSeriesLength(draft);
  markDirty(fecha);
  renderGymPlanning();
}

function removeLastSeries(fecha) {
  const draft = getDraft(fecha);
  if (draft.n <= 1) return;   // mínimo 1 serie

  const last = draft.n - 1;
  const hasData = draft.rows.some(r => r.series[last] && (r.series[last].kg !== '' || r.series[last].reps > 0));
  if (hasData && !confirm(t('gym.confirm_drop_series', { n: draft.n }))) return;

  draft.n -= 1;
  syncSeriesLength(draft);
  markDirty(fecha);
  renderGymPlanning();
}

const TRASH_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>';

function makeSeriesButton(text, title, onClick, disabled) {
  const btn = makeEl('button', 'series-ctl', text);
  btn.type = 'button';
  btn.title = title;
  btn.setAttribute('aria-label', title);
  btn.disabled = !!disabled;
  btn.addEventListener('click', onClick);
  return btn;
}

// Tabla de planificación del día seleccionado
function renderGymPlanning() {
  const fecha = gymFecha();
  const draft = getDraft(fecha);
  const n = draft.n;
  const table = $('gym-table');
  table.innerHTML = '';

  const thead = makeEl('thead');
  const headRow = makeEl('tr');
  headRow.appendChild(makeEl('th', '', ''));
  [t('gym.col_group'), t('gym.col_exercise')].forEach(label => headRow.appendChild(makeEl('th', '', label)));

  for (let s = 1; s <= n; s++) {
    const th = makeEl('th');
    const head = makeEl('section', 'series-head');
    if (s === 1) head.appendChild(makeSeriesButton('×', t('gym.remove_last_series'), () => removeLastSeries(fecha), n <= 1));
    const label = makeEl('span', 'series-head__label', t('gym.series_n', { n: s }));
    label.appendChild(makeEl('span', 'gym-table__sub', '(Kg / Reps)'));
    head.appendChild(label);
    if (s === n) head.appendChild(makeSeriesButton('+', t('gym.add_series'), () => addSeries(fecha)));
    th.appendChild(head);
    headRow.appendChild(th);
  }
  [t('gym.col_feeling'), t('gym.col_obs')].forEach(label => headRow.appendChild(makeEl('th', '', label)));
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = makeEl('tbody');

  if (draft.rows.length === 0) {
    const tr = makeEl('tr');
    const td = makeEl('td', 'gym-table__empty', t('gym.empty_day', { date: fmtDMY(fecha) }));
    td.colSpan = 5 + n;
    tr.appendChild(td);
    tbody.appendChild(tr);
  }

  draft.rows.forEach(row => {
    const ex = getExercise(row.exerciseId, row);
    // Referencia: último registro GUARDADO de este ejercicio en un día anterior
    const ref = lastSavedBefore(row.exerciseId, fecha);
    const tr = makeEl('tr');

    // Eliminar el ejercicio completo de la sesión
    const tdRemove = makeEl('td');
    const remove = makeEl('button', 'gym-table__remove');
    remove.type = 'button';
    remove.innerHTML = TRASH_SVG;
    remove.title = t('gym.remove_exercise');
    remove.setAttribute('aria-label', t('gym.remove_exercise_named', { name: exLabel(ex) }));
    remove.addEventListener('click', () => {
      draft.rows = draft.rows.filter(r => r.id !== row.id);
      markDirty(fecha);
      renderGymPlanning();
      renderGymHistory();    // la distribución muscular se actualiza al instante
    });
    tdRemove.appendChild(remove);
    tr.appendChild(tdRemove);

    // Grupo y ejercicio
    const tdGroup = makeEl('td');
    tdGroup.appendChild(makeEl('span', 'group-tag', grpLabel(ex.grupo)));
    tr.appendChild(tdGroup);

    const tdEx = makeEl('td', 'gym-table__left');
    const exBox = makeEl('section', 'gym-ex');
    const info = makeEl('section', 'gym-ex__info');
    info.appendChild(makeEl('span', '', exLabel(ex)));
    const refLine = makeEl('span', 'gym-ex__ref', ref ? t('gym.ref', { date: fmtDMY(ref.fecha), sets: seriesSummary(ref.row) }) : t('gym.no_ref'));
    refLine.title = refLine.textContent;
    info.appendChild(refLine);
    exBox.append(makeThumb(ex, true), info);
    tdEx.appendChild(exBox);
    tr.appendChild(tdEx);

    // Series: peso (arriba) y repeticiones con - / + (abajo). Hay exactamente n por ejercicio.
    row.series.forEach((serie, idx) => {
      const td = makeEl('td');
      const box = makeEl('section', 'serie');

      const kg = makeEl('input', 'serie__kg');
      kg.type = 'text';
      kg.inputMode = 'decimal';
      const refSerie = ref && ref.row.series[idx];
      kg.placeholder = refSerie && refSerie.kg !== '' ? refSerie.kg : 'Kg';   // el peso de la referencia
      kg.value = serie.kg;
      kg.setAttribute('aria-label', t('gym.kg_aria', { n: idx + 1 }));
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
      minus.setAttribute('aria-label', t('gym.reps_less'));
      plus.setAttribute('aria-label', t('gym.reps_more'));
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
    select.setAttribute('aria-label', t('gym.feeling_aria'));
    [['up', '↑'], ['flat', '—'], ['down', '↓']].forEach(([val, text]) => {
      const opt = makeEl('option', '', text);
      opt.value = val;
      select.appendChild(opt);
    });
    select.value = row.feeling;
    select.title = t('gym.feeling_tip');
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
    obs.placeholder = t('gym.note_ph');
    obs.value = row.obs;
    obs.setAttribute('aria-label', t('gym.obs_aria'));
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
  const draft = getDraft(fecha);

  if (draft.rows.length === 0) {
    if (!gymState.sessions[fecha]) {
      showToast(t('gym.add_one'));
      return;
    }
    delete gymState.sessions[fecha];   // la sesión se vació: se elimina ese día
  } else {
    gymState.sessions[fecha] = { n: draft.n, rows: cloneRows(draft.rows) };
  }

  gymDirty.delete(fecha);
  cloudSaveSession(fecha);
  showToast(draft.rows.length === 0 ? t('gym.session_deleted') : t('gym.session_saved', { date: fmtDMY(fecha) }));
  renderGymDays();
  renderGymHistory();
  renderGymProgress();
  updateDirtyIndicator();
});

// ── Historial de ejercicios (columna derecha) ──
// Se actualiza al instante con los ejercicios planificados del día (aunque no estén guardados).
// La referencia de cada uno es su último registro GUARDADO en un día anterior.
function renderGymHistory() {
  const fecha = gymFecha();
  const list = $('gym-history');
  const chips = $('gym-groups');
  list.innerHTML = '';
  chips.innerHTML = '';

  const planned = getDraft(fecha).rows;
  let items = [];   // { exerciseId, ref: { fecha, row } | null }

  if (planned.length > 0) {
    items = planned.map(row => ({ exerciseId: row.exerciseId, row, ref: lastSavedBefore(row.exerciseId, fecha) }));
  } else {
    // Sin ejercicios planificados: últimos ejercicios registrados del mes mostrado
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
            items.push({ exerciseId: row.exerciseId, row, ref: { fecha: d, row } });
          }
        });
      });
  }

  if (items.length === 0) {
    list.appendChild(makeEl('p', 'empty-note', t('gym.hist_empty')));
    return;
  }

  // Distribución muscular: nº de ejercicios por grupo
  const counts = {};
  items.forEach(({ exerciseId, row }) => {
    const g = getExercise(exerciseId, row).grupo;
    counts[g] = (counts[g] || 0) + 1;
  });
  GYM_GROUPS.filter(g => counts[g]).forEach(g => chips.appendChild(makeEl('span', 'chip', grpLabel(g) + ' · ' + counts[g])));

  items.forEach(({ exerciseId, row, ref }) => {
    const ex = getExercise(exerciseId, row);
    const card = makeEl('section', 'history__item');
    const main = makeEl('section', 'history__main');
    main.appendChild(makeEl('span', 'history__name', exLabel(ex)));

    if (ref) {
      const status = statusFor(ref.row, ref.fecha);
      main.appendChild(makeEl('span', 'history__meta', t('gym.last_session', { date: fmtDMY(ref.fecha) })));
      main.appendChild(makeEl('span', 'history__series', seriesSummary(ref.row)));
      main.appendChild(makeEl('span', 'history__status ' + status.cls, status.arrow + ' ' + status.label));
    } else {
      main.appendChild(makeEl('span', 'history__meta', t('gym.no_prev_saved')));
      main.appendChild(makeEl('span', 'history__series', t('gym.first_record')));
    }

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

  const groups = group === 'Todos' ? GYM_GROUPS : [group];
  let shown = 0;
  groups.forEach(g => {
    const exercises = allExercises().filter(e => e.grupo === g);
    if (exercises.length === 0) return;
    shown++;
    if (group === 'Todos') list.appendChild(makeEl('p', 'picker__group', grpLabel(g)));

    exercises.forEach(ex => {
      const row = makeEl('section', 'picker__row');

      const btn = makeEl('button', 'picker__item');
      btn.type = 'button';
      btn.append(makeThumb(ex, true), makeEl('span', 'picker__name', exLabel(ex)), makeEl('span', 'group-tag', grpLabel(ex.grupo)));
      btn.addEventListener('click', () => addExerciseToDay(ex.id));

      const del = makeEl('button', 'picker__remove', '×');
      del.type = 'button';
      del.title = t('gym.delete_ex');
      del.setAttribute('aria-label', t('gym.delete_ex') + ': ' + exLabel(ex));
      del.addEventListener('click', () => deleteCatalogExercise(ex));

      row.append(btn, del);
      list.appendChild(row);
    });
  });
  if (shown === 0) list.appendChild(makeEl('p', 'empty-note', t('gym.catalog_empty')));
}

// Quita un ejercicio del catálogo (estado + Supabase). Los registros históricos se conservan intactos.
function deleteCatalogExercise(ex) {
  if (!confirm(t('gym.confirm_delete_ex', { name: exLabel(ex) }))) return;

  // Antes de borrarlo, cada registro antiguo guarda una copia de su nombre/grupo/imagen para que el historial siga mostrándose
  const stamp = (r) => {
    if (r.exerciseId !== ex.id) return false;
    let changed = false;
    if (!r.exName) { r.exName = ex.nombre; r.exGrupo = ex.grupo; changed = true; }
    if (ex.img && !r.exImg) { r.exImg = ex.img; changed = true; }
    return changed;
  };
  const touched = [];
  Object.keys(gymState.sessions).forEach(f => {
    if (gymState.sessions[f].rows.map(stamp).some(Boolean)) touched.push(f);
  });
  Object.keys(gymDrafts).forEach(f => gymDrafts[f].rows.forEach(stamp));

  gymState.catalog = gymState.catalog.filter(e => e.id !== ex.id);
  cacheGym();
  touched.forEach(f => cloudSaveSession(f));
  cloud(client.from('gym_catalog').delete().eq('user_id', currentUserId).eq('id', ex.id));

  renderPicker();
  renderGymPlanning();
  renderGymHistory();
  renderGymProgress();
  showToast(t('gym.ex_deleted'));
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
  const draft = getDraft(fecha);
  if (draft.rows.some(r => r.exerciseId === exerciseId)) {
    showMessage($('gym-modal-message'), t('gym.already_in'), 'error');
    return;
  }
  draft.rows.push(newRow(getExercise(exerciseId), draft.n));   // con el nº de series actual de la sesión
  markDirty(fecha);
  closeGymModal();
  renderGymPlanning();
  renderGymHistory();    // la distribución muscular muestra el músculo al instante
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
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error(t('gym.bad_image'))); };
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
  if (allExercises().some(x => x.nombre.toLowerCase() === nombre.toLowerCase() || exLabel(x).toLowerCase() === nombre.toLowerCase())) {
    showMessage(msg, t('gym.name_exists'), 'error');
    return;
  }

  const ex = { id: 'custom-' + uid(), nombre, grupo };
  const file = $('gym-new-image').files[0];
  if (file) {
    try {
      ex.img = await resizeImageToDataURL(file, 128);
    } catch (err) {
      showMessage(msg, t('gym.img_read_err'), 'error');
      return;
    }
  }

  ex.pos = Math.max(0, ...gymState.catalog.map(x => x.pos || 0)) + 1;
  gymState.catalog.push(ex);
  cacheGym();
  cloud(client.from('gym_catalog').insert({
    user_id: currentUserId, id: ex.id, nombre: ex.nombre, grupo: ex.grupo, img: ex.img || null, es_personalizado: true, pos: ex.pos
  }));
  renderGymProgress();
  addExerciseToDay(ex.id);
  showToast(t('gym.created', { name: nombre }));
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
        label: t('cardio.series'),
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
    list.appendChild(makeEl('p', 'empty-note', t('cardio.none', { date: fmtDMY(fecha) })));
    return;
  }

  entries.forEach(entry => {
    const row = makeEl('section', 'cardio-item');
    const remove = makeEl('button', 'check-row__remove', '✕');
    remove.type = 'button';
    remove.title = t('cardio.remove');
    remove.setAttribute('aria-label', t('cardio.remove_aria'));
    remove.addEventListener('click', () => {
      gymState.cardio[fecha] = entries.filter(x => x.id !== entry.id);
      if (gymState.cardio[fecha].length === 0) delete gymState.cardio[fecha];
      cacheGym();
      cloud(client.from('gym_cardio').delete().eq('user_id', currentUserId).eq('id', entry.id));
      renderGymCardio();
      renderGymCardioList();
    });
    const speed = (entry.km / (entry.min / 60)).toFixed(1);
    row.append(
      remove,
      makeEl('span', '', t('cardio.entry', { date: fmtDMY(fecha), km: entry.km, min: entry.min })),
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
    showMessage(msg, t('cardio.invalid'), 'error');
    return;
  }

  const fecha = gymFecha();
  if (!gymState.cardio[fecha]) gymState.cardio[fecha] = [];
  const entry = { id: uid(), km, min };
  gymState.cardio[fecha].push(entry);
  cacheGym();
  cloud(client.from('gym_cardio').insert({ user_id: currentUserId, id: entry.id, fecha, distancia_km: km, tiempo_min: min }));

  e.target.reset();
  renderGymCardio();
  renderGymCardioList();
  showToast(t('cardio.added', { speed: (km / (min / 60)).toFixed(1) }));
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
  if (imc < 18.5) return { label: t('imc.low'), cls: 'badge--low' };
  if (imc < 25) return { label: t('imc.normal'), cls: 'badge--ok' };
  if (imc < 30) return { label: t('imc.over'), cls: 'badge--high' };
  return { label: t('imc.obese'), cls: 'badge--high' };
}

function renderGymImc() {
  const data = gymState.imc;
  const badge = $('imc-badge');
  const marker = $('imc-marker');

  if (!data) {
    ['imc-value', 'imc-ideal', 'imc-tmb', 'imc-grasa'].forEach(id => { $(id).textContent = '–'; });
    badge.textContent = t('imc.none');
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
  $('imc-tmb').textContent = t('imc.kcal', { n: Math.round(r.tmb).toLocaleString(localeTag()) });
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
    showMessage(msg, t('imc.invalid'), 'error');
    return;
  }

  gymState.imc = data;
  cacheGym();
  saveSettings({ imc: data });
  renderGymImc();
  showToast(t('imc.done'));
});

// ── Progreso por ejercicio ──
function formatSeriesCell(serie) {
  if (!serie || (serie.kg === '' && serie.reps === 0)) return '—';
  return (serie.kg === '—' ? 'PC' : serie.kg === '' ? '?' : serie.kg) + ' × ' + serie.reps;
}

// Catálogo actual + ejercicios que solo existen en el historial (borrados del catálogo)
function progressExercises() {
  const list = allExercises().slice();
  const known = new Set(list.map(e => e.id));
  Object.keys(gymState.sessions).sort().forEach(f => gymState.sessions[f].rows.forEach(r => {
    if (!known.has(r.exerciseId)) { known.add(r.exerciseId); list.push(getExercise(r.exerciseId, r)); }
  }));
  return list;
}

function renderGymProgress() {
  const select = $('gym-progress-ex');
  select.innerHTML = '';
  const all = progressExercises();
  GYM_GROUPS.forEach(group => {
    const list = all.filter(e => e.grupo === group);
    if (list.length === 0) return;
    const og = document.createElement('optgroup');
    og.label = grpLabel(group);
    list.forEach(ex => {
      const opt = makeEl('option', '', exLabel(ex));
      opt.value = ex.id;
      og.appendChild(opt);
    });
    select.appendChild(og);
  });

  // Por defecto: el primer ejercicio que ya tenga sesiones guardadas
  if (!gymProgressEx || !all.some(e => e.id === gymProgressEx)) {
    const used = all.find(e => Object.values(gymState.sessions).some(s => s.rows.some(r => r.exerciseId === e.id)));
    gymProgressEx = used ? used.id : (all[0] ? all[0].id : null);
  }
  if (gymProgressEx) select.value = gymProgressEx;

  // Las 5 sesiones más recientes de ese ejercicio
  const records = [];
  Object.keys(gymState.sessions).sort().reverse().forEach(fecha => {
    const row = gymState.sessions[fecha].rows.find(r => r.exerciseId === gymProgressEx);
    if (row) records.push({ fecha, row });
  });
  const recent = records.slice(0, 5);

  const table = $('gym-progress-table');
  table.innerHTML = '';
  const cols = recent.length ? Math.max(1, ...recent.map(r => r.row.series.length)) : DEFAULT_SERIES;

  const thead = makeEl('thead');
  const headRow = makeEl('tr');
  headRow.appendChild(makeEl('th', '', t('prog.date')));
  for (let i = 1; i <= cols; i++) headRow.appendChild(makeEl('th', '', t('prog.set_n', { n: i })));
  headRow.appendChild(makeEl('th', '', t('prog.status')));
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = makeEl('tbody');
  if (recent.length === 0) {
    const tr = makeEl('tr');
    const td = makeEl('td', 'gym-table__empty', t('prog.none'));
    td.colSpan = cols + 2;
    tr.appendChild(td);
    tbody.appendChild(tr);
  }

  recent.forEach(({ fecha, row }) => {
    const status = statusFor(row, fecha);
    const tr = makeEl('tr');
    tr.appendChild(makeEl('td', '', fmtDMY(fecha)));
    for (let i = 0; i < cols; i++) tr.appendChild(makeEl('td', '', formatSeriesCell(row.series[i])));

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

// ── Arranque y cambio de mes/año ──
function initGym() {
  gymDrafts = {};
  gymDirty = new Set();
  gymProgressEx = null;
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

// ═══════════════ 12. CALENDARIO, EVENTOS Y HORARIO SEMANAL ═══════════════
// Tres colecciones independientes (localStorage, una clave propia por usuario):
// Se guardan en Supabase (tabla calendar_events, columna kind) con caché local.
//   eventosDia      { 'YYYY-MM-DD': [ { id, time, title } ] }        → solo ese día concreto
//   eventosAnuales  { 'MM-DD':      [ { id, time, title } ] }        → se repiten todos los años
//   horarioSemanal  { 'YYYY-MM-DD': [ { id, start, end, title } ] }  → bloques del horario
const DAY_SHORT = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
DAY_SHORT.splice(0, 7, ...tList('days_short'));
const SCHED_ROW_H = 44;   // alto de una hora en la cuadrícula (px)

const pad2 = (n) => String(n).padStart(2, '0');

// ── Fechas y semanas ──
function shiftDate(fecha, days) {
  const d = new Date(fecha + 'T12:00:00');
  d.setDate(d.getDate() + days);
  return dateToStr(d);
}

// Los 7 días (lunes a domingo) de la semana que contiene "fecha"
function weekDates(fecha) {
  const dow = (new Date(fecha + 'T12:00:00').getDay() + 6) % 7;   // lunes = 0
  const monday = shiftDate(fecha, -dow);
  return Array.from({ length: 7 }, (_, i) => shiftDate(monday, i));
}

// Semana ISO 8601 (la semana 1 es la que contiene el primer jueves del año)
function isoWeekInfo(fecha) {
  const d = new Date(fecha + 'T12:00:00');
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + 3);       // jueves de esa semana
  const year = d.getFullYear();
  const firstThursday = new Date(year, 0, 4);                 // el 4 de enero siempre está en la semana 1
  firstThursday.setDate(4 - ((firstThursday.getDay() + 6) % 7) + 3);
  return { week: 1 + Math.round((d - firstThursday) / (7 * 86400000)), year };
}

function toMin(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

function capitalize(text) { return text.charAt(0).toUpperCase() + text.slice(1); }

// ── Eventos de un día: une las tres colecciones según sus reglas de visibilidad ──
function eventsForDate(fecha) {
  const items = [];
  (eventosDia[fecha] || []).forEach(e => items.push({ source: 'dia', id: e.id, time: e.time || '', end: '', title: e.title }));
  (eventosAnuales[fecha.slice(5)] || []).forEach(e => items.push({ source: 'anual', id: e.id, time: e.time || '', end: '', title: e.title }));
  (horarioSemanal[fecha] || []).forEach(a => items.push({ source: 'horario', id: a.id, time: a.start, end: a.end, title: a.title }));
  return items.sort((a, b) => a.time.localeCompare(b.time) || a.title.localeCompare(b.title, 'es'));
}

function timeLabel(item) {
  return item.end ? item.time + '–' + item.end : item.time;
}

// Un evento sigue "pendiente" hasta que pasa su hora de fin (o de inicio); sin hora, todo el día
function isPendingNow(item) {
  const now = new Date();
  const hhmm = pad2(now.getHours()) + ':' + pad2(now.getMinutes());
  const ref = item.end || item.time;
  return !ref || ref >= hhmm;
}

// Elimina un elemento de SU colección de origen y refresca todas las vistas
function deleteItem(item, fecha) {
  if (item.source === 'dia') {
    eventosDia[fecha] = (eventosDia[fecha] || []).filter(e => e.id !== item.id);
    if (eventosDia[fecha].length === 0) delete eventosDia[fecha];
  } else if (item.source === 'anual') {
    if (!confirm(t('cal.confirm_annual'))) return;
    const key = fecha.slice(5);
    eventosAnuales[key] = (eventosAnuales[key] || []).filter(e => e.id !== item.id);
    if (eventosAnuales[key].length === 0) delete eventosAnuales[key];
  } else {
    horarioSemanal[fecha] = (horarioSemanal[fecha] || []).filter(a => a.id !== item.id);
    if (horarioSemanal[fecha].length === 0) delete horarioSemanal[fecha];
  }
  cloudDeleteEvent(item.id);
  refreshCalendarViews();
}

// Repinta las cuatro vistas que dependen de estos datos
function refreshCalendarViews() {
  paintCalendar();
  renderCalendarEvents();
  renderSchedule();
  renderDashCalendar();
}

// ── Dashboard: calendario de hoy ──
function renderDashCalendar() {
  if (!currentUserId) return;
  const today = todayStr();
  $('dash-cal-date').textContent = capitalize(new Date().toLocaleDateString(localeTag(), {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
  }));

  const list = $('dash-cal-list');
  list.innerHTML = '';
  const items = eventsForDate(today);

  if (items.length === 0) list.appendChild(makeEl('p', 'empty-note', t('cal.none_today')));

  items.forEach(item => {
    const row = makeEl('section', 'dash-event' + (isPendingNow(item) ? '' : ' dash-event--past'));
    row.appendChild(makeEl('span', 'dash-event__dot', '•'));
    row.appendChild(makeEl('span', 'dash-event__time', timeLabel(item) || t('cal.all_day')));
    row.appendChild(makeEl('span', 'dash-event__title', item.title));
    list.appendChild(row);
  });

  const pending = items.filter(isPendingNow).length;
  $('dash-cal-pending').textContent = tp('cal.pending', pending);
}

// ── Calendario mensual (sigue al selector Mes/Año de la cabecera) ──
function shiftPeriod(delta) {
  let { year, month } = getPeriod();
  month += delta;
  if (month < 1) { month = 12; year -= 1; }
  if (month > 12) { month = 1; year += 1; }
  if (year < 2024 || year > 2030) return;
  periodMonth.value = String(month);
  periodYear.value = String(year);
  onPeriodChange();
}
$('cal-prev').addEventListener('click', () => shiftPeriod(-1));
$('cal-next').addEventListener('click', () => shiftPeriod(1));

function ensureCalSelected() {
  const { year, month } = getPeriod();
  const { first, last } = monthRange(year, month);
  if (!calSelected || calSelected < first || calSelected > last) {
    const today = todayStr();
    calSelected = (today >= first && today <= last) ? today : first;
  }
}

async function renderCalendar() {
  if (!currentUserId) return;
  ensureCalSelected();
  refreshCalendarViews();   // se pinta ya con lo que hay; las marcas de hábitos y dinero llegan después

  const { year, month } = getPeriod();
  const { first, last } = monthRange(year, month);

  const [habitRes, moneyRes] = await Promise.all([
    client.from('habit_logs').select('fecha')
      .eq('user_id', currentUserId).eq('hecho', true).gte('fecha', first).lte('fecha', last),
    client.from('accounting_entries').select('fecha')
      .eq('user_id', currentUserId).gte('fecha', first).lte('fecha', last)
  ]);

  // Si el usuario cambió de mes mientras cargaba, se descarta este resultado
  const now = getPeriod();
  if (now.year !== year || now.month !== month) return;

  calMarks = {
    habitDays: new Set((habitRes.data || []).map(r => r.fecha)),
    moneyDays: new Set((moneyRes.data || []).map(r => r.fecha))
  };
  paintCalendar();
}

function paintCalendar() {
  ensureCalSelected();
  const { year, month } = getPeriod();
  $('cal-title').textContent = t('fmt.month_year', { month: monthLower(month - 1), year });

  const grid = $('cal-grid');
  grid.innerHTML = '';
  DAY_SHORT.forEach(d => grid.appendChild(makeEl('span', 'calendar__weekday', d)));

  // La semana empieza en lunes
  const offset = (new Date(year, month - 1, 1).getDay() + 6) % 7;
  for (let i = 0; i < offset; i++) grid.appendChild(makeEl('span', 'calendar__day calendar__day--blank'));

  const { days } = monthRange(year, month);
  const today = todayStr();
  for (let day = 1; day <= days; day++) {
    const str = dateToStr(new Date(year, month - 1, day));
    let cls = 'calendar__day';
    if (str === today) cls += ' calendar__day--today';
    if (calMarks.habitDays.has(str)) cls += ' calendar__day--habit';
    if (calMarks.moneyDays.has(str)) cls += ' calendar__day--money';
    // Solo los eventos anuales marcan el calendario (en todos los años)
    if ((eventosAnuales[str.slice(5)] || []).length > 0) cls += ' calendar__day--event';
    if (str === calSelected) cls += ' calendar__day--selected';

    const cell = makeEl('button', cls, String(day));
    cell.type = 'button';
    cell.title = fmtDMY(str);
    // Control maestro: el día elegido actualiza "Eventos del día" y la semana del horario
    cell.addEventListener('click', () => {
      calSelected = str;
      paintCalendar();
      renderCalendarEvents();
      renderSchedule();
    });
    grid.appendChild(cell);
  }
}

// ── Tarjeta "Eventos del día" ──
function renderCalendarEvents() {
  ensureCalSelected();
  const fecha = calSelected;
  const d = new Date(fecha + 'T12:00:00');
  $('cal-date-pill').textContent = t('fmt.day_month', { d: d.getDate(), month: MONTH_NAMES[d.getMonth()] });

  const list = $('event-list');
  list.innerHTML = '';
  const items = eventsForDate(fecha);

  if (items.length === 0) {
    list.appendChild(makeEl('p', 'empty-note', t('cal.none_day')));
  }

  items.forEach(item => {
    const row = makeEl('section', 'event-row');
    row.appendChild(makeEl('span', 'event-row__dot', '•'));
    if (item.time) row.appendChild(makeEl('span', 'event-row__time', timeLabel(item)));
    row.appendChild(makeEl('span', 'event-row__title', item.title));
    if (item.source !== 'dia') row.appendChild(makeEl('span', 'event-row__tag', item.source === 'anual' ? t('cal.tag_annual') : t('cal.tag_schedule')));

    const remove = makeEl('button', 'check-row__remove', '×');
    remove.type = 'button';
    remove.title = t('cal.delete');
    remove.setAttribute('aria-label', t('cal.delete_named', { name: item.title }));
    remove.addEventListener('click', () => deleteItem(item, fecha));
    row.appendChild(remove);
    list.appendChild(row);
  });
}

// Añadir desde "Eventos del día": solo para esa fecha
$('event-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const title = $('event-title').value.trim();
  if (!title) return;
  ensureCalSelected();

  const ev = { id: uid(), time: $('event-time').value || '', title };
  if (!eventosDia[calSelected]) eventosDia[calSelected] = [];
  eventosDia[calSelected].push(ev);
  cloudAddEvent({ id: ev.id, kind: 'dia', fecha: calSelected, hora: ev.time || null, titulo: title });

  $('event-title').value = '';
  $('event-time').value = '';
  refreshCalendarViews();
});

// ── "+ Agregar evento" del calendario: evento anual (mes y día se repiten cada año) ──
const calModal = $('cal-modal');

$('cal-add-btn').addEventListener('click', () => {
  ensureCalSelected();
  $('annual-form').reset();
  $('annual-date').value = calSelected;
  clearMessage($('annual-message'));
  calModal.classList.add('modal--active');
});
$('annual-cancel').addEventListener('click', () => calModal.classList.remove('modal--active'));
calModal.addEventListener('click', (e) => { if (e.target === calModal) calModal.classList.remove('modal--active'); });

$('annual-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const title = $('annual-title').value.trim();
  const fecha = $('annual-date').value;
  if (!title || !fecha) return;

  const key = fecha.slice(5);   // MM-DD
  const ev = { id: uid(), time: $('annual-time').value || '', title };
  if (!eventosAnuales[key]) eventosAnuales[key] = [];
  eventosAnuales[key].push(ev);
  cloudAddEvent({ id: ev.id, kind: 'anual', md: key, hora: ev.time || null, titulo: title });

  calModal.classList.remove('modal--active');
  showToast(t('cal.annual_saved', { day: t('fmt.day_month', { d: Number(key.slice(3)), month: monthLower(Number(key.slice(0, 2)) - 1) }) }));
  refreshCalendarViews();
});

// ── Horario semanal ──
// Reparte en columnas las actividades que se solapan para que no se tapen
function layoutColumns(list) {
  const sorted = list.slice().sort((a, b) => a.s - b.s || a.e - b.e);
  const done = [];
  let cluster = [];
  let clusterEnd = -1;

  const flush = () => {
    const cols = cluster.length ? Math.max(...cluster.map(x => x.col)) + 1 : 1;
    cluster.forEach(x => { x.cols = cols; done.push(x); });
    cluster = [];
  };

  sorted.forEach(a => {
    if (cluster.length && a.s >= clusterEnd) { flush(); clusterEnd = -1; }
    const busy = cluster.filter(x => x.e > a.s).map(x => x.col);
    let col = 0;
    while (busy.includes(col)) col++;
    a.col = col;
    cluster.push(a);
    clusterEnd = Math.max(clusterEnd, a.e);
  });
  flush();
  return done;
}

function scheduleLayout(dates) {
  const days = dates.map(d => (horarioSemanal[d] || []).map(a => ({ ...a, s: toMin(a.start), e: toMin(a.end) })));
  let startH = 6;
  let endH = 22;
  days.forEach(list => list.forEach(a => {
    startH = Math.min(startH, Math.floor(a.s / 60));
    endH = Math.max(endH, Math.ceil(a.e / 60));
  }));
  return { startH, endH, perDay: days.map(layoutColumns) };
}

function renderSchedule() {
  ensureCalSelected();
  const dates = weekDates(calSelected);
  const info = isoWeekInfo(calSelected);
  const layout = scheduleLayout(dates);
  const hours = layout.endH - layout.startH;
  const today = todayStr();

  $('sched-week-pill').textContent = t('sched.week', { n: info.week });

  const grid = $('sched-grid');
  grid.innerHTML = '';
  grid.style.setProperty('--row-h', SCHED_ROW_H + 'px');

  // Cabecera: Lun 7, Mar 8, ...
  const head = makeEl('section', 'sched__head');
  head.appendChild(makeEl('span', 'sched__corner'));
  dates.forEach((d, i) => {
    let cls = 'sched__dayhead';
    if (d === today) cls += ' sched__dayhead--today';
    if (d === calSelected) cls += ' sched__dayhead--selected';
    head.appendChild(makeEl('span', cls, DAY_SHORT[i] + ' ' + Number(d.slice(8))));
  });
  grid.appendChild(head);

  // Cuerpo: columna de horas + 7 columnas de día con sus bloques
  const body = makeEl('section', 'sched__body');
  const times = makeEl('section', 'sched__times');
  for (let h = layout.startH; h < layout.endH; h++) times.appendChild(makeEl('span', 'sched__time', pad2(h) + ':00'));
  body.appendChild(times);

  dates.forEach((d, i) => {
    const col = makeEl('section', 'sched__day' + (d === calSelected ? ' sched__day--selected' : ''));
    col.style.height = (hours * SCHED_ROW_H) + 'px';

    layout.perDay[i].forEach(a => {
      const block = makeEl('section', 'sched__block');
      block.style.top = ((a.s - layout.startH * 60) / 60 * SCHED_ROW_H) + 'px';
      block.style.height = Math.max(20, (a.e - a.s) / 60 * SCHED_ROW_H - 2) + 'px';
      block.style.left = (a.col / a.cols * 100) + '%';
      block.style.width = (100 / a.cols) + '%';
      block.title = a.title + ' · ' + a.start + '–' + a.end;

      block.appendChild(makeEl('span', 'sched__block-title', a.title));
      block.appendChild(makeEl('span', 'sched__block-time', a.start + '–' + a.end));

      const remove = makeEl('button', 'sched__remove', '×');
      remove.type = 'button';
      remove.title = t('sched.remove');
      remove.setAttribute('aria-label', t('cal.delete_named', { name: a.title }));
      remove.addEventListener('click', () => deleteItem({ source: 'horario', id: a.id }, d));
      block.appendChild(remove);
      col.appendChild(block);
    });
    body.appendChild(col);
  });
  grid.appendChild(body);
}

// + Añadir actividad
const schedModal = $('sched-modal');

$('sched-add-btn').addEventListener('click', () => {
  ensureCalSelected();
  const dates = weekDates(calSelected);
  const select = $('sched-day');
  select.innerHTML = '';
  dates.forEach((d, i) => {
    const opt = makeEl('option', '', DAY_SHORT[i] + ' ' + Number(d.slice(8)) + ' ' + MONTH_NAMES[Number(d.slice(5, 7)) - 1].slice(0, 3).toLowerCase());
    opt.value = d;
    select.appendChild(opt);
  });
  select.value = calSelected;

  $('sched-form').reset();
  select.value = calSelected;
  $('sched-start').value = '09:00';
  $('sched-end').value = '10:00';
  clearMessage($('sched-message'));
  schedModal.classList.add('modal--active');
});
$('sched-cancel').addEventListener('click', () => schedModal.classList.remove('modal--active'));
schedModal.addEventListener('click', (e) => { if (e.target === schedModal) schedModal.classList.remove('modal--active'); });

$('sched-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const msg = $('sched-message');
  clearMessage(msg);

  const title = $('sched-title').value.trim();
  const fecha = $('sched-day').value;
  const start = $('sched-start').value;
  const end = $('sched-end').value;
  if (!title || !fecha || !start || !end) return;
  if (toMin(end) <= toMin(start)) {
    showMessage(msg, t('sched.end_before'), 'error');
    return;
  }

  const block = { id: uid(), start, end, title };
  if (!horarioSemanal[fecha]) horarioSemanal[fecha] = [];
  horarioSemanal[fecha].push(block);
  cloudAddEvent({ id: block.id, kind: 'horario', fecha, inicio: start, fin: end, titulo: title });

  schedModal.classList.remove('modal--active');
  refreshCalendarViews();
});

// Copiar semana anterior → semana mostrada (fusionando sin duplicar)
$('sched-copy-btn').addEventListener('click', () => {
  ensureCalSelected();
  const dates = weekDates(calSelected);
  const week = isoWeekInfo(calSelected).week;

  const toCopy = [];
  dates.forEach(d => (horarioSemanal[shiftDate(d, -7)] || []).forEach(a => toCopy.push({ target: d, a })));
  if (toCopy.length === 0) {
    showToast(t('sched.prev_empty', { n: week - 1 || 52 }));
    return;
  }

  const hasCurrent = dates.some(d => (horarioSemanal[d] || []).length > 0);
  if (hasCurrent && !confirm(t('sched.confirm_merge'))) return;

  let added = 0;
  const newRows = [];
  toCopy.forEach(({ target, a }) => {
    if (!horarioSemanal[target]) horarioSemanal[target] = [];
    const exists = horarioSemanal[target].some(x => x.start === a.start && x.end === a.end && x.title === a.title);
    if (!exists) {
      const block = { id: uid(), start: a.start, end: a.end, title: a.title };
      horarioSemanal[target].push(block);
      newRows.push({ user_id: currentUserId, id: block.id, kind: 'horario', fecha: target, inicio: a.start, fin: a.end, titulo: a.title });
      added++;
    }
  });

  cacheCalendar();
  if (newRows.length) cloud(client.from('calendar_events').insert(newRows));
  refreshCalendarViews();
  showToast(added > 0 ? tp('sched.copied', added) : t('sched.all_there'));
});

// Descargar horario: documento HTML limpio, en claro y listo para imprimir o guardar como PDF
function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function buildScheduleHtml(dates, info) {
  const layout = scheduleLayout(dates);
  const hours = layout.endH - layout.startH;
  const first = new Date(dates[0] + 'T12:00:00');
  const last = new Date(dates[6] + 'T12:00:00');
  const range = t('fmt.range', {
    d1: first.getDate(), m1: monthLower(first.getMonth()),
    d2: last.getDate(), m2: monthLower(last.getMonth()), y: last.getFullYear()
  });

  const heads = dates.map((d, i) => '<div class="h">' + DAY_SHORT[i] + ' ' + Number(d.slice(8)) + '</div>').join('');
  const times = Array.from({ length: hours }, (_, i) => '<div class="t">' + pad2(layout.startH + i) + ':00</div>').join('');
  const cols = dates.map((d, i) => {
    const blocks = layout.perDay[i].map(a =>
      '<div class="b" style="top:' + ((a.s - layout.startH * 60) / 60 * SCHED_ROW_H) + 'px;height:' + Math.max(20, (a.e - a.s) / 60 * SCHED_ROW_H - 2) +
      'px;left:' + (a.col / a.cols * 100) + '%;width:' + (100 / a.cols) + '%"><b>' + escapeHtml(a.title) + '</b><br>' + a.start + '–' + a.end + '</div>'
    ).join('');
    return '<div class="d" style="height:' + (hours * SCHED_ROW_H) + 'px">' + blocks + '</div>';
  }).join('');

  return '<!DOCTYPE html><html lang="' + getLang() + '"><head><meta charset="UTF-8"><title>' + t('sched.export_title', { n: info.week }) + '</title><style>' +
    'body{font-family:Inter,Arial,sans-serif;margin:24px;color:#2B2D31;background:#fff}' +
    'h1{font-size:1.4rem;margin:0 0 4px}p{margin:0 0 16px;color:#6B6F76}' +
    '.g{display:grid;grid-template-columns:54px repeat(7,1fr);border:1px solid #D9D7D2}' +
    '.h{padding:8px 4px;text-align:center;font-weight:700;font-size:.85rem;background:#F1EFF8;border-left:1px solid #D9D7D2;border-bottom:1px solid #D9D7D2}' +
    '.c{background:#F1EFF8;border-bottom:1px solid #D9D7D2}' +
    '.t{height:' + SCHED_ROW_H + 'px;padding:2px 6px 0 0;text-align:right;font-size:.7rem;color:#6B6F76;border-top:1px solid #ECEAE6;box-sizing:border-box}' +
    '.d{position:relative;border-left:1px solid #D9D7D2;background-image:repeating-linear-gradient(to bottom,transparent 0,transparent ' + (SCHED_ROW_H - 1) + 'px,#ECEAE6 ' + (SCHED_ROW_H - 1) + 'px,#ECEAE6 ' + SCHED_ROW_H + 'px)}' +
    '.b{position:absolute;box-sizing:border-box;overflow:hidden;padding:2px 6px;background:#E4E0F5;border:1px solid #BDB4E0;border-left:3px solid #6F639C;border-radius:6px;font-size:.72rem;line-height:1.25;color:#3E3670}' +
    'button{margin-top:16px;padding:8px 16px;border:1px solid #BBB;border-radius:6px;background:#fff;cursor:pointer}' +
    '@media print{button{display:none}body{margin:0}.g{-webkit-print-color-adjust:exact;print-color-adjust:exact}}' +
    '</style></head><body><h1>' + t('sched.export_title', { n: info.week }) + '</h1><p>' + range + '</p>' +
    '<div class="g"><div class="c"></div>' + heads + '<div>' + times + '</div>' + cols + '</div>' +
    '<button onclick="window.print()">' + t('sched.print') + '</button></body></html>';
}

$('sched-download-btn').addEventListener('click', () => {
  ensureCalSelected();
  const dates = weekDates(calSelected);
  const info = isoWeekInfo(calSelected);
  const html = buildScheduleHtml(dates, info);

  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'horario_semana-' + pad2(info.week) + '_' + info.year + '.html';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showToast(t('sched.downloaded', { n: info.week }));
});

// ═══════════════ 12c. IDIOMA: REPINTAR LA INTERFAZ AL CAMBIAR ═══════════════
function rebuildPeriodMonths() {
  const keep = periodMonth.value;
  periodMonth.innerHTML = '';
  MONTH_NAMES.forEach((name, i) => {
    const opt = makeEl('option', '', name);
    opt.value = String(i + 1);
    periodMonth.appendChild(opt);
  });
  periodMonth.value = keep;
}

function refreshLocation() {
  const active = document.querySelector('.view--active');
  const key = active ? SECTION_KEYS[active.id.replace('view-', '')] : null;
  $('location-label').textContent = key ? t(key) : '';
}

// Los textos estáticos los actualiza i18n.js (data-i18n); aquí se repinta lo que genera el JavaScript
document.addEventListener('langchange', () => {
  MONTH_NAMES.splice(0, 12, ...tList('months'));
  DAY_SHORT.splice(0, 7, ...tList('days_short'));
  Object.keys(FIN_LABELS).forEach(c => { FIN_LABELS[c] = t('cat.' + c); });
  rebuildPeriodMonths();
  refreshLocation();
  setSync($('sync-status') ? $('sync-status').dataset.state : 'synced');
  if (!currentUserId) return;
  if (settings && settings.lang !== getLang()) saveSettings({ lang: getLang() });

  applyAmountRules();   // ayuda del campo "Monto" del formulario de finanzas
  if (modalOverlay.classList.contains('modal--active')) fillSubclaseSelect(modalSubclase.value);
  renderDashCalendar();
  renderDashHabitMetrics();
  if (habitData.year) renderHabitos();
  if (financeData.year) renderFinanzas();
  if (gymState) renderGym();
  renderWishlist();
  renderCalendar();
});

// Primer pintado con el idioma guardado
applyTranslations();
applyAmountRules();   // ayuda del campo "Monto" en el idioma activo

// ═══════════════ 13. ARRANQUE: ¿YA HAY SESIÓN ABIERTA? ═══════════════
// onAuthStateChange: mantiene la app alineada con la sesión (otra pestaña, caducidad, cierre de sesión).
// Las llamadas a Supabase se difieren con setTimeout para no bloquear el cliente dentro del callback.
client.auth.onAuthStateChange((event, session) => {
  setTimeout(() => {
    if (event === 'SIGNED_OUT') leaveApp();
    else if (session && session.user && (event === 'SIGNED_IN' || event === 'INITIAL_SESSION')) enterApp(session.user);
  }, 0);
});

client.auth.getSession().then(({ data }) => {
  if (data.session) enterApp(data.session.user);
});
