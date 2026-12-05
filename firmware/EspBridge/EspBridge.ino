#include <ESP8266WiFi.h>
#include <ESP8266HTTPClient.h>
#include <ESP8266WebServer.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>
#if __has_include("secrets.h")
#include "secrets.h"
#else
#include "secrets.example.h"
#endif

constexpr unsigned long pushMs = 20000UL;
constexpr unsigned long freshnessMs = 60000UL;
const char* const sensorIds[] = { "canopy-t", "canopy-h", "moss-t", "moss-h", "water-t", "water-h" };
ESP8266WebServer server(80);
char line[96];
size_t used = 0;
bool discard = false;
String latest;
unsigned long receivedAt = 0;
unsigned long lastAttempt = 0;

void parseFrame(char* frame) {
  if (strncmp(frame, "TAIGA,", 6) != 0) return;
  float values[6];
  char* field = frame + 6;
  for (int i = 0; i < 6; ++i) {
    char* comma = strchr(field, ',');
    if ((i < 5 && comma == nullptr) || (i == 5 && comma != nullptr)) return;
    if (comma) *comma = '\0';
    if (strcmp(field, "-") == 0) values[i] = NAN;
    else {
      char* end = nullptr;
      values[i] = strtof(field, &end);
      if (end == field || *end != '\0' || !isfinite(values[i])) return;
    }
    if (comma) field = comma + 1;
  }
  String packet = F("{\"readings\":[");
  packet.reserve(460);
  for (int i = 0; i < 6; ++i) {
    if (i) packet += ',';
    packet += F("{\"sensorId\":\"");
    packet += sensorIds[i];
    packet += F("\",\"value\":");
    if (isnan(values[i])) packet += F("null,\"valid\":false}");
    else { packet += String(values[i], 1); packet += '}'; }
  }
  packet += F("]}");
  latest = packet;
  receivedAt = millis();
}

void readFrames() {
  while (Serial.available()) {
    const char c = Serial.read();
    if (c == '\r') continue;
    if (c == '\n') {
      if (!discard) { line[used] = '\0'; parseFrame(line); }
      used = 0;
      discard = false;
    } else if (used < sizeof(line) - 1) line[used++] = c;
    else discard = true;
  }
}

bool fresh() {
  return latest.length() > 0 && millis() - receivedAt < freshnessMs;
}

void setup() {
  Serial.begin(9600);
  Serial.setDebugOutput(false);
  WiFi.persistent(false);
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  if (ENABLE_POLL) {
    server.on("/telemetry", HTTP_GET, []() {
      if (fresh()) server.send(200, "application/json", latest);
      else server.send(503, "application/json", "{\"status\":\"no-fresh-frame\"}");
    });
    server.begin();
  }
}

void loop() {
  readFrames();
  if (ENABLE_POLL) server.handleClient();
  const auto now = millis();
  if (ENABLE_PUSH && WiFi.status() == WL_CONNECTED && fresh() && now - lastAttempt >= pushMs) {
    lastAttempt = now;
    WiFiClient wifi;
    HTTPClient http;
    if (http.begin(wifi, INGEST_URL)) {
      http.setConnectTimeout(2500);
      http.setTimeout(3500);
      http.addHeader("Content-Type", "application/json");
      http.addHeader("X-Device-Key", DEVICE_KEY);
      const int status = http.POST(latest);
      if (status != 202) Serial.printf("Telemetry HTTP %d\n", status);
      http.end();
    }
  }
  delay(2);
}
