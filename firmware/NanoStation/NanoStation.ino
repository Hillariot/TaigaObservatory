#include <DHT.h>
#include <SoftwareSerial.h>

#define TAIGA_OLED 0
#if TAIGA_OLED
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
Adafruit_SSD1306 screen(128, 64, &Wire, -1);
bool screenReady = false;
#endif

DHT canopy(4, DHT11);
DHT moss(5, DHT11);
DHT shoreline(6, DHT11);
DHT* const sensors[] = { &canopy, &moss, &shoreline };
SoftwareSerial bridge(2, 3);  // D2 RX unused, D3 TX through 3.3 V level shifting.
const unsigned long sampleMs = 10000UL;
unsigned long lastSample = 0;

void printValue(Print& output, float value) {
  if (isnan(value)) output.print('-');
  else output.print(value, 1);
}

void setup() {
  bridge.begin(9600);
  Serial.begin(9600);
  for (DHT* sensor : sensors) sensor->begin();
#if TAIGA_OLED
  screenReady = screen.begin(SSD1306_SWITCHCAPVCC, 0x3C);
  if (screenReady) {
    screen.setTextColor(SSD1306_WHITE);
    screen.setTextSize(1);
  }
#endif
}

void loop() {
  const unsigned long now = millis();
  if (now - lastSample < sampleMs) return;
  lastSample = now;
  float temperatures[3];
  float humidity[3];
  for (uint8_t i = 0; i < 3; ++i) {
    temperatures[i] = sensors[i]->readTemperature();
    humidity[i] = sensors[i]->readHumidity();
  }
  bridge.print(F("TAIGA"));
  for (uint8_t i = 0; i < 3; ++i) {
    bridge.print(',');
    printValue(bridge, temperatures[i]);
    bridge.print(',');
    printValue(bridge, humidity[i]);
  }
  bridge.println();
  Serial.println(F("TAIGA frame sent"));
#if TAIGA_OLED
  if (screenReady) {
    screen.clearDisplay();
    screen.setCursor(0, 0);
    screen.println(F("TAIGA OBSERVATORY"));
    for (uint8_t i = 0; i < 3; ++i) {
      screen.print(i + 1);
      screen.print(F(": "));
      printValue(screen, temperatures[i]);
      screen.print(F(" C / "));
      printValue(screen, humidity[i]);
      screen.println(F(" %"));
    }
    screen.display();
  }
#endif
}
