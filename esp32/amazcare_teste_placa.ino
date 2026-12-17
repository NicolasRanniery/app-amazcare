/*
 * AMAZCARE — Sketch de Teste de Conexao (Apenas Placa ESP32, sem circuitos externos)
 *
 * Como usar:
 * 1. Instale o suporte a placas ESP32 na Arduino IDE (Board Manager -> esp32 by Espressif).
 *    Nao precisa instalar nenhuma biblioteca externa!
 * 2. Preencha WIFI_SSID e WIFI_PASS abaixo com a mesma rede Wi-Fi do seu celular/PC.
 * 3. Faca o upload para a placa ESP32 e abra o Monitor Serial em 115200 baud.
 * 4. Copie o IP exibido (ex: http://192.168.1.50) ou use http://amazcare.local.
 * 5. No app AMAZCARE: va em Ajustes -> Conexao com a Caixa -> selecione "ESP32 Real (Wi-Fi)",
 *    digite o IP e toque em "Conectar e Testar (Ping)".
 *
 * O que da para testar apenas com a placa:
 * - App -> ESP32: "Testar Gaveta" ou disparar alarme faz o LED azul da placa (GPIO 2)
 *   acender/piscar e imprime todos os comandos JSON no Monitor Serial.
 * - ESP32 -> App: Apertar o botao fisico BOOT (GPIO 0) da placa abre/fecha a Gaveta 1
 *   e atualiza o mapa 2x3 no aplicativo em ~2 segundos!
 * - Pelo Monitor Serial: digite 1..6 (e Enter) para abrir/fechar qualquer gaveta 1..6!
 */

#include <WiFi.h>
#include <WebServer.h>
#include <ESPmDNS.h>

// ==========================================
// CONFIGURE SUA REDE WI-FI AQUI:
const char* WIFI_SSID = "SUA_REDE_WIFI";
const char* WIFI_PASS = "SUA_SENHA_WIFI";
// ==========================================

#ifndef LED_BUILTIN
#define LED_BUILTIN 2
#endif

#define BOOT_BUTTON_PIN 0

WebServer server(80);

bool drawerOpen[7] = {false, false, false, false, false, false, false}; // indices 1..6
String drawerLed[7] = {"off", "off", "off", "off", "off", "off", "off"};
bool buzzerOn = false;
String lastSyncAt = "";

// Controle do botao fisico BOOT (GPIO 0) com debounce
int lastButtonState = HIGH;
unsigned long lastDebounceTime = 0;
const unsigned long DEBOUNCE_MS = 50;

// Controle visual do LED integrado (GPIO 2)
unsigned long testLedUntilMs = 0;
unsigned long lastBlinkToggleMs = 0;
unsigned long lastStatusPrintMs = 0;
bool blinkPhase = false;

void printBoardSummary() {
  Serial.println("\n--- STATUS ATUAL DO ESP32 ---");
  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf("Wi-Fi: CONECTADO (%s) | RSSI: %d dBm\n", WIFI_SSID, WiFi.RSSI());
    Serial.print("IP do ESP32: http://");
    Serial.println(WiFi.localIP());
    Serial.println("mDNS: http://amazcare.local");
  } else {
    Serial.printf("Wi-Fi: DESCONECTADO (tentando rede '%s', status=%d)\n", WIFI_SSID, (int)WiFi.status());
    Serial.println("Verifique se o nome/senha estao certos e se a rede e 2.4 GHz.");
  }
  Serial.printf("Gaveta 1: %s | Comandos: digite 1..6 (abrir/fechar gaveta) ou 's' (ver status)\n",
                drawerOpen[1] ? "ABERTA" : "FECHADA");
  Serial.println("-----------------------------");
}

void sendCorsHeaders() {
  server.sendHeader("Access-Control-Allow-Origin", "*");
  server.sendHeader("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS");
  server.sendHeader("Access-Control-Allow-Headers", "Content-Type");
}

void handleOptions() {
  sendCorsHeaders();
  server.send(204, "text/plain", "");
}

String buildStatusJson() {
  String json = "{";
  json += "\"online\":true,";
  json += "\"rtc\":{\"datetime\":\"2026-12-15T13:00:00-03:00\",\"synced\":true},";
  json += "\"wifi\":{\"ssid\":\"" + String(WIFI_SSID) + "\",\"rssi\":" + String(WiFi.RSSI()) + "},";
  json += "\"drawers\":[";
  for (int i = 1; i <= 6; i++) {
    json += "{\"id\":" + String(i) + ",\"open\":" + (drawerOpen[i] ? "true" : "false") + ",\"led\":\"" + drawerLed[i] + "\"}";
    if (i < 6) json += ",";
  }
  json += "],";
  json += "\"buzzer\":" + String(buzzerOn ? "true" : "false");
  if (lastSyncAt.length() > 0) {
    json += ",\"lastSyncAt\":\"" + lastSyncAt + "\"";
  }
  json += "}";
  return json;
}

void handleGetStatus() {
  sendCorsHeaders();
  server.send(200, "application/json", buildStatusJson());
}

void handlePutSchedule() {
  sendCorsHeaders();
  String body = server.arg("plain");
  Serial.println("\n[APP -> ESP32] PUT /schedule recebido:");
  Serial.println(body);

  // Pisca rapido o LED da placa para confirmar sincronizacao
  testLedUntilMs = millis() + 600;
  server.send(200, "application/json", "{\"ok\":true,\"ack\":\"schedule_saved\"}");
}

void handlePostCmd() {
  sendCorsHeaders();
  String body = server.arg("plain");
  Serial.println("\n[APP -> ESP32] POST /cmd recebido:");
  Serial.println(body);

  if (body.indexOf("\"teste\"") >= 0) {
    int gIdx = body.indexOf("\"gaveta\":");
    int gaveta = (gIdx >= 0) ? body.substring(gIdx + 9).toInt() : 1;
    Serial.printf(">>> TESTE VISUAL/SONORO NA GAVETA %d (LED aceso por 1.5s)\n", gaveta);
    testLedUntilMs = millis() + 1500;
  } else if (body.indexOf("\"sync\"") >= 0) {
    Serial.println(">>> SYNC de estado completo recebido do App!");
    for (int i = 1; i <= 6; i++) drawerLed[i] = "off";
    if (body.indexOf("fast_blink") >= 0) {
      buzzerOn = true;
      for (int i = 1; i <= 6; i++) drawerLed[i] = "fast_blink";
    } else if (body.indexOf("blink") >= 0) {
      for (int i = 1; i <= 6; i++) drawerLed[i] = "blink";
    } else {
      buzzerOn = false;
    }
  } else if (body.indexOf("\"buzzer\"") >= 0) {
    buzzerOn = body.indexOf("\"off\"") < 0;
    if (body.indexOf("beep") >= 0) {
      testLedUntilMs = millis() + 500;
    }
  }

  server.send(200, "application/json", "{\"ok\":true,\"ack\":\"cmd_ok\"}");
}

void handlePostAlarm() {
  sendCorsHeaders();
  String body = server.arg("plain");
  Serial.println("\n[APP -> ESP32] POST /alarm recebido:");
  Serial.println(body);

  if (body.indexOf("\"start\"") >= 0) {
    buzzerOn = true;
    for (int i = 1; i <= 6; i++) {
      if (body.indexOf(String(i)) >= 0) {
        drawerLed[i] = "blink";
      }
    }
    Serial.println(">>> ALARME LIGADO (LED piscando)");
  } else if (body.indexOf("\"stop\"") >= 0) {
    buzzerOn = false;
    for (int i = 1; i <= 6; i++) {
      drawerLed[i] = "off";
    }
    Serial.println(">>> ALARME DESLIGADO");
  }

  server.send(200, "application/json", "{\"ok\":true,\"ack\":\"alarm_ok\"}");
}

void handleDrawerAction(int drawerId, bool openState) {
  sendCorsHeaders();
  if (drawerId >= 1 && drawerId <= 6) {
    drawerOpen[drawerId] = openState;
    if (openState && drawerLed[drawerId] == "blink") {
      drawerLed[drawerId] = "on";
      buzzerOn = false;
    } else if (!openState) {
      drawerLed[drawerId] = "off";
    }
    Serial.printf("\n[APP -> ESP32] Gaveta %d -> %s\n", drawerId, openState ? "ABERTA" : "FECHADA");
  }
  server.send(200, "application/json", "{\"ok\":true}");
}

void handleNotFound() {
  if (server.method() == HTTP_OPTIONS) {
    handleOptions();
    return;
  }

  String uri = server.uri();
  // Trata rotas dinamicas /drawer/{1..6}/open e /drawer/{1..6}/close
  if (uri.startsWith("/drawer/") && server.method() == HTTP_POST) {
    int id = uri.substring(8, 9).toInt();
    if (uri.endsWith("/open")) {
      handleDrawerAction(id, true);
      return;
    } else if (uri.endsWith("/close")) {
      handleDrawerAction(id, false);
      return;
    }
  }

  sendCorsHeaders();
  server.send(404, "application/json", "{\"error\":\"not_found\"}");
}

void updateOnboardLed() {
  unsigned long now = millis();

  if (now < testLedUntilMs) {
    digitalWrite(LED_BUILTIN, HIGH);
    return;
  }

  bool anyFastBlink = false;
  bool anyBlink = false;
  bool anySolid = false;

  for (int i = 1; i <= 6; i++) {
    if (drawerLed[i] == "fast_blink") anyFastBlink = true;
    else if (drawerLed[i] == "blink") anyBlink = true;
    else if (drawerLed[i] == "on") anySolid = true;
  }

  if (anyFastBlink || anyBlink) {
    unsigned long interval = anyFastBlink ? 120 : 400;
    if (now - lastBlinkToggleMs >= interval) {
      lastBlinkToggleMs = now;
      blinkPhase = !blinkPhase;
    }
    digitalWrite(LED_BUILTIN, blinkPhase ? HIGH : LOW);
  } else if (anySolid) {
    digitalWrite(LED_BUILTIN, HIGH);
  } else {
    digitalWrite(LED_BUILTIN, LOW);
  }
}

void checkPhysicalBootButton() {
  int reading = digitalRead(BOOT_BUTTON_PIN);
  if (reading != lastButtonState) {
    lastDebounceTime = millis();
  }

  if ((millis() - lastDebounceTime) > DEBOUNCE_MS) {
    static int stableState = HIGH;
    if (reading != stableState) {
      stableState = reading;
      if (stableState == LOW) {
        // Alterna Gaveta 1 ao pressionar o botao BOOT da placa
        drawerOpen[1] = !drawerOpen[1];
        if (drawerOpen[1] && drawerLed[1] == "blink") {
          drawerLed[1] = "on";
          buzzerOn = false;
        } else if (!drawerOpen[1]) {
          drawerLed[1] = "off";
        }
        Serial.printf("\n[BOTAO BOOT] Gaveta 1 agora esta: %s\n",
                      drawerOpen[1] ? "ABERTA (sensor=1)" : "FECHADA (sensor=0)");
      }
    }
  }
  lastButtonState = reading;
}

void checkSerialSimulator() {
  while (Serial.available()) {
    char c = Serial.read();
    if (c >= '1' && c <= '6') {
      int d = c - '0';
      drawerOpen[d] = !drawerOpen[d];
      if (drawerOpen[d] && drawerLed[d] == "blink") {
        drawerLed[d] = "on";
        buzzerOn = false;
      } else if (!drawerOpen[d]) {
        drawerLed[d] = "off";
      }
      Serial.printf("\n[SERIAL] Gaveta %d alternada para: %s\n",
                    d, drawerOpen[d] ? "ABERTA" : "FECHADA");
    } else if (c == 's' || c == 'S' || c == '?') {
      printBoardSummary();
    }
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(LED_BUILTIN, OUTPUT);
  pinMode(BOOT_BUTTON_PIN, INPUT_PULLUP);
  digitalWrite(LED_BUILTIN, LOW);

  delay(1500);
  Serial.println("\n========================================");
  Serial.println("AMAZCARE - Teste de Conexao ESP32");
  Serial.println("========================================");

  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  Serial.printf("Conectando ao Wi-Fi '%s'", WIFI_SSID);

  unsigned long wifiStart = millis();
  while (WiFi.status() != WL_CONNECTED && (millis() - wifiStart) < 15000) {
    delay(400);
    Serial.print(".");
    digitalWrite(LED_BUILTIN, !digitalRead(LED_BUILTIN));
  }
  digitalWrite(LED_BUILTIN, LOW);

  if (WiFi.status() == WL_CONNECTED) {
    Serial.println("\nWi-Fi conectado!");
    if (MDNS.begin("amazcare")) {
      Serial.println("mDNS ativo: http://amazcare.local");
    }
  } else {
    Serial.println("\n[AVISO] Ainda nao conectou ao Wi-Fi em 15s (continuara tentando em segundo plano).");
  }

  server.on("/status", HTTP_GET, handleGetStatus);
  server.on("/status", HTTP_OPTIONS, handleOptions);
  server.on("/schedule", HTTP_PUT, handlePutSchedule);
  server.on("/schedule", HTTP_OPTIONS, handleOptions);
  server.on("/cmd", HTTP_POST, handlePostCmd);
  server.on("/cmd", HTTP_OPTIONS, handleOptions);
  server.on("/alarm", HTTP_POST, handlePostAlarm);
  server.on("/alarm", HTTP_OPTIONS, handleOptions);
  server.onNotFound(handleNotFound);

  server.begin();
  Serial.println("Servidor HTTP iniciado na porta 80.");
  printBoardSummary();
}

void loop() {
  server.handleClient();
  checkPhysicalBootButton();
  checkSerialSimulator();
  updateOnboardLed();

  // Reimprime o status a cada 5s para que apareca mesmo se o Monitor Serial for aberto depois
  if (millis() - lastStatusPrintMs >= 5000) {
    lastStatusPrintMs = millis();
    printBoardSummary();
  }
}
