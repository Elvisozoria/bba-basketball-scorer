// Datos y cálculos de la vista de visualización.
// Trabaja con el JSON que exporta el anotador y con el estado interno de localStorage.

export const QUARTER_SEC = 600;
export const QUARTER_KEYS = ['1', '2', '3', '4', '5'];
export const POINTS = { p2m: 2, p3m: 3, ftm: 1 };
export const SHOT_TYPES = new Set(['p2m', 'p2f', 'p3m', 'p3f']);

// rosters.js declara `const TEAMS`/`const PLAYERS` en un script clásico: son
// globales léxicos, no propiedades de window. Hay que leerlos por nombre.
const TEAM_LIST = typeof TEAMS !== 'undefined' ? TEAMS : [];
const PLAYER_LIST = typeof PLAYERS !== 'undefined' ? PLAYERS : [];

// ---------- Equipos y jugadores ----------
export function teamInfo(name) {
    const t = TEAM_LIST.find(x => x.name === name);
    if (t) return t;
    return { name: name || 'Equipo', short: (name || 'EQU').slice(0, 3).toUpperCase(), color: '#555b66', accent: '#9aa3b2' };
}

export function playerInfo(name) {
    if (!name) return { name: '', display: '', number: '', team: '' };
    const p = PLAYER_LIST.find(x => x.name === name);
    if (p) return p;
    const m = String(name).match(/^(.*?)\s*#(\d+)\s*$/);
    return { name, display: m ? m[1] : name, number: m ? +m[2] : '', team: '' };
}

export function playerDisplay(name) {
    return playerInfo(name).display || name || '—';
}

export function teamRoster(teamName) {
    return PLAYER_LIST.filter(p => p.team === teamName);
}

// ---------- Tiempo ----------
export const fmt = s => {
    s = Math.max(0, Math.round(Number(s) || 0));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export function quarterAt(sec, quarters) {
    let q = 1, start = 0, found = false;
    for (const k of QUARTER_KEYS) {
        const s = quarters?.[k];
        if (s != null && Number(s) <= sec) { q = +k; start = Number(s); found = true; }
    }
    return { q, clock: found ? Math.max(0, QUARTER_SEC - (sec - start)) : null };
}

export function gameSecOf(event, quarters) {
    const { q, clock } = quarterAt(event.videoSec, quarters);
    const qq = event.q || q;
    if (clock == null) return Math.max(0, event.videoSec || 0);
    return Math.max(0, (qq - 1) * QUARTER_SEC + (QUARTER_SEC - clock));
}

// ---------- Normalización ----------
export function normalizeGame(raw, fallbackName = 'Juego') {
    const j = raw?.juego || raw || {};
    const teamA = j.teamA || raw?.teamA || 'Local';
    const teamB = j.teamB || raw?.teamB || 'Visita';
    const quarters = j.iniciosDeCuarto || raw?.quarters || {};
    const rawEvents = raw?.events || [];
    const checks = j.cuadres || raw?.checks || [];
    const video = j.video || raw?.videoUrl || '';

    const events = rawEvents
        .filter(e => e && !e.pending && e.t)
        .map((e, i) => {
            const videoSec = Number(e.videoSec ?? e.videoSeg ?? 0);
            const qa = quarterAt(videoSec, quarters);
            return {
                ...e,
                id: e.id || `ev-${i}`,
                rawIndex: i,
                videoSec,
                q: e.q || qa.q,
                clock: qa.clock,
                zone: e.zone || e.zona || null,
                x: e.x == null ? null : Number(e.x),
                y: e.y == null ? null : Number(e.y),
                ref: e.ref || e.ligadaA || null,
                team: e.team || '',
                player: e.player || null,
                t: e.t,
            };
        })
        .sort((a, b) => a.videoSec - b.videoSec || a.rawIndex - b.rawIndex);

    events.forEach((e, i) => { e.order = i; });

    const game = {
        name: fallbackName,
        video,
        teamA,
        teamB,
        quarters,
        checks,
        events,
        teams: [teamA, teamB],
        title: `${teamInfo(teamA).name} vs ${teamInfo(teamB).name}`,
    };
    game.score = scoreGame(game);
    game.quarterScores = quarterScores(game);
    game.lineups = buildLineups(game);
    game.minutes = buildMinutes(game);
    game.box = buildBoxScore(game);
    game.scoreMap = buildScoreMap(game);
    game.shots = events.filter(e => SHOT_TYPES.has(e.t));
    game.maxMinute = Math.max(40, ...events.map(e => gameSecOf(e, quarters) / 60));
    return game;
}

export function scoreGame(game) {
    const score = { [game.teamA]: 0, [game.teamB]: 0 };
    for (const e of game.events) {
        if (POINTS[e.t] && score[e.team] != null) score[e.team] += POINTS[e.t];
    }
    return score;
}

export function quarterScores(game) {
    const out = {};
    for (const q of QUARTER_KEYS) out[q] = { [game.teamA]: 0, [game.teamB]: 0 };
    for (const e of game.events) {
        if (POINTS[e.t] && out[e.q] && out[e.q][e.team] != null) out[e.q][e.team] += POINTS[e.t];
    }
    return out;
}

// Marcador después de cada jugada (para la lista y el marcador del momento).
export function buildScoreMap(game) {
    const map = new Map();
    const a = 0, b = 0;
    const score = { [game.teamA]: a, [game.teamB]: b };
    for (const e of game.events) {
        if (POINTS[e.t] && score[e.team] != null) score[e.team] += POINTS[e.t];
        map.set(e.id, [score[game.teamA], score[game.teamB]]);
    }
    return map;
}

// ---------- Quintetos ----------
// Se reconstruyen con los cambios. En la liga no hay quinteto oficial, así que
// es una aproximación: primero los que salen sin haber entrado, luego los que
// nunca entraron y luego los que aparecen más temprano.
export function buildLineups(game) {
    const events = game.events;
    const playersByTeam = { [game.teamA]: [], [game.teamB]: [] };
    const firstEvent = new Map();
    for (const e of events) {
        if (!e.player || !playersByTeam[e.team]) continue;
        if (!playersByTeam[e.team].includes(e.player)) playersByTeam[e.team].push(e.player);
        if (!firstEvent.has(e.player)) firstEvent.set(e.player, e);
    }

    const initial = {};
    for (const team of game.teams) {
        const list = playersByTeam[team];
        const starters = [];
        for (const p of list) if (firstEvent.get(p)?.t === 'out' && !starters.includes(p)) starters.push(p);
        for (const p of list) {
            if (starters.length >= 5) break;
            const hasIn = events.some(e => e.team === team && e.player === p && e.t === 'in');
            if (!hasIn && !starters.includes(p)) starters.push(p);
        }
        const byFirst = [...list].sort((a, b) => (firstEvent.get(a)?.videoSec ?? 1e9) - (firstEvent.get(b)?.videoSec ?? 1e9));
        for (const p of byFirst) { if (starters.length >= 5) break; if (!starters.includes(p)) starters.push(p); }
        initial[team] = starters.slice(0, 5);
    }

    const lineups = [];
    const current = { [game.teamA]: [...initial[game.teamA]], [game.teamB]: [...initial[game.teamB]] };
    const snap = () => ({ [game.teamA]: [...current[game.teamA]], [game.teamB]: [...current[game.teamB]] });

    lineups[0] = snap();
    for (const e of events) {
        if (e.t === 'in' && e.player && current[e.team]) {
            const arr = current[e.team];
            const i = e.ref ? arr.indexOf(e.ref) : -1;
            if (i >= 0) arr[i] = e.player;
            else if (!arr.includes(e.player)) arr.length < 5 ? arr.push(e.player) : (arr[arr.length - 1] = e.player);
        } else if (e.t === 'out' && e.player && current[e.team]) {
            const arr = current[e.team];
            const i = arr.indexOf(e.player);
            if (i >= 0) arr.splice(i, 1);
        } else if (e.player && current[e.team] && !current[e.team].includes(e.player) && current[e.team].length < 5) {
            current[e.team].push(e.player);
        }
        lineups[e.order] = snap();
    }
    return { initial, lineups, players: playersByTeam };
}

export function lineupFor(game, event) {
    if (!event) return game.lineups.initial;
    return game.lineups.lineups[event.order] || game.lineups.initial;
}

export function buildMinutes(game) {
    const minutes = new Map();
    const add = (team, sec) => {
        if (sec <= 0) return;
        for (const p of game.lineups?.initial?.[team] || []) minutes.set(p, (minutes.get(p) || 0) + sec / 60);
    };
    const active = {
        [game.teamA]: new Set(game.lineups.initial[game.teamA] || []),
        [game.teamB]: new Set(game.lineups.initial[game.teamB] || []),
    };
    const last = { [game.teamA]: 0, [game.teamB]: 0 };
    for (const e of game.events) {
        const t = gameSecOf(e, game.quarters);
        for (const team of game.teams) {
            const dt = Math.max(0, t - last[team]);
            if (dt) for (const p of active[team]) minutes.set(p, (minutes.get(p) || 0) + dt / 60);
            last[team] = Math.max(last[team], t);
        }
        if (e.t === 'in' && e.player && active[e.team]) {
            if (e.ref) active[e.team].delete(e.ref);
            active[e.team].add(e.player);
        } else if (e.t === 'out' && e.player && active[e.team]) {
            active[e.team].delete(e.player);
        } else if (e.player && active[e.team] && !active[e.team].has(e.player) && active[e.team].size < 5) {
            active[e.team].add(e.player);
        }
    }
    const end = Math.max(0, ...game.events.map(e => gameSecOf(e, game.quarters)));
    for (const team of game.teams) {
        const dt = Math.max(0, end - last[team]);
        if (dt) for (const p of active[team]) minutes.set(p, (minutes.get(p) || 0) + dt / 60);
    }
    return minutes;
}

// ---------- Box score ----------
export function emptyStat() {
    return { p2m: 0, p2f: 0, p3m: 0, p3f: 0, ftm: 0, ftf: 0, oreb: 0, dreb: 0, ast: 0, stl: 0, blk: 0, tov: 0, fc: 0, fr: 0 };
}

export function statsFor(game, teamName) {
    const rows = new Map();
    const ensure = name => {
        if (!rows.has(name)) rows.set(name, { ...emptyStat(), player: name, team: teamName, min: game.minutes.get(name) || 0 });
        return rows.get(name);
    };

    // Jugadores que aparecieron en el juego o que arrancaron según los cambios.
    for (const p of game.lineups.players?.[teamName] || []) ensure(p);
    for (const p of game.lineups.initial?.[teamName] || []) ensure(p);

    for (const e of game.events) {
        if (e.team !== teamName || !e.player) continue;
        const r = ensure(e.player);
        if (r[e.t] != null) r[e.t] += 1;
    }

    const list = [...rows.values()].map(r => {
        const fgm = r.p2m + r.p3m, fga = fgm + r.p2f + r.p3f;
        const tpm = r.p3m, tpa = tpm + r.p3f;
        const ftm = r.ftm, fta = ftm + r.ftf;
        return {
            ...r,
            min: Math.min(40, Math.round((game.minutes.get(r.player) || 0) * 10) / 10),
            pts: r.p2m * 2 + r.p3m * 3 + r.ftm,
            fgm, fga, fgp: fga ? fgm / fga : null,
            tpm, tpa, tpp: tpa ? tpm / tpa : null,
            ftm, fta, ftp: fta ? ftm / fta : null,
            reb: r.oreb + r.dreb,
        };
    });
    list.sort((a, b) => b.pts - a.pts || b.min - a.min || playerDisplay(a.player).localeCompare(playerDisplay(b.player)));

    const totals = { pts: 0, fgm: 0, fga: 0, tpm: 0, tpa: 0, ftm: 0, fta: 0, oreb: 0, dreb: 0, reb: 0, ast: 0, stl: 0, blk: 0, tov: 0, fc: 0, fr: 0, min: 0 };
    for (const r of list) { for (const k of Object.keys(totals)) totals[k] += r[k] || 0; }
    return { rows: list, totals };
}

export function buildBoxScore(game) {
    return {
        [game.teamA]: statsFor(game, game.teamA),
        [game.teamB]: statsFor(game, game.teamB),
    };
}

// ---------- Textos de jugadas ----------
export function zonePhrase(z) {
    if (!z) return '';
    const m = z.match(/^(Esquina|Ala|Codo|Fondo|Bloque) (izq|der)\./);
    if (m) {
        const fem = m[1] === 'Esquina' || m[1] === 'Ala';
        const art = m[1] === 'Esquina' ? 'la' : 'el';
        return `${art} ${m[1].toLowerCase()} ${m[2] === 'izq' ? (fem ? 'izquierda' : 'izquierdo') : (fem ? 'derecha' : 'derecho')}`;
    }
    return ({
        'Pintura': 'la pintura', 'Bajo el aro': 'bajo el aro', 'Media cancha': 'media cancha',
        'Triple central': 'el triple de frente', 'Triple lejano': 'muy lejos',
        'Media central': 'la media distancia de frente',
    })[z] || z;
}

export function shotDistance(e) {
    if (e.x == null || e.y == null) return null;
    const px = e.x - 250, py = e.y - 52.5;
    return Math.round(Math.hypot(px, py) / 33.4 * 10) / 10;
}

export function findAssist(game, shot) {
    const byRef = shot.ref ? game.events.find(e => e.t === 'ast' && e.ref === shot.id) : null;
    if (byRef) return byRef;
    // Los archivos corregidos a mano pierden los ids: se enlaza por equipo y tiempo.
    return game.events.find(e => e.t === 'ast'
        && e.team === shot.team
        && e.player !== shot.player
        && Math.abs(e.videoSec - shot.videoSec) <= 1.2) || null;
}

export function findShot(game, event) {
    if (!event) return null;
    const byRef = event.ref ? game.events.find(e => e.id === event.ref) : null;
    if (byRef) return byRef;
    let shooterTeam = event.team;
    let made = false;
    if (event.t === 'ast') made = true;
    if (event.t === 'dreb' || event.t === 'blk') shooterTeam = event.team === game.teamA ? game.teamB : game.teamA;
    const ok = e => SHOT_TYPES.has(e.t)
        && (made ? (e.t === 'p2m' || e.t === 'p3m') : (e.t === 'p2f' || e.t === 'p3f'))
        && e.team === shooterTeam;
    let best = null, bestDt = 3;
    for (const e of game.events) {
        if (e === event || !ok(e)) continue;
        const dt = Math.abs(e.videoSec - event.videoSec);
        if (dt < bestDt) { best = e; bestDt = dt; }
    }
    return best;
}

export function findSteal(game, tov) {
    return game.events.find(e => e.t === 'stl' && e.team !== tov.team && Math.abs(e.videoSec - tov.videoSec) < 1.2) || null;
}

export function eventView(game, e) {
    const p = playerDisplay(e.player);
    const z = zonePhrase(e.zone);
    const assist = SHOT_TYPES.has(e.t) ? findAssist(game, e) : null;
    const linkedShot = (e.t === 'oreb' || e.t === 'dreb' || e.t === 'ast' || e.t === 'blk') ? findShot(game, e) : null;
    const distance = SHOT_TYPES.has(e.t) ? shotDistance(e) : null;
    const extra = [];
    if (z) extra.push(`desde ${z}`);
    if (distance != null) extra.push(`${distance} m`);
    if (assist) extra.push(`asistencia de ${playerDisplay(assist.player)}`);
    if (e.t === 'oreb' || e.t === 'dreb') {
        if (linkedShot) extra.push(`tras el fallo de ${playerDisplay(linkedShot.player)}`);
    }
    if (e.t === 'ast' && linkedShot) extra.push(`para el ${linkedShot.t === 'p3m' ? 'triple' : linkedShot.t === 'p2m' ? 'doble' : 'tiro'} de ${playerDisplay(linkedShot.player)}`);
    if (e.t === 'stl') {
        const tov = game.events.find(x => x.t === 'tov' && x.team !== e.team && Math.abs(x.videoSec - e.videoSec) < 1.2);
        if (tov) extra.push(`se la quitó a ${playerDisplay(tov.player)}`);
    }
    if (e.t === 'tov') {
        const stl = findSteal(game, e);
        if (stl) extra.push(`se la robó ${playerDisplay(stl.player)}`);
    }
    if ((e.t === 'in' || e.t === 'out') && e.ref) extra.push(e.t === 'in' ? `por ${playerDisplay(e.ref)}` : `entra ${playerDisplay(e.ref)}`);

    const map = {
        p2m: ['anotó 2', 'good'], p3m: ['anotó un triple', 'good'], ftm: ['anotó un libre', 'good'],
        p2f: ['falló un doble', 'bad'], p3f: ['falló un triple', 'bad'], ftf: ['falló un libre', 'bad'],
        oreb: ['cogió un rebote ofensivo', 'good'], dreb: ['cogió un rebote defensivo', 'good'],
        ast: ['dio una asistencia', 'good'], stl: ['robó el balón', 'good'], blk: ['puso un tapón', 'good'],
        tov: ['perdió el balón', 'bad'], fc: ['cometió una falta', 'bad'], fr: ['recibió una falta', 'good'],
        in: ['entra a la cancha', 'neutral'], out: ['sale de la cancha', 'neutral'],
    };
    const [action, tone] = map[e.t] || [e.t, 'neutral'];
    return {
        head: p,
        action,
        detail: extra.join(' · '),
        tone,
        points: POINTS[e.t] || 0,
        label: `${p} ${action}`,
        assist,
        linkedShot,
        distance,
    };
}

// ---------- Línea de tiempo ----------
const ACTION_WEIGHT = { p2m: 1.7, p3m: 1.9, p2f: 1.6, p3f: 1.8, ftm: 1.2, ftf: 1.1, oreb: 1.25, dreb: 1.15, ast: 0.45, stl: 1.0, tov: 0.9, blk: 1.3, fc: 0.8, fr: 0.7, in: 0.65, out: 0.55 };

export function buildTimeline(events) {
    let w = 0;
    const items = [];
    for (let i = 0; i < events.length; i++) {
        const e = events[i];
        const prev = events[i - 1];
        const dt = prev ? Math.max(0, e.videoSec - prev.videoSec) : 0;
        const gap = Math.min(0.85, Math.max(0, (dt - 1) * 0.022));
        const dur = ACTION_WEIGHT[e.t] || 0.9;
        items.push({ e, wStart: w, wDur: dur, wGap: gap, wEnd: w + dur + gap });
        w += dur + gap;
    }
    return { items, total: Math.max(w, 0.0001) };
}

export function itemAt(items, w) {
    if (!items.length) return null;
    let lo = 0, hi = items.length - 1, ans = 0;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (items[mid].wStart <= w + 1e-9) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return items[ans];
}

export function eventProgress(item, w) {
    if (!item) return 0;
    return Math.max(0, Math.min(1, (w - item.wStart) / item.wDur));
}

export function baseDurationFor(count) {
    return Math.min(300, Math.max(14, count * 0.8));
}

// ---------- Filtros ----------
export const TYPE_OPTIONS = [
    ['all', 'Todas las jugadas'],
    ['shots', 'Tiros de campo'],
    ['made', 'Tiros anotados'],
    ['missed', 'Tiros fallados'],
    ['p2', 'Tiros de 2'],
    ['p3', 'Tiros de 3'],
    ['ft', 'Tiros libres'],
    ['reb', 'Rebotes'],
    ['ast', 'Asistencias'],
    ['tovstl', 'Pérdidas y robos'],
    ['blk', 'Tapones'],
    ['fouls', 'Faltas'],
    ['subs', 'Cambios'],
];

export function matchesType(e, type) {
    switch (type) {
        case 'all': return true;
        case 'shots': return SHOT_TYPES.has(e.t);
        case 'made': return ['p2m', 'p3m', 'ftm'].includes(e.t);
        case 'missed': return ['p2f', 'p3f', 'ftf'].includes(e.t);
        case 'p2': return e.t === 'p2m' || e.t === 'p2f';
        case 'p3': return e.t === 'p3m' || e.t === 'p3f';
        case 'ft': return e.t === 'ftm' || e.t === 'ftf';
        case 'reb': return e.t === 'oreb' || e.t === 'dreb';
        case 'ast': return e.t === 'ast';
        case 'tovstl': return e.t === 'tov' || e.t === 'stl';
        case 'blk': return e.t === 'blk';
        case 'fouls': return e.t === 'fc' || e.t === 'fr';
        case 'subs': return e.t === 'in' || e.t === 'out';
        default: return true;
    }
}

export function filterEvents(game, f) {
    return game.events.filter(e => {
        if (f.team && f.team !== 'all' && e.team !== f.team) return false;
        if (f.player && f.player !== 'all' && e.player !== f.player) return false;
        if (f.q && f.q !== 'all' && String(e.q) !== String(f.q)) return false;
        if (f.zone && f.zone !== 'all' && (e.zone || '') !== f.zone) return false;
        if (!matchesType(e, f.type || 'all')) return false;
        const m = gameSecOf(e, game.quarters) / 60;
        if (m < (f.min ?? 0) - 1e-6 || m > (f.max ?? 40) + 1e-6) return false;
        return true;
    });
}

// ---------- Estadísticas del shot chart ----------
export function shotSummary(events) {
    const s = { fgm: 0, fga: 0, tpm: 0, tpa: 0, ftm: 0, fta: 0, pts: 0 };
    for (const e of events) {
        if (e.t === 'p2m' || e.t === 'p3m') { s.fgm++; s.fga++; s.pts += POINTS[e.t]; }
        if (e.t === 'p2f' || e.t === 'p3f') s.fga++;
        if (e.t === 'p3m') { s.tpm++; s.tpa++; }
        if (e.t === 'p3f') s.tpa++;
        if (e.t === 'ftm') { s.ftm++; s.fta++; s.pts += 1; }
        if (e.t === 'ftf') s.fta++;
    }
    return s;
}

export function zoneBreakdown(events) {
    const map = new Map();
    for (const e of events) {
        if (!SHOT_TYPES.has(e.t)) continue;
        const z = e.zone || 'Sin zona';
        if (!map.has(z)) map.set(z, { zone: z, fgm: 0, fga: 0 });
        const r = map.get(z);
        r.fga++;
        if (e.t === 'p2m' || e.t === 'p3m') r.fgm++;
    }
    return [...map.values()].sort((a, b) => b.fga - a.fga);
}

export function pct(made, att) {
    if (!att) return '—';
    return `${Math.round(made / att * 100)}%`;
}
