// Host test suite for bfconfig (Betaflight Configurator mod).
// Runs natively on Linux with cc (and under ASan/UBSan when TG_ASAN=1).
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { validateManifest } from "../../../host/core/src/mod/manifest.ts";
import { killAll, tmpDir } from "../../../host/leftovers.ts";
import { ccSanitized, linuxC } from "../../../host/testing.ts";

const { after, before, test } = linuxC;

const MOD = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO = resolve(MOD, "../..");
const FONTS = join(REPO, "device/lib/ui/font");
const TMP = tmpDir("bfconfig-");

const DRIVER_BIN = join(TMP, "bfconfig_test_driver");
const APP_BIN = join(TMP, "bfconfig");
const MOCK_PTY_BIN = join(TMP, "mock_fc_pty");

function compileMulti(bin: string, srcs: string[], extraFlags: string[] = []): void {
  const asan = process.env.TG_ASAN === "1" ? ["-fsanitize=address,undefined", "-fno-sanitize-recover=all"] : [];
  execFileSync("cc", [
    ...asan,
    "-DTG_HOST",
    "-O1",
    "-Wall",
    "-Wextra",
    "-Werror",
    "-Wno-unused-parameter",
    "-Wno-format-truncation",
    "-std=gnu11",
    "-I", join(REPO, "device/sdk"),
    "-I", join(REPO, "device/runtime/common"),
    "-I", join(REPO, "device/lib/ui"),
    "-I", MOD,
    ...extraFlags,
    "-o", bin,
    ...srcs,
    "-lm",
    "-lpthread",
  ], { stdio: "inherit" });
}

before(() => {
  const uiSrcs = [
    join(REPO, "device/lib/ui/ui.c"),
    join(REPO, "device/lib/ui/draw.c"),
    join(REPO, "device/runtime/common/tgc.c"),
  ];
  compileMulti(DRIVER_BIN, [
    join(MOD, "test/bfconfig_test_driver.c"),
    join(MOD, "test/mock_fc.c"),
    join(MOD, "msp.c"),
    join(MOD, "ui.c"),
    ...uiSrcs,
  ]);
  compileMulti(APP_BIN, [
    join(MOD, "main.c"),
    join(MOD, "msp.c"),
    join(MOD, "ui.c"),
    ...uiSrcs,
  ]);
  compileMulti(MOCK_PTY_BIN, [
    join(MOD, "test/mock_fc_pty.c"),
    join(MOD, "test/mock_fc.c"),
    join(MOD, "msp.c"),
  ]);
  // Smoke-check ccSanitized helper import stays referenced cleanly.
  assert.equal(typeof ccSanitized, "function");
});

after(() => rmSync(TMP, { recursive: true, force: true }));

interface MockProc {
  proc: ChildProcess;
  ptyPath: string;
  send: (cmd: string) => Promise<string>;
  stop: () => Promise<string>;
}

async function startMockPty(args: string[] = []): Promise<MockProc> {
  const proc = spawn(MOCK_PTY_BIN, args, { stdio: ["pipe", "pipe", "inherit"] });
  const rl = createInterface({ input: proc.stdout! });
  const lines: string[] = [];
  let waitLine: ((line: string) => void) | null = null;

  rl.on("line", (line) => {
    if (waitLine) {
      const fn = waitLine;
      waitLine = null;
      fn(line);
    } else {
      lines.push(line);
    }
  });

  const nextLine = (): Promise<string> => new Promise((resolveLine, rejectLine) => {
    if (lines.length > 0) {
      resolveLine(lines.shift()!);
      return;
    }
    const timer = setTimeout(() => rejectLine(new Error("mock_fc_pty line timeout")), 5000);
    waitLine = (line) => { clearTimeout(timer); resolveLine(line); };
  });

  const first = await nextLine();
  assert.match(first, /^PTY=\/dev\/pts\/\d+$/, `unexpected mock_fc_pty greeting: ${first}`);
  const ptyPath = first.slice(4);

  return {
    proc,
    ptyPath,
    send: async (cmd: string) => {
      proc.stdin!.write(`${cmd}\n`);
      return nextLine();
    },
    stop: async () => {
      let stats = "";
      try {
        proc.stdin!.write("quit\n");
        stats = await nextLine();
      } catch {
        // Process may already be exiting.
      } finally {
        rl.close();
        await killAll([proc]);
      }
      return stats;
    },
  };
}

function makeTestRoot(): string {
  const root = mkdtempSync(join(TMP, "root-"));
  for (const d of ["config", "run/display", "log"]) {
    mkdirSync(join(root, "data/tinkerglass", d), { recursive: true });
  }
  return root;
}

test("mod.json satisfies schema 3 manifest validation", () => {
  const raw = JSON.parse(readFileSync(join(MOD, "mod.json"), "utf8"));
  const m = validateManifest(raw, join(MOD, "mod.json"));
  assert.equal(m.schema, 3);
  assert.equal(m.id, "bfconfig");
  assert.equal(m.name, "BF Configurator");
  assert.equal(m.version, "0.1.2");
  assert.deepEqual(m.authors, ["kalabayevaltair"]);
  assert.equal(m.links?.source, "https://github.com/kalabayevaltair/tinkerglass-mod-bfconfig");
  assert.ok(m.capabilities && m.capabilities.length >= 2);
  assert.ok(m.build?.bins?.bfconfig?.use?.includes("ui"));
  assert.ok(m.images && m.images.length >= 5);
  for (const img of m.images) {
    assert.ok(existsSync(join(MOD, img)), `missing declared screenshot: ${img}`);
  }
});

test("C unit, safety barrier, PTY read/modify/save, reconnect, and font-metric layout suite", () => {
  const root = makeTestRoot();
  const r = spawnSync(DRIVER_BIN, [], {
    env: { ...process.env, TG_ROOT: root, TG_UI_FONTS: FONTS, TG_UI_KEYS: "" },
    encoding: "utf8",
    timeout: 30000,
  });
  assert.equal(r.status, 0, `driver failed:\n${r.stdout}\n${r.stderr}`);
  assert.match(r.stdout, /ALL PASSED/);
});

test("E2E bfconfig binary drives VTX/Rates/PID edits and EEPROM save over PTY with TG_UI_DUMP", async () => {
  const mock = await startMockPty();
  const root = makeTestRoot();
  const dumpDir = mkdtempSync(join(TMP, "dump-"));
  try {
    // Key sequence:
    // 1. Start on Status (connected, row 0 = Pilot / Craft Name "BFQUAD"):
    //    OK (open Name Editor), UP ('B'->'C'), OK (commit "CFQUAD"), DOWN (row 1 = Save Name), OK (SET_NAME + EEPROM)
    // 2. RIGHT to VTX -> Band R->A, Channel 5->6, Pit ON, Save EEPROM
    // 3. RIGHT to Rates -> Roll RC Rate 100->101, Throttle Limit Scale->Clip, Limit Percent 95->89, Save EEPROM
    // 4. RIGHT to PID -> Roll P 45->46, Save EEPROM
    // 5. RIGHT to Actions -> Reboot FC -> Confirm dialog -> BACK (cancel) -> BACK (exit)
    const keys = [
      "OK", "UP", "OK",                                                 // Pilot Name "BFQUAD" -> "CFQUAD"
      "DOWN", "OK",                                                     // Row 1 Save Name (EEPROM)
      "RIGHT",                                                          // VTX tab
      "OK", "RIGHT", "OK",                                              // Band R -> A
      "DOWN", "OK", "RIGHT", "OK",                                      // Channel 5 -> 6
      "DOWN", "DOWN", "OK",                                             // Pit Mode OFF -> ON
      "DOWN", "DOWN", "OK",                                             // Save VTX to EEPROM
      "RIGHT",                                                          // Rates tab
      "OK", "RIGHT", "OK",                                              // Roll RC Rate 100 -> 101
      "DOWN", "DOWN", "DOWN", "DOWN", "DOWN", "DOWN", "DOWN", "DOWN", "DOWN", // Row 9 Throttle Limit
      "OK", "RIGHT", "OK",                                              // Scale -> Clip
      "DOWN", "OK", "DOWN", "LEFT", "OK",                               // Row 10 Limit Percent 95 -> 90 -> 89
      "DOWN", "DOWN", "OK",                                             // Row 12 Save Rates + Throttle Limit
      "RIGHT",                                                          // PID tab
      "OK", "RIGHT", "OK",                                              // Roll P 45 -> 46
      "DOWN", "DOWN", "DOWN", "DOWN", "DOWN", "DOWN", "DOWN", "DOWN", "DOWN", "DOWN", "OK", // Row 10 Save PID
      "RIGHT", "DOWN", "OK",                                            // Actions -> Reboot FC -> Confirm dialog
      "BACK", "BACK",                                                   // Cancel dialog -> Exit
    ].join(",");

    const r = spawnSync(APP_BIN, [], {
      env: {
        ...process.env,
        TG_ROOT: root,
        TG_UI_FONTS: FONTS,
        TG_UI_KEYS: keys,
        TG_UI_DUMP: join(dumpDir, "frame-%03d.ppm"),
        BFCONFIG_PORT: mock.ptyPath,
      },
      encoding: "utf8",
      timeout: 20000,
    });
    assert.equal(r.status, 0, `bfconfig failed:\n${r.stdout}\n${r.stderr}`);

    const stats = await mock.send("stats");
    assert.match(stats, /name=CFQUAD /, `unexpected Pilot Name state: ${stats}`);
    assert.match(stats, /band=1 ch=6 pwr=3 pit=1/, `unexpected VTX state: ${stats}`);
    assert.match(stats, /r_rc=101 /, `unexpected Rates state: ${stats}`);
    assert.match(stats, /tl_type=2 tl_pct=89 /, `unexpected Throttle Limit state: ${stats}`);
    assert.match(stats, /p_r=46 /, `unexpected PID state: ${stats}`);
    assert.match(stats, /set_name=1 set_vtx=1 set_rc=1 set_pid=1 eeprom=4 reboot=0 dfu=0/, `unexpected counters: ${stats}`);

    const frames = readdirSync(dumpDir).filter((f) => f.endsWith(".ppm")).sort();
    assert.ok(frames.length >= 10, `expected dumped PPM frames, got ${frames.length}`);
    const firstPpm = readFileSync(join(dumpDir, frames[frames.length - 1]));
    assert.equal(firstPpm.subarray(0, 13).toString("ascii"), "P6\n1920 1080\n");
  } finally {
    await mock.stop();
  }
});

test("E2E bfconfig binary refuses all writes while mock FC is ARMED", async () => {
  const mock = await startMockPty(["--armed"]);
  const root = makeTestRoot();
  try {
    // Status -> edit Pilot Name & try Save; VTX -> try Save; Rates -> edit Throttle Limit & try Save; Actions -> try DFU
    const keys = [
      "OK", "UP", "OK", "DOWN", "OK",               // Edit Pilot Name & Save Name (blocked!)
      "RIGHT",
      "DOWN", "DOWN", "DOWN", "DOWN", "DOWN", "OK", // VTX Save to EEPROM (blocked!)
      "RIGHT",                                      // Rates tab
      "DOWN", "DOWN", "DOWN", "DOWN", "DOWN", "DOWN", "DOWN", "DOWN", "DOWN", // Row 9 Throttle Limit
      "OK", "RIGHT", "OK",                          // Scale -> Clip locally
      "DOWN", "DOWN", "DOWN", "OK",                 // Row 12 Save Rates (blocked!)
      "RIGHT", "RIGHT",                             // Actions tab
      "DOWN", "DOWN", "OK",                         // Enter DFU (blocked!)
      "BACK",
    ].join(",");

    const r = spawnSync(APP_BIN, [], {
      env: {
        ...process.env,
        TG_ROOT: root,
        TG_UI_FONTS: FONTS,
        TG_UI_KEYS: keys,
        BFCONFIG_PORT: mock.ptyPath,
      },
      encoding: "utf8",
      timeout: 15000,
    });
    assert.equal(r.status, 0, `bfconfig armed run failed:\n${r.stdout}\n${r.stderr}`);
    const stats = await mock.send("stats");
    assert.match(stats, /writes=0 armed=1/, `armed FC received write commands: ${stats}`);
    assert.ok(existsSync(join(root, "data/tinkerglass/log")));
  } finally {
    await mock.stop();
  }
});
