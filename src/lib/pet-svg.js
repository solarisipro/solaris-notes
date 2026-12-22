/**
 * 分层矢量 SVG 灵宠渲染器（零 innerHTML，纯 DOM createElementNS 构建）
 * 完整覆盖：4 物种 × 3 阶进化（12 种形态）+ 2 种变异光环（墨玉 / 朱砂鎏金）+ 4 种表情层。
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

function el(doc, tag, attrs = {}, parent = null) {
  const node = doc.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) {
      node.setAttribute(k, String(v));
    }
  }
  if (parent) parent.appendChild(node);
  return node;
}

function getPalette(speciesId, variant) {
  const base = {
    bamboo_fox: {
      body: 'var(--pet-fox-body, #e8f1ec)',
      shade: 'var(--pet-fox-shade, #9dc2b3)',
      accent: 'var(--pet-fox-accent, #1f6b56)',
      cheek: 'var(--pet-cheek, #d9826c)',
      ink: 'var(--pet-ink, #172721)',
    },
    celadon_dragon: {
      body: 'var(--pet-dragon-body, #d9ece6)',
      shade: 'var(--pet-dragon-shade, #7fb3a3)',
      accent: 'var(--pet-dragon-accent, #266b68)',
      cheek: 'var(--pet-cheek, #d9826c)',
      ink: 'var(--pet-ink, #162624)',
    },
    cinnabar_koi: {
      body: 'var(--pet-koi-body, #f5e2da)',
      shade: 'var(--pet-koi-shade, #d97a63)',
      accent: 'var(--pet-koi-accent, #b64833)',
      cheek: 'var(--pet-cheek, #e08d77)',
      ink: 'var(--pet-ink, #2a1d1a)',
    },
    spirit_sparrow: {
      body: 'var(--pet-sparrow-body, #e7efe9)',
      shade: 'var(--pet-sparrow-shade, #86b39d)',
      accent: 'var(--pet-sparrow-accent, #2d7a5e)',
      cheek: 'var(--pet-cheek, #d9826c)',
      ink: 'var(--pet-ink, #17261f)',
    },
  }[speciesId] || {
    body: '#e8f1ec',
    shade: '#9dc2b3',
    accent: '#1f6b56',
    cheek: '#d9826c',
    ink: '#172721',
  };

  if (variant === 'jade_ink') {
    return {
      body: '#2a473e',
      shade: '#4db898',
      accent: '#7de0c0',
      cheek: '#7de0c0',
      ink: '#eef7f3',
      aura: '#4db898',
      aura2: '#9cefd4',
    };
  }
  if (variant === 'gilded_seal') {
    return {
      body: '#f7ead6',
      shade: '#cf9844',
      accent: '#b64833',
      cheek: '#e07a60',
      ink: '#2d2016',
      aura: '#d9a441',
      aura2: '#c9563c',
    };
  }
  return { ...base, aura: null, aura2: null };
}

function addVariantAura(doc, layer, p, variant) {
  if (!variant || variant === 'normal' || !p.aura) return;
  const g = el(doc, 'g', { class: `pet-aura pet-aura--${variant}` }, layer);
  el(doc, 'circle', {
    cx: 60, cy: 62, r: 46, fill: 'none', stroke: p.aura,
    'stroke-width': variant === 'gilded_seal' ? 2.2 : 1.8,
    'stroke-dasharray': variant === 'gilded_seal' ? '10 6 3 6' : '16 8',
    opacity: 0.72,
  }, g);
  el(doc, 'circle', {
    cx: 60, cy: 62, r: 38, fill: p.aura, opacity: variant === 'gilded_seal' ? 0.1 : 0.08,
  }, g);

  if (variant === 'gilded_seal') {
    const stars = [
      [18, 30], [103, 34], [22, 92], [99, 90], [60, 12],
    ];
    for (const [sx, sy] of stars) {
      el(doc, 'path', {
        d: `M${sx} ${sy - 4} L${sx + 1.3} ${sy - 1.3} L${sx + 4} ${sy} L${sx + 1.3} ${sy + 1.3} L${sx} ${sy + 4} L${sx - 1.3} ${sy + 1.3} L${sx - 4} ${sy} L${sx - 1.3} ${sy - 1.3} Z`,
        fill: sx === 60 ? p.aura2 : p.aura,
        opacity: 0.9,
      }, g);
    }
  } else {
    el(doc, 'circle', { cx: 16, cy: 52, r: 3.2, fill: p.aura2, opacity: 0.85 }, g);
    el(doc, 'circle', { cx: 104, cy: 68, r: 2.8, fill: p.aura, opacity: 0.8 }, g);
    el(doc, 'circle', { cx: 60, cy: 14, r: 2.5, fill: p.aura2, opacity: 0.75 }, g);
  }
}

function addEyes(doc, g, cxLeft, cxRight, cy, p, expression = 'idle') {
  const eyes = el(doc, 'g', { class: `pet-eyes pet-eyes--${expression}` }, g);
  if (expression === 'happy') {
    el(doc, 'path', {
      d: `M${cxLeft - 4} ${cy + 1} Q${cxLeft} ${cy - 4} ${cxLeft + 4} ${cy + 1}`,
      fill: 'none', stroke: p.ink, 'stroke-width': 2.2, 'stroke-linecap': 'round',
    }, eyes);
    el(doc, 'path', {
      d: `M${cxRight - 4} ${cy + 1} Q${cxRight} ${cy - 4} ${cxRight + 4} ${cy + 1}`,
      fill: 'none', stroke: p.ink, 'stroke-width': 2.2, 'stroke-linecap': 'round',
    }, eyes);
  } else if (expression === 'sleepy') {
    el(doc, 'path', {
      d: `M${cxLeft - 4} ${cy} Q${cxLeft} ${cy + 3} ${cxLeft + 4} ${cy}`,
      fill: 'none', stroke: p.ink, 'stroke-width': 2, 'stroke-linecap': 'round',
    }, eyes);
    el(doc, 'path', {
      d: `M${cxRight - 4} ${cy} Q${cxRight} ${cy + 3} ${cxRight + 4} ${cy}`,
      fill: 'none', stroke: p.ink, 'stroke-width': 2, 'stroke-linecap': 'round',
    }, eyes);
  } else {
    const r = expression === 'surprised' ? 4.2 : 3.2;
    el(doc, 'circle', { cx: cxLeft, cy, r, fill: p.ink }, eyes);
    el(doc, 'circle', { cx: cxRight, cy, r, fill: p.ink }, eyes);
    el(doc, 'circle', { cx: cxLeft - 1.1, cy: cy - 1.1, r: 1.15, fill: '#ffffff' }, eyes);
    el(doc, 'circle', { cx: cxRight - 1.1, cy: cy - 1.1, r: 1.15, fill: '#ffffff' }, eyes);
  }
  el(doc, 'ellipse', { cx: cxLeft - 5, cy: cy + 5, rx: 3.4, ry: 2, fill: p.cheek, opacity: 0.55 }, g);
  el(doc, 'ellipse', { cx: cxRight + 5, cy: cy + 5, rx: 3.4, ry: 2, fill: p.cheek, opacity: 0.55 }, g);
}

function drawFox(doc, body, stage, p, expression) {
  const tailG = el(doc, 'g', { class: 'pet-tail' }, body);
  if (stage === 1) {
    el(doc, 'path', {
      d: 'M78 78 C96 76, 102 58, 92 48 C84 52, 82 64, 72 72 Z',
      fill: p.shade, stroke: p.accent, 'stroke-width': 1.6,
    }, tailG);
    el(doc, 'path', { d: 'M89 54 C93 58, 91 64, 86 66', fill: p.body }, tailG);
  } else if (stage === 2) {
    const angles = [-28, 0, 28];
    for (const a of angles) {
      el(doc, 'path', {
        d: 'M74 74 C98 70, 108 46, 94 34 C84 44, 78 58, 68 68 Z',
        fill: a === 0 ? p.accent : p.shade, stroke: p.ink, 'stroke-width': 1.2,
        opacity: a === 0 ? 0.92 : 0.85,
        transform: `rotate(${a} 74 74)`,
      }, tailG);
    }
  } else {
    const fan = [-55, -38, -20, -4, 14, 32, 50];
    for (let i = 0; i < fan.length; i += 1) {
      el(doc, 'path', {
        d: 'M60 76 C96 68, 112 40, 96 24 C84 36, 74 52, 60 66 Z',
        fill: i % 2 === 0 ? p.shade : p.body,
        stroke: p.accent,
        'stroke-width': 1.3,
        transform: `rotate(${fan[i]} 60 74)`,
      }, tailG);
    }
    el(doc, 'circle', { cx: 60, cy: 20, r: 5.5, fill: p.accent, opacity: 0.9 }, body);
    el(doc, 'path', { d: 'M48 25 L54 17 L60 22 L66 17 L72 25', fill: 'none', stroke: p.accent, 'stroke-width': 2, 'stroke-linecap': 'round' }, body);
  }

  // 身躯与飘带
  el(doc, 'ellipse', { cx: 56, cy: 76, rx: stage >= 2 ? 20 : 18, ry: stage >= 2 ? 17 : 15, fill: p.body, stroke: p.accent, 'stroke-width': 1.8 }, body);
  if (stage >= 2) {
    el(doc, 'path', { d: 'M38 66 Q56 76 74 66 Q66 78 56 78 Q46 78 38 66 Z', fill: p.accent, opacity: 0.9 }, body);
  }

  // 头部与耳朵
  el(doc, 'path', { d: 'M40 44 L36 22 L52 36 Z', fill: p.body, stroke: p.accent, 'stroke-width': 1.8, 'stroke-linejoin': 'round' }, body);
  el(doc, 'path', { d: 'M72 44 L76 22 L60 36 Z', fill: p.body, stroke: p.accent, 'stroke-width': 1.8, 'stroke-linejoin': 'round' }, body);
  el(doc, 'path', { d: 'M41 38 L39 27 L48 35 Z', fill: p.shade }, body);
  el(doc, 'path', { d: 'M71 38 L73 27 L64 35 Z', fill: p.shade }, body);
  el(doc, 'ellipse', { cx: 56, cy: 50, rx: 21, ry: 18, fill: p.body, stroke: p.accent, 'stroke-width': 1.8 }, body);

  // 竹叶发饰
  el(doc, 'path', { d: 'M44 35 C38 30, 32 33, 30 38 C36 39, 41 38, 44 35 Z', fill: p.accent }, body);

  // 眉心印记与五官
  if (stage >= 2) {
    el(doc, 'path', { d: 'M56 39 L58.5 43 L56 46 L53.5 43 Z', fill: p.accent }, body);
  }
  addEyes(doc, body, 48, 64, 51, p, expression);
  el(doc, 'path', { d: 'M54.2 55 L57.8 55 L56 57.5 Z', fill: p.ink }, body);
  el(doc, 'path', { d: 'M52 59 Q56 62 60 59', fill: 'none', stroke: p.ink, 'stroke-width': 1.5, 'stroke-linecap': 'round' }, body);

  // 小爪子
  el(doc, 'ellipse', { cx: 47, cy: 90, rx: 6, ry: 4, fill: p.shade, stroke: p.accent, 'stroke-width': 1.4 }, body);
  el(doc, 'ellipse', { cx: 65, cy: 90, rx: 6, ry: 4, fill: p.shade, stroke: p.accent, 'stroke-width': 1.4 }, body);
}

function drawDragon(doc, body, stage, p, expression) {
  const gradSuffix = `${stage}_${p.aura || 'base'}`.replace(/[^a-zA-Z0-9_]/g, '');
  const defs = el(doc, 'defs', {}, body);

  const skinGrad = el(doc, 'radialGradient', { id: `dr_skin_${gradSuffix}`, cx: '38%', cy: '32%', r: '68%' }, defs);
  el(doc, 'stop', { offset: '0%', 'stop-color': '#f3faf7' }, skinGrad);
  el(doc, 'stop', { offset: '42%', 'stop-color': p.aura === '#d9a441' ? '#f3dcab' : '#bce0d4' }, skinGrad);
  el(doc, 'stop', { offset: '100%', 'stop-color': p.shade || '#5e9e8b' }, skinGrad);

  const bellyGrad = el(doc, 'linearGradient', { id: `dr_belly_${gradSuffix}`, x1: '0%', y1: '0%', x2: '0%', y2: '100%' }, defs);
  el(doc, 'stop', { offset: '0%', 'stop-color': '#fffdf5' }, bellyGrad);
  el(doc, 'stop', { offset: '100%', 'stop-color': p.aura === '#d9a441' ? '#e7bf6d' : '#d5eee5' }, bellyGrad);

  const wingGrad = el(doc, 'linearGradient', { id: `dr_wing_${gradSuffix}`, x1: '0%', y1: '0%', x2: '100%', y2: '100%' }, defs);
  el(doc, 'stop', { offset: '0%', 'stop-color': '#dff7ef', 'stop-opacity': 0.95 }, wingGrad);
  el(doc, 'stop', { offset: '100%', 'stop-color': p.accent || '#1f6b56', 'stop-opacity': 0.78 }, wingGrad);

  const pearlGrad = el(doc, 'radialGradient', { id: `dr_pearl_${gradSuffix}`, cx: '35%', cy: '30%', r: '65%' }, defs);
  el(doc, 'stop', { offset: '0%', 'stop-color': '#ffffff' }, pearlGrad);
  el(doc, 'stop', { offset: '55%', 'stop-color': stage >= 3 ? '#f8d26e' : '#7ae2c2' }, pearlGrad);
  el(doc, 'stop', { offset: '100%', 'stop-color': stage >= 3 ? '#c97e2a' : '#1f6b56' }, pearlGrad);

  const tailG = el(doc, 'g', { class: 'pet-tail' }, body);
  el(doc, 'path', {
    d: stage >= 3
      ? 'M72 78 C98 86, 110 58, 96 40 C90 48, 88 64, 72 70'
      : 'M72 78 C92 84, 102 65, 90 56',
    fill: 'none', stroke: `url(#dr_skin_${gradSuffix})`, 'stroke-width': stage >= 2 ? 9 : 7, 'stroke-linecap': 'round',
  }, tailG);
  el(doc, 'path', {
    d: stage >= 3
      ? 'M72 78 C98 86, 110 58, 96 40'
      : 'M72 78 C92 84, 102 65, 90 56',
    fill: 'none', stroke: p.accent, 'stroke-width': 1.2, 'stroke-linecap': 'round', opacity: 0.45,
  }, tailG);
  if (stage >= 2) {
    el(doc, 'path', { d: 'M89 55 C95 45, 107 47, 103 58 C97 62, 92 61, 89 55 Z', fill: `url(#dr_wing_${gradSuffix})`, stroke: p.accent, 'stroke-width': 1.2 }, tailG);
  }

  // 三阶应龙云翼与祥云灵珠
  if (stage === 3) {
    el(doc, 'path', { d: 'M42 66 C14 44, 10 24, 34 32 C30 46, 38 56, 46 60 Z', fill: `url(#dr_wing_${gradSuffix})`, stroke: p.accent, 'stroke-width': 1.6 }, body);
    el(doc, 'path', { d: 'M78 66 C106 44, 110 24, 86 32 C90 46, 82 56, 74 60 Z', fill: `url(#dr_wing_${gradSuffix})`, stroke: p.accent, 'stroke-width': 1.6 }, body);
    el(doc, 'circle', { cx: 93, cy: 25, r: 6.5, fill: `url(#dr_pearl_${gradSuffix})` }, body);
    el(doc, 'circle', { cx: 93, cy: 25, r: 10, fill: 'none', stroke: '#f5cb66', 'stroke-width': 1.5, 'stroke-dasharray': '5 3', opacity: 0.85 }, body);
  } else {
    el(doc, 'circle', { cx: 60, cy: 76, r: 8.5, fill: `url(#dr_pearl_${gradSuffix})`, opacity: 0.96 }, body);
    el(doc, 'circle', { cx: 57.5, cy: 73.2, r: 2.4, fill: '#ffffff', opacity: 0.8 }, body);
  }

  // 圆润青瓷身躯
  el(doc, 'ellipse', { cx: 60, cy: 76, rx: stage >= 2 ? 21 : 19, ry: 17.5, fill: `url(#dr_skin_${gradSuffix})`, stroke: p.accent, 'stroke-width': 1.6 }, body);
  el(doc, 'path', { d: 'M47 67 Q60 91 73 67 Q60 64 47 67 Z', fill: `url(#dr_belly_${gradSuffix})`, opacity: 0.9 }, body);
  el(doc, 'path', { d: 'M51 74 Q60 77 69 74 M52 80 Q60 83 68 80', fill: 'none', stroke: p.shade, 'stroke-width': 1.2, opacity: 0.55 }, body);

  // 抱珠小爪（1阶抱着青瓷灵珠）
  if (stage === 1) {
    el(doc, 'circle', { cx: 60, cy: 76, r: 7.5, fill: `url(#dr_pearl_${gradSuffix})` }, body);
    el(doc, 'circle', { cx: 57.6, cy: 73.4, r: 2.3, fill: '#ffffff', opacity: 0.88 }, body);
    el(doc, 'ellipse', { cx: 52, cy: 76, rx: 4.5, ry: 3.5, fill: `url(#dr_skin_${gradSuffix})`, stroke: p.accent, 'stroke-width': 1.2 }, body);
    el(doc, 'ellipse', { cx: 68, cy: 76, rx: 4.5, ry: 3.5, fill: `url(#dr_skin_${gradSuffix})`, stroke: p.accent, 'stroke-width': 1.2 }, body);
  }

  // 龙角（按进化阶数渐次华丽）
  const hornColor = stage >= 3 ? '#d9a441' : p.accent;
  if (stage === 1) {
    el(doc, 'path', { d: 'M46 34 L41 19 L53 31 Z', fill: hornColor }, body);
    el(doc, 'path', { d: 'M74 34 L79 19 L67 31 Z', fill: hornColor }, body);
  } else if (stage === 2) {
    el(doc, 'path', { d: 'M45 36 C36 22, 37 16, 44 14 M41 24 L34 21', fill: 'none', stroke: hornColor, 'stroke-width': 3.6, 'stroke-linecap': 'round' }, body);
    el(doc, 'path', { d: 'M75 36 C84 22, 83 16, 76 14 M79 24 L86 21', fill: 'none', stroke: hornColor, 'stroke-width': 3.6, 'stroke-linecap': 'round' }, body);
  } else {
    el(doc, 'path', { d: 'M45 36 C33 21, 31 12, 42 10 M38 23 L29 19 M40 16 L46 8', fill: 'none', stroke: hornColor, 'stroke-width': 3.8, 'stroke-linecap': 'round' }, body);
    el(doc, 'path', { d: 'M75 36 C87 21, 89 12, 78 10 M82 23 L91 19 M80 16 L74 8', fill: 'none', stroke: hornColor, 'stroke-width': 3.8, 'stroke-linecap': 'round' }, body);
  }

  // 龙首高光釉面质感
  el(doc, 'ellipse', { cx: 60, cy: 50, rx: 23, ry: 20, fill: `url(#dr_skin_${gradSuffix})`, stroke: p.accent, 'stroke-width': 1.6 }, body);
  el(doc, 'ellipse', { cx: 52, cy: 38, rx: 8.5, ry: 4.5, fill: '#ffffff', opacity: 0.45, transform: 'rotate(-16 52 38)' }, body);
  el(doc, 'path', { d: 'M43 62 Q52 69 60 62 Q68 69 77 62', fill: 'none', stroke: '#ffffff', 'stroke-width': 2.5, 'stroke-linecap': 'round', opacity: 0.7 }, body);
  if (stage >= 2) {
    el(doc, 'path', { d: 'M60 34 L63 39 L60 44 L57 39 Z', fill: hornColor }, body);
  }

  // 大眼高光与五官
  addEyes(doc, body, 50.5, 69.5, 49.5, p, expression);
  if (expression !== 'happy' && expression !== 'sleepy') {
    el(doc, 'circle', { cx: 50.5, cy: 49.5, r: 4.6, fill: p.ink }, body);
    el(doc, 'circle', { cx: 69.5, cy: 49.5, r: 4.6, fill: p.ink }, body);
    el(doc, 'circle', { cx: 49, cy: 47.6, r: 1.7, fill: '#ffffff' }, body);
    el(doc, 'circle', { cx: 68, cy: 47.6, r: 1.7, fill: '#ffffff' }, body);
    el(doc, 'circle', { cx: 52, cy: 51.3, r: 0.9, fill: '#9cefd4' }, body);
    el(doc, 'circle', { cx: 71, cy: 51.3, r: 0.9, fill: '#9cefd4' }, body);
  }
  el(doc, 'path', { d: 'M55 57.5 Q60 61.5 65 57.5', fill: 'none', stroke: p.ink, 'stroke-width': 1.6, 'stroke-linecap': 'round' }, body);

  // 小爪
  el(doc, 'ellipse', { cx: 49, cy: 91.5, rx: 6.5, ry: 4.2, fill: `url(#dr_skin_${gradSuffix})`, stroke: p.accent, 'stroke-width': 1.4 }, body);
  el(doc, 'ellipse', { cx: 71, cy: 91.5, rx: 6.5, ry: 4.2, fill: `url(#dr_skin_${gradSuffix})`, stroke: p.accent, 'stroke-width': 1.4 }, body);
}

function drawKoi(doc, body, stage, p, expression) {
  const tailG = el(doc, 'g', { class: 'pet-tail' }, body);
  if (stage === 1) {
    el(doc, 'path', { d: 'M78 62 C96 50, 102 58, 96 66 C102 74, 96 82, 78 70 Z', fill: p.shade, stroke: p.accent, 'stroke-width': 1.5 }, tailG);
  } else if (stage === 2) {
    el(doc, 'path', { d: 'M78 60 C102 36, 112 52, 98 66 C112 80, 102 96, 78 72 Z', fill: p.shade, stroke: p.accent, 'stroke-width': 1.6 }, tailG);
  } else {
    el(doc, 'path', { d: 'M76 58 C104 28, 116 44, 102 66 C116 88, 104 104, 76 74 Z', fill: p.accent, opacity: 0.85, stroke: p.ink, 'stroke-width': 1.2 }, tailG);
    el(doc, 'path', { d: 'M46 42 C28 18, 22 30, 38 48 Z', fill: p.shade, opacity: 0.85, stroke: p.accent, 'stroke-width': 1.4 }, body);
    el(doc, 'circle', { cx: 60, cy: 20, r: 10, fill: 'none', stroke: p.accent, 'stroke-width': 2.2, 'stroke-dasharray': '6 4' }, body);
  }

  // 鱼身
  el(doc, 'ellipse', { cx: 56, cy: 65, rx: stage >= 2 ? 27 : 24, ry: stage >= 2 ? 21 : 19, fill: p.body, stroke: p.accent, 'stroke-width': 1.8 }, body);
  // 锦鲤斑纹
  el(doc, 'path', { d: 'M46 48 C56 46, 62 54, 54 60 C46 58, 42 52, 46 48 Z', fill: p.shade, opacity: 0.85 }, body);
  el(doc, 'path', { d: 'M64 68 C72 64, 78 72, 72 78 C64 78, 60 72, 64 68 Z', fill: p.accent, opacity: 0.72 }, body);

  // 胸鳍
  el(doc, 'path', { d: 'M48 76 C38 82, 34 90, 44 88 C50 86, 52 80, 48 76 Z', fill: p.shade, stroke: p.accent, 'stroke-width': 1.4 }, body);
  if (stage >= 2) {
    el(doc, 'path', { d: 'M52 46 C58 34, 68 34, 72 46', fill: p.accent, opacity: 0.85 }, body);
    el(doc, 'circle', { cx: 40, cy: 56, r: 2.8, fill: p.accent }, body);
  }

  addEyes(doc, body, 40, 52, 62, p, expression);
  el(doc, 'ellipse', { cx: 34, cy: 68, rx: 3.4, ry: 2.4, fill: 'none', stroke: p.ink, 'stroke-width': 1.5 }, body);

  // 小水泡
  el(doc, 'circle', { cx: 24, cy: 52, r: 3, fill: 'none', stroke: p.accent, 'stroke-width': 1.4, opacity: 0.7 }, body);
  el(doc, 'circle', { cx: 20, cy: 43, r: 2, fill: 'none', stroke: p.accent, 'stroke-width': 1.2, opacity: 0.6 }, body);
}

function drawSparrow(doc, body, stage, p, expression) {
  const tailG = el(doc, 'g', { class: 'pet-tail' }, body);
  if (stage === 1) {
    el(doc, 'path', { d: 'M78 72 L94 64 L92 78 Z', fill: p.shade, stroke: p.accent, 'stroke-width': 1.5 }, tailG);
  } else if (stage === 2) {
    el(doc, 'path', { d: 'M76 70 L102 52 L98 68 L106 76 L80 78 Z', fill: p.shade, stroke: p.accent, 'stroke-width': 1.5 }, tailG);
  } else {
    el(doc, 'path', { d: 'M72 68 C100 44, 112 40, 108 58 C98 64, 110 72, 102 88 C88 80, 82 78, 72 74 Z', fill: p.accent, opacity: 0.9, stroke: p.ink, 'stroke-width': 1.2 }, tailG);
    el(doc, 'path', { d: 'M46 28 L52 14 L58 26 L64 14 L70 28', fill: 'none', stroke: p.accent, 'stroke-width': 2.2, 'stroke-linecap': 'round' }, body);
    el(doc, 'circle', { cx: 58, cy: 14, r: 3.5, fill: p.accent }, body);
  }

  // 头顶羽芽
  el(doc, 'path', { d: 'M56 32 C50 22, 60 18, 60 32', fill: p.accent }, body);
  if (stage >= 2) {
    el(doc, 'path', { d: 'M60 33 C66 20, 74 24, 66 34', fill: p.shade, stroke: p.accent, 'stroke-width': 1.2 }, body);
  }

  // 圆润身躯
  el(doc, 'ellipse', { cx: 58, cy: 62, rx: stage >= 2 ? 23 : 22, ry: stage >= 2 ? 25 : 23, fill: p.body, stroke: p.accent, 'stroke-width': 1.8 }, body);
  el(doc, 'ellipse', { cx: 58, cy: 71, rx: 15, ry: 14, fill: p.shade, opacity: 0.35 }, body);

  // 翅膀
  el(doc, 'path', { d: 'M36 58 C24 62, 24 76, 38 78 C44 74, 44 64, 36 58 Z', fill: p.shade, stroke: p.accent, 'stroke-width': 1.6 }, body);
  el(doc, 'path', { d: 'M78 58 C90 62, 90 76, 76 78 C70 74, 70 64, 78 58 Z', fill: p.shade, stroke: p.accent, 'stroke-width': 1.6 }, body);

  addEyes(doc, body, 49, 67, 54, p, expression);
  // 尖喙
  el(doc, 'path', { d: 'M54 58 L62 58 L58 64 Z', fill: p.accent }, body);

  // 小爪子
  el(doc, 'path', { d: 'M50 86 L48 93 M50 86 L53 93 M66 86 L64 93 M66 86 L69 93', stroke: p.ink, 'stroke-width': 2, 'stroke-linecap': 'round' }, body);
}

export function buildPetSvgElement(
  doc,
  { speciesId = 'bamboo_fox', stage = 1, variant = 'normal', expression = 'idle', size = 160 } = {},
) {
  const s = [1, 2, 3].includes(Number(stage)) ? Number(stage) : 1;
  const p = getPalette(speciesId, variant);
  const svg = el(doc, 'svg', {
    viewBox: '0 0 120 112',
    width: size,
    height: Math.round((size * 112) / 120),
    role: 'img',
    'aria-label': `${speciesId} stage ${s}`,
    class: `pet-svg pet-svg--${speciesId} pet-svg--stage-${s} pet-svg--${variant}`,
  });

  // 地面软阴影
  el(doc, 'ellipse', { cx: 60, cy: 98, rx: s >= 3 ? 34 : 28, ry: 7, fill: 'var(--border-strong, rgba(20,32,27,0.16))', opacity: 0.65 }, svg);

  // 变异光环底层
  addVariantAura(doc, svg, p, variant);

  // 活体呼吸层
  const body = el(doc, 'g', { class: 'pet-breath' }, svg);
  if (speciesId === 'celadon_dragon') drawDragon(doc, body, s, p, expression);
  else if (speciesId === 'cinnabar_koi') drawKoi(doc, body, s, p, expression);
  else if (speciesId === 'spirit_sparrow') drawSparrow(doc, body, s, p, expression);
  else drawFox(doc, body, s, p, expression);

  return svg;
}

export function buildEggSvgElement(doc, size = 120) {
  const svg = el(doc, 'svg', {
    viewBox: '0 0 120 112',
    width: size,
    height: Math.round((size * 112) / 120),
    role: 'img',
    'aria-label': 'Spirit Egg',
    class: 'pet-svg pet-svg--egg',
  });
  el(doc, 'ellipse', { cx: 60, cy: 96, rx: 24, ry: 6, fill: 'var(--border-strong, rgba(20,32,27,0.16))', opacity: 0.6 }, svg);
  const g = el(doc, 'g', { class: 'pet-breath' }, svg);
  el(doc, 'path', {
    d: 'M60 18 C82 18, 92 52, 88 74 C84 90, 72 96, 60 96 C48 96, 36 90, 32 74 C28 52, 38 18, 60 18 Z',
    fill: 'var(--primary-soft, #e3f1ec)',
    stroke: 'var(--primary, #1f6b56)',
    'stroke-width': 2.2,
  }, g);
  el(doc, 'path', {
    d: 'M42 62 Q52 54 60 62 Q68 70 78 62',
    fill: 'none', stroke: 'var(--primary, #1f6b56)', 'stroke-width': 2, 'stroke-linecap': 'round', opacity: 0.7,
  }, g);
  el(doc, 'circle', { cx: 60, cy: 46, r: 5, fill: 'var(--seal, #b64833)', opacity: 0.85 }, g);
  return svg;
}
