// Importa el catálogo de visualizaciones de la referencia (Metrica Nexus) al
// formato de Tobby: mismas piezas, opciones, colores, animaciones y requisitos.
//
// Uso: node tools/import-metrica-visualizations.cjs <carpeta metrica-nexus-research>
// Escribe frontend/src/app/core/services/visualization-catalog.data.ts
//
// Las imágenes de la referencia (destellos, cruz, tilde, logo, camiseta, cancha)
// son arte de Metrica: no se copian. Se reemplazan por imágenes propias de Tobby
// en frontend/public/visualizations.
const fs = require('fs');
const path = require('path');
const { rutaDentroDe, ejecutarAislado } = require('./lib/seguro.cjs');

// La investigación de la referencia vive junto al repositorio; sólo se aceptan carpetas dentro de esa misma carpeta padre.
const carpetaPadre = path.resolve(__dirname, '..', '..');
const research = rutaDentroDe(carpetaPadre, process.argv[2] ?? 'metrica-nexus-research');
const layouts = path.join(research, 'reconstructed/src/app/features/visualizations/models/group-layouts');
const es = JSON.parse(fs.readFileSync(path.join(research, 'extraction/app-source/app/assets/languages/es.json'), 'utf8'));
const en = JSON.parse(fs.readFileSync(path.join(research, 'extraction/app-source/app/assets/languages/en.json'), 'utf8'));
const out = path.join(__dirname, '../frontend/src/app/core/services/visualization-catalog.data.ts');

/** Nombres que la referencia no traduce al español (se toman del inglés). */
const MissingSpanish = {
  'play.visualizations.rectangle2d': 'Rectángulo 2D', 'play.visualizations.shape3d': 'Forma 3D', 'play.visualizations.circle': 'Círculo',
  'play.visualizations.circleRadar': 'Círculo con radar', 'play.visualizations.polygon': 'Polígono', 'play.visualizations.freehand': 'Mano alzada',
  'play.visualizations.newImage': 'Nueva imagen', 'play.visualizations.field': 'Campo', 'play.visualizations.tick3d': 'Tick 3D', 'play.visualizations.cross3d': 'Cruz 3D',
  'play.visualizations.link': 'Enlace', 'play.visualizations.magnifier': 'Lupa', 'play.visualizations.trace': 'Rastro', 'play.visualizations.futureTrail': 'Trayectoria futura',
  'play.visualizations.distance': 'Distancia', 'play.visualizations.dragger': 'Arrastrador', 'play.visualizations.radar': 'Radar', 'play.visualizations.segments': 'Segmentos',
  'play.visualizations.speed': 'Velocidad', 'play.visualizations.teamSizeLines': 'Tamaño de equipo (líneas)', 'play.visualizations.teamSizeArea': 'Tamaño de equipo (área)',
  'play.visualizations.offside': 'Fuera de juego', 'play.visualizations.channels': 'Carriles', 'play.visualizations.halfSpaces': 'Medios espacios',
  'play.visualizations.zone14': 'Zona 14', 'play.visualizations.thirds': 'Tercios', 'play.visualizations.surface': 'Superficie', 'play.visualizations.text2d': 'Texto 2D',
  'play.visualizations.text3d': 'Texto 3D', 'play.visualizations.scoreboard': 'Marcador', 'play.visualizations.fieldRadar2dMini': 'Radar 2D mini',
  'play.visualizations.fieldRadar3d': 'Radar 3D', 'play.visualizations.fieldRadar2dTeamSize': 'Radar 2D con tamaño de equipo', 'play.visualizations.fieldRadar3dFixed': 'Radar 3D fijo',
};

/** Imágenes de la referencia → imágenes propias de Tobby (servidas por la app). */
const Images = {
  'assets/img/sprites/sparkle.apng': 'app:visualizations/sparkle.apng',
  'assets/img/sprites/sparkle2.apng': 'app:visualizations/sparkle-2.apng',
  'assets/img/visualizations/cross.png': 'app:visualizations/cross.svg',
  'assets/img/visualizations/tick.png': 'app:visualizations/tick.svg',
  'assets/img/visualizations/logo-fit.png': 'app:visualizations/logo.svg',
  'assets/img/visualizations/shirt-fill.png': 'app:visualizations/shirt-fill.svg',
  'assets/img/visualizations/field.jpg': 'app:visualizations/field.svg',
};

const lookup = (key, dict) => key.split('.').reduce((o, k) => (o ? o[k] : undefined), dict);
function translate(label) {
  if (!label) return '';
  if (typeof label === 'string') return /^play\./.test(label) ? translate({ key: label }) : label;
  const text = lookup(label.key, es) ?? MissingSpanish[label.key] ?? lookup(label.key, en) ?? label.key;
  return Object.entries(label.params ?? {}).reduce((t, [k, v]) => t.replaceAll(`{{${k}}}`, String(v)), String(text));
}

/** Reemplaza las rutas de imágenes de la referencia (en cualquier nivel de las opciones). */
function remapImages(value) {
  if (Array.isArray(value)) return value.map(remapImages);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, remapImages(v)]));
  if (typeof value === 'string' && value.startsWith('assets/')) {
    if (!Images[value]) throw new Error(`Imagen sin reemplazo propio: ${value}`);
    return Images[value];
  }
  return value;
}

/** Componentes que necesitan datos de seguimiento (VideoComponentsWithAtd en la referencia). */
const AtdTypes = ['team-size', 'offside'];

const presets = new Map();
for (const file of fs.readdirSync(layouts).filter((f) => f.endsWith('-visualizations-layout.model.ts')).sort()) {
  const source = fs.readFileSync(path.join(layouts, file), 'utf8').replace(/^export \{[^}]*\};?/m, '').replace(/^const (\w+) =/m, 'module.exports =');
  const mod = {};
  ejecutarAislado(source, { module: mod }, file);
  mod.exports.forEach((viz, position) => {
    const id = viz.id.replace(/^default-/, '');
    const existing = presets.get(id);
    if (existing) {
      if (!existing.categories.includes(viz.groupId)) existing.categories.push(viz.groupId);
      existing.categoryOrder[viz.groupId] ??= position;
      return;
    }
    const videos = viz.preset.filter((a) => (a.type ?? 'video') === 'video');
    presets.set(id, {
      id: `builtin|${id}`,
      name: translate(viz.label),
      categories: [viz.groupId],
      // Lugar en cada categoria (el panel las muestra en el mismo orden que la referencia).
      categoryOrder: { [viz.groupId]: position },
      requires: {
        atd: videos.some((a) => AtdTypes.includes(a.innerType)),
        // Sólo 3D: alguna pieza es 3D y está bloqueada en 3D o fija en la cancha (getAnnotationRequirements).
        is3d: videos.some((a) => a.options?.is3d?.checked && (a.options?.is3dLocked?.checked || a.options?.detachTrackPosition?.checked)),
      },
      items: viz.preset.map((a) => ({
        key: a._id,
        parentKey: a.parentId ?? null,
        type: a.type ?? 'video',
        innerType: a.innerType,
        name: translate(a.label) || a.name || '',
        order: a.order ?? 0,
        favoriteOptionIds: a.favoriteOptionIds ?? [],
        // Las formas planas de la referencia están centradas en su posición (fillGeometry.center()).
        options: remapImages({ ...a.options, trackIds: { values: [] }, ...(a.innerType === 'shape-planar' ? { centeredShape: { checked: true } } : {}) }),
      })),
    });
  });
}

const list = [...presets.values()];
const header = `// GENERADO por tools/import-metrica-visualizations.cjs: no editar a mano.
// Catálogo de visualizaciones incluidas, con los mismos datos que la referencia.
import type { BuiltinPresetData } from './visualization-catalog';

`;
fs.writeFileSync(out, `${header}export const BuiltinPresetsData: readonly BuiltinPresetData[] = JSON.parse(${JSON.stringify(JSON.stringify(list))});\n`);
console.log(`${list.length} visualizaciones → ${path.relative(process.cwd(), out)} (${Math.round(fs.statSync(out).size / 1024)} KB)`);
console.log('requieren seguimiento:', list.filter((p) => p.requires.atd).map((p) => p.name).join(', '));
console.log('sólo 3D:', list.filter((p) => !p.requires.atd && p.requires.is3d).map((p) => p.name).join(', '));
