/**
 * 《云枢灵宠》高清 3D 国风立绘精灵构建器（零 innerHTML，零 404）
 * 10 张 3D 高清资产已就绪；未生成的高阶/Boss 图自动使用同源高清立绘+光效法阵或高精青瓷渐变矢量兜底。
 */

import { buildEggSvgElement, buildPetSvgElement } from './pet-svg.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

export const AVAILABLE_SPRITE_ASSETS = [
  'egg',
  'bamboo_fox_1',
  'bamboo_fox_2',
  'bamboo_fox_3',
  'cinnabar_koi_1',
  'cinnabar_koi_2',
  'cinnabar_koi_3',
  'spirit_sparrow_1',
  'enemy_minion',
  'stage_bg',
];

const AVAILABLE_SET = new Set(AVAILABLE_SPRITE_ASSETS);

const VALID_SPECIES = new Set([
  'bamboo_fox',
  'celadon_dragon',
  'cinnabar_koi',
  'spirit_sparrow',
]);

export function getPetSpriteUrl(speciesId = 'bamboo_fox', stage = 1) {
  const sp = VALID_SPECIES.has(speciesId) ? speciesId : 'bamboo_fox';
  const s = [1, 2, 3].includes(Number(stage)) ? Number(stage) : 1;
  const exact = `${sp}_${s}`;
  if (AVAILABLE_SET.has(exact)) {
    return `/pets/${exact}.webp`;
  }
  // 竹雀二/三阶暂复用一阶高清立绘 + 仙羽升阶光环，零 404
  if (sp === 'spirit_sparrow' && AVAILABLE_SET.has('spirit_sparrow_1')) {
    return '/pets/spirit_sparrow_1.webp';
  }
  // 青瓷龙暂直接渲染立体青瓷渐变 SVG，零 404
  return null;
}

export function getEggSpriteUrl() {
  return AVAILABLE_SET.has('egg') ? '/pets/egg.webp' : null;
}

export function getEnemySpriteUrl(isBoss = false) {
  if (isBoss && AVAILABLE_SET.has('enemy_boss')) return '/pets/enemy_boss.webp';
  return AVAILABLE_SET.has('enemy_minion') ? '/pets/enemy_minion.webp' : null;
}

export function getStageBgUrl() {
  return AVAILABLE_SET.has('stage_bg') ? '/pets/stage_bg.webp' : null;
}

function svgEl(doc, tag, attrs = {}, parent = null) {
  const node = doc.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  if (parent) parent.appendChild(node);
  return node;
}

function buildRuneRingSvg(doc, { variant = 'normal', stage = 1, isBoss = false } = {}) {
  const svg = svgEl(doc, 'svg', {
    viewBox: '0 0 120 120',
    class: 'pet-sprite-rune',
    'aria-hidden': 'true',
  });

  const color = isBoss
    ? 'var(--seal, #d96b55)'
    : variant === 'gilded_seal'
      ? 'var(--warning, #d9a441)'
      : variant === 'jade_ink'
        ? 'var(--primary, #4db898)'
        : 'var(--primary, #1f6b56)';

  const outerDash = isBoss ? '8 5 2 5' : variant === 'gilded_seal' ? '12 5 3 5' : '16 8';
  svgEl(doc, 'circle', {
    cx: 60, cy: 60, r: 52, fill: 'none', stroke: color,
    'stroke-width': isBoss || stage >= 3 ? 2.2 : 1.5,
    'stroke-dasharray': outerDash,
    opacity: isBoss || variant !== 'normal' ? 0.85 : 0.48,
  }, svg);

  if (stage >= 2 || variant !== 'normal' || isBoss) {
    svgEl(doc, 'circle', {
      cx: 60, cy: 60, r: 42, fill: 'none', stroke: color,
      'stroke-width': 1.2,
      'stroke-dasharray': '4 6',
      opacity: 0.48,
    }, svg);
  }

  if (stage >= 3 || variant === 'gilded_seal' || isBoss) {
    const pts = [
      [60, 4], [116, 60], [60, 116], [4, 60],
      [22, 22], [98, 22], [98, 98], [22, 98],
    ];
    for (let i = 0; i < pts.length; i += 1) {
      const [cx, cy] = pts[i];
      const rad = i < 4 ? 4.8 : 2.6;
      svgEl(doc, 'path', {
        d: `M${cx} ${cy - rad} L${cx + rad * 0.34} ${cy - rad * 0.34} L${cx + rad} ${cy} L${cx + rad * 0.34} ${cy + rad * 0.34} L${cx} ${cy + rad} L${cx - rad * 0.34} ${cy + rad * 0.34} L${cx - rad} ${cy} L${cx - rad * 0.34} ${cy - rad * 0.34} Z`,
        fill: color,
        opacity: i < 4 ? 0.9 : 0.65,
      }, svg);
    }
  }
  return svg;
}

export function buildPetSpriteNode(
  doc,
  {
    speciesId = 'bamboo_fox',
    stage = 1,
    variant = 'normal',
    expression = 'idle',
    size = 180,
    alt = '',
    showRune = true,
    eager = false,
  } = {},
) {
  const s = [1, 2, 3].includes(Number(stage)) ? Number(stage) : 1;
  const v = variant === 'jade_ink' || variant === 'gilded_seal' ? variant : 'normal';
  const url = getPetSpriteUrl(speciesId, s);
  const isAscendedProxy = Boolean(url && !AVAILABLE_SET.has(`${speciesId}_${s}`));

  const wrap = doc.createElement('div');
  wrap.className = [
    'pet-sprite',
    `pet-sprite--${speciesId}`,
    `pet-sprite--stage-${s}`,
    `pet-sprite--${v}`,
    `pet-sprite--expr-${expression}`,
    isAscendedProxy ? `pet-sprite--ascended-s${s}` : '',
  ].filter(Boolean).join(' ');
  wrap.style.setProperty('--pet-size', `${Math.max(36, Math.round(size))}px`);

  const shadow = doc.createElement('span');
  shadow.className = 'pet-sprite-shadow';
  shadow.setAttribute('aria-hidden', 'true');
  wrap.appendChild(shadow);

  if (showRune && (s >= 2 || v !== 'normal' || size >= 110)) {
    wrap.appendChild(buildRuneRingSvg(doc, { variant: v, stage: s }));
  }

  if (!url) {
    const svgNode = buildPetSvgElement(doc, {
      speciesId,
      stage: s,
      variant: v,
      expression,
      size: Math.round(size * 0.92),
    });
    svgNode.classList.add('pet-sprite-img', 'pet-sprite-svg-fallback');
    wrap.appendChild(svgNode);
    return wrap;
  }

  const img = doc.createElement('img');
  img.className = 'pet-sprite-img';
  img.src = url;
  img.alt = alt || `${speciesId} stage ${s}`;
  img.width = size;
  img.height = size;
  img.draggable = false;
  img.decoding = 'async';
  img.loading = eager ? 'eager' : 'lazy';
  img.addEventListener('error', () => {
    if (img.dataset.fallback === '1') return;
    img.dataset.fallback = '1';
    const fallback = buildPetSvgElement(doc, {
      speciesId,
      stage: s,
      variant: v,
      expression,
      size: Math.round(size * 0.92),
    });
    fallback.classList.add('pet-sprite-img', 'pet-sprite-svg-fallback');
    img.replaceWith(fallback);
  });
  wrap.appendChild(img);

  return wrap;
}

export function buildEggSpriteNode(doc, { size = 120, alt = 'Spirit Egg', eager = true } = {}) {
  const url = getEggSpriteUrl();
  const wrap = doc.createElement('div');
  wrap.className = 'pet-sprite pet-sprite--egg';
  wrap.style.setProperty('--pet-size', `${Math.max(36, Math.round(size))}px`);

  const shadow = doc.createElement('span');
  shadow.className = 'pet-sprite-shadow';
  shadow.setAttribute('aria-hidden', 'true');
  wrap.appendChild(shadow);

  if (size >= 80) {
    wrap.appendChild(buildRuneRingSvg(doc, { variant: 'jade_ink', stage: 2 }));
  }

  if (!url) {
    const svgNode = buildEggSvgElement(doc, Math.round(size * 0.92));
    svgNode.classList.add('pet-sprite-img', 'pet-sprite-svg-fallback');
    wrap.appendChild(svgNode);
    return wrap;
  }

  const img = doc.createElement('img');
  img.className = 'pet-sprite-img';
  img.src = url;
  img.alt = alt;
  img.width = size;
  img.height = size;
  img.draggable = false;
  img.decoding = 'async';
  img.loading = eager ? 'eager' : 'lazy';
  img.addEventListener('error', () => {
    if (img.dataset.fallback === '1') return;
    img.dataset.fallback = '1';
    img.replaceWith(buildEggSvgElement(doc, Math.round(size * 0.92)));
  });
  wrap.appendChild(img);

  return wrap;
}

export function buildEnemySpriteNode(doc, { isBoss = false, size = 128, alt = 'Trial Spirit' } = {}) {
  const url = getEnemySpriteUrl(isBoss);
  const actualSize = isBoss ? Math.round(size * 1.18) : size;
  const wrap = doc.createElement('div');
  wrap.className = `pet-sprite pet-sprite--enemy${isBoss ? ' pet-sprite--boss' : ''}`;
  wrap.style.setProperty('--pet-size', `${Math.max(48, Math.round(actualSize))}px`);

  const shadow = doc.createElement('span');
  shadow.className = 'pet-sprite-shadow';
  shadow.setAttribute('aria-hidden', 'true');
  wrap.appendChild(shadow);

  if (isBoss) {
    wrap.appendChild(buildRuneRingSvg(doc, { isBoss: true, stage: 3 }));
  }

  if (!url) {
    const svgNode = buildPetSvgElement(doc, {
      speciesId: isBoss ? 'celadon_dragon' : 'bamboo_fox',
      stage: isBoss ? 3 : 1,
      variant: isBoss ? 'gilded_seal' : 'jade_ink',
      size: Math.round(actualSize * 0.9),
    });
    svgNode.classList.add('pet-sprite-img', 'pet-sprite-svg-fallback');
    wrap.appendChild(svgNode);
    return wrap;
  }

  const img = doc.createElement('img');
  img.className = 'pet-sprite-img';
  img.src = url;
  img.alt = alt;
  img.width = actualSize;
  img.height = actualSize;
  img.draggable = false;
  img.decoding = 'async';
  img.loading = 'eager';
  img.addEventListener('error', () => {
    if (img.dataset.fallback === '1') return;
    img.dataset.fallback = '1';
    img.replaceWith(
      buildPetSvgElement(doc, {
        speciesId: isBoss ? 'celadon_dragon' : 'bamboo_fox',
        stage: isBoss ? 3 : 1,
        variant: isBoss ? 'gilded_seal' : 'jade_ink',
        size: Math.round(actualSize * 0.9),
      }),
    );
  });
  wrap.appendChild(img);

  return wrap;
}
