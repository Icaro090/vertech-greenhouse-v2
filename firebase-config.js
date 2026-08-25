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
  authDomain: "vertechsenac.firebaseapp.com",
  databaseURL: "https://vertechsenac-default-rtdb.firebaseio.com",
  projectId: "vertechsenac",
  storageBucket: "vertechsenac.firebasestorage.app",
  messagingSenderId: "1234567890",
  appId: "1:1234567890:web:abcdef123456"
};

let dbRef = null;
let isFirebaseActive = false;

// Tenta obter credenciais salvas no LocalStorage ou usar a constante padrão
function getFirebaseConfig() {
  if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
    try {
      const saved = localStorage.getItem('vertech_firebase_config');
      if (saved) {
        return JSON.parse(saved);
      }
    } catch (e) {
      console.error("Erro ao ler config do Firebase do localStorage:", e);
    }
  }
  return FIREBASE_DEFAULT_CONFIG;
}

// Inicializa Firebase e conecta diretamente ao nó app_status
function initFirebase() {
  const config = getFirebaseConfig();

  if (!config.apiKey || config.apiKey === "SUA_API_KEY_AQUI" || config.apiKey.length < 15) {
    console.info("ℹ️ Firebase em modo Simulação/Local.");
    updateFirebaseBadge(false, "Modo Local / Demo");
    return false;
  }

  try {
    if (!firebase.apps.length) {
      firebase.initializeApp(config);
    }
    const db = firebase.database();
    dbRef = db.ref('app_status');
    isFirebaseActive = true;

    console.log("🔥 Firebase conectado ao projeto:", config.projectId);

    // 1. Monitora conexão com Firebase
    const connectedRef = firebase.database().ref(".info/connected");
    connectedRef.on("value", (snap) => {
      if (snap.val() === true) {
        console.log("🟢 Conexão com Firebase Realtime Database ativa!");
        updateFirebaseBadge(true, "Firebase Conectado");
      } else {
        updateFirebaseBadge(false, "Reconectando...");
      }
    });

    // 2. Escuta diretamente o nó app_status (onde o ESP32 grava os dados)
    db.ref('app_status').on('value', (snapshot) => {
      const statusData = snapshot.val();
      console.log("📡 Dados em tempo real recebidos de /app_status:", statusData);

      if (statusData && typeof onFirebaseAppStatusUpdate === 'function') {
        onFirebaseAppStatusUpdate(statusData);
      }
    });

    // 3. Escuta a raiz para capturar qualquer alteração global
    db.ref('/').on('value', (snapshot) => {
      const rootData = snapshot.val();
      if (!rootData) return;
      if (rootData.app_status && typeof onFirebaseAppStatusUpdate === 'function') {
        onFirebaseAppStatusUpdate(rootData.app_status);
      }
    });

    return true;
  } catch (err) {
    console.error("❌ Erro ao inicializar Firebase:", err);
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

// Envia comando para ligar/desligar bomba diretamente no app_status/bomba
function sendPumpCommandToFirebase(floorId, action) {
  if (!isFirebaseActive) {
    console.warn("⚠️ Firebase não está ativo no momento.");
    return;
  }
  const isTurningOn = (action === "ON" || action === true);
  const db = firebase.database();

  db.ref('app_status/bomba').set(isTurningOn)
    .then(() => {
      console.log(`✅ [Firebase SUCESSO] app_status/bomba atualizado para: ${isTurningOn}`);
    })
    .catch(err => {
      console.error("❌ [Firebase ERRO AO LIGAR BOMBA]:", err);
      if (err.message && err.message.toLowerCase().includes('permission_denied')) {
        alert("🚨 Atenção: O Firebase bloqueou o comando de ligar a bomba (Permission Denied). Verifique na aba 'Regras' do Firebase se .write está configurado como true!");
      }
    });

  db.ref('bomba').set(isTurningOn).catch(() => {});
}

// Envia comando para ligar/desligar iluminação no app_status/luz
function sendLightCommandToFirebase(state) {
  if (!isFirebaseActive) return;
  const isTurningOn = Boolean(state);
  const db = firebase.database();

  db.ref('app_status/luz').set(isTurningOn)
    .then(() => {
      console.log(`✅ [Firebase SUCESSO] app_status/luz atualizado para: ${isTurningOn}`);
    })
    .catch(err => {
      console.error("❌ [Firebase ERRO AO LIGAR LUZ]:", err);
      if (err.message && err.message.toLowerCase().includes('permission_denied')) {
        alert("🚨 Atenção: O Firebase bloqueou o comando da iluminação (Permission Denied). Verifique na aba 'Regras' do Firebase se .write está configurado como true!");
      }
    });

  db.ref('luz').set(isTurningOn).catch(() => {});
}

function syncFloorToFirebase(floorId, floorData) {
  // Mantém persistência local sem poluir o Firebase com árvores extras
  if (!isFirebaseActive) return;
}

function saveFirebaseConfigFromUI(configObj) {
  if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
    localStorage.setItem('vertech_firebase_config', JSON.stringify(configObj));
    if (typeof window.location !== 'undefined') {
      window.location.reload();
    }
  }
}
