// Ejecutar tras npm run build. La lámina se queda fuera de la aplicación empaquetada.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { icons } from '../src/app/shared/ui/icons.ts';
const root = fileURLToPath(new URL('../dist/frontend/', import.meta.url));
const css = readdirSync(root+'browser').find(name => /^styles-.*\.css$/.test(name));
if (!css) throw Error('Compila el frontend antes de generar la muestra');
const iconCSS = readFileSync(new URL('../src/app/shared/ui/icon.component.ts',import.meta.url),'utf8')
  .split('styles: `')[1].split('`')[0].replace(':host','tb-icon').replace('svg {','tb-icon svg {');
const icon = name => `<tb-icon aria-hidden="true"><svg viewBox="0 0 24 24"><path d="${icons[name]}"/></svg></tb-icon>`;
const row = names => names.split(' ').map(n=>`<button tbButton="icon" title="${n}" aria-pressed="${n==='ring'}">${icon(n)}</button>`).join('');
const swatches = ['base','surface','raised','edge','muted','ink','mint','danger'];
writeFileSync(root+'design.html', `<!DOCTYPE html><html lang="es"><meta charset="utf-8"><title>Tobby · Sistema de diseño</title>
<link rel="stylesheet" href="browser/${css}">
<style>${iconCSS}
main.studio-shell{padding:38px 52px;min-height:100vh}
h1{font-size:28px;letter-spacing:-1px;margin:0}h1 span{color:var(--mint)}
section{display:grid;grid-template-columns:180px 1fr;align-items:center;gap:20px;padding:22px 0;border-top:1px solid var(--edge)}
h2{font:600 14px var(--font-ui);margin:0}p,small{color:var(--muted)}p{margin:6px 0 28px}
.row{display:flex;gap:12px;align-items:center;flex-wrap:wrap}
.palette{display:grid;grid-template-columns:repeat(8,1fr);gap:10px}
i{display:block;height:40px;border-radius:var(--radius);border:1px solid var(--edge);margin-bottom:6px}
.bar{display:inline-flex;padding:4px;border:1px solid var(--edge);border-radius:var(--radius-panel);background:var(--surface);gap:4px}
</style><main class="studio-shell"><h1><span>Tobby</span> Analytics</h1><p>Sistema de diseño &nbsp; / &nbsp; Estudio de análisis</p>
<section><h2>Color</h2><div class="palette">${swatches.map(s=>`<small><i style="background:var(--${s})"></i>${s}</small>`).join('')}</div></section>
<section><h2>Inter</h2><div class="row"><strong style="font-size:var(--title)">Análisis de partido</strong> Presión alta <small>Primer tiempo</small> <output>00:27:59:42</output></div></section>
<section><h2>Acciones</h2><div class="row"><button tbButton="primary">${icon('export')}Exportar</button><button tbButton="quiet">${icon('present')}Presentar</button><button tbButton="icon">${icon('undo')}</button><button tbButton="icon" disabled>${icon('redo')}</button><button tbButton="quiet" aria-pressed="true">${icon('project')}Proyecto</button></div></section>
<section><h2>Navegación</h2><div class="row"><button tbButton="tab" aria-pressed="true">Análisis</button><button tbButton="tab">Codificación</button><button tbButton="tab">En vivo</button></div></section>
<section><h2>Visualizaciones</h2><div><div class="bar">${row('select arrow line circle rectangle polygon freehand text image ring halo radar shape3d magnifier dragger')}</div></div></section>
<section><h2>Controles</h2><div class="row"><input tbField type="search" placeholder="Buscar en el proyecto"><select tbField><option>Fundido</option></select><label>Opacidad <input type="range" value="85"></label><output>85 %</output></div></section>
</main></html>`);

