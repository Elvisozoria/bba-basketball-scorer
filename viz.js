// Pestaña de visualización: box score, filtros, shot chart y play-by-play en 3D.
import {
    normalizeGame, teamInfo, playerDisplay, playerInfo,
    filterEvents, buildTimeline, itemAt, eventProgress, baseDurationFor,
    eventView, lineupFor, shotSummary, zoneBreakdown, pct, fmt,
    QUARTER_KEYS, SHOT_TYPES, TYPE_OPTIONS, gameSecOf,
} from './viz-data.js';
import { createCourt } from './court3d.js';

const $ = id => document.getElementById(id);
const canvas = () => $('court3d');

// Diagnóstico visible: si algo falla, se muestra en pantalla en vez de dejar la cancha vacía.
function reportError(where, err) {
    const box = $('errBox');
    if (!box) return;
    box.hidden = false;
    box.textContent += `[${where}] ${err?.stack || err}\n\n`;
    console.error(where, err);
}
window.addEventListener('error', e => reportError('error', e.error || e.message));
window.addEventListener('unhandledrejection', e => reportError('promesa', e.reason));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const videoId = url => (String(url || '').match(/(?:youtu\.be\/|v=|embed\/|shorts\/|live\/)([\w-]{11})/) || [])[1];

const state = {
    game: null,
    source: '',
    court: null,
    filters: { team: 'all', player: 'all', type: 'all', q: 'all', zone: 'all', min: 0, max: 40 },
    visible: [],
    timeline: { items: [], total: 1 },
    baseDur: 300,
    speed: 1,
    storyW: 0,
    playing: false,
    scrubbing: false,
    activeId: null,
    currentItem: null,
    lastProgress: 0,
    lastFrame: 0,
    followFeed: true,
    selectedPlayer: null,
    sort: { key: 'pts', dir: -1 },
    tab: 'box',
    loopStarted: false,
    sbScore: [0, 0],
    fallback: null,
};

// ---------- Utilidades ----------
let toastTimer = 0;
function toast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 1800);
}

function clockText(e) {
    if (!e) return '10:00';
    return e.clock != null ? fmt(e.clock) : fmt(e.videoSec);
}

function option(value, label) {
    return `<option value="${esc(value)}">${esc(label)}</option>`;
}

function scoreText(a, b) { return `${a}–${b}`; }

// ---------- Carga ----------
async function boot() {
    let raw = null, source = '';
    try {
        const archivo = new URLSearchParams(location.search).get('archivo');
        if (archivo) {
            const r = await fetch(archivo);
            if (!r.ok) throw new Error('No se encontró ' + archivo);
            raw = await r.json();
            source = archivo.replace(/^.*\//, '');
        }
        if (!raw) {
            const last = localStorage.getItem('bba-anotador:ultimo');
            if (last) {
                const key = 'bba-anotador:' + (videoId(last) || 'sin-video');
                const saved = localStorage.getItem(key);
                if (saved) { raw = JSON.parse(saved); source = 'Juego actual del anotador'; }
            }
        }
        if (!raw) {
            const r = await fetch('juego-final.json');
            if (!r.ok) throw new Error('No se encontró juego-final.json');
            raw = await r.json();
            source = 'Demo · Lobos vs Terminators';
        }
        setGame(raw, source);
    } catch (err) {
        console.error(err);
        $('gameTitle').textContent = 'No se pudo cargar el juego';
        toast('Abre el anotador y exporta/importa un juego para visualizarlo.');
    }
}

function setupCourt() {
    if (state.court) state.court.dispose();
    const old = canvas();
    if (old) {
        const fresh = old.cloneNode(false);
        old.replaceWith(fresh);
    }
    state.court = createCourt($('courtWrap'), {
        canvas: canvas(),
        teamA: state.game.teamA,
        teamB: state.game.teamB,
        onShotClick: id => seekToEvent(id, true),
    });
    state.court.setGame(state.game);
}

function setGame(raw, source) {
    const game = normalizeGame(raw, source);
    state.game = game;
    state.source = source || '';
    state.playing = false;
    state.storyW = 0;
    state.activeId = null;
    state.currentItem = null;
    state.lastProgress = 0;
    state.selectedPlayer = null;
    state.sbScore = [0, 0];

    const A = teamInfo(game.teamA), B = teamInfo(game.teamB);
    document.documentElement.style.setProperty('--teamA', A.accent);
    document.documentElement.style.setProperty('--teamB', B.accent);
    $('gameTitle').textContent = `${A.name} ${game.score[game.teamA]} – ${game.score[game.teamB]} ${B.name}`;
    $('gameSource').textContent = `${source || ''} · ${game.events.length} jugadas`;
    $('sbA').innerHTML = `<span class="team-dot" style="background:${A.accent}"></span>
        <div class="team-id"><b class="team-abbr">${esc(A.short || A.name.slice(0, 3))}</b><span class="team-full">${esc(A.name)}</span></div>
        <div class="team-pts">0</div>`;
    $('sbB').innerHTML = `<div class="team-pts">0</div>
        <div class="team-id"><b class="team-abbr">${esc(B.short || B.name.slice(0, 3))}</b><span class="team-full">${esc(B.name)}</span></div>
        <span class="team-dot" style="background:${B.accent}"></span>`;
    $('sbA').style.setProperty('--team', A.accent);
    $('sbB').style.setProperty('--team', B.accent);

    const maxMinute = Math.max(40, Math.ceil(game.maxMinute));
    state.filters = { team: 'all', player: 'all', type: 'all', q: 'all', zone: 'all', min: 0, max: maxMinute };
    $('fMin').max = maxMinute; $('fMax').max = maxMinute;
    $('fMin').value = 0; $('fMax').value = maxMinute;

    populateFilters();
    setupCourt();
    applyFilters({ seek: true });
    // Un frame síncrono: deja la cancha dibujada aunque la pestaña esté en segundo plano.
    const first = state.visible[0];
    if (first && state.court) {
        state.court.setEvent(first, .35, lineupFor(game, first), .016);
        state.court.snap();
        state.court.render();
    }

    // Enlace directo a una jugada: viz.html?event=<id> o viz.html?orden=<n>.
    const params = new URLSearchParams(location.search);
    const evId = params.get('event');
    const orden = params.get('orden');
    if (evId || orden != null) {
        const ev = evId ? state.visible.find(e => e.id === evId)
            : state.visible[Number(orden)] || null;
        const frame = clamp(Number(params.get('frame') ?? .35), 0, 1);
        if (ev) {
            const item = state.timeline.items.find(x => x.e.id === ev.id);
            if (item) {
                state.storyW = item.wStart + item.wDur * frame;
                state.lastProgress = frame;
                activateItem(item);
                state.court.setEvent(ev, frame, lineupFor(game, ev), .016);
                state.court.snap();
                state.court.render();
            }
        }
    }
    const tab = params.get('tab');
    if (tab === 'chart' || tab === 'box') switchTab(tab);

    $('gameTitle').title = `${game.title} · ${source || ''}`;
    if (!game.events.length) toast('Ese juego no tiene jugadas para visualizar.');
    if (!state.loopStarted) {
        state.loopStarted = true;
        state.lastFrame = performance.now();
        requestAnimationFrame(loop);
    }
}

// ---------- Filtros ----------
function populateFilters() {
    const g = state.game;
    const A = teamInfo(g.teamA), B = teamInfo(g.teamB);

    $('fTeam').innerHTML = option('all', 'Todos') + option(g.teamA, A.name) + option(g.teamB, B.name);
    $('fTeam').value = state.filters.team;

    $('fType').innerHTML = TYPE_OPTIONS.map(([v, l]) => option(v, l)).join('');
    $('fType').value = state.filters.type;

    const qs = QUARTER_KEYS.filter(k => g.events.some(e => String(e.q) === k) || g.quarters[k] != null);
    $('fQ').innerHTML = option('all', 'Todos') + qs.map(k => option(k, k === '5' ? 'Prórroga' : `C${k}`)).join('');
    $('fQ').value = state.filters.q;

    const zones = [...new Set(g.events.map(e => e.zone).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    $('fZone').innerHTML = option('all', 'Todas') + zones.map(z => option(z, z)).join('');
    $('fZone').value = state.filters.zone;

    $('fMin').value = state.filters.min;
    $('fMax').value = state.filters.max;
    syncPlayerOptions();
}

function syncPlayerOptions() {
    const g = state.game;
    if (!g) return;
    const team = state.filters.team;
    const names = [...new Set(g.events
        .filter(e => e.player && (team === 'all' || e.team === team))
        .map(e => e.player))].sort((a, b) => playerDisplay(a).localeCompare(playerDisplay(b)));
    const current = state.filters.player;
    $('fPlayer').innerHTML = option('all', 'Todos') + names.map(n => {
        const info = playerInfo(n);
        return option(n, `${info.number ? '#' + info.number + ' ' : ''}${playerDisplay(n)}`);
    }).join('');
    $('fPlayer').value = (current === 'all' || names.includes(current)) ? current : 'all';
}

function readFilters() {
    const g = state.game;
    const maxMinute = Math.max(40, Math.ceil(g.maxMinute));
    let min = Number($('fMin').value);
    let max = Number($('fMax').value);
    if (!Number.isFinite(min)) min = 0;
    if (!Number.isFinite(max)) max = maxMinute;
    min = clamp(min, 0, maxMinute);
    max = clamp(max, 0, maxMinute);
    if (min > max) [min, max] = [max, min];
    $('fMin').value = min; $('fMax').value = max;
    return {
        team: $('fTeam').value || 'all',
        player: $('fPlayer').value || 'all',
        type: $('fType').value || 'all',
        q: $('fQ').value || 'all',
        zone: $('fZone').value || 'all',
        min, max,
    };
}

function applyFilters({ seek = false } = {}) {
    const g = state.game;
    if (!g) return;
    const filters = readFilters();
    state.filters = filters;
    state.selectedPlayer = filters.player !== 'all' ? filters.player : null;

    state.visible = filterEvents(g, filters);
    state.timeline = buildTimeline(state.visible);
    state.baseDur = baseDurationFor(state.visible.length);

    state.court?.setShots(state.visible.filter(e => SHOT_TYPES.has(e.t) && e.x != null && e.y != null));

    renderFeed();
    renderBox();
    renderQuarterTable();
    renderShotChart();
    renderChartQuick();
    renderTicks();
    updateSpeedLabels();
    updateFilterCount();

    const prevId = state.activeId;
    const prevProgress = state.lastProgress;
    if (!state.visible.length) {
        state.activeId = null;
        state.currentItem = null;
        state.storyW = 0;
        state.playing = false;
        updatePlayButton();
        showEmptyCourt();
        updateEmptyTransport();
        state.court?.render();
        return;
    }

    if (seek || !prevId || !state.visible.some(e => e.id === prevId)) {
        seekToEvent(state.visible[0].id, false);
    } else {
        const item = state.timeline.items.find(x => x.e.id === prevId);
        if (item) {
            state.currentItem = item;
            state.storyW = item.wStart + item.wDur * clamp(prevProgress || .01, 0, .95);
            activateItem(item);
        } else {
            seekToEvent(state.visible[0].id, false);
        }
    }
    state.lastFrame = performance.now();
    state.court?.render();
}

function updateFilterCount() {
    const total = state.game?.events.length || 0;
    const n = state.visible.length;
    const f = state.filters;
    $('filterCount').textContent = `${n} de ${total} jugadas`;
    const active = f.team !== 'all' || f.player !== 'all' || f.type !== 'all' || f.q !== 'all' || f.zone !== 'all' || f.min > 0 || f.max < Math.max(40, Math.ceil(state.game?.maxMinute || 40));
    $('feedSub').textContent = active ? `Filtrado · ${n} jugadas` : `Todas las jugadas · ${n}`;
}

// ---------- Navegación temporal ----------
function seekToEvent(id, play = false) {
    const item = state.timeline.items.find(x => x.e.id === id);
    if (!item) return;
    state.storyW = item.wStart + (play ? .0001 : item.wDur * .35);
    state.playing = !!play;
    state.lastFrame = performance.now();
    state.lastProgress = play ? 0 : .35;
    activateItem(item);
    updatePlayButton();
    if (state.court) {
        state.court.setEvent(item.e, state.lastProgress, lineupFor(state.game, item.e), .016);
        state.court.snap();
        state.court.render();
    }
}

function stepEvent(dir) {
    if (!state.visible.length) return;
    const idx = state.currentItem ? state.timeline.items.findIndex(x => x.e.id === state.currentItem.e.id) : -1;
    const target = state.timeline.items[clamp(idx + dir, 0, state.timeline.items.length - 1)];
    if (target) seekToEvent(target.e.id, true);
}

function restart() {
    if (!state.visible.length) return;
    const first = state.visible[0];
    state.storyW = 0;
    state.playing = true;
    state.lastFrame = performance.now();
    state.lastProgress = 0;
    activateItem(state.timeline.items[0]);
    updatePlayButton();
    if (first) {
        // deja el reloj listo aunque la primera jugada no empiece en 0
        state.court?.setEvent(first, 0, lineupFor(state.game, first), 0);
    }
}

function togglePlay() {
    if (!state.visible.length) return;
    if (!state.playing && state.storyW >= state.timeline.total - 1e-6) {
        state.storyW = 0;
        state.lastProgress = 0;
    }
    state.playing = !state.playing;
    state.lastFrame = performance.now();
    updatePlayButton();
}

function updatePlayButton() {
    const b = $('play');
    b.textContent = state.playing ? '⏸' : '▶';
    b.classList.toggle('playing', state.playing);
    b.title = state.playing ? 'Pausar (Espacio)' : 'Reproducir (Espacio)';
    b.setAttribute('aria-label', b.title);
    const st = $('sbStatus');
    if (st) {
        if (state.storyW >= state.timeline.total - 1e-6 && state.visible.length) st.textContent = 'FINAL';
        else st.textContent = state.playing ? 'EN JUEGO' : 'REPLAY';
    }
}

function loop(ts) {
    const dt = clamp((ts - state.lastFrame) / 1000 || 0, 0, .1);
    state.lastFrame = ts;
    const g = state.game;
    if (!g || !state.visible.length) {
        if (panels.stage) state.court?.render();
        requestAnimationFrame(loop);
        return;
    }

    if (state.playing) {
        const unitsPerSec = state.timeline.total / (state.baseDur / state.speed);
        state.storyW += dt * unitsPerSec;
        if (state.storyW >= state.timeline.total) {
            state.storyW = state.timeline.total;
            state.playing = false;
            updatePlayButton();
        }
    }

    const item = itemAt(state.timeline.items, state.storyW);
    if (item) {
        const progress = eventProgress(item, state.storyW);
        state.lastProgress = progress;
        state.court?.setEvent(item.e, progress, lineupFor(g, item.e), dt);
        if (state.activeId !== item.e.id) activateItem(item);
        updateLive(item, progress);
    }
    if (panels.stage) state.court?.render();
    requestAnimationFrame(loop);
}

function updateLive(item, progress) {
    const g = state.game;
    const e = item.e;
    const score = g.scoreMap.get(e.id) || [0, 0];
    $('sbA').querySelector('.team-pts').textContent = score[0];
    $('sbB').querySelector('.team-pts').textContent = score[1];
    $('sbQ').textContent = `C${e.q}`;
    $('sbClock').textContent = clockText(e);
    $('storyQ').textContent = `C${e.q}`;
    $('storyClock').textContent = clockText(e);
    if (!state.scrubbing) $('scrub').value = state.storyW / state.timeline.total;
}

function updateEmptyTransport() {
    $('sbA').querySelector('.team-pts').textContent = 0;
    $('sbB').querySelector('.team-pts').textContent = 0;
    $('sbQ').textContent = '—';
    $('sbClock').textContent = '—';
    $('sbStatus').textContent = 'SIN JUGADAS';
    $('storyQ').textContent = '—';
    $('storyClock').textContent = '—';
    $('scrub').value = 0;
}

function showEmptyCourt() {
    const g = state.game;
    const fallback = {
        id: 'idle', t: 'hold', team: g.teamA,
        player: g.lineups.initial[g.teamA]?.[0] || null,
        q: 1, clock: 600, videoSec: 0, x: null, y: null, order: 0,
    };
    state.fallback = fallback;
    state.court?.setEvent(fallback, .7, g.lineups.initial, 0);
}

// ---------- Activación de una jugada ----------
function activateItem(item) {
    if (!item) return;
    state.activeId = item.e.id;
    state.currentItem = item;
    state.lastProgress = 0;
    const g = state.game;
    const e = item.e;
    const score = g.scoreMap.get(e.id) || [0, 0];

    // Feed activo
    document.querySelectorAll('.play-row.active').forEach(el => el.classList.remove('active'));
    const row = document.querySelector(`.play-row[data-id="${CSS.escape(e.id)}"]`);
    if (row) {
        row.classList.add('active');
        if (state.followFeed && state.playing) row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }

    // Marcador (con pequeño rebote si anotó)
    const prev = state.sbScore;
    $('sbA').querySelector('.team-pts').textContent = score[0];
    $('sbB').querySelector('.team-pts').textContent = score[1];
    if (prev[0] !== score[0] || prev[1] !== score[1]) {
        const side = score[0] !== prev[0] ? $('sbA') : $('sbB');
        side.classList.remove('bump'); void side.offsetWidth; side.classList.add('bump');
        setTimeout(() => side.classList.remove('bump'), 520);
    }
    state.sbScore = score;
    $('sbQ').textContent = `C${e.q}`;
    $('sbClock').textContent = clockText(e);
    $('sbStatus').textContent = state.storyW >= state.timeline.total - 1e-6 ? 'FINAL' : state.playing ? 'EN JUEGO' : 'REPLAY';
    $('storyQ').textContent = `C${e.q}`;
    $('storyClock').textContent = clockText(e);
    $('scrub').value = state.storyW / state.timeline.total;

    renderCallout(item);
    highlightChartShot(e);
    state.court?.highlightShot(SHOT_TYPES.has(e.t) ? e.id : null);
}

function renderCallout(item) {
    const e = item.e;
    const v = eventView(state.game, e);
    const team = teamInfo(e.team);
    const el = $('callout');
    const score = state.game.scoreMap.get(e.id) || [0, 0];
    const typeMap = {
        p2m: 'CANASTA', p3m: 'TRIPLE', ftm: 'TIRO LIBRE', p2f: 'FALLO', p3f: 'FALLO', ftf: 'FALLO',
        oreb: 'REBOTE OFENSIVO', dreb: 'REBOTE DEFENSIVO', ast: 'ASISTENCIA', stl: 'ROBO',
        tov: 'PÉRDIDA', blk: 'TAPÓN', fc: 'FALTA', fr: 'FALTA RECIBIDA', in: 'CAMBIO', out: 'CAMBIO',
    };
    el.className = `callout show ${v.tone}`;
    el.innerHTML = `
        <div class="top">
            <span class="type">${esc(team.short || team.name)} · ${typeMap[e.t] || 'JUGADA'}
                ${v.points ? `<span style="color:var(--good)">· +${v.points}</span>` : ''}</span>
            <span class="points">${scoreText(score[0], score[1])}</span>
        </div>
        <div class="who">${esc(v.head)} <span class="what">${esc(v.action)}</span><span class="num">J${e.order + 1}</span></div>
        ${v.detail ? `<div class="detail">${esc(v.detail)}</div>` : ''}`;
    el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop');
}

function highlightChartShot(e) {
    document.querySelectorAll('#shotChart .shot.active').forEach(x => x.classList.remove('active'));
    if (SHOT_TYPES.has(e.t)) {
        const node = document.querySelector(`#shotChart .shot[data-id="${CSS.escape(e.id)}"]`);
        if (node) node.classList.add('active');
    }
}

// ---------- Play by play ----------
function renderFeed() {
    const g = state.game;
    const feed = $('feed');
    if (!state.visible.length) {
        feed.innerHTML = `<div class="feed-empty">No hay jugadas con esos filtros.<br><span class="muted">Prueba con “Limpiar”.</span></div>`;
        return;
    }
    let html = '';
    let lastQ = null;
    for (const e of state.visible) {
        if (e.q !== lastQ) {
            lastQ = e.q;
            const qs = g.quarterScores[e.q] || {};
            const qa = qs[g.teamA] ?? 0, qb = qs[g.teamB] ?? 0;
            html += `<div class="feed-q"><span>${e.q === '5' ? 'Prórroga' : 'Cuarto ' + e.q}</span><b>${scoreText(qa, qb)}</b></div>`;
        }
        const v = eventView(g, e);
        const t = teamInfo(e.team);
        const score = g.scoreMap.get(e.id) || [0, 0];
        const cls = [e.t === 'in' || e.t === 'out' ? 'sub' : '', e.t === 'ast' ? 'ast' : ''].filter(Boolean).join(' ');
        html += `<button class="play-row ${cls}" data-id="${esc(e.id)}" style="--c:${t.accent}" role="listitem">
            <span class="play-color"></span>
            <span class="play-time"><b>C${e.q}</b>${clockText(e)}</span>
            <span class="play-main">
                <span class="play-line"><b>${esc(v.head)}</b> <span class="verb">${esc(v.action)}</span></span>
                <span class="play-detail">${esc(v.detail || (v.points ? `suma ${v.points} punto${v.points > 1 ? 's' : ''}` : ''))}</span>
            </span>
            <span class="play-score${v.points ? ' scored' : ''}">${scoreText(score[0], score[1])}</span>
        </button>`;
    }
    feed.innerHTML = html;
    if (state.activeId) {
        const row = document.querySelector(`.play-row[data-id="${CSS.escape(state.activeId)}"]`);
        if (row) row.classList.add('active');
    }
}

// ---------- Box score ----------
function sortRows(rows) {
    const key = state.sort.key, dir = state.sort.dir;
    const map = { fg: 'fgm', tp: 'tpm', ft: 'ftm' };
    const v = r => {
        if (key === 'name') return playerDisplay(r.player);
        if (key === 'min') return r.min || 0;
        return r[map[key] || key] || 0;
    };
    return [...rows].sort((a, b) => {
        const va = v(a), vb = v(b);
        if (typeof va === 'string') return va.localeCompare(vb) * dir;
        return (va - vb) * dir;
    });
}

function sortMark(key) {
    if (state.sort.key !== key) return '';
    return state.sort.dir < 0 ? ' ↓' : ' ↑';
}

function statCell(made, att, percent) {
    return `<span class="stat-main">${made}-${att}</span><span class="stat-pct">${percent}</span>`;
}

function renderBox() {
    const g = state.game;
    if (!g) return;
    const teams = [g.teamA, g.teamB];
    let html = '';
    for (const name of teams) {
        const t = teamInfo(name);
        const box = g.box[name];
        const rows = sortRows(box.rows);
        const tot = box.totals;
        html += `<section class="box-team" style="--c:${t.accent}">
            <div class="box-team-head">
                <span class="dot"></span><h3>${esc(t.name)}</h3>
                <span class="box-total"><b>${tot.pts}</b> pts · ${rows.length} jugadores</span>
            </div>
            <table class="box-table">
                <thead><tr>
                    <th data-sort="name">Jugador${sortMark('name')}</th>
                    <th data-sort="min" title="Minutos estimados">MIN≈${sortMark('min')}</th>
                    <th data-sort="pts">PTS${sortMark('pts')}</th>
                    <th data-sort="fg">TC${sortMark('fg')}</th>
                    <th data-sort="tp">3P${sortMark('tp')}</th>
                    <th data-sort="ft">TL${sortMark('ft')}</th>
                    <th data-sort="reb">REB${sortMark('reb')}</th>
                    <th data-sort="ast">AST${sortMark('ast')}</th>
                    <th data-sort="stl">ROB${sortMark('stl')}</th>
                    <th data-sort="blk">TAP${sortMark('blk')}</th>
                    <th data-sort="tov">PER${sortMark('tov')}</th>
                    <th data-sort="fc">FC${sortMark('fc')}</th>
                </tr></thead>
                <tbody>${rows.map(r => {
                    const info = playerInfo(r.player);
                    const sel = state.selectedPlayer === r.player ? ' selected' : '';
                    return `<tr data-player="${esc(r.player)}" class="${sel}" style="--c:${t.accent}" title="Filtrar por ${esc(playerDisplay(r.player))}">
                        <td><span class="pname"><span class="pnum">#${esc(info.number || '—')}</span><b>${esc(playerDisplay(r.player))}</b></span></td>
                        <td title="Minutos estimados">${Math.round(r.min)}</td>
                        <td class="pts">${r.pts}</td>
                        <td>${statCell(r.fgm, r.fga, pct(r.fgm, r.fga))}</td>
                        <td>${statCell(r.tpm, r.tpa, pct(r.tpm, r.tpa))}</td>
                        <td>${statCell(r.ftm, r.fta, pct(r.ftm, r.fta))}</td>
                        <td><span class="stat-main">${r.reb}</span><span class="stat-pct">${r.oreb}-${r.dreb}</span></td>
                        <td>${r.ast}</td><td>${r.stl}</td><td>${r.blk}</td><td>${r.tov}</td><td>${r.fc}</td>
                    </tr>`;
                }).join('')}</tbody>
                <tfoot><tr>
                    <td>TOTAL</td><td>${Math.round(tot.min)}</td><td class="pts">${tot.pts}</td>
                    <td>${statCell(tot.fgm, tot.fga, pct(tot.fgm, tot.fga))}</td>
                    <td>${statCell(tot.tpm, tot.tpa, pct(tot.tpm, tot.tpa))}</td>
                    <td>${statCell(tot.ftm, tot.fta, pct(tot.ftm, tot.fta))}</td>
                    <td><span class="stat-main">${tot.reb}</span><span class="stat-pct">${tot.oreb}-${tot.dreb}</span></td>
                    <td>${tot.ast}</td><td>${tot.stl}</td><td>${tot.blk}</td><td>${tot.tov}</td><td>${tot.fc}</td>
                </tr></tfoot>
            </table>
        </section>`;
    }
    $('boxScore').innerHTML = html;
}

function renderQuarterTable() {
    const g = state.game;
    if (!g) return;
    const qs = QUARTER_KEYS.filter(k => g.events.some(e => String(e.q) === k) || g.quarters[k] != null);
    if (!qs.length) qs.push('1');
    const totals = g.score;
    const winner = totals[g.teamA] === totals[g.teamB] ? null : (totals[g.teamA] > totals[g.teamB] ? g.teamA : g.teamB);
    const row = name => {
        const t = teamInfo(name);
        return `<tr class="${winner === name ? 'winner' : ''}">
            <td><span class="qdot" style="--c:${t.accent};background:${t.accent}"></span>${esc(t.name)}</td>
            ${qs.map(q => `<td>${g.quarterScores[q]?.[name] ?? 0}</td>`).join('')}
            <td class="total">${totals[name]}</td>
        </tr>`;
    };
    $('quarterTable').innerHTML = `<table>
        <thead><tr><th>Equipo</th>${qs.map(q => `<th>${q === '5' ? 'PR' : 'C' + q}</th>`).join('')}<th>T</th></tr></thead>
        <tbody>${row(g.teamA)}${row(g.teamB)}</tbody>
    </table>`;
}

// ---------- Shot chart ----------
function chartCourtSvg() {
    return `
        <rect class="court-bg" x="0" y="0" width="500" height="470" rx="8"/>
        <rect class="zone-fill" x="168.5" y="0" width="163" height="193"/>
        <rect class="zone-fill" x="0" y="0" width="30" height="103.7"/>
        <rect class="zone-fill" x="470" y="0" width="30" height="103.7"/>
        <rect x="0" y="400" width="500" height="70" fill="rgba(20,12,4,.10)"/>
        <g>
            <rect class="court-line" x="1.5" y="1.5" width="497" height="467" rx="2"/>
            <rect class="court-line" x="168.5" y="0" width="163" height="193"/>
            <circle class="court-line" cx="250" cy="193" r="60"/>
            <path class="court-line" d="M190 52.5 A60 60 0 0 0 310 52.5"/>
            <path class="court-faint" d="M208.3 52.5 A41.7 41.7 0 0 0 291.7 52.5"/>
            <path class="court-line" d="M30 0 V103.7 A225 225 0 0 0 470 103.7 V0"/>
            <line class="court-line" x1="220" y1="40" x2="280" y2="40" stroke-width="4"/>
            <circle cx="250" cy="52.5" r="7.5" fill="none" stroke="#e4572e" stroke-width="2.5"/>
            <path class="court-faint" d="M190 470 A60 60 0 0 1 310 470"/>
        </g>`;
}

function renderShotChart() {
    const g = state.game;
    if (!g) return;
    const shots = state.visible.filter(e => SHOT_TYPES.has(e.t) && e.x != null && e.y != null);
    const marks = shots.map(e => {
        const t = teamInfo(e.team);
        const color = t.accent;
        const made = e.t === 'p2m' || e.t === 'p3m';
        const x = e.x, y = e.y;
        const title = `${playerDisplay(e.player)} · ${made ? 'anotó' : 'falló'} ${e.t === 'p3m' || e.t === 'p3f' ? '3' : '2'} · ${e.zone || ''} · C${e.q} ${clockText(e)}`;
        if (made) {
            return `<g class="shot" data-id="${esc(e.id)}" tabindex="0" role="button" aria-label="${esc(title)}">
                <circle cx="${x}" cy="${y}" r="7" fill="${color}" fill-opacity=".9" stroke="#fff" stroke-width="1.5"><title>${esc(title)}</title></circle>
            </g>`;
        }
        return `<g class="shot" data-id="${esc(e.id)}" tabindex="0" role="button" aria-label="${esc(title)}">
            <path d="M${x - 5.5} ${y - 5.5} L${x + 5.5} ${y + 5.5} M${x + 5.5} ${y - 5.5} L${x - 5.5} ${y + 5.5}" fill="none" stroke="${color}" stroke-width="2.6" stroke-linecap="round"><title>${esc(title)}</title></path>
        </g>`;
    }).join('');
    $('shotChart').innerHTML = chartCourtSvg() + marks;
    highlightChartShot(state.currentItem?.e || { t: '' });

    const s = shotSummary(state.visible);
    $('chartSummary').innerHTML = `
        <div class="cs"><b>${s.fgm}<small>/${s.fga}</small></b><span>TC · ${pct(s.fgm, s.fga)}</span></div>
        <div class="cs"><b>${s.tpm}<small>/${s.tpa}</small></b><span>3P · ${pct(s.tpm, s.tpa)}</span></div>
        <div class="cs"><b>${s.ftm}<small>/${s.fta}</small></b><span>TL · ${pct(s.ftm, s.fta)}</span></div>
        <div class="cs"><b>${s.pts}</b><span>PTS</span></div>`;

    const zones = zoneBreakdown(state.visible).slice(0, 8);
    $('zoneBreakdown').innerHTML = zones.length ? zones.map(z => {
        const p = z.fga ? z.fgm / z.fga : 0;
        return `<div class="zone-row">
            <span class="zn" title="${esc(z.zone)}">${esc(z.zone)}</span>
            <span class="bar"><i style="width:${Math.round(p * 100)}%"></i></span>
            <span class="num">${z.fgm}-${z.fga}</span>
            <span class="pct">${pct(z.fgm, z.fga)}</span>
        </div>`;
    }).join('') : `<div class="feed-empty" style="padding:14px 6px">No hay tiros de campo con estos filtros.</div>`;

    $('chartLegend').innerHTML = `
        <span class="lg"><i style="background:${teamInfo(g.teamA).accent}"></i>${esc(teamInfo(g.teamA).name)}</span>
        <span class="lg"><i style="background:${teamInfo(g.teamB).accent}"></i>${esc(teamInfo(g.teamB).name)}</span>
        <span class="lg"><i style="background:${teamInfo(g.teamA).accent};border:1px solid #fff"></i>Anotado</span>
        <span class="lg" style="--c:#fff"><i class="x"></i>Fallado</span>
        <span class="muted" style="margin-left:auto">Los libres no se dibujan porque el anotador no guarda su ubicación.</span>`;
}

function renderChartQuick() {
    const types = [['all', 'Todos'], ['made', 'Anotados'], ['missed', 'Fallados'], ['p2', '2 pts'], ['p3', '3 pts'], ['ft', 'Libres']];
    $('chartQuick').innerHTML = types.map(([v, l]) =>
        `<button data-type="${v}" class="${state.filters.type === v ? 'active' : ''}">${l}</button>`).join('');
}

// ---------- Ticks / velocidad ----------
function renderTicks() {
    const wrap = $('qticks');
    if (!state.timeline.items.length) { wrap.innerHTML = ''; return; }
    const qs = [...new Set(state.timeline.items.map(x => String(x.e.q)))];
    wrap.innerHTML = qs.map(q => {
        const item = state.timeline.items.find(x => String(x.e.q) === q);
        const p = clamp(item.wStart / state.timeline.total * 100, 3, 97);
        return `<span style="left:${p}%">${q === '5' ? 'PR' : 'C' + q}</span>`;
    }).join('');
}

function updateSpeedLabels() {
    const sel = $('speed');
    for (const opt of sel.options) {
        const v = Number(opt.value);
        opt.textContent = `${v}× · ${fmt(state.baseDur / v)}`;
    }
    $('speedHint').textContent = `todo en ~${fmt(state.baseDur / state.speed)}`;
}

// ---------- Acciones de UI ----------
function setPlayerFilter(name) {
    if (!name) return;
    const same = state.selectedPlayer === name || $('fPlayer').value === name;
    $('fPlayer').value = same ? 'all' : name;
    applyFilters({ seek: false });
    if (!same) toast(`Filtrando por ${playerDisplay(name)}`);
}

function switchTab(tab) {
    state.tab = tab;
    document.querySelectorAll('.subtabs button').forEach(b => {
        const on = b.dataset.tab === tab;
        b.classList.toggle('active', on);
        b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    $('boxTab').classList.toggle('hidden', tab !== 'box');
    $('chartTab').classList.toggle('hidden', tab !== 'chart');
}

// ---------- Eventos ----------
$('fTeam').addEventListener('change', () => {
    state.filters.team = $('fTeam').value;
    syncPlayerOptions();
    state.filters.player = $('fPlayer').value;
    applyFilters({ seek: false });
});
$('fPlayer').addEventListener('change', () => applyFilters({ seek: false }));
$('fType').addEventListener('change', () => applyFilters({ seek: false }));
$('fQ').addEventListener('change', () => applyFilters({ seek: false }));
$('fZone').addEventListener('change', () => applyFilters({ seek: false }));
$('fMin').addEventListener('change', () => applyFilters({ seek: false }));
$('fMax').addEventListener('change', () => applyFilters({ seek: false }));
$('resetFilters').addEventListener('click', () => {
    const max = Math.max(40, Math.ceil(state.game?.maxMinute || 40));
    $('fTeam').value = 'all'; $('fPlayer').value = 'all'; $('fType').value = 'all';
    $('fQ').value = 'all'; $('fZone').value = 'all'; $('fMin').value = 0; $('fMax').value = max;
    state.filters = { team: 'all', player: 'all', type: 'all', q: 'all', zone: 'all', min: 0, max };
    syncPlayerOptions();
    applyFilters({ seek: true });
});

$('feed').addEventListener('click', e => {
    const row = e.target.closest('.play-row');
    if (row?.dataset.id) seekToEvent(row.dataset.id, true);
});

$('boxScore').addEventListener('click', e => {
    const th = e.target.closest('th[data-sort]');
    if (th) {
        const key = th.dataset.sort;
        if (state.sort.key === key) state.sort.dir *= -1;
        else state.sort = { key, dir: key === 'name' ? 1 : -1 };
        renderBox();
        return;
    }
    const tr = e.target.closest('tr[data-player]');
    if (tr) setPlayerFilter(tr.dataset.player);
});

$('chartQuick').addEventListener('click', e => {
    const b = e.target.closest('button[data-type]');
    if (!b) return;
    $('fType').value = b.dataset.type;
    applyFilters({ seek: false });
});
$('shotChart').addEventListener('click', e => {
    const g = e.target.closest('.shot');
    if (g?.dataset.id) seekToEvent(g.dataset.id, true);
});
$('shotChart').addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const g = e.target.closest('.shot');
    if (g?.dataset.id) { e.preventDefault(); seekToEvent(g.dataset.id, true); }
});
$('chartTab').addEventListener('pointermove', e => {
    const g = e.target.closest('#shotChart .shot');
    const tip = $('chartTip');
    if (!g?.dataset.id) { tip.hidden = true; return; }
    const ev = state.game.events.find(x => x.id === g.dataset.id);
    if (!ev) { tip.hidden = true; return; }
    const v = eventView(state.game, ev);
    const score = state.game.scoreMap.get(ev.id) || [0, 0];
    tip.innerHTML = `<b>${esc(v.head)}</b> ${esc(v.action)}<br><span class="tt-sub">${esc(v.detail || ev.zone || '')}</span><div class="tt-score">${scoreText(score[0], score[1])} · C${ev.q} ${clockText(ev)}</div>`;
    tip.hidden = false;
    const pad = 12;
    tip.style.left = `${Math.min(window.innerWidth - tip.offsetWidth - pad, e.clientX + 14)}px`;
    tip.style.top = `${Math.min(window.innerHeight - tip.offsetHeight - pad, e.clientY + 14)}px`;
});
$('chartTab').addEventListener('pointerleave', () => { $('chartTip').hidden = true; });

document.querySelectorAll('.subtabs button').forEach(b => b.addEventListener('click', () => switchTab(b.dataset.tab)));
$('speed').value = String(state.speed);
$('speed').addEventListener('change', () => {
    state.speed = Number($('speed').value) || 1;
    updateSpeedLabels();
    state.lastFrame = performance.now();
});
$('follow').addEventListener('change', () => { state.followFeed = $('follow').checked; });

// Tema compartido con el anotador (localStorage: bba-anotador:tema).
function setTheme(t) {
    document.documentElement.dataset.theme = t;
    try { localStorage.setItem('bba-anotador:tema', t); } catch {}
    const b = $('theme');
    if (b) {
        b.textContent = t === 'dark' ? '☀️' : '🌙';
        b.title = t === 'dark' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro';
    }
}
setTheme(document.documentElement.dataset.theme || 'dark');
$('theme')?.addEventListener('click', () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));
window.addEventListener('storage', e => { if (e.key === 'bba-anotador:tema' && e.newValue) setTheme(e.newValue); });

// Paneles independientes: jugadas, cancha 3D y box score se pueden mostrar solos o combinados.
const panelsKey = 'bba-viz:paneles';
const panels = (() => {
    try { return { feed: true, stage: true, stats: true, ...JSON.parse(localStorage.getItem(panelsKey) || '{}') }; }
    catch { return { feed: true, stage: true, stats: true }; }
})();
if (!panels.feed && !panels.stage && !panels.stats) panels.stage = true;
function applyPanels() {
    document.body.classList.toggle('hide-feed', !panels.feed);
    document.body.classList.toggle('hide-stage', !panels.stage);
    document.body.classList.toggle('hide-stats', !panels.stats);
    for (const [id, on] of [['toggleFeed', panels.feed], ['toggleStage', panels.stage], ['toggleStats', panels.stats]]) {
        const b = $(id);
        if (!b) continue;
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', String(on));
    }
    try { localStorage.setItem(panelsKey, JSON.stringify(panels)); } catch {}
    if (panels.stage) setTimeout(() => { state.court?.resize?.(); state.court?.render?.(); }, 0);
}
function togglePanel(key) {
    const visibleCount = [panels.feed, panels.stage, panels.stats].filter(Boolean).length;
    if (panels[key] && visibleCount <= 1) return toast('Debe quedar al menos un panel visible');
    panels[key] = !panels[key];
    applyPanels();
}
$('toggleFeed').addEventListener('click', () => togglePanel('feed'));
$('toggleStage').addEventListener('click', () => togglePanel('stage'));
$('toggleStats').addEventListener('click', () => togglePanel('stats'));
applyPanels();

$('play').addEventListener('click', togglePlay);
$('prev').addEventListener('click', () => stepEvent(-1));
$('next').addEventListener('click', () => stepEvent(1));
$('restart').addEventListener('click', restart);
$('scrub').addEventListener('pointerdown', () => { state.scrubbing = true; });
$('scrub').addEventListener('pointerup', () => { state.scrubbing = false; });
$('scrub').addEventListener('pointercancel', () => { state.scrubbing = false; });
$('scrub').addEventListener('input', e => {
    if (!state.timeline.items.length) return;
    state.playing = false;
    state.storyW = Number(e.target.value) * state.timeline.total;
    state.lastFrame = performance.now();
    updatePlayButton();
});

$('camBroadcast').addEventListener('click', () => setCamera('broadcast'));
$('camAerial').addEventListener('click', () => setCamera('aerial'));
$('camSide').addEventListener('click', () => setCamera('side'));
function setCamera(mode) {
    state.court?.setCamera(mode);
    for (const [id, m] of [['camBroadcast', 'broadcast'], ['camAerial', 'aerial'], ['camSide', 'side']]) {
        $(id).classList.toggle('active', m === mode);
    }
}
$('fullscreen').addEventListener('click', async () => {
    try {
        if (!document.fullscreenElement) await $('stage').requestFullscreen?.();
        else await document.exitFullscreen?.();
    } catch { toast('Este navegador no permite pantalla completa aquí.'); }
});

$('importBtn').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', async e => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
        const raw = JSON.parse(await f.text());
        setGame(raw, f.name);
        toast(`Cargado ${f.name}`);
    } catch {
        toast('Ese archivo no es un JSON del anotador.');
    }
    e.target.value = '';
});

document.addEventListener('keydown', e => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target.matches?.('input, select, textarea')) return;
    if (e.key === ' ') { e.preventDefault(); togglePlay(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); stepEvent(-1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); stepEvent(1); }
    else if (e.key === 'r' || e.key === 'R') { e.preventDefault(); restart(); }
    else if (e.key === 'Home') { e.preventDefault(); if (state.visible.length) seekToEvent(state.visible[0].id, false); }
    else if (e.key === 'End') { e.preventDefault(); if (state.visible.length) seekToEvent(state.visible[state.visible.length - 1].id, false); }
});

document.addEventListener('visibilitychange', () => {
    state.lastFrame = performance.now();
    if (!document.hidden) state.court?.render();
});

// ---------- Arranque ----------
boot();
