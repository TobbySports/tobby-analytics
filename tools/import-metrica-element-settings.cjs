// Importa las definiciones del panel «Configuración de Elemento» de la referencia
// (Metrica Nexus) al formato de Tobby: mismas pestañas, secciones, controles,
// rangos, unidades y etiquetas (en español). Las condiciones (ocultar,
// deshabilitar, menús) son funciones en la referencia: aquí quedan nombradas
// por su control y Tobby las implementa en element-settings.rules.ts.
//
// Uso: node tools/import-metrica-element-settings.cjs <carpeta metrica-nexus-research>
// Escribe frontend/src/app/core/services/rendering/element-settings/element-settings.data.ts
const fs = require('fs');
const path = require('path');
const { rutaDentroDe, ejecutarAislado } = require('./lib/seguro.cjs');

// La investigación de la referencia vive junto al repositorio; sólo se aceptan carpetas dentro de esa misma carpeta padre.
const carpetaPadre = path.resolve(__dirname, '..', '..');
const research = rutaDentroDe(carpetaPadre, process.argv[2] ?? 'metrica-nexus-research');
const models = path.join(research, 'reconstructed/src/app/features/options/models');
const constants = path.join(research, 'reconstructed/src/app/features/options/constants/options.constants.ts');
const es = JSON.parse(fs.readFileSync(path.join(research, 'extraction/app-source/app/assets/languages/es.json'), 'utf8'));
const en = JSON.parse(fs.readFileSync(path.join(research, 'extraction/app-source/app/assets/languages/en.json'), 'utf8'));
const out = path.join(__dirname, '../frontend/src/app/core/services/rendering/element-settings/element-settings.data.ts');

/** Tipos de destello de la referencia y su imagen propia en Tobby (tools/make-visualization-images.py). */
const SpriteTypes = {
  Sparkle: 'sparkle', Sparkle2: 'sparkle2', Paintbrush: 'paintbrush', Circle: 'circle', Circle2: 'circle2',
  Explosion: 'explosion', Explosion2: 'explosion2', Explosion3: 'explosion3', Magic2: 'magic2', Shape: 'shape', Shape2: 'shape2',
};
const SpritePaths = Object.fromEntries(Object.values(SpriteTypes).map((key) => [key, `app:visualizations/${key.replace(/([a-z])(\d)$/, '$1-$2')}.apng`]));
/** Nombres en español de los destellos (la referencia muestra la clave con mayúscula). */
const SpriteLabels = {
  sparkle: 'Destello', sparkle2: 'Destello 2', paintbrush: 'Pincel', circle: 'Círculo', circle2: 'Círculo 2',
  explosion: 'Explosión', explosion2: 'Explosión 2', explosion3: 'Explosión 3', magic2: 'Magia 2', shape: 'Forma', shape2: 'Forma 2',
};

/** Copia profunda que conserva las funciones (como `_.cloneDeep`: las reglas de los controles no se pierden). */
function deepClone(value) {
  if (Array.isArray(value)) return value.map(deepClone);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, deepClone(v)]));
  return value;
}

/** Enumeraciones de la referencia: se guardan por su nombre. */
const enumStub = (name) => new Proxy({}, { get: (_, key) => (typeof key === 'string' ? key : undefined) });
const Stubs = {
  ControlType: enumStub('ControlType'), ControlUnit: enumStub('ControlUnit'), TabDefinitionType: enumStub('TabDefinitionType'),
  ChangeType: enumStub('ChangeType'), VideoComponentType: enumStub('VideoComponentType'), AnnotationType: enumStub('AnnotationType'),
  ShapePlanarType: enumStub('ShapePlanarType'), PathFilterType: enumStub('PathFilterType'), Team: enumStub('Team'),
  Visibility3dAnnotationsType: enumStub('Visibility3dAnnotationsType'), Shape3dType: enumStub('Shape3dType'), ArrowType: enumStub('ArrowType'),
  FillType: enumStub('FillType'), TextVariableType: enumStub('TextVariableType'), CursorType: enumStub('CursorType'),
  Separator: { separator: true }, assert: () => {}, _: { cloneDeep: (v) => deepClone(v), upperFirst: (s) => s.charAt(0).toUpperCase() + s.slice(1) },
  // Destellos de la referencia: los mismos tipos y opciones, con el arte propio de Tobby.
  AnimationSpriteType: SpriteTypes,
  SpriteOrientationType: { Billboard: 'billboard', Perspective: 'perspective' },
  SpriteTypeOptions: Object.fromEntries(Object.values(SpriteTypes).map((key) => [key, {
    sprite: { path: SpritePaths[key], filterType: 'Image' },
    color: { color: '#ffffff' },
    duration: { value: 1000 },
    orientation: { selected: 'billboard' },
    sizeAll: { value: 0.3 },
  }])),
  DefaultFontId: 'default', DefaultFontTypeFaceId: 'regular',
};

const cache = new Map();
const dumped = new Map();
function load(file) {
  if (cache.has(file)) return cache.get(file);
  let src = fs.readFileSync(file, 'utf8');
  const scope = {};
  for (const m of src.matchAll(/^import\s+(?:(\w+)|\*\s+as\s+(\w+)|\{([^}]*)\})\s+from\s+'([^']+)';?$/gm)) {
    const names = m[3] ? m[3].split(',').map((s) => s.trim()).filter(Boolean) : [m[1] || m[2]];
    const from = m[4];
    const local = from.startsWith('.') ? path.resolve(path.dirname(file), from) + '.ts' : null;
    // Definiciones de la referencia: los modelos y las constantes del panel de opciones (no los componentes).
    const optionsDir = path.resolve(models, '..');
    // También los modelos de animación (catálogo de transiciones), que son sólo datos.
    const renderingModels = path.resolve(research, 'reconstructed/src/app/core/models/rendering');
    const isLayout = local && fs.existsSync(local) && (
      (local.startsWith(optionsDir) && (local.includes(`${path.sep}models${path.sep}`) || local.includes(`${path.sep}constants${path.sep}`)))
      || (local.startsWith(renderingModels) && !local.endsWith('sprite-options.model.ts'))
      // Tipos de cancha del tablero táctico (sólo datos).
      || local.startsWith(path.resolve(research, 'reconstructed/src/app/core/models/field-calibration'))
    );
    for (const spec of names) {
      const [orig, , alias] = spec.trim().split(/\s/).filter(Boolean);
      if (isLayout) scope[alias ?? orig] = load(local)[orig];
      else scope[alias ?? orig] = Stubs[orig] ?? (/^[A-Z]/.test(orig) ? (/Component$/.test(orig) ? orig : enumStub(orig)) : () => undefined);
    }
  }
  // Nombres exportados con «export { a, b }» (se agregan al final, como los «export const»).
  const exportedVarsEarly = [...src.matchAll(/^export (?:var|function) (\w+)/gm)].map((m) => m[1]);
  const listed = [...src.matchAll(/^export\s*\{([^}]*)\};?/gm)].flatMap((m) => m[1].split(',').map((x) => x.trim().split(/\s/)[0]).filter(Boolean));
  src = src.replace(/^import[^\n]*$/gm, '')
    .replace(/^export\s*\{[^}]*\};?/gm, '')
    .replace(/^export const (\w+)/gm, 'exports.$1 = exports.$1 || {}; const $1')
    .replace(/^export function (\w+)/gm, 'function $1')
    .replace(/^export var (\w+)/gm, 'var $1');
  const exportsObj = {};
  // Las constantes exportadas se copian al final.
  const exportedVars = exportedVarsEarly;
  const names = [...new Set([...[...src.matchAll(/^exports\.(\w+) = /gm)].map((m) => m[1]), ...exportedVars, ...listed.filter((n) => new RegExp(`^(?:const|function|let|var) ${n}\\b`, 'm').test(src))])];
  src = src.replace(/^exports\.(\w+) = exports\.\1 \|\| \{\}; /gm, '');
  src += `\n${names.map((n) => `exports.${n} = ${n};`).join('\n')}`;
  ejecutarAislado(src, { ...scope, exports: exportsObj }, file);
  cache.set(file, exportsObj);
  return exportsObj;
}

const lookup = (key, dict) => key.split('.').reduce((o, k) => (o ? o[k] : undefined), dict);
// Nombres que no caben en el panel a su ancho mínimo.
const shorter = (label) => label.replace('Desplazamiento de Contorno', 'Desplazar Contorno');
const translate = (key) => (typeof key === 'string' ? shorter(lookup(key, es) ?? lookup(key, en) ?? key) : key);

/** Reglas con el mismo control pero distinto código según el tipo (DUMP_RULES=1 las lista). */
const RuleVariants = {
  'arrowMultiplier:isDisabled': { Trace: 'arrowMultiplier:showFuture', FutureTrail: 'arrowMultiplier:showFuture' },
  'dashSize:isDisabled': { Freehand: 'dashSize:isDashed', Trace: 'dashSize:isDashed', FutureTrail: 'dashSize:isDashed' },
};

/** Funciones de la referencia: quedan como el nombre de la regla que Tobby implementa. */
let currentType = "";
function clean(value, keyName, controlId) {
  if (typeof value === 'function') {
    // Se nombran por la función de la referencia (la misma función sirve a varios controles).
    const named = value.name && !/^(?:anonymous|isHidden|isDisabled|fillValues|fillMenu|onClickMenu|alias)$/.test(value.name) ? value.name.replace(/^_/, '') : `${controlId ?? '?'}:${keyName}`;
    const rule = RuleVariants[named]?.[currentType] ?? named;
    if (process.env.DUMP_RULES) {
      // Variantes por tipo: la misma regla con código distinto en otro tipo se tiene que distinguir.
      const source = value.toString().replace(/\s+/g, ' ');
      const variants = dumped.get(rule) ?? new Map();
      variants.set(source, [...(variants.get(source) ?? []), currentType]);
      dumped.set(rule, variants);
    }
    return { rule };
  }
  if (Array.isArray(value)) return value.map((v) => clean(v, keyName, controlId));
  if (value && typeof value === 'object') {
    const id = typeof value.id === 'string' ? value.id : controlId;
    const result = {};
    for (const [k, v] of Object.entries(value)) {
      // Los íconos de la referencia son su arte: Tobby dibuja los suyos.
      if (k === 'icon') continue;
      if (k === 'label' || k === 'labelText') result[k] = translate(v);
      else result[k] = clean(v, k, id);
    }
    return result;
  }
  return value;
}

const Types = {
  Group: 'group-video', StandardGroup: 'group', Slide: 'slide', TacticalBoard: 'tactical-board', ShapePlanar: 'shape-planar', Shape3d: 'shape-3d', Ring: 'ring', Radar: 'radar', Circle: 'circle', Halo: 'halo',
  Polygon: 'line', Line: 'line', Freehand: 'freehand', Trace: 'trail', FutureTrail: 'trail', Magnifier: 'magnifier', Text: 'text',
  Dragger: 'dragger', TeamSize: 'team-size', Offside: 'offside', FieldRadar: 'field-radar', Surface: 'surface',
};
const GroupLabels = { Polygon: 'play.visualizations.polygon', Line: 'play.visualizations.line', Trace: 'play.visualizations.trace', FutureTrail: 'play.visualizations.futureTrail' };
const layouts = {};
for (const [type, file] of Object.entries(Types)) {
  const mod = load(path.join(models, `${file}-layout.model.ts`));
  const layout = Object.values(mod).find(Array.isArray);
  const tabs = JSON.parse(JSON.stringify(layout, (k, v) => (typeof v === 'function' ? `__fn__` : v)));
  // Las funciones se reemplazan por reglas con nombre (control:propiedad).
  currentType = type;
  const named = clean(rehydrate(layout), undefined, undefined);
  if (GroupLabels[type]) named[1].groups[0].label = translate(GroupLabels[type]);
  // Diapositiva y tablero: las secciones de la secuencia (calibración de cancha y croma
  // del medio, `baseId: timeline`) no van en este panel; Tobby las trata como las del video.
  const ofTimeline = (v) => String(v.baseId ?? '').startsWith('timeline');
  const own = named
    .map((tab) => ({ ...tab, groups: tab.groups.filter((g) => !ofTimeline(g) && !(g.components.length > 0 && g.components.every(ofTimeline))) }))
    .filter((tab, i) => tab.groups.length > 0 || named[i].groups.length === 0);
  layouts[type] = own;
  void tabs;
}
function rehydrate(v) { return v; }

// Catálogo de transiciones (entrada, salida, bucle) y editores de cada una.
const anim = path.join(research, 'reconstructed/src/app/core/models/rendering/animations');
const inMod = load(path.join(anim, 'animation-in-layout.model.ts'));
const outMod = load(path.join(anim, 'animation-out-layout.model.ts'));
const loopMod = load(path.join(anim, 'animation-loop-layout.model.ts'));
const animConstants = load(path.join(anim, 'animation.constants.ts'));
const pick = (mod, suffix) => Object.fromEntries(Object.entries(mod).map(([k, v]) => [k.replace(suffix, '') || 'common', v]));
const transitionCatalog = { In: pick(inMod, /InTransitions$/), Out: pick(outMod, /OutTransitions$/), Loop: pick(loopMod, /LoopTransitions$/) };
const transitionLabels = Object.fromEntries(Object.entries(animConstants.AnimationLabelMapping).map(([id, key]) => [id, translate(key)]));
const editors = path.join(research, 'reconstructed/src/app/features/options/components/effect-transition/models');
const editorMods = Object.assign({}, ...fs.readdirSync(editors).map((f) => load(path.join(editors, f))));
currentType = 'transition';
const transitionEditors = clean(Object.fromEntries(Object.entries(editorMods).filter(([k]) => /TransitionLayout$/.test(k)).map(([k, v]) => [k.replace(/TransitionLayout$/, ''), v])), undefined, undefined);
// Nombres propios de los destellos (la referencia los muestra en inglés).
for (const option of transitionEditors.Sprite[0].values.options) option.label = SpriteLabels[Object.keys(SpritePaths).find((k) => SpritePaths[k] === option.id)] ?? option.label;
transitionEditors.Sprite[0].values.selected = SpritePaths.sparkle;

const header = `// GENERADO por tools/import-metrica-element-settings.cjs: no editar a mano.
// Definiciones del panel «Configuración de Elemento» por tipo, con los mismos
// controles, rangos, unidades y etiquetas que la referencia.
import type { SettingsControl, SettingsTab, TransitionCatalog } from './element-settings.model';

`;
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, `${header}export const ElementSettingsData: Readonly<Record<string, readonly SettingsTab[]>> = ${JSON.stringify(layouts, null, 1)};

/** Transiciones que se pueden agregar: las comunes y las propias de algunos tipos. */
export const TransitionCatalogData: TransitionCatalog = ${JSON.stringify(transitionCatalog, null, 1)};

/** Nombre de cada transición. */
export const TransitionLabels: Readonly<Record<string, string>> = ${JSON.stringify(transitionLabels, null, 1)};

/** Controles del editor de cada transición (InOut y Loop son la base; el resto se agrega según el tipo). */
export const TransitionEditorData: Readonly<Record<string, readonly SettingsControl[]>> = ${JSON.stringify(transitionEditors, null, 1)};
`);
const rules = new Set();
JSON.stringify(layouts, (k, v) => { if (v && v.rule) rules.add(v.rule); return v; });
console.log(`${Object.keys(layouts).length} tipos → ${path.relative(process.cwd(), out)} (${Math.round(fs.statSync(out).size / 1024)} KB)`);
console.log('reglas:', [...rules].sort((a, b) => a.localeCompare(b)).join(' '));
if (process.env.DUMP_RULES) {
  for (const [k, variants] of [...dumped].sort(([a], [b]) => a.localeCompare(b))) {
    if (variants.size < 2 && !process.env.DUMP_ALL) continue;
    console.log(`\n=== ${k}`);
    for (const [source, types] of variants) console.log(`  [${[...new Set(types)].join(', ')}] ${source}`);
  }
}
