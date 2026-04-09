// ========== 成因类型数据 ==========
const typeData = {
  itcz: {
    name: '热带辐合带型',
    desc: '赤道附近东北信风与东南信风辐合，暖湿空气强烈上升，在地转偏向力作用下形成逆时针旋转的气旋系统。占西北太平洋台风60%以上。',
    source: [15, 145],
    animStyle: 'radial'
  },
  ew: {
    name: '东风波型',
    desc: '副热带高压南侧东风带中的波动，波槽前辐合上升触发对流，若海温等条件配合可发展为台风。多见于7-9月。',
    source: [13, 130],
    animStyle: 'wave'
  },
  cv: {
    name: '冷涡诱发型',
    desc: '高空冷性低压槽南下，与暖湿海面相互作用，斜压能量释放触发对流发展。多见于春末夏初或秋季。',
    source: [14, 142],
    animStyle: 'cold'
  },
  ms: {
    name: '季风槽型',
    desc: '夏季西南季风与副高边缘东南气流在南海/菲律宾以东辐合，形成季风槽，槽内扰动易发展为台风。',
    source: [16, 115],
    animStyle: 'monsoon'
  }
};
function getTypeName(key) { return typeData[key] ? typeData[key].name : ''; }

// ========== 全局状态 ==========
let currentType = 'itcz';
let animRunning = false;

// ========== 地图相关 ==========
let map = null;
const sources = [
  { name: '马里亚纳群岛以东', lat: 15, lng: 145, type: 'itcz' },
  { name: '菲律宾以东洋面', lat: 13, lng: 130, type: 'ew' },
  { name: '南海中部', lat: 16, lng: 115, type: 'ms' },
  { name: '关岛附近', lat: 14, lng: 142, type: 'cv' }
];
const sourceMarkers = new Map();

let forecastLine = null;
let trailLine = null;
let typhoonMarker = null;

const mapAnim = {
  points: [],
  idx: 0,
  t: 0,
  segPerSec: 0.85,
  rafId: null,
  lastTs: null
};

function initMap() {
  map = L.map('map').setView([18, 135], 5);
  L.tileLayer(
    'https://server.arcgisonline.com/ArcGIS/rest/services/Ocean/World_Ocean_Base/MapServer/tile/{z}/{y}/{x}',
    { attribution: 'Esri', maxZoom: 8, minZoom: 3 }
  ).addTo(map);

  sources.forEach(s => {
    const m = L.circleMarker([s.lat, s.lng], {
      radius: 8,
      color: '#e53e3e',
      fillColor: '#fc8181',
      fillOpacity: 0.7,
      weight: 2
    }).addTo(map).bindPopup(`<b>${s.name}</b><br>典型成因：${getTypeName(s.type)}`);
    sourceMarkers.set(s.type, m);
  });
}

function highlightSource(type) {
  sourceMarkers.forEach((m, t) => {
    if (t === type) {
      m.setStyle({ radius: 10, weight: 3, color: '#2c5282', fillColor: '#63b3ed', fillOpacity: 0.85 });
    } else {
      m.setStyle({ radius: 8, weight: 2, color: '#e53e3e', fillColor: '#fc8181', fillOpacity: 0.7 });
    }
  });
}

function createTyphoonIcon() {
  return L.divIcon({
    className: '',
    html: `<div style="
      width:16px;height:16px;border-radius:50%;
      background:#fff;border:3px solid #2c5282;
      box-shadow:0 0 10px rgba(99,179,237,.55);
    "></div>`,
    iconSize: [16, 16],
    iconAnchor: [8, 8]
  });
}

function buildPathPoints(startLat, startLng) {
  const pts = [];
  for (let i = 0; i < 34; i++) {
    const latWave = Math.sin(i / 3) * 0.55;
    const lngWave = Math.cos(i / 4) * 0.18;

    let lat = startLat + i * 0.27 + latWave;
    let lng = startLng + i * 0.78 + lngWave;

    if (currentType === 'cv') { lat += 0.12 * i; lng += Math.sin(i / 5) * 0.25; }
    if (currentType === 'ms') { lng -= 0.12 * i; lat += Math.sin(i / 2.8) * 0.15; }
    if (currentType === 'ew') { lat += Math.sin(i / 1.8) * 0.25; }

    pts.push([lat, lng]);
  }
  return pts;
}

function simulatePath(startLat, startLng) {
  if (!map) return;

  stopMapAnim();

  if (forecastLine) map.removeLayer(forecastLine);
  if (trailLine) map.removeLayer(trailLine);
  if (typhoonMarker) map.removeLayer(typhoonMarker);

  const points = buildPathPoints(startLat, startLng);

  forecastLine = L.polyline(points, { color: '#e53e3e', weight: 3, opacity: 0.65, dashArray: '6,6' }).addTo(map);
  trailLine = L.polyline([points[0]], { color: '#2c5282', weight: 4, opacity: 0.9 }).addTo(map);
  typhoonMarker = L.marker(points[0], { icon: createTyphoonIcon() }).addTo(map);

  mapAnim.points = points;
  mapAnim.idx = 0;
  mapAnim.t = 0;
  mapAnim.lastTs = null;

  if (animRunning) startMapAnim();
}

function lerp(a, b, t) { return a + (b - a) * t; }

function startMapAnim() {
  if (!mapAnim.points || mapAnim.points.length < 2) return;
  if (mapAnim.rafId) return;

  const speedByType = { itcz: 0.85, ew: 1.05, cv: 0.75, ms: 0.95 };

  const step = (ts) => {
    if (!animRunning) { stopMapAnim(); return; }
    if (!mapAnim.lastTs) mapAnim.lastTs = ts;

    const dt = Math.min(0.05, (ts - mapAnim.lastTs) / 1000);
    mapAnim.lastTs = ts;

    mapAnim.segPerSec = speedByType[currentType] ?? 0.85;
    mapAnim.t += dt * mapAnim.segPerSec;

    const pts = mapAnim.points;

    while (mapAnim.t >= 1 && mapAnim.idx < pts.length - 2) {
      mapAnim.t -= 1;
      mapAnim.idx += 1;
    }

    const a = pts[mapAnim.idx];
    const b = pts[mapAnim.idx + 1];

    const lat = lerp(a[0], b[0], mapAnim.t);
    const lng = lerp(a[1], b[1], mapAnim.t);

    if (typhoonMarker) typhoonMarker.setLatLng([lat, lng]);

    const trailPts = pts.slice(0, mapAnim.idx + 1).concat([[lat, lng]]);
    if (trailLine) trailLine.setLatLngs(trailPts);

    if (mapAnim.idx >= pts.length - 2 && mapAnim.t >= 0.999) {
      stopMapAnim();
      return;
    }

    mapAnim.rafId = requestAnimationFrame(step);
  };

  mapAnim.rafId = requestAnimationFrame(step);
}

function stopMapAnim() {
  if (mapAnim.rafId) {
    cancelAnimationFrame(mapAnim.rafId);
    mapAnim.rafId = null;
  }
  mapAnim.lastTs = null;
}

// ========== 小窗口：自适应布局绘制 ==========
function syncCanvasPlayState() {
  const side = document.getElementById('anim-side');
  const top = document.getElementById('anim-top');
  if (side) side.classList.toggle('paused', !animRunning);
  if (top) top.classList.toggle('paused', !animRunning);
}

function getSize(el) {
  const r = el.getBoundingClientRect();
  return { w: Math.max(1, r.width), h: Math.max(1, r.height) };
}

function addLabel(canvas, text, x, y, anchor = 'tl') {
  const d = document.createElement('div');
  d.className = 'alabel';
  d.textContent = text;

  d.style.left = (x * 100) + '%';
  d.style.top = (y * 100) + '%';

  // 处理锚点
  const map = {
    tl: 'translate(0,0)',
    tr: 'translate(-100%,0)',
    bl: 'translate(0,-100%)',
    br: 'translate(-100%,-100%)',
    c:  'translate(-50%,-50%)',
    tc: 'translate(-50%,0)',
    bc: 'translate(-50%,-100%)',
    lc: 'translate(0,-50%)',
    rc: 'translate(-100%,-50%)',
  };
  d.style.transform = map[anchor] ?? 'translate(0,0)';

  canvas.appendChild(d);
}

function addArrow(canvas, { x, y, len, rot = 0, color = '#3182ce', delay = 0 }) {
  const { w } = getSize(canvas);
  const pxLen = Math.max(28, len * w);

  const a = document.createElement('div');
  a.className = 'arrow flow';
  a.style.left = (x * 100) + '%';
  a.style.top = (y * 100) + '%';
  a.style.width = pxLen + 'px';

  a.style.setProperty('--rot', rot + 'deg');
  a.style.setProperty('--c', color);
  a.style.setProperty('--d', delay + 's');

  // 自适应移动距离
  a.style.setProperty('--from', (-0.18 * pxLen) + 'px');
  a.style.setProperty('--to', (0.28 * pxLen) + 'px');

  canvas.appendChild(a);
}

function renderSideView(style) {
  const c = document.getElementById('anim-side');
  if (!c) return;
  c.innerHTML = '';

  const sea = document.createElement('div');
  sea.className = 'sea';
  c.appendChild(sea);

  const up = document.createElement('div');
  up.className = 'updraft-col';
  c.appendChild(up);

  // 标签（相对位置）
  addLabel(c, '高空外流', 0.03, 0.06, 'tl');
  addLabel(c, '上升气流', 0.50, 0.38, 'c');
  addLabel(c, '低层风(暖湿)', 0.03, 0.80, 'tl');

  // 高空外流：从中心向两侧
  addArrow(c, { x: 0.55, y: 0.20, len: 0.30, rot: 0,   color: '#805ad5', delay: 0.0 });
  addArrow(c, { x: 0.55, y: 0.30, len: 0.30, rot: 0,   color: '#805ad5', delay: 0.4 });
  addArrow(c, { x: 0.45, y: 0.20, len: 0.30, rot: 180, color: '#805ad5', delay: 0.2 });
  addArrow(c, { x: 0.45, y: 0.30, len: 0.30, rot: 180, color: '#805ad5', delay: 0.6 });

  if (style === 'radial') {
    // 两侧向中心辐合
    addArrow(c, { x: 0.05, y: 0.78, len: 0.42, rot: 0,   color: '#3182ce', delay: 0.0 });
    addArrow(c, { x: 0.05, y: 0.86, len: 0.42, rot: 0,   color: '#3182ce', delay: 0.5 });
    addArrow(c, { x: 0.95, y: 0.78, len: 0.42, rot: 180, color: '#3182ce', delay: 0.2 });
    addArrow(c, { x: 0.95, y: 0.86, len: 0.42, rot: 180, color: '#3182ce', delay: 0.7 });

    addLabel(c, '辐合', 0.88, 0.80, 'tr');
  }

  if (style === 'wave') {
    addLabel(c, '东风波动推进', 0.98, 0.80, 'tr');
    // 整体向西（rot 180）
    for (let i = 0; i < 4; i++) {
      const yy = 0.76 + Math.sin(i) * 0.06;
      addArrow(c, { x: 0.90 - i * 0.20, y: yy, len: 0.26, rot: 180, color: '#3182ce', delay: i * 0.25 });
    }
  }

  if (style === 'monsoon') {
    addLabel(c, '季风槽内辐合', 0.98, 0.80, 'tr');
    // 左下→中心（约 -15°） + 右下→中心（约 200°）
    addArrow(c, { x: 0.10, y: 0.90, len: 0.46, rot: -15, color: '#2b6cb0', delay: 0.0 });
    addArrow(c, { x: 0.90, y: 0.90, len: 0.40, rot: 200, color: '#2b6cb0', delay: 0.3 });
  }

  if (style === 'cold') {
    addLabel(c, '冷空气影响', 0.98, 0.06, 'tr');

    addArrow(c, { x: 0.05, y: 0.82, len: 0.42, rot: 0,   color: '#3182ce', delay: 0.0 });
    addArrow(c, { x: 0.95, y: 0.82, len: 0.42, rot: 180, color: '#3182ce', delay: 0.3 });

    // 高空冷性扰动（斜下）
    addArrow(c, { x: 0.90, y: 0.20, len: 0.24, rot: 120, color: '#4a5568', delay: 0.1 });
  }
}

function renderTopView(style) {
  const c = document.getElementById('anim-top');
  if (!c) return;
  c.innerHTML = '';

  const ring = document.createElement('div');
  ring.className = 'ring';
  c.appendChild(ring);

  const eye = document.createElement('div');
  eye.className = 'eye-core';
  c.appendChild(eye);

  addLabel(c, '风眼/低压中心', 0.03, 0.06, 'tl');
  addLabel(c, '近地面旋转气流', 0.03, 0.92, 'bl');

  const spin = document.createElement('div');
  spin.className = 'spin-layer';
  const dur = (style === 'wave') ? '1.0s' : (style === 'cold') ? '1.35s' : (style === 'monsoon') ? '1.15s' : '1.2s';
  spin.style.setProperty('--spinDur', dur);
  c.appendChild(spin);

  // 在旋转层中心放箭头，按半径推进（自适应）
  const { w, h } = getSize(c);
  const spinSize = Math.min(w, h) * 0.78;
  const r = spinSize * 0.30;

  const angles = [0, 45, 90, 135, 180, 225, 270, 315];
  angles.forEach((ang, i) => {
    const a = document.createElement('div');
    a.className = 'arrow flow';
    a.style.setProperty('--c', '#3182ce');
    a.style.setProperty('--d', (i * 0.15) + 's');
    a.style.setProperty('--rot', ang + 'deg');

    const pxLen = Math.max(26, spinSize * 0.18);
    a.style.width = pxLen + 'px';
    a.style.setProperty('--from', (-0.18 * pxLen) + 'px');
    a.style.setProperty('--to', (0.28 * pxLen) + 'px');

    a.style.left = '50%';
    a.style.top = '50%';
    a.style.transform = `translate(-50%,-50%) rotate(${ang}deg) translateX(${r}px)`;

    spin.appendChild(a);
  });

  if (style === 'wave') {
    const t = document.createElement('div');
    t.className = 'trough';
    c.appendChild(t);
    addLabel(c, '波槽', 0.97, 0.06, 'tr');
  }
  if (style === 'monsoon') {
    const t = document.createElement('div');
    t.className = 'trough monsoon';
    c.appendChild(t);
    addLabel(c, '季风槽', 0.97, 0.06, 'tr');
  }
  if (style === 'cold') {
    addLabel(c, '斜压扰动', 0.97, 0.06, 'tr');
  }
}

function updateAnimStyle(style) {
  renderSideView(style);
  renderTopView(style);
  syncCanvasPlayState();
}

// 让窗口尺寸变化时重绘（解决“拉伸后元素位置不对”）
window.addEventListener('resize', () => {
  updateAnimStyle(typeData[currentType].animStyle);
});

// ========== 类型选择 ==========
function selectType(key, btnElement = null) {
  currentType = key;

  document.querySelectorAll('.type-btn').forEach(b => b.classList.remove('active'));
  if (btnElement) btnElement.classList.add('active');
  else {
    const btn = document.querySelector(`.type-btn[data-type="${key}"]`);
    if (btn) btn.classList.add('active');
  }

  document.getElementById('current-type').textContent = typeData[key].name;
  document.getElementById('anim-desc').textContent = typeData[key].desc;

  updateAnimStyle(typeData[key].animStyle);
  updateTeachingTip(key);

  highlightSource(key);
  simulatePath(typeData[key].source[0], typeData[key].source[1]);

  if (map) map.flyTo(typeData[key].source, 5, { duration: 0.7 });
}

// ========== 教学提示 ==========
function updateTeachingTip(type) {
  const tips = {
    itcz: '<strong>ITCZ型特点</strong>：生成位置偏东（140°E以东），生命周期长，易发展为强台风。',
    ew: '<strong>东风波型特点</strong>：初始扰动明显，发展较快，但易受副高位置影响路径。',
    cv: '<strong>冷涡型特点</strong>：生成纬度偏高（15-25°N），路径易受西风带引导，预报难度大。',
    ms: '<strong>季风槽型特点</strong>：多生成于南海或近海，对我国华南/华东影响直接，预警时间短。'
  };

  document.getElementById('teaching-tip').innerHTML =
  `<strong>课标要求</strong>：运用示意图，说明台风等天气系统的形成过程。<br><br>` +
  `<strong>核心概念</strong>：<br>` +
  `<div class="hang">• 热带气旋：发生在热带或亚热带洋面上的低压天气系统。其中，中心附近风力达12级或以上的称为台风</div>` +
  `<div class="hang">• 地转偏向力：由于地球自转导致的气流偏转（北半球逆时针）</div>` +
  `<div class="hang">• 潜热释放：水汽凝结放热，为台风发展提供动力</div><br>` +
  `<strong>类型拓展</strong>：${tips[type]}<br><br>` +
  `<strong>易错提醒</strong>：赤道附近因科氏力≈0，无法形成台风`;
}

// ========== 参数校验 ==========
function updateStatus(id, ok) {
  const el = document.getElementById(id);
  el.textContent = ok ? '✓ 满足' : '✗ 不满足';
  el.className = 'status-badge ' + (ok ? 'status-ok' : 'status-no');
}

function updateParams() {
  const sst = +document.getElementById('sst').value;
  const lat = +document.getElementById('lat').value;
  const shear = +document.getElementById('shear').value;
  const disturb = document.getElementById('disturbance').value;

  document.getElementById('sst-val').textContent = sst;
  document.getElementById('lat-val').textContent = lat;
  document.getElementById('shear-val').textContent = shear;

  updateStatus('sst-status', sst >= 26.5);
  updateStatus('lat-status', lat >= 5 && lat <= 25);
  updateStatus('shear-status', shear <= 15);
  updateStatus('dist-status', disturb !== 'weak');

  const allOk = (sst >= 26.5) && (lat >= 5 && lat <= 25) && (shear <= 15) && (disturb !== 'weak');
  const playBtn = document.getElementById('play-btn');
  playBtn.style.opacity = allOk ? '1' : '0.6';
  playBtn.disabled = !allOk;

  if (!allOk) {
    if (animRunning) pauseAnim();
    document.getElementById('anim-desc').innerHTML =
      '<span style="color:#c53030">条件不满足，台风难以形成</span><br>请调整参数使四项均为"✓ 满足"';
  } else {
    document.getElementById('anim-desc').textContent = typeData[currentType].desc;
  }
}

// ========== 播放/暂停 ==========
function playAnim() {
  if (animRunning) return;
  animRunning = true;
  syncCanvasPlayState();
  startMapAnim();
}
function pauseAnim() {
  animRunning = false;
  syncCanvasPlayState();
  stopMapAnim();
}

// ========== 测验 ==========
function checkAnswer(opt) {
  const result = document.getElementById('quiz-result');
  result.innerHTML = (opt === 'a')
    ? '<span style="color:#22543d">A.正确！夏秋季节海温高、水汽充足、垂直风切变小，最利于台风发展</span>'
    : '<span style="color:#742a2a">再想想：台风需要暖海面+弱风切变+初始扰动，夏秋季节这些条件最充分</span>';
}

// ========== 重置 ==========
function resetAll() {
  document.getElementById('sst').value = 29;
  document.getElementById('lat').value = 15;
  document.getElementById('shear').value = 8;
  document.getElementById('disturbance').value = 'strong';

  pauseAnim();
  updateParams();

  const firstTypeBtn = document.querySelector('.type-btn[data-type="itcz"]');
  selectType('itcz', firstTypeBtn);

  document.getElementById('quiz-result').textContent = '';
}

// ========== 事件绑定与初始化 ==========
document.addEventListener('DOMContentLoaded', function () {
  initMap();

  document.querySelectorAll('.type-btn').forEach(btn => {
    btn.addEventListener('click', function () {
      const type = this.getAttribute('data-type');
      selectType(type, this);
    });
  });

  document.getElementById('sst').addEventListener('input', updateParams);
  document.getElementById('lat').addEventListener('input', updateParams);
  document.getElementById('shear').addEventListener('input', updateParams);
  document.getElementById('disturbance').addEventListener('change', updateParams);

  document.getElementById('play-btn').addEventListener('click', playAnim);
  document.getElementById('pause-btn').addEventListener('click', pauseAnim);

  document.getElementById('reset-btn').addEventListener('click', resetAll);

  document.querySelectorAll('.quiz-btn').forEach(btn => {
    btn.addEventListener('click', function () {
      const answer = this.getAttribute('data-answer');
      checkAnswer(answer);
    });
  });

  updateParams();
  selectType('itcz');
  pauseAnim();
});