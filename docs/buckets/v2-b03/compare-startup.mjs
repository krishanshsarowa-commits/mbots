// Supply two packaged Linux mbots executables. This test only uses a temporary workspace.
import {mkdtempSync, readFileSync, writeFileSync, rmSync, realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';

const binaries = process.argv.slice(2).map(file=>realpathSync(file));
assert.equal(binaries.length,2,'Supply the B.02 and B.03 executables');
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
  const env = await prepareSeededPerfEnv(binaries[0],root);
  const results=[];
  for(let pair=0;pair<10;pair++){
    const first=pair%2;
    const row={first:first?'candidate':'baseline'};
    for (const index of [first,1-first]) {
      const name=index?'candidate':'baseline';
      row[name]=await runStartupOnce(binaries[index],path.join(root,name+'-'+pair+'.json'),env);
    }
    results.push(row);
    console.error('Pair',pair+1,row);
  }
  const median = name=>{
    const values=results.map(r=>r[name]).sort((a,b)=>a-b);
    return (values[4]+values[5])/2;
  };
  console.log(JSON.stringify({method:'Ten pairs on the same 50-bot temporary B.02 workspace, alternating which executable launches first. Times use the native readiness signal.',pairs_ms:results,baseline_median_ms:median('baseline'),candidate_median_ms:median('candidate')},null,2));
} finally {rmSync(root,{recursive:true,force:true})}
