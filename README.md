# BF Configurator (`bfconfig`)

Native Betaflight MSP v1 configurator for **DJI Goggles 3** (`tinkerglass` schema-3 mod, `v0.1.2`).

> **Status:** **Alpha / host-tested via mock FC + ASan/UBSan (awaiting live USB-C OTG test on Goggles 3).**
> Always remove propellers before connecting a flight controller over USB or changing configuration.

Runs as a lightweight standalone C binary using `tg_ui` (popup card over `core.display`) and the goggles' 5-way joystick — no browser, no `dji_glasses` preload hook, and no continuous flash writes.

## Screenshots

| Status (Connected) | Armed Write-Lock Interlock |
|---|---|
| ![Status Connected](screenshots/01-status-connected.png) | ![Status Armed](screenshots/02-status-armed.png) |

| VTX Editing | Rates |
|---|---|
| ![VTX Editing](screenshots/03-vtx-editing.png) | ![Rates](screenshots/04-rates.png) |

| PID | Pilot / Craft Name Editor |
|---|---|
| ![PID](screenshots/05-pid.png) | ![Name Editor](screenshots/08-edit-name.png) |

| Actions | DFU Confirmation |
|---|---|
| ![Actions](screenshots/06-actions.png) | ![DFU Confirmation](screenshots/07-confirm-dfu.png) |

## Features (`v0.1.2`)

- **Status & Pilot / Craft Name:** serial port state (`Waiting for USB FC…` / `Connected`), Betaflight variant/version/API & board target (`MSP_API_VERSION`, `MSP_FC_VARIANT`, `MSP_FC_VERSION`, `MSP_BOARD_INFO`), battery voltage/current/mAh/RSSI (`MSP_ANALOG`), CPU load & active profiles, decoded arming disable flags (`MSP_STATUS_EX` with `MSP_STATUS` fallback), plus a 16-character **Pilot / Craft Name** editor (`MSP_NAME` / `MSP_SET_NAME`) with explicit `Save Name (EEPROM)`.
- **VTX:** read and edit band (`A/B/E/F/R`), channel (`1–8`), power level, and Pit Mode (`MSP_VTX_CONFIG` / `MSP_SET_VTX_CONFIG`, preserving the FC's VTX table untouched) with explicit `Apply` and `Save to EEPROM` (`MSP_EEPROM_WRITE`).
- **Rates & Throttle Limit:** Roll / Pitch / Yaw `RC Rate`, `Super Rate`, `Expo` plus **Throttle Limit** (`Off` / `Scale` / `Clip`, `1–100%` with `±1%` on `LEFT/RIGHT` and `±5%` on `UP/DOWN`) via `MSP_RC_TUNING` / `MSP_SET_RC_TUNING` (API 1.42+), preserving untouched TPA, throttle mid/expo, and rate-limit fields verbatim.
- **PID:** Roll / Pitch / Yaw `P`, `I`, `D` (`MSP_PID` / `MSP_SET_PID`), preserving non-RPY PID slots verbatim.
- **Actions:** `Save to EEPROM`, `Reboot FC`, and `Enter DFU` — each gated by a dedicated confirmation dialog (defaulting to `Cancel` for `Reboot FC` and `Enter DFU`).
- **ARMED Write-Lock Safety Interlock:** every `SET_*`, `MSP_EEPROM_WRITE`, and `MSP_REBOOT` (firmware or DFU) freshly queries FC arming status right before sending on the wire and fails closed (`Blocked: FC is ARMED`) if the aircraft is armed or status cannot be verified.
- **Non-blocking USB Serial Transport:** auto-probes `/dev/ttyACM0..3` and `/dev/ttyUSB0..3` (or `BFCONFIG_PORT` override for testing) at `115200 8N1 raw`, recovers cleanly from corrupted/truncated MSP frames, and detects cable unplug (`ENODEV`/`EIO`/`EPIPE`/`POLLHUP`) with automatic reconnect.

## 5-Way Joystick Controls

| Input | Browse Mode | Edit Mode | Name Editor Modal | Confirmation Dialog |
|---|---|---|---|---|
| `LEFT` / `RIGHT` | Switch tabs (`Status` / `VTX` / `Rates` / `PID` / `Actions`) | Adjust value (`-1` / `+1`) | Move cursor (`1..16`) | Switch `Confirm` / `Cancel` |
| `UP` / `DOWN` | Select row | Coarse adjust (`±5%` on Throttle Limit %, `±10` on Rates/PID) | Step character (`A–Z`, `0–9`, `-_.`, `a–z`, space) | — |
| `OK` | Edit row / Open Name Editor / Toggle Pit Mode / Apply | Commit edit locally | Accept name locally | Execute selected button |
| `BACK` | Exit app | Cancel edit & restore previous value | Cancel name edit | Cancel dialog |

## Installation

### From GitHub Release (tinkerglass Web App or CLI)

Because third-party releases are signed by GitHub Actions build provenance (not a core maintainer key), enable **Developer → Allow untrusted mods** in the tinkerglass web app, or pass `--allow-untrusted` in the CLI:

```sh
# 1. Fetch and verify the release from GitHub
./tg mod fetch https://github.com/kalabayevaltair/tinkerglass-mod-bfconfig

# 2. Try in RAM first (reverted by reboot or `./tg dev push --undo`)
./tg mod plan https://github.com/kalabayevaltair/tinkerglass-mod-bfconfig --temporary --allow-untrusted
./tg mod apply https://github.com/kalabayevaltair/tinkerglass-mod-bfconfig --temporary --allow-untrusted --confirm=<digest>
```

Verify the downloaded `tinkerglass-mod.zip` provenance independently with GitHub CLI:

```sh
gh attestation verify tinkerglass-mod.zip \
  --repo kalabayevaltair/tinkerglass-mod-bfconfig \
  --signer-workflow tinkerglass-org/tinkerglass/.github/workflows/mod-release.yml
```

### Local Development Checkout

Place this repository under `tinkerglass/mods-external/bfconfig`, then run from the `tinkerglass/` root:

```sh
# Run host C + TypeScript tests (mock FC over PTY/socketpair, armed barrier, reconnect, font-metric overlap audit)
pnpm exec tsx --test mods-external/bfconfig/test/bfconfig.test.ts

# Run the same suite under AddressSanitizer + UndefinedBehaviorSanitizer
TG_ASAN=1 pnpm exec tsx --test mods-external/bfconfig/test/bfconfig.test.ts

# Cross-compile for DJI Goggles 3 (aarch64-linux-android28, fw 01.00.1600)
./tg dev build --only=bfconfig

# Pack standalone schema-3 release archive (out/tinkerglass-mod.zip)
./tg dev pack --dir=mods-external/bfconfig
```

## License

[AGPL-3.0-or-later](LICENSE)
