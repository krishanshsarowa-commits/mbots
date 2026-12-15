// Measure 5 cold starts + 8s idle process-tree memory for a single packaged Linux binary
// using the exact prepareSeededPerfEnv, measureStartup, and measureIdleRam helpers from scripts/perf/run.mjs
// inside a strictly scrubbed, disposable environment.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const arg = process.argv[2];
assert.ok(arg, 'Usage: node docs/buckets/v2-b07/sample.mjs <binary>');
const binary = realpathSync(arg);

const SAFE_ENV_KEYS = [
  'PATH',
  'DISPLAY',
  'WAYLAND_DISPLAY',
  'XAUTHORITY',
  'DBUS_SESSION_BUS_ADDRESS',
  'XDG_RUNTIME_DIR',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TERM',
  'TMPDIR',
  'USER',
  'LOGNAME',
  'SHELL',
  'GDK_BACKEND',
  'WEBKIT_DISABLE_COMPOSITING_MODE',
  'WEBKIT_DISABLE_DMABUF_RENDERER',
  'LIBGL_ALWAYS_SOFTWARE',
  'NO_AT_BRIDGE',
  'GTK_THEME',
];

const root = mkdtempSync(path.join(tmpdir(), 'mbots-sample-'));
const harness = readFileSync(new URL('../../../scripts/perf/run.mjs', import.meta.url), 'utf8');
const cut = harness.indexOf('function formatTable(');
assert.ok(cut > 0, 'Could not locate formatTable boundary in scripts/perf/run.mjs');

try {
  // Scrub process.env before importing/calling scripts/perf/run.mjs helpers because
  // runStartupOnce/measureIdleRam merge `{ ...process.env, ...isolatedEnv }`.
  const preserved = {};
  for (const key of SAFE_ENV_KEYS) {
    if (process.env[key] !== undefined) preserved[key] = process.env[key];
  }
  for (const key of Object.keys(process.env)) {
    delete process.env[key];
  }
  Object.assign(process.env, preserved);

  const isoHome = path.join(root, 'home');
  const isoConfig = path.join(root, 'config');
  const isoCli = path.join(root, 'cli');
  for (const dir of [
    isoHome,
    isoConfig,
    path.join(isoCli, 'codex'),
    path.join(isoCli, 'claude'),
    path.join(isoCli, 'opencode'),
    path.join(isoCli, 'antigravity'),
  ]) {
    mkdirSync(dir, { recursive: true });
  }
  const extraIsolation = {
    HOME: isoHome,
    XDG_CONFIG_HOME: isoConfig,
    CODEX_HOME: path.join(isoCli, 'codex'),
    CLAUDE_CONFIG_DIR: path.join(isoCli, 'claude'),
    OPENCODE_CONFIG_DIR: path.join(isoCli, 'opencode'),
    ANTIGRAVITY_HOME: path.join(isoCli, 'antigravity'),
  };
  Object.assign(process.env, extraIsolation);

  const modPath = path.join(root, 'harness-lib.mjs');
  writeFileSync(
    modPath,
    harness.slice(0, cut) +
      '\nexport { prepareSeededPerfEnv, measureStartup, measureIdleRam };\n',
  );
  const { prepareSeededPerfEnv, measureStartup, measureIdleRam } = await import(
    pathToFileURL(modPath).href
  );

  const workspaceRoot = path.join(root, 'workspace');
  const startupRoot = path.join(root, 'startup-runs');
  mkdirSync(workspaceRoot, { recursive: true });
  mkdirSync(startupRoot, { recursive: true });

  const baseEnv = await prepareSeededPerfEnv(binary, workspaceRoot);
  const isolatedEnv = { ...extraIsolation, ...baseEnv };
  const startup = await measureStartup(binary, startupRoot, isolatedEnv);
  const idleRam = await measureIdleRam(binary, isolatedEnv);
  console.log(
    JSON.stringify(
      {
        binary,
        startup,
        idle_ram_8s: idleRam,
      },
      null,
      2,
    ),
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
