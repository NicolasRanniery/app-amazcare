/*
 * AMAZCARE — Firmware do Gaveteiro Inteligente (ESP32 + Circuito Físico)
 *
 * Bibliotecas necessárias: APENAS nativas do core ESP32 (WiFi, WebServer, ESPmDNS, Preferences).
 * Não é necessário instalar bibliotecas externas.
 *
 * ============================================================================
 * ATENÇÃO SOBRE A PINAGEM (esp32/pinos_esp32.txt):
 * No arquivo pinos_esp32.txt estavam listados D34 -> LED 6 e D35 -> BUZZER.
 * No hardware do ESP32 (WROOM-32), os pinos GPIO 34, 35, 36 e 39 são
 * SOMENTE ENTRADA (Input-Only): eles NÃO possuem circuito de saída e NÃO
 * conseguem acender LED nem acionar Buzzer.
 *
 * Por isso, neste firmware:
 *   - LEDs 1..5 mantidos em: D23, D22, D21, D19, D18
 *   - LED 6 movido de D34 para: D5   (altere LED_6_PIN abaixo se escolher outro)
 *   - BUZZER movido de D35 para: D4  (altere BUZZER_PIN abaixo se escolher outro)
 *   - SENSORES 1..6 mantidos em: D32, D33, D25, D26, D27, D12
 *     (Dica: no D12, ligue a chave entre D12 e GND; nunca ligue pull-up para 3.3V,
 *      pois D12 é strapping pin de boot do ESP32).
 * ============================================================================
 */

#include <WiFi.h>
#include <WebServer.h>
#include <ESPmDNS.h>
#include <Preferences.h>
#include <time.h>

// ==========================================
// 1. CONFIGURE SUA REDE WI-FI AQUI (2.4 GHz):
const char* WIFI_SSID = "SUA_REDE_WIFI";
const char* WIFI_PASS = "SUA_SENHA_WIFI";
// ==========================================

// 2. CONFIGURAÇÃO DO CIRCUITO FÍSICO:
// Se os sensores fecham contato para o GND quando a gaveta está FECHADA
// (INPUT_PULLUP -> fechado=LOW, aberto=HIGH), mantenha SENSOR_OPEN_LEVEL = HIGH.
// Se a lógica da sua chave for invertida, altere para LOW.
#define SENSOR_OPEN_LEVEL HIGH

// Se estiver testando só os LEDs/Buzzer sem todos os sensores plugados ainda,
// mude para false para evitar leituras em aberto nos pinos desconectados.
#define ENABLE_PHYSICAL_SENSORS true

// Se estiver usando buzzer PASSIVO (sem oscilador interno), mude para true.
// Para buzzer ATIVO (toca com 3.3V direto), mantenha false.
#define PASSIVE_BUZZER false
#define BUZZER_FREQ_HZ 2200

// 3. MAPA DE PINOS (índices 1..6)
const int LED_PINS[7]    = {-1, 23, 22, 21, 19, 18, 5};  // LED 6 em D5 (D34 é somente entrada)
const int SENSOR_PINS[7] = {-1, 32, 33, 25, 26, 27, 12}; // Sensores conforme pinos_esp32.txt
const int BUZZER_PIN     = 4;                            // Buzzer em D4 (D35 é somente entrada)

#ifndef LED_BUILTIN
#define LED_BUILTIN 2
#endif

// ==========================================
// VARIÁVEIS DE ESTADO E PROTOCOLO
// ==========================================
WebServer server(80);
Preferences prefs;

bool drawerOpen[7]      = {false, false, false, false, false, false, false};
String drawerLed[7]     = {"off", "off", "off", "off", "off", "off", "off"};
String buzzerMode       = "off"; // "off" | "on" | "beep_curto" | "beep_triplo"
String lastSyncAt       = "";
String savedScheduleJson = "[]";

// Debounce dos 6 sensores físicos (Seção 10.3: 100 a 200 ms)
int lastRawSensor[7]            = {HIGH, HIGH, HIGH, HIGH, HIGH, HIGH, HIGH};
int stableSensor[7]             = {HIGH, HIGH, HIGH, HIGH, HIGH, HIGH, HIGH};
unsigned long sensorChangeMs[7] = {0, 0, 0, 0, 0, 0, 0};
const unsigned long DEBOUNCE_MS = 150;

// Controle temporizado do teste de gaveta e padrões de LED/Buzzer
int testActiveDrawer              = 0;
unsigned long testUntilMs         = 0;
unsigned long lastBlinkToggleMs   = 0;
unsigned long lastFastBlinkMs     = 0;
bool blinkPhase                   = false;
bool fastBlinkPhase               = false;

// Máquina de padrões do buzzer (não bloqueante)
unsigned long buzzerPatternStartMs = 0;
bool buzzerPhysicalState           = false;

// Fila simples de eventos locais (GET /events)
const int MAX_EVENTS = 25;
String eventLog[MAX_EVENTS];
int eventCount = 0;

unsigned long lastStatusPrintMs = 0;

// ==========================================
// UTILITÁRIOS DE TEMPO E LOG
// ==========================================
String getIsoTimestamp() {
  struct tm timeinfo;
  if (getLocalTime(&timeinfo, 10)) {
    char buf[32];
    strftime(buf, sizeof(buf), "%Y-%m-%dT%H:%M:%S-03:00", &timeinfo);
    return String(buf);
  }
  return "1970-01-01T00:00:00-03:00";
}

bool isRtcSynced() {
  struct tm timeinfo;
  return getLocalTime(&timeinfo, 10) && (timeinfo.tm_year + 1900) >= 2025;
}

void pushEvent(const String& jsonEv) {
  if (eventCount < MAX_EVENTS) {
    eventLog[eventCount++] = jsonEv;
  } else {
    for (int i = 1; i < MAX_EVENTS; i++) {
      eventLog[i - 1] = eventLog[i];
    }
    eventLog[MAX_EVENTS - 1] = jsonEv;
  }
}

void setBuzzerHardware(bool active) {
  if (active == buzzerPhysicalState) return;
  buzzerPhysicalState = active;
  if (PASSIVE_BUZZER) {
    if (active) tone(BUZZER_PIN, BUZZER_FREQ_HZ);
    else noTone(BUZZER_PIN);
  } else {
    digitalWrite(BUZZER_PIN, active ? HIGH : LOW);
  }
}

void setBuzzerPattern(const String& mode) {
  buzzerMode = mode;
  buzzerPatternStartMs = millis();
  if (mode == "off") {
    setBuzzerHardware(false);
  }
}

bool anyDrawerBlinking() {
  for (int i = 1; i <= 6; i++) {
    if (drawerLed[i] == "blink") return true;
  }
  return false;
}

// ==========================================
// PARSERS LEVES DE JSON (sem libs externas)
// ==========================================
String extractJsonString(const String& json, const String& key) {
  String pattern = "\"" + key + "\":\"";
  int idx = json.indexOf(pattern);
  if (idx < 0) return "";
  int start = idx + pattern.length();
  int end = json.indexOf("\"", start);
  if (end < 0) return "";
  return json.substring(start, end);
}

int extractJsonInt(const String& json, const String& key, int fallback = -1) {
  String pattern = "\"" + key + "\":";
  int idx = json.indexOf(pattern);
  if (idx < 0) return fallback;
  int start = idx + pattern.length();
  while (start < (int)json.length() && json[start] == ' ') start++;
  return json.substring(start).toInt();
}

void parseSyncLedsArray(const String& json) {
  int idx = json.indexOf("\"leds\":[");
  if (idx < 0) return;
  int start = idx + 8;
  int end = json.indexOf("]", start);
  if (end < 0) return;
  String arr = json.substring(start, end);

  int drawer = 1;
  int pos = 0;
  while (drawer <= 6 && pos < (int)arr.length()) {
    int q1 = arr.indexOf("\"", pos);
    if (q1 < 0) break;
    int q2 = arr.indexOf("\"", q1 + 1);
    if (q2 < 0) break;
    String mode = arr.substring(q1 + 1, q2);
    if (mode == "off" || mode == "blink" || mode == "fast_blink" || mode == "on") {
      drawerLed[drawer] = mode;
    }
    drawer++;
    pos = q2 + 1;
  }
}

void parseAlarmDrawersArray(const String& json, bool turnOn) {
  int idx = json.indexOf("\"drawers\":[");
  if (idx < 0) {
    if (!turnOn) {
      for (int i = 1; i <= 6; i++) drawerLed[i] = "off";
    }
    return;
  }
  int start = idx + 11;
  int end = json.indexOf("]", start);
  if (end < 0) return;
  String arr = json.substring(start, end);

  for (int i = 1; i <= 6; i++) {
    if (arr.indexOf(String(i)) >= 0) {
      drawerLed[i] = turnOn ? (drawerOpen[i] ? "on" : "blink") : "off";
    }
  }
}

// ==========================================
// TRANSIÇÃO DE GAVETA (SENSOR / SERIAL / HTTP)
// ==========================================
void applyDrawerTransition(int drawerId, bool isOpen, const String& origin) {
  if (drawerId < 1 || drawerId > 6) return;
  if (drawerOpen[drawerId] == isOpen) return;

  drawerOpen[drawerId] = isOpen;
  String ts = getIsoTimestamp();

  if (isOpen) {
    // Se estava em ALERTANDO (blink), muda LED desta gaveta para aceso fixo (on)
    if (drawerLed[drawerId] == "blink") {
      drawerLed[drawerId] = "on";
      // Buzzer só silencia quando NENHUMA outra gaveta estiver piscando (Seção 5)
      if (!anyDrawerBlinking()) {
        setBuzzerPattern("off");
      }
      pushEvent("{\"type\":\"DRAWER_OPENED\",\"drawer\":" + String(drawerId) +
                ",\"correct\":true,\"scheduled\":true,\"at\":\"" + ts + "\"}");
    } else {
      pushEvent("{\"type\":\"OUT_OF_SCHEDULE_OPEN\",\"drawer\":" + String(drawerId) +
                ",\"at\":\"" + ts + "\"}");
    }
  } else {
    // Ao fechar a gaveta, apaga LED dela e silencia padrão temporário de duplicidade
    drawerLed[drawerId] = "off";
    if (buzzerMode == "beep_triplo" || buzzerMode == "beep_curto") {
      setBuzzerPattern("off");
    }
    pushEvent("{\"type\":\"DRAWER_CLOSED\",\"drawer\":" + String(drawerId) +
              ",\"at\":\"" + ts + "\"}");
  }

  Serial.printf("[%s] Gaveta %d -> %s | LED: %s | Buzzer: %s\n",
                origin.c_str(), drawerId,
                isOpen ? "ABERTA (1)" : "FECHADA (0)",
                drawerLed[drawerId].c_str(),
                buzzerMode.c_str());
}

// ==========================================
// HTTP HANDLERS (REST API + CORS)
// ==========================================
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
  json += "\"rtc\":{\"datetime\":\"" + getIsoTimestamp() + "\",\"synced\":" + (isRtcSynced() ? "true" : "false") + "},";
  json += "\"wifi\":{\"ssid\":\"" + String(WIFI_SSID) + "\",\"rssi\":" + String(WiFi.RSSI()) + "},";
  json += "\"drawers\":[";
  for (int i = 1; i <= 6; i++) {
    json += "{\"id\":" + String(i) + ",\"open\":" + (drawerOpen[i] ? "true" : "false") + ",\"led\":\"" + drawerLed[i] + "\"}";
    if (i < 6) json += ",";
  }
  json += "],";
  json += "\"buzzer\":" + String(buzzerMode != "off" ? "true" : "false") + ",";
  json += "\"buzzerMode\":\"" + buzzerMode + "\"";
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

void handleGetEvents() {
  sendCorsHeaders();
  String json = "{\"events\":[";
  for (int i = 0; i < eventCount; i++) {
    json += eventLog[i];
    if (i < eventCount - 1) json += ",";
  }
  json += "]}";
  eventCount = 0; // limpa fila após entrega
  server.send(200, "application/json", json);
}

void handlePutSchedule() {
  sendCorsHeaders();
  String body = server.arg("plain");
  savedScheduleJson = body;
  lastSyncAt = extractJsonString(body, "syncAt");
  if (lastSyncAt.length() == 0) lastSyncAt = getIsoTimestamp();

  prefs.putString("schedule", savedScheduleJson);
  prefs.putString("lastSyncAt", lastSyncAt);

  Serial.println("\n[APP -> ESP32] Agenda salva na Flash (PUT /schedule):");
  Serial.println(body);

  server.send(200, "application/json", "{\"ok\":true,\"ack\":\"schedule_saved\"}");
}

void handlePostCmd() {
  sendCorsHeaders();
  String body = server.arg("plain");
  String cmd = extractJsonString(body, "cmd");
  Serial.printf("\n[APP -> ESP32] POST /cmd (%s): %s\n", cmd.c_str(), body.c_str());

  if (cmd == "teste") {
    int gaveta = extractJsonInt(body, "gaveta", 1);
    if (gaveta >= 1 && gaveta <= 6) {
      testActiveDrawer = gaveta;
      testUntilMs = millis() + 1500;
      setBuzzerPattern("beep_curto");
      Serial.printf(">>> TESTE NA GAVETA %d: LED %d (pino %d) aceso + bip curto!\n",
                    gaveta, gaveta, LED_PINS[gaveta]);
    }
  } else if (cmd == "led") {
    int gaveta = extractJsonInt(body, "gaveta", 1);
    String modo = extractJsonString(body, "modo");
    if (gaveta >= 1 && gaveta <= 6 && modo.length() > 0) {
      drawerLed[gaveta] = modo;
    }
  } else if (cmd == "buzzer") {
    String modo = extractJsonString(body, "modo");
    if (modo.length() > 0) {
      setBuzzerPattern(modo);
    }
  } else if (cmd == "sync") {
    parseSyncLedsArray(body);
    String bz = extractJsonString(body, "buzzer");
    if (bz.length() > 0) setBuzzerPattern(bz);
    Serial.println(">>> Estado completo sincronizado via SYNC.");
  }

  server.send(200, "application/json", "{\"ok\":true,\"ack\":\"cmd_ok\"}");
}

void handlePostAlarm() {
  sendCorsHeaders();
  String body = server.arg("plain");
  String action = extractJsonString(body, "action");
  Serial.printf("\n[APP -> ESP32] POST /alarm (%s): %s\n", action.c_str(), body.c_str());

  if (action == "start") {
    parseAlarmDrawersArray(body, true);
    if (anyDrawerBlinking()) {
      setBuzzerPattern("on");
    }
  } else if (action == "stop") {
    parseAlarmDrawersArray(body, false);
    if (!anyDrawerBlinking()) {
      setBuzzerPattern("off");
    }
  }

  server.send(200, "application/json", "{\"ok\":true,\"ack\":\"alarm_ok\"}");
}

void handleNotFound() {
  if (server.method() == HTTP_OPTIONS) {
    handleOptions();
    return;
  }

  String uri = server.uri();
  if (uri.startsWith("/drawer/") && server.method() == HTTP_POST) {
    int id = uri.substring(8, 9).toInt();
    if (uri.endsWith("/open")) {
      applyDrawerTransition(id, true, "APP_SIM");
      sendCorsHeaders();
      server.send(200, "application/json", "{\"ok\":true}");
      return;
    } else if (uri.endsWith("/close")) {
      applyDrawerTransition(id, false, "APP_SIM");
      sendCorsHeaders();
      server.send(200, "application/json", "{\"ok\":true}");
      return;
    }
  }

  sendCorsHeaders();
  server.send(404, "application/json", "{\"error\":\"not_found\"}");
}

// ==========================================
// ATUALIZAÇÃO DE SAÍDAS E ENTRADAS (LOOP)
// ==========================================
void updateLedsOutput() {
  unsigned long now = millis();

  if (now - lastBlinkToggleMs >= 400) {
    lastBlinkToggleMs = now;
    blinkPhase = !blinkPhase;
  }
  if (now - lastFastBlinkMs >= 120) {
    lastFastBlinkMs = now;
    fastBlinkPhase = !fastBlinkPhase;
  }

  bool anyLedActive = false;
  for (int i = 1; i <= 6; i++) {
    bool outState = false;
    if (testActiveDrawer == i && now < testUntilMs) {
      outState = true;
    } else if (drawerLed[i] == "on") {
      outState = true;
    } else if (drawerLed[i] == "blink") {
      outState = blinkPhase;
    } else if (drawerLed[i] == "fast_blink") {
      outState = fastBlinkPhase;
    }

    digitalWrite(LED_PINS[i], outState ? HIGH : LOW);
    if (outState) anyLedActive = true;
  }

  if (testActiveDrawer != 0 && now >= testUntilMs) {
    testActiveDrawer = 0;
  }

  // LED azul da própria placa espelha atividade de alarme/teste
  digitalWrite(LED_BUILTIN, anyLedActive ? HIGH : LOW);
}

void updateBuzzerOutput() {
  unsigned long elapsed = millis() - buzzerPatternStartMs;

  if (buzzerMode == "off") {
    setBuzzerHardware(false);
  } else if (buzzerMode == "on") {
    // Alarme contínuo intermitente (500ms ligado / 500ms desligado)
    bool onPhase = ((elapsed / 500) % 2) == 0;
    setBuzzerHardware(onPhase);
  } else if (buzzerMode == "beep_curto") {
    if (elapsed < 250) {
      setBuzzerHardware(true);
    } else {
      setBuzzerPattern("off");
    }
  } else if (buzzerMode == "beep_triplo") {
    // 3 bips curtos: 0..120, 220..340, 440..560 ms
    bool inBeep = (elapsed < 120) ||
                  (elapsed >= 220 && elapsed < 340) ||
                  (elapsed >= 440 && elapsed < 560);
    if (elapsed < 600) {
      setBuzzerHardware(inBeep);
    } else {
      setBuzzerPattern("off");
    }
  }
}

void checkPhysicalSensors() {
  if (!ENABLE_PHYSICAL_SENSORS) return;
  unsigned long now = millis();

  for (int i = 1; i <= 6; i++) {
    int reading = digitalRead(SENSOR_PINS[i]);
    if (reading != lastRawSensor[i]) {
      sensorChangeMs[i] = now;
      lastRawSensor[i] = reading;
    }

    if ((now - sensorChangeMs[i]) >= DEBOUNCE_MS) {
      if (reading != stableSensor[i]) {
        stableSensor[i] = reading;
        bool isOpen = (stableSensor[i] == SENSOR_OPEN_LEVEL);
        applyDrawerTransition(i, isOpen, "SENSOR_FISICO");
      }
    }
  }
}

void checkSerialCommands() {
  while (Serial.available()) {
    char c = Serial.read();
    if (c >= '1' && c <= '6') {
      int d = c - '0';
      applyDrawerTransition(d, !drawerOpen[d], "SERIAL");
    } else if (c == 't' || c == 'T') {
      delay(10);
      if (Serial.available()) {
        char dChar = Serial.read();
        if (dChar >= '1' && dChar <= '6') {
          int d = dChar - '0';
          testActiveDrawer = d;
          testUntilMs = millis() + 1500;
          setBuzzerPattern("beep_curto");
          Serial.printf("[SERIAL] Testando LED %d (pino %d) + Buzzer!\n", d, LED_PINS[d]);
        }
      }
    } else if (c == 's' || c == 'S') {
      Serial.println("\n--- STATUS ESP32 AMAZCARE ---");
      Serial.printf("Wi-Fi: %s | IP: http://%s | RSSI: %d dBm\n",
                    WiFi.status() == WL_CONNECTED ? "OK" : "OFFLINE",
                    WiFi.localIP().toString().c_str(),
                    WiFi.RSSI());
      Serial.printf("Horario NTP: %s | Buzzer: %s\n",
                    getIsoTimestamp().c_str(), buzzerMode.c_str());
      for (int i = 1; i <= 6; i++) {
        Serial.printf("  Gaveta %d (Sensor D%d, LED D%d): %s | LED=%s\n",
                      i, SENSOR_PINS[i], LED_PINS[i],
                      drawerOpen[i] ? "ABERTA" : "FECHADA",
                      drawerLed[i].c_str());
      }
      Serial.println("Comandos: 1..6 (alternar gaveta), t1..t6 (testar LED+buzzer), s (status)");
    }
  }
}

// ==========================================
// SETUP E LOOP
// ==========================================
void setup() {
  Serial.begin(115200);
  pinMode(LED_BUILTIN, OUTPUT);
  digitalWrite(LED_BUILTIN, LOW);

  pinMode(BUZZER_PIN, OUTPUT);
  setBuzzerHardware(false);

  for (int i = 1; i <= 6; i++) {
    pinMode(LED_PINS[i], OUTPUT);
    digitalWrite(LED_PINS[i], LOW);

    pinMode(SENSOR_PINS[i], INPUT_PULLUP);
    int initialReading = digitalRead(SENSOR_PINS[i]);
    lastRawSensor[i] = initialReading;
    stableSensor[i] = initialReading;
    if (ENABLE_PHYSICAL_SENSORS) {
      drawerOpen[i] = (initialReading == SENSOR_OPEN_LEVEL);
    }
  }

  prefs.begin("amazcare", false);
  savedScheduleJson = prefs.getString("schedule", "[]");
  lastSyncAt = prefs.getString("lastSyncAt", "");

  delay(1000);
  Serial.println("\n==================================================");
  Serial.println("AMAZCARE - Firmware ESP32 (Circuito Completo)");
  Serial.println("==================================================");
  Serial.println("Pinagem ativa:");
  Serial.println("  LEDs 1..6   : D23, D22, D21, D19, D18, D5 (D34 eh Input-Only)");
  Serial.println("  BUZZER      : D4 (D35 eh Input-Only)");
  Serial.println("  SENSORES 1..6: D32, D33, D25, D26, D27, D12");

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
    Serial.print("IP do ESP32: http://");
    Serial.println(WiFi.localIP());
    if (MDNS.begin("amazcare")) {
      Serial.println("mDNS ativo: http://amazcare.local");
    }
    configTime(-3 * 3600, 0, "pool.ntp.org", "a.st1.ntp.br");
  } else {
    Serial.println("\n[AVISO] Wi-Fi nao conectou em 15s (continuara tentando em segundo plano).");
  }

  server.on("/status", HTTP_GET, handleGetStatus);
  server.on("/status", HTTP_OPTIONS, handleOptions);
  server.on("/events", HTTP_GET, handleGetEvents);
  server.on("/events", HTTP_OPTIONS, handleOptions);
  server.on("/schedule", HTTP_PUT, handlePutSchedule);
  server.on("/schedule", HTTP_OPTIONS, handleOptions);
  server.on("/cmd", HTTP_POST, handlePostCmd);
  server.on("/cmd", HTTP_OPTIONS, handleOptions);
  server.on("/alarm", HTTP_POST, handlePostAlarm);
  server.on("/alarm", HTTP_OPTIONS, handleOptions);
  server.onNotFound(handleNotFound);

  server.begin();
  Serial.println("Servidor HTTP pronto na porta 80. Digite 's' no Monitor Serial para status.");
}

void loop() {
  server.handleClient();
  checkPhysicalSensors();
  checkSerialCommands();
  updateLedsOutput();
  updateBuzzerOutput();

  if (millis() - lastStatusPrintMs >= 10000) {
    lastStatusPrintMs = millis();
    Serial.printf("[HEARTBEAT] IP: http://%s | RSSI: %d dBm | Buzzer: %s\n",
                  WiFi.localIP().toString().c_str(),
                  WiFi.RSSI(),
                  buzzerMode.c_str());
  }
}
