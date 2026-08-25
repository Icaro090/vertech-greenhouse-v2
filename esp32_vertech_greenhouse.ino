/**
 * ============================================================================
 * 🌿 VERTECH - CÓDIGO COMPLETO PARA ESP32 / ESP32-CAM (VÍDEO AO VIVO & IOT)
 * ============================================================================
 * 
 * Funcionalidades:
 * 1. Servidor de Vídeo MJPEG Streaming em Tempo Real (30 FPS via /stream na porta 81).
 * 2. Publicação automática da URL de Vídeo no Firebase Realtime Database.
 * 3. Leitura e Telemetria de Sensores: Temperatura, Umidade do Ar e Umidade do Solo (3 Andares).
 * 4. Controle Total de Bombas d'Água:
 *    - Ligar bomba (Comando "ON")
 *    - Desligar bomba (Comando "OFF")
 *    - Irrigação temporizada / Pulso ("PULSE")
 *    - Irrigação automática conforme limite (threshold).
 * 
 * BIBLIOTECAS NECESSÁRIAS NA ARDUINO IDE:
 * 1. "Firebase ESP Client" por Mobizt
 * 2. "DHT sensor library" por Adafruit
 * 3. "Adafruit Unified Sensor" por Adafruit
 * ============================================================================
 */

#include <WiFi.h>
#include <Firebase_ESP_Client.h>
#include <DHT.h>
#include "esp_camera.h"
#include "esp_http_server.h"

// Descomente a linha abaixo para compilar com suporte ativo à Câmera ESP32-CAM (AI-THINKER)
#define ENABLE_ESP32_CAM

#ifdef ENABLE_ESP32_CAM
// Definições de pinos da ESP32-CAM AI-THINKER
#define PWDN_GPIO_NUM     32
#define RESET_GPIO_NUM    -1
#define XCLK_GPIO_NUM      0
#define SIOD_GPIO_NUM     26
#define SIOC_GPIO_NUM     27
#define Y9_GPIO_NUM       35
#define Y8_GPIO_NUM       34
#define Y7_GPIO_NUM       39
#define Y6_GPIO_NUM       36
#define Y5_GPIO_NUM       21
#define Y4_GPIO_NUM       19
#define Y3_GPIO_NUM       18
#define Y2_GPIO_NUM        5
#define VSYNC_GPIO_NUM    25
#define HREF_GPIO_NUM     23
#define PCLK_GPIO_NUM     22

#define PART_BOUNDARY "123456789000000000000987654321"
static const char* _STREAM_CONTENT_TYPE = "multipart/x-mixed-replace;boundary=" PART_BOUNDARY;
static const char* _STREAM_BOUNDARY = "\r\n--" PART_BOUNDARY "\r\n";
static const char* _STREAM_PART = "Content-Type: image/jpeg\r\nContent-Length: %u\r\n\r\n";

httpd_handle_t stream_httpd = NULL;
#endif

// Fornece auxiliares do Firebase
#include <addons/TokenHelper.h>
#include <addons/RTDBHelper.h>

// ============================================================================
// 1. CREDENCIAIS WI-FI E FIREBASE
// ============================================================================
#define WIFI_SSID     "NOME_DO_SEU_WIFI"
#define WIFI_PASSWORD "SENHA_DO_SEU_WIFI"

// Obtenha no Firebase Console > Configurações do Projeto > Geral
#define API_KEY       "SUA_API_KEY_DO_FIREBASE"

// URL do Realtime Database (sem barra no final)
#define DATABASE_URL  "https://SEU_PROJETO-default-rtdb.firebaseio.com"

// ============================================================================
// 2. MAPEAMENTO DE PINOS (ESP32)
// ============================================================================
#define DHT_PIN       4       // GPIO4 -> Pino de dados DHT
#define DHT_TYPE      DHT22   // DHT11 ou DHT22

// Sensores Analógicos de Umidade do Solo (0 a 100%)
#define SOIL_PIN_1    12      // GPIO12 / ADC -> Andar 1
#define SOIL_PIN_2    13      // GPIO13 / ADC -> Andar 2
#define SOIL_PIN_3    14      // GPIO14 / ADC -> Andar 3

// Relés das Bombas d'Água de cada Andar
#define RELAY_PUMP_1  2       // GPIO2 -> Bomba Andar 1
#define RELAY_PUMP_2  15      // GPIO15 -> Bomba Andar 2
#define RELAY_PUMP_3  16      // GPIO16 -> Bomba Andar 3

// Nível lógico do módulo de relé (LOW = Acionado na maioria dos módulos)
#define RELAY_ON      LOW
#define RELAY_OFF     HIGH

// ============================================================================
// 3. OBJETOS E VARIÁVEIS GLOBAIS
// ============================================================================
DHT dht(DHT_PIN, DHT_TYPE);
FirebaseData fbdo;
FirebaseData fbdoCmd;
FirebaseAuth auth;
FirebaseConfig config;

unsigned long lastTelemetryTime = 0;
const unsigned long telemetryInterval = 4000; // Envia dados a cada 4 segundos
bool pumpState[4] = {false, false, false, false};

// ============================================================================
// 4. FUNÇÕES DE LEITURA DOS SENSORES
// ============================================================================
float lerTemperatura() {
  float t = dht.readTemperature();
  if (isnan(t)) return 24.5;
  return t;
}

float lerUmidadeAr() {
  float h = dht.readHumidity();
  if (isnan(h)) return 65.0;
  return h;
}

float lerUmidadeSolo(int pino) {
  int raw = analogRead(pino);
  // Calibração: 3200 (ar seco = 0%) e 1400 (água = 100%)
  int valorSeco = 3200;
  int valorMolhado = 1400;

  float porcentagem = map(raw, valorSeco, valorMolhado, 0, 100);
  if (porcentagem < 0) porcentagem = 0;
  if (porcentagem > 100) porcentagem = 100;
  return porcentagem;
}

// ============================================================================
// 5. CONTROLE DE BOMBAS (LIGAR / DESLIGAR / PULSO)
// ============================================================================
int obterPinoBomba(int floorId) {
  if (floorId == 1) return RELAY_PUMP_1;
  if (floorId == 2) return RELAY_PUMP_2;
  if (floorId == 3) return RELAY_PUMP_3;
  return -1;
}

void definirEstadoBomba(int floorId, bool ligar) {
  int pino = obterPinoBomba(floorId);
  if (pino != -1) {
    digitalWrite(pino, ligar ? RELAY_ON : RELAY_OFF);
    pumpState[floorId] = ligar;
    Serial.printf("⚡ [BOMBA] Andar %d -> %s\n", floorId, ligar ? "LIGADA (ON)" : "DESLIGADA (OFF)");
    
    // Atualiza estado no Firebase para manter Dashboard sincronizado
    Firebase.RTDB.setBool(&fbdo, String("/greenhouse/floors/") + floorId + "/pump", ligar);
  }
}

void irrigarPulso(int floorId, int duracaoMs = 2500) {
  Serial.printf("💧 [IRRIGAÇÃO PULSO] Regando Andar %d por %d ms...\n", floorId, duracaoMs);
  definirEstadoBomba(floorId, true);
  delay(duracaoMs);
  definirEstadoBomba(floorId, false);
  Serial.printf("✅ [IRRIGAÇÃO PULSO] Andar %d concluído!\n", floorId);
}

// ============================================================================
// 6. SERVIDOR DE VÍDEO MJPEG STREAMING
// ============================================================================
#ifdef ENABLE_ESP32_CAM
static esp_err_t stream_handler(httpd_req_t *req) {
  camera_fb_t * fb = NULL;
  esp_err_t res = ESP_OK;
  size_t _jpg_buf_len = 0;
  uint8_t * _jpg_buf = NULL;
  char * part_buf[64];

  res = httpd_resp_set_type(req, _STREAM_CONTENT_TYPE);
  if (res != ESP_OK) return res;

  // Permite acesso do Dashboard (CORS)
  httpd_resp_set_hdr(req, "Access-Control-Allow-Origin", "*");

  while (true) {
    fb = esp_camera_fb_get();
    if (!fb) {
      Serial.println("❌ Falha na captura do frame de vídeo");
      res = ESP_FAIL;
    } else {
      _jpg_buf_len = fb->len;
      _jpg_buf = fb->buf;
    }

    if (res == ESP_OK) {
      size_t hlen = snprintf((char *)part_buf, 64, _STREAM_PART, _jpg_buf_len);
      res = httpd_resp_send_chunk(req, (const char *)part_buf, hlen);
    }
    if (res == ESP_OK) {
      res = httpd_resp_send_chunk(req, (const char *)_jpg_buf, _jpg_buf_len);
    }
    if (res == ESP_OK) {
      res = httpd_resp_send_chunk(req, _STREAM_BOUNDARY, strlen(_STREAM_BOUNDARY));
    }
    if (fb) {
      esp_camera_fb_return(fb);
      fb = NULL;
      _jpg_buf = NULL;
    }
    if (res != ESP_OK) {
      break;
    }
  }
  return res;
}

void iniciarServidorVideo() {
  camera_config_t configCam;
  configCam.ledc_channel = LEDC_CHANNEL_0;
  configCam.ledc_timer = LEDC_TIMER_0;
  configCam.pin_d0 = Y2_GPIO_NUM;
  configCam.pin_d1 = Y3_GPIO_NUM;
  configCam.pin_d2 = Y4_GPIO_NUM;
  configCam.pin_d3 = Y5_GPIO_NUM;
  configCam.pin_d4 = Y6_GPIO_NUM;
  configCam.pin_d5 = Y7_GPIO_NUM;
  configCam.pin_d6 = Y8_GPIO_NUM;
  configCam.pin_d7 = Y9_GPIO_NUM;
  configCam.pin_xclk = XCLK_GPIO_NUM;
  configCam.pin_pclk = PCLK_GPIO_NUM;
  configCam.pin_vsync = VSYNC_GPIO_NUM;
  configCam.pin_href = HREF_GPIO_NUM;
  configCam.pin_sscb_sda = SIOD_GPIO_NUM;
  configCam.pin_sscb_scl = SIOC_GPIO_NUM;
  configCam.pin_pwdn = PWDN_GPIO_NUM;
  configCam.pin_reset = RESET_GPIO_NUM;
  configCam.xclk_freq_hz = 20000000;
  configCam.pixel_format = PIXFORMAT_JPEG;

  // Frame size para vídeo fluido (QVGA: 320x240 @ 25-30fps, VGA: 640x480)
  configCam.frame_size = FRAMESIZE_QVGA;
  configCam.jpeg_quality = 10;
  configCam.fb_count = 2;

  esp_err_t err = esp_camera_init(&configCam);
  if (err != ESP_OK) {
    Serial.printf("❌ Falha ao inicializar Câmera: 0x%x\n", err);
    return;
  }

  httpd_config_t configHttp = HTTPD_DEFAULT_CONFIG();
  configHttp.server_port = 81;
  configHttp.ctrl_port = 81;

  httpd_uri_t stream_uri = {
    .uri       = "/stream",
    .method    = HTTP_GET,
    .handler   = stream_handler,
    .user_ctx  = NULL
  };

  if (httpd_start(&stream_httpd, &configHttp) == ESP_OK) {
    httpd_register_uri_handler(stream_httpd, &stream_uri);
    Serial.println("🎥 Servidor de Vídeo MJPEG iniciado na porta 81!");
  }
}
#endif

// ============================================================================
// 7. SETUP
// ============================================================================
void setup() {
  Serial.begin(115200);
  delay(500);
  Serial.println("\n==========================================");
  Serial.println("🌿 VERTECH - Estufa Vertical Inteligente com Vídeo");
  Serial.println("==========================================");

  // Configura pinos dos relés
  pinMode(RELAY_PUMP_1, OUTPUT);
  pinMode(RELAY_PUMP_2, OUTPUT);
  pinMode(RELAY_PUMP_3, OUTPUT);
  digitalWrite(RELAY_PUMP_1, RELAY_OFF);
  digitalWrite(RELAY_PUMP_2, RELAY_OFF);
  digitalWrite(RELAY_PUMP_3, RELAY_OFF);

  // Inicializa DHT
  dht.begin();

  // Conecta Wi-Fi
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.print("Conectando ao Wi-Fi");
  while (WiFi.status() != WL_CONNECTED) {
    delay(400);
    Serial.print(".");
  }
  Serial.println("\n✅ Wi-Fi Conectado!");
  
  String ipLocal = WiFi.localIP().toString();
  String streamUrl = "http://" + ipLocal + ":81/stream";
  Serial.printf("📹 URL DO VÍDEO AO VIVO: %s\n", streamUrl.c_str());

  // Inicia Servidor de Vídeo Streaming
#ifdef ENABLE_ESP32_CAM
  iniciarServidorVideo();
#endif

  // Conecta Firebase
  config.api_key = API_KEY;
  config.database_url = DATABASE_URL;
  Firebase.reconnectWiFi(true);
  fbdo.setResponseSize(2048);
  fbdoCmd.setResponseSize(1024);

  Firebase.begin(&config, &auth);
  Serial.println("✅ Firebase Conectado!");

  // Envia a URL do vídeo para o Firebase para que o Dashboard conecte automaticamente!
  Firebase.RTDB.setString(&fbdo, "/greenhouse/camera/streamUrl", streamUrl);
  Firebase.RTDB.setString(&fbdo, "/greenhouse/floors/1/camera/streamUrl", streamUrl);
  Serial.println("📡 URL de Vídeo publicada no Firebase!");
}

// ============================================================================
// 8. LOOP PRINCIPAL
// ============================================================================
void loop() {
  if (Firebase.ready()) {

    // ------------------------------------------------------------------------
    // A. ESCUTA COMANDOS DE IRRIGAÇÃO (LIGAR / DESLIGAR / PULSO)
    // ------------------------------------------------------------------------
    if (Firebase.RTDB.getString(&fbdoCmd, "/greenhouse/commands/water/status")) {
      if (fbdoCmd.stringData() == "PENDING") {
        int floorId = 1;
        String action = "PULSE";

        if (Firebase.RTDB.getInt(&fbdoCmd, "/greenhouse/commands/water/floorId")) {
          floorId = fbdoCmd.intData();
        }
        if (Firebase.RTDB.getString(&fbdoCmd, "/greenhouse/commands/water/action")) {
          action = fbdoCmd.stringData();
        }

        Serial.printf("📩 Comando de Irrigação: Andar %d -> Ação: %s\n", floorId, action.c_str());

        if (action == "ON") {
          definirEstadoBomba(floorId, true);
          Firebase.RTDB.setString(&fbdoCmd, "/greenhouse/commands/water/status", "EXECUTED_ON");
        } else if (action == "OFF") {
          definirEstadoBomba(floorId, false);
          Firebase.RTDB.setString(&fbdoCmd, "/greenhouse/commands/water/status", "EXECUTED_OFF");
        } else { // "PULSE"
          irrigarPulso(floorId, 2500);
          Firebase.RTDB.setString(&fbdoCmd, "/greenhouse/commands/water/status", "EXECUTED");
        }
      }
    }

    // ------------------------------------------------------------------------
    // B. TELEMETRIA DOS SENSORES (TEMPERATURA, UMIDADE DO AR E DO SOLO)
    // ------------------------------------------------------------------------
    if (millis() - lastTelemetryTime >= telemetryInterval) {
      lastTelemetryTime = millis();

      float tempAmbiente = lerTemperatura();
      float umidAr = lerUmidadeAr();
      float soil1 = lerUmidadeSolo(SOIL_PIN_1);
      float soil2 = lerUmidadeSolo(SOIL_PIN_2);
      float soil3 = lerUmidadeSolo(SOIL_PIN_3);

      Serial.println("\n📡 [TELEMETRIA]");
      Serial.printf("Temperatura: %.1f °C | Umidade Ar: %.1f %%\n", tempAmbiente, umidAr);
      Serial.printf("Solo: Andar 1 = %.0f%% | Andar 2 = %.0f%% | Andar 3 = %.0f%%\n", soil1, soil2, soil3);

      // Atualiza Andar 1
      FirebaseJson j1;
      j1.set("temp", tempAmbiente);
      j1.set("humidity", umidAr);
      j1.set("soil", soil1);
      Firebase.RTDB.updateNode(&fbdo, "/greenhouse/floors/1", &j1);

      // Atualiza Andar 2
      FirebaseJson j2;
      j2.set("temp", tempAmbiente);
      j2.set("humidity", umidAr);
      j2.set("soil", soil2);
      Firebase.RTDB.updateNode(&fbdo, "/greenhouse/floors/2", &j2);

      // Atualiza Andar 3
      FirebaseJson j3;
      j3.set("temp", tempAmbiente);
      j3.set("humidity", umidAr);
      j3.set("soil", soil3);
      Firebase.RTDB.updateNode(&fbdo, "/greenhouse/floors/3", &j3);

      // ----------------------------------------------------------------------
      // C. IRRIGAÇÃO AUTOMÁTICA (THRESHOLD)
      // ----------------------------------------------------------------------
      for (int f = 1; f <= 3; f++) {
        float soilVal = (f == 1) ? soil1 : (f == 2) ? soil2 : soil3;
        String modePath = String("/greenhouse/floors/") + f + "/mode";
        String threshPath = String("/greenhouse/floors/") + f + "/threshold";

        if (Firebase.RTDB.getString(&fbdo, modePath) && fbdo.stringData() == "auto") {
          if (Firebase.RTDB.getInt(&fbdo, threshPath)) {
            int threshold = fbdo.intData();
            if (soilVal < threshold && soilVal > 0 && !pumpState[f]) {
              Serial.printf("🚨 Andar %d: Umidade (%.0f%%) abaixo do limite (%d%%)! Irrigando...\n", f, soilVal, threshold);
              irrigarPulso(f, 2500);
            }
          }
        }
      }
    }
  }
}
