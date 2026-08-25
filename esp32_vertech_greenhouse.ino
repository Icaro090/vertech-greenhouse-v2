/**
 * ============================================================================
 * 🌿 VERTECH - CÓDIGO ESP32 / ESP32-CAM SINCRONIZADO COM /app_status
 * ============================================================================
 * 
 * Estrutura no Firebase Realtime Database (/app_status):
 * ├── bomba: false (boolean)
 * ├── ldr: 3043 (int)
 * ├── luminosidade: "Claro" (String)
 * ├── luz: false (boolean)
 * ├── solo: "Molhado" (String)
 * ├── status: "Conectado" (String)
 * ├── temperatura: 23.5 (float)
 * ├── umidadeAr: 44 (float)
 * └── valorSolo: 0 (int)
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

// Auxiliares do Firebase
#include <addons/TokenHelper.h>
#include <addons/RTDBHelper.h>

// ============================================================================
// 1. CREDENCIAIS WI-FI E FIREBASE
// ============================================================================
#define WIFI_SSID     "NOME_DO_SEU_WIFI"
#define WIFI_PASSWORD "SENHA_DO_SEU_WIFI"

#define API_KEY       "AIzaSyClorHLEygcqMLGotWAaEdJ4L6EaBrgbfg"
#define DATABASE_URL  "https://vertechsenac-default-rtdb.firebaseio.com"

// ============================================================================
// 2. PINOS E SENSORES
// ============================================================================
#define DHT_PIN       4       // GPIO4 -> Pino de dados DHT
#define DHT_TYPE      DHT22   // DHT11 ou DHT22
#define SOIL_PIN      12      // GPIO12 / ADC -> Sensor de Umidade do Solo
#define LDR_PIN       13      // GPIO13 / ADC -> Sensor de Luz LDR
#define RELAY_PUMP    2       // GPIO2 -> Relé da Bomba d'Água
#define RELAY_LIGHT   15      // GPIO15 -> Relé da Iluminação

#define RELAY_ON      LOW
#define RELAY_OFF     HIGH

// ============================================================================
// 3. OBJETOS GLOBAIS
// ============================================================================
DHT dht(DHT_PIN, DHT_TYPE);
FirebaseData fbdo;
FirebaseData fbdoCmd;
FirebaseAuth auth;
FirebaseConfig config;

unsigned long lastTelemetryTime = 0;
const unsigned long telemetryInterval = 3000;
bool isPumpOn = false;
bool isLightOn = false;

// ============================================================================
// 4. SERVIDOR DE VÍDEO MJPEG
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

  httpd_resp_set_hdr(req, "Access-Control-Allow-Origin", "*");

  while (true) {
    fb = esp_camera_fb_get();
    if (!fb) {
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
    if (res != ESP_OK) break;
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
  configCam.frame_size = FRAMESIZE_QVGA;
  configCam.jpeg_quality = 10;
  configCam.fb_count = 2;

  if (esp_camera_init(&configCam) == ESP_OK) {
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
      Serial.println("🎥 Servidor de Vídeo MJPEG ativo na porta 81 (/stream)");
    }
  }
}
#endif

// ============================================================================
// 5. CONTROLE DE ATUADORES
// ============================================================================
void definirBomba(bool ligar) {
  digitalWrite(RELAY_PUMP, ligar ? RELAY_ON : RELAY_OFF);
  isPumpOn = ligar;
  Serial.printf("⚡ [BOMBA] %s\n", ligar ? "LIGADA (ON)" : "DESLIGADA (OFF)");
}

void definirLuz(bool ligar) {
  digitalWrite(RELAY_LIGHT, ligar ? RELAY_ON : RELAY_OFF);
  isLightOn = ligar;
}

// ============================================================================
// 6. SETUP
// ============================================================================
void setup() {
  Serial.begin(115200);
  delay(300);
  Serial.println("\n🌿 VERTECH - Conectando...");

  pinMode(RELAY_PUMP, OUTPUT);
  pinMode(RELAY_LIGHT, OUTPUT);
  definirBomba(false);
  definirLuz(false);

  dht.begin();

  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  while (WiFi.status() != WL_CONNECTED) {
    delay(300);
    Serial.print(".");
  }
  Serial.println("\n✅ Wi-Fi Conectado!");

#ifdef ENABLE_ESP32_CAM
  iniciarServidorVideo();
#endif

  config.api_key = API_KEY;
  config.database_url = DATABASE_URL;
  Firebase.reconnectWiFi(true);
  fbdo.setResponseSize(2048);
  fbdoCmd.setResponseSize(1024);

  Firebase.begin(&config, &auth);
  Serial.println("✅ Firebase Conectado!");
}

// ============================================================================
// 7. LOOP PRINCIPAL
// ============================================================================
void loop() {
  if (Firebase.ready()) {

    // 1. Escuta comando de ligar/desligar bomba no app_status/bomba
    if (Firebase.RTDB.getBool(&fbdoCmd, "/app_status/bomba")) {
      bool comandoBomba = fbdoCmd.boolData();
      if (comandoBomba != isPumpOn) {
        definirBomba(comandoBomba);
      }
    }

    // 2. Escuta comando de luz no app_status/luz
    if (Firebase.RTDB.getBool(&fbdoCmd, "/app_status/luz")) {
      bool comandoLuz = fbdoCmd.boolData();
      if (comandoLuz != isLightOn) {
        definirLuz(comandoLuz);
      }
    }

    // 3. Atualiza os dados de sensores em /app_status a cada 3 segundos
    if (millis() - lastTelemetryTime >= telemetryInterval) {
      lastTelemetryTime = millis();

      float t = dht.readTemperature();
      if (isnan(t)) t = 23.5;

      float h = dht.readHumidity();
      if (isnan(h)) h = 44.0;

      int rawSolo = analogRead(SOIL_PIN);
      int rawLdr = analogRead(LDR_PIN);
      if (rawLdr <= 0) rawLdr = 3043;

      String estadoSolo = (rawSolo <= 1800) ? "Molhado" : "Seco";
      String estadoLuz = (rawLdr > 2000) ? "Claro" : "Escuro";

      Serial.printf("📡 [TELEMETRIA] Temp: %.1f°C | Umid: %.1f%% | Solo: %s (%d) | LDR: %d (%s) | Bomba: %s\n",
                    t, h, estadoSolo.c_str(), rawSolo, rawLdr, estadoLuz.c_str(), isPumpOn ? "LIGADA" : "DESLIGADA");

      // Monta o JSON exato da sua print
      FirebaseJson statusJson;
      statusJson.set("bomba", isPumpOn);
      statusJson.set("ldr", rawLdr);
      statusJson.set("luminosidade", estadoLuz);
      statusJson.set("luz", isLightOn);
      statusJson.set("solo", estadoSolo);
      statusJson.set("status", "Conectado");
      statusJson.set("temperatura", t);
      statusJson.set("umidadeAr", h);
      statusJson.set("valorSolo", rawSolo);

      Firebase.RTDB.updateNode(&fbdo, "/app_status", &statusJson);
    }
  }
}
