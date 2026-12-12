// BBA · Anotador en cancha — todo local (localStorage + exportar JSON).

// ---------- Datos ----------
const ACTIONS = { // t = tipos de la Mesa técnica de bbaathletics.lat
  p2m:'Anotó 2', p2f:'Falló 2', p3m:'Anotó 3', p3f:'Falló 3', ftm:'Libre anotado', ftf:'Libre fallado',
  oreb:'Rebote ofensivo', dreb:'Rebote defensivo', ast:'Asistencia', tov:'Pérdida', stl:'Robo', blk:'Tapón',
  fc:'Falta cometida', fr:'Falta recibida', in:'Entra', out:'Sale', reb:'Rebote',
};
const POINTS = { p2m:2, p3m:3, ftm:1 };
const MID_Y = 400;          // franja de media cancha (últimos ~2 m antes de la línea central)
const QUARTER_SEC = 600;    // cuartos de 10 minutos
const QUARTERS = ['1','2','3','4','5']; // 5 = prórroga
// Teclado (por posición física, sirve igual en teclado español o inglés):
// fila del medio = jugadores · fila de arriba = zonas · números = acciones
const PLAYER_CODES = [['KeyA','KeyS','KeyD','KeyF','KeyG'], ['KeyH','KeyJ','KeyK','KeyL','Semicolon']];
const PLAYER_LABELS = [['A','S','D','F','G'], ['H','J','K','L','Ñ']];
// Zonas: de izquierda a derecha por la cancha y en espejo en el teclado:
// Q/P esquinas de 3 · W/O bloques de 2 · E/I alas de 3 · R/U codos de 2 · T media de frente · Y pintura
// Fila de abajo = más lejos del aro: B triple de frente · N media cancha
const ZONE_KEYS = [ // centro de cada zona en la media cancha
  { code:'KeyQ', label:'Q', x:15,  y:50 },  { code:'KeyW', label:'W', x:95,  y:60 },  { code:'KeyE', label:'E', x:55,  y:235 },
  { code:'KeyR', label:'R', x:140, y:200 }, { code:'KeyT', label:'T', x:250, y:230 }, { code:'KeyY', label:'Y', x:250, y:125 },
  { code:'KeyU', label:'U', x:360, y:200 }, { code:'KeyI', label:'I', x:445, y:235 }, { code:'KeyO', label:'O', x:405, y:60 },
  { code:'KeyP', label:'P', x:485, y:50 },  { code:'KeyB', label:'B', x:250, y:315 },
  { code:'KeyN', label:'N', x:250, y:435 },
];
const ACTION_CODES = { Digit1:'made', Digit2:'miss', Digit3:'reb', Digit4:'ast', Digit5:'ft', Digit6:'tov', Digit7:'stl', Digit8:'blk', Digit9:'fc', Digit0:'fr', Minus:'oreb', Equal:'dreb' };
const GOOD = ['p2m','p3m','ftm','oreb','dreb','ast','stl','blk','fr'], BAD = ['p2f','p3f','ftf','tov','fc'];
const STEP_TITLE = { ast:'¿Quién asistió?', reb:'¿Quién cogió el rebote?', fr:'¿A quién le hicieron la falta?' };

const $ = id => document.getElementById(id);
let state = { videoUrl:'', teamA:'', teamB:'', quarters:{}, events:[], onCourt:{}, checks:[] };
let yt = null, ytReady = false, pausedByUs = false;
let draft = null;   // jugada abierta: {player, team, videoSec, x, y, zone, isThree}
let step = null;    // seguimiento: {kind:'ast'|'reb'|'fr', base, pendingId?} o {kind:'ft', base, seq:[]}
let reviewing = false, benchOpen = {}, dragging = null;
let subPick = null; // cambio por clic: {team, player} de la banca esperando quién sale
let editingId = null;
let shotsOn = localStorage.getItem('bba-anotador:tiros') !== '0';

// ---------- Utilidades ----------
const fmt = s => { s = Math.max(0, Math.round(s)); return `${Math.floor(s/60)}:${String(s%60).padStart(2,'0')}`; };
const videoId = url => (url.match(/(?:youtu\.be\/|v=|embed\/|shorts\/|live\/)([\w-]{11})/) || [])[1];
const team = name => TEAMS.find(t => t.name === name) || { name, color:'#555' };
const roster = name => PLAYERS.filter(p => p.team === name).sort((a,b) => a.number - b.number);
const byName = n => PLAYERS.find(p => p.name === n);
const rival = name => name === state.teamA ? state.teamB : state.teamA;
const now = () => (yt && ytReady && yt.getCurrentTime) ? yt.getCurrentTime() : 0;
const storeKey = () => 'bba-anotador:' + (videoId(state.videoUrl) || 'sin-video');
let savedTimer = null;
function flashSaved() {
  const el = $('saved'); if (!el) return;
  el.textContent = 'Guardado ✓'; el.classList.add('live');
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => { el.textContent = 'Guardado local'; el.classList.remove('live'); }, 1400);
}
const save = () => { localStorage.setItem(storeKey(), JSON.stringify(state)); flashSaved(); };

// ---------- Tema ----------
function setTheme(t) {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('bba-anotador:tema', t); } catch {}
  const b = $('theme');
  if (b) { b.textContent = t === 'dark' ? '☀️' : '🌙'; b.title = t === 'dark' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'; }
}
setTheme(document.documentElement.dataset.theme || 'light');
$('theme').onclick = () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
window.addEventListener('storage', e => { if (e.key === 'bba-anotador:tema' && e.newValue) setTheme(e.newValue); });
const pendings = () => state.events.filter(e => e.pending).sort((a,b) => a.videoSec - b.videoSec);
const scoreAt = (name, sec = Infinity) => state.events.filter(e => e.team === name && e.videoSec <= sec + 0.5).reduce((s, e) => s + (POINTS[e.t] || 0), 0);
// Aviso grande y translúcido en el centro: verde si es positivo, rojo si es negativo.
function zonePhrase(z) {
  const m = z.match(/^(Esquina|Ala|Codo|Fondo|Bloque) (izq|der)\./);
  if (m) { const fem = m[1] === 'Esquina' || m[1] === 'Ala'; const art = m[1] === 'Esquina' ? 'la' : 'el';
    return `${art} ${m[1].toLowerCase()} ${m[2] === 'izq' ? (fem ? 'izquierda' : 'izquierdo') : (fem ? 'derecha' : 'derecho')}`; }
  return { 'Pintura':'la pintura', 'Bajo el aro':'bajo el aro', 'Media cancha':'media cancha', 'Triple central':'el centro', 'Triple lejano':'muy lejos', 'Media central':'media distancia, de frente' }[z] || z;
}
function phrase(ev) {
  const n = byName(ev.player)?.display || ev.player, z = ev.zone ? ` desde ${zonePhrase(ev.zone)}` : '';
  return {
    p2m:`${n} anotó 2 puntos${z}`, p3m:`${n} anotó un triple${z}`, p2f:`${n} falló un tiro de 2${z}`, p3f:`${n} falló un triple${z}`,
    ftm:`${n} anotó un tiro libre`, ftf:`${n} falló un tiro libre`, oreb:`${n} cogió un rebote ofensivo`, dreb:`${n} cogió un rebote defensivo`,
    ast:`${n} dio la asistencia`, tov:`${n} perdió el balón`, stl:`${n} robó el balón`, blk:`${n} puso un tapón`,
    fc:`${n} cometió una falta`, fr:`${n} recibió la falta`, in:`Entra ${n}`, out:`Sale ${n}`,
  }[ev.t] || `${n} · ${ACTIONS[ev.t]}`;
}
function announce(ev) {
  const el = $('pop');
  el.textContent = phrase(ev);
  el.className = GOOD.includes(ev.t) ? 'good' : BAD.includes(ev.t) ? 'bad' : '';
  void el.offsetWidth; el.classList.add('go');
}
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 1500); }

// Cuarto estimado: el último inicio de cuarto marcado antes de ese segundo del video.
function quarterAt(sec) {
  let q = 1, start = 0, found = false;
  for (const k of QUARTERS) { const s = state.quarters[k]; if (s != null && s <= sec) { q = +k; start = s; found = true; } }
  return { q, clock: found ? Math.max(0, QUARTER_SEC - (sec - start)) : null };
}

// Zona a partir del punto en la media cancha (FIBA: 33.3 px por metro, aro en 250,52.5).
function zoneOf(x, y) {
  const dx = x - 250, dy = y - 52.5, d = Math.hypot(dx, dy);
  const side = x < 250 ? 'izq.' : 'der.';
  const ang = Math.abs(Math.atan2(dx, dy) * 180 / Math.PI);
  const isThree = y <= 103.7 ? (x < 30 || x > 470) : d > 225;
  if (y >= MID_Y) return { isThree:true, zone:'Media cancha' };
  if (isThree) {
    if (y <= 103.7) return { isThree, zone:`Esquina ${side} (3)` };
    if (d > 330) return { isThree, zone:'Triple lejano' };
    return { isThree, zone: ang < 22.5 ? 'Triple central' : `Ala ${side} (3)` };
  }
  if (d < 60) return { isThree, zone:'Bajo el aro' };
  if (x >= 168.5 && x <= 331.5 && y <= 193) return { isThree, zone:'Pintura' };
  if (y <= 103.7) return { isThree, zone:`Bloque ${side} (2)` };
  return { isThree, zone: ang < 22.5 ? 'Media central' : `Codo ${side} (2)` };
}

// Ubicaciones de ejemplo para editar una jugada: una por zona.
const ZONE_OPTIONS = (() => {
  const seen = new Map();
  for (const z of ZONE_KEYS) {
    const info = zoneOf(z.x, z.y);
    if (!seen.has(info.zone)) seen.set(info.zone, { zone:info.zone, x:z.x, y:z.y, isThree:info.isThree });
  }
  return [...seen.values()];
})();

// ---------- Quinteto en cancha ----------
// Si el juego no tiene quinteto, usa el último que usaste con ese equipo; si no, los primeros 5.
function court(name) {
  state.onCourt ||= {};
  if (!state.onCourt[name]) state.onCourt[name] = JSON.parse(localStorage.getItem('bba-anotador:quinteto:' + name) || '[]');
  const list = state.onCourt[name].filter(n => byName(n)?.team === name);
  for (const p of roster(name)) if (list.length < 5 && !list.includes(p.name)) list.push(p.name);
  state.onCourt[name] = list;
  return list.map(byName);
}
const bench = name => roster(name).filter(p => !state.onCourt[name]?.includes(p.name));
function substitute(inName, outName) {
  const p = byName(inName); court(p.team);
  const list = state.onCourt[p.team], i = list.indexOf(outName);
  if (i < 0 || list.includes(inName)) return;
  list[i] = inName;
  localStorage.setItem('bba-anotador:quinteto:' + p.team, JSON.stringify(list));
  const sec = Math.max(0, now() - +$('lag').value), createdAt = Date.now(); // mismo desfase que las jugadas
  addEvent({ t:'in', team:p.team, player:inName, videoSec:sec, ref:outName, createdAt });
  addEvent({ t:'out', team:p.team, player:outName, videoSec:sec, ref:inName, createdAt });
  draft = null; subPick = null; toast(`Entra ${p.display} · sale ${byName(outName).display}`); render();
}

// ---------- YouTube ----------
function onYouTubeIframeAPIReady() { if (state.videoUrl) loadVideo(); }
// Sin subtítulos aunque la cuenta los tenga activados (API no documentada, puede fallar sin romper nada)
function noCaptions() { try { yt.unloadModule('captions'); yt.setOption('captions', 'track', {}); } catch {} }
function loadVideo() {
  const id = videoId(state.videoUrl);
  if (!id) return toast('Link de YouTube no válido');
  if (!window.YT || !YT.Player) return; // se carga cuando llegue la API
  if (yt) { yt.loadVideoById(id); return; }
  yt = new YT.Player('yt', { videoId:id, playerVars:{ rel:0, playsinline:1, disablekb:1, controls:0, modestbranding:1, iv_load_policy:3, cc_load_policy:0 }, events:{
    onReady:() => { ytReady = true; yt.setPlaybackRate(+$('speed').value); noCaptions(); },
    onStateChange:e => { if (e.data === 1) noCaptions(); }, // YouTube vuelve a cargar subtítulos al reproducir
  } });
}
function pause() {
  if (!yt || !ytReady || !$('pauseOn').checked) return;
  if (yt.getPlayerState() === 1) { yt.pauseVideo(); pausedByUs = true; }
}
function resume() {
  if (!yt || !ytReady || !pausedByUs || !$('autoplay').checked) return;
  pausedByUs = false;
  if ($('rewind').checked) yt.seekTo(Math.max(0, now() - 2), true);
  yt.playVideo();
}
// Saltos cortos que crecen si repites la tecla: 1, 1, 2, 3, 5, 10 s (Shift = medio segundo fijo).
const STEPS = [1, 1, 2, 3, 5, 10];
let streak = 0, streakAt = 0;
function nudge(dir, fine) {
  if (!yt || !ytReady) return;
  const t = performance.now();
  streak = t - streakAt < 700 ? streak + 1 : 0; streakAt = t;
  const step = fine ? 0.5 : STEPS[Math.min(streak, STEPS.length - 1)];
  yt.seekTo(Math.max(0, now() + dir * step), true);
  toast(`${dir < 0 ? '−' : '+'}${step} s`);
}
function togglePlay() { if (!yt || !ytReady) return; pausedByUs = false; yt.getPlayerState() === 1 ? yt.pauseVideo() : yt.playVideo(); }
$('vcover').onclick = togglePlay;
$('vplay').onclick = togglePlay;
$('vback').onclick = e => nudge(-1, e.shiftKey);
$('vfwd').onclick = e => nudge(1, e.shiftKey);
$('vseek').oninput = e => yt && ytReady && yt.seekTo(+e.target.value, true);
$('vseek').onchange = e => e.target.blur(); // devuelve las teclas a la página
// Si el foco se queda en un botón o en el iframe, las teclas se pierden: lo soltamos.
document.addEventListener('click', e => { if (e.target.closest('button') && !e.target.closest('#panel')) e.target.closest('button').blur(); });
setInterval(() => { if (document.activeElement?.tagName === 'IFRAME') document.activeElement.blur(); }, 300);
setInterval(() => {
  if (yt && ytReady && yt.getDuration) {
    const d = yt.getDuration() || 0, seek = $('vseek');
    seek.max = d; if (document.activeElement !== seek) seek.value = now();
    $('vtime').textContent = `${fmt(now())} / ${fmt(d)}`;
  }
}, 250);
setInterval(() => {
  const s = now(), { q, clock } = quarterAt(s);
  $('qNow').textContent = `${q > 4 ? 'Prórroga' : 'C' + q} · ${clock == null ? 'marca los cuartos' : '~' + fmt(clock)}`;
  $('vNow').textContent = 'video ' + fmt(s);
  document.querySelectorAll('#quarters [data-q]').forEach(b => b.classList.toggle('now', +b.dataset.q === q && state.quarters[q] != null));
}, 500);

// ---------- Anotación ----------
function addEvent(fields) {
  const ev = { id: crypto.randomUUID(), q: quarterAt(fields.videoSec).q, createdAt: Date.now(), x:null, y:null, zone:null, ...fields };
  state.events.push(ev);
  state.events.sort((a,b) => a.videoSec - b.videoSec);
  save();
  return ev;
}
function removeEvents(ids) {
  // borra también lo ligado (asistencia, rebote o pendiente de esa jugada)
  const gone = new Set(ids);
  for (const e of state.events) if (gone.has(e.ref)) gone.add(e.id);
  state.events = state.events.filter(e => !gone.has(e.id));
  save();
}

function startDraft(p) {
  subPick = null;
  if (step?.kind === 'ft') ftDone();
  if (step) closeStep();
  pause();
  // si ya había una jugada abierta y cambias de jugador, se conserva el segundo y el lugar
  draft = { player:p.name, team:p.team, videoSec: draft ? draft.videoSec : Math.max(0, now() - +$('lag').value), x:draft?.x, y:draft?.y, zone:draft?.zone, isThree:draft?.isThree, awaitShot:draft?.awaitShot };
  render();
}
function placeDraft(x, y) { Object.assign(draft, { x:Math.round(x), y:Math.round(y) }, zoneOf(x, y)); render(); }
function cancel() { draft = null; step = null; subPick = null; resume(); render(); }

// Rebote: ofensivo si el último tiro fallado antes de este momento fue de su mismo equipo.
function reboundType(teamName, sec) {
  const miss = [...state.events].reverse().find(e => e.videoSec <= sec && ['p2f','p3f','ftf'].includes(e.t) && !e.pending);
  return miss && miss.team === teamName ? 'oreb' : 'dreb';
}

function commit(t) {
  if (!draft) return;
  if (t === 'ft') { step = { kind:'ft', base:{ ...draft }, seq:[] }; draft = null; return render(); }
  if (t === 'reb') t = reboundType(draft.team, draft.videoSec);
  const ev = addEvent({ t, team:draft.team, player:draft.player, videoSec:draft.videoSec, x:draft.x ?? null, y:draft.y ?? null, zone:draft.zone ?? null });
  draft = null;
  announce(ev);
  if (t === 'p2m' || t === 'p3m') step = { kind:'ast', base:ev };
  else if (t === 'p2f' || t === 'p3f') step = { kind:'reb', base:ev };
  else if (t === 'fc') step = { kind:'fr', base:ev };
  else return done(ev);
  render(ev.id);
}

// Tiro con un clic: clic = anotó, Shift o clic derecho = falló.
// Tiro por teclado: 1/2 dice si entró; la zona (Q–P, B, N) lo ubica. Sirven en cualquier orden.
function shotKey(kind) {
  if (draft.zone) return commit(`p${draft.isThree ? 3 : 2}${kind === 'made' ? 'm' : 'f'}`);
  draft.awaitShot = kind; render();
}
function zoneKey(z) {
  // el tiro queda en un anillo alrededor de la letra, para que la letra nunca se tape
  const a = Math.random() * Math.PI * 2, r = 26 + Math.random() * 12;
  const x = Math.min(497, Math.max(3, z.x + Math.cos(a) * r)), y = Math.min(467, Math.max(3, z.y + Math.sin(a) * r));
  placeDraft(x, y);
  Object.assign(draft, zoneOf(z.x, z.y)); // la zona (y si es de 2 o de 3) es la de la tecla, no la del punto
  if (draft.awaitShot) return commit(`p${draft.isThree ? 3 : 2}${draft.awaitShot === 'miss' ? 'f' : 'm'}`);
  render();
}
function shotClick(x, y, missed) {
  placeDraft(x, y);
  const n = draft.isThree ? 3 : 2;
  commit(`p${n}${missed ? 'f' : 'm'}`);
}

// Libres en un solo paso
function ft(made) {
  const b = step.base;
  const ev = addEvent({ t: made ? 'ftm' : 'ftf', team:b.team, player:b.player, videoSec:b.videoSec + step.seq.length * 0.1 });
  step.seq.push(ev);
  announce(ev);
  render(ev.id);
}
function ftDone() {
  const last = step.seq.at(-1);
  if (last?.t === 'ftf') { step = { kind:'reb', base:last }; return render(); }
  done(last);
}

// Seguimiento: asistencia / rebote / falta recibida
function follow(p) {
  const b = step.base;
  if (step.kind === 'ast' && p.team !== b.team) return toast('La asistencia tiene que ser de su mismo equipo');
  if (step.kind === 'fr' && p.team === b.team) return toast('La falta se la hacen a alguien del otro equipo');
  if (step.kind === 'ast' && p.name === b.player) return toast('No se puede asistir a sí mismo');
  const t = step.kind === 'ast' ? 'ast' : step.kind === 'fr' ? 'fr' : (p.team === b.team ? 'oreb' : 'dreb');
  if (step.pendingId) removeEvents([step.pendingId]);
  const ev = addEvent({ t, team:p.team, player:p.name, videoSec:b.videoSec, ref:b.id });
  announce(ev);
  done(ev);
}
// "?": no lo vi bien, queda pendiente para revisar después.
function markPending() {
  if (!step || step.kind === 'ft') return;
  if (!step.pendingId) {
    const b = step.base;
    addEvent({ t:step.kind, pending:true, team: step.kind === 'ast' ? b.team : step.kind === 'fr' ? rival(b.team) : null, player:null, videoSec:b.videoSec, ref:b.id });
    toast('Marcado como pendiente');
  }
  done();
}
// Esc / "Sin asistencia" / "Nadie": no hubo. Si era un pendiente, se resuelve borrándolo.
function skipStep() {
  if (step?.pendingId) removeEvents([step.pendingId]);
  done();
}
function closeStep() { step = null; }
function done(ev) {
  step = null;
  if (reviewing) return nextPending();
  resume();
  render(ev?.id);
}

// Revisión de pendientes: salta al momento de cada "?" para resolverlo.
function resolvePending(ev) {
  const base = state.events.find(e => e.id === ev.ref);
  if (!base) { removeEvents([ev.id]); return nextPending(); }
  draft = null;
  step = { kind:ev.t, base, pendingId:ev.id };
  if (yt && ytReady) { yt.seekTo(Math.max(0, ev.videoSec - 4), true); yt.playVideo(); pausedByUs = false; }
  render();
}
function nextPending() {
  const p = pendings()[0];
  if (!p) { reviewing = false; step = null; toast('No quedan pendientes'); return render(); }
  reviewing = true;
  resolvePending(p);
}

// ---------- Render ----------
function render(flashId) {
  const A = team(state.teamA), B = team(state.teamB);
  const color = n => team(n).color;
  document.documentElement.style.setProperty('--teamA', A.color);
  document.documentElement.style.setProperty('--teamB', B.color);
  if ($('dotA')) $('dotA').style.background = A.color;
  if ($('dotB')) $('dotB').style.background = B.color;

  $('nameA').textContent = $('chkNameA').textContent = A.name;
  $('nameB').textContent = $('chkNameB').textContent = B.name;
  $('ptsA').textContent = scoreAt(A.name); $('ptsB').textContent = scoreAt(B.name);
  const np = pendings().length;
  $('logTitle').textContent = `Jugadas (${state.events.filter(e => !e.pending).length}) y cuadre del marcador${np ? ` · ${np} pendientes` : ''}`;
  $('review').textContent = `Pendientes (${np})`; $('review').classList.toggle('has', np > 0);

  // Rosters: 5 en cancha + banca
  for (const [el, T, side] of [[$('rosterA'), A, 0], [$('rosterB'), B, 1]]) {
    el.innerHTML = `<h3 style="background:${T.color}">${T.name}</h3>`;
    const mk = (p, cls, key) => {
      const b = document.createElement('button');
      const picked = subPick?.player === p.name;
      const canExit = !!(subPick && p.team === subPick.team && cls === 'on');
      b.className = `pl ${cls}` + ((draft?.player ?? step?.base?.player) === p.name && !step ? ' armed' : '') + (picked ? ' subpick' : '') + (canExit ? ' subtarget' : '');
      b.draggable = true;
      const subTag = picked ? '<span class="sub-tag in">Entra</span>' : canExit ? '<span class="sub-tag out">Sale</span>' : '';
      b.innerHTML = `${key ? `<kbd class="k">${key}</kbd>` : ''}<span>${p.display}</span>${subTag}<b>#${p.number}</b>`;
      b.title = canExit ? `Sale ${p.display} · entra ${byName(subPick.player).display}` : cls === 'bench' ? 'Clic para hacer el cambio · o arrástralo encima de uno en cancha' : p.name;
      b.onclick = () => {
        if (subPick) {
          if (p.team !== subPick.team) return toast('El cambio debe ser del mismo equipo');
          if (cls === 'on') return substitute(subPick.player, p.name);
          if (picked) { subPick = null; render(); return; }
          subPick = { team:p.team, player:p.name }; render(); return;
        }
        if (step && step.kind !== 'ft') return follow(p);
        if (cls === 'bench') { subPick = { team:p.team, player:p.name }; toast(`Entra ${p.display} · toca al que sale`); render(); return; }
        startDraft(p);
      };
      b.ondragstart = e => { dragging = p.name; e.dataTransfer.setData('text/plain', p.name); };
      b.ondragend = () => { dragging = null; document.querySelectorAll('.swap').forEach(x => x.classList.remove('swap')); };
      return b;
    };
    court(T.name).forEach((p, i) => {
      const b = mk(p, 'on', PLAYER_LABELS[side][i]);
      // soltar alguien de la banca encima = cambio
      b.ondragover = e => { const d = byName(dragging); if (d && d.team === p.team && !state.onCourt[p.team].includes(d.name)) { e.preventDefault(); b.classList.add('swap'); } };
      b.ondragleave = () => b.classList.remove('swap');
      b.ondrop = e => { e.preventDefault(); b.classList.remove('swap'); substitute(dragging, p.name); };
      el.appendChild(b);
    });
    const bn = bench(T.name);
    const tg = document.createElement('button');
    tg.className = 'benchbtn';
    tg.textContent = benchOpen[T.name] ? '– Ocultar banca' : `+ Banca (${bn.length})`;
    tg.title = 'Clic en un jugador de la banca y luego en el que sale · también puedes arrastrarlo';
    tg.onclick = () => { benchOpen[T.name] = !benchOpen[T.name]; render(); };
    el.appendChild(tg);
    if (benchOpen[T.name]) for (const p of bn) el.appendChild(mk(p, 'bench'));
  }

  // Tiros en la cancha (se pueden ocultar para ver la cancha limpia)
  const shotEvs = state.events.filter(e => e.x != null && /^p[23]/.test(e.t));
  const st = $('shotsToggle');
  st.textContent = `Tiros ${shotsOn ? '✓' : '—'} (${shotEvs.length})`;
  st.classList.toggle('off', !shotsOn);
  st.setAttribute('aria-pressed', String(shotsOn));
  $('shots').innerHTML = !shotsOn ? '' : shotEvs.map(e => e.t.endsWith('m')
    ? `<circle cx="${e.x}" cy="${e.y}" r="7" fill="${color(e.team)}" stroke="#fff" stroke-width="1.5"><title>${e.player} · ${ACTIONS[e.t]}</title></circle>`
    : `<g stroke="${color(e.team)}" stroke-width="3"><line x1="${e.x-6}" y1="${e.y-6}" x2="${e.x+6}" y2="${e.y+6}"/><line x1="${e.x+6}" y1="${e.y-6}" x2="${e.x-6}" y2="${e.y+6}"/><title>${e.player} · ${ACTIONS[e.t]}</title></g>`).join('');
  const pin = $('pin');
  if (draft?.x != null) { pin.setAttribute('cx', draft.x); pin.setAttribute('cy', draft.y); pin.setAttribute('visibility', 'visible'); }
  else pin.setAttribute('visibility', 'hidden');

  // Lo que toca en cada paso se agranda: jugador → jugada → zona (body[data-stage] en el CSS)
  document.body.dataset.stage = step ? (step.kind === 'ft' ? 'action' : 'player') : draft ? (draft.awaitShot ? 'zone' : 'action') : 'player';
  renderPanel(A, B, color);
  renderFlow();
  renderLast(A, B, color);

  // Estado vacío y aviso de cuartos sin marcar
  $('onboard').hidden = !!videoId(state.videoUrl);
  const realCount = state.events.filter(e => !e.pending).length;
  $('qWarn').hidden = !(realCount > 0 && !Object.keys(state.quarters || {}).length);

  // Cuartos
  $('quarters').innerHTML = '<span class="muted">Inicio de cuarto en el video:</span>' + QUARTERS.map(k => {
    const s = state.quarters[k], label = k === '5' ? 'Prórroga' : 'C' + k;
    return `<button data-q="${k}" class="${s != null ? 'set' : ''}" title="Marca el segundo actual del video como inicio">${label}${s != null ? ' · ' + fmt(s) : ' · marcar aquí'}</button>` +
           (s != null ? `<button data-goto="${k}" title="Ir a ese momento">▶</button><button data-clear="${k}" title="Quitar marca">✕</button>` : '');
  }).join('');

  // Cuadre con el marcador del video
  let lastOk = 0;
  $('checklist').innerHTML = [...(state.checks || [])].sort((a,b) => a.sec - b.sec).map(c => {
    const ourA = scoreAt(A.name, c.sec), ourB = scoreAt(B.name, c.sec);
    const ok = ourA === c.a && ourB === c.b;
    const from = lastOk; if (ok) lastOk = c.sec;
    const diff = [[A.name, ourA - c.a], [B.name, ourB - c.b]].filter(([,d]) => d).map(([n,d]) => `${n} ${d > 0 ? '+' : ''}${d}`).join(', ');
    return `<div class="${ok ? 'ok' : 'bad'}"><button data-seekc="${c.sec}">${fmt(c.sec)}</button>
      video ${c.a}–${c.b} · nuestro ${ourA}–${ourB} ${ok ? '✓ cuadra' : `✗ ${diff} · el error está entre <button data-seekc="${from}">${fmt(from)}</button> y ${fmt(c.sec)}`}
      <button data-delc="${c.id}" title="Quitar">✕</button></div>`;
  }).join('');

  // Lista de jugadas (más reciente primero)
  // Marcador después de cada jugada (A–B); en negrita si la jugada sumó
  const run = {}, tot = { [A.name]:0, [B.name]:0 };
  for (const e of state.events) { if (!e.pending && POINTS[e.t]) tot[e.team] += POINTS[e.t]; run[e.id] = [tot[A.name], tot[B.name]]; }
  $('plays').innerHTML = [...state.events].reverse().map(e => {
    const { q, clock } = quarterAt(e.videoSec);
    const [sa, sb] = run[e.id], scored = !e.pending && POINTS[e.t];
    const score = `<td class="score" title="${A.name} ${sa} – ${sb} ${B.name}"><span class="score-pill${scored ? ' scored' : ''}">${sa}–${sb}</span></td>`;
    const sub = e.t === 'in' || e.t === 'out';
    const who = e.pending ? '<span class="pend-chip">Pendiente</span>sin definir' : `<span class="dot" style="background:${color(e.team)}"></span>${e.player}`;
    const what = e.pending ? `${ACTIONS[e.t]} <span class="muted">· sin completar</span>` : ACTIONS[e.t];
    return `<tr data-id="${e.id}" tabindex="0" title="Clic para editar jugada" class="${e.id === flashId ? 'flash' : ''}${e.pending ? ' pending' : ''}${sub ? ' sub' : ''}">
      <td><button class="t" data-seek="${e.videoSec}">${fmt(e.videoSec)}</button></td>
      <td class="muted">C${q}${clock != null ? ' ~' + fmt(clock) : ''}</td>
      ${score}
      <td class="who">${who}</td>
      <td>${!e.pending && (e.t === 'oreb' || e.t === 'dreb') ? `<button class="t" data-flip="${e.id}" title="Cambiar a ${e.t === 'oreb' ? 'defensivo' : 'ofensivo'}"><b>${what}</b> ⇄</button>` : `<b>${what}</b>`}<span class="edit-hint" aria-hidden="true">✎</span></td>
      <td class="muted">${e.pending ? `<button class="resolve" data-resolve="${e.id}">Resolver</button>` : (e.zone || '')}</td>
      <td><button class="del" data-del="${e.id}" title="Borrar jugada" aria-label="Borrar jugada">✕</button></td></tr>`;
  }).join('') || '<tr><td class="muted" style="padding:14px">Aún no hay jugadas.</td></tr>';
}

function renderFlow() {
  const body = document.body;
  const stage = body.dataset.stage;
  let active = 'player', hint = 'Elige jugador: A–Ñ · o toca la cancha para ubicar';
  if (step) {
    active = 'close';
    hint = step.kind === 'ft' ? 'Libres: 1 anotado · 2 fallado · Enter al terminar' : `${STEP_TITLE[step.kind] || 'Completa la jugada'} · Esc = nadie`;
  } else if (draft?.awaitShot) {
    active = 'zone'; hint = 'Marca la zona: Q–P · B · N o clic en la cancha';
  } else if (draft) {
    active = 'action'; hint = `${draft.player}: elige la acción 1–0 · Esc cancela`;
  }
  if (subPick) hint = `Cambio: entra ${byName(subPick.player).display} · toca al que sale`;
  const order = ['player', 'action', 'zone', 'close'], idx = order.indexOf(active);
  document.querySelectorAll('#flow .flow-step').forEach((el, i) => {
    el.classList.toggle('active', i === idx);
    el.classList.toggle('done', i < idx);
  });
  $('flowHint').textContent = hint;
  body.classList.toggle('subbing', !!subPick);
}

function renderLast(A, B, color) {
  const el = $('lastplay');
  const pend = pendings();
  if (!state.events.length) { el.hidden = true; el.innerHTML = ''; return; }
  const last = [...state.events].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)).at(-1);
  const sa = scoreAt(A.name, last.videoSec), sb = scoreAt(B.name, last.videoSec);
  const { q } = quarterAt(last.videoSec);
  let text, accent = color(last.team);
  if (last.pending) {
    text = `${ACTIONS[last.t]} pendiente · falta definir jugador`;
  } else if (last.t === 'in' || last.t === 'out') {
    const pair = state.events.find(e => e.id !== last.id && (e.t === 'in' || e.t === 'out') && e.createdAt === last.createdAt);
    const inn = [last, pair].find(e => e?.t === 'in'), out = [last, pair].find(e => e?.t === 'out');
    text = `Cambio · entra ${byName(inn?.player)?.display || '—'} · sale ${byName(out?.player)?.display || '—'}`;
    accent = color((inn || out)?.team || last.team);
  } else {
    text = phrase(last);
  }
  el.hidden = false;
  el.style.borderLeftColor = accent;
  el.innerHTML = `<span class="lp-label">Última</span>
    <button class="lp-time" data-lp-seek="${last.videoSec}" title="Ir a esta jugada">C${q} · ${fmt(last.videoSec)}</button>
    <span class="lp-text" title="${text.replace(/"/g, '&quot;')}">${text}</span>
    ${last.pending ? '' : `<span class="lp-score">${sa}–${sb}</span>`}
    <span class="lp-actions">
      ${pend.length ? `<button class="lp-pending" data-lp-pending>${pend.length} pendiente${pend.length > 1 ? 's' : ''}</button>` : ''}
      <button data-lp-view title="Ver esta jugada en el video o en la lista">Ver jugada</button>
      <button data-lp-edit title="Cambiar jugador o jugada">Editar</button>
      <button data-lp-undo title="Deshacer última jugada (⌘Z / Ctrl+Z)">Deshacer</button>
    </span>`;
}

function renderPanel(A, B, color) {
  const P = $('panel');
  P.dataset.keys = '{}';
  const grid = () => P.querySelector('.grid');
  const btn = (html, onclick, cls = '') => { const b = document.createElement('button'); b.className = cls; b.innerHTML = html; b.onclick = onclick; grid().appendChild(b); return b; };

  if (step?.kind === 'ft') {
    const b = step.base;
    P.innerHTML = `<div class="title">Libres de ${b.player} <span class="ftseq">${step.seq.map(e => e.t === 'ftm' ? '✓' : '✗').join('') || '—'}</span>
      <small>uno por cada libre · al terminar, Enter</small></div><div class="grid"></div>`;
    btn('✓ Anotado<kbd>1</kbd>', () => ft(true), 'made');
    btn('✗ Fallado<kbd>2</kbd>', () => ft(false), 'miss');
    btn('Listo<kbd>Enter</kbd>', ftDone);
    return;
  }
  if (step) {
    const b = step.base, other = rival(b.team);
    const [on, off] = {
      ast: [court(b.team).filter(p => p.name !== b.player), bench(b.team)],
      reb: [[...court(b.team), ...court(other)], []],
      fr:  [court(other), bench(other)],
    }[step.kind];
    const ctx = step.pendingId ? `Revisando pendiente · ${ACTIONS[b.t]} de ${b.player} · video ${fmt(b.videoSec)}` : `${ACTIONS[b.t]} de ${b.player} · tecla del jugador o toca aquí`;
    P.innerHTML = `<div class="title">${STEP_TITLE[step.kind]} <small>${ctx}</small></div><div class="grid"></div>`;
    for (const p of [...on, ...off]) {
      const isOn = on.includes(p), side = p.team === state.teamA ? 0 : 1, i = court(p.team).findIndex(c => c.name === p.name);
      const b2 = btn(`<span class="dot" style="background:${color(p.team)}"></span>#${p.number} ${p.display}${isOn ? `<kbd>${PLAYER_LABELS[side][i]}</kbd>` : ' <small class="muted">(banca)</small>'}`, () => follow(p), isOn ? '' : 'benchopt');
      b2.style.fontWeight = 400;
    }
    btn(`${step.kind === 'ast' ? 'Sin asistencia' : 'Nadie'}<kbd>Esc</kbd>`, skipStep, 'skip');
    btn(`? No lo vi<kbd>?</kbd>`, step.pendingId ? () => { step = null; reviewing = false; render(); } : markPending, 'skip').title = step.pendingId ? 'Dejarlo pendiente y salir de la revisión' : 'Queda pendiente para revisar después';
    return;
  }
  if (draft?.awaitShot) {
    P.innerHTML = `<div class="title">${draft.player} · ${draft.awaitShot === 'made' ? 'anotó' : 'falló'} — ¿desde dónde? <small>tecla de zona (Q–P · B = triple de frente · N = media cancha) o clic en la cancha</small></div><div class="grid"></div>`;
    for (const z of ZONE_KEYS) btn(`${zoneOf(z.x, z.y).zone}<kbd>${z.label}</kbd>`, () => zoneKey(z), draft.awaitShot === 'made' ? 'made' : 'miss');
    btn('Cancelar<kbd>Esc</kbd>', cancel, 'skip');
    return;
  }
  if (draft) {
    const n = draft.isThree ? 3 : 2;
    const where = draft.zone ? `en ${draft.zone}` : 'sin ubicación · clic en la cancha = anotó, Shift/clic derecho = falló';
    const { q, clock } = quarterAt(draft.videoSec);
    const items = [[`p${n}m`,'made','1'],[`p${n}f`,'miss','2'],['reb','','3'],['oreb','','-'],['dreb','','='],['ast','','4'],['ft','','5'],['tov','','6'],['stl','','7'],['blk','','8'],['fc','','9'],['fr','','0']];
    P.innerHTML = `<div class="title">${draft.player} <small>${where} · video ${fmt(draft.videoSec)} · C${q}${clock != null ? ' ~' + fmt(clock) : ''}</small></div><div class="grid"></div>`;
    for (const [t, cls, key] of items) btn(`${t === 'ft' ? 'Libres' : t === 'reb' ? 'Rebote (auto)' : draft.zone || !/^p/.test(t) ? ACTIONS[t] : (cls === 'made' ? 'Anotó' : 'Falló')}${key ? `<kbd>${key}</kbd>` : ''}`, () => /^p/.test(t) ? shotKey(cls === 'made' ? 'made' : 'miss') : commit(t), cls);
    btn('Cancelar<kbd>Esc</kbd>', cancel, 'skip');
    return;
  }
  const L = [['1','Anotó','made'],['2','Falló','miss'],['3','Rebote'],['−','Reb. of.'],['=','Reb. def.'],['4','Asistencia'],['5','Libres'],['6','Pérdida','miss'],['7','Robo'],['8','Tapón'],['9','Falta','miss'],['0','F. recibida']];
  P.innerHTML = `<div class="title">Jugador → acción → zona <small>(si es tiro) → asistencia o rebote</small></div>
    <div class="legend">${L.map(([k, t, c]) => `<span class="${c || ''}"><kbd>${k}</kbd>${t}</span>`).join('')}</div>
    <div class="tips"><kbd>?</kbd> no lo vi · <kbd>Esc</kbd> nadie / cancelar · <kbd>Espacio</kbd> pausa · <kbd>← →</kbd> mover (Shift = ½ s) · <kbd>⌘Z</kbd>/<kbd>Ctrl+Z</kbd> deshacer · cambios: "+ Banca" y clic</div>`;
}

// ---------- Editar una jugada desde la lista ----------
function fillEditPlayers(teamName, selected) {
  const sel = $('editPlayer');
  const list = roster(teamName);
  sel.innerHTML = `<option value="">— sin definir (pendiente) —</option>` +
    list.map(p => `<option value="${p.name}"${p.name === selected ? ' selected' : ''}>#${p.number} ${p.display}</option>`).join('');
  if (selected && !list.some(p => p.name === selected)) {
    sel.innerHTML += `<option value="${selected}" selected>${selected}</option>`;
  }
}
function syncEditZone() { $('editZoneRow').hidden = !/^p[23]/.test($('editType').value); }
function openEdit(id) {
  const ev = state.events.find(e => e.id === id); if (!ev) return;
  editingId = id;
  const teams = [state.teamA, state.teamB].filter(Boolean);
  const current = ev.team || state.teamA;
  $('editTeam').innerHTML = teams.map(t => `<option value="${t}"${t === current ? ' selected' : ''}>${team(t).name}</option>`).join('');
  fillEditPlayers(current, ev.player || '');
  $('editType').innerHTML = Object.entries(ACTIONS).map(([k, label]) => `<option value="${k}"${k === ev.t ? ' selected' : ''}>${label}</option>`).join('');
  $('editZone').innerHTML = `<option value="">Sin ubicación</option>` +
    ZONE_OPTIONS.map(z => `<option value="${z.zone}"${z.zone === ev.zone ? ' selected' : ''}>${z.zone}</option>`).join('');
  const { q, clock } = quarterAt(ev.videoSec);
  $('editMeta').textContent = `Video ${fmt(ev.videoSec)} · C${q}${clock != null ? ' ~' + fmt(clock) : ''} · ${ev.pending ? 'pendiente' : 'registrada'}`;
  syncEditZone();
  $('editModal').hidden = false;
  setTimeout(() => $('editPlayer').focus(), 0);
}
function closeEdit() { editingId = null; $('editModal').hidden = true; }

$('editTeam').onchange = () => fillEditPlayers($('editTeam').value, '');
$('editType').onchange = syncEditZone;
$('editClose').onclick = closeEdit;
$('editCancel').onclick = closeEdit;
$('editModal').addEventListener('click', e => { if (e.target === $('editModal')) closeEdit(); });
$('editSave').onclick = () => {
  const ev = state.events.find(e => e.id === editingId); if (!ev) return closeEdit();
  const oldT = ev.t;
  const teamName = $('editTeam').value;
  const player = $('editPlayer').value || null;
  const t = $('editType').value;
  ev.team = teamName; ev.player = player; ev.t = t; ev.pending = !player; ev.q = quarterAt(ev.videoSec).q;
  if (/^p[23]/.test(t)) {
    const z = ZONE_OPTIONS.find(x => x.zone === $('editZone').value);
    if (z) { ev.x = z.x; ev.y = z.y; ev.zone = z.zone; }
    else { ev.x = ev.y = ev.zone = null; }
  } else {
    ev.x = ev.y = ev.zone = null;
  }
  if (t !== oldT && t !== 'in' && t !== 'out') ev.ref = undefined;
  save(); closeEdit(); subPick = null; render(ev.id);
  toast(player ? 'Jugada actualizada' : 'Jugada marcada como pendiente');
};
$('editDelete').onclick = () => {
  if (!editingId) return;
  removeEvents([editingId]); closeEdit(); render(); toast('Jugada borrada');
};

// ---------- Eventos de la página ----------
const svg = $('court');
function svgPoint(e) { const p = svg.createSVGPoint(); p.x = e.clientX; p.y = e.clientY; return p.matrixTransform(svg.getScreenCTM().inverse()); }
svg.addEventListener('dragover', e => { if (dragging) { e.preventDefault(); svg.classList.add('dropping'); } });
svg.addEventListener('dragleave', () => svg.classList.remove('dropping'));
svg.addEventListener('drop', e => {
  e.preventDefault(); svg.classList.remove('dropping');
  const p = byName(dragging); if (!p) return;
  const pt = svgPoint(e);
  startDraft(p); placeDraft(pt.x, pt.y); // arrastrar = jugador + lugar, y escoges la acción
});
svg.addEventListener('click', e => {
  if (!draft) return toast('Primero escoge un jugador');
  const p = svgPoint(e);
  if (draft.awaitShot) return shotClick(p.x, p.y, draft.awaitShot === 'miss');
  e.altKey ? placeDraft(p.x, p.y) : shotClick(p.x, p.y, e.shiftKey);
});
svg.addEventListener('contextmenu', e => { e.preventDefault(); if (!draft) return toast('Primero escoge un jugador'); const p = svgPoint(e); shotClick(p.x, p.y, true); });

$('quarters').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.q) state.quarters[b.dataset.q] = Math.round(now());
  if (b.dataset.clear) delete state.quarters[b.dataset.clear];
  if (b.dataset.goto && yt) yt.seekTo(state.quarters[b.dataset.goto], true);
  state.events.forEach(ev => ev.q = quarterAt(ev.videoSec).q);
  save(); render();
});
$('check').onclick = () => {
  const a = $('chkA').value, b = $('chkB').value;
  if (a === '' || b === '') return toast('Escribe los dos puntajes que se ven en el video');
  (state.checks ||= []).push({ id: crypto.randomUUID(), sec: now(), a: +a, b: +b });
  $('chkA').value = $('chkB').value = '';
  save(); render();
};
$('checklist').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.seekc && yt) { yt.seekTo(+b.dataset.seekc, true); }
  if (b.dataset.delc) { state.checks = state.checks.filter(c => c.id !== b.dataset.delc); save(); render(); }
});
$('plays').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (b) {
    if (b.dataset.seek && yt) { yt.seekTo(+b.dataset.seek, true); yt.pauseVideo(); }
    if (b.dataset.del) { removeEvents([b.dataset.del]); render(); }
    if (b.dataset.flip) { const ev = state.events.find(x => x.id === b.dataset.flip); ev.t = ev.t === 'oreb' ? 'dreb' : 'oreb'; save(); render(ev.id); }
    if (b.dataset.resolve) { reviewing = false; resolvePending(state.events.find(ev => ev.id === b.dataset.resolve)); }
    return;
  }
  const tr = e.target.closest('tr[data-id]');
  if (tr) openEdit(tr.dataset.id);
});
$('plays').addEventListener('keydown', e => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const tr = e.target.closest('tr[data-id]'); if (!tr) return;
  e.preventDefault(); e.stopPropagation(); openEdit(tr.dataset.id);
});
$('review').onclick = nextPending;
function undoLast() {
  if (!state.events.length) return toast('No hay jugadas para deshacer');
  const stamped = state.events.filter(e => e.createdAt);
  let gone;
  if (stamped.length) {
    const max = Math.max(...stamped.map(e => e.createdAt));
    gone = stamped.filter(e => e.createdAt === max);
  } else {
    gone = [state.events[state.events.length - 1]];
  }
  const inEv = gone.find(e => e.t === 'in'); // si era un cambio, el que salió vuelve a la cancha
  if (inEv) {
    const list = state.onCourt[inEv.team] || [], i = list.indexOf(inEv.player);
    if (i >= 0) {
      list[i] = inEv.ref;
      localStorage.setItem('bba-anotador:quinteto:' + inEv.team, JSON.stringify(list));
    }
  }
  state.events = state.events.filter(e => !gone.includes(e));
  if (editingId && gone.some(e => e.id === editingId)) closeEdit();
  save(); step = null; draft = null; subPick = null; render();
  toast('Deshecho: ' + (inEv ? 'cambio' : (ACTIONS[gone[0]?.t] || 'jugada')));
}
$('undo').onclick = undoLast;

$('lastplay').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.lpUndo !== undefined) return undoLast();
  if (b.dataset.lpPending !== undefined) return nextPending();
  const last = [...state.events].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)).at(-1);
  if (!last) return;
  if (b.dataset.lpEdit !== undefined) return openEdit(last.id);
  if (b.dataset.lpSeek !== undefined && yt && ytReady) { yt.seekTo(+b.dataset.lpSeek, true); yt.pauseVideo(); return; }
  if (b.dataset.lpView !== undefined) {
    if (yt && ytReady) { yt.seekTo(Math.max(0, last.videoSec - 1), true); yt.playVideo(); }
    else {
      $('log').open = true;
      render(last.id);
      const row = document.querySelector(`#plays tr[data-id="${CSS.escape(last.id)}"]`);
      row?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }
});

$('shotsToggle').onclick = () => {
  shotsOn = !shotsOn;
  localStorage.setItem('bba-anotador:tiros', shotsOn ? '1' : '0');
  render();
};
$('obLoad').onclick = () => {
  if (!$('url').value.trim()) { $('url').focus(); return toast('Pega el link del video primero'); }
  $('load').click();
};

$('url').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('load').click(); } });
$('load').onclick = () => {
  const url = $('url').value.trim();
  if (!videoId(url)) return toast('Link de YouTube no válido');
  const saved = localStorage.getItem('bba-anotador:' + videoId(url));
  if (saved) { state = JSON.parse(saved); toast(`Recuperé ${state.events.length} jugadas guardadas de este video`); }
  else state = { ...state, videoUrl:url, quarters:{}, events:[], onCourt:{}, checks:[] };
  state.videoUrl = url;
  $('teamA').value = state.teamA; $('teamB').value = state.teamB;
  localStorage.setItem('bba-anotador:ultimo', url);
  save(); loadVideo(); render();
};
for (const id of ['teamA', 'teamB']) $(id).onchange = e => { state[id] = e.target.value; save(); cancel(); };
$('speed').onchange = e => { if (yt && ytReady) yt.setPlaybackRate(+e.target.value); };

$('export').onclick = () => {
  const real = state.events.filter(e => !e.pending);
  const pend = pendings();
  const out = {
    formato: 'bba-anotador/2',
    juego: { video: state.videoUrl, teamA: state.teamA, teamB: state.teamB, marcador: { [state.teamA]: scoreAt(state.teamA), [state.teamB]: scoreAt(state.teamB) }, iniciosDeCuarto: state.quarters, duracionCuartoSeg: QUARTER_SEC, cuadres: state.checks || [] },
    // t/team/player/q = lo que registra la Mesa técnica; el resto es extra nuestro.
    events: real.map((e, i) => { const { q, clock } = quarterAt(e.videoSec);
      return { orden: i + 1, id: e.id, t: e.t, team: e.team, player: e.player, q, videoSeg: Math.round(e.videoSec * 10) / 10, relojEstimado: clock == null ? null : fmt(clock), zona: e.zone, x: e.x, y: e.y, ligadaA: e.ref || null }; }),
    pendientes: pend.map(e => ({ t: e.t, videoSeg: Math.round(e.videoSec * 10) / 10, ligadaA: e.ref })),
  };
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(out, null, 2)], { type:'application/json' }));
  a.download = `bba-${state.teamA}-vs-${state.teamB}-${new Date().toISOString().slice(0,10)}.json`.toLowerCase();
  a.click();
  toast(`Exportado: ${real.length} jugada${real.length === 1 ? '' : 's'}${pend.length ? ` · ${pend.length} pendiente${pend.length === 1 ? '' : 's'}` : ''}`);
};
$('import').onclick = () => $('file').click();
$('file').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    state = { videoUrl:d.juego.video, teamA:d.juego.teamA, teamB:d.juego.teamB, quarters:d.juego.iniciosDeCuarto || {}, checks:d.juego.cuadres || [], onCourt:{},
      events: d.events.map(x => ({ id:x.id || crypto.randomUUID(), ref:x.ligadaA || undefined, t:x.t, team:x.team, player:x.player, q:x.q, videoSec:x.videoSeg, x:x.x, y:x.y, zone:x.zona })) };
    $('url').value = state.videoUrl; $('teamA').value = state.teamA; $('teamB').value = state.teamB;
    subPick = null; closeEdit();
    save(); loadVideo(); render(); toast(`Importadas ${state.events.length} jugadas`);
  } catch { toast('Ese archivo no es un JSON del anotador'); }
  e.target.value = '';
};

document.addEventListener('keydown', e => {
  if (!$('editModal').hidden) {
    if (e.key === 'Escape') { e.preventDefault(); closeEdit(); }
    else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); $('editSave').click(); }
    return;
  }
  if (e.target.matches?.('input:not([type=range]), select, textarea')) return;
  if (e.metaKey || e.ctrlKey) {
    if (!e.altKey && !e.shiftKey && (e.code === 'KeyZ' || e.key.toLowerCase() === 'z')) { e.preventDefault(); undoLast(); }
    return;
  }
  const code = e.code;
  if (e.key === 'Escape') { if (step?.kind === 'ft') ftDone(); else if (step) skipStep(); else cancel(); return; }
  if (e.key === ' ') { e.preventDefault(); togglePlay(); return; }
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); nudge(e.key === 'ArrowLeft' ? -1 : 1, e.shiftKey); return; }

  if (step?.kind === 'ft') {
    if (code === 'Digit1') ft(true);
    else if (code === 'Digit2') ft(false);
    else if (e.key === 'Enter') ftDone();
    return;
  }
  if (step && (e.key === '?' || e.key === '/' || e.key === '¿' || e.key === "'")) { e.preventDefault(); return markPending(); }
  for (const [i, codes] of PLAYER_CODES.entries()) {
    const j = codes.indexOf(code);
    if (j >= 0) { e.preventDefault(); const p = court(i ? state.teamB : state.teamA)[j]; return step ? follow(p) : startDraft(p); }
  }
  if (draft && !step) {
    const z = ZONE_KEYS.find(z => z.code === code);
    if (z) { e.preventDefault(); return zoneKey(z); }
    const a = ACTION_CODES[code];
    if (a) { e.preventDefault(); return a === 'made' || a === 'miss' ? shotKey(a) : commit(a); }
  }
});

// ---------- Arranque ----------
// Letra de cada zona + su nombre corto, para aprenderlas mirando la cancha
const ZONE_SHORT = { KeyQ:'esquina', KeyW:'bloque', KeyE:'ala', KeyR:'codo', KeyT:'media frente', KeyY:'pintura', KeyU:'codo', KeyI:'ala', KeyO:'bloque', KeyP:'esquina', KeyB:'triple frente', KeyN:'media cancha' };
// Las letras van encima de los tiros, con fondo, para que nunca se tapen
$('zkeys').innerHTML = ZONE_KEYS.map(z => { const x = Math.min(468, Math.max(32, z.x)), y = Math.max(26, z.y);
  return `<rect class="zb" x="${x - 17}" y="${y - 20}" width="34" height="30" rx="7"/><text class="zk" x="${x}" y="${y + 3}" text-anchor="middle">${z.label}</text>` +
         `<text class="zn" x="${x}" y="${y + 25}" text-anchor="middle">${ZONE_SHORT[z.code]}</text>`; }).join('');
for (const id of ['teamA', 'teamB']) $(id).innerHTML = TEAMS.map(t => `<option>${t.name}</option>`).join('');
const last = localStorage.getItem('bba-anotador:ultimo');
if (last && localStorage.getItem('bba-anotador:' + videoId(last))) state = { checks:[], onCourt:{}, ...JSON.parse(localStorage.getItem('bba-anotador:' + videoId(last))) };
else state = { ...state, teamA:'Titanes', teamB:'Lobos' };
$('url').value = state.videoUrl; $('teamA').value = state.teamA; $('teamB').value = state.teamB;
render();
