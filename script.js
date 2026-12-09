// ═══════════════ 1. CONFIGURACIÓN DE SUPABASE ═══════════════
const SUPABASE_URL = "https://rbtpoimqjkvqjavyhraq.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_fMl9t_40foHczMLT2yS2QA_mpKbIPkG";

const { createClient } = supabase;
const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

let currentUserId = null;

// Gráficos (se guardan para poder destruirlos y redibujarlos)
let chartDiario = null;
let chartHabitos = null;
let chartClase = null;

// Datos fijos del proyecto
const HABITS = ['Rutina Diurna', 'Rutina Vespertina', 'Rutina Nocturna', 'Tomar Agua', 'Estudiar', 'Videos', 'Excel'];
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
    loadStats();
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
  loadToday();
  loadStats();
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
  [chartDiario, chartHabitos, chartClase].forEach(c => { if (c) c.resize(); });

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

// ═══════════════ 6. HÁBITOS: TRACK DEL DÍA ═══════════════
const habitChecklist = $('habit-checklist');
const objetivosList = $('objetivos-list');
$('fecha-hoy').textContent = todayStr();

// Pintar las casillas de hábitos
HABITS.forEach((habito, i) => {
  const row = makeEl('section', 'check-row');
  const box = makeEl('input', 'check-row__box');
  box.type = 'checkbox';
  box.id = 'habit-' + i;
  box.dataset.habito = habito;
  const label = makeEl('label', 'check-row__label', habito);
  label.htmlFor = box.id;
  row.append(box, label);
  habitChecklist.appendChild(row);
});

function getHabitBox(habito) {
  return [...habitChecklist.querySelectorAll('input')].find(b => b.dataset.habito === habito);
}

// Añadir una fila de objetivo
function addObjetivoRow(texto = '', hecho = false) {
  const row = makeEl('section', 'objective-row');

  const check = makeEl('input', 'objective-row__check');
  check.type = 'checkbox';
  check.checked = hecho;

  const text = makeEl('input', 'objective-row__text');
  text.type = 'text';
  text.placeholder = 'Escribe un objetivo...';
  text.value = texto;

  const remove = makeEl('button', 'objective-row__remove', '✕');
  remove.type = 'button';
  remove.setAttribute('aria-label', 'Quitar objetivo');
  remove.addEventListener('click', () => row.remove());

  row.append(check, text, remove);
  objetivosList.appendChild(row);
}

$('add-objetivo-btn').addEventListener('click', () => addObjetivoRow());

// Cargar lo ya guardado hoy
async function loadToday() {
  const fecha = todayStr();

  const { data: logs } = await client
    .from('habit_logs')
    .select('habito, hecho')
    .eq('user_id', currentUserId)
    .eq('fecha', fecha);

  habitChecklist.querySelectorAll('input').forEach(b => { b.checked = false; });
  (logs || []).forEach(l => {
    const box = getHabitBox(l.habito);
    if (box) box.checked = l.hecho;
  });

  const { data: objetivos } = await client
    .from('habit_objectives')
    .select('objetivo, hecho')
    .eq('user_id', currentUserId)
    .eq('fecha', fecha);

  objetivosList.innerHTML = '';
  if (objetivos && objetivos.length > 0) {
    objetivos.forEach(o => addObjetivoRow(o.objetivo, o.hecho));
  } else {
    addObjetivoRow();
  }
}

// Guardar el track del día
$('save-track-btn').addEventListener('click', async () => {
  const btn = $('save-track-btn');
  const msg = $('track-message');
  btn.disabled = true;
  clearMessage(msg);
  const fecha = todayStr();

  const habitRows = HABITS.map(habito => ({
    user_id: currentUserId,
    fecha,
    habito,
    hecho: getHabitBox(habito).checked
  }));

  const { error: habitError } = await client
    .from('habit_logs')
    .upsert(habitRows, { onConflict: 'user_id,fecha,habito' });

  const objetivoRows = [...objetivosList.querySelectorAll('.objective-row')]
    .map(row => ({
      texto: row.querySelector('.objective-row__text').value.trim(),
      hecho: row.querySelector('.objective-row__check').checked
    }))
    .filter(o => o.texto.length > 0);

  await client.from('habit_objectives').delete().eq('user_id', currentUserId).eq('fecha', fecha);

  let objetivoError = null;
  if (objetivoRows.length > 0) {
    const { error } = await client.from('habit_objectives').insert(
      objetivoRows.map(o => ({ user_id: currentUserId, fecha, objetivo: o.texto, hecho: o.hecho }))
    );
    objetivoError = error;
  }

  btn.disabled = false;
  const error = habitError || objetivoError;
  showMessage(msg, error ? 'No se pudo guardar: ' + error.message : 'Guardado correctamente.', error ? 'error' : 'success');

  await loadStats();
});

// ═══════════════ 7. HÁBITOS: ESTADÍSTICAS Y GRÁFICOS ═══════════════
function setText(ids, text) {
  ids.forEach(id => { $(id).textContent = text; });
}

async function loadStats() {
  const fecha = todayStr();

  const since = new Date();
  since.setDate(since.getDate() - 29);
  const sinceStr = dateToStr(since);

  const { data: allLogs } = await client
    .from('habit_logs')
    .select('fecha, habito, hecho')
    .eq('user_id', currentUserId)
    .gte('fecha', sinceStr)
    .order('fecha');

  const { data: allObjetivos } = await client
    .from('habit_objectives')
    .select('fecha, hecho')
    .eq('user_id', currentUserId)
    .gte('fecha', sinceStr);

  const logs = allLogs || [];
  const objetivos = allObjetivos || [];

  // Estadísticas de hoy
  const todayLogs = logs.filter(l => l.fecha === fecha);
  const todayObjetivos = objetivos.filter(o => o.fecha === fecha);
  const pctH = todayLogs.length > 0 ? (todayLogs.filter(l => l.hecho).length / todayLogs.length) * 100 : 0;
  const pctO = todayObjetivos.length > 0 ? (todayObjetivos.filter(o => o.hecho).length / todayObjetivos.length) * 100 : 0;
  const calif = todayObjetivos.length > 0 ? (pctH + pctO) / 2 : pctH;

  setText(['stat-habitos', 'dash-habitos'], Math.round(pctH) + '%');
  setText(['stat-objetivos', 'dash-objetivos'], Math.round(pctO) + '%');
  setText(['stat-calificacion', 'dash-calificacion'], Math.round(calif) + '%');

  // Serie de los últimos 14 días
  const days = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    days.push(dateToStr(d));
  }

  const dailyScores = days.map(day => {
    const dayLogs = logs.filter(l => l.fecha === day);
    const dayObjs = objetivos.filter(o => o.fecha === day);
    if (dayLogs.length === 0 && dayObjs.length === 0) return null;
    const h = dayLogs.length > 0 ? (dayLogs.filter(l => l.hecho).length / dayLogs.length) * 100 : null;
    const o = dayObjs.length > 0 ? (dayObjs.filter(x => x.hecho).length / dayObjs.length) * 100 : null;
    if (h === null) return o;
    if (o === null) return h;
    return (h + o) / 2;
  });

  const chartText = cssVar('--chart-text');
  const chartGrid = cssVar('--chart-grid');

  const axisStyle = {
    y: { min: 0, max: 100, ticks: { color: chartText }, grid: { color: chartGrid } },
    x: { ticks: { color: chartText }, grid: { display: false } }
  };

  const habitColor = sectionColor('habitos', '--section');
  const habitColor2 = sectionColor('habitos', '--section-2');

  if (chartDiario) chartDiario.destroy();
  chartDiario = new Chart($('chart-diario'), {
    type: 'line',
    data: {
      labels: days.map(d => d.slice(5)),
      datasets: [{
        label: 'Calificación del día (%)',
        data: dailyScores,
        borderColor: habitColor,
        backgroundColor: habitColor + '26',   // mismo color con transparencia
        pointBackgroundColor: habitColor,
        spanGaps: true,
        tension: 0.3,
        fill: true
      }]
    },
    options: { scales: axisStyle, plugins: { legend: { labels: { color: cssVar('--chart-legend') } } } }
  });

  // Cumplimiento por hábito
  const habitPct = HABITS.map(h => {
    const hLogs = logs.filter(l => l.habito === h);
    if (hLogs.length === 0) return 0;
    return Math.round((hLogs.filter(l => l.hecho).length / hLogs.length) * 100);
  });

  if (chartHabitos) chartHabitos.destroy();
  chartHabitos = new Chart($('chart-habitos'), {
    type: 'line',
    data: {
      labels: HABITS,
      datasets: [{
        label: '% cumplido',
        data: habitPct,
        borderColor: habitColor,
        backgroundColor: habitColor + '26',
        pointBackgroundColor: habitColor2,
        pointBorderColor: habitColor,
        pointRadius: 5,
        tension: 0.25,
        fill: true
      }]
    },
    options: { scales: axisStyle, plugins: { legend: { display: false } } }
  });
}

// ═══════════════ 8. FINANZAS ═══════════════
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

// ═══════════════ 9. CALENDARIO ═══════════════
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

// ═══════════════ 10. ARRANQUE: ¿YA HAY SESIÓN ABIERTA? ═══════════════
client.auth.getSession().then(({ data }) => {
  if (data.session) enterApp(data.session.user);
});
