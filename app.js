// GitCD Creator 98 — burn a GitHub repo onto a virtual CD-R
import * as THREE from 'three';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/* ============================== state ============================== */
const state = {
  repo: null,        // repo API object
  tree: [],          // file list [{path, size}]
  languages: {},     // {lang: bytes}
  contributors: [],  // [login]
  burned: false,
};

const $ = id => document.getElementById(id);

/* ============================== 3D scene ============================== */
const canvas = $('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const scene = new THREE.Scene();
scene.background = new THREE.Color('#008080');
const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
camera.position.set(0, 1.2, 4.2);
camera.lookAt(0, 0, 0);

scene.add(new THREE.AmbientLight(0xffffff, 0.5));
const key = new THREE.DirectionalLight(0xffffff, 1.2);
key.position.set(2, 3, 4);
scene.add(key);

// teal desktop "floor" glow
const rim = new THREE.DirectionalLight(0x66ffee, 0.4);
rim.position.set(-3, -2, -2);
scene.add(rim);

// ---- disc group ----
const disc = new THREE.Group();
disc.rotation.x = -0.55;
scene.add(disc);

const R_OUT = 1.2, R_HOLE = 0.15, R_HUB = 0.23, R_DATA0 = 0.45, THICK = 0.024;

// iridescent data face shader
const discUniforms = {
  uBurnR: { value: 0.0 },              // 0..1 progress across data area
  uHot: { value: 0.0 },                // 1 while laser is writing
  uTime: { value: 0 },
};
const faceMat = new THREE.ShaderMaterial({
  uniforms: discUniforms,
  side: THREE.DoubleSide,
  vertexShader: /* glsl */`
    varying vec2 vPos;
    varying vec3 vNormalW, vViewW;
    void main() {
      vPos = position.xy;
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vNormalW = normalize(mat3(modelMatrix) * normal);
      vViewW = normalize(cameraPosition - wp.xyz);
      gl_Position = projectionMatrix * viewMatrix * wp;
    }`,
  fragmentShader: /* glsl */`
    uniform float uBurnR;
    uniform float uHot;
    uniform float uTime;
    varying vec2 vPos;
    varying vec3 vNormalW, vViewW;

    vec3 hsv(float h, float s, float v) {
      vec3 k = mod(vec3(5.0, 3.0, 1.0) + h * 6.0, 6.0);
      return v - v * s * clamp(min(k, 4.0 - k), 0.0, 1.0);
    }

    void main() {
      float r = length(vPos);
      float ang = atan(vPos.y, vPos.x);
      float fres = pow(1.0 - abs(dot(vNormalW, vViewW)), 1.5);

      // radial rainbow diffraction bands sweeping with view angle
      float h = fract(r * 2.2 - fres * 2.0 + ang * 0.16 + uTime * 0.02);
      vec3 rainbow = hsv(h, 0.75, 1.0);
      vec3 silver = vec3(0.82, 0.84, 0.87);
      vec3 col = mix(silver, rainbow, 0.35 + 0.55 * fres);

      // hub: clear plastic ring
      if (r < ${R_HUB.toFixed(3)}) col = vec3(0.75, 0.78, 0.8);

      // burned region: darker dye from inner data radius outward
      float dataFrac = clamp((r - ${R_DATA0.toFixed(3)}) / (${R_OUT.toFixed(3)} - ${R_DATA0.toFixed(3)}), 0.0, 1.0);
      float burned = step(dataFrac, uBurnR) * step(${R_DATA0.toFixed(3)}, r);
      col = mix(col, col * vec3(0.62, 0.68, 0.8), burned * 0.75);

      // fine track grooves in burned area
      float groove = sin(r * 700.0) * 0.04 * burned;
      col += groove;

      // laser-hot leading edge (only while writing)
      float edge = smoothstep(0.012, 0.0, abs(dataFrac - uBurnR)) * step(0.001, uBurnR) * uHot;
      col += vec3(1.0, 0.25, 0.1) * edge * (0.7 + 0.3 * sin(uTime * 40.0));

      // specular streak
      float spec = pow(max(dot(reflect(-vViewW, vNormalW), normalize(vec3(0.4, 0.8, 0.5))), 0.0), 24.0);
      col += spec * 0.5;

      gl_FragColor = vec4(col, 1.0);
    }`,
});

const faceGeo = new THREE.RingGeometry(R_HOLE, R_OUT, 128, 1);
const face = new THREE.Mesh(faceGeo, faceMat);
face.position.z = THICK / 2;
disc.add(face);

// label side (back)
const backMat = new THREE.MeshStandardMaterial({ color: 0xdedede, metalness: 0.1, roughness: 0.6 });
const back = new THREE.Mesh(faceGeo.clone(), backMat);
back.position.z = -THICK / 2;
back.rotation.y = Math.PI;
disc.add(back);

// rim + hole wall
const rimGeo = new THREE.CylinderGeometry(R_OUT, R_OUT, THICK, 128, 1, true);
rimGeo.rotateX(Math.PI / 2);
disc.add(new THREE.Mesh(rimGeo, new THREE.MeshStandardMaterial({ color: 0xbbbbbb, metalness: 0.4, roughness: 0.3, side: THREE.DoubleSide })));
const holeGeo = new THREE.CylinderGeometry(R_HOLE, R_HOLE, THICK, 48, 1, true);
holeGeo.rotateX(Math.PI / 2);
disc.add(new THREE.Mesh(holeGeo, new THREE.MeshStandardMaterial({ color: 0x888888, side: THREE.DoubleSide })));

// ---- jewel case model (Sketchfab, CC-BY-4.0 — see assets/jewel_case/license.txt) ----
// "CD + Jewel Case" by blue man group: https://sketchfab.com/3d-models/cd-jewel-case-f6c8386e76e54918b551ebdd276479dd
let caseGroup = null, casePivot = null, caseCoverMat = null, caseLabelMat = null, caseView = false;
new GLTFLoader().load('assets/jewel_case/scene.gltf', g => {
  caseGroup = g.scene;
  let discMesh = null;
  caseGroup.traverse(o => {
    if (o.isMesh && o.material) {
      if (o.material.name === 'Cover') caseCoverMat = o.material;
      if (o.material.name === 'Material.001') {
        caseLabelMat = o.material;
        caseLabelMat.side = THREE.FrontSide; // don't mirror the label onto the data side
        discMesh = o;
      }
    }
    // pose: lid held open at a display angle, disc floating in front of the tray
    if (o.name === 'Case_Front_0') o.rotation.set(0, -2.2, -1.57);
    if (o.name === 'CD_1') o.position.set(1.1, 0.06, 0);
  });
  if (discMesh) {
    // the model maps the label art onto both faces of the disc; split the
    // underside off and give it a shiny iridescent data-side material
    const geo = discMesh.geometry.toNonIndexed ? (discMesh.geometry.index ? discMesh.geometry.toNonIndexed() : discMesh.geometry) : discMesh.geometry;
    const nrm = geo.attributes.normal.array;
    const topIdx = [], botIdx = [];
    for (let t = 0; t < geo.attributes.position.count; t += 3) {
      const ny = (nrm[t * 3 + 1] + nrm[(t + 1) * 3 + 1] + nrm[(t + 2) * 3 + 1]) / 3;
      (ny < -0.2 ? botIdx : topIdx).push(t, t + 1, t + 2);
    }
    const pick = (ids) => {
      const g2 = new THREE.BufferGeometry();
      for (const name of ['position', 'normal', 'uv']) {
        const src = geo.attributes[name];
        if (!src) continue;
        const dst = new Float32Array(ids.length * src.itemSize);
        ids.forEach((vi, k) => { for (let c = 0; c < src.itemSize; c++) dst[k * src.itemSize + c] = src.array[vi * src.itemSize + c]; });
        g2.setAttribute(name, new THREE.BufferAttribute(dst, src.itemSize));
      }
      return g2;
    };
    const cvs = document.createElement('canvas');
    cvs.width = cvs.height = 512;
    const x = cvs.getContext('2d');
    for (let r = 256; r > 0; r--) {
      x.fillStyle = `hsl(${(r * 3.2) % 360} 65% ${82 + 10 * Math.sin(r * 0.09)}%)`;
      x.beginPath(); x.arc(256, 256, r, 0, 7); x.fill();
    }
    const rainbow = new THREE.CanvasTexture(cvs);
    rainbow.flipY = false;
    const dataMat = new THREE.MeshStandardMaterial({ map: rainbow, metalness: 0.35, roughness: 0.25 });
    discMesh.add(new THREE.Mesh(pick(botIdx), dataMat));
    discMesh.geometry = pick(topIdx);
  }
  caseGroup.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(caseGroup);
  const size = box.getSize(new THREE.Vector3());
  caseGroup.scale.setScalar(2.8 / Math.max(size.x, size.y, size.z));
  box.setFromObject(caseGroup);
  caseGroup.position.sub(box.getCenter(new THREE.Vector3()));
  casePivot = new THREE.Group();
  casePivot.add(caseGroup);
  casePivot.rotation.set(0.3, 3.5, 0);
  casePivot.visible = false;
  scene.add(casePivot);
});
const caseFill = new THREE.HemisphereLight(0xffffff, 0x446666, 1.1);
scene.add(caseFill);

// spin + drag (horizontal spins, vertical tilts in 3D)
let spinV = 0.4, targetSpin = 0.4, dragging = false, lastX = 0, lastY = 0, camDist = 4.2;
canvas.addEventListener('pointerdown', e => { dragging = true; lastX = e.clientX; lastY = e.clientY; });
addEventListener('pointerup', () => dragging = false);
addEventListener('pointermove', e => {
  if (!dragging) return;
  const dx = e.clientX - lastX; lastX = e.clientX;
  const dy = e.clientY - lastY; lastY = e.clientY;
  if (caseView && casePivot) {
    casePivot.rotation.y += dx * 0.01;
    casePivot.rotation.x = Math.max(-0.9, Math.min(0.9, casePivot.rotation.x + dy * 0.008));
  } else {
    disc.rotation.z -= dx * 0.01;
    disc.rotation.x = Math.max(-1.5, Math.min(0.6, disc.rotation.x + dy * 0.008));
    disc.rotation.y = Math.max(-0.9, Math.min(0.9, disc.rotation.y + dx * 0.004));
  }
  spinV = -dx * 0.15;
});
canvas.addEventListener('wheel', e => {
  camDist = Math.min(8, Math.max(2, camDist + e.deltaY * 0.002));
}, { passive: true });

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

const clock = new THREE.Clock();
(function animate() {
  requestAnimationFrame(animate);
  const dt = clock.getDelta();
  discUniforms.uTime.value += dt;
  if (!dragging) {
    spinV += (targetSpin - spinV) * dt * 1.5;
    if (caseView && casePivot) casePivot.rotation.y -= spinV * dt * 0.5;
    else disc.rotation.z -= spinV * dt;
    // drift tilt back to resting pose
    disc.rotation.x += (-0.55 - disc.rotation.x) * dt * 1.2;
    disc.rotation.y += (0 - disc.rotation.y) * dt * 1.2;
    if (casePivot) casePivot.rotation.x += (0 - casePivot.rotation.x) * dt * 1.2;
  }
  camera.position.set(0, 1.2 * camDist / 4.2, camDist);
  camera.lookAt(0, 0, 0);
  renderer.render(scene, camera);
})();

/* ============================== window dragging ============================== */
document.querySelectorAll('.app-window').forEach(win => {
  const bar = win.querySelector('.title-bar');
  let sx, sy, ox, oy, drag = false;
  bar.addEventListener('pointerdown', e => {
    if (e.target.closest('.title-bar-controls')) return;
    drag = true; sx = e.clientX; sy = e.clientY;
    const r = win.getBoundingClientRect(); ox = r.left; oy = r.top;
    win.style.right = 'auto';
    bar.setPointerCapture(e.pointerId);
  });
  bar.addEventListener('pointermove', e => {
    if (!drag) return;
    win.style.left = (ox + e.clientX - sx) + 'px';
    win.style.top = (oy + e.clientY - sy) + 'px';
  });
  bar.addEventListener('pointerup', () => drag = false);
});

/* ============================== GitHub API ============================== */
const API = 'https://api.github.com';
async function gh(path) {
  const res = await fetch(API + path, { headers: { Accept: 'application/vnd.github+json' } });
  if (!res.ok) throw new Error(`GitHub API ${res.status} for ${path}`);
  return res.json();
}

async function fetchRepo(full) {
  setStatus(`Contacting github.com about ${full}...`);
  const repo = await gh(`/repos/${full}`);
  const [treeRes, languages, contributors] = await Promise.all([
    gh(`/repos/${full}/git/trees/${encodeURIComponent(repo.default_branch)}?recursive=1`).catch(() => ({ tree: [] })),
    gh(`/repos/${full}/languages`).catch(() => ({})),
    gh(`/repos/${full}/contributors?per_page=8`).catch(() => []),
  ]);
  state.repo = repo;
  state.tree = (treeRes.tree || []).filter(t => t.type === 'blob').map(t => ({ path: t.path, size: t.size || 0 }));
  if (!state.tree.length) state.tree = [{ path: 'README.md', size: 1024 }];
  state.languages = languages;
  state.contributors = (Array.isArray(contributors) ? contributors : []).map(c => c.login);
  return repo;
}

/* ============================== UI: input step ============================== */
const setStatus = t => $('statusbar-text').textContent = t;
const fmtKB = b => b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1048576).toFixed(1)} MB`;

$('fetch-btn').addEventListener('click', doFetch);
$('repo-input').addEventListener('keydown', e => { if (e.key === 'Enter') doFetch(); });
document.querySelectorAll('.example').forEach(a => a.addEventListener('click', e => {
  e.preventDefault();
  $('repo-input').value = a.textContent;
  doFetch();
}));

async function doFetch() {
  const full = $('repo-input').value.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\/$/, '');
  if (!/^[\w.-]+\/[\w.-]+$/.test(full)) { setStatus('That does not look like owner/repo.'); return; }
  $('fetch-btn').disabled = true;
  try {
    const repo = await fetchRepo(full);
    const total = state.tree.reduce((s, f) => s + f.size, 0);
    const pct = Math.min(100, (total / DISC_BYTES) * 100);
    const nDiscs = Math.max(1, Math.ceil(total / DISC_BYTES));
    $('repo-info').innerHTML =
      `<b>${repo.full_name}</b> — ${repo.description ? escapeHtml(repo.description) : 'no description'}<br>` +
      `⭐ ${repo.stargazers_count.toLocaleString()} &nbsp; 🍴 ${repo.forks_count.toLocaleString()} &nbsp; ` +
      `📄 ${state.tree.length.toLocaleString()} files &nbsp; 💾 ${fmtKB(total)} ` +
      (nDiscs > 1
        ? `<b style="color:#a00">— spans ${nDiscs} CD-Rs!</b> Keep a stack of blanks nearby.`
        : `(${pct < 0.1 ? '<0.1' : pct.toFixed(1)}% of a 650 MB CD-R)`);
    $('repo-info').classList.remove('hidden');
    $('burn-btn').disabled = false;
    setStatus(`Disc image ready. ${state.tree.length} files staged.`);
  } catch (err) {
    setStatus(err.message.includes('404') ? 'Repository not found (private repos need no disc).' : err.message);
  }
  $('fetch-btn').disabled = false;
}

function escapeHtml(s) { return s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

/* ============================== burn simulation ============================== */
let burnAbort = false;
$('burn-btn').addEventListener('click', startBurn);
$('cancel-btn').addEventListener('click', () => { burnAbort = true; });
$('again-btn').addEventListener('click', () => {
  showStep('input');
  discUniforms.uBurnR.value = 0;
  state.burned = false;
  setCaseView(false);
  targetSpin = 0.4;
  history.replaceState(null, '', location.pathname + location.search);
  setStatus('Ready.');
});

function showStep(name) {
  ['input', 'burn', 'done'].forEach(s => $('step-' + s).classList.toggle('hidden', s !== name));
}

const STATUSES = [
  'Calibrating laser power...', 'Writing lead-in...', 'Writing table of contents...',
  'Burning at 4x — hold your breath', 'Do NOT open Napster right now',
  'Writing data track 01...', 'Verifying checksums...', 'BURN-Proof™ standing by...',
  'Do not bump the desk!!', 'Almost there — writing lead-out soon...',
];

const DISC_BYTES = 650 * 1048576;
const setStatusRight = t => $('statusbar-right').textContent = t;

// sound hooks — swap beeps for real freesound clips later
const sounds = {
  eject: () => { beep(300, 0.12); beep(180, 0.3, 0.12); },
  insert: () => { beep(180, 0.25); beep(320, 0.1, 0.25); },
  trayClose: () => { beep(240, 0.06); beep(480, 0.05, 0.35); },
};

function splitIntoDiscs(files) {
  const discs = [];
  let cur = [], curSize = 0;
  for (const f of files) {
    if (curSize + f.size > DISC_BYTES && cur.length) { discs.push(cur); cur = []; curSize = 0; }
    cur.push(f); curSize += f.size;
  }
  if (cur.length) discs.push(cur);
  return discs.length ? discs : [[]];
}

// slide disc out of frame and back — the "tray"
function slideDisc(toX, ms) {
  return new Promise(res => {
    const fromX = disc.position.x, t0 = performance.now();
    (function step() {
      const p = Math.min(1, (performance.now() - t0) / ms);
      disc.position.x = fromX + (toX - fromX) * (1 - Math.pow(1 - p, 3));
      if (p < 1) requestAnimationFrame(step); else res();
    })();
  });
}

async function swapDisc(next, count) {
  targetSpin = 0.2;
  discUniforms.uHot.value = 0;
  $('burn-status').textContent = `Disc ${next - 1} full — ejecting tray...`;
  setStatus(`Disc ${next - 1} of ${count} finalized. Ejecting...`);
  sounds.eject();
  await slideDisc(4.5, 900);
  $('burn-status').textContent = `Please insert blank CD-R #${next}...`;
  setStatus(`Insert blank disc ${next} of ${count}. (Fine, I'll do it myself.)`);
  await new Promise(r => setTimeout(r, 1400));
  sounds.insert();
  discUniforms.uBurnR.value = 0;
  $('burn-status').textContent = 'Closing tray...';
  await slideDisc(0, 900);
  sounds.trayClose();
  await new Promise(r => setTimeout(r, 400));
  discUniforms.uHot.value = 1;
  targetSpin = 9;
}

async function startBurn() {
  burnAbort = false;
  setCaseView(false);
  showStep('burn');
  setStatus('Burning. Please close all other applications.');
  targetSpin = 9;
  discUniforms.uHot.value = 1;
  beep(880, 0.08); beep(1320, 0.08, 0.1);

  const speedIdx = $('speed-sel').selectedIndex;
  const durMs = [40000, 24000, 15000, 7000][speedIdx] ?? 24000;
  const total = Math.max(1, state.tree.reduce((s, f) => s + f.size, 0));
  const discs = splitIntoDiscs(state.tree);
  const log = $('burn-log');
  log.innerHTML = '';
  let filesDone = 0, writtenDone = 0;

  for (let d = 0; d < discs.length; d++) {
    setStatusRight(`Disc ${d + 1} of ${discs.length}`);
    if (d > 0) {
      await swapDisc(d + 1, discs.length);
      if (burnAbort) return cancelBurn();
    }
    const ok = await burnOneDisc(discs[d], durMs, filesDone, writtenDone, total);
    if (!ok) return cancelBurn();
    filesDone += discs[d].length;
    writtenDone += discs[d].reduce((s, f) => s + f.size, 0);
  }

  // done
  targetSpin = 0.6;
  discUniforms.uHot.value = 0;
  state.burned = true;
  beep(660, 0.12); beep(880, 0.12, 0.14); beep(1320, 0.25, 0.28);
  showDone(total, discs.length);
  history.replaceState(null, '', '#' + state.repo.full_name);
  setStatusRight('Y2K compliant ✓');
  setStatus('Burn complete. 0 buffer underruns (thanks, BURN-Proof™).');
}

function cancelBurn() {
  targetSpin = 0.4;
  discUniforms.uBurnR.value = 0;
  discUniforms.uHot.value = 0;
  disc.position.x = 0;
  showStep('input');
  setStatusRight('Y2K compliant ✓');
  setStatus('Burn cancelled. Disc is now a coaster. ☕');
}

async function burnOneDisc(files, durMs, filesBefore, writtenBefore, grandTotal) {
  const totalFiles = state.tree.length;
  const discBytes = Math.max(1, files.reduce((s, f) => s + f.size, 0));
  const fillFrac = Math.max(0.04, Math.min(1, discBytes / DISC_BYTES)); // how much of the disc actually gets written
  const log = $('burn-log');
  const t0 = performance.now();
  let fileIdx = 0, statusIdx = 0, lastStatusT = 0;

  while (true) {
    if (burnAbort) return false;
    const t = performance.now() - t0;
    const p = Math.min(1, t / durMs);
    const eased = p < 1 ? 1 - Math.pow(1 - p, 1.6) : 1;
    discUniforms.uBurnR.value = eased * fillFrac;

    // progress UI (per disc)
    $('progress-blocks').style.width = (eased * 100).toFixed(1) + '%';
    $('burn-pct').textContent = Math.floor(eased * 100) + '%';
    $('stat-written').textContent = 'Written: ' + fmtKB(writtenBefore + discBytes * eased);
    const remain = Math.max(0, durMs - t) / 1000;
    $('stat-eta').textContent = `Remaining: ${String(Math.floor(remain / 60)).padStart(2, '0')}:${String(Math.floor(remain % 60)).padStart(2, '0')}`;

    // buffer jitter
    const buf = 55 + 40 * Math.abs(Math.sin(t / 900)) + (Math.random() * 8 - 4);
    $('buffer-fill').style.height = Math.min(100, buf) + '%';
    $('buffer-pct').textContent = Math.round(Math.min(100, buf)) + '%';

    // scroll filenames
    const targetFile = Math.floor(eased * files.length);
    while (fileIdx < targetFile && fileIdx < files.length) {
      const f = files[fileIdx++];
      const line = document.createElement('div');
      line.textContent = `> ${f.path}  (${fmtKB(f.size)})`;
      log.appendChild(line);
      while (log.children.length > 7) log.removeChild(log.firstChild);
    }
    $('stat-files').textContent = `Files: ${filesBefore + fileIdx} / ${totalFiles}`;

    // rotate status lines
    if (t - lastStatusT > 2600) {
      lastStatusT = t;
      $('burn-status').textContent = STATUSES[statusIdx++ % STATUSES.length];
      if (Math.random() < 0.25) beep(440 + Math.random() * 200, 0.03);
    }

    if (p >= 1) return true;
    await new Promise(r => setTimeout(r, 60));
  }
}

function showDone(total, discCount = Math.max(1, Math.ceil(total / DISC_BYTES))) {
  $('done-summary').innerHTML =
    `<b>${state.repo.full_name}</b> has been written to OCTOCAT CD-R 9800.<br>` +
    `${state.tree.length.toLocaleString()} files · ${fmtKB(total)} · ` +
    (discCount > 1 ? `${discCount} discs finalized. Don't lose disc 2. ` : `disc finalized. `) +
    `This repository is now <i>immutable physical media</i>. Store away from sunlight and force-pushes.`;
  showStep('done');
}

/* tiny WebAudio beeps */
let actx;
function beep(freq, dur, delay = 0) {
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    const o = actx.createOscillator(), g = actx.createGain();
    o.type = 'square'; o.frequency.value = freq;
    g.gain.value = 0.04;
    o.connect(g).connect(actx.destination);
    const t = actx.currentTime + delay;
    o.start(t); o.stop(t + dur);
  } catch { /* no audio, no problem */ }
}

/* ============================== jewel case designer ============================== */
const DPI = 300, MM = DPI / 25.4;
const jewelCanvas = $('jewel-canvas');
let currentTab = 'front';

$('jewel-btn').addEventListener('click', () => {
  $('jewel-window').classList.remove('hidden');
  renderJewel(currentTab);
});
$('jewel-close').addEventListener('click', () => $('jewel-window').classList.add('hidden'));

/* ============================== about window ============================== */
$('menu-help').addEventListener('click', () => $('about-window').classList.remove('hidden'));
$('about-close').addEventListener('click', () => $('about-window').classList.add('hidden'));
$('about-ok-btn').addEventListener('click', () => $('about-window').classList.add('hidden'));
$('about-github-btn').addEventListener('click', () => open('https://github.com/tomzorz', '_blank', 'noopener'));
$('about-site-btn').addEventListener('click', () => open('https://tomzorz.me', '_blank', 'noopener'));

/* ============================== tip of the day window ============================== */
$('menu-tip').addEventListener('click', () => $('tip-window').classList.remove('hidden'));
$('tip-close').addEventListener('click', () => $('tip-window').classList.add('hidden'));
$('tip-ok-btn').addEventListener('click', () => $('tip-window').classList.add('hidden'));

document.querySelectorAll('#jewel-tabs [role=tab]').forEach(b => b.addEventListener('click', e => {
  e.preventDefault();
  document.querySelectorAll('#jewel-tabs [role=tab]').forEach(x => x.removeAttribute('aria-selected'));
  b.setAttribute('aria-selected', 'true');
  currentTab = b.dataset.tab;
  renderJewel(currentTab);
}));

const LANG_COLORS = {
  JavaScript: '#f1e05a', TypeScript: '#3178c6', Python: '#3572A5', Java: '#b07219',
  'C#': '#178600', 'C++': '#f34b7d', C: '#555555', Go: '#00ADD8', Rust: '#dea584',
  Ruby: '#701516', PHP: '#4F5D95', Swift: '#F05138', Kotlin: '#A97BFF', HTML: '#e34c26',
  CSS: '#563d7c', Shell: '#89e051', Vue: '#41b883', Dart: '#00B4AB', Scala: '#c22d40',
};
function langColor(lang) {
  if (LANG_COLORS[lang]) return LANG_COLORS[lang];
  let h = 0; for (const ch of lang) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `hsl(${h}, 65%, 55%)`;
}
function topLangs(n = 4) {
  return Object.entries(state.languages).sort((a, b) => b[1] - a[1]).slice(0, n).map(e => e[0]);
}
function trackList(n = 12) {
  return [...state.tree].sort((a, b) => b.size - a.size).slice(0, n);
}
function sizeToTime(bytes) {
  const s = Math.max(23, Math.round(bytes / 700)) % 3600; // fake but proportional
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function coverGradient(ctx, w, h) {
  const langs = topLangs(4);
  const g = ctx.createLinearGradient(0, 0, w, h);
  if (langs.length === 0) { g.addColorStop(0, '#333'); g.addColorStop(1, '#666'); return g; }
  langs.forEach((l, i) => g.addColorStop(langs.length === 1 ? 0 : i / (langs.length - 1), langColor(l)));
  return g;
}

function drawNoise(ctx, w, h, alpha = 0.05) {
  ctx.save();
  ctx.globalAlpha = alpha;
  for (let i = 0; i < 1200; i++) {
    ctx.fillStyle = Math.random() > 0.5 ? '#fff' : '#000';
    ctx.fillRect(Math.random() * w, Math.random() * h, 2, 2);
  }
  ctx.restore();
}

function renderJewel(tab) {
  if (!state.repo) return;
  if (tab === 'front') renderFront();
  else if (tab === 'back') renderBack();
  else renderLabel();
  // display scale
  jewelCanvas.style.width = Math.min(560, jewelCanvas.width / 3) + 'px';
}

function renderFront(cv = jewelCanvas) {
  const w = Math.round(120 * MM), h = Math.round(120 * MM);
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = coverGradient(ctx, w, h);
  ctx.fillRect(0, 0, w, h);
  drawNoise(ctx, w, h);

  // dark panel
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.fillRect(0, h * 0.58, w, h * 0.42);

  // big CD hole motif
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 8 * MM / 10;
  ctx.beginPath(); ctx.arc(w * 0.5, h * 0.32, w * 0.2, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath(); ctx.arc(w * 0.5, h * 0.32, w * 0.045, 0, Math.PI * 2); ctx.stroke();

  const name = state.repo.name.toUpperCase();
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.font = `bold ${fitFont(ctx, name, w * 0.86, 11 * MM)}px Tahoma, sans-serif`;
  ctx.fillText(name, w / 2, h * 0.72);
  ctx.font = `${5 * MM}px Tahoma, sans-serif`;
  ctx.fillStyle = 'rgba(255,255,255,0.8)';
  ctx.fillText(state.repo.owner.login, w / 2, h * 0.79);
  ctx.font = `${3.4 * MM}px Tahoma, sans-serif`;
  ctx.fillText(`★ ${state.repo.stargazers_count.toLocaleString()}  ·  ${topLangs(3).join(' / ') || 'binary'}  ·  ${new Date().getFullYear()}`, w / 2, h * 0.86);
  ctx.font = `bold ${3 * MM}px Tahoma, sans-serif`;
  ctx.fillText('— GITCD CREATOR 98 · COMPACT REPO DIGITAL AUDIO —', w / 2, h * 0.94);
}

function renderBack(cv = jewelCanvas) {
  const w = Math.round(150 * MM), h = Math.round(118 * MM);
  const spine = Math.round(6.5 * MM); // 6.5mm spines
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#f2f2ee';
  ctx.fillRect(0, 0, w, h);

  // spines
  ctx.fillStyle = coverGradient(ctx, w, h);
  ctx.fillRect(0, 0, spine, h);
  ctx.fillRect(w - spine, 0, spine, h);
  ctx.save();
  ctx.fillStyle = '#fff';
  ctx.font = `bold ${4 * MM}px Tahoma, sans-serif`;
  ctx.textAlign = 'center';
  ctx.translate(spine / 2, h / 2); ctx.rotate(-Math.PI / 2);
  ctx.fillText(`${state.repo.owner.login} / ${state.repo.name}`, 0, 4 * MM / 2.8);
  ctx.restore();
  ctx.save();
  ctx.fillStyle = '#fff';
  ctx.font = `bold ${4 * MM}px Tahoma, sans-serif`;
  ctx.textAlign = 'center';
  ctx.translate(w - spine / 2, h / 2); ctx.rotate(Math.PI / 2);
  ctx.fillText(`${state.repo.owner.login} / ${state.repo.name}`, 0, 4 * MM / 2.8);
  ctx.restore();

  // track list
  const x0 = spine + 8 * MM, x1 = w - spine - 8 * MM;
  ctx.fillStyle = '#111';
  ctx.textAlign = 'left';
  ctx.font = `bold ${6 * MM}px Tahoma, sans-serif`;
  ctx.fillText(state.repo.name, x0, 14 * MM);
  ctx.font = `${3.2 * MM}px Tahoma, sans-serif`;
  ctx.fillStyle = '#555';
  ctx.fillText(state.repo.description ? state.repo.description.slice(0, 90) : 'A compact repo digital recording.', x0, 20 * MM);
  ctx.strokeStyle = '#999'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(x0, 24 * MM); ctx.lineTo(x1, 24 * MM); ctx.stroke();

  const tracks = trackList(14);
  ctx.font = `${3.4 * MM}px "Courier New", monospace`;
  tracks.forEach((t, i) => {
    const y = 31 * MM + i * 5.2 * MM;
    ctx.fillStyle = '#111';
    const label = `${String(i + 1).padStart(2, '0')}. ${shorten(t.path, 52)}`;
    ctx.fillText(label, x0, y);
    ctx.textAlign = 'right';
    ctx.fillText(sizeToTime(t.size), x1, y);
    ctx.textAlign = 'left';
    // dotted leader
    ctx.fillStyle = '#bbb';
    const lw = ctx.measureText(label).width;
    for (let dx = x0 + lw + 3 * MM; dx < x1 - 14 * MM; dx += 2.4 * MM) ctx.fillRect(dx, y - 1, 2, 2);
  });

  ctx.fillStyle = '#555';
  ctx.font = `${2.8 * MM}px Tahoma, sans-serif`;
  ctx.fillText(`Recorded by: ${state.contributors.slice(0, 6).join(', ') || 'anonymous'}`, x0, h - 10 * MM);
  ctx.fillText(`℗ ${new Date().getFullYear()} GitCD Creator 98 · Made from a real GitHub repository · ${state.tree.length} files total`, x0, h - 5.5 * MM);
}

function renderLabel(cv = jewelCanvas) {
  const d = Math.round(120 * MM);
  cv.width = d; cv.height = d;
  const ctx = cv.getContext('2d');
  const c = d / 2;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, d, d);

  // disc ring
  ctx.save();
  ctx.beginPath();
  ctx.arc(c, c, c, 0, Math.PI * 2);
  ctx.arc(c, c, 7.5 * MM, 0, Math.PI * 2, true); // 15mm hole
  ctx.clip('evenodd');
  ctx.fillStyle = coverGradient(ctx, d, d);
  ctx.fillRect(0, 0, d, d);
  drawNoise(ctx, d, d, 0.04);
  ctx.restore();

  // hub ring guide
  ctx.strokeStyle = 'rgba(255,255,255,0.6)';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(c, c, 18 * MM, 0, Math.PI * 2); ctx.stroke();

  // curved repo name on top
  const name = `${state.repo.owner.login} / ${state.repo.name}`;
  ctx.fillStyle = '#fff';
  ctx.font = `bold ${6 * MM}px Tahoma, sans-serif`;
  ctx.textAlign = 'center';
  const rad = 40 * MM;
  const arc = Math.min(Math.PI * 1.1, ctx.measureText(name).width / rad);
  for (let i = 0; i < name.length; i++) {
    const a = -Math.PI / 2 - arc / 2 + arc * (i + 0.5) / name.length;
    ctx.save();
    ctx.translate(c + rad * Math.cos(a), c + rad * Math.sin(a));
    ctx.rotate(a + Math.PI / 2);
    ctx.fillText(name[i], 0, 0);
    ctx.restore();
  }

  ctx.font = `${3.5 * MM}px Tahoma, sans-serif`;
  ctx.fillText(`${state.tree.length} files · burned ${new Date().toISOString().slice(0, 10)}`, c, c + 30 * MM);
  ctx.font = `bold ${3 * MM}px Tahoma, sans-serif`;
  ctx.fillText('650 MB · 74 MIN · CD-R(epo)', c, c + 36 * MM);
}

function fitFont(ctx, text, maxW, startPx) {
  let px = startPx;
  do { ctx.font = `bold ${px}px Tahoma, sans-serif`; px -= 2; }
  while (ctx.measureText(text).width > maxW && px > 8);
  return px + 2;
}
function shorten(s, n) { return s.length <= n ? s : '…' + s.slice(-(n - 1)); }

/* downloads */
$('jewel-dl-btn').addEventListener('click', () => downloadCanvas(currentTab));
$('jewel-dl-all-btn').addEventListener('click', async () => {
  for (const t of ['front', 'back', 'label']) {
    renderJewel(t);
    await new Promise(r => setTimeout(r, 150));
    downloadCanvas(t);
    await new Promise(r => setTimeout(r, 300));
  }
  renderJewel(currentTab);
});
function downloadCanvas(tab) {
  const a = document.createElement('a');
  a.download = `${state.repo.name}-jewel-${tab}.png`;
  a.href = jewelCanvas.toDataURL('image/png');
  a.click();
}

/* ============================== STL export ============================== */
$('stl-btn').addEventListener('click', exportSTL);

function exportSTL() {
  // real CD dimensions in mm: Ø120, hole Ø15, thickness 1.2, hub stacking ring
  const group = new THREE.Group();

  const shape = new THREE.Shape();
  shape.absarc(0, 0, 60, 0, Math.PI * 2, false);
  const hole = new THREE.Path();
  hole.absarc(0, 0, 7.5, 0, Math.PI * 2, true);
  shape.holes.push(hole);
  const discGeo = new THREE.ExtrudeGeometry(shape, { depth: 1.2, bevelEnabled: false, curveSegments: 96 });
  group.add(new THREE.Mesh(discGeo));

  // stacking ring (raised hub)
  const hubShape = new THREE.Shape();
  hubShape.absarc(0, 0, 16.5, 0, Math.PI * 2, false);
  const hubHole = new THREE.Path();
  hubHole.absarc(0, 0, 15, 0, Math.PI * 2, true);
  hubShape.holes.push(hubHole);
  const hubGeo = new THREE.ExtrudeGeometry(hubShape, { depth: 0.4, bevelEnabled: false, curveSegments: 64 });
  const hub = new THREE.Mesh(hubGeo);
  hub.position.z = 1.2;
  group.add(hub);

  // embossed repo name: rasterize text to raised voxel bars on the label side
  const name = (state.repo ? state.repo.name : 'gitcd').slice(0, 20).toUpperCase();
  const tc = document.createElement('canvas');
  tc.width = 200; tc.height = 24;
  const tctx = tc.getContext('2d');
  tctx.fillStyle = '#000'; tctx.font = 'bold 18px Arial';
  tctx.textAlign = 'center'; tctx.textBaseline = 'middle';
  tctx.fillText(name, 100, 13);
  const img = tctx.getImageData(0, 0, tc.width, tc.height).data;
  const cell = 0.55; // mm per pixel cell
  const y0 = 38;     // radial position of text band center
  const boxGeo = new THREE.BoxGeometry(cell, cell, 0.6);
  for (let py = 0; py < tc.height; py++) {
    for (let px = 0; px < tc.width; px++) {
      if (img[(py * tc.width + px) * 4 + 3] > 128) {
        const x = (px - tc.width / 2) * cell;
        const y = y0 - (py - tc.height / 2) * cell;
        if (Math.hypot(x, y) > 58 || Math.hypot(x, y) < 17.5) continue;
        const m = new THREE.Mesh(boxGeo);
        m.position.set(x, y, 1.2 + 0.3);
        group.add(m);
      }
    }
  }

  group.updateMatrixWorld(true);
  const exporter = new STLExporter();
  const data = exporter.parse(group, { binary: true });
  const blob = new Blob([data], { type: 'model/stl' });
  const a = document.createElement('a');
  a.download = `${state.repo ? state.repo.name : 'gitcd'}-disc.stl`;
  a.href = URL.createObjectURL(blob);
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  setStatus('STL exported — print at 100% scale, 0.2 mm layers recommended.');
}

/* ============================== jewel case 3D view ============================== */
function setCaseView(on) {
  caseView = on && !!casePivot;
  if (casePivot) casePivot.visible = caseView;
  disc.visible = !caseView;
  $('case-btn').textContent = caseView ? '💿 View bare disc' : '💠 View in jewel case';
}

$('case-btn').addEventListener('click', () => {
  if (!casePivot) { setStatus('Jewel case model is still loading...'); return; }
  if (!caseView) applyCaseTextures();
  setCaseView(!caseView);
  setStatus(caseView ? 'Disc safely stored in jewel case.' : 'Disc removed from case. Hold by the edges!');
});

function canvasTexture(draw) {
  const cv = document.createElement('canvas');
  draw(cv);
  const tex = new THREE.CanvasTexture(cv);
  tex.flipY = false; // glTF UV convention
  tex.center.set(0.5, 0.5);
  tex.rotation = Math.PI; // model UVs are flipped relative to canvas
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function applyCaseTextures() {
  if (!state.repo) return;
  if (caseCoverMat) {
    const tex = canvasTexture(cv => renderFront(cv));
    tex.repeat.x = -1; // mirror so art reads correctly from outside the lid
    tex.wrapS = THREE.RepeatWrapping;
    caseCoverMat.map = tex;
    // strip the original Sketchfab cover's metallic/roughness maps (ghost image otherwise)
    caseCoverMat.metalnessMap = null;
    caseCoverMat.roughnessMap = null;
    caseCoverMat.metalness = 0;
    caseCoverMat.roughness = 0.85;
    caseCoverMat.needsUpdate = true;
  }
  if (caseLabelMat) {
    const tex = canvasTexture(cv => renderLabel(cv));
    tex.repeat.x = -1; // CD mesh UVs are mirrored
    tex.wrapS = THREE.RepeatWrapping;
    caseLabelMat.map = tex;
    caseLabelMat.metalnessMap = null;
    caseLabelMat.roughnessMap = null;
    caseLabelMat.metalness = 0.15;
    caseLabelMat.roughness = 0.5;
    caseLabelMat.needsUpdate = true;
  }
}

/* ============================== permalinks ============================== */
$('share-btn').addEventListener('click', async () => {
  if (!state.repo) return;
  const url = location.origin + location.pathname + location.search + '#' + state.repo.full_name;
  try {
    await navigator.clipboard.writeText(url);
    setStatus('Permalink copied to clipboard. Share your disc!');
  } catch {
    prompt('Copy this permalink:', url);
  }
});

(async function initFromHash() {
  const h = decodeURIComponent(location.hash.slice(1)).trim();
  if (!/^[\w.-]+\/[\w.-]+$/.test(h)) return;
  $('repo-input').value = h;
  setStatus(`Loading shared disc ${h}...`);
  try {
    await fetchRepo(h);
    const total = state.tree.reduce((s, f) => s + f.size, 0);
    const nDiscs = Math.max(1, Math.ceil(total / DISC_BYTES));
    const lastBytes = total - (nDiscs - 1) * DISC_BYTES;
    discUniforms.uBurnR.value = Math.max(0.04, Math.min(1, lastBytes / DISC_BYTES));
    state.burned = true;
    targetSpin = 0.6;
    showDone(total);
    setStatus('Shared disc loaded — burned previously, still shiny.');
  } catch (err) {
    setStatus(err.message.includes('404') ? 'Shared repository not found.' : err.message);
  }
})();
