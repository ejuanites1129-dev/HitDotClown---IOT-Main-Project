#include <Arduino.h>
#include <esp_system.h>

// HIT THE CLOWN - ESP32 MVP firmware
// Target numbers in the code are 0-4. Printed target numbers are 1-5.

// -----------------------------------------------------------------------------
// PIN CONFIGURATION - change these values to match your wiring.
// This default map is for a classic ESP32 DevKit / ESP32-WROOM board.
// -----------------------------------------------------------------------------
constexpr uint8_t TARGET_COUNT = 5;

constexpr uint8_t LED_PINS[TARGET_COUNT] = {13, 14, 16, 17, 18};
constexpr uint8_t PIEZO_PINS[TARGET_COUNT] = {32, 33, 34, 35, 36};
constexpr uint8_t START_BUTTON_PIN = 27;

// Set to LOW if your LED driver circuit is active-low.
constexpr uint8_t LED_ON_STATE = HIGH;
constexpr uint8_t LED_OFF_STATE = LOW;

// -----------------------------------------------------------------------------
// GAME SETTINGS
// -----------------------------------------------------------------------------
constexpr uint8_t INITIAL_SEQUENCE_LENGTH = 4;
constexpr uint8_t MAX_SEQUENCE_LENGTH = 10;
constexpr uint8_t INITIAL_LIVES = 3;
constexpr int CORRECT_HIT_POINTS = 10;
constexpr int WRONG_HIT_POINTS = -5;
constexpr uint32_t GAME_TIME_MS = 30000;

constexpr uint32_t MEMORY_LEAD_IN_MS = 700;
constexpr uint32_t TARGET_LIGHT_MS = 650;
constexpr uint32_t TARGET_GAP_MS = 250;
constexpr uint32_t HIT_FEEDBACK_MS = 130;

// Start here, then calibrate every target using DEBUG_PIEZO_VALUES.
// analogRead() uses a 12-bit value (0-4095) in this sketch.
constexpr uint16_t PIEZO_HIT_THRESHOLD[TARGET_COUNT] = {
  800, 800, 800, 800, 800
};
constexpr uint16_t PIEZO_RESET_THRESHOLD = 180;
constexpr uint32_t PIEZO_GLOBAL_COOLDOWN_MS = 180;
constexpr uint32_t BUTTON_DEBOUNCE_MS = 45;

// Set true while calibrating. Open Serial Monitor at 115200 baud.
constexpr bool DEBUG_PIEZO_VALUES = false;

enum class GameState : uint8_t {
  READY,
  MEMORY_PHASE,
  PLAYER_TURN,
  HIT_FEEDBACK,
  WRONG_FEEDBACK,
  ROUND_COMPLETE,
  GAME_OVER,
  VICTORY
};

GameState gameState = GameState::READY;

uint8_t targetSequence[MAX_SEQUENCE_LENGTH];
uint8_t sequenceLength = 0;
uint8_t playerPosition = 0;
uint8_t level = 1;
uint8_t lives = INITIAL_LIVES;
int score = 0;

uint32_t remainingPlayTimeMs = GAME_TIME_MS;
uint32_t playerTurnStartedAt = 0;
bool playerTimerRunning = false;
uint16_t lastReportedSecond = UINT16_MAX;

bool piezoArmed[TARGET_COUNT] = {true, true, true, true, true};
uint32_t lastAcceptedHitAt = 0;

bool lastRawButtonPressed = false;
bool stableButtonPressed = false;
uint32_t buttonChangedAt = 0;
uint32_t lastDebugPrintAt = 0;

// -----------------------------------------------------------------------------
// FORWARD DECLARATIONS
// -----------------------------------------------------------------------------
void allTargetsOff();
void startNewGame();
void showSequence();
void finishGame(bool won);
void emitGameState(const char *status);

// -----------------------------------------------------------------------------
// BASIC HARDWARE CONTROL
// -----------------------------------------------------------------------------
void setTargetLed(uint8_t targetIndex, bool enabled) {
  if (targetIndex >= TARGET_COUNT) return;
  digitalWrite(LED_PINS[targetIndex], enabled ? LED_ON_STATE : LED_OFF_STATE);
}

void allTargetsOff() {
  for (uint8_t i = 0; i < TARGET_COUNT; i++) {
    setTargetLed(i, false);
  }
}

void flashTarget(uint8_t targetIndex, uint8_t flashes) {
  for (uint8_t i = 0; i < flashes; i++) {
    setTargetLed(targetIndex, true);
    delay(HIT_FEEDBACK_MS);
    setTargetLed(targetIndex, false);
    delay(70);
  }
}

void flashAllTargets(uint8_t flashes, uint16_t onTimeMs, uint16_t offTimeMs) {
  for (uint8_t flash = 0; flash < flashes; flash++) {
    for (uint8_t i = 0; i < TARGET_COUNT; i++) setTargetLed(i, true);
    delay(onTimeMs);
    allTargetsOff();
    delay(offTimeMs);
  }
}

// -----------------------------------------------------------------------------
// SERIAL JSON EVENTS
// These messages are ready for a later Serial, WebSocket, or Wi-Fi bridge.
// One complete JSON object is printed per line.
// -----------------------------------------------------------------------------
uint16_t remainingSeconds() {
  uint32_t timeLeft = remainingPlayTimeMs;

  if (playerTimerRunning) {
    const uint32_t elapsed = millis() - playerTurnStartedAt;
    timeLeft = elapsed >= remainingPlayTimeMs ? 0 : remainingPlayTimeMs - elapsed;
  }

  return static_cast<uint16_t>((timeLeft + 999) / 1000);
}

void emitGameState(const char *status) {
  Serial.printf(
    "{\"type\":\"state\",\"status\":\"%s\",\"score\":%d,\"time\":%u,"
    "\"level\":%u,\"lives\":%u,\"sequenceLength\":%u,\"playerPosition\":%u}\n",
    status,
    score,
    static_cast<unsigned int>(remainingSeconds()),
    static_cast<unsigned int>(level),
    static_cast<unsigned int>(lives),
    static_cast<unsigned int>(sequenceLength),
    static_cast<unsigned int>(playerPosition)
  );
}

void emitTargetActivated(uint8_t targetIndex) {
  Serial.printf(
    "{\"type\":\"target-active\",\"target\":%u}\n",
    static_cast<unsigned int>(targetIndex + 1)
  );
}

void emitSensorHit(uint8_t targetIndex, uint16_t sensorValue) {
  Serial.printf(
    "{\"type\":\"sensor-hit\",\"target\":%u,\"value\":%u}\n",
    static_cast<unsigned int>(targetIndex + 1),
    static_cast<unsigned int>(sensorValue)
  );
}

void emitScore() {
  Serial.printf("{\"type\":\"score\",\"value\":%d}\n", score);
}

// -----------------------------------------------------------------------------
// START BUTTON
// The button is wired between GPIO 27 and GND, using INPUT_PULLUP.
// -----------------------------------------------------------------------------
bool startButtonWasPressed() {
  const bool rawPressed = digitalRead(START_BUTTON_PIN) == LOW;

  if (rawPressed != lastRawButtonPressed) {
    lastRawButtonPressed = rawPressed;
    buttonChangedAt = millis();
  }

  if ((millis() - buttonChangedAt) >= BUTTON_DEBOUNCE_MS &&
      rawPressed != stableButtonPressed) {
    stableButtonPressed = rawPressed;
    return stableButtonPressed;
  }

  return false;
}

// -----------------------------------------------------------------------------
// SEQUENCE GENERATION
// Level 1 starts with four targets. Each completed level adds one target.
// Consecutive duplicate targets are avoided to make the lights easy to read.
// -----------------------------------------------------------------------------
uint8_t randomTarget(uint8_t previousTarget) {
  uint8_t target = static_cast<uint8_t>(random(TARGET_COUNT));

  while (TARGET_COUNT > 1 && target == previousTarget) {
    target = static_cast<uint8_t>(random(TARGET_COUNT));
  }

  return target;
}

void generateOpeningSequence() {
  sequenceLength = INITIAL_SEQUENCE_LENGTH;

  for (uint8_t i = 0; i < sequenceLength; i++) {
    const uint8_t previous = i == 0 ? TARGET_COUNT : targetSequence[i - 1];
    targetSequence[i] = randomTarget(previous);
  }
}

void addTargetToSequence() {
  if (sequenceLength >= MAX_SEQUENCE_LENGTH) return;

  const uint8_t previous = sequenceLength == 0
    ? TARGET_COUNT
    : targetSequence[sequenceLength - 1];

  targetSequence[sequenceLength] = randomTarget(previous);
  sequenceLength++;
}

// -----------------------------------------------------------------------------
// PLAYER TIMER
// Only the player's turn uses the 30-second timer. Memory playback is paused.
// -----------------------------------------------------------------------------
void beginPlayerTimer() {
  playerTurnStartedAt = millis();
  playerTimerRunning = true;
  lastReportedSecond = remainingSeconds();
}

bool pausePlayerTimer() {
  if (!playerTimerRunning) return remainingPlayTimeMs > 0;

  const uint32_t elapsed = millis() - playerTurnStartedAt;
  remainingPlayTimeMs = elapsed >= remainingPlayTimeMs
    ? 0
    : remainingPlayTimeMs - elapsed;
  playerTimerRunning = false;

  return remainingPlayTimeMs > 0;
}

bool playerTimeExpired() {
  if (!playerTimerRunning) return remainingPlayTimeMs == 0;
  return (millis() - playerTurnStartedAt) >= remainingPlayTimeMs;
}

// -----------------------------------------------------------------------------
// PIEZO HIT DETECTION
// The strongest sensor above its threshold wins. This helps reject mechanical
// cross-talk when one ball impact vibrates more than one clown target.
// -----------------------------------------------------------------------------
void clearPiezoSpikes() {
  const uint32_t startedAt = millis();

  while ((millis() - startedAt) < 120) {
    for (uint8_t i = 0; i < TARGET_COUNT; i++) {
      analogRead(PIEZO_PINS[i]);
    }
    delay(2);
  }

  for (uint8_t i = 0; i < TARGET_COUNT; i++) {
    piezoArmed[i] = analogRead(PIEZO_PINS[i]) <= PIEZO_RESET_THRESHOLD;
  }
}

int8_t readHitTarget(uint16_t &winningValue) {
  if ((millis() - lastAcceptedHitAt) < PIEZO_GLOBAL_COOLDOWN_MS) return -1;

  uint16_t readings[TARGET_COUNT];
  int8_t winningTarget = -1;
  winningValue = 0;

  for (uint8_t i = 0; i < TARGET_COUNT; i++) {
    readings[i] = analogRead(PIEZO_PINS[i]);

    if (readings[i] <= PIEZO_RESET_THRESHOLD) piezoArmed[i] = true;

    if (piezoArmed[i] &&
        readings[i] >= PIEZO_HIT_THRESHOLD[i] &&
        readings[i] > winningValue) {
      winningTarget = static_cast<int8_t>(i);
      winningValue = readings[i];
    }
  }

  if (winningTarget < 0) return -1;

  // Disarm every sensor that spiked during this impact. They rearm only after
  // their signals fall below PIEZO_RESET_THRESHOLD.
  for (uint8_t i = 0; i < TARGET_COUNT; i++) {
    if (readings[i] >= PIEZO_HIT_THRESHOLD[i]) piezoArmed[i] = false;
  }

  lastAcceptedHitAt = millis();
  emitSensorHit(static_cast<uint8_t>(winningTarget), winningValue);
  return winningTarget;
}

void printPiezoDebugValues() {
  if (!DEBUG_PIEZO_VALUES || (millis() - lastDebugPrintAt) < 150) return;
  lastDebugPrintAt = millis();

  Serial.print("PIEZO");
  for (uint8_t i = 0; i < TARGET_COUNT; i++) {
    Serial.printf(
      " T%u=%u",
      static_cast<unsigned int>(i + 1),
      static_cast<unsigned int>(analogRead(PIEZO_PINS[i]))
    );
  }
  Serial.println();
}

// -----------------------------------------------------------------------------
// GAME FLOW
// -----------------------------------------------------------------------------
void showSequence() {
  gameState = GameState::MEMORY_PHASE;
  playerTimerRunning = false;
  playerPosition = 0;
  allTargetsOff();
  emitGameState("MEMORY PHASE");
  delay(MEMORY_LEAD_IN_MS);

  for (uint8_t i = 0; i < sequenceLength; i++) {
    const uint8_t target = targetSequence[i];
    setTargetLed(target, true);
    emitTargetActivated(target);
    delay(TARGET_LIGHT_MS);
    setTargetLed(target, false);
    delay(TARGET_GAP_MS);
  }

  clearPiezoSpikes();
  gameState = GameState::PLAYER_TURN;
  beginPlayerTimer();
  emitGameState("PLAYER TURN");
}

void startNewGame() {
  allTargetsOff();
  score = 0;
  level = 1;
  lives = INITIAL_LIVES;
  playerPosition = 0;
  remainingPlayTimeMs = GAME_TIME_MS;
  playerTimerRunning = false;
  lastReportedSecond = UINT16_MAX;
  lastAcceptedHitAt = 0;

  for (uint8_t i = 0; i < TARGET_COUNT; i++) piezoArmed[i] = true;

  generateOpeningSequence();
  Serial.println("{\"type\":\"game-start\"}");
  emitScore();
  showSequence();
}

void finishGame(bool won) {
  pausePlayerTimer();
  playerTimerRunning = false;
  allTargetsOff();

  if (won) {
    gameState = GameState::VICTORY;
    flashAllTargets(4, 120, 80);
    emitGameState("VICTORY");
  } else {
    gameState = GameState::GAME_OVER;
    flashAllTargets(3, 220, 150);
    emitGameState("GAME OVER");
  }
}

void processCorrectHit(uint8_t targetIndex) {
  gameState = GameState::HIT_FEEDBACK;
  score += CORRECT_HIT_POINTS;
  playerPosition++;
  emitScore();
  emitGameState("HIT!");
  flashTarget(targetIndex, 2);

  if (playerTimeExpired()) {
    finishGame(false);
    return;
  }

  if (playerPosition < sequenceLength) {
    gameState = GameState::PLAYER_TURN;
    emitGameState("PLAYER TURN");
    return;
  }

  if (!pausePlayerTimer()) {
    finishGame(false);
    return;
  }

  gameState = GameState::ROUND_COMPLETE;
  emitGameState("ROUND COMPLETE");

  if (sequenceLength >= MAX_SEQUENCE_LENGTH) {
    finishGame(true);
    return;
  }

  level++;
  addTargetToSequence();
  flashAllTargets(2, 100, 90);
  delay(450);
  showSequence();
}

void processWrongHit(uint8_t targetIndex) {
  gameState = GameState::WRONG_FEEDBACK;
  score += WRONG_HIT_POINTS;
  lives--;
  emitScore();
  emitGameState("WRONG TARGET");

  setTargetLed(targetIndex, true);
  delay(70);
  setTargetLed(targetIndex, false);
  delay(70);
  flashAllTargets(2, 65, 65);

  if (lives == 0 || playerTimeExpired()) {
    finishGame(false);
    return;
  }

  gameState = GameState::PLAYER_TURN;
  emitGameState("PLAYER TURN");
}

void processTargetHit(uint8_t targetIndex) {
  const uint8_t expectedTarget = targetSequence[playerPosition];

  if (targetIndex == expectedTarget) {
    processCorrectHit(targetIndex);
  } else {
    processWrongHit(targetIndex);
  }
}

// -----------------------------------------------------------------------------
// ARDUINO ENTRY POINTS
// -----------------------------------------------------------------------------
void setup() {
  Serial.begin(115200);
  delay(250);

  for (uint8_t i = 0; i < TARGET_COUNT; i++) {
    pinMode(LED_PINS[i], OUTPUT);
    pinMode(PIEZO_PINS[i], INPUT);
  }

  pinMode(START_BUTTON_PIN, INPUT_PULLUP);
  analogReadResolution(12);
  randomSeed(esp_random());
  allTargetsOff();

  Serial.println();
  Serial.println("HIT THE CLOWN - ESP32 READY");
  Serial.println("Press the physical START button.");
  emitGameState("READY");
}

void loop() {
  if (startButtonWasPressed() &&
      (gameState == GameState::READY ||
       gameState == GameState::GAME_OVER ||
       gameState == GameState::VICTORY)) {
    startNewGame();
  }

  if (gameState == GameState::PLAYER_TURN) {
    if (playerTimeExpired()) {
      finishGame(false);
      return;
    }

    const uint16_t currentSecond = remainingSeconds();
    if (currentSecond != lastReportedSecond) {
      lastReportedSecond = currentSecond;
      emitGameState("PLAYER TURN");
    }

    uint16_t sensorValue = 0;
    const int8_t hitTarget = readHitTarget(sensorValue);

    if (hitTarget >= 0) {
      processTargetHit(static_cast<uint8_t>(hitTarget));
    }
  } else if (gameState == GameState::READY ||
             gameState == GameState::GAME_OVER ||
             gameState == GameState::VICTORY) {
    printPiezoDebugValues();
  }

  delay(1);
}
