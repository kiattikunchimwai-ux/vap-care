// ESP32 self-test: chip info + Wi-Fi scan (+ optional connect test)
// Fill SSID/PASS below to also test connecting to Wi-Fi (leave empty = scan only)
#include <WiFi.h>

const char* TEST_SSID = "";
const char* TEST_PASS = "";

void setup() {
  Serial.begin(115200);
  delay(1500);
  Serial.println("\n===== ESP32 SELF-TEST =====");
  Serial.printf("Chip model : %s rev %d, %d core(s), %d MHz\n",
                ESP.getChipModel(), ESP.getChipRevision(), ESP.getChipCores(), ESP.getCpuFreqMHz());
  Serial.printf("Flash size : %u bytes\n", ESP.getFlashChipSize());
  Serial.printf("Free heap  : %u bytes\n", ESP.getFreeHeap());
  Serial.printf("PSRAM      : %u bytes\n", ESP.getPsramSize());

  WiFi.mode(WIFI_STA);
  WiFi.disconnect();
  delay(100);
  Serial.printf("MAC (STA)  : %s\n", WiFi.macAddress().c_str());

  Serial.println("\n[WIFI] Scanning...");
  int n = WiFi.scanNetworks();
  if (n <= 0) {
    Serial.println("[WIFI] SCAN RESULT: no networks found (radio/antenna problem?)");
  } else {
    Serial.printf("[WIFI] SCAN RESULT: %d networks found\n", n);
    for (int i = 0; i < n && i < 15; i++) {
      Serial.printf("  %2d. %-32s  %4d dBm  ch%2d  %s\n", i + 1, WiFi.SSID(i).c_str(),
                    WiFi.RSSI(i), WiFi.channel(i),
                    WiFi.encryptionType(i) == WIFI_AUTH_OPEN ? "open" : "secured");
    }
  }
  WiFi.scanDelete();

  if (strlen(TEST_SSID) > 0) {
    Serial.printf("\n[WIFI] Connecting to \"%s\" ...\n", TEST_SSID);
    WiFi.begin(TEST_SSID, TEST_PASS);
    unsigned long t0 = millis();
    while (WiFi.status() != WL_CONNECTED && millis() - t0 < 20000) delay(250);
    if (WiFi.status() == WL_CONNECTED) {
      Serial.printf("[WIFI] CONNECT OK  IP=%s  RSSI=%d dBm  (%lu ms)\n",
                    WiFi.localIP().toString().c_str(), WiFi.RSSI(), millis() - t0);
      IPAddress ip;
      Serial.printf("[NET]  DNS lookup google.com: %s\n",
                    WiFi.hostByName("google.com", ip) ? ip.toString().c_str() : "FAILED");
    } else {
      Serial.printf("[WIFI] CONNECT FAILED (status=%d)\n", WiFi.status());
    }
  }
  Serial.println("\n===== TEST DONE =====");
}

void loop() {
  static unsigned long last = 0;
  if (millis() - last > 5000) {
    last = millis();
    Serial.printf("alive  uptime=%lus  heap=%u\n", millis() / 1000, ESP.getFreeHeap());
  }
}
