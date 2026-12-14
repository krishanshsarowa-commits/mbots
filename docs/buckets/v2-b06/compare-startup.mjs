// Supply two packaged Linux mbots executables. This test keeps the two database schemas separate.
import {mkdtempSync, readFileSync, writeFileSync, rmSync, realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';

const binaries = process.argv.slice(2).map(file=>realpathSync(file));
assert.equal(binaries.length,2,'Supply the baseline and candidate executables');
assert.notEqual(binaries[0],binaries[1]);
const root = mkdtempSync(path.join(tmpdir(),'mbots-compare-'));
const harness = readFileSync(new URL('../../../scripts/perf/run.mjs',import.meta.url),'utf8');
const end = harness.indexOf('async function measureStartup(');
assert.ok(end>0 && harness.slice(0,end).includes('async function prepareSeededPerfEnv'));
try {
  // Reuse the native readiness signal and isolation from the regular performance test.
  const module = path.join(root,'startup.mjs');
  writeFileSync(module,harness.slice(0,end)+'\nexport {prepareSeededPerfEnv,runStartupOnce};\n');
  const {prepareSeededPerfEnv,runStartupOnce}=await import(pathToFileURL(module).href);
  // Keep schema 8 and 9 separate. Each version seeds a fresh 50-bot database.
  const env = [];
  for (const [index, binary] of binaries.entries()) {
    env.push(await prepareSeededPerfEnv(binary,path.join(root,String(index))));
  }
  const results=[];
  for(let pair=0;pair<10;pair++){
    const first=pair%2;
    const row={first:first?'candidate':'baseline'};
    for (const index of [first,1-first]) {
      const name=index?'candidate':'baseline';
      row[name]=await runStartupOnce(binaries[index],path.join(root,name+'-'+pair+'.json'),env[index]);
    }
    results.push(row);
    console.error('Pair',pair+1,row);
  }
  const median = name=>{
    const values=results.map(r=>r[name]).sort((a,b)=>a-b);
    return (values[4]+values[5])/2;
  };
  console.log(JSON.stringify({method:'Ten pairs on separate, identically seeded temporary 50-bot workspaces, alternating which executable launches first. Times use the native readiness signal.',pairs_ms:results,baseline_median_ms:median('baseline'),candidate_median_ms:median('candidate')},null,2));
} finally {rmSync(root,{recursive:true,force:true})}
