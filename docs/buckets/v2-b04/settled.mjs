// Additional Linux memory sample after provider discovery. The standard eight-second result stays intact.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const binary = realpathSync(process.argv[2] || 'src-tauri/target/release/mbots');
const sha256 = createHash('sha256').update(readFileSync(binary)).digest('hex');
const harness = readFileSync(new URL('../../../scripts/perf/run.mjs',import.meta.url),'utf8');
const end = harness.indexOf('function formatTable(');
assert.ok(end>0 && harness.includes('const IDLE_WAIT_MS = 8_000;'));
const root = mkdtempSync(path.join(tmpdir(),'mbots-settled-'));
try {
  const file = path.join(root,'harness.mjs');
  writeFileSync(file,harness.slice(0,end).replace('const IDLE_WAIT_MS = 8_000;','const IDLE_WAIT_MS = 24_000;')
    + '\nexport {prepareSeededPerfEnv,measureIdleRam};\n');
  const {prepareSeededPerfEnv,measureIdleRam} = await import(pathToFileURL(file).href);
  const env = await prepareSeededPerfEnv(binary,root);
  const result = await measureIdleRam(binary,env);
  assert.ok(result.total_pss_mb>0);
  console.log(JSON.stringify({sha256,time:new Date().toISOString(),seconds:24,...result},null,2));
} finally {
  rmSync(root,{recursive:true,force:true});
}
