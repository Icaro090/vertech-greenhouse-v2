// ==========================================================================
// 1. DATA STATE & STORAGE (ESTADO DEFINITIVO DOS 3 ANDARES)
// ==========================================================================
const DEFAULT_FLOORS = {
  1: { id: 1, name: "Andar 1", crop: "Cultivo 1", emoji: "🌱", temp: 27.8, humidity: 31, soil: 88, threshold: 50, mode: 'auto', pump: false, ldr: 3181, lastUpdate: Date.now() },
  2: { id: 2, name: "Andar 2", crop: "Cultivo 2", emoji: "🌱", temp: 25.4, humidity: 38, soil: 62, threshold: 55, mode: 'auto', pump: false, ldr: 3181, lastUpdate: Date.now() },
  3: { id: 3, name: "Andar 3", crop: "Cultivo 3", emoji: "🌱", temp: 24.1, humidity: 42, soil: 74, threshold: 60, mode: 'auto', pump: false, ldr: 3181, lastUpdate: Date.now() }
};

// Carrega dados salvos garantindo isolamento estrito
let FLOORS = { ...DEFAULT_FLOORS };

if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
  try {
    const saved = localStorage.getItem('vertech_floors');
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed && typeof parsed === 'object') {
        for (let f = 1; f <= 3; f++) {
          if (parsed[f] && typeof parsed[f] === 'object') {
            FLOORS[f] = {
              ...DEFAULT_FLOORS[f],
              ...parsed[f],
              id: f
            };
            // Força nomes corretos se foram salvos corrompidos
            if (!FLOORS[f].name || (f === 2 && FLOORS[f].name === "Andar 1") || (f === 3 && (FLOORS[f].name === "Andar 1" || FLOORS[f].name === "Andar 2"))) {
              FLOORS[f].name = `Andar ${f}`;
            }
            if (!FLOORS[f].crop || (f === 2 && FLOORS[f].crop === "Cultivo 1") || (f === 3 && (FLOORS[f].crop === "Cultivo 1" || FLOORS[f].crop === "Cultivo 2"))) {
              FLOORS[f].crop = `Cultivo ${f}`;
            }
          }
        }
      }
    }
  } catch (e) {
    FLOORS = { ...DEFAULT_FLOORS };
  }
}

let currentFloorId = 1;
let selectedEmoji = "🌱";
let isWatering = false;
let globalEspCameraImage = null;
let configuredStreamUrl = "";
if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
  try {
    configuredStreamUrl = localStorage.getItem('vertech_stream_url') || "";
  } catch (e) {}
}
let hasReceivedRealFirebaseData = false;

function saveState() {
  if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem('vertech_floors', JSON.stringify(FLOORS));
    } catch (e) {
      console.warn("Aviso ao salvar estado local:", e);
    }
  }
}

// ==========================================================================
// 2. FIREBASE REALTIME DATABASE SYNC RECEIVER (LÊ EXCLUSIVAMENTE /app_status)
// ==========================================================================
function onFirebaseAppStatusUpdate(statusData) {
  if (!statusData || typeof statusData !== 'object') return;
  hasReceivedRealFirebaseData = true;

  console.log("📥 [app_status] Dados recebidos do Firebase:", statusData);

  // Lê exatamente as variáveis da print:
  // bomba: false | ldr: 3043 | luminosidade: "Claro" | luz: false | solo: "Molhado" | status: "tConectado" | temperatura: 23.5 | umidadeAr: 44 | valorSolo: 0

  const temp = typeof statusData.temperatura === 'number' ? statusData.temperatura : parseFloat(statusData.temperatura);
  const hum = typeof statusData.umidadeAr === 'number' ? statusData.umidadeAr : parseFloat(statusData.umidadeAr);
  const ldrVal = statusData.ldr;
  const lumStr = statusData.luminosidade || (ldrVal > 2000 ? "Claro" : "Escuro");
  const soloStr = statusData.solo || "Molhado";
  const valorSolo = statusData.valorSolo !== undefined ? statusData.valorSolo : 0;
  const isPumpActive = Boolean(statusData.bomba);
  const isLightActive = Boolean(statusData.luz);

  for (let f = 1; f <= 3; f++) {
    if (!isNaN(temp)) FLOORS[f].temp = temp;
    if (!isNaN(hum)) FLOORS[f].humidity = hum;
    FLOORS[f].ldr = ldrVal;
    FLOORS[f].luminosidade = lumStr;
    FLOORS[f].soilStatusText = soloStr;
    FLOORS[f].pump = isPumpActive;
    FLOORS[f].light = isLightActive;

    if (String(soloStr).toLowerCase().includes('molhado') || String(soloStr).toLowerCase().includes('umido')) {
      FLOORS[f].soil = (valorSolo === 0) ? 90 : Math.max(75, Math.min(100, Math.round(100 - valorSolo / 30)));
    } else {
      FLOORS[f].soil = 25;
    }
  }

  saveState();
  updateSensorsUI();
  updatePumpUI();
  updateOverviewUI();

  const teleDot = document.getElementById('telemetryDot');
  const teleText = document.getElementById('telemetryText');
  if (teleDot && teleText) {
    teleDot.className = "telemetry-dot dot-online";
    const now = new Date();
    const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const statusText = statusData.status || "Conectado";
    teleText.textContent = `ESP32 ao Vivo (${statusText}) • Atualizado às ${timeStr}`;
  }
}

function onFirebaseCameraUpdate(camData) {
  if (!camData) return;
  if (typeof camData === 'string') {
    if (camData.startsWith('http')) {
      configuredStreamUrl = camData;
    } else {
      globalEspCameraImage = camData;
    }
  } else if (camData.streamUrl) {
    configuredStreamUrl = camData.streamUrl;
  } else if (camData.image) {
    globalEspCameraImage = camData.image;
  }
  updateCameraView();
}

// ==========================================================================
// ==========================================================================
// 3. INTERACTIVE MOUSE & VIBRANT BACKGROUND CANVAS (SUPER VISÍVEL E DINÂMICO)
// ==========================================================================
let bgCanvas = null;
let bgCtx = null;
let mouseGlow = null;

let mouse = { x: 600, y: 400, radius: 220 };
let particles = [];
let bgTick = 0;

function initBgCanvasRefs() {
  if (typeof document !== 'undefined') {
    bgCanvas = document.getElementById('bgCanvas');
    if (bgCanvas) {
      bgCtx = bgCanvas.getContext('2d');
    }
    mouseGlow = document.getElementById('mouseGlow');
  }
  if (typeof window !== 'undefined') {
    mouse.x = window.innerWidth / 2;
    mouse.y = window.innerHeight / 2;
  }
}

function resizeBgCanvas() {
  if (!bgCanvas) initBgCanvasRefs();
  if (!bgCanvas || typeof window === 'undefined') return;
  bgCanvas.width = window.innerWidth;
  bgCanvas.height = window.innerHeight;
  initParticles();
}

class Particle {
  constructor() {
    const w = bgCanvas ? bgCanvas.width : 1200;
    const h = bgCanvas ? bgCanvas.height : 800;
    this.x = Math.random() * w;
    this.y = Math.random() * h;
    this.size = Math.random() * 3.2 + 1.8;
    this.baseSpeed = Math.random() * 0.8 + 0.4;
    this.angle = Math.random() * Math.PI * 2;
    this.vx = Math.cos(this.angle) * this.baseSpeed;
    this.vy = Math.sin(this.angle) * this.baseSpeed;
    this.density = (Math.random() * 25) + 5;
    
    // Cores vibrantes com alta visibilidade
    const palette = [
      'rgba(16, 185, 129, 0.85)',  // Emerald Neon
      'rgba(6, 182, 212, 0.85)',   // Cyan Electric
      'rgba(52, 211, 153, 0.8)',   // Mint
      'rgba(167, 139, 250, 0.75)', // Violet
      'rgba(250, 204, 21, 0.75)'   // Amber Glow
    ];
    this.color = palette[Math.floor(Math.random() * palette.length)];
    this.pulseSpeed = Math.random() * 0.05 + 0.02;
    this.pulse = Math.random() * Math.PI;
  }

  update() {
    this.pulse += this.pulseSpeed;
    
    // Movimento orgânico ondulatório contínuo
    this.x += this.vx + Math.sin(this.pulse) * 0.4;
    this.y += this.vy + Math.cos(this.pulse) * 0.4;

    const w = bgCanvas ? bgCanvas.width : 1200;
    const h = bgCanvas ? bgCanvas.height : 800;

    if (this.x < 0) this.x = w;
    if (this.x > w) this.x = 0;
    if (this.y < 0) this.y = h;
    if (this.y > h) this.y = 0;

    // Interatividade com o mouse
    const dx = mouse.x - this.x;
    const dy = mouse.y - this.y;
    const dist = Math.sqrt(dx * dx + dy * dy);
    
    if (dist < mouse.radius) {
      const force = (mouse.radius - dist) / mouse.radius;
      const dirX = (dx / dist) * force * this.density * 1.2;
      const dirY = (dy / dist) * force * this.density * 1.2;
      this.x -= dirX;
      this.y -= dirY;
    }
  }

  draw() {
    if (!bgCtx) return;
    const currentSize = this.size + Math.sin(this.pulse) * 0.8;
    
    bgCtx.save();
    bgCtx.shadowBlur = 14;
    bgCtx.shadowColor = this.color;
    bgCtx.fillStyle = this.color;
    bgCtx.beginPath();
    bgCtx.arc(this.x, this.y, Math.max(1, currentSize), 0, Math.PI * 2);
    bgCtx.fill();
    bgCtx.restore();
  }
}

function initParticles() {
  particles = [];
  const w = bgCanvas ? bgCanvas.width : 1200;
  const h = bgCanvas ? bgCanvas.height : 800;
  const count = Math.min(100, Math.max(45, Math.floor((w * h) / 12000)));
  for (let i = 0; i < count; i++) {
    particles.push(new Particle());
  }
}

function animateBg() {
  if (!bgCanvas || !bgCtx) {
    initBgCanvasRefs();
    if (!bgCanvas || !bgCtx) return;
  }

  bgTick += 0.02;
  bgCtx.clearRect(0, 0, bgCanvas.width, bgCanvas.height);

  // Desenha conexões luminosas entre nós próximos
  for (let i = 0; i < particles.length; i++) {
    for (let j = i + 1; j < particles.length; j++) {
      const dx = particles[i].x - particles[j].x;
      const dy = particles[i].y - particles[j].y;
      const dist = Math.sqrt(dx * dx + dy * dy);

      if (dist < 140) {
        const alpha = (1 - dist / 140) * 0.45;
        bgCtx.strokeStyle = `rgba(16, 185, 129, ${alpha})`;
        bgCtx.lineWidth = Math.max(0.6, (1 - dist / 140) * 2);
        bgCtx.beginPath();
        bgCtx.moveTo(particles[i].x, particles[i].y);
        bgCtx.lineTo(particles[j].x, particles[j].y);
        bgCtx.stroke();
      }
    }
  }

  particles.forEach(p => {
    p.update();
    p.draw();
  });

  if (typeof requestAnimationFrame !== 'undefined') {
    requestAnimationFrame(animateBg);
  }
}

// Mouse tracking
if (typeof window !== 'undefined') {
  window.addEventListener('mousemove', (e) => {
    mouse.x = e.clientX;
    mouse.y = e.clientY;
    
    if (mouseGlow) {
      mouseGlow.style.left = `${e.clientX}px`;
      mouseGlow.style.top = `${e.clientY}px`;
    }

    if (typeof document !== 'undefined') {
      const cards = document.querySelectorAll('.card, .floor-btn');
      const cx = window.innerWidth / 2;
      const cy = window.innerHeight / 2;
      const tiltX = (e.clientY - cy) / 90;
      const tiltY = (cx - e.clientX) / 90;

      cards.forEach(card => {
        card.style.transform = `perspective(1000px) rotateX(${tiltX * 0.25}deg) rotateY(${tiltY * 0.25}deg)`;
      });
    }
  });

  window.addEventListener('resize', resizeBgCanvas);
}

// ==========================================================================
// 4. SINGLE LIVE CAMERA STREAM CANVAS
// ==========================================================================
let camCanvas = null;
let camCtx = null;
let plantAnimTick = 0;

function initCamCanvasRefs() {
  if (typeof document !== 'undefined') {
    camCanvas = document.getElementById('cameraCanvas');
    if (camCanvas) {
      camCtx = camCanvas.getContext('2d');
    }
  }
}

function drawCamera() {
  if (!camCanvas || !camCtx) {
    initCamCanvasRefs();
    if (!camCanvas || !camCtx) return;
  }
  plantAnimTick += 0.035;
  const floor = FLOORS[currentFloorId] || FLOORS[1] || {};
  const w = camCanvas.width;
  const h = camCanvas.height;

  camCtx.save();

  // Clean Dark Tech Background
  camCtx.fillStyle = '#0a101a';
  camCtx.fillRect(0, 0, w, h);

  // Subtle Greenhouse Grid
  camCtx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
  camCtx.lineWidth = 1;
  for (let x = 0; x < w; x += 40) {
    camCtx.beginPath();
    camCtx.moveTo(x, 0);
    camCtx.lineTo(x, h);
    camCtx.stroke();
  }

  // Draw Plant Crop according to floor's configured plant/emoji
  const emoji = floor.emoji || '🌱';
  if (emoji === '🍓') {
    ctxDrawStrawberries(w, h);
  } else if (emoji === '🍅') {
    ctxDrawTomatoes(w, h);
  } else if (emoji === '🥬') {
    ctxDrawLettuce(w, h);
  } else if (emoji === '🌿') {
    ctxDrawMicrogreens(w, h);
  } else if (emoji === '🌶️') {
    ctxDrawPeppers(w, h);
  } else if (emoji === '🫐') {
    ctxDrawBerries(w, h);
  } else {
    ctxDrawGenericPlant(w, h, emoji);
  }

  camCtx.restore();
  requestAnimationFrame(drawCamera);
}

// Visuals for different plants
function ctxDrawStrawberries(w, h) {
  camCtx.fillStyle = '#1e140d';
  camCtx.fillRect(30, h - 60, w - 60, 50);

  const pts = [150, 270, 390, 510];
  pts.forEach((px, i) => {
    const sway = Math.sin(plantAnimTick + i * 1.5) * 5;

    // Stem
    camCtx.strokeStyle = '#22c55e';
    camCtx.lineWidth = 4;
    camCtx.beginPath();
    camCtx.moveTo(px, h - 50);
    camCtx.quadraticCurveTo(px + sway, h - 130, px + sway * 1.8, h - 170);
    camCtx.stroke();

    // Leaves
    for (let l = 0; l < 4; l++) {
      const angle = (l * Math.PI / 2) + Math.sin(plantAnimTick + l) * 0.1;
      const lx = px + sway + Math.cos(angle) * 32;
      const ly = h - 160 + Math.sin(angle) * 22;
      camCtx.fillStyle = '#15803d';
      camCtx.beginPath();
      camCtx.ellipse(lx, ly, 20, 13, angle, 0, Math.PI * 2);
      camCtx.fill();
    }

    // Fruit
    const bx = px + sway + 16;
    const by = h - 100 + Math.cos(plantAnimTick + i) * 3;
    camCtx.fillStyle = '#ef4444';
    camCtx.beginPath();
    camCtx.moveTo(bx, by - 6);
    camCtx.lineTo(bx + 12, by + 14);
    camCtx.lineTo(bx, by + 20);
    camCtx.lineTo(bx - 12, by + 14);
    camCtx.closePath();
    camCtx.fill();
  });
}

function ctxDrawTomatoes(w, h) {
  camCtx.fillStyle = '#1c1917';
  camCtx.fillRect(30, h - 60, w - 60, 50);

  const pts = [150, 270, 390, 510];
  pts.forEach((px, i) => {
    const sway = Math.sin(plantAnimTick + i * 1.2) * 4;

    camCtx.strokeStyle = '#15803d';
    camCtx.lineWidth = 5;
    camCtx.beginPath();
    camCtx.moveTo(px, h - 50);
    camCtx.quadraticCurveTo(px + sway, h - 140, px + sway * 1.5, h - 190);
    camCtx.stroke();

    for (let t = 0; t < 3; t++) {
      const ty = h - 110 - t * 35;
      const tx = px + (t % 2 === 0 ? 22 : -22) + sway;
      
      camCtx.strokeStyle = '#22c55e';
      camCtx.lineWidth = 3;
      camCtx.beginPath();
      camCtx.moveTo(px + sway * 0.8, ty);
      camCtx.lineTo(tx, ty + 10);
      camCtx.stroke();

      camCtx.fillStyle = '#dc2626';
      camCtx.beginPath();
      camCtx.arc(tx, ty + 14, 11, 0, Math.PI * 2);
      camCtx.fill();

      camCtx.fillStyle = '#16a34a';
      camCtx.beginPath();
      camCtx.arc(tx, ty + 5, 4, 0, Math.PI * 2);
      camCtx.fill();
    }
  });
}

function ctxDrawLettuce(w, h) {
  camCtx.fillStyle = '#1e293b';
  camCtx.fillRect(30, h - 70, w - 60, 40);

  const pts = [140, 260, 380, 500];
  pts.forEach((hx, i) => {
    const sway = Math.sin(plantAnimTick * 0.9 + i) * 4;
    for (let r = 32; r >= 12; r -= 8) {
      camCtx.fillStyle = r > 20 ? '#16a34a' : '#4ade80';
      for (let a = 0; a < 6; a++) {
        const leafAngle = (a * Math.PI / 3) + Math.sin(plantAnimTick + a) * 0.05;
        const lx = hx + sway + Math.cos(leafAngle) * (r + 8);
        const ly = h - 105 + Math.sin(leafAngle) * (r * 0.7);
        camCtx.beginPath();
        camCtx.ellipse(lx, ly, 16, 24, leafAngle, 0, Math.PI * 2);
        camCtx.fill();
      }
    }
  });
}

function ctxDrawMicrogreens(w, h) {
  camCtx.fillStyle = '#0f172a';
  camCtx.fillRect(20, h - 50, w - 40, 35);

  for (let sx = 30; sx < w - 30; sx += 8) {
    const pseudo = ((sx * 9301 + 49297) % 233280) / 233280;
    const shootH = 40 + pseudo * 30;
    const sway = Math.sin(plantAnimTick * 1.5 + sx * 0.1) * 3;
    const sy = h - 50;

    camCtx.strokeStyle = '#86efac';
    camCtx.lineWidth = 1.8;
    camCtx.beginPath();
    camCtx.moveTo(sx, sy);
    camCtx.quadraticCurveTo(sx + sway * 0.5, sy - shootH * 0.5, sx + sway, sy - shootH);
    camCtx.stroke();

    camCtx.fillStyle = '#22c55e';
    camCtx.beginPath();
    camCtx.ellipse(sx + sway - 3, sy - shootH, 4, 3, -0.4, 0, Math.PI * 2);
    camCtx.fill();
    camCtx.beginPath();
    camCtx.ellipse(sx + sway + 3, sy - shootH, 4, 3, 0.4, 0, Math.PI * 2);
    camCtx.fill();
  }
}

function ctxDrawPeppers(w, h) {
  camCtx.fillStyle = '#1c1917';
  camCtx.fillRect(30, h - 60, w - 60, 50);

  const pts = [150, 270, 390, 510];
  pts.forEach((px, i) => {
    const sway = Math.sin(plantAnimTick + i) * 4;

    camCtx.strokeStyle = '#15803d';
    camCtx.lineWidth = 4;
    camCtx.beginPath();
    camCtx.moveTo(px, h - 50);
    camCtx.quadraticCurveTo(px + sway, h - 130, px + sway * 1.4, h - 175);
    camCtx.stroke();

    const pxH = px + sway + 14;
    const pyH = h - 120;
    camCtx.fillStyle = '#dc2626';
    camCtx.beginPath();
    camCtx.moveTo(pxH, pyH);
    camCtx.quadraticCurveTo(pxH + 12, pyH + 20, pxH + 3, pyH + 32);
    camCtx.quadraticCurveTo(pxH - 6, pyH + 20, pxH, pyH);
    camCtx.fill();
  });
}

function ctxDrawBerries(w, h) {
  camCtx.fillStyle = '#111827';
  camCtx.fillRect(30, h - 60, w - 60, 50);

  const pts = [150, 270, 390, 510];
  pts.forEach((px, i) => {
    const sway = Math.sin(plantAnimTick + i * 1.4) * 4;
    camCtx.strokeStyle = '#3b82f6';
    camCtx.lineWidth = 3;
    camCtx.beginPath();
    camCtx.moveTo(px, h - 50);
    camCtx.quadraticCurveTo(px + sway, h - 130, px + sway * 1.5, h - 170);
    camCtx.stroke();

    for (let b = 0; b < 4; b++) {
      const bx = px + (b % 2 === 0 ? 16 : -16) + sway;
      const by = h - 110 - b * 18;
      camCtx.fillStyle = '#6366f1';
      camCtx.beginPath();
      camCtx.arc(bx, by, 7, 0, Math.PI * 2);
      camCtx.fill();
    }
  });
}

function ctxDrawGenericPlant(w, h, emoji) {
  camCtx.fillStyle = '#1e140d';
  camCtx.fillRect(30, h - 60, w - 60, 50);

  const pts = [150, 270, 390, 510];
  pts.forEach((px, i) => {
    const sway = Math.sin(plantAnimTick + i * 1.2) * 5;

    camCtx.strokeStyle = '#22c55e';
    camCtx.lineWidth = 4;
    camCtx.beginPath();
    camCtx.moveTo(px, h - 50);
    camCtx.quadraticCurveTo(px + sway, h - 120, px + sway * 1.5, h - 160);
    camCtx.stroke();

    camCtx.font = "24px 'Plus Jakarta Sans', sans-serif";
    camCtx.textAlign = "center";
    camCtx.fillText(emoji, px + sway * 1.5, h - 170);
  });
}

// ==========================================================================
// 5. FLOOR SELECTION & DASHBOARD LOGIC (HOME & DETAILED FLOORS)
// ==========================================================================
function switchFloor(floorId) {
  currentFloorId = floorId;
  const overviewSec = document.getElementById('overviewSection');
  const detailedSec = document.getElementById('detailedFloorSection');

  // Atualiza estado ativo dos botões da barra de navegação
  document.querySelectorAll('.floor-btn').forEach(btn => {
    const attr = btn.getAttribute('data-floor');
    const isActive = (floorId === 'home' && attr === 'home') || (parseInt(attr) === floorId);
    btn.classList.toggle('active', isActive);
  });

  if (floorId === 'home') {
    // Modo Visão Geral (Home sem câmera)
    if (overviewSec) overviewSec.style.display = 'flex';
    if (detailedSec) detailedSec.style.display = 'none';
    updateOverviewUI();
    updateFloorNavLabels();
    if (window.lucide) lucide.createIcons();
    return;
  }

  // Modo Detalhado do Andar (com Câmera ao Vivo e Controles)
  if (overviewSec) overviewSec.style.display = 'none';
  if (detailedSec) detailedSec.style.display = 'block';

  const floor = FLOORS[floorId] || FLOORS[1];

  // Update Floor Banner
  const pill = document.getElementById('currentFloorPill');
  const heading = document.getElementById('currentFloorHeading');
  const cropEmoji = document.getElementById('currentCropEmoji');
  const cropName = document.getElementById('currentCropName');
  const camLabel = document.getElementById('camFloorLabel');

  if (pill) pill.textContent = `Andar ${floor.id || floorId}`;
  if (heading) heading.textContent = floor.name || `Andar ${floorId}`;
  if (cropEmoji) cropEmoji.textContent = floor.emoji || '🌱';
  if (cropName) cropName.textContent = floor.crop || `Cultivo ${floorId}`;
  if (camLabel) camLabel.textContent = `${(floor.name || `ANDAR ${floorId}`).toUpperCase()} • AO VIVO`;

  // Update Sensors UI
  updateSensorsUI();
  updatePumpUI();
  updateCameraView();

  // Update Irrigation Mode & Threshold
  setIrrigationMode(floor.mode || 'auto', false);
  const slider = document.getElementById('sliderThreshold');
  const lblThresh = document.getElementById('lblThreshold');
  if (slider) slider.value = floor.threshold || 50;
  if (lblThresh) lblThresh.textContent = `${floor.threshold || 50}%`;

  // Update Lighting Mode & Threshold
  setLightMode(floor.lightMode || 'auto', false);
  const sliderLight = document.getElementById('sliderLightThreshold');
  const lblLightThresh = document.getElementById('lblLightThreshold');
  if (sliderLight) sliderLight.value = floor.lightThreshold || 2000;
  if (lblLightThresh) lblLightThresh.textContent = `${floor.lightThreshold || 2000} (Disparo)`;
  updateLightUI();

  updateFloorNavLabels();
  if (window.lucide) lucide.createIcons();
}

function updateOverviewUI() {
  for (let f = 1; f <= 3; f++) {
    const fl = FLOORS[f];
    if (!fl) continue;

    const emojiElem = document.getElementById(`ovEmoji${f}`);
    const cropElem = document.getElementById(`ovCrop${f}`);
    const tempElem = document.getElementById(`ovTemp${f}`);
    const airElem = document.getElementById(`ovAir${f}`);
    const soilStatusElem = document.getElementById(`ovSoilStatus${f}`);
    const soilBarElem = document.getElementById(`ovSoilBar${f}`);
    const pumpTagElem = document.getElementById(`ovPumpTag${f}`);

    if (emojiElem) emojiElem.textContent = fl.emoji || '🌱';
    if (cropElem) cropElem.textContent = fl.crop || `Cultivo ${f}`;
    if (tempElem) tempElem.textContent = fl.temp ? fl.temp.toFixed(1) : '--';
    if (airElem) airElem.textContent = fl.humidity ? fl.humidity.toFixed(0) : '--';
    if (soilStatusElem) {
      soilStatusElem.textContent = fl.soilStatusText || (fl.soil > 50 ? 'Molhado' : 'Seco');
      soilStatusElem.style.color = (fl.soil > 50) ? '#34d399' : '#f87171';
    }
    if (soilBarElem) {
      soilBarElem.style.width = `${Math.min(100, Math.max(0, Math.round(fl.soil || 0)))}%`;
    }
    if (pumpTagElem) {
      const isPumpOn = Boolean(fl.pump);
      pumpTagElem.innerHTML = `<i data-lucide="power"></i> Bomba: ${isPumpOn ? 'LIGADA (ON)' : 'OFF'}`;
      pumpTagElem.style.color = isPumpOn ? '#38bdf8' : 'var(--text-muted)';
    }
  }

  // Quick Controls on Home
  const firstFloor = FLOORS[1] || {};
  const isPumpActive = Boolean(firstFloor.pump);
  const pumpBadgeText = document.getElementById('overviewPumpStateText');
  const btnPump = document.getElementById('ovBtnTogglePump');
  const btnPumpText = document.getElementById('ovBtnPumpText');
  const ldrText = document.getElementById('ovLdrText');
  const ldrBadge = document.getElementById('ovLdrBadge');

  if (pumpBadgeText) pumpBadgeText.textContent = isPumpActive ? "Bomba Ativa" : "Bomba Desligada";
  if (btnPumpText) btnPumpText.textContent = isPumpActive ? "Desligar Bomba" : "Ligar Bomba";
  if (btnPump) {
    btnPump.style.background = isPumpActive ? 'linear-gradient(135deg, #ef4444, #dc2626)' : 'linear-gradient(135deg, #0284c7, #0369a1)';
  }

  if (ldrText && firstFloor.ldr !== undefined) {
    ldrText.textContent = `${firstFloor.ldr} • Ambiente ${firstFloor.luminosidade || (firstFloor.ldr > 2000 ? 'Claro' : 'Escuro')}`;
  }
  if (ldrBadge && firstFloor.ldr !== undefined) {
    ldrBadge.textContent = firstFloor.ldr > 2000 ? "☀️ Claro" : "🌙 Escuro";
  }

  if (window.lucide) lucide.createIcons();
}

function updateFloorNavLabels() {
  for (let f = 1; f <= 3; f++) {
    const fl = FLOORS[f];
    const cropElem = document.getElementById(`navCrop${f}`);
    if (cropElem) {
      cropElem.textContent = `${fl.emoji || '🌱'} ${fl.crop}`;
    }
  }
}

function updateSensorsUI() {
  const floor = FLOORS[currentFloorId];
  if (!floor) return;

  const tempVal = document.getElementById('dispTemp');
  const tempStatus = document.getElementById('dispTempStatus');
  const airVal = document.getElementById('dispAirHumidity');
  const airStatus = document.getElementById('dispAirStatus');
  const soilVal = document.getElementById('dispSoil');
  const soilBar = document.getElementById('soilBarFill');
  const soilStatus = document.getElementById('dispSoilStatus');
  const ldrVal = document.getElementById('dispLdr');
  const ldrStatus = document.getElementById('dispLdrStatus');

  // 1. Temperatura
  if (tempVal) tempVal.textContent = floor.temp ? floor.temp.toFixed(1) : '--';
  if (tempStatus) {
    if (floor.temp < 18) tempStatus.textContent = "Frio (Abaixo de 18°C)";
    else if (floor.temp > 28) tempStatus.textContent = "Calor (Acima de 28°C)";
    else tempStatus.textContent = "Temperatura Ideal (20°C - 26°C)";
  }

  // 2. Umidade do Ar (DHT)
  if (airVal) airVal.textContent = floor.humidity ? floor.humidity.toFixed(0) : '--';
  if (airStatus) {
    if (floor.humidity && floor.humidity < 40) airStatus.textContent = "Ar Seco (Abaixo de 40%)";
    else if (floor.humidity && floor.humidity > 70) airStatus.textContent = "Ar Úmido";
    else airStatus.textContent = "Umidade Relativa do Ar";
  }

  // 3. Umidade do Solo
  if (soilVal) soilVal.textContent = floor.soil !== undefined ? Math.round(floor.soil) : '--';
  if (soilBar) soilBar.style.width = `${Math.min(100, Math.max(0, Math.round(floor.soil || 0)))}%`;
  if (soilStatus) {
    if (floor.soilStatusText) {
      soilStatus.textContent = `Status: ${floor.soilStatusText}`;
    } else if (floor.soil < floor.threshold) {
      soilStatus.textContent = "🚨 Solo Seco - Irrigar";
      soilStatus.style.color = "#f87171";
    } else {
      soilStatus.textContent = "Solo Molhado / Úmido";
      soilStatus.style.color = "#34d399";
    }
  }

  // 4. Sensor de Luz LDR
  if (ldrVal) {
    if (floor.ldr !== undefined) {
      ldrVal.textContent = floor.ldr;
    } else {
      ldrVal.textContent = "--";
    }
  }
  if (ldrStatus) {
    if (floor.luminosidade) {
      ldrStatus.textContent = `Ambiente ${floor.luminosidade}`;
    } else if (floor.ldr !== undefined) {
      const ldrNum = typeof floor.ldr === 'number' ? floor.ldr : parseInt(floor.ldr);
      if (!isNaN(ldrNum)) {
        ldrStatus.textContent = ldrNum > 2000 ? "☀️ Ambiente Claro" : "🌙 Ambiente Escuro";
      } else {
        ldrStatus.textContent = String(floor.ldr);
      }
    }
  }
}

// Atualiza a visualização da Câmera (Vídeo Stream MJPEG, Foto real do ESP32-CAM ou Simulação Canvas)
function updateCameraView() {
  const floor = FLOORS[currentFloorId] || FLOORS[1] || {};
  const espImg = document.getElementById('espCamImg');
  const camBadge = document.getElementById('camSourceBadge');
  const camSourceText = document.getElementById('camSourceText');
  const camTime = document.getElementById('camTimestamp');
  const camFloorLabel = document.getElementById('camFloorLabel');

  // Verifica se há stream de vídeo ativo (configurado localmente ou via Firebase)
  const activeStreamUrl = configuredStreamUrl || (floor && floor.streamUrl) || (floor && floor.camera && floor.camera.streamUrl);
  // Verifica se há foto estática do ESP32-CAM
  const cameraPhoto = (floor && floor.camera && floor.camera.image) ? floor.camera.image : (floor && floor.cameraImage) ? floor.cameraImage : globalEspCameraImage;

  if (activeStreamUrl) {
    if (espImg) {
      if (espImg.src !== activeStreamUrl) {
        espImg.src = activeStreamUrl;
      }
      espImg.style.display = 'block';
    }
    if (camSourceText) camSourceText.textContent = "🔴 VÍDEO AO VIVO (ESP32-CAM)";
    if (camBadge) camBadge.style.color = "#f43f5e";
    if (camFloorLabel && floor) camFloorLabel.textContent = `${floor.name.toUpperCase()} • VÍDEO AO VIVO`;
    if (camTime) camTime.textContent = "Stream MJPEG Ativo (30 FPS)";
  } else if (cameraPhoto) {
    if (espImg) {
      espImg.src = cameraPhoto.startsWith('data:') ? cameraPhoto : `data:image/jpeg;base64,${cameraPhoto}`;
      espImg.style.display = 'block';
    }
    if (camSourceText) camSourceText.textContent = "📷 FOTO ESP32-CAM";
    if (camBadge) camBadge.style.color = "#38bdf8";
    if (camFloorLabel && floor) camFloorLabel.textContent = `${floor.name.toUpperCase()} • FOTO AO VIVO`;

    if (camTime && floor.lastCameraUpdate) {
      const d = new Date(floor.lastCameraUpdate);
      camTime.textContent = `Foto: ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
    } else if (camTime) {
      camTime.textContent = "Foto recebida do ESP32";
    }
  } else {
    if (espImg) {
      espImg.style.display = 'none';
      espImg.src = "";
    }
    if (camSourceText) camSourceText.textContent = "🌱 Simulação Gráfica";
    if (camBadge) camBadge.style.color = "#6ee7b7";
    if (camFloorLabel && floor) camFloorLabel.textContent = `${floor.name.toUpperCase()} • SIMULAÇÃO`;
    if (camTime) camTime.textContent = "Aguardando Stream / ESP32";
  }
}

// Solicita que o ESP32-CAM tire e envie uma nova foto
function handleRequestEspPhoto() {
  const camTime = document.getElementById('camTimestamp');
  if (camTime) camTime.textContent = "Solicitando foto ao ESP32...";

  requestEspCameraCapture(currentFloorId);

  // Efeito visual no botão
  const btn = document.querySelector('.btn-cam-req');
  if (btn) {
    btn.style.transform = 'scale(0.95)';
    setTimeout(() => { btn.style.transform = 'scale(1)'; }, 300);
  }
}

// ==========================================================================
// 6. MODAL DE CONFIGURAÇÃO DE VÍDEO / STREAM ESP32-CAM
// ==========================================================================
function openCamStreamModal() {
  const input = document.getElementById('inputStreamUrl');
  if (input) {
    input.value = configuredStreamUrl || '';
  }
  document.getElementById('camStreamModal').style.display = 'flex';
}

function closeCamStreamModal() {
  document.getElementById('camStreamModal').style.display = 'none';
}

function closeCamModalOnBackdrop(e) {
  if (e.target.id === 'camStreamModal') closeCamStreamModal();
}

function saveCamStreamUrl(e) {
  if (e) e.preventDefault();
  const input = typeof document !== 'undefined' ? document.getElementById('inputStreamUrl') : null;
  const url = input ? input.value.trim() : "";
  configuredStreamUrl = url;

  if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
    try {
      if (url) {
        localStorage.setItem('vertech_stream_url', url);
      } else {
        localStorage.removeItem('vertech_stream_url');
      }
    } catch (err) {}
  }

  // Notifica o Firebase sobre o streamUrl
  if (isFirebaseActive && dbRef) {
    dbRef.child(`camera/streamUrl`).set(url || null);
    dbRef.child(`floors/${currentFloorId}/camera/streamUrl`).set(url || null);
  }

  updateCameraView();
  closeCamStreamModal();
}

function testLocalStream() {
  const url = document.getElementById('inputStreamUrl').value.trim();
  if (!url) {
    alert("Digite a URL do stream para testar (ex: http://192.168.1.50:81/stream)");
    return;
  }
  window.open(url, '_blank');
}

function clearStreamUrl() {
  document.getElementById('inputStreamUrl').value = '';
  saveCamStreamUrl();
}

// ==========================================================================
// 7. FLOOR CONFIGURATION MODAL (CUSTOMIZE NAME & FRUITS)
// ==========================================================================
function openFloorConfigModal() {
  const floor = FLOORS[currentFloorId];
  document.getElementById('modalConfigTitle').textContent = `Configurar ${floor.name}`;
  document.getElementById('inputFloorName').value = floor.name;
  document.getElementById('inputCropName').value = floor.crop;
  selectedEmoji = floor.emoji || '🌱';

  updateEmojiPickerSelection();
  document.getElementById('floorConfigModal').style.display = 'flex';
}

function resetCurrentFloorToDefault() {
  const def = DEFAULT_FLOORS[currentFloorId];
  document.getElementById('inputFloorName').value = def.name;
  document.getElementById('inputCropName').value = def.crop;
  selectedEmoji = def.emoji;
  updateEmojiPickerSelection();
}

function closeFloorConfigModal() {
  document.getElementById('floorConfigModal').style.display = 'none';
}

function closeFloorModalOnBackdrop(e) {
  if (e.target.id === 'floorConfigModal') closeFloorConfigModal();
}

function updateEmojiPickerSelection() {
  document.querySelectorAll('.emoji-btn').forEach(btn => {
    btn.classList.toggle('active', btn.getAttribute('data-emoji') === selectedEmoji);
  });
}

if (typeof document !== 'undefined') {
  document.addEventListener('click', (e) => {
    const emojiBtn = e.target.closest('.emoji-btn');
    if (emojiBtn) {
      selectedEmoji = emojiBtn.getAttribute('data-emoji');
      updateEmojiPickerSelection();
    }
  });
}

function applyPreset(emoji, cropName) {
  selectedEmoji = emoji;
  document.getElementById('inputCropName').value = cropName;
  updateEmojiPickerSelection();
}

function saveFloorConfig(e) {
  e.preventDefault();
  const floor = FLOORS[currentFloorId];

  floor.name = document.getElementById('inputFloorName').value.trim() || `Andar ${floor.id}`;
  floor.crop = document.getElementById('inputCropName').value.trim() || "Cultivo";
  floor.emoji = selectedEmoji || "🌱";

  saveState();
  syncFloorToFirebase(currentFloorId, floor);
  switchFloor(currentFloorId);
  closeFloorConfigModal();

  if (window.lucide) lucide.createIcons();
}

// ==========================================================================
// 7. FIREBASE CONFIGURATION MODAL
// ==========================================================================
function openFirebaseConfigModal() {
  const currentConfig = getFirebaseConfig();
  if (currentConfig && !currentConfig.apiKey.includes("SUA_API_KEY")) {
    document.getElementById('fbApiKey').value = currentConfig.apiKey || '';
    document.getElementById('fbDatabaseUrl').value = currentConfig.databaseURL || '';
    document.getElementById('fbProjectId').value = currentConfig.projectId || '';
    document.getElementById('fbAuthDomain').value = currentConfig.authDomain || '';
  }
  document.getElementById('firebaseModal').style.display = 'flex';
}

function closeFirebaseConfigModal() {
  document.getElementById('firebaseModal').style.display = 'none';
}

function closeFirebaseModalOnBackdrop(e) {
  if (e.target.id === 'firebaseModal') closeFirebaseConfigModal();
}

function handleSaveFirebaseConfig(e) {
  e.preventDefault();
  const apiKey = document.getElementById('fbApiKey').value.trim();
  const databaseURL = document.getElementById('fbDatabaseUrl').value.trim();
  const projectId = document.getElementById('fbProjectId').value.trim();
  const authDomain = document.getElementById('fbAuthDomain').value.trim() || `${projectId}.firebaseapp.com`;

  const newConfig = {
    apiKey,
    databaseURL,
    projectId,
    authDomain,
    storageBucket: `${projectId}.appspot.com`,
    messagingSenderId: "1234567890",
    appId: "1:1234567890:web:abcdef"
  };

  saveFirebaseConfigFromUI(newConfig);
}

function resetToLocalDemo() {
  if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem('vertech_firebase_config');
    } catch (err) {}
    if (typeof window.location !== 'undefined') {
      window.location.reload();
    }
  }
}

// ==========================================================================
// 8. IRRIGATION CONTROLS (AUTO VS MANUAL & TOGGLE ON/OFF)
// ==========================================================================
function setIrrigationMode(mode, updateState = true) {
  if (updateState) {
    FLOORS[currentFloorId].mode = mode;
    saveState();
    syncFloorToFirebase(currentFloorId, FLOORS[currentFloorId]);
  }

  document.getElementById('btnModeAuto').classList.toggle('active', mode === 'auto');
  document.getElementById('btnModeManual').classList.toggle('active', mode === 'manual');

  document.getElementById('panelAuto').style.display = mode === 'auto' ? 'flex' : 'none';
  document.getElementById('panelManual').style.display = mode === 'manual' ? 'flex' : 'none';
}

function updateThreshold(val) {
  FLOORS[currentFloorId].threshold = parseInt(val);
  document.getElementById('lblThreshold').textContent = `${val}%`;
  saveState();
  syncFloorToFirebase(currentFloorId, FLOORS[currentFloorId]);
}

// Atualiza o estado visual da bomba no painel
function updatePumpUI() {
  const floor = FLOORS[currentFloorId];
  const isPumpActive = (floor && floor.pump === true) || isWatering;

  const btnToggle = document.getElementById('btnTogglePump');
  const btnText = document.getElementById('btnTogglePumpText');
  const pumpBanner = document.getElementById('pumpStatusBanner');
  const pumpDot = document.getElementById('pumpIndicatorDot');
  const pumpTitle = document.getElementById('pumpStatusTitle');
  const pumpSub = document.getElementById('pumpStatusSubtitle');

  if (btnToggle && btnText) {
    if (isPumpActive) {
      btnToggle.className = 'btn-pump-toggle btn-pump-on';
      btnText.textContent = "DESLIGAR BOMBA D'ÁGUA (ATIVA)";
    } else {
      btnToggle.className = 'btn-pump-toggle btn-pump-off';
      btnText.textContent = "LIGAR BOMBA D'ÁGUA";
    }
  }

  if (pumpBanner && pumpDot && pumpTitle && pumpSub) {
    if (isPumpActive) {
      pumpBanner.classList.add('pump-active-banner');
      pumpDot.className = 'pump-indicator-dot dot-online';
      pumpTitle.textContent = "🌊 Bomba em Funcionamento";
      pumpTitle.style.color = "#38bdf8";
      pumpSub.textContent = "Irrigando em tempo real...";
    } else {
      pumpBanner.classList.remove('pump-active-banner');
      pumpDot.className = 'pump-indicator-dot dot-offline';
      pumpTitle.textContent = "Bomba Desligada";
      pumpTitle.style.color = "var(--text-primary)";
      pumpSub.textContent = "ESP32 aguardando comando";
    }
  }
}

// Alterna entre LIGAR e DESLIGAR a bomba avisando o Firebase
function togglePump() {
  const floor = FLOORS[currentFloorId] || FLOORS[1];
  const nextState = !(floor.pump === true || isWatering);

  for (let f = 1; f <= 3; f++) {
    FLOORS[f].pump = nextState;
  }
  saveState();

  // Envia comando ON ou OFF para o Firebase (atualiza app_status/bomba)
  sendPumpCommandToFirebase(currentFloorId, nextState ? "ON" : "OFF");

  updatePumpUI();
  updateSensorsUI();
  updateOverviewUI();
}

// Pulso rápido de irrigação (Ex: 150 mL) com timer visual
function triggerQuickPulseWatering(amountMl = 150) {
  if (isWatering) return;
  isWatering = true;

  const floor = FLOORS[currentFloorId] || FLOORS[1];
  const progressBox = document.getElementById('irrigationProgress');
  const progressBar = document.getElementById('irrigationProgressBar');

  // Envia comando para o Firebase LIGAR a bomba
  sendPumpCommandToFirebase(currentFloorId, "ON");
  updatePumpUI();
  updateOverviewUI();

  if (progressBox) progressBox.style.display = 'block';
  if (progressBar) progressBar.style.width = '0%';

  let elapsed = 0;
  const duration = 2.5;
  const interval = setInterval(() => {
    elapsed += 0.1;
    const pct = Math.min(100, (elapsed / duration) * 100);
    if (progressBar) progressBar.style.width = `${pct}%`;

    if (elapsed >= duration) {
      clearInterval(interval);
      isWatering = false;
      if (progressBox) progressBox.style.display = 'none';

      // Envia comando para o Firebase DESLIGAR a bomba
      sendPumpCommandToFirebase(currentFloorId, "OFF");
      
      updatePumpUI();
      updateOverviewUI();
    }
  }, 100);
}

// ==========================================================================
// 9. LIGHTING CONTROLS (AUTO VIA LDR VS MANUAL & TOGGLE ON/OFF)
// ==========================================================================
function setLightMode(mode, updateState = true) {
  const floor = FLOORS[currentFloorId] || FLOORS[1];
  if (updateState) {
    floor.lightMode = mode;
    saveState();
  }

  const btnAuto = document.getElementById('btnLightModeAuto');
  const btnManual = document.getElementById('btnLightModeManual');
  const panelAuto = document.getElementById('panelLightAuto');
  const panelManual = document.getElementById('panelLightManual');

  if (btnAuto) btnAuto.classList.toggle('active', mode === 'auto');
  if (btnManual) btnManual.classList.toggle('active', mode === 'manual');

  if (panelAuto) panelAuto.style.display = mode === 'auto' ? 'flex' : 'none';
  if (panelManual) panelManual.style.display = mode === 'manual' ? 'flex' : 'none';

  if (mode === 'auto') {
    evaluateAutoLighting();
  }
  updateLightUI();
}

function updateLightThreshold(val) {
  const floor = FLOORS[currentFloorId] || FLOORS[1];
  floor.lightThreshold = parseInt(val);
  const lbl = document.getElementById('lblLightThreshold');
  if (lbl) lbl.textContent = `${val} (Disparo)`;
  saveState();

  if (floor.lightMode === 'auto') {
    evaluateAutoLighting();
  }
}

// Avalia a regra automática do LDR: se o ambiente estiver escuro (LDR baixo), liga a luz; senão desliga
function evaluateAutoLighting() {
  const floor = FLOORS[currentFloorId] || FLOORS[1];
  const ldrVal = (floor.ldr !== undefined) ? parseInt(floor.ldr) : 3043;
  const thresh = floor.lightThreshold || 2000;
  const isDark = (ldrVal <= thresh) || (floor.luminosidade === "Escuro");

  if (floor.light !== isDark) {
    for (let f = 1; f <= 3; f++) {
      FLOORS[f].light = isDark;
    }
    saveState();
    sendLightCommandToFirebase(isDark);
    updateLightUI();
    updateOverviewUI();
  }
}

// Atualiza o estado visual da iluminação no painel
function updateLightUI() {
  const floor = FLOORS[currentFloorId] || FLOORS[1];
  const isLightActive = Boolean(floor.light);

  const btnToggle = document.getElementById('btnToggleLight');
  const btnText = document.getElementById('btnToggleLightText');
  const lightBanner = document.getElementById('lightStatusBanner');
  const lightDot = document.getElementById('lightIndicatorDot');
  const lightTitle = document.getElementById('lightStatusTitle');
  const lightSub = document.getElementById('lightStatusSubtitle');
  const ldrReading = document.getElementById('lblLightLdrReading');
  const autoStatusChip = document.getElementById('lightAutoStatusChip');

  if (btnToggle && btnText) {
    if (isLightActive) {
      btnToggle.className = 'btn-light-toggle btn-light-on';
      btnText.textContent = "DESLIGAR ILUMINAÇÃO (LIGADA)";
    } else {
      btnToggle.className = 'btn-light-toggle btn-light-off';
      btnText.textContent = "LIGAR ILUMINAÇÃO";
    }
  }

  if (lightBanner && lightDot && lightTitle && lightSub) {
    if (isLightActive) {
      lightBanner.classList.add('light-active-banner');
      lightDot.className = 'pump-indicator-dot dot-online';
      lightTitle.textContent = "💡 Iluminação Ligada";
      lightTitle.style.color = "#facc15";
      lightSub.textContent = "Ativa em tempo real";
    } else {
      lightBanner.classList.remove('light-active-banner');
      lightDot.className = 'pump-indicator-dot dot-offline';
      lightTitle.textContent = "Iluminação Desligada";
      lightTitle.style.color = "var(--text-primary)";
      lightSub.textContent = "ESP32 aguardando";
    }
  }

  if (ldrReading) {
    const ldrVal = floor.ldr !== undefined ? floor.ldr : 3043;
    const lum = floor.luminosidade || (ldrVal > 2000 ? "Claro" : "Escuro");
    ldrReading.textContent = `LDR atual: ${ldrVal} (${lum})`;
  }

  if (autoStatusChip) {
    if (isLightActive) {
      autoStatusChip.innerHTML = `<i data-lucide="check"></i> Auto: Ambiente Escuro -> Luz Ligada`;
      autoStatusChip.className = "status-chip-green";
    } else {
      autoStatusChip.innerHTML = `<i data-lucide="sun"></i> Auto: Ambiente Claro -> Luz Desligada`;
      autoStatusChip.className = "status-chip-green";
    }
  }

  // Home Quick Action Button
  const btnQuickLight = document.getElementById('ovBtnToggleLight');
  const btnQuickText = document.getElementById('ovBtnLightText');
  const ovLightSub = document.getElementById('ovLightSub');

  if (btnQuickText) btnQuickText.textContent = isLightActive ? "Desligar Luz" : "Ligar Luz";
  if (ovLightSub) {
    ovLightSub.textContent = `${floor.lightMode === 'auto' ? 'Auto (LDR)' : 'Manual'} • ${isLightActive ? 'Ligada 💡' : 'Desligada'}`;
  }
  if (btnQuickLight) {
    btnQuickLight.style.background = isLightActive ? 'linear-gradient(135deg, #ca8a04, #eab308)' : 'linear-gradient(135deg, #d97706, #b45309)';
    btnQuickLight.style.color = isLightActive ? '#1e1b4b' : '#fff';
  }

  if (window.lucide) lucide.createIcons();
}

// Alterna entre LIGAR e DESLIGAR a luz avisando o Firebase
function toggleLight() {
  const floor = FLOORS[currentFloorId] || FLOORS[1];
  const nextState = !floor.light;

  for (let f = 1; f <= 3; f++) {
    FLOORS[f].light = nextState;
  }
  saveState();

  // Envia comando para o Firebase (atualiza app_status/luz)
  sendLightCommandToFirebase(nextState);

  updateLightUI();
  updateOverviewUI();
}

// ==========================================================================
// 10. SNAPSHOT MODAL
// ==========================================================================
function takeSnapshot() {
  const espImg = document.getElementById('espCamImg');
  let dataUrl = "";

  if (espImg && espImg.style.display !== 'none' && espImg.src) {
    dataUrl = espImg.src;
  } else {
    dataUrl = camCanvas.toDataURL('image/jpeg', 0.9);
  }

  const floor = FLOORS[currentFloorId] || FLOORS[1];
  document.getElementById('modalTitle').textContent = `Foto - ${floor.name} (${floor.crop})`;
  document.getElementById('modalImg').src = dataUrl;
  document.getElementById('btnDownload').href = dataUrl;
  document.getElementById('snapModal').style.display = 'flex';
}

function closeModal() {
  document.getElementById('snapModal').style.display = 'none';
}

function closeModalOnBackdrop(e) {
  if (e.target.id === 'snapModal') closeModal();
}

// ==========================================================================
// 10. REAL-TIME SENSORS ENGINE (SIMULAÇÃO LOCAL QUANDO SEM HARDWARE)
// ==========================================================================
setInterval(() => {
  // Se o Firebase estiver ativo ou já estiver recebendo dados reais do ESP32, NÃO simula dados aleatórios!
  if (isFirebaseActive || hasReceivedRealFirebaseData) return;

  for (let f = 1; f <= 3; f++) {
    const fl = FLOORS[f];
    
    // Se a bomba estiver ligada, aumenta umidade; caso contrário evapora gradualmente
    if (fl.pump === true) {
      fl.soil = Math.min(95, fl.soil + 0.5);
    } else if (!isWatering) {
      fl.soil = Math.max(30, fl.soil - 0.06);
    }

    fl.temp += (Math.random() - 0.5) * 0.05;

    // Se estiver em modo automático e solo secar, aciona no Firebase
    if (fl.mode === 'auto' && fl.soil < fl.threshold && !fl.pump && !isWatering) {
      fl.soil += 15;
      syncFloorToFirebase(f, fl);
    }
  }

  updateSensorsUI();
  updateOverviewUI();
}, 1500);

// ==========================================================================
// 11. INIT
// ==========================================================================
if (typeof window !== 'undefined') {
  window.addEventListener('DOMContentLoaded', () => {
    initFirebase();
    if (window.lucide) lucide.createIcons();
    resizeBgCanvas();
    animateBg();
    updateFloorNavLabels();
    switchFloor('home');
    drawCamera();
  });
}
