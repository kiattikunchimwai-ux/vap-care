// =====================================================================
//  ★ แก้ 3 บรรทัดนี้ก่อนกด Upload (ใส่ข้อความไว้ในเครื่องหมาย " " เท่านั้น) ★
// =====================================================================
const char* WIFI_SSID = "Wokwi-GUEST";      // ← ชื่อ WiFi (ต้องเป็น 2.4 GHz)  ใน Wokwi ใช้ "Wokwi-GUEST"
const char* WIFI_PASS = "";                 // ← รหัส WiFi                    ใน Wokwi เว้นว่าง ""
const char* DEVICE_ID = "poy-bed01-7k3q";   // ← รหัสกล่อง ต้องตรงกับ "รหัสอุปกรณ์" ในหน้าตั้งค่าของแอพ
                                            //   (ถ้ามีหลายกล่อง ให้แต่ละกล่องใช้รหัสไม่ซ้ำกัน)
// =====================================================================

/*
  VAP Care — กล่องเซ็นเซอร์วัดมุมหัวเตียง + แจ้งเตือนดูแลช่องปาก
  บอร์ด: ESP32 DevKit (ESP32-WROOM-32)

  การทำงาน
   1) อ่านมุมหัวเตียงจาก MPU6050 (ติดข้างพนักหลังเตียง)
      30–45°  → LED เขียวติดค้าง
      <30° หรือ >45° → LED แดงกระพริบ + บี๊ป เมื่อปรับเข้าช่วงแล้วไฟดับเอง
   2) แจ้งเตือนแปรงฟัน/ล้างปากด้วย NSS ทุก 12 ชม. (06:00, 18:00 เวลาไทยจาก NTP)
      → LED ORAL CARE แดงกระพริบ กดปุ่มบนกล่องเพื่อปิด (ไม่ปิดการเตือนมุม)
   3) MQTT (ผ่านอินเทอร์เน็ต ใช้ได้ทั้ง Wokwi และกล่องจริง) — เชื่อมกับ Dashboard/ตัวจำลอง 3D
      ส่งสถานะ:  vapcare/<DEVICE_ID>/state   {"angle":35.2,"status":"ok","oralDue":0,"ackCount":3,"sim":0}
      รับคำสั่ง: vapcare/<DEVICE_ID>/cmd     "oral=1" | "oral=0" | "angle=35" (มุมจากตัวจำลอง 3D) | "angle=off"
   3.1) Web API ในวง WiFi เดียวกัน (ทางเลือก)
      GET  /api/state           → {"angle":35.2,"status":"ok","oralDue":0,"ackCount":3,...}
      POST /api/oral?due=0|1    → Dashboard สั่งสถานะเตือนช่องปาก (ใช้ตารางของ Dashboard)
      POST /api/ack             → ปิดเตือนช่องปากจาก Dashboard
   4) กดปุ่มค้าง 3 วินาทีตอนเตียงราบ (0°) = ตั้งศูนย์ (calibrate) บันทึกลงหน่วยความจำ

  ไลบรารีที่ต้องติดตั้ง (Arduino IDE → Library Manager)
   - Adafruit SSD1306
   - Adafruit GFX Library
   - PubSubClient (by Nick O'Leary)
  (WiFi, WebServer, Preferences, Wire มากับ ESP32 core อยู่แล้ว)

  การต่อสาย: ดู firmware/wiring.md
*/
#include <Wire.h>
#include <WiFi.h>
#include <WebServer.h>
#include <PubSubClient.h>
#include <Preferences.h>
#include <time.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>

// ---------------- ตั้งค่าอื่น ๆ ----------------
const char* TZ_INFO   = "<+07>-7";       // เวลาไทย UTC+7
const char* MQTT_HOST   = "broker.hivemq.com";  // broker สาธารณะฟรี (ข้อมูลสมมติเท่านั้น)
const int   MQTT_PORT   = 1883;

const float ANGLE_MIN = 30.0;
const float ANGLE_MAX = 45.0;
const int   ORAL_HOURS[] = {6, 18};

// ขา GPIO
const int PIN_SDA       = 21;
const int PIN_SCL       = 22;
const int PIN_LED_OK    = 25;  // LED เขียว  (ANGLE ok)
const int PIN_LED_ANGLE = 26;  // LED แดง   (ANGLE นอกช่วง)
const int PIN_LED_ORAL  = 27;  // LED แดง   (ORAL CARE)
const int PIN_BUZZER    = 14;  // Active buzzer
const int PIN_BUTTON    = 33;  // ปุ่มกด → GND (ใช้ pull-up ภายใน)

const bool BUZZER_ON = true;
const uint8_t MPU_ADDR = 0x68;

// ---------------- ตัวแปร ----------------
Adafruit_SSD1306 oled(128, 64, &Wire, -1);
WebServer server(80);
WiFiClient netClient;
PubSubClient mqtt(netClient);
String topicState, topicCmd;
Preferences prefs;

float angleRaw = 0, angle = 0, angleOffset = 0;
bool  angleBad = false;        // สถานะที่ยืนยันแล้ว (หน่วง 1 วินาที)
bool  angleCand = false;
uint32_t angleCandSince = 0;

bool  oralDue = false;
time_t lastAck = 0;            // เวลาที่กดทำแล้วล่าสุด (epoch)
uint32_t ackCount = 0;         // นับจำนวนครั้งที่กดปุ่มบนกล่อง (ให้ Dashboard รู้)
int   remoteDue = -1;          // ค่าที่ Dashboard สั่ง (-1 = ไม่มี)
uint32_t lastRemoteMs = 0;
bool  oledOk = false;
float simAngle = NAN;          // มุมที่ตัวจำลอง 3D สั่งมา (NAN = ใช้ค่าจาก MPU6050)
uint32_t simAngleMs = 0;
float mpuAtSim = 0;            // มุมจริงจาก MPU6050 ตอนเริ่มรับมุมจาก 3D

uint32_t btnDownMs = 0;
bool  btnWasDown = false, calibrated = false;
uint32_t nextBeepMs = 0;

// ---------------- MPU6050 (อ่านตรงผ่าน I2C ไม่ต้องใช้ไลบรารี) ----------------
void mpuInit() {
  Wire.beginTransmission(MPU_ADDR); Wire.write(0x6B); Wire.write(0x00); Wire.endTransmission(); // ปลุก
  Wire.beginTransmission(MPU_ADDR); Wire.write(0x1C); Wire.write(0x00); Wire.endTransmission(); // ±2g
  Wire.beginTransmission(MPU_ADDR); Wire.write(0x1A); Wire.write(0x05); Wire.endTransmission(); // low-pass 10Hz
}

bool mpuReadAccel(float &ax, float &ay, float &az) {
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(0x3B);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom((int)MPU_ADDR, 6) != 6) return false;
  int16_t x = (Wire.read() << 8) | Wire.read();
  int16_t y = (Wire.read() << 8) | Wire.read();
  int16_t z = (Wire.read() << 8) | Wire.read();
  ax = x / 16384.0; ay = y / 16384.0; az = z / 16384.0;
  return true;
}

// มุมเอียงของพนักหลัง: ติดเซ็นเซอร์ให้แกน X ชี้ไปตามความยาวพนักหลัง (ทางหัวเตียง)
void readAngle() {
  float ax, ay, az;
  if (!mpuReadAccel(ax, ay, az)) return;
  angleRaw = atan2(ax, sqrt(ay * ay + az * az)) * 180.0 / PI;
  float a = fabs(angleRaw - angleOffset);
  if (!isnan(simAngle)) {
    // กลับไปใช้ MPU6050 เมื่อ: ไม่มีคำสั่งจาก 3D นาน 2 นาที หรือมีคนขยับเซ็นเซอร์จริงเกิน 3°
    if (millis() - simAngleMs > 120000 || fabs(a - mpuAtSim) > 3.0) simAngle = NAN;
    else a = simAngle;
  }
  angle = angle * 0.8 + a * 0.2;   // กรองสัญญาณให้นิ่ง
}

// ---------------- เวลา / รอบดูแลช่องปาก ----------------
bool timeValid() { return time(nullptr) > 1700000000; }

time_t latestSlot(time_t now) {
  struct tm t; localtime_r(&now, &t);
  time_t best = 0;
  for (int dayOff = 0; dayOff >= -1; dayOff--) {
    for (int h : ORAL_HOURS) {
      struct tm c = t; c.tm_mday += dayOff; c.tm_hour = h; c.tm_min = 0; c.tm_sec = 0;
      time_t s = mktime(&c);
      if (s <= now && s > best) best = s;
    }
  }
  return best;
}

void updateOralDue() {
  if (remoteDue >= 0 && millis() - lastRemoteMs < 30000) {   // มี Dashboard เชื่อมอยู่ → ใช้ตารางจาก Dashboard
    oralDue = remoteDue == 1;
  } else if (timeValid()) {                                   // ทำงานเดี่ยว → ใช้นาฬิกา NTP
    oralDue = lastAck < latestSlot(time(nullptr));
  }
}

void ackOral(bool fromButton) {
  if (timeValid()) { lastAck = time(nullptr); prefs.putLong64("lastAck", lastAck); }
  oralDue = false;
  remoteDue = 0;
  if (fromButton) ackCount++;
  beep(1, 60);
}

void setRemoteDue(int due) {
  if (remoteDue == 1 && due == 0 && timeValid()) { lastAck = time(nullptr); prefs.putLong64("lastAck", lastAck); }
  remoteDue = due;
  lastRemoteMs = millis();
  updateOralDue();
}

// ---------------- เสียง ----------------
void beep(int n, int ms) {
  if (!BUZZER_ON) return;
  for (int i = 0; i < n; i++) {
    digitalWrite(PIN_BUZZER, HIGH); delay(ms);
    digitalWrite(PIN_BUZZER, LOW);  if (i < n - 1) delay(ms);
  }
}

// ---------------- จอ OLED ----------------
void drawOled() {
  if (!oledOk) return;
  oled.clearDisplay();
  oled.setTextColor(SSD1306_WHITE);
  oled.setTextSize(3);
  oled.setCursor(10, 8);
  oled.print((int)round(angle));
  oled.print((char)247);           // สัญลักษณ์องศา
  oled.setTextSize(1);
  oled.setCursor(0, 44);
  int a = round(angle);
  oled.print(a < ANGLE_MIN ? "LOW <30" : a > ANGLE_MAX ? "HIGH >45" : "OK 30-45");
  oled.setCursor(80, 44);
  if (oralDue) oled.print("ORAL!");
  else if (timeValid()) {
    time_t n = time(nullptr); struct tm t; localtime_r(&n, &t);
    char buf[6]; snprintf(buf, sizeof buf, "%02d:%02d", t.tm_hour, t.tm_min); oled.print(buf);
  }
  oled.setCursor(0, 56);
  oled.print(WiFi.status() == WL_CONNECTED ? WiFi.localIP().toString() : String("no wifi"));
  oled.display();
}

// ---------------- Web API ----------------
void cors() {
  server.sendHeader("Access-Control-Allow-Origin", "*");
  server.sendHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  server.sendHeader("Access-Control-Allow-Private-Network", "true");
}

void handleState() {
  cors();
  int a = round(angle);
  String s = "{\"angle\":" + String(angle, 1) +
             ",\"status\":\"" + String(a < ANGLE_MIN ? "low" : a > ANGLE_MAX ? "high" : "ok") + "\"" +
             ",\"oralDue\":" + String(oralDue ? 1 : 0) +
             ",\"ackCount\":" + String(ackCount) +
             ",\"time\":" + String((long)time(nullptr)) +
             ",\"ip\":\"" + WiFi.localIP().toString() + "\"}";
  server.send(200, "application/json", s);
}

void setupServer() {
  server.on("/api/state", HTTP_GET, handleState);
  server.on("/api/oral", HTTP_POST, [] {
    cors();
    setRemoteDue(server.arg("due") == "1" ? 1 : 0);
    server.send(200, "application/json", "{\"ok\":true}");
  });
  server.on("/api/ack", HTTP_POST, [] { cors(); ackOral(false); server.send(200, "application/json", "{\"ok\":true}"); });
  server.onNotFound([] {
    cors();
    if (server.method() == HTTP_OPTIONS) { server.send(204); return; }
    if (server.uri() == "/") {
      server.send(200, "text/html; charset=utf-8",
        "<meta name=viewport content='width=device-width'><h2>VAP Care device</h2><p>มุม: " + String(angle, 1) +
        "&deg;</p><p>ช่องปาก: " + String(oralDue ? "ถึงเวลา" : "ปกติ") + "</p><p><a href=/api/state>/api/state</a></p>");
      return;
    }
    server.send(404, "text/plain", "not found");
  });
  server.begin();
}

// ---------------- MQTT ----------------
void onMqtt(char* topic, byte* payload, unsigned int len) {
  String msg; for (unsigned i = 0; i < len; i++) msg += (char)payload[i];
  msg.trim();
  if (msg.startsWith("oral=")) {
    setRemoteDue(msg.endsWith("1") ? 1 : 0);
  } else if (msg == "angle=off") {
    simAngle = NAN;
  } else if (msg.startsWith("angle=")) {
    if (isnan(simAngle)) mpuAtSim = fabs(angleRaw - angleOffset);
    simAngle = constrain(msg.substring(6).toFloat(), 0, 80);
    simAngleMs = millis();
    angle = simAngle;                // ตอบสนองทันที ไม่ต้องรอตัวกรอง
  }
}

void mqttLoop() {
  static uint32_t lastTry = 0, lastPub = 0;
  if (WiFi.status() != WL_CONNECTED) return;
  if (!mqtt.connected()) {
    if (millis() - lastTry < 5000) return;
    lastTry = millis();
    String cid = String(DEVICE_ID) + "-" + String((uint32_t)ESP.getEfuseMac(), HEX);
    if (mqtt.connect(cid.c_str())) {
      mqtt.subscribe(topicCmd.c_str());
      Serial.println("MQTT connected: " + topicState);
    }
    return;
  }
  mqtt.loop();
  if (millis() - lastPub >= 500) {
    lastPub = millis();
    int a = round(angle);
    String s = "{\"angle\":" + String(angle, 1) +
               ",\"status\":\"" + String(a < ANGLE_MIN ? "low" : a > ANGLE_MAX ? "high" : "ok") + "\"" +
               ",\"oralDue\":" + String(oralDue ? 1 : 0) +
               ",\"ackCount\":" + String(ackCount) +
               ",\"sim\":" + String(isnan(simAngle) ? 0 : 1) + "}";
    mqtt.publish(topicState.c_str(), s.c_str());
  }
}

// ---------------- setup / loop ----------------
void setup() {
  Serial.begin(115200);
  pinMode(PIN_LED_OK, OUTPUT);
  pinMode(PIN_LED_ANGLE, OUTPUT);
  pinMode(PIN_LED_ORAL, OUTPUT);
  pinMode(PIN_BUZZER, OUTPUT);
  pinMode(PIN_BUTTON, INPUT_PULLUP);

  Wire.begin(PIN_SDA, PIN_SCL);
  mpuInit();
  oledOk = oled.begin(SSD1306_SWITCHCAPVCC, 0x3C);
  if (oledOk) { oled.clearDisplay(); oled.setTextColor(SSD1306_WHITE); oled.setCursor(0, 0); oled.println("VAP Care"); oled.println("connecting WiFi..."); oled.display(); }

  prefs.begin("vap", false);
  angleOffset = prefs.getFloat("offset", 0);
  lastAck = prefs.getLong64("lastAck", 0);

  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  for (int i = 0; i < 40 && WiFi.status() != WL_CONNECTED; i++) delay(250);   // รอสูงสุด 10 วินาที
  configTzTime(TZ_INFO, "pool.ntp.org", "time.google.com");
  Serial.print("IP: "); Serial.println(WiFi.localIP());
  setupServer();
  topicState = String("vapcare/") + DEVICE_ID + "/state";
  topicCmd   = String("vapcare/") + DEVICE_ID + "/cmd";
  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setCallback(onMqtt);

  // ไฟทดสอบตอนเปิดเครื่อง
  digitalWrite(PIN_LED_OK, HIGH); digitalWrite(PIN_LED_ANGLE, HIGH); digitalWrite(PIN_LED_ORAL, HIGH);
  beep(1, 80);
  delay(400);
  digitalWrite(PIN_LED_ANGLE, LOW); digitalWrite(PIN_LED_ORAL, LOW);
  for (int i = 0; i < 10; i++) { readAngle(); delay(20); }
}

void loop() {
  server.handleClient();
  mqttLoop();
  uint32_t ms = millis();
  static uint32_t lastRead = 0, lastDraw = 0;

  if (ms - lastRead >= 50) { lastRead = ms; readAngle(); }

  // สถานะมุม (หน่วง 1 วินาที กันไฟกระพริบตอนกำลังปรับเตียง)
  int a = round(angle);
  bool bad = a < ANGLE_MIN || a > ANGLE_MAX;
  if (bad != angleCand) { angleCand = bad; angleCandSince = ms; }
  if (angleCand != angleBad && ms - angleCandSince > 1000) {
    angleBad = angleCand;
    if (angleBad) { beep(3, 80); nextBeepMs = ms + 60000; }
  }

  bool wasDue = oralDue;
  updateOralDue();
  if (oralDue && !wasDue) { beep(2, 150); nextBeepMs = ms + 60000; }
  if ((angleBad || oralDue) && ms > nextBeepMs) { beep(1, 80); nextBeepMs = ms + 60000; }  // เตือนซ้ำทุก 1 นาที

  // ปุ่ม: กดสั้น = ปิดเตือนช่องปาก, กดค้าง 3 วินาที = ตั้งศูนย์มุม
  bool down = digitalRead(PIN_BUTTON) == LOW;
  if (down && !btnWasDown) { btnDownMs = ms; calibrated = false; }
  if (down && !calibrated && ms - btnDownMs > 3000) {
    angleOffset = angleRaw; prefs.putFloat("offset", angleOffset);
    angle = 0; calibrated = true; beep(3, 40);
  }
  if (!down && btnWasDown && !calibrated && ms - btnDownMs > 30) {
    if (oralDue) ackOral(true);
  }
  btnWasDown = down;

  // LED
  bool blinkOn = (ms % 1000) < 550;
  digitalWrite(PIN_LED_OK, angleBad ? LOW : HIGH);
  digitalWrite(PIN_LED_ANGLE, angleBad && blinkOn ? HIGH : LOW);
  digitalWrite(PIN_LED_ORAL, oralDue && blinkOn ? HIGH : LOW);

  if (ms - lastDraw >= 250) { lastDraw = ms; drawOled(); }
}
