/**
 * VERTECH - Configuração e Integração com Firebase Realtime Database
 * 
 * Para conectar ao seu Firebase:
 * 1. Crie um projeto em https://console.firebase.google.com/
 * 2. Crie um "Realtime Database" no menu de Criação.
 * 3. Copie suas credenciais em Configurações do Projeto > Geral > Seus Aplicativos (Web </>)
 * 4. Substitua o objeto abaixo OU configure direto pela interface do Dashboard!
 */

const FIREBASE_DEFAULT_CONFIG = {
  apiKey: "AIzaSyClorHLEygcqMLGotWAaEdJ4L6EaBrgbfg",
  authDomain: "http://vertechsenac.firebaseapp.com",
  databaseURL: "https://vertechsenac-default-rtdb.firebaseio.com",
  projectId: "vertechsenac",
  storageBucket: "http://vertechsenac.firebasestorage.app",
  messagingSenderId: "1234567890",
  appId: "1:1234567890:web:abcdef123456"
};

let dbRef = null;
let isFirebaseActive = false;

// Tenta obter credenciais salvas no LocalStorage ou usar a constante acima
function getFirebaseConfig() {
  const saved = localStorage.getItem('vertech_firebase_config');
  if (saved) {
    try {
      return JSON.parse(saved);
    } catch (e) {
      console.error("Erro ao ler config do Firebase do localStorage:", e);
    }
  }
  return FIREBASE_DEFAULT_CONFIG;
}

// Inicializa Firebase
function initFirebase() {
  const config = getFirebaseConfig();
  
  // Verifica se o usuário já preencheu com credenciais válidas (não padrão)
  if (!config.apiKey || config.apiKey.includes("AIzaSyClorHLEygcqMLGotWAaEdJ4L6EaBrgbfg")) {
    console.info("ℹ️ Firebase em modo Simulação/Local. Configure suas credenciais para sincronização em nuvem.");
    updateFirebaseBadge(false, "Modo Local / Demo");
    return false;
  }

  try {
    if (!firebase.apps.length) {
      firebase.initializeApp(config);
    }
    const db = firebase.database();
    dbRef = db.ref('greenhouse');
    isFirebaseActive = true;

    // Monitora conexão real com Firebase
    const connectedRef = firebase.database().ref(".info/connected");
    connectedRef.on("value", (snap) => {
      if (snap.val() === true) {
        updateFirebaseBadge(true, "Firebase Conectado");
      } else {
        updateFirebaseBadge(false, "Reconectando...");
      }
    });

    // Escuta alterações em tempo real de todos os andares (sensores, estado da bomba e câmera)
    dbRef.child('floors').on('value', (snapshot) => {
      const data = snapshot.val();
      if (data && typeof onFirebaseFloorsUpdate === 'function') {
        onFirebaseFloorsUpdate(data);
      }
    });

    // Escuta câmera global se enviada na raiz
    dbRef.child('camera').on('value', (snapshot) => {
      const camData = snapshot.val();
      if (camData && typeof onFirebaseCameraUpdate === 'function') {
        onFirebaseCameraUpdate(camData);
      }
    });

    return true;
  } catch (err) {
    console.error("Erro ao inicializar Firebase:", err);
    updateFirebaseBadge(false, "Erro no Firebase");
    return false;
  }
}

// Atualiza o badge de status na interface
function updateFirebaseBadge(connected, text) {
  const statusElem = document.getElementById('headerStatusBadge');
  const dotElem = document.getElementById('headerStatusDot');
  const textElem = document.getElementById('headerStatusText');

  if (dotElem && textElem) {
    textElem.textContent = text;
    if (connected) {
      dotElem.className = 'status-dot dot-online';
      statusElem.classList.add('status-connected');
    } else {
      dotElem.className = 'status-dot dot-offline';
      statusElem.classList.remove('status-connected');
    }
  }
}

// Envia atualização de um andar específico para o Firebase
function syncFloorToFirebase(floorId, floorData) {
  if (!isFirebaseActive || !dbRef) return;
  
  dbRef.child(`floors/${floorId}`).update({
    name: floorData.name,
    crop: floorData.crop,
    emoji: floorData.emoji,
    temp: floorData.temp,
    soil: floorData.soil,
    threshold: floorData.threshold,
    mode: floorData.mode,
    pump: floorData.pump || false,
    lastUpdate: Date.now()
  }).catch(err => {
    console.warn("Erro ao sincronizar com Firebase:", err);
  });
}

// Envia comando de LIGAR ou DESLIGAR bomba d'água para o Firebase (para ESP32 receber imediatamente)
function sendPumpCommandToFirebase(floorId, action) {
  if (!isFirebaseActive || !dbRef) return;

  const isTurningOn = (action === "ON" || action === true);
  
  // 1. Atualiza o estado da bomba do andar no Firebase
  dbRef.child(`floors/${floorId}/pump`).set(isTurningOn);

  // 2. Registra o comando detalhado para os atuadores escutarem
  dbRef.child(`commands/water`).set({
    floorId: floorId,
    action: isTurningOn ? "ON" : "OFF",
    timestamp: Date.now(),
    status: "PENDING"
  }).catch(err => {
    console.warn("Erro ao enviar comando de bomba ao Firebase:", err);
  });
}

// Envia comando de irrigação temporizada (pulso com mL) para o Firebase
function sendWateringCommandToFirebase(floorId, amountMl = 150) {
  if (!isFirebaseActive || !dbRef) return;

  dbRef.child(`commands/water`).set({
    floorId: floorId,
    action: "PULSE",
    amountMl: amountMl,
    timestamp: Date.now(),
    status: "PENDING"
  }).catch(err => {
    console.warn("Erro ao enviar comando de irrigação:", err);
  });
}

// Solicita que o ESP32-CAM capture uma foto em tempo real
function requestEspCameraCapture(floorId) {
  if (!isFirebaseActive || !dbRef) return;

  dbRef.child(`commands/camera`).set({
    floorId: floorId,
    action: "CAPTURE",
    timestamp: Date.now(),
    status: "PENDING"
  }).catch(err => {
    console.warn("Erro ao solicitar captura de foto ao ESP32-CAM:", err);
  });
}

// Salva nova configuração do Firebase inserida pelo usuário via modal
function saveFirebaseConfigFromUI(configObj) {
  localStorage.setItem('vertech_firebase_config', JSON.stringify(configObj));
  window.location.reload();
}
