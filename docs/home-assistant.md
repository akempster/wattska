# Home Assistant sensors (MQTT)

The server can publish the live ride to an MQTT broker. Home Assistant then shows it as a device called **Neutron**, through MQTT discovery, with nothing to add by hand. It is off until you set a broker address, and it only publishes: nothing in Home Assistant can control the ride.

With [logins](logins.md) on, only the owner's rides, and those by anyone not signed in, are published.

## Set up

You need an MQTT broker, Home Assistant 2024.11 or newer, and Home Assistant's MQTT integration connected to that broker.

1. On the broker, make a user for neutron. If you use access rules, it needs to write to `neutron/#` and `homeassistant/device/neutron/config`.
2. Add the broker to `.env` (git-ignored; keep it at mode 600):
   ```bash
   NEUTRON_MQTT_URL=mqtt://broker.home.example.org:1883
   NEUTRON_MQTT_USER=neutron
   NEUTRON_MQTT_PASSWORD=
   ```
   The address must be reachable from inside the `neutron` container, so not `localhost`.
3. Recreate the app with `docker compose up -d`.
4. Check that `/api/health` says `"mqtt":"connected"`. If it says `disconnected`, the reason is in `docker compose logs neutron` (look for `mqtt:`).

| Setting | Default | Meaning |
|---|---|---|
| `NEUTRON_MQTT_URL` | empty (off) | `mqtt://host:1883`, or `mqtts://host:8883` for TLS with a certificate the server trusts |
| `NEUTRON_MQTT_USER`, `NEUTRON_MQTT_PASSWORD` | empty | Broker login |
| `NEUTRON_MQTT_DISCOVERY_PREFIX` | `homeassistant` | Change only if you changed it in Home Assistant |
| `NEUTRON_MQTT_TOPIC` | `neutron` | Root topic and device id: letters, digits, `_` and `-`. Give a second server its own |
| `NEUTRON_MQTT_TEST_RIDES` | `0` | `1` also publishes simulator and replay rides, for trying out automations |

## Sensors

| Sensor | Unit | Notes |
|---|---|---|
| Ride (on/off) | | On while riding or paused |
| Ride state | | `idle`, `ready` (at the start line), `riding`, `paused`, `finished` |
| Power, Power 3 s | W | |
| Heart rate | bpm | |
| Heart rate zone | | To one decimal; needs your max heart rate in Settings → Rider |
| Cadence | rpm | |
| Speed | km/h | |
| Grade | % | The road's, not the trainer's scaled one |
| Distance | km | |
| Moving time | s | |

- Readings go out every 2 s at most, and a change of ride state at once.
- If the riding device goes quiet for 15 s, the readings become *unknown*. After 5 minutes the ride state goes to `idle`.
- If the server stops, all the sensors become *unavailable*.
- Home Assistant's recorder keeps the history, heart rate included. To keep it out, exclude those entities in the recorder's settings.

## Example: a fan that follows heart rate

Use your own fan, and check the entity ids on the Neutron device's page.

```yaml
alias: Ride fan
mode: restart
triggers:
  - trigger: state
    entity_id: binary_sensor.neutron_ride
  - trigger: state
    entity_id: sensor.neutron_heart_rate
conditions: []
actions:
  - choose:
      # Only a real "off" stops the fan, not a short loss of the server.
      - conditions: "{{ is_state('binary_sensor.neutron_ride', 'off') }}"
        sequence:
          - action: fan.turn_off
            target: { entity_id: fan.example }
      - conditions: "{{ is_state('binary_sensor.neutron_ride', 'on') and has_value('sensor.neutron_heart_rate') }}"
        sequence:
          - action: fan.set_percentage
            target: { entity_id: fan.example }
            data:
              percentage: >
                {% set hr = states('sensor.neutron_heart_rate') | int %}
                {{ 30 if hr < 110 else 60 if hr < 140 else 100 }}
```

## Remove it

Clear `NEUTRON_MQTT_URL` and recreate the app. The sensors stay as *unavailable* until you publish an empty retained message to `homeassistant/device/neutron/config`:

```bash
mosquitto_pub -h <broker> -u <user> -P <password> -t homeassistant/device/neutron/config -r -n
```
