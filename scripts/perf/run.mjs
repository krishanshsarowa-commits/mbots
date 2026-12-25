import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const BUDGETS_PATH = path.join(__dirname, 'budgets.json');
const BUNDLE_DIR = path.join(ROOT_DIR, 'src-tauri', 'target', 'release', 'bundle');
const PERF_RESULTS_DIR = path.join(ROOT_DIR, 'perf-results');

const STARTUP_RUNS = 5;
const STARTUP_TIMEOUT_MS = 25_000;
// Wait for post-paint CLI detection probes (~3–4s) to finish before sampling settled idle RAM.
const IDLE_WAIT_MS = 8_000;
const SEED_MINIONS_COUNT = 50;

const INSTALLER_EXTENSIONS = new Set(['.deb', '.appimage', '.exe', '.msi']);

function round2(value) {
  return Math.round(value * 100) / 100;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readBudgets() {
  const raw = fs.readFileSync(BUDGETS_PATH, 'utf8');
  return JSON.parse(raw);
}

function collectBundleArtifacts(dir) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  const targetDirs = ['deb', 'appimage', 'nsis', 'msi'];

  for (const target of targetDirs) {
    const targetPath = path.join(dir, target);
    if (!fs.existsSync(targetPath)) continue;
    for (const entry of fs.readdirSync(targetPath, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!INSTALLER_EXTENSIONS.has(ext)) continue;
      const fullPath = path.join(targetPath, entry.name);
      const stat = fs.statSync(fullPath);
      results.push({
        name: entry.name,
        relativePath: path.relative(ROOT_DIR, fullPath),
        type: ext.slice(1),
        bytes: stat.size,
        mb: round2(stat.size / (1024 * 1024)),
      });
    }
  }

  results.sort((a, b) => a.name.localeCompare(b.name));
  return results;
}

function resolveReleaseBinary() {
  const name = process.platform === 'win32' ? 'mbots.exe' : 'mbots';
  const binaryPath = path.join(ROOT_DIR, 'src-tauri', 'target', 'release', name);
  if (!fs.existsSync(binaryPath)) {
    throw new Error(
      `Release binary not found at ${binaryPath}. Run "npm run tauri build" first.`,
    );
  }
  return binaryPath;
}

function runStartupOnce(binaryPath, outFile, extraEnv = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(binaryPath, [], {
      env: {
        ...process.env,
        ...extraEnv,
        MBOTS_PERF_OUT: outFile,
        MBOTS_PERF_EXIT: '1',
      },
      stdio: 'ignore',
    });

    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
      reject(new Error(`Startup run timed out after ${STARTUP_TIMEOUT_MS} ms`));
    }, STARTUP_TIMEOUT_MS);

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });

    child.on('exit', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`App exited with non-zero code ${code} during startup test`));
        return;
      }
      if (!fs.existsSync(outFile)) {
        reject(new Error(`Expected startup output file was not written: ${outFile}`));
        return;
      }
      try {
        const parsed = JSON.parse(fs.readFileSync(outFile, 'utf8'));
        if (typeof parsed.startup_ms !== 'number' || Number.isNaN(parsed.startup_ms)) {
          reject(new Error(`Invalid startup_ms payload: ${JSON.stringify(parsed)}`));
          return;
        }
        resolve(parsed.startup_ms);
      } catch (err) {
        reject(err);
      }
    });
  });
}

async function prepareSeededPerfEnv(binaryPath, tempRoot) {
  const dataDir = path.join(tempRoot, 'data');
  const minionsRoot = path.join(tempRoot, 'minions');
  const xdgData = path.join(tempRoot, 'xdg-data');
  const xdgCache = path.join(tempRoot, 'xdg-cache');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(minionsRoot, { recursive: true });
  fs.mkdirSync(xdgData, { recursive: true });
  fs.mkdirSync(xdgCache, { recursive: true });

  const baseEnv = {
    MBOTS_DATA_DIR: dataDir,
    MBOTS_MINIONS_ROOT: minionsRoot,
    XDG_DATA_HOME: xdgData,
    XDG_CACHE_HOME: xdgCache,
  };

  const seedOutFile = path.join(tempRoot, 'seed-run.json');
  await runStartupOnce(binaryPath, seedOutFile, {
    ...baseEnv,
    MBOTS_DEV_SEED_MINIONS: String(SEED_MINIONS_COUNT),
  });

  const seededFolders = fs
    .readdirSync(minionsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'));

  if (seededFolders.length !== SEED_MINIONS_COUNT) {
    throw new Error(
      `Expected ${SEED_MINIONS_COUNT} seeded minion folders in ${minionsRoot}, found ${seededFolders.length}`,
    );
  }

  return baseEnv;
}

async function measureStartup(binaryPath, tempRoot, isolatedEnv) {
  const runs = [];
  for (let i = 0; i < STARTUP_RUNS; i += 1) {
    const outFile = path.join(tempRoot, `run-${i + 1}.json`);
    const ms = await runStartupOnce(binaryPath, outFile, isolatedEnv);
    runs.push(ms);
  }

  const sorted = [...runs].sort((a, b) => a - b);
  const medianMs = sorted[Math.floor(sorted.length / 2)];
  return { runs, median_ms: medianMs };
}

function readLinuxProcessTree(rootPid) {
  const entries = fs.readdirSync('/proc');
  const processes = new Map();

  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) continue;
    const pid = Number(entry);
    try {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
      const openParen = stat.indexOf('(');
      const closeParen = stat.lastIndexOf(')');
      if (openParen === -1 || closeParen === -1) continue;
      const comm = stat.slice(openParen + 1, closeParen);
      const rest = stat.slice(closeParen + 2).split(' ');
      const ppid = Number(rest[1]);

      let rssKb = 0;
      const status = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
      const rssMatch = /^VmRSS:\s+(\d+)\s+kB$/m.exec(status);
      if (rssMatch) {
        rssKb = Number(rssMatch[1]);
      }

      let pssKb = 0;
      let privateDirtyKb = 0;
      try {
        const smaps = fs.readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8');
        const pssMatch = /^Pss:\s+(\d+)\s+kB$/m.exec(smaps);
        const privMatch = /^Private_Dirty:\s+(\d+)\s+kB$/m.exec(smaps);
        if (pssMatch) pssKb = Number(pssMatch[1]);
        if (privMatch) privateDirtyKb = Number(privMatch[1]);
      } catch {
        // smaps_rollup may require permissions on hardened kernels
      }

      processes.set(pid, { pid, ppid, name: comm, rssKb, pssKb, privateDirtyKb });
    } catch {
      // Process may have exited between readdir and readFile.
    }
  }

  const childrenByPpid = new Map();
  for (const proc of processes.values()) {
    const list = childrenByPpid.get(proc.ppid) ?? [];
    list.push(proc.pid);
    childrenByPpid.set(proc.ppid, list);
  }

  const visited = new Set();
  const queue = [rootPid];
  const tree = [];

  while (queue.length > 0) {
    const pid = queue.shift();
    if (visited.has(pid)) continue;
    visited.add(pid);

    const proc = processes.get(pid);
    if (proc) {
      tree.push({
        pid: proc.pid,
        name: proc.name,
        rss_mb: round2(proc.rssKb / 1024),
        pss_mb: round2(proc.pssKb / 1024),
        private_dirty_mb: round2(proc.privateDirtyKb / 1024),
      });
    }

    const kids = childrenByPpid.get(pid) ?? [];
    for (const kid of kids) {
      if (!visited.has(kid)) queue.push(kid);
    }
  }

  const totalKb = tree.reduce((sum, item) => {
    const proc = processes.get(item.pid);
    return sum + (proc ? proc.rssKb : 0);
  }, 0);
  const totalPssKb = tree.reduce((sum, item) => {
    const proc = processes.get(item.pid);
    return sum + (proc ? proc.pssKb : 0);
  }, 0);
  const totalPrivateDirtyKb = tree.reduce((sum, item) => {
    const proc = processes.get(item.pid);
    return sum + (proc ? proc.privateDirtyKb : 0);
  }, 0);

  return {
    total_mb: round2(totalKb / 1024),
    total_pss_mb: round2(totalPssKb / 1024),
    total_private_dirty_mb: round2(totalPrivateDirtyKb / 1024),
    processes: tree,
  };
}

function readWindowsProcessTree(rootPid) {
  const script = `
    $procs = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, Name, WorkingSetSize
    $byParent = @{}
    foreach ($p in $procs) {
      $ppid = [int]$p.ParentProcessId
      if (-not $byParent.ContainsKey($ppid)) { $byParent[$ppid] = @() }
      $byParent[$ppid] += $p
    }
    $byId = @{}
    foreach ($p in $procs) { $byId[[int]$p.ProcessId] = $p }
    $visited = New-Object 'System.Collections.Generic.HashSet[int]'
    $queue = New-Object 'System.Collections.Generic.Queue[int]'
    $queue.Enqueue([int]${rootPid})
    $tree = @()
    while ($queue.Count -gt 0) {
      $id = $queue.Dequeue()
      if (-not $visited.Add($id)) { continue }
      if ($byId.ContainsKey($id)) {
        $p = $byId[$id]
        $tree += [PSCustomObject]@{
          pid = [int]$p.ProcessId
          name = $p.Name
          rss_mb = [math]::Round(($p.WorkingSetSize / 1MB), 2)
        }
      }
      if ($byParent.ContainsKey($id)) {
        foreach ($child in $byParent[$id]) { $queue.Enqueue([int]$child.ProcessId) }
      }
    }
    $totalBytes = ($tree | ForEach-Object { $byId[[int]$_.pid].WorkingSetSize } | Measure-Object -Sum).Sum
    [PSCustomObject]@{
      total_mb = [math]::Round(($totalBytes / 1MB), 2)
      processes = $tree
    } | ConvertTo-Json -Depth 4
  `;

  const output = execFileSync(
    'powershell',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    { encoding: 'utf8' },
  );
  const parsed = JSON.parse(output);
  const processes = Array.isArray(parsed.processes)
    ? parsed.processes
    : parsed.processes
      ? [parsed.processes]
      : [];
  return {
    total_mb: parsed.total_mb ?? 0,
    processes,
  };
}

async function terminateProcessTree(rootPid, collectedPids) {
  if (process.platform === 'win32') {
    try {
      execFileSync('taskkill', ['/PID', String(rootPid), '/T', '/F'], {
        stdio: 'ignore',
      });
    } catch {
      // ignore
    }
    return;
  }

  const pids = [...new Set([...collectedPids, rootPid])].reverse();
  for (const pid of pids) {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      // already exited
    }
  }
  await sleep(400);
  for (const pid of pids) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // already exited
    }
  }
}

async function measureIdleRam(binaryPath, isolatedEnv) {
  const child = spawn(binaryPath, [], {
    env: {
      ...process.env,
      ...isolatedEnv,
    },
    stdio: 'ignore',
  });

  if (!child.pid) {
    throw new Error('Failed to spawn release binary for idle RAM test');
  }

  let exitedEarly = false;
  child.on('exit', () => {
    exitedEarly = true;
  });

  try {
    await sleep(IDLE_WAIT_MS);
    if (exitedEarly) {
      throw new Error('App exited before idle RAM measurement completed');
    }

    const measurement =
      process.platform === 'linux'
        ? readLinuxProcessTree(child.pid)
        : process.platform === 'win32'
          ? readWindowsProcessTree(child.pid)
          : { total_mb: 0, processes: [] };

    await terminateProcessTree(
      child.pid,
      measurement.processes.map((p) => p.pid),
    );
    return measurement;
  } catch (err) {
    await terminateProcessTree(child.pid, []);
    throw err;
  }
}

function formatTable(rows) {
  const headers = ['Metric', 'Measured', 'Budget', 'Status'];
  const allRows = [headers, ...rows];
  const widths = headers.map((_, colIdx) =>
    Math.max(...allRows.map((row) => String(row[colIdx]).length)),
  );

  const line = (row) =>
    `| ${row.map((cell, i) => String(cell).padEnd(widths[i])).join(' | ')} |`;
  const sep = `|-${widths.map((w) => '-'.repeat(w)).join('-|-')}-|`;

  return [line(headers), sep, ...rows.map(line)].join('\n');
}

async function main() {
  const sizeOnly = process.argv.includes('--size-only');
  const budgets = readBudgets();
  const artifacts = collectBundleArtifacts(BUNDLE_DIR);

  const tableRows = [];
  let failed = false;

  if (artifacts.length === 0) {
    failed = true;
    tableRows.push([
      'Installer artifacts',
      'none found',
      `< ${budgets.installer_mb} MB`,
      'FAIL',
    ]);
  } else {
    for (const artifact of artifacts) {
      const ok = artifact.mb < budgets.installer_mb;
      if (!ok) failed = true;
      tableRows.push([
        `Bundle (${artifact.name})`,
        `${artifact.mb.toFixed(2)} MB`,
        `< ${budgets.installer_mb} MB`,
        ok ? 'PASS' : 'FAIL',
      ]);
    }
  }

  let startup = null;
  let idleRam = null;
  let seededMinions = 0;

  if (!sizeOnly) {
    const binaryPath = resolveReleaseBinary();
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mbots-perf-'));
    try {
      const isolatedEnv = await prepareSeededPerfEnv(binaryPath, tempRoot);
      seededMinions = SEED_MINIONS_COUNT;

      startup = await measureStartup(binaryPath, tempRoot, isolatedEnv);
      const startupOk = startup.median_ms <= budgets.startup_ms;
      if (!startupOk) failed = true;
      tableRows.push([
        `Cold start (median of ${STARTUP_RUNS}, ${seededMinions} minions)`,
        `${startup.median_ms} ms`,
        `<= ${budgets.startup_ms} ms`,
        startupOk ? 'PASS' : 'FAIL',
      ]);

      idleRam = await measureIdleRam(binaryPath, isolatedEnv);
      // DEC-3 (owner decision): continuously minimize and track RAM without a hard-fail ceiling.
      // Report PSS on Linux (avoids shared WebKit double-counting) and working set on Windows.
      const hasPss = typeof idleRam.total_pss_mb === 'number' && idleRam.total_pss_mb > 0;
      const ramMetricMb = hasPss ? idleRam.total_pss_mb : idleRam.total_mb;
      const ramMeasured = ramMetricMb > 0;
      if (!ramMeasured) failed = true;
      tableRows.push([
        `Idle RAM ${hasPss ? 'PSS' : 'working set'} (${idleRam.processes.length} proc, ${seededMinions} minions)`,
        `${ramMetricMb.toFixed(2)} MB`,
        'minimize (no cap)',
        ramMeasured ? 'TRACKED' : 'FAIL',
      ]);
    } finally {
      try {
        await sleep(300);
        fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 15, retryDelay: 200 });
      } catch (cleanupErr) {
        console.warn(`Warning: temp perf directory cleanup skipped (${cleanupErr?.code || cleanupErr})`);
      }
    }
  }

  const report = {
    timestamp: new Date().toISOString(),
    platform: process.platform,
    arch: process.arch,
    mode: sizeOnly ? 'size-only' : 'full',
    seeded_minions: seededMinions,
    budgets,
    artifacts,
    startup,
    idle_ram: idleRam,
    passed: !failed,
  };

  fs.mkdirSync(PERF_RESULTS_DIR, { recursive: true });
  const outPath = path.join(PERF_RESULTS_DIR, `${process.platform}.json`);
  fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`);

  console.log('\nM Bots Performance Report\n');
  console.log(formatTable(tableRows));
  if (startup) {
    console.log(`\nStartup runs (ms): ${startup.runs.join(', ')}`);
  }
  if (idleRam && idleRam.processes.length > 0) {
    console.log('\nIdle RAM process breakdown:');
    for (const proc of idleRam.processes) {
      const pssPart =
        typeof proc.pss_mb === 'number'
          ? ` | PSS ${proc.pss_mb.toFixed(2)} MB | Private ${proc.private_dirty_mb.toFixed(2)} MB`
          : '';
      console.log(`  - ${proc.name} (pid ${proc.pid}): RSS ${proc.rss_mb.toFixed(2)} MB${pssPart}`);
    }
    if (typeof idleRam.total_pss_mb === 'number') {
      console.log(
        `  Totals: RSS ${idleRam.total_mb.toFixed(2)} MB | PSS ${idleRam.total_pss_mb.toFixed(2)} MB | Private ${idleRam.total_private_dirty_mb.toFixed(2)} MB`,
      );
    }
  }
  console.log(`\nSaved JSON report to ${path.relative(ROOT_DIR, outPath)}\n`);

  if (failed) {
    console.error('One or more performance budgets failed.');
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Performance harness error:', err);
  process.exit(1);
});
