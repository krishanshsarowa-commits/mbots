// Ten alternating paired cold-start runs comparing baseline (B.06) vs candidate (B.07)
// on separate, identically seeded 50-bot workspaces with strictly scrubbed CLI/HOME env.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const binaries = process.argv.slice(2).map((file) => realpathSync(file));
assert.equal(binaries.length, 2, 'Supply the baseline and candidate executables');
assert.notEqual(binaries[0], binaries[1]);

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

const root = mkdtempSync(path.join(tmpdir(), 'mbots-compare-'));
const harness = readFileSync(new URL('../../../scripts/perf/run.mjs', import.meta.url), 'utf8');
const end = harness.indexOf('async function measureStartup(');
assert.ok(end > 0 && harness.slice(0, end).includes('async function prepareSeededPerfEnv'));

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

  const modPath = path.join(root, 'startup.mjs');
  writeFileSync(
    modPath,
    harness.slice(0, end) + '\nexport {prepareSeededPerfEnv,runStartupOnce};\n',
  );
  const { prepareSeededPerfEnv, runStartupOnce } = await import(pathToFileURL(modPath).href);

  const envs = [];
  for (const [index, binary] of binaries.entries()) {
    envs.push(await prepareSeededPerfEnv(binary, path.join(root, String(index))));
  }
  const results = [];
  for (let pair = 0; pair < 10; pair++) {
    const first = pair % 2;
    const row = { first: first ? 'candidate' : 'baseline' };
    for (const index of [first, 1 - first]) {
      const name = index ? 'candidate' : 'baseline';
      row[name] = await runStartupOnce(
        binaries[index],
        path.join(root, `${name}-${pair}.json`),
        envs[index],
      );
    }
    results.push(row);
    console.error('Pair', pair + 1, row);
  }
  const median = (name) => {
    const values = results.map((r) => r[name]).sort((a, b) => a - b);
    return (values[4] + values[5]) / 2;
  };
  console.log(
    JSON.stringify(
      {
        method:
          'Ten pairs on separate, identically seeded temporary 50-bot workspaces, alternating which executable launches first. Times use the native readiness signal.',
        pairs_ms: results,
        baseline_median_ms: median('baseline'),
        candidate_median_ms: median('candidate'),
      },
      null,
      2,
    ),
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
