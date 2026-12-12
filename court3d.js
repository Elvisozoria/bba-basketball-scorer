// Cancha completa en 3D con Three.js. Sin dependencias externas: el módulo vive en vendor/.
import * as THREE from './vendor/three.module.js';
import { playerInfo, teamInfo, findAssist } from './viz-data.js';

const COURT_L = 28;      // largo FIBA
const COURT_W = 15;      // ancho FIBA
const HOOP_X = 12.425;   // centro del aro desde el centro de la cancha
const RIM_Y = 3.05;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function attackSide(team, teamA, q) {
    const first = (team === teamA) ? 1 : -1;
    return (q || 1) <= 2 ? first : -first;
}

function courtPoint(e, game) {
    if (e.x == null || e.y == null) return null;
    const side = attackSide(e.team, game.teamA, e.q);
    return {
        x: side * (14 - (e.y / 470) * 14),
        z: (e.x / 500 - 0.5) * 15,
        side,
    };
}

function makeWoodTexture() {
    const c = document.createElement('canvas');
    c.width = 1024; c.height = 512;
    const g = c.getContext('2d');
    g.fillStyle = '#d7a15f';
    g.fillRect(0, 0, c.width, c.height);
    const rows = 18;
    for (let i = 0; i < rows; i++) {
        const h = c.height / rows;
        const y = i * h;
        const light = i % 2 ? 0.035 : -0.025;
        g.fillStyle = `rgba(${light > 0 ? 255 : 70},${light > 0 ? 230 : 30},${light > 0 ? 180 : 10},${Math.abs(light)})`;
        g.fillRect(0, y, c.width, h);
        g.strokeStyle = 'rgba(72,42,18,.22)';
        g.lineWidth = 1.2;
        g.beginPath(); g.moveTo(0, y + h); g.lineTo(c.width, y + h); g.stroke();
        for (let n = 0; n < 5; n++) {
            g.strokeStyle = `rgba(90,55,22,${0.03 + Math.random() * 0.035})`;
            g.lineWidth = 0.7 + Math.random();
            g.beginPath();
            const yy = y + Math.random() * h;
            g.moveTo(0, yy);
            g.bezierCurveTo(c.width * .3, yy + (Math.random() - .5) * 4, c.width * .7, yy + (Math.random() - .5) * 4, c.width, yy);
            g.stroke();
        }
        const cut = Math.random() * c.width;
        g.strokeStyle = 'rgba(70,40,16,.18)';
        g.beginPath(); g.moveTo(cut, y); g.lineTo(cut, y + h); g.stroke();
    }
    // Luz suave en el centro
    const rg = g.createRadialGradient(c.width / 2, c.height / 2, 20, c.width / 2, c.height / 2, c.width * .6);
    rg.addColorStop(0, 'rgba(255,244,210,.16)');
    rg.addColorStop(1, 'rgba(80,35,0,.10)');
    g.fillStyle = rg; g.fillRect(0, 0, c.width, c.height);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return tex;
}

function makeLabelTexture(player, accent) {
    const c = document.createElement('canvas');
    c.width = 512; c.height = 192;
    const g = c.getContext('2d');
    g.clearRect(0, 0, c.width, c.height);
    const r = 34;
    g.fillStyle = 'rgba(7,10,17,.88)';
    g.beginPath();
    g.roundRect(12, 24, 488, 140, r);
    g.fill();
    g.strokeStyle = accent;
    g.lineWidth = 6;
    g.stroke();
    g.fillStyle = accent;
    g.beginPath(); g.roundRect(12, 24, 16, 140, [r, 0, 0, r]); g.fill();
    g.fillStyle = '#ffffff';
    g.font = '700 72px -apple-system, "SF Pro Display", Helvetica, Arial, sans-serif';
    g.textBaseline = 'middle';
    g.fillText(`#${player.number || '—'}`, 50, 96);
    const name = (player.display || '').split(' ').slice(-1)[0].toUpperCase();
    g.font = '700 58px -apple-system, "SF Pro Display", Helvetica, Arial, sans-serif';
    g.fillStyle = '#e9eef8';
    g.fillText(name.slice(0, 10), 190, 96);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return tex;
}

function makeShotTexture(color, made) {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    g.clearRect(0, 0, 128, 128);
    g.translate(64, 64);
    g.strokeStyle = color;
    g.fillStyle = color;
    g.lineWidth = 9;
    g.shadowColor = color;
    g.shadowBlur = 5;
    g.beginPath(); g.arc(0, 0, 39, 0, Math.PI * 2); g.stroke();
    if (made) {
        g.globalAlpha = .92;
        g.beginPath(); g.arc(0, 0, 21, 0, Math.PI * 2); g.fill();
        g.globalAlpha = 1;
        g.strokeStyle = 'rgba(255,255,255,.8)'; g.lineWidth = 4;
        g.beginPath(); g.arc(0, 0, 21, 0, Math.PI * 2); g.stroke();
    } else {
        g.lineWidth = 10;
        g.beginPath(); g.moveTo(-24, -24); g.lineTo(24, 24); g.moveTo(24, -24); g.lineTo(-24, 24); g.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return tex;
}

function makeCourtText(text, color, opacity = .3) {
    const c = document.createElement('canvas');
    c.width = 512; c.height = 256;
    const g = c.getContext('2d');
    g.clearRect(0, 0, 512, 256);
    g.fillStyle = color;
    g.globalAlpha = opacity;
    g.font = '900 170px -apple-system, "SF Pro Display", Helvetica, Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, 256, 138);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return tex;
}

export function createCourt(container, opts = {}) {
    const renderer = new THREE.WebGLRenderer({ canvas: opts.canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;

    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0x070a12, 60, 105);

    const camera = new THREE.PerspectiveCamera(39, 1, 0.1, 180);
    const cam = { az: -0.08, pol: 0.93, dist: 40, taz: -0.08, tpol: 0.93, tdist: 40 };
    let camMode = 'broadcast';
    const target = new THREE.Vector3(0, -2.1, 0);
    const updateCamera = () => {
        cam.az += (cam.taz - cam.az) * .14;
        cam.pol += (cam.tpol - cam.pol) * .14;
        cam.dist += (cam.tdist - cam.dist) * .14;
        const p = cam.pol, a = cam.az, d = cam.dist;
        camera.position.set(
            target.x + d * Math.sin(p) * Math.sin(a),
            target.y + d * Math.cos(p),
            target.z + d * Math.sin(p) * Math.cos(a),
        );
        camera.lookAt(target);
    };
    updateCamera();

    // Luces
    scene.add(new THREE.HemisphereLight(0xf4f7ff, 0x1a2333, 1.25));
    const key = new THREE.DirectionalLight(0xfff4dd, 2.25);
    key.position.set(9, 24, 12);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -20; key.shadow.camera.right = 20;
    key.shadow.camera.top = 15; key.shadow.camera.bottom = -15;
    key.shadow.camera.near = 1; key.shadow.camera.far = 65;
    key.shadow.bias = -0.0006;
    scene.add(key);
    const fill = new THREE.DirectionalLight(0x7ba7ff, .55);
    fill.position.set(-14, 12, -10);
    scene.add(fill);

    // Piso del arena
    const arena = new THREE.Mesh(
        new THREE.PlaneGeometry(72, 48),
        new THREE.MeshStandardMaterial({ color: 0x080c14, roughness: .95, metalness: .05 })
    );
    arena.rotation.x = -Math.PI / 2;
    arena.position.y = -0.09;
    arena.receiveShadow = true;
    scene.add(arena);

    // Cancha
    const court = new THREE.Mesh(
        new THREE.PlaneGeometry(COURT_L, COURT_W),
        new THREE.MeshStandardMaterial({ map: makeWoodTexture(), roughness: .78, metalness: .02 })
    );
    court.rotation.x = -Math.PI / 2;
    court.position.y = 0;
    court.receiveShadow = true;
    scene.add(court);

    const lineMat = new THREE.LineBasicMaterial({ color: 0xfff8ea, transparent: true, opacity: .88 });
    const faintMat = new THREE.LineBasicMaterial({ color: 0xfff8ea, transparent: true, opacity: .34 });
    // Las líneas van en un grupo aparte, en coordenadas de mundo: el plano de la
    // cancha está rotado y si se cuelgan de él quedarían de pie.
    const lineGroup = new THREE.Group();
    scene.add(lineGroup);
    const line = (pts, mat = lineMat) => {
        const geo = new THREE.BufferGeometry().setFromPoints(pts.map(([x, z]) => new THREE.Vector3(x, 0.024, z)));
        const l = new THREE.Line(geo, mat);
        l.renderOrder = 2;
        lineGroup.add(l);
        return l;
    };
    const arc = (cx, cz, r, a0, a1, mat = lineMat, seg = 80) => {
        const pts = [];
        for (let i = 0; i <= seg; i++) {
            const a = a0 + (a1 - a0) * i / seg;
            pts.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]);
        }
        return line(pts, mat);
    };
    const circle = (cx, cz, r, mat = lineMat, seg = 72) => arc(cx, cz, r, 0, Math.PI * 2, mat, seg);

    // Líneas de la cancha
    line([[-14, -7.5], [14, -7.5], [14, 7.5], [-14, 7.5], [-14, -7.5]]);
    line([[0, -7.5], [0, 7.5]]);
    circle(0, 0, 1.8);
    circle(0, 0, 1.75, faintMat);

    for (const side of [1, -1]) {
        const xb = side * 14;
        const paint = side * 8.2;
        line([[xb, -2.45], [paint, -2.45], [paint, 2.45], [xb, 2.45]]);
        circle(paint, 0, 1.8);
        // Media luna restringida
        const a0 = side > 0 ? Math.PI / 2 : -Math.PI / 2;
        const a1 = side > 0 ? Math.PI * 1.5 : Math.PI * .5;
        arc(side * HOOP_X, 0, 1.25, a0, a1, faintMat, 40);
        // Triple
        const hx = side * HOOP_X;
        const corner = 6.6;
        const dx = Math.sqrt(6.75 * 6.75 - corner * corner);
        line([[xb, -corner], [side * (14 - dx), -corner]], lineMat);
        line([[xb, corner], [side * (14 - dx), corner]], lineMat);
        const aa = Math.acos((side * (14 - dx) - hx) / 6.75);
        if (side > 0) arc(hx, 0, 6.75, aa, Math.PI * 2 - aa, lineMat, 100);
        else arc(hx, 0, 6.75, -aa, aa, lineMat, 100);
        // Tablero
        line([[side * 12.8, -0.9], [side * 12.8, 0.9]]);
        // Medio campo
        line([[0, -0.9], [0, 0.9]], faintMat);
    }

    // Aros, tableros y soportes
    const rimMat = new THREE.MeshStandardMaterial({ color: 0xe4572e, roughness: .35, metalness: .55, emissive: 0x3a0d02, emissiveIntensity: .35 });
    const boardMat = new THREE.MeshStandardMaterial({ color: 0xdce6f5, transparent: true, opacity: .28, roughness: .18, metalness: .1, side: THREE.DoubleSide });
    const boardFrameMat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: .55 });
    const metalMat = new THREE.MeshStandardMaterial({ color: 0x2b3444, roughness: .55, metalness: .45 });
    const netMat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: .44 });
    const rimFlashes = [];
    for (const side of [1, -1]) {
        const hx = side * HOOP_X;
        const rim = new THREE.Mesh(new THREE.TorusGeometry(.225, .018, 10, 32), rimMat);
        rim.rotation.x = Math.PI / 2;
        rim.position.set(hx, RIM_Y, 0);
        rim.castShadow = true;
        scene.add(rim);

        const board = new THREE.Mesh(new THREE.BoxGeometry(.055, 1.05, 1.8), boardMat);
        board.position.set(side * 12.8, 3.45, 0);
        scene.add(board);
        const framePts = [
            [side * 12.77, 2.925, -.9], [side * 12.77, 3.975, -.9], [side * 12.77, 3.975, .9],
            [side * 12.77, 2.925, .9], [side * 12.77, 2.925, -.9],
        ].map(([x, y, z]) => new THREE.Vector3(x, y, z));
        scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(framePts), boardFrameMat));
        // Cuadro interior del tablero
        const inner = [
            [side * 12.755, 3.2, -.3], [side * 12.755, 3.6, -.3], [side * 12.755, 3.6, .3],
            [side * 12.755, 3.2, .3], [side * 12.755, 3.2, -.3],
        ].map(([x, y, z]) => new THREE.Vector3(x, y, z));
        scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(inner), new THREE.LineBasicMaterial({ color: 0xff8a52, transparent: true, opacity: .7 })));

        // Red
        const netPts = [];
        const n = 12;
        for (let i = 0; i < n; i++) {
            const a = i / n * Math.PI * 2;
            const r1 = .225;
            netPts.push([hx + Math.cos(a) * r1, RIM_Y, Math.sin(a) * r1], [hx + Math.cos(a) * .12, RIM_Y - .48, Math.sin(a) * .12]);
            const a2 = (i + 1) / n * Math.PI * 2;
            netPts.push([hx + Math.cos(a) * r1, RIM_Y, Math.sin(a) * r1], [hx + Math.cos(a2) * r1, RIM_Y, Math.sin(a2) * r1]);
            netPts.push([hx + Math.cos(a) * .12, RIM_Y - .48, Math.sin(a) * .12], [hx + Math.cos(a2) * .12, RIM_Y - .48, Math.sin(a2) * .12]);
        }
        const netGeo = new THREE.BufferGeometry().setFromPoints(netPts.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
        scene.add(new THREE.LineSegments(netGeo, netMat));

        // Soporte
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(.075, .12, 3.45, 10), metalMat);
        pole.position.set(side * 14.55, 1.72, 0);
        pole.castShadow = true;
        scene.add(pole);
        const arm = new THREE.Mesh(new THREE.BoxGeometry(1.75, .09, .09), metalMat);
        arm.position.set(side * 13.68, 3.55, 0);
        scene.add(arm);

        // Aro que destella
        const flash = new THREE.Mesh(
            new THREE.TorusGeometry(.36, .035, 8, 40),
            new THREE.MeshBasicMaterial({ color: 0x8dffc4, transparent: true, opacity: 0, depthWrite: false })
        );
        flash.rotation.x = Math.PI / 2;
        flash.position.set(hx, RIM_Y, 0);
        scene.add(flash);
        rimFlashes.push({ side, mesh: flash, until: 0 });
    }

    // Letras en la cancha
    const bba = new THREE.Mesh(
        new THREE.PlaneGeometry(4.8, 2.4),
        new THREE.MeshBasicMaterial({ map: makeCourtText('BBA', '#f6e7c8', .22), transparent: true, depthWrite: false })
    );
    bba.rotation.x = -Math.PI / 2;
    bba.position.set(0, .035, 0);
    scene.add(bba);

    // Franjas de equipo en las bandas
    for (const [z, team] of [[7.42, opts.teamA], [-7.42, opts.teamB]]) {
        const info = teamInfo(team);
        const strip = new THREE.Mesh(
            new THREE.PlaneGeometry(27.6, .16),
            new THREE.MeshBasicMaterial({ color: info.accent, transparent: true, opacity: .55, depthWrite: false })
        );
        strip.rotation.x = -Math.PI / 2;
        strip.position.set(0, .028, z);
        scene.add(strip);
    }

    // Jugadores
    const markers = new Map();
    const playerGroup = new THREE.Group();
    scene.add(playerGroup);
    let game = null;

    function clearMarkers() {
        for (const m of markers.values()) playerGroup.remove(m.group);
        markers.clear();
    }

    function buildMarkers(g) {
        clearMarkers();
        const seen = new Set();
        const names = [];
        for (const team of [g.teamA, g.teamB]) for (const p of g.lineups.players[team] || []) if (!seen.has(p)) { seen.add(p); names.push({ name: p, team }); }
        for (const n of names) makeMarker(n.name, n.team);
    }

    function makeMarker(name, teamName) {
        const info = playerInfo(name);
        const t = teamInfo(teamName);
        const group = new THREE.Group();
        group.position.set(0, 0, 8.8);
        const baseMat = new THREE.MeshStandardMaterial({ color: t.color, roughness: .42, metalness: .12, emissive: t.accent, emissiveIntensity: .08 });
        const base = new THREE.Mesh(new THREE.CylinderGeometry(.3, .34, .1, 24), baseMat);
        base.position.y = .05;
        base.castShadow = true;
        group.add(base);
        const ringMat = new THREE.MeshBasicMaterial({ color: t.accent, transparent: true, opacity: .9 });
        const ring = new THREE.Mesh(new THREE.TorusGeometry(.36, .022, 8, 32), ringMat);
        ring.rotation.x = Math.PI / 2;
        ring.position.y = .1;
        group.add(ring);
        const jersey = new THREE.Mesh(
            new THREE.CylinderGeometry(.13, .2, .55, 12),
            new THREE.MeshStandardMaterial({ color: t.accent, roughness: .55 })
        );
        jersey.position.y = .36;
        jersey.castShadow = true;
        group.add(jersey);
        const labelTex = makeLabelTexture(info, t.accent);
        const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: labelTex, transparent: true, depthWrite: false }));
        label.scale.set(2.02, .76, 1);
        label.center.set(.5, 0);
        label.position.y = .82;
        group.add(label);

        // Etiquetas alternas a dos alturas: con 10 jugadores se tapaban entre sí.
        const slot = markers.size;

        const activeMat = new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0, depthWrite: false });
        const active = new THREE.Mesh(new THREE.TorusGeometry(.5, .035, 8, 40), activeMat);
        active.rotation.x = Math.PI / 2;
        active.position.y = .06;
        group.add(active);

        group.userData = { name, team: teamName, target: new THREE.Vector3(0, 0, 8.8), base, ring, label, active, baseMat, ringMat, labelMat: label.material, activeMat, onCourt: false, slot };
        markers.set(name, group);
        playerGroup.add(group);
        return group;
    }

    // Balón
    const ball = new THREE.Mesh(
        new THREE.SphereGeometry(.16, 18, 14),
        new THREE.MeshStandardMaterial({ color: 0xe8862f, emissive: 0x5c2a08, emissiveIntensity: .55, roughness: .55, metalness: .05 })
    );
    ball.castShadow = true;
    ball.visible = false;
    scene.add(ball);

    const trailGeo = new THREE.BufferGeometry();
    const trailPos = new Float32Array(30 * 3);
    trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPos, 3));
    trailGeo.setDrawRange(0, 0);
    const trailMat = new THREE.LineBasicMaterial({ color: 0xffc45c, transparent: true, opacity: .5 });
    const trail = new THREE.Line(trailGeo, trailMat);
    trail.frustumCulled = false;
    scene.add(trail);
    const trailPoints = [];

    // El arco del tiro es un tubo: las líneas de WebGL siempre miden 1 px y se perdían.
    const arcMat = new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: .58, depthWrite: false });
    const arcLine = new THREE.Mesh(new THREE.BufferGeometry(), arcMat);
    arcLine.visible = false;
    arcLine.frustumCulled = false;
    scene.add(arcLine);
    function setArc(pts) {
        arcLine.geometry.dispose();
        arcLine.geometry = new THREE.BufferGeometry();
        if (!pts?.length) { arcLine.visible = false; return; }
        arcLine.geometry = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, .027, 6, false);
        arcLine.visible = true;
        arcMat.opacity = .58;
    }

    // Marcadores de tiros
    const shotGroup = new THREE.Group();
    scene.add(shotGroup);
    let shotMeshes = [];
    let shotTextures = new Map();
    let activeShotId = null;

    // Anillo que marca el tiro que se está viendo.
    const activeRingMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false });
    const activeRing = new THREE.Mesh(new THREE.TorusGeometry(.52, .045, 8, 40), activeRingMat);
    activeRing.rotation.x = -Math.PI / 2;
    activeRing.position.y = .05;
    activeRing.visible = false;
    activeRing.renderOrder = 5;
    shotGroup.add(activeRing);

    function clearShots() {
        for (const m of shotMeshes) { shotGroup.remove(m); m.geometry.dispose(); }
        shotMeshes = [];
        for (const tex of shotTextures.values()) tex.dispose();
        shotTextures.clear();
        activeShotId = null;
        activeRing.visible = false;
    }

    function highlightShot(id) {
        activeShotId = id || null;
        const m = id ? shotMeshes.find(x => x.userData.eventId === id) : null;
        if (!m) { activeRing.visible = false; return; }
        activeRing.visible = true;
        activeRing.position.set(m.position.x, .05, m.position.z);
        activeRingMat.color.set(m.userData.accent);
    }

    function shotTexture(color, made) {
        const key = `${color}-${made}`;
        if (!shotTextures.has(key)) shotTextures.set(key, makeShotTexture(color, made));
        return shotTextures.get(key);
    }

    function setShots(shots) {
        clearShots();
        if (!game) return;
        for (const e of shots) {
            if (e.x == null || e.y == null) continue;
            const p = courtPoint(e, game);
            if (!p) continue;
            const made = e.t === 'p2m' || e.t === 'p3m';
            const color = teamInfo(e.team).accent;
            const tex = shotTexture(color, made);
            const size = made ? .62 : .54;
            const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: made ? .8 : .55, depthWrite: false });
            const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size), mat);
            mesh.rotation.x = -Math.PI / 2;
            mesh.position.set(p.x, .045, p.z);
            mesh.renderOrder = 4;
            mesh.userData.eventId = e.id;
            mesh.userData.accent = color;
            shotGroup.add(mesh);
            shotMeshes.push(mesh);
        }
    }

    // Interacción de cámara y clic en tiros
    const canvas = renderer.domElement;
    let drag = null;
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const onPointerDown = e => {
        drag = { x: e.clientX, y: e.clientY, az: cam.taz, pol: cam.tpol, moved: 0 };
        canvas.setPointerCapture?.(e.pointerId);
    };
    const onPointerMove = e => {
        if (!drag) return;
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        drag.moved = Math.max(drag.moved, Math.abs(dx) + Math.abs(dy));
        cam.taz = drag.az - dx * .0055;
        cam.tpol = clamp(drag.pol + dy * .0042, .12, 1.38);
    };
    const onPointerUp = e => {
        if (!drag) return;
        const wasClick = drag.moved < 5;
        drag = null;
        if (!wasClick || !shotMeshes.length) return;
        const r = canvas.getBoundingClientRect();
        pointer.x = ((e.clientX - r.left) / r.width) * 2 - 1;
        pointer.y = -((e.clientY - r.top) / r.height) * 2 + 1;
        raycaster.setFromCamera(pointer, camera);
        const hit = raycaster.intersectObjects(shotMeshes, false)[0];
        if (hit?.object?.userData?.eventId && opts.onShotClick) opts.onShotClick(hit.object.userData.eventId);
    };
    const onWheel = e => {
        e.preventDefault();
        cam.tdist = clamp(cam.tdist * (1 + e.deltaY * .0012), 20, 58);
    };
    const onDouble = () => setCamera('broadcast');
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', () => { drag = null; });
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('dblclick', onDouble);

    function setCamera(mode) {
        camMode = mode;
        if (mode === 'aerial') { cam.taz = 0; cam.tpol = .17; cam.tdist = 36; }
        else if (mode === 'side') { cam.taz = .55; cam.tpol = 1.03; cam.tdist = 36; }
        else { cam.taz = -.08; cam.tpol = .93; cam.tdist = 40; resize(); }
    }

    // Estado de la jugada
    let cur = null;       // { event, lineups, id, plan, start, end, side, ... }
    let activeName = null;
    let lastPossession = null;
    let lastT = performance.now();
    let lastProgress = 0;

    function setGame(g) {
        game = g;
        buildMarkers(g);
        lastPossession = g.teamA;
    }

    function spotSet(side) {
        return [
            [side * 5.85, 0],
            [side * 8.2, -5.35],
            [side * 8.2, 5.35],
            [side * 11.15, -2.0],
            [side * 11.15, 2.0],
        ];
    }

    function benchSpot(team, index) {
        const z = team === game.teamA ? 8.75 : -8.75;
        return [-9 + index * 2.0, z];
    }

    function beginEvent(event, lineups) {
        if (!game || !event) return;
        const off = event.t === 'tov' ? (event.team === game.teamA ? game.teamB : game.teamA) : event.team;
        const def = off === game.teamA ? game.teamB : game.teamA;
        const side = attackSide(off, game.teamA, event.q);
        lastPossession = off;
        const offLine = (lineups?.[off] || []).filter(Boolean).slice(0, 5);
        const defLine = (lineups?.[def] || []).filter(Boolean).slice(0, 5);
        const std = spotSet(side);
        const used = [];
        const offSpots = new Map();

        const shooter = event.player && evTypeShot(event.t) ? event.player : null;
        const rebounder = (event.t === 'oreb' || event.t === 'dreb') ? event.player : null;
        const key = event.player;

        // Punto del tiro (o del jugador clave)
        let keySpot = std[0];
        if (shooter && event.x != null && event.y != null) {
            const p = courtPoint(event, game);
            if (p) keySpot = [p.x, p.z];
        } else if (rebounder) {
            keySpot = [side * 11.45, (event.t === 'oreb' ? 1.9 : -1.9)];
        } else {
            keySpot = std[0];
        }

        // Asistente
        const assist = evTypeShot(event.t) ? findAssist(game, event) : null;
        let assistSpot = null;
        if (assist && offLine.includes(assist.player) && assist.player !== shooter) {
            assistSpot = [side * 6.1, assist.player === offLine[0] ? -3.8 : 3.8];
        }

        // Asignar ofensiva
        const assigned = new Set();
        if (key && offLine.includes(key)) { offSpots.set(key, keySpot); assigned.add(key); }
        if (assist && offLine.includes(assist.player) && !assigned.has(assist.player)) { offSpots.set(assist.player, assistSpot); assigned.add(assist.player); }
        let si = 0;
        for (const p of offLine) {
            if (assigned.has(p)) continue;
            while (si < std.length && closeSpot(std[si], keySpot, 1.2)) si++;
            offSpots.set(p, std[Math.min(si, std.length - 1)]);
            si++;
        }

        // Defensiva: entre su atacante y el aro
        const defSpots = new Map();
        const hoop = new THREE.Vector2(side * HOOP_X, 0);
        defLine.forEach((p, i) => {
            const mate = offLine[i] || offLine[0];
            const sp = offSpots.get(mate) || std[i % std.length];
            const v = new THREE.Vector2(sp[0], sp[1]);
            const dir = hoop.clone().sub(v);
            if (dir.length() > .01) dir.normalize();
            const shift = i === 0 ? 2.0 : 1.55;
            const lateral = (i % 2 ? .85 : -.85);
            defSpots.set(p, [v.x + dir.x * shift - dir.y * lateral, v.y + dir.y * shift + dir.x * lateral]);
        });

        // Aplicar objetivos a los 10 (y a la banca)
        for (const team of [game.teamA, game.teamB]) {
            const line = (lineups?.[team] || []).filter(Boolean);
            let benchIndex = 0;
            for (const [name, m] of markers) {
                if (m.userData.team !== team) continue;
                const on = line.includes(name);
                const isOff = team === off;
                let sp = null;
                if (on) sp = isOff ? offSpots.get(name) : defSpots.get(name);
                if (!on) sp = benchSpot(team, benchIndex++);
                if (!sp) sp = benchSpot(team, benchIndex++);
                m.userData.target.set(sp[0], 0, sp[1]);
                m.userData.onCourt = on;
                setMarkerScale(m, on, name === key);
            }
        }

        // Balón
        const plan = makeBallPlan(event, side, offLine, keySpot, assist);
        const arcPts = plan.kind === 'shot' ? makeArcPoints(plan.start, plan.end) : null;
        setArc(arcPts);
        trailPoints.length = 0;
        trailGeo.setDrawRange(0, 0);
        ball.visible = plan.kind !== 'hold' && plan.kind !== 'none';

        cur = { event, lineups, id: event.id, side, plan, key, assist, arcPts, startedAt: performance.now() };
        activeName = key;
        lastProgress = 0;
        for (const f of rimFlashes) f.until = 0;
    }

    function closeSpot(a, b, d) { return Math.hypot(a[0] - b[0], a[1] - b[1]) < d; }

    function setMarkerScale(m, onCourt, active) {
        const s = onCourt ? 1 : .62;
        m.scale.setScalar(s);
        if (m.userData.label) m.userData.label.position.y = onCourt ? (m.userData.slot % 2 ? 1.32 : .86) : .5;
        if (m.userData.labelMat) m.userData.labelMat.opacity = onCourt ? 1 : .2;
        if (m.userData.baseMat) m.userData.baseMat.opacity = onCourt ? 1 : .3;
        if (m.userData.ringMat) m.userData.ringMat.opacity = onCourt ? .9 : .2;
        m.userData.activeMat.opacity = active ? .8 : 0;
    }

    function evTypeShot(t) { return t === 'p2m' || t === 'p2f' || t === 'p3m' || t === 'p3f'; }

    function makeBallPlan(event, side, offLine, keySpot, assist) {
        const p = event.player ? markers.get(event.player) : null;
        const keyPos = p ? p.userData.target : new THREE.Vector3(keySpot[0], 0, keySpot[1]);
        const start = new THREE.Vector3(keyPos.x, 2.0, keyPos.z);
        const rim = new THREE.Vector3(side * HOOP_X, RIM_Y, 0);
        if (evTypeShot(event.t)) {
            const made = event.t === 'p2m' || event.t === 'p3m';
            const dist = Math.hypot(keyPos.x - rim.x, keyPos.z - rim.z);
            const control = new THREE.Vector3((start.x + rim.x) / 2, Math.max(start.y, rim.y) + 1.4 + dist * .22, (start.z + rim.z) / 2);
            const assistPos = assist ? (markers.get(assist.player)?.userData.target || start) : null;
            return {
                kind: 'shot', made, start, end: rim, control,
                passStart: assistPos ? new THREE.Vector3(assistPos.x, 1.75, assistPos.z) : null,
                shooter: event.player, rim, side,
            };
        }
        if (event.t === 'ftm' || event.t === 'ftf') {
            const made = event.t === 'ftm';
            const ft = new THREE.Vector3(side * 8.2, 2.0, 0);
            const control = new THREE.Vector3((ft.x + rim.x) / 2, 4.6, 0);
            return { kind: 'shot', made, start: ft, end: rim, control, shooter: event.player, rim, side, freeThrow: true };
        }
        if (event.t === 'oreb' || event.t === 'dreb') {
            const reb = markers.get(event.player)?.userData.target || new THREE.Vector3(side * 11.4, 0, 0);
            return { kind: 'rebound', start: rim, end: new THREE.Vector3(reb.x, 1.75, reb.z), control: new THREE.Vector3((rim.x + reb.x) / 2, 4.0, (rim.z + reb.z) / 2), rim, side };
        }
        if (event.t === 'stl' || event.t === 'tov') {
            const opp = event.t === 'stl' ? event.team : (event.team === game.teamA ? game.teamB : game.teamA);
            const other = [...markers.values()].find(m => m.userData.team === opp && m.userData.onCourt);
            const o = other?.userData.target || new THREE.Vector3(-keyPos.x, 0, keyPos.z);
            return { kind: 'pass', start, end: new THREE.Vector3(o.x, 1.6, o.z), control: new THREE.Vector3((start.x + o.x) / 2, 2.7, (start.z + o.z) / 2), rim, side };
        }
        if (event.t === 'blk') {
            return { kind: 'block', start, end: rim, control: new THREE.Vector3((start.x + rim.x) / 2, 3.8, (start.z + rim.z) / 2), rim, side };
        }
        if (event.t === 'in' || event.t === 'out') {
            return { kind: 'none', start, end: start, control: start, rim, side };
        }
        return { kind: 'hold', start, end: start, control: start, rim, side };
    }

    function makeArcPoints(start, end) {
        const dist = Math.hypot(start.x - end.x, start.z - end.z);
        const control = new THREE.Vector3((start.x + end.x) / 2, Math.max(start.y, end.y) + 1.4 + dist * .22, (start.z + end.z) / 2);
        const pts = [];
        for (let i = 0; i <= 40; i++) {
            const t = i / 40;
            pts.push(new THREE.Vector3(
                (1 - t) * (1 - t) * start.x + 2 * (1 - t) * t * control.x + t * t * end.x,
                (1 - t) * (1 - t) * start.y + 2 * (1 - t) * t * control.y + t * t * end.y,
                (1 - t) * (1 - t) * start.z + 2 * (1 - t) * t * control.z + t * t * end.z,
            ));
        }
        return pts;
    }

    function bez(p0, p1, p2, t) {
        const u = 1 - t;
        return new THREE.Vector3(
            u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x,
            u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y,
            u * u * p0.z + 2 * u * t * p1.z + t * t * p2.z,
        );
    }

    function setEvent(event, progress, lineups, dt = .016) {
        if (!game) return;
        if (!event) {
            cur = null; ball.visible = false; arcLine.visible = false;
            activeName = null;
            for (const m of markers.values()) { m.userData.onCourt = false; m.userData.target.set(0, 0, 8.8); setMarkerScale(m, false, false); }
            return;
        }
        if (!cur || cur.id !== event.id) beginEvent(event, lineups);
        lastProgress = progress;
        updateScene(progress, dt);
    }

    function updateScene(progress, dt) {
        const t = performance.now();
        const d = clamp(dt, 0, .1);

        if (activeRing.visible) {
            activeRingMat.opacity = .55 + Math.sin(t * .006) * .2;
            activeRing.scale.setScalar(1 + Math.sin(t * .006) * .12);
        }

        // Posiciones
        for (const m of markers.values()) {
            const target = m.userData.target;
            if (m.position.distanceTo(target) > 9) m.position.copy(target);
            else m.position.lerp(target, 1 - Math.exp(-13 * d));
            const active = m.userData.name === activeName;
            m.userData.activeMat.opacity += ((active ? .75 : 0) - m.userData.activeMat.opacity) * .2;
            if (active) {
                const s = 1 + Math.sin(t * .006) * .1;
                m.userData.active.scale.setScalar(s);
            } else m.userData.active.scale.setScalar(1);
        }

        if (!cur) { ball.visible = false; return; }
        const plan = cur.plan;
        const p = clamp(progress, 0, 1);
        ball.visible = plan.kind !== 'hold' && plan.kind !== 'none';

        if (plan.kind === 'shot') {
            let shotStart = .0;
            if (plan.passStart) {
                const pu = clamp(p / .18, 0, 1);
                if (pu < 1) {
                    ball.position.lerpVectors(plan.passStart, plan.start, pu);
                    ball.position.y += Math.sin(pu * Math.PI) * .35;
                    shotStart = .18;
                } else shotStart = .18;
            }
            if (p >= shotStart) {
                const su = clamp((p - shotStart) / .52, 0, 1);
                const b = bez(plan.start, plan.control, plan.end, su);
                if (su >= 1) {
                    const after = clamp((p - shotStart - .52) / .36, 0, 1);
                    if (plan.made) {
                        b.y = plan.end.y - after * 1.75;
                        b.x += Math.sin(after * Math.PI) * .04;
                    } else {
                        const dir = (cur.side || 1) * -1;
                        b.x = plan.end.x + dir * Math.sin(after * Math.PI * .5) * .72;
                        b.z = Math.sin(after * Math.PI) * (cur.event?.x > 250 ? -.85 : .85);
                        b.y = plan.end.y + Math.sin(after * Math.PI) * .22 - after * 1.15;
                    }
                    if (after >= .98) ball.visible = false;
                }
                ball.position.copy(b);
                if (su >= .88 && plan.made && !cur.flashDone) {
                    cur.flashDone = true;
                    const f = rimFlashes.find(x => x.side === cur.side);
                    if (f) f.until = t + 520;
                }
            }
            if (arcLine.visible && cur.arcPts) {
                arcMat.opacity = Math.max(0, .72 - Math.max(0, p - .55) * 1.1);
                if (p > .98) arcLine.visible = false;
            }
        } else if (plan.kind === 'rebound') {
            const u = clamp(p / .7, 0, 1);
            ball.position.copy(bez(plan.start, plan.control, plan.end, u));
            if (u >= 1) ball.position.y = Math.max(1.2, plan.end.y - (p - .7) * .8);
        } else if (plan.kind === 'pass') {
            const u = clamp(p / .55, 0, 1);
            ball.position.copy(bez(plan.start, plan.control, plan.end, u));
        } else if (plan.kind === 'block') {
            const u = clamp(p / .55, 0, 1);
            ball.position.copy(bez(plan.start, plan.control, plan.end, u));
            if (u >= 1) ball.position.y = Math.max(.3, plan.end.y - (p - .55) * 4.5);
        } else if (plan.kind === 'hold') {
            ball.position.copy(plan.start);
        }

        if (ball.visible) {
            if (!trailPoints.length || ball.position.distanceTo(trailPoints[trailPoints.length - 1]) > .045) {
                trailPoints.push(ball.position.clone());
                if (trailPoints.length > 30) trailPoints.shift();
                for (let i = 0; i < trailPoints.length; i++) {
                    trailPos[i * 3] = trailPoints[i].x;
                    trailPos[i * 3 + 1] = trailPoints[i].y;
                    trailPos[i * 3 + 2] = trailPoints[i].z;
                }
                trailGeo.attributes.position.needsUpdate = true;
                trailGeo.setDrawRange(0, trailPoints.length);
            }
            trailMat.opacity = .38;
        } else {
            trailPoints.length = 0;
            trailGeo.setDrawRange(0, 0);
        }

        // Destello del aro
        for (const f of rimFlashes) {
            if (f.until) {
                const left = (f.until - t) / 520;
                if (left <= 0) { f.until = 0; f.mesh.material.opacity = 0; f.mesh.scale.setScalar(1); }
                else {
                    f.mesh.material.opacity = left * .85;
                    f.mesh.scale.setScalar(1 + (1 - left) * 1.4);
                }
            }
        }
    }

    function resize() {
        const el = renderer.domElement.parentElement;
        const w = el?.clientWidth || 1, h = el?.clientHeight || 1;
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        // La cámara de transmisión se ajusta al ancho: la cancha completa siempre entra.
        if (camMode === 'broadcast') {
            const tanHalfH = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect;
            cam.tdist = clamp(17.4 / (Math.sin(cam.tpol) * tanHalfH), 26, 48);
        }
    }
    const ro = new ResizeObserver(resize);
    if (renderer.domElement.parentElement) ro.observe(renderer.domElement.parentElement);
    resize();

    function render() {
        updateCamera();
        renderer.render(scene, camera);
    }

    function dispose() {
        ro.disconnect();
        canvas.removeEventListener('pointerdown', onPointerDown);
        canvas.removeEventListener('pointermove', onPointerMove);
        canvas.removeEventListener('pointerup', onPointerUp);
        canvas.removeEventListener('wheel', onWheel);
        canvas.removeEventListener('dblclick', onDouble);
        renderer.dispose();
    }

    function snap() {
        for (const m of markers.values()) m.position.copy(m.userData.target);
    }

    return { setGame, setShots, setEvent, setCamera, resize, render, dispose, snap, highlightShot, markers };
}
