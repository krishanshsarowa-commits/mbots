// Additional 24-second Linux memory sample after provider discovery, using a strictly scrubbed,
// disposable environment (never touching ~/MBots or real CLI credential/history folders).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const binary = realpathSync(process.argv[2] || 'src-tauri/target/release/mbots');
const sha256 = createHash('sha256').update(readFileSync(binary)).digest('hex');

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

const harness = readFileSync(new URL('../../../scripts/perf/run.mjs', import.meta.url), 'utf8');
const end = harness.indexOf('function formatTable(');
assert.ok(end > 0 && harness.includes('const IDLE_WAIT_MS = 8_000;'));

const root = mkdtempSync(path.join(tmpdir(), 'mbots-settled-'));
try {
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
  Object.assign(process.env, {
    HOME: isoHome,
    XDG_CONFIG_HOME: isoConfig,
    CODEX_HOME: path.join(isoCli, 'codex'),
    CLAUDE_CONFIG_DIR: path.join(isoCli, 'claude'),
    OPENCODE_CONFIG_DIR: path.join(isoCli, 'opencode'),
    ANTIGRAVITY_HOME: path.join(isoCli, 'antigravity'),
  });

  const file = path.join(root, 'harness.mjs');
  writeFileSync(
    file,
    harness
      .slice(0, end)
      .replace('const IDLE_WAIT_MS = 8_000;', 'const IDLE_WAIT_MS = 24_000;') +
      '\nexport {prepareSeededPerfEnv,measureIdleRam};\n',
  );
  const { prepareSeededPerfEnv, measureIdleRam } = await import(pathToFileURL(file).href);
  const env = await prepareSeededPerfEnv(binary, path.join(root, 'work'));
  const result = await measureIdleRam(binary, env);
  assert.ok(result.total_pss_mb > 0);
  console.log(
    JSON.stringify({ sha256, time: new Date().toISOString(), seconds: 24, ...result }, null, 2),
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
