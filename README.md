# 🌿 Vertech - Estufa Vertical Inteligente

Painel de controle IoT em tempo real para estufas verticais, com integração ao **Firebase Realtime Database** e pronto para deploy na **Vercel**.

---

## 📡 Estrutura de Dados no Firebase

No seu **Firebase Realtime Database**, a árvore JSON é estruturada da seguinte forma:

```json
{
  "greenhouse": {
    "floors": {
      "1": {
        "name": "Andar 1",
        "crop": "Cultivo 1",
        "emoji": "🌱",
        "temp": 24.2,
        "soil": 68,
        "threshold": 50,
        "mode": "auto",
        "pump": false,
        "camera": {
          "image": "data:image/jpeg;base64,...",
          "lastUpdate": 1724520000000
        },
        "lastUpdate": 1724520000000
      },
      "2": {
        "name": "Andar 2",
        "crop": "Cultivo 2",
        "emoji": "🌱",
        "temp": 22.5,
        "soil": 72,
        "threshold": 55,
        "mode": "auto",
        "pump": false,
        "lastUpdate": 1724520000000
      },
      "3": {
        "name": "Andar 3",
        "crop": "Cultivo 3",
        "emoji": "🌱",
        "temp": 23.8,
        "soil": 80,
        "threshold": 60,
        "mode": "auto",
        "pump": false,
        "lastUpdate": 1724520000000
      }
    },
    "commands": {
      "water": {
        "floorId": 1,
        "action": "ON",
        "status": "PENDING",
        "timestamp": 1724520000000
      },
      "camera": {
        "floorId": 1,
        "action": "CAPTURE",
        "status": "PENDING",
        "timestamp": 1724520000000
      }
    }
  }
}
```

---

## 🤖 Como Funciona a Integração ESP32 / ESP32-CAM

### 1. Comandos de Bomba (Ligar / Desligar / Pulso)
* Rota escutada: `/greenhouse/commands/water`
* Ações recebidas:
  * `"ON"`: O ESP32 aciona o relé da bomba e atualiza `/greenhouse/floors/{id}/pump` para `true`.
  * `"OFF"`: O ESP32 desliga o relé da bomba e atualiza `/greenhouse/floors/{id}/pump` para `false`.
  * `"PULSE"`: O ESP32 irriga por 2.5 segundos e desliga automaticamente.

### 2. Vídeo ao Vivo Streaming (ESP32-CAM OV2640)
* O ESP32-CAM inicia um servidor HTTP de **Vídeo MJPEG a 25-30 FPS** na porta 81 (`http://[IP_DO_ESP32]:81/stream`).
* Ao conectar no Wi-Fi, o ESP32 publica sua URL de vídeo diretamente no Firebase (`/greenhouse/camera/streamUrl`).
* O Dashboard Web conecta-se automaticamente ao vídeo. Você também pode definir a URL do vídeo manualmente clicando no botão **"Vídeo ESP32"** na tela.

### 3. Telemetria dos Sensores
* O ESP32 atualiza `temp`, `humidity` e `soil` de cada andar a cada 4 segundos no Firebase.
