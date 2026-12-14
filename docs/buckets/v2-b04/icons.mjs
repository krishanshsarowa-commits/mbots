// Isolated Vite entry, using the exact AppIcon component and local theme from the app.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { capture, closeBrowser, errors, offlinePage, paint } from '../desktop-fixture.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const shots = path.join(root, 'captures');
const assets = mkdtempSync(path.join(tmpdir(), 'mbots-app-icons-'));
const entry = `
import { createRoot } from 'react-dom/client';
import { AppIcon } from './components/AppIcon';
import { listStarterApps } from './lib/browserApps';
import './index.css';

const compact = innerWidth === 760;
const sizes = [40,26,14];
const cols = compact ? '1fr 58px 50px 44px' : '1fr 80px 72px 64px';
const line = { alignItems:'center', justifyItems:'center', display:'grid', gridTemplateColumns:cols };
const heading = {fontSize:compact?11:12, color:'var(--text-secondary)', fontWeight:600, height:compact?34:48};
const root = document.documentElement;
root.classList.toggle('dark',matchMedia('(prefers-color-scheme: dark)').matches);
root.dataset.reducedMotion = 'true';
listStarterApps().then(catalogue => {
  const apps = [
    ...catalogue.map(a=>({...a,kind:'composio'})),
    {name:'Local SQLite',kind:'mcp_stdio',iconKey:'plug'},
    {name:'Northstar ERP',kind:'mcp_http',iconKey:'plug'},
    {name:'Gmail',kind:'mcp_http',slug:'gmail',iconKey:'mail'},
    {name:'',kind:'mcp_stdio',iconKey:'plug'}
  ];
  createRoot(document.getElementById('root')).render(
    <main style={{padding:compact?16:32,color:'var(--text-primary)'}}>
      <header style={{display:'flex',justifyContent:'space-between',alignItems:'center',height:compact?52:78}}>
        <strong style={{fontSize:compact?20:28,letterSpacing:'-0.04em'}}>Connected Apps</strong>
        <span style={{fontSize:compact?12:14,color:'var(--text-secondary)'}}>8 integrations · 4 custom examples</span>
      </header>
      <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:compact?12:20}}>
        {[apps.slice(0,6),apps.slice(6)].map((rows,i)=>
          <section key={i} style={{background:'var(--bg-surface)',borderRadius:16,paddingInline:compact?12:20}}>
            <div style={{...line,...heading}}>
              <span style={{justifySelf:'start'}}>App</span>{sizes.map(size=><span key={size}>{size} px</span>)}
            </div>
            {rows.map((app,j)=> <div key={j} style={{...line,height:compact?62:86,boxShadow:'inset 0 1px var(--border-subtle)'}}>
              <div style={{justifySelf:'start'}}>
                <strong style={{fontSize:compact?13:16}}>{app.name || 'Unnamed tool'}</strong>
                <div style={{fontSize:compact?11:13,color:'var(--text-secondary)'}}>{app.kind==='composio'?'Built-in':app.kind==='mcp_http'?'Custom · HTTP':'Custom · Local'}</div>
              </div>
              {sizes.map(size=>
                <div key={size} data-tile={size} style={{width:size,height:size,display:'flex'}}>
                  <AppIcon name={app.name} kind={app.kind} iconKey={app.iconKey} slug={app.slug} className="h-full w-full" />
                </div>
              )}
            </div>)}
          </section>
        )}
      </div>
    </main>
  );
});`;

async function inspect(p, png) {
  return p.evaluate(async data => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + data;
    await image.decode();
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const keys = new Map();
    for (const tile of document.querySelectorAll('[data-tile]')) {
      const size = Number(tile.dataset.tile);
      const {x,y,width,height} = tile.firstElementChild.getBoundingClientRect();
      const name = tile.parentElement.innerText.replaceAll('\n',' ');
      if (width !== size || height !== size || x<0 || y<0 || x+size>innerWidth || y+size>innerHeight)
        throw Error(name + ' clipped or mis-sized at ' + size);
      // Desktop LCD text smoothing can add colour to the edges of neutral letters.
      // Check every SVG paint directly as well as the raster for vector-only marks.
      for (const node of tile.querySelectorAll('svg *')) {
        const css = getComputedStyle(node);
        for (const paint of [css.fill,css.stroke]) {
          if (paint==='none') continue;
          const rgb=paint.match(/[\d.]+/g)?.slice(0,3).map(Number);
          if (!rgb || rgb.length!==3 || Math.max(...rgb)-Math.min(...rgb)>20)
            throw Error(name+' has an unexpected paint '+paint);
        }
      }
      canvas.width = canvas.height = size;
      ctx.drawImage(image, Math.round(x), Math.round(y), size, size, 0, 0, size, size);
      const key = canvas.toDataURL();
      if (keys.has(key)) throw Error(name + ' duplicates ' + keys.get(key) + ' at ' + size);
      keys.set(key, name);
      const rgba = ctx.getImageData(0,0,size,size).data;
      const initials = tile.querySelector('text');
      let low=255, high=0;
      for (let i=0; i<rgba.length; i+=4) {
        const [r,g,b] = rgba.subarray(i,i+3);
        if (!initials && Math.max(r,g,b) - Math.min(r,g,b) > 20) throw Error(name+' leaked colour');
        low = Math.min(low,r);
        high = Math.max(high,r);
      }
      if (high-low<95) throw Error(name+' lacks contrast at '+size);
    }
    return keys.size;
  },png.toString('base64'));
}

try {
  if (capture) mkdirSync(shots,{recursive:true});
  await build({root:path.resolve(root,'../../..'), logLevel:'warn', build:{outDir:assets,emptyOutDir:false},plugins:[{
    name:'icon-sheet', enforce:'pre',
    transform(_,id) { if (id.replaceAll('\\','/').endsWith('/src/main.tsx')) return entry; }
  }]});
  for (const [width,height] of [[1100,720],[760,520]]) {
    for (const theme of ['light','dark']) {
      const p=await offlinePage(width,height,theme,assets);
      await p.locator('[data-tile]').last().waitFor();
      await paint(p);
      const png=await p.screenshot({path:capture?path.join(shots,'icons-'+theme+'-'+width+'.png'):undefined});
      assert.equal(await inspect(p,png),36);
      await p.evaluate(()=>document.documentElement.dataset.avatarPalette='mono');
      await paint(p);
      assert.ok(png.equals(await p.screenshot()),'Bot palette changed app icons');
      await p.close();
      assert.deepEqual(errors,[]);
      console.log(theme,width,'36 distinct monochrome renders, unchanged with Mono faces');
    }
  }
} finally {
  await closeBrowser();
  rmSync(assets,{recursive:true,force:true});
}
