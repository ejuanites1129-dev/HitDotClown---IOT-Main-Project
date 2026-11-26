# Hit the Clown ESP32 firmware

This Arduino IDE sketch runs the physical MVP game. The ESP32 creates and displays the LED sequence, reads the five piezo sensors, validates the order, tracks score and lives, and prints dashboard-ready JSON events over USB Serial.

## Default pin map

The defaults target a classic ESP32 DevKit or ESP32-WROOM board. Change the arrays at the top of `HitTheClown_ESP32.ino` if your board or wiring is different.

| Part | Target 1 | Target 2 | Target 3 | Target 4 | Target 5 |
| --- | ---: | ---: | ---: | ---: | ---: |
| LED GPIO | 13 | 14 | 16 | 17 | 18 |
| Piezo ADC GPIO | 32 | 33 | 34 | 35 | 36 / VP |

Start button: GPIO 27 to GND. The sketch uses the ESP32 internal pull-up resistor, so the button is active-low.

## Required wiring protection

Do not connect a piezo disc directly to an ESP32 pin. A hard impact can produce a voltage spike above the ESP32's safe input range.

For each piezo target, use this minimum input network:

1. Connect the piezo negative wire to ESP32 GND.
2. Place a 1 megaohm resistor between the piezo positive wire and GND.
3. Connect the piezo positive wire to its ADC pin through a 10 kilohm series resistor.
4. Clamp the ADC node to 0 V and 3.3 V with suitable low-leakage Schottky protection diodes, or use a purpose-built protected piezo input circuit.
5. Use a common ground between every sensor, LED supply, and the ESP32.

Connect each ordinary LED through a 220-330 ohm current-limiting resistor. Use a transistor or MOSFET driver if a target lamp needs more current than an ESP32 GPIO can safely supply.

## Upload with Arduino IDE

1. Install the ESP32 board package in Arduino IDE.
2. Open `HitTheClown_ESP32.ino`.
3. Select the correct ESP32 board and COM port.
4. Upload the sketch.
5. Open Serial Monitor at 115200 baud.
6. Press the physical start button.

## Game flow

1. The game waits in `READY`.
2. Pressing the physical start button creates a four-target sequence.
3. During `MEMORY PHASE`, the five target LEDs show the sequence one light at a time.
4. During `PLAYER TURN`, the strongest piezo impact is treated as the hit target.
5. A correct hit adds 10 points. A wrong hit subtracts 5 points and removes one life.
6. Completing a round adds one target to the sequence and starts the next level.
7. The player has 30 seconds of active player-turn time and three lives.
8. Completing the maximum ten-target sequence wins the game.

## Calibrate the piezo sensors

Every physical target behaves differently. Set `DEBUG_PIEZO_VALUES` to `true`, upload again, and watch the five values in Serial Monitor while:

- no target is moving;
- each clown is tapped gently;
- each clown is struck with the real game ball; and
- nearby clowns receive vibration from the same hit.

Set each value in `PIEZO_HIT_THRESHOLD` above idle and cross-talk readings but below a real direct-hit peak. Then set `DEBUG_PIEZO_VALUES` back to `false`.

## Dashboard integration data

The sketch prints one JSON object per Serial line. Examples:

```json
{"type":"target-active","target":2}
{"type":"sensor-hit","target":2,"value":1340}
{"type":"score","value":10}
{"type":"state","status":"PLAYER TURN","score":10,"time":29,"level":1,"lives":3,"sequenceLength":4,"playerPosition":1}
```

The ESP32 remains the authority for hit validation, score, lives, timer, and game state. A future Web Serial or WebSocket adapter in the laptop dashboard only needs to read these events and display them.
