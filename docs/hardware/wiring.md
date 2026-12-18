# Model lane · Raspberry Pi 4

**Bench prototype only. Never attach to a real barrier or use for people.** Use two
light cardboard flaps and toy figures. No interlocks, safety-rated sensing or emergency
egress. No physical Pi has been tested. Use synthetic travel documents only.

## Shopping list (indicative UK prices, not live quotes)

| Item | Source | Allow |
|---|---|---:|
| Pi 4B 2 GB, microSD and official PSU | The Pi Hut | £60 |
| USB 2D HID scanner with PDF417 and QR support | UK barcode reseller / Amazon UK | £35 |
| Two SG90 micro servos and independent regulated 5 V 2 A supply | Pimoroni | £16 |
| Two HC-SR04 sensors, two microswitches | The Pi Hut | £10 |
| Breadboard, jumpers, 3 LEDs, resistors, transistor and active buzzer | CPC | £13 |
| Foamboard, tape and small brackets | Hobbycraft | £8 |
| **Total excluding optional camera** | | **£142** |

## Wiring

Power off first. BCM numbers below match `config/rpi-pins.json`. Join grounds;
do not tie external 5 V to the Pi supply. GPIO is **3.3 V only**.

| Device | BCM | Physical pins | Connections |
|---|---|---|---|
| Entry / exit servo signals | 12 / 13 | 32 / 33 | Motors on separate supply; 1000–2000 µs travel, calibrate unloaded |
| Closed end stops | 16 / 20 | 36 / 38 | Switch to GND, internal pull-ups; remove config keys if omitted |
| Green / amber / red | 17 / 27 / 22 | 11 / 13 / 15 | Each anode via 330 Ω, cathode GND |
| Buzzer | 23 | 16 | 1 kΩ to NPN base, emitter GND, collector to active piezo negative, positive 5 V |
| Entry-half trigger / echo | 5 / 6 | 29 / 31 | VCC 5 V, shared GND |
| Exit-half trigger / echo | 19 / 26 | 35 / 37 | VCC 5 V, shared GND |

For **each echo**, wire echo → 1 kΩ → GPIO and GPIO → 2 kΩ → GND.
Aim across two separate zones at a backstop over 450 mm away. Two occupied
zones are only a proxy for two figures. A missing echo is treated as empty.
USB scanner: US keyboard mode, Enter suffix. Set an explicit scanner-only
`/dev/input/by-id/...-event-kbd` if auto-detection fails. Optional CSI camera:
connect with power off and enable in config for capture only. The matcher only
understands stub tokens, not photographs. No passport reader is fitted.

## Installation and checks

1. Use a dedicated Pi 4 on Raspberry Pi OS Lite 64-bit, with SSH, rsync,
   sudo and the pigpio C library available. This backend owns GPIO directly;
   deployment stops pigpiod. Do not share with other hardware services.
2. On the Pi create `/etc/egate/platform.env` root-only (0600) with
   `CUSS2_CLIENT_ID` and `CUSS2_CLIENT_SECRET` from your secret manager.
   Use the same environment on the workstation. Never store these in git.
3. From the workstation `export PI_HOST=pi@egate.local; make pi-deploy`.
   This mirrors the checkout to **dedicated** `/opt/egate` (deletes stale files),
   installs dependencies and starts `egate-platform` under systemd.
4. Stop the service before the physical check: on the Pi run
   `sudo systemctl stop egate-platform; cd /opt/egate; sudo npm run pi:smoke; sudo systemctl start egate-platform`.
   Verify both flaps and LEDs visually and scan a synthetic BCBP when prompted.
   `make pi-smoke-mock` on a laptop tests software only.
5. Forward `ssh -N -L 7700:127.0.0.1:7700 "$PI_HOST"`. In another terminal
   check `curl http://127.0.0.1:7700/health`. Verify that the platform reports
   the model Pi backend. On the workstation set `EGATE_DATA_DIR` to an
   isolated copy of `data/` and set both `requirePassport` and `requireFace`
   to false in its `gate.json` for this scanner-only model. With both client
   variables from step 2 exported, run the same controller using
   `CUSS2_URL=http://127.0.0.1:7700 GATE_PLATFORM=cuss2 npm run gate`.
   Move the figure in after entry opens and remove it when exit opens.
   Stop power immediately if a servo stalls.
