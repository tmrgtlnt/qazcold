// QazCold: узел измерения температуры. ESP32-C3 Mini + AM2301 (DHT21).
// Подключение: VCC -> 3V3, DATA -> GPIO4, GND -> GND, резистор 10 кОм между DATA и 3V3.
// Библиотеки: "DHT sensor library" (Adafruit), ядро esp32 для Arduino.
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <DHT.h>

const char* WIFI_SSID  = "YOUR_WIFI";
const char* WIFI_PASS  = "YOUR_PASSWORD";
const char* API_URL    = "https://qazcold.onrender.com/api/telemetry";
const char* DEVICE_KEY = "YOUR_DEVICE_KEY";   // = QAZCOLD_DEVICE_KEY на сервере
const char* DEVICE_ID  = "ESP-013";           // = ID контроллера в карточке оборудования
const uint32_t PERIOD_MS = 60000;             // одно показание в минуту

DHT dht(4, DHT21);

void connectWifi() {
  if (WiFi.status() == WL_CONNECTED) return;
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  for (int i = 0; i < 40 && WiFi.status() != WL_CONNECTED; i++) delay(500);
}

float readTemperature() {                     // медиана трёх измерений
  float v[3]; int n = 0;
  for (int i = 0; i < 3; i++) {
    float t = dht.readTemperature(false, true);
    if (!isnan(t)) v[n++] = t;
    delay(2100);                              // период опроса AM2301 не менее 2 с
  }
  if (n == 0) return NAN;
  if (n < 3) return v[0];
  return max(min(v[0], v[1]), min(max(v[0], v[1]), v[2]));
}

void sendReading(float t) {
  WiFiClientSecure client;
  client.setInsecure();                       // для прототипа; в эксплуатации задайте setCACert()
  HTTPClient http;
  http.setTimeout(70000);                     // бесплатный Render просыпается до минуты
  if (!http.begin(client, API_URL)) return;
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-Device-Key", DEVICE_KEY);
  String value = isnan(t) ? "null" : String(t, 1);
  String body = String("{\"device_id\":\"") + DEVICE_ID + "\",\"temperature\":" + value + "}";
  int code = http.POST(body);
  Serial.printf("t=%s code=%d\n", value.c_str(), code);
  http.end();
}

void setup() { Serial.begin(115200); dht.begin(); }

void loop() {
  uint32_t t0 = millis();
  connectWifi();
  float t = readTemperature();
  if (WiFi.status() == WL_CONNECTED) sendReading(t);
  uint32_t spent = millis() - t0;
  if (spent < PERIOD_MS) delay(PERIOD_MS - spent);
}
