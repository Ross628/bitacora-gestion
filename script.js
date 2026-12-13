/* =========================================================================
   CONSTANTES, ESTADO Y PERSISTENCIA
   ========================================================================= */
const KEY_RECORDS = 'bitacora_pedidos_records_v1';
const KEY_PREFS   = 'bitacora_pedidos_prefs_v1';
const DEFAULT_BOSS_PHONE = '573194089272';
const DAYS_ES     = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MONTHS_ES   = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

const $ = id => document.getElementById(id);
const store = {
    get: (k, def) => { try { return JSON.parse(localStorage.getItem(k)) ?? def; } catch { return def; } },
    set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
};

let toastTimer = null;
const state = {
    records: [],
    queue: [],
    editingId: null,
    undoState: null,
    lastAutoClip: '',
    prefs: { bossPhone: '', includeNoAnswer: false }
};

document.addEventListener('DOMContentLoaded', () => {
    state.records = store.get(KEY_RECORDS, []);
    state.prefs = { ...state.prefs, ...store.get(KEY_PREFS, {}) };
    $('boss-phone-input').value = state.prefs.bossPhone || DEFAULT_BOSS_PHONE;
    $('toggle-no-answer').checked = Boolean(state.prefs.includeNoAnswer);

    renderHeaderDate();
    buildOfficeDatesGrid();
    renderAll();
});

document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') tryAutoPasteOnReturn();
});

function savePreferences() {
    state.prefs.bossPhone = $('boss-phone-input').value.trim();
    state.prefs.includeNoAnswer = $('toggle-no-answer').checked;
    store.set(KEY_PREFS, state.prefs);
}

/* =========================================================================
   FECHAS Y FORMATO DE NOMBRES
   ========================================================================= */
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const formatTitleCase = t => t.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase().split(' ').map(w => w ? cap(w) : '').join(' ');
const getISODateKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function normalizeInputField() {
    const el = $('client-name');
    if (el.value.trim()) el.value = formatTitleCase(el.value);
}

function renderHeaderDate() {
    const now = new Date();
    $('editorial-date').textContent = `${DAYS_ES[now.getDay()]} ${now.getDate()} de ${MONTHS_ES[now.getMonth()]}`;
}

function buildOfficeDatesGrid() {
    const today = new Date();
    const dNumToday = today.getDate();
    const keyToday = getISODateKey(today);

    const items = [
        { buttonTitle: 'Retiró en la mañana', buttonSub: 'Hoy temprano', sortKey: `${keyToday}-0`, reportSingular: 'retiró hoy en la mañana', reportPlural: 'retiraron hoy en la mañana', crmPhrase: 'Cliente confirma que retiró su pedido hoy en la mañana en oficina.', badgeLabel: 'Oficina · Retiró en la mañana' },
        { buttonTitle: `Hoy (${dNumToday})`, buttonSub: DAYS_ES[today.getDay()], sortKey: `${keyToday}-1`, reportSingular: 'retira hoy', reportPlural: 'retiran hoy', crmPhrase: 'Cliente confirma retiro en oficina para hoy.', badgeLabel: `Oficina · Hoy (${dNumToday})` }
    ];

    for (let i = 1; i <= 6; i++) {
        const target = new Date(today.getFullYear(), today.getMonth(), dNumToday + i);
        const dName = DAYS_ES[target.getDay()];
        const dNum = target.getDate();
        items.push({
            buttonTitle: `${cap(dName)} ${dNum}`,
            buttonSub: i === 1 ? 'Mañana' : MONTHS_ES[target.getMonth()],
            sortKey: `${getISODateKey(target)}-2`,
            reportSingular: `retira el ${dName} ${dNum}`,
            reportPlural: `retiran el ${dName} ${dNum}`,
            crmPhrase: `Cliente confirma retiro en oficina el ${dName} ${dNum}.`,
            badgeLabel: `Oficina · ${cap(dName)} ${dNum}`
        });
    }

    $('office-dates-grid').innerHTML = items.map(item => `
        <button type="button" class="date-btn" onclick='selectPresetOffice(${JSON.stringify(item)})'>
            <p class="date-btn__title">${item.buttonTitle}</p>
            <p class="date-btn__sub">${item.buttonSub}</p>
        </button>`).join('');
}

function selectPresetOffice(item) {
    recordCall('oficina', { officeSortKey: item.sortKey, reportSingular: item.reportSingular, reportPlural: item.reportPlural, crmPhrase: item.crmPhrase, detail: item.badgeLabel });
}

function handleCustomOfficeDate(input) {
    if (!input.value) return;
    const [y, m, d] = input.value.split('-').map(Number);
    const sel = new Date(y, m - 1, d);
    const now = new Date();
    const dName = DAYS_ES[sel.getDay()];
    const dNum = sel.getDate();
    const mName = MONTHS_ES[sel.getMonth()];
    const sameMonth = sel.getMonth() === now.getMonth() && sel.getFullYear() === now.getFullYear();
    const label = sameMonth ? `${dName} ${dNum}` : `${dName} ${dNum} de ${mName}`;
    const badge = sameMonth ? `${cap(dName)} ${dNum}` : `${cap(dName)} ${dNum} ${mName.slice(0, 3)}`;
    input.value = '';

    recordCall('oficina', {
        officeSortKey: `${getISODateKey(sel)}-2`,
        reportSingular: `retira el ${label}`,
        reportPlural: `retiran el ${label}`,
        crmPhrase: `Cliente confirma retiro en oficina el ${label}.`,
        detail: `Oficina · ${badge}`
    });
}

/* =========================================================================
   PORTAPAPELES Y COLA
   ========================================================================= */
async function pasteFromClipboard() {
    const input = $('client-name');
    try {
        const clip = await navigator.clipboard?.readText();
        if (clip?.trim()) {
            input.value = state.lastAutoClip = formatTitleCase(clip);
            return showToast(`Pegado: ${input.value}`);
        }
    } catch {}
    input.focus();
    showToast('Mantén presionado el campo y toca "Pegar"');
}

async function tryAutoPasteOnReturn() {
    const input = $('client-name');
    if (input.value.trim() || state.queue.length || state.editingId) return;
    try {
        const clip = await navigator.clipboard?.readText();
        const clean = clip ? formatTitleCase(clip) : '';
        if (clean.length >= 3 && clean.length <= 50 && clean !== state.lastAutoClip && !/^(Cliente |Se |Buenos|Buenas)/.test(clean)) {
            input.value = state.lastAutoClip = clean;
            showToast(`Capturado del portapapeles: ${clean}`);
        }
    } catch {}
}

function copyToClipboard(text) {
    if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
    fallbackCopy(text);
}

function fallbackCopy(text) {
    const ta = Object.assign(document.createElement('textarea'), { value: text, style: 'position:fixed;opacity:0' });
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch {}
    ta.remove();
}

function clearClientInput() {
    $('client-name').value = '';
    state.editingId = null;
    $('editing-tag').classList.add('hidden');
    $('client-name').focus();
}

const openBatchDrawer = () => { $('batch-modal').classList.remove('hidden'); setTimeout(() => $('batch-textarea').focus(), 80); };
const closeBatchDrawer = () => $('batch-modal').classList.add('hidden');

function loadBatchNames() {
    const list = $('batch-textarea').value.split(/\r?\n/).map(formatTitleCase).filter(n => n.length >= 2);
    if (!list.length) return showToast('Escribe o pega al menos un nombre');
    state.queue = list;
    $('batch-textarea').value = '';
    closeBatchDrawer();
    syncQueueUI();
}

const advanceQueue = (skip = false) => { if (skip && state.queue.length) state.queue.shift(); syncQueueUI(); };
const clearQueue = () => { state.queue = []; syncQueueUI(); clearClientInput(); };

function syncQueueUI() {
    const strip = $('queue-strip');
    if (state.queue.length) {
        strip.classList.remove('hidden');
        $('queue-label').textContent = `En cola: ${state.queue.length} pendiente${state.queue.length === 1 ? '' : 's'}`;
        $('client-name').value = state.queue[0];
    } else {
        strip.classList.add('hidden');
    }
}

/* =========================================================================
   REGISTRO DE GESTIONES
   ========================================================================= */
function toggleDrawer(id) {
    ['drawer-oficina', 'drawer-novedad'].forEach(d => $(d).classList.toggle('hidden', d !== id ? true : undefined));
}

function submitNovedad() {
    const note = $('novedad-note-input').value.trim();
    $('novedad-note-input').value = '';
    recordCall('novedad', { note });
}

function recordCall(status, extra = {}) {
    const input = $('client-name');
    if (!input.value.trim()) { input.focus(); return showToast('Escribe o pega el nombre del cliente'); }

    const name = formatTitleCase(input.value);
    state.undoState = { records: structuredClone(state.records), queue: [...state.queue], name };

    const cleanNote = extra.note?.trim() || '';
    const map = {
        confirmado: ['Cliente confirma pedido y datos de entrega.', 'Confirmado'],
        oficina: [extra.crmPhrase, extra.detail],
        novedad: [cleanNote ? `Cliente contactado con novedad: ${cleanNote}.` : 'Cliente contactado; se reporta novedad en el pedido.', cleanNote ? `Novedad · ${cleanNote}` : 'Novedad'],
        no_contesta: ['Se realiza llamada de confirmación, cliente no contesta.', 'No contesta']
    };
    const [crmNote, detail] = map[status];

    const entry = {
        id: state.editingId || Date.now().toString(),
        name, status, detail,
        officeSortKey: extra.officeSortKey || '',
        reportSingular: extra.reportSingular || '',
        reportPlural: extra.reportPlural || '',
        novedadNote: cleanNote,
        time: new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })
    };

    if (state.editingId) {
        const idx = state.records.findIndex(r => r.id === state.editingId);
        if (idx !== -1) state.records[idx] = entry;
        state.editingId = null;
        $('editing-tag').classList.add('hidden');
    } else {
        const idx = state.records.findIndex(r => r.name.toLowerCase() === name.toLowerCase());
        idx !== -1 ? (state.records[idx] = entry) : state.records.unshift(entry);
    }

    copyToClipboard(crmNote);
    $('drawer-oficina').classList.add('hidden');
    $('drawer-novedad').classList.add('hidden');

    if (state.queue.length) {
        if (state.queue[0].toLowerCase() === name.toLowerCase()) state.queue.shift();
        syncQueueUI();
        if (!state.queue.length) input.value = '';
    } else {
        input.value = '';
    }

    store.set(KEY_RECORDS, state.records);
    renderAll();
    showToast(`Guardado (${name}) · Nota CRM copiada`, true);
}

function undoLast() {
    if (!state.undoState) return;
    state.records = state.undoState.records;
    state.queue = state.undoState.queue;
    $('client-name').value = state.undoState.name;
    state.undoState = null;
    store.set(KEY_RECORDS, state.records);
    syncQueueUI();
    renderAll();
    showToast('Registro deshecho');
}

function editEntry(id) {
    const item = state.records.find(r => r.id === id);
    if (!item) return;
    state.editingId = id;
    $('client-name').value = item.name;
    $('editing-tag').classList.remove('hidden');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    showToast(`Editando a ${item.name}: elige el nuevo estado`);
}

function deleteEntry(id) {
    state.undoState = { records: structuredClone(state.records), queue: [...state.queue], name: '' };
    state.records = state.records.filter(r => r.id !== id);
    store.set(KEY_RECORDS, state.records);
    renderAll();
    showToast('Registro eliminado', true);
}

/* =========================================================================
   REPORTE WHATSAPP
   ========================================================================= */
function generateNaturalReport() {
    const now = new Date();
    const h = now.getHours();
    const greeting = h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches';
    const header = `${greeting}, comparto el reporte de gestión de hoy (${DAYS_ES[now.getDay()]} ${now.getDate()} de ${MONTHS_ES[now.getMonth()]}):`;

    if (!state.records.length) return `${header}\n\nAún no hay gestiones registradas.`;

    const chrono = [...state.records].reverse();
    const byStatus = st => chrono.filter(r => r.status === st);
    const [conf, ofic, nov, noAns] = ['confirmado', 'oficina', 'novedad', 'no_contesta'].map(byStatus);
    const blocks = [header];

    if (conf.length) blocks.push(`*Confirmados (${conf.length}):*\n${conf.map(r => r.name).join(', ')}.`);

    if (ofic.length) {
        const groups = new Map();
        ofic.forEach(item => {
            const key = item.officeSortKey || item.reportSingular;
            if (!groups.has(key)) groups.set(key, { sortKey: key, singular: item.reportSingular, plural: item.reportPlural, names: [] });
            groups.get(key).names.push(item.name);
        });
        const lines = [...groups.values()]
            .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
            .map(g => `- ${g.names.length} ${g.names.length === 1 ? g.singular : g.plural} (${g.names.join(', ')})`);
        blocks.push(`*Retiros en oficina:*\n${lines.join('\n')}`);
    }

    if (nov.length) blocks.push(`*Novedades (${nov.length}):*\n${nov.map(r => r.novedadNote ? `${r.name} (${r.novedadNote})` : r.name).join(', ')}.`);
    if (state.prefs.includeNoAnswer && noAns.length) blocks.push(`*No contestan (${noAns.length}):*\n${noAns.map(r => r.name).join(', ')}.`);

    blocks.push(`Total gestionados: ${state.records.length}.`);
    return blocks.join('\n\n');
}

const renderReport = () => { $('report-output').textContent = generateNaturalReport(); };

function copyReport() {
    if (!state.records.length) return showToast('No hay registros para copiar');
    copyToClipboard(generateNaturalReport());
    showToast('Reporte copiado al portapapeles');
}

function sendViaWhatsApp() {
    if (!state.records.length) return showToast('Registra al menos una llamada antes de enviar');
    const text = encodeURIComponent(generateNaturalReport());
    const phone = (state.prefs.bossPhone || DEFAULT_BOSS_PHONE).replace(/\D/g, '');
    window.open(phone ? `https://wa.me/${phone}?text=${text}` : `https://api.whatsapp.com/send?text=${text}`, '_blank');
}

/* =========================================================================
   REINICIO DEL DÍA, RENDERIZADO Y NAVEGACIÓN
   ========================================================================= */
function askClearConfirmation() {
    if (!state.records.length) return showToast('La bitácora ya está vacía');
    $('clear-day-controls').innerHTML = `
        <div class="row-gap-md">
            <button type="button" class="text-xs text-muted" onclick="resetClearControls()">Cancelar</button>
            <button type="button" class="link-terra fw-600" onclick="executeClearDay()">Confirmar limpieza</button>
        </div>`;
}

const resetClearControls = () => { $('clear-day-controls').innerHTML = `<button type="button" class="link-terra" onclick="askClearConfirmation()">Limpiar día</button>`; };

function executeClearDay() {
    Object.assign(state, { records: [], queue: [], editingId: null, undoState: null });
    store.set(KEY_RECORDS, []);
    syncQueueUI();
    renderAll();
    resetClearControls();
    switchView('registro');
    showToast('Bitácora limpia para el nuevo día');
}

function renderAll() {
    const n = state.records.length;
    $('nav-count').textContent = n;
    $('daily-total-label').textContent = `${n} ${n === 1 ? 'registro' : 'registros'}`;

    const themes = { confirmado: 't-olive', oficina: 't-terra', novedad: 't-ochre', no_contesta: 't-stone' };
    $('records-list').innerHTML = n ? state.records.map(r => `
        <div class="record-item ${themes[r.status] || 't-stone'}">
            <div class="record-main">
                <div class="row-gap-sm"><span class="dot dot--sm"></span><p class="record-name">${r.name}</p></div>
                <p class="record-meta">${r.detail} · ${r.time}</p>
            </div>
            <div class="row-gap-md text-xs shrink-0">
                <button type="button" class="icon-action edit-btn" onclick="editEntry('${r.id}')" aria-label="Modificar">
                    <svg width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" d="M17 3a2.85 2.85 0 114 4L7.5 20.5 2 22l1.5-5.5L17 3z"/>
                    </svg>
                </button>
                <button type="button" class="icon-action del-btn" onclick="deleteEntry('${r.id}')" aria-label="Eliminar">
                    <svg width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" d="M3 6h18M8 6V4a1 1 0 011-1h6a1 1 0 011 1v2m2 0v13a2 2 0 01-2 2H8a2 2 0 01-2-2V6h12z"/>
                    </svg>
                </button>            </div>
        </div>`).join('') : `<p class="empty-msg">Sin llamadas registradas todavía.</p>`;

    renderReport();
}

function switchView(view) {
    const isRep = view === 'reporte';
    if (isRep) { renderReport(); resetClearControls(); }
    $('view-registro').classList.toggle('hidden', isRep);
    $('view-reporte').classList.toggle('hidden', !isRep);
    $('tab-btn-registro').classList.toggle('active', !isRep);
    $('tab-btn-reporte').classList.toggle('active', isRep);
}

const toggleSettingsPanel = () => $('settings-panel').classList.toggle('hidden');

function showToast(msg, canUndo = false) {
    $('toast-message').textContent = msg;
    $('toast-undo').classList.toggle('hidden', !(canUndo && state.undoState));
    $('toast-bar').classList.remove('toast-bar--off');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $('toast-bar').classList.add('toast-bar--off'), 4500);
}