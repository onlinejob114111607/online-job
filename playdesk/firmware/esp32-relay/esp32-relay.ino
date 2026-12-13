/*
 * PlayDesk — فيرموير ESP32 + Relay للتحكم بفيشة الشاشة (القسم 9.4 في CLAUDE.md)
 *
 * ⚠️ مبدأ الأمان (9.1): الريليه يقطع كهرباء **الشاشة فقط**، أبدًا جهاز البلايستيشن.
 *    اضبط الشاشة على Auto Power On، وركّب مفتاحًا يدويًا احتياطيًا.
 *
 * Endpoints (كلها تتطلب هيدر X-Key):
 *   POST /power   body: {"on":true}  أو {"on":false}
 *   POST /warn    بازر 3 نغمات (تنبيه قرب انتهاء الوقت)
 *   GET  /status  {"on":true,"name":"playdesk-relay-ab12",...}
 *
 * الإعداد الأول: يفتح نقطة وصول "PlayDesk-Setup-XXXX" (WiFiManager) لاختيار الواي فاي وكتابة المفتاح.
 * إعادة الضبط: اضغط زر BOOT مطولًا 5 ثوانٍ.
 *
 * المكتبات: WiFiManager (tzapu) — والباقي ضمن ESP32 Arduino Core.
 */
#include <WiFi.h>
#include <WebServer.h>
#include <ESPmDNS.h>
#include <Preferences.h>
#include <WiFiManager.h>

// ---------- إعدادات العتاد ----------
#define RELAY_PIN 26
#define BUZZER_PIN 27
#define BUTTON_PIN 0            // زر BOOT
#define RELAY_ACTIVE_LOW true   // معظم موديولات الريليه تعمل بـ LOW
#define FW_VERSION "1.0.0"
#define MIN_KEY_LEN 8

WebServer server(80);
Preferences prefs;
String deviceKey;
String hostName;
bool relayOn = true;            // الافتراضي: الشاشة تعمل

// ---------- الريليه ----------
void applyRelay(bool on) {
  relayOn = on;
  digitalWrite(RELAY_PIN, (on ^ RELAY_ACTIVE_LOW) ? HIGH : LOW);
  prefs.putBool("relay", on);   // يحتفظ بآخر حالة بعد إعادة التشغيل (NVS)
}

// ---------- البازر ----------
void beep(int freq, int ms) {
  tone(BUZZER_PIN, freq, ms);
  delay(ms + 60);
}
void warnTones() {
  beep(1760, 180);
  beep(1760, 180);
  beep(2093, 400);
  noTone(BUZZER_PIN);
}

// ---------- التحقق من المفتاح (مقارنة بزمن ثابت) ----------
bool keyMatches(const String& given) {
  if (deviceKey.length() < MIN_KEY_LEN || given.length() != deviceKey.length()) return false;
  uint8_t diff = 0;
  for (size_t i = 0; i < given.length(); i++) diff |= given[i] ^ deviceKey[i];
  return diff == 0;
}

bool authorized() {
  if (keyMatches(server.header("X-Key"))) return true;
  server.send(401, "application/json", "{\"error\":\"invalid X-Key\"}");
  return false;
}

String statusJson() {
  String s = "{\"on\":";
  s += relayOn ? "true" : "false";
  s += ",\"name\":\"" + hostName + "\"";
  s += ",\"version\":\"" FW_VERSION "\"";
  s += ",\"rssi\":" + String(WiFi.RSSI());
  s += ",\"uptimeSec\":" + String(millis() / 1000);
  s += "}";
  return s;
}

// يقرأ "on": true/false من JSON بسيط بدون مكتبات
int parseOn(const String& body) {
  int i = body.indexOf("\"on\"");
  if (i < 0) return -1;
  i = body.indexOf(':', i);
  if (i < 0) return -1;
  while (++i < (int)body.length() && (body[i] == ' ' || body[i] == '\t')) {}
  if (body.startsWith("true", i)) return 1;
  if (body.startsWith("false", i)) return 0;
  return -1;
}

void handlePower() {
  if (!authorized()) return;
  int on = parseOn(server.arg("plain"));
  if (on < 0) {
    server.send(400, "application/json", "{\"error\":\"body must be {\\\"on\\\":true|false}\"}");
    return;
  }
  applyRelay(on == 1);
  server.send(200, "application/json", statusJson());
}

void handleWarn() {
  if (!authorized()) return;
  server.send(200, "application/json", statusJson());
  warnTones();
}

void handleStatus() {
  if (!authorized()) return;
  server.send(200, "application/json", statusJson());
}

void factoryReset() {
  for (int i = 0; i < 3; i++) beep(880, 120);
  prefs.clear();
  WiFiManager wm;
  wm.resetSettings();
  delay(300);
  ESP.restart();
}

void setup() {
  Serial.begin(115200);
  pinMode(RELAY_PIN, OUTPUT);
  pinMode(BUZZER_PIN, OUTPUT);
  pinMode(BUTTON_PIN, INPUT_PULLUP);

  prefs.begin("playdesk", false);
  applyRelay(prefs.getBool("relay", true));
  deviceKey = prefs.getString("xkey", "");

  WiFi.mode(WIFI_STA);
  uint8_t mac[6];
  WiFi.macAddress(mac);
  char suffix[5];
  snprintf(suffix, sizeof(suffix), "%02x%02x", mac[4], mac[5]);
  hostName = String("playdesk-relay-") + suffix;

  // ---- الواي فاي + المفتاح عبر بوابة الإعداد ----
  WiFiManager wm;
  WiFiManagerParameter keyParam("xkey", "X-Key (8 أحرف على الأقل)", deviceKey.c_str(), 64);
  wm.addParameter(&keyParam);
  wm.setConfigPortalTimeout(300);
  WiFi.setHostname(hostName.c_str());
  String apName = String("PlayDesk-Setup-") + suffix;
  if (!wm.autoConnect(apName.c_str())) {
    Serial.println("WiFi setup timeout — restarting");
    ESP.restart();
  }
  String newKey = keyParam.getValue();
  if (newKey.length() >= MIN_KEY_LEN && newKey != deviceKey) {
    deviceKey = newKey;
    prefs.putString("xkey", deviceKey);
  }
  if (deviceKey.length() < MIN_KEY_LEN) {
    Serial.println("X-Key غير مضبوط: اضغط BOOT 5 ثوانٍ لإعادة الإعداد");
  }

  WiFi.setAutoReconnect(true);
  if (MDNS.begin(hostName.c_str())) MDNS.addService("http", "tcp", 80);

  const char* headers[] = {"X-Key"};
  server.collectHeaders(headers, 1);
  server.on("/power", HTTP_POST, handlePower);
  server.on("/warn", HTTP_POST, handleWarn);
  server.on("/status", HTTP_GET, handleStatus);
  server.onNotFound([]() { server.send(404, "application/json", "{\"error\":\"not found\"}"); });
  server.begin();

  Serial.printf("PlayDesk relay %s ready: http://%s.local (%s)\n", FW_VERSION, hostName.c_str(),
                WiFi.localIP().toString().c_str());
  beep(1319, 120);
}

unsigned long pressedSince = 0;

void loop() {
  server.handleClient();
  // ضغط مطوّل على BOOT = إعادة ضبط المصنع
  if (digitalRead(BUTTON_PIN) == LOW) {
    if (pressedSince == 0) pressedSince = millis();
    else if (millis() - pressedSince > 5000) factoryReset();
  } else {
    pressedSince = 0;
  }
  delay(2);
}
