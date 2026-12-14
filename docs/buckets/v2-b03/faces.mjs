// Render the actual desktop Avatar component in a disposable test entry. No app code is replaced on disk.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { build } from 'vite';
import { checkFaces } from './check-faces.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const project = path.resolve(root, '../../..');
const dist = mkdtempSync(path.join(tmpdir(),'mbots-faces-'));
const shots = path.join(root, 'captures');
const capture = process.argv.includes('--capture');
if (capture) mkdirSync(shots, { recursive: true });
const ids = ['bramble','cobalt','mochi','kip','zinnia','pebble','tango','fennel','opal','wren','clover','saffron'];
const entry = `
import { createRoot } from 'react-dom/client';
import { Avatar } from './ui/Avatar';
import { BOT_EXPRESSIONS, getMinionCharacter } from './minions';
import './index.css';
const ids = ${JSON.stringify(ids)};
const params = new URLSearchParams(location.search);
const size = Number(params.get('size'));
const small = innerWidth === 760;
const theme = params.get('theme');
const mono = params.get('palette') === 'mono';
const root = document.documentElement;
root.classList.toggle('dark', theme === 'dark');
root.dataset.avatarPalette = mono ? 'mono' : 'color';
root.dataset.reducedMotion = String(matchMedia('(prefers-reduced-motion: reduce)').matches);
const labels = ['Resting','Sleeping','Thinking','Working','Waiting','Completed','Error'];
const row = {display:'grid',alignItems:'center',justifyItems:'center',
  gridTemplateColumns:small ? '100px repeat(7,90px)' : '152px repeat(7,128px)'};
createRoot(document.getElementById('root')).render(
  <main style={{padding:small?14:26, color:'var(--text-primary)',fontSize:small?12:14}}>
    <header style={{display:'flex',justifyContent:'space-between',alignItems:'center',height:small?40:52}}>
      <strong style={{fontSize:small?18:23,letterSpacing:'-0.03em'}}>Bot expressions</strong>
      <span style={{fontFamily:'monospace',color:'var(--text-secondary)'}}>{mono?'Mono':'Colour'} · {size} px · Motion off</span>
    </header>
    <section style={{background:'var(--bg-surface)',borderRadius:16}}>
      <div style={{...row,height:small?32:38,color:'var(--text-secondary)',fontWeight:600}}>
        <span style={{justifySelf:'start',paddingLeft:14}}>Character</span>
        {labels.map(label=><span key={label}>{label}</span>)}
      </div>
      {ids.map(id=><div key={id} style={{...row,height:size+(small?8:6),boxShadow:'inset 0 1px var(--border-subtle)'}}>
        <strong style={{justifySelf:'start',paddingLeft:14}}>{getMinionCharacter(id).name}</strong>
        {BOT_EXPRESSIONS.map(expression=>
          <div style={{width:size,height:size,display:'flex'}} data-test-face={id+'/'+expression} key={expression}>
            <Avatar characterId={id} size={size} expression={expression} decorative={false}/>
          </div>
        )}
      </div>)}
    </section>
  </main>
);`;

const errors = [];
const executablePath = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium'].find(p=>p && existsSync(p));
const browser = await chromium.launch({ executablePath });
try {
  await build({root:project,logLevel:'warn',build:{outDir:dist,emptyOutDir:false},plugins:[{
    name:'face-matrix',enforce:'pre',
    transform(_, id) { if (id.replaceAll('\\','/').endsWith('/src/main.tsx')) return entry; },
  }]});
  const p = await browser.newPage({deviceScaleFactor:1, reducedMotion:'reduce', offline:true, serviceWorkers:'block'});
  p.on('pageerror', e=>errors.push(e.message));
  await p.route('**/*',route=>{
    const url = new URL(route.request().url());
    const file = path.resolve(dist, url.pathname === '/' ? 'index.html' : '.' + url.pathname);
    if (url.origin === 'https://faces.test' && file.startsWith(dist + path.sep) && existsSync(file)) {
      return route.fulfill({path:file});
    }
    errors.push('Unexpected resource ' + url.href);
    return route.abort();
  });
  for (const [width,height,size] of [[760,520,28],[1100,720,42],[760,520,22],[1100,1180,80]]) {
    await p.setViewportSize({width,height});
    for (const theme of ['dark','light']) {
      for (const palette of ['color','mono']) {
        await p.goto('https://faces.test/?' + new URLSearchParams({size,theme,palette}));
        await p.waitForSelector('[data-test-face]',{timeout:5000});
        const name = 'faces-' + palette + '-' + theme + '-' + width;
        const count = await checkFaces(p, ids, palette==='mono', size);
        assert.equal(count,84);
        assert.deepEqual(errors,[]);
        if (capture && (size===28 || size===42)) await p.screenshot({path:path.join(shots,name+'.png')});
        console.log(name,size+'px',count,'unique');
      }
    }
  }
} finally {
  await browser.close();
  rmSync(dist,{recursive:true,force:true});
}
