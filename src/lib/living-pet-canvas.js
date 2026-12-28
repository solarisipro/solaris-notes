/**
 * 60fps 多关节骨骼动画「活体灵宠宝宝」渲染引擎（纯 Canvas2D，零图片边框、零抠图残留）
 * 与 /karvethium/ 烬誓界共享同一套活体骨骼标准：
 * - 四大物种独立动作：双尾玄狐/青竹灵狐、展翼石龙/青瓷小龙、S形多段幽鲤/朱砂锦鲤、红绸围巾渡鸦/翠羽竹雀；
 * - 支持双形态皮肤：classic（经典国风竹林栖息地）/ relic（烬誓界暗黑契约化形）；
 * - 实时眼神跟随指针、自然非均匀眨眼、呼吸起伏、点击弹跳、情绪表情与阶段铭文光环。
 */

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function isBlinking(now, seed = 0) {
  const period = 3600 + (seed % 700);
  const t = (now + seed * 313) % period;
  if (t > period - 150) {
    const p = (t - (period - 150)) / 150;
    return Math.sin(p * Math.PI);
  }
  return 0;
}

function drawFloorShadowAndRune(
  ctx,
  cx,
  cy,
  size,
  hopLift,
  accent,
  showShadow,
  showFloorRune,
  now,
  isLeaping,
) {
  if (isLeaping) return;
  const liftFactor = clamp(1 - hopLift / (size * 0.45), 0.35, 1);

  if (showFloorRune) {
    ctx.save();
    ctx.translate(cx, cy - size * 0.03);
    ctx.scale(1, 0.28);
    ctx.rotate(now * 0.0005);
    ctx.strokeStyle = accent;
    ctx.globalAlpha = 0.38 * liftFactor;
    ctx.lineWidth = Math.max(1, size * 0.012);
    ctx.setLineDash([size * 0.14, size * 0.1, size * 0.04, size * 0.1]);
    ctx.beginPath();
    ctx.arc(0, 0, size * 0.42, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  if (showShadow) {
    const rx = size * 0.34 * liftFactor;
    const ry = size * 0.085 * liftFactor;
    const sg = ctx.createRadialGradient(cx, cy - size * 0.02, 1, cx, cy - size * 0.02, rx);
    sg.addColorStop(0, `rgba(0, 0, 0, ${0.58 * liftFactor})`);
    sg.addColorStop(0.65, `rgba(0, 0, 0, ${0.22 * liftFactor})`);
    sg.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = sg;
    ctx.beginPath();
    ctx.ellipse(cx, cy - size * 0.02, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawEye(ctx, ex, ey, rx, ry, lookX, lookY, blink, mood, irisOuter, irisInner, pupilColor, slit = false) {
  ctx.save();
  ctx.translate(ex, ey);

  if (mood === 'happy') {
    ctx.strokeStyle = irisInner;
    ctx.lineWidth = Math.max(1.8, rx * 0.36);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(0, ry * 0.25, rx * 0.85, Math.PI * 1.15, Math.PI * 1.85);
    ctx.stroke();
    ctx.restore();
    return;
  }

  const openFactor = clamp(1 - blink, 0.06, 1) * (mood === 'doubt' || mood === 'sleepy' ? 0.62 : 1);
  const curRy = ry * openFactor;

  if (openFactor < 0.16) {
    ctx.strokeStyle = '#1b1414';
    ctx.lineWidth = Math.max(1.4, rx * 0.25);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-rx * 0.9, 0);
    ctx.quadraticCurveTo(0, rx * 0.28, rx * 0.9, 0);
    ctx.stroke();
    ctx.restore();
    return;
  }

  ctx.fillStyle = '#0c080a';
  ctx.beginPath();
  ctx.ellipse(0, 0, rx * 1.08, curRy * 1.08, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.save();
  ctx.beginPath();
  ctx.ellipse(0, 0, rx, curRy, 0, 0, Math.PI * 2);
  ctx.clip();

  const ox = clamp(lookX, -1, 1) * rx * 0.26;
  const oy = clamp(lookY, -1, 1) * curRy * 0.2;

  const ig = ctx.createRadialGradient(ox, oy + curRy * 0.22, rx * 0.08, ox, oy, rx * 1.05);
  ig.addColorStop(0, irisInner);
  ig.addColorStop(0.65, irisOuter);
  ig.addColorStop(1, '#1c0f0e');
  ctx.fillStyle = ig;
  ctx.beginPath();
  ctx.ellipse(ox, oy, rx * 0.92, ry * 0.95, 0, 0, Math.PI * 2);
  ctx.fill();

  const alertBoost = mood === 'alert' || mood === 'leap' || mood === 'surprised' ? 1.18 : 1;
  ctx.fillStyle = pupilColor;
  ctx.beginPath();
  if (slit) {
    ctx.ellipse(ox, oy, rx * 0.24 * alertBoost, ry * 0.72, 0, 0, Math.PI * 2);
  } else {
    ctx.ellipse(ox, oy, rx * 0.44 * alertBoost, ry * 0.56 * alertBoost, 0, 0, Math.PI * 2);
  }
  ctx.fill();

  ctx.fillStyle = 'rgba(255, 250, 232, 0.96)';
  ctx.beginPath();
  ctx.ellipse(ox - rx * 0.28, oy - ry * 0.3, rx * 0.26, ry * 0.22, -0.35, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(255, 238, 198, 0.75)';
  ctx.beginPath();
  ctx.arc(ox + rx * 0.28, oy + ry * 0.26, rx * 0.13, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();

  ctx.strokeStyle = 'rgba(10, 8, 10, 0.85)';
  ctx.lineWidth = Math.max(1.2, rx * 0.22);
  ctx.beginPath();
  ctx.ellipse(0, 0, rx * 1.02, curRy * 1.02, 0, Math.PI * 1.08, Math.PI * 1.92);
  ctx.stroke();

  ctx.restore();
}

function drawEmberSparks(ctx, now, radius, colorA, colorB, count, yOffset = 0) {
  for (let i = 0; i < count; i += 1) {
    const phase = (now * 0.00075 + i / count) % 1;
    const angle = i * 2.1 + Math.sin(now * 0.001 + i) * 0.45;
    const x = Math.cos(angle) * radius * (0.55 + phase * 0.45);
    const y = yOffset - phase * radius * 1.1;
    const alpha = Math.sin(phase * Math.PI) * 0.85;
    const r = radius * 0.04 * (1 - phase * 0.45);
    ctx.fillStyle = i % 2 === 0 ? colorA : colorB;
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.arc(x, y, Math.max(0.8, r), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

/** 专属高颜值微挑丹凤狐狸眼（纤长上扬眼线锋 + 深瞳琉璃三层虹膜 + 弯月下辉光 + 完整无缝笑眼） */
function drawFoxAlmondEye(
  ctx,
  ex,
  ey,
  rx,
  ry,
  tilt,
  side,
  lookX,
  lookY,
  blink,
  mood,
  irisDark,
  irisMid,
  irisBright,
  lashColor,
) {
  ctx.save();
  ctx.translate(ex, ey);
  ctx.rotate(tilt);

  // Seamless happy smiling crescent eye with integrated upward winged tip (zero floating ticks!)
  if (mood === 'happy') {
    ctx.strokeStyle = lashColor;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(2.0, rx * 0.25);
    ctx.beginPath();
    if (side === -1) {
      ctx.moveTo(-rx * 1.18, -ry * 0.28);
      ctx.quadraticCurveTo(-rx * 0.72, -ry * 0.08, -rx * 0.12, -ry * 0.56);
      ctx.quadraticCurveTo(rx * 0.45, -ry * 0.88, rx * 0.94, ry * 0.12);
    } else {
      ctx.moveTo(-rx * 0.94, ry * 0.12);
      ctx.quadraticCurveTo(-rx * 0.45, -ry * 0.88, rx * 0.12, -ry * 0.56);
      ctx.quadraticCurveTo(rx * 0.72, -ry * 0.08, rx * 1.18, -ry * 0.28);
    }
    ctx.stroke();

    // Subtle rosy glow under smiling eye
    ctx.strokeStyle = irisMid;
    ctx.globalAlpha = 0.28;
    ctx.lineWidth = Math.max(1.2, rx * 0.14);
    ctx.beginPath();
    ctx.moveTo(-rx * 0.55, ry * 0.28);
    ctx.quadraticCurveTo(0, ry * 0.02, rx * 0.55, ry * 0.28);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.restore();
    return;
  }

  const openFactor = clamp(1 - blink, 0.05, 1) * (mood === 'doubt' ? 0.76 : 1);
  const curRy = ry * openFactor;

  if (openFactor < 0.18) {
    ctx.strokeStyle = lashColor;
    ctx.lineWidth = Math.max(1.8, rx * 0.22);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-rx * 1.05, -ry * 0.06);
    ctx.quadraticCurveTo(0, ry * 0.38, rx * 1.05, -ry * 0.06);
    ctx.stroke();
    ctx.restore();
    return;
  }

  // Graceful uplifted kitsune almond eye contour
  const almondPath = () => {
    ctx.beginPath();
    if (side === -1) {
      ctx.moveTo(-rx * 1.18, -curRy * 0.42);
      ctx.bezierCurveTo(-rx * 0.48, -curRy * 1.12, rx * 0.56, -curRy * 0.88, rx * 0.96, curRy * 0.18);
      ctx.bezierCurveTo(rx * 0.45, curRy * 0.96, -rx * 0.5, curRy * 0.92, -rx * 1.18, -curRy * 0.42);
    } else {
      ctx.moveTo(-rx * 0.96, curRy * 0.18);
      ctx.bezierCurveTo(-rx * 0.56, -curRy * 0.88, rx * 0.48, -curRy * 1.12, rx * 1.18, -curRy * 0.42);
      ctx.bezierCurveTo(rx * 0.5, curRy * 0.92, -rx * 0.45, curRy * 0.96, -rx * 0.96, curRy * 0.18);
    }
    ctx.closePath();
  };

  // Warm soft sclera bed with upper shadow
  const bedG = ctx.createLinearGradient(0, -curRy, 0, curRy);
  bedG.addColorStop(0, '#443238');
  bedG.addColorStop(0.36, '#f6efe9');
  bedG.addColorStop(1, '#ddd0c4');
  ctx.fillStyle = bedG;
  almondPath();
  ctx.fill();

  // Clip 3-layer jewel iris inside eye contour
  ctx.save();
  almondPath();
  ctx.clip();

  const ox = clamp(lookX, -1, 1) * rx * 0.2;
  const oy = clamp(lookY, -1, 1) * curRy * 0.12;
  const irR = Math.max(rx * 0.7, ry * 0.9);

  // Layer 1: deep jewel outer ring
  const ig = ctx.createRadialGradient(ox, oy + irR * 0.22, irR * 0.08, ox, oy, irR);
  ig.addColorStop(0, irisMid);
  ig.addColorStop(0.6, irisDark);
  ig.addColorStop(1, '#180d12');
  ctx.fillStyle = ig;
  ctx.beginPath();
  ctx.ellipse(ox, oy, irR * 0.88, irR * 0.94, 0, 0, Math.PI * 2);
  ctx.fill();

  // Layer 2: luminous lower-iris crescent glow
  const glow = ctx.createRadialGradient(ox, oy + irR * 0.48, 1, ox, oy + irR * 0.42, irR * 0.56);
  glow.addColorStop(0, irisBright);
  glow.addColorStop(0.6, irisMid);
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.ellipse(ox, oy + irR * 0.36, irR * 0.68, irR * 0.46, 0, 0, Math.PI * 2);
  ctx.fill();

  // Layer 3: deep velvet pupil (high contrast fixes empty stare on classic white face!)
  const alertBoost = mood === 'alert' || mood === 'leap' || mood === 'hint' ? 1.16 : 1;
  ctx.fillStyle = '#0e070a';
  ctx.beginPath();
  ctx.ellipse(ox, oy - irR * 0.02, irR * 0.31 * alertBoost, irR * 0.58, 0, 0, Math.PI * 2);
  ctx.fill();

  // Upper eyelid occlusion shadow for depth
  const sh = ctx.createLinearGradient(0, -curRy * 1.15, 0, curRy * 0.05);
  sh.addColorStop(0, 'rgba(14, 8, 12, 0.72)');
  sh.addColorStop(0.65, 'rgba(14, 8, 12, 0.25)');
  sh.addColorStop(1, 'rgba(14, 8, 12, 0)');
  ctx.fillStyle = sh;
  ctx.fillRect(-rx * 1.5, -curRy * 1.4, rx * 3.0, curRy * 1.45);

  // Crisp primary specular catchlight + tiny lower jewel glint
  ctx.fillStyle = 'rgba(255, 253, 246, 0.98)';
  ctx.beginPath();
  ctx.ellipse(ox - irR * 0.32, oy - irR * 0.3, irR * 0.24, irR * 0.19, -0.35, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#fffdf0';
  ctx.globalAlpha = 0.9;
  ctx.beginPath();
  ctx.arc(ox + irR * 0.26, oy + irR * 0.32, irR * 0.11, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;

  ctx.restore();

  // Tapered calligraphy upper lash wing (bold center -> razor lifted wing)
  ctx.fillStyle = lashColor;
  ctx.beginPath();
  if (side === -1) {
    ctx.moveTo(-rx * 1.38, -curRy * 0.62);
    ctx.bezierCurveTo(-rx * 0.62, -curRy * 1.24, rx * 0.52, -curRy * 1.02, rx * 1.0, curRy * 0.16);
    ctx.bezierCurveTo(rx * 0.45, -curRy * 0.72, -rx * 0.52, -curRy * 0.9, -rx * 1.16, -curRy * 0.34);
    ctx.closePath();
  } else {
    ctx.moveTo(rx * 1.38, -curRy * 0.62);
    ctx.bezierCurveTo(rx * 0.62, -curRy * 1.24, -rx * 0.52, -curRy * 1.02, -rx * 1.0, curRy * 0.16);
    ctx.bezierCurveTo(-rx * 0.45, -curRy * 0.72, rx * 0.52, -curRy * 0.9, rx * 1.16, -curRy * 0.34);
    ctx.closePath();
  }
  ctx.fill();

  // Delicate lower outer corner accent
  ctx.strokeStyle = lashColor;
  ctx.globalAlpha = 0.34;
  ctx.lineWidth = Math.max(0.9, rx * 0.1);
  ctx.beginPath();
  ctx.moveTo(-rx * 0.62, curRy * 0.72);
  ctx.quadraticCurveTo(0, curRy * 0.9, rx * 0.62, curRy * 0.72);
  ctx.stroke();
  ctx.globalAlpha = 1;

  ctx.restore();
}

/** 1. 九尾灵狐宝宝 —— 对称9尾蓬松流云S弧、灵狐菱形脸、丹凤琉璃眼、真动态腾空跃姿 */
function drawFox(
  ctx,
  now,
  s,
  skin,
  mood,
  lookX,
  lookY,
  rimColor,
) {
  const isRelic = skin === 'relic';

  // Dual high-contrast palettes: moon-silver slate + ember gold (relic) | jade-cloud ivory + deep celadon (classic)
  const furLight = isRelic ? '#7c7088' : '#f7faf8';
  const furMid = isRelic ? '#433b50' : '#d6e5df';
  const furDeep = isRelic ? '#211c2b' : '#9ab9ae';
  const furBackDark = isRelic ? '#2a2436' : '#adc6bc';
  const ruffLight = isRelic ? '#f6efe4' : '#f8fbf9';
  const ruffMid = isRelic ? '#d6c6b2' : '#d6e6df';
  const ruffShadow = isRelic ? '#9d8c7b' : '#9bb8ad';
  const tipMid = isRelic ? '#b91c1c' : '#2f967a';
  const tipGlow = isRelic ? '#f9c465' : '#9cecd1';
  const earInnerA = isRelic ? '#7c2d36' : '#e7a9a2';
  const earInnerB = isRelic ? '#dc8d76' : '#c96f6b';
  const sockColor = isRelic ? '#2d2638' : '#6f9c8c';
  const pawTipLight = isRelic ? '#c9b8a3' : '#f3f8f5';
  const inkLine = isRelic ? 'rgba(246, 207, 130, 0.34)' : 'rgba(34, 74, 68, 0.34)';
  const bodyStroke = isRelic ? 'rgba(14, 10, 20, 0.55)' : 'rgba(34, 74, 68, 0.32)';
  const aoShadow = isRelic ? 'rgba(10, 6, 14, 0.48)' : 'rgba(32, 74, 66, 0.22)';
  const irisDark = isRelic ? '#b45309' : '#0f5c57';
  const irisMid = isRelic ? '#f59e0b' : '#24b4a0';
  const irisBright = isRelic ? '#fef08a' : '#bdfcef';
  const lashColor = isRelic ? '#1b0f14' : '#1b3530';
  const sealColor = isRelic ? '#dc2626' : '#c84b3e';
  const sealGold = isRelic ? '#f7d580' : '#d9a441';

  const isLeap = mood === 'leap';
  const isCrouch = mood === 'crouch';
  const isAlert = mood === 'alert' || mood === 'hint';
  const breathe = Math.sin(now * 0.0028);
  const blink = isBlinking(now, 1);
  const wagSpeed = isLeap ? 0.012 : isAlert ? 0.0062 : 0.0025;

  // Lush smooth billowing S-curve fox tail (clean flame taper, ZERO jagged kelp notches!)
  const drawPlushTail = (
    ox,
    oy,
    angleRad,
    len,
    width,
    curl,
    phase,
    backLayer,
  ) => {
    const sway = Math.sin(now * wagSpeed + phase) * (isLeap ? 0.055 : 0.055);
    ctx.save();
    ctx.translate(ox * s, oy * s);
    ctx.rotate(angleRad + sway);

    const L = len * s;
    const W = width * s;
    const bend = curl * W * 0.58;

    const tg = ctx.createLinearGradient(0, 0, bend * 0.25, -L);
    if (backLayer) {
      tg.addColorStop(0, furDeep);
      tg.addColorStop(0.35, furBackDark);
      tg.addColorStop(0.7, isRelic ? '#602e3e' : '#58a393');
      tg.addColorStop(0.9, isRelic ? '#a81f24' : '#2f8e75');
      tg.addColorStop(1, isRelic ? '#e6a84c' : '#80dec0');
    } else {
      tg.addColorStop(0, furMid);
      tg.addColorStop(0.38, furLight);
      tg.addColorStop(0.72, tipMid);
      tg.addColorStop(1, tipGlow);
    }

    ctx.fillStyle = tg;
    ctx.beginPath();
    ctx.moveTo(-W * 0.14, 0);
    // Smooth voluptuous left S-curve rising cleanly into a poised curved tip
    ctx.bezierCurveTo(-W * 1.08, -L * 0.28, -W * 0.88 + bend * 0.45, -L * 0.72, bend * 0.34, -L);
    // Smooth voluptuous right curve sweeping gracefully back to root
    ctx.bezierCurveTo(W * 0.85 + bend * 0.52, -L * 0.68, W * 0.96, -L * 0.28, W * 0.14, 0);
    ctx.closePath();
    ctx.fill();

    // Soft directional lit edge (NO uniform wire halo!)
    if (!backLayer) {
      ctx.strokeStyle = isRelic ? rimColor : 'rgba(255, 255, 255, 0.75)';
      ctx.globalAlpha = isRelic ? 0.46 : 0.65;
      ctx.lineWidth = Math.max(1.0, s * 0.009);
      ctx.beginPath();
      ctx.moveTo(-W * 0.26, -L * 0.14);
      ctx.bezierCurveTo(-W * 0.92, -L * 0.36, -W * 0.74 + bend * 0.42, -L * 0.72, bend * 0.3, -L * 0.96);
      ctx.stroke();
    } else if (!isRelic) {
      ctx.strokeStyle = bodyStroke;
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = Math.max(0.75, s * 0.0055);
      ctx.stroke();
    }

    // Subtle soft glowing tip bloom
    const tipG = ctx.createRadialGradient(bend * 0.3, -L * 0.88, 1, bend * 0.3, -L * 0.88, W * 0.5);
    tipG.addColorStop(0, isRelic ? 'rgba(253, 210, 120, 0.34)' : 'rgba(165, 243, 218, 0.38)');
    tipG.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = tipG;
    ctx.globalAlpha = backLayer ? 0.5 : 0.8;
    ctx.beginPath();
    ctx.arc(bend * 0.3, -L * 0.88, W * 0.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.globalAlpha = 1;
    ctx.restore();
  };

  ctx.save();

  // Warm ambient aura separating relic fox softly from dark oil painting backgrounds
  if (isRelic) {
    const aura = ctx.createRadialGradient(0, -0.4 * s, 0.05 * s, 0, -0.4 * s, 0.68 * s);
    aura.addColorStop(0, 'rgba(245, 180, 92, 0.16)');
    aura.addColorStop(0.55, 'rgba(185, 28, 28, 0.08)');
    aura.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(0, -0.4 * s, 0.68 * s, 0, Math.PI * 2);
    ctx.fill();
  }

  // ── ALL 9 Symmetric Billowing Tails BEHIND Body (z-sorted 5 back-dark + 4 mid-bright!) ──
  if (isLeap) {
    // Wide fanned trailing comet of ALL 9 distinct countable tails!
    const deg = Math.PI / 180;
    const leapBack = [
      { ox: -0.06, oy: -0.32, ang: -140 * deg, len: 0.49, w: 0.105, curl: -1, ph: 0.2 },
      { ox: -0.06, oy: -0.33, ang: -112 * deg, len: 0.62, w: 0.115, curl: 1, ph: 1.0 },
      { ox: -0.06, oy: -0.34, ang: -84 * deg, len: 0.69, w: 0.118, curl: -1, ph: 1.8 },
      { ox: -0.06, oy: -0.34, ang: -56 * deg, len: 0.64, w: 0.115, curl: 1, ph: 2.6 },
      { ox: -0.06, oy: -0.33, ang: -30 * deg, len: 0.54, w: 0.108, curl: 1, ph: 3.4 },
    ];
    const leapFront = [
      { ox: -0.06, oy: -0.32, ang: -126 * deg, len: 0.56, w: 0.112, curl: -1, ph: 0.6 },
      { ox: -0.06, oy: -0.34, ang: -98 * deg, len: 0.68, w: 0.122, curl: 1, ph: 1.4 },
      { ox: -0.06, oy: -0.34, ang: -70 * deg, len: 0.66, w: 0.12, curl: -1, ph: 2.2 },
      { ox: -0.06, oy: -0.33, ang: -43 * deg, len: 0.58, w: 0.112, curl: 1, ph: 3.0 },
    ];
    for (const t of leapBack) drawPlushTail(t.ox, t.oy, t.ang, t.len, t.w, t.curl, t.ph, true);
    for (const t of leapFront) drawPlushTail(t.ox, t.oy, t.ang, t.len, t.w, t.curl, t.ph, false);
  } else {
    // Crystal-clear symmetric 9-tail halo strictly framing OUTSIDE ears (0°, ±28°, ±50°, ±72°, ±95°)!
    const deg = Math.PI / 180;
    const backRow = [
      { ang: -95 * deg, len: 0.53, w: 0.122, curl: -1, ph: 0.3 },
      { ang: -50 * deg, len: 0.65, w: 0.13, curl: -1, ph: 1.4 },
      { ang: 0 * deg, len: 0.74, w: 0.134, curl: 1, ph: 0.0 },
      { ang: 50 * deg, len: 0.65, w: 0.13, curl: 1, ph: 1.4 },
      { ang: 95 * deg, len: 0.53, w: 0.122, curl: 1, ph: 0.3 },
    ];
    const frontRow = [
      { ang: -72 * deg, len: 0.6, w: 0.126, curl: -1, ph: 0.9 },
      { ang: -28 * deg, len: 0.71, w: 0.132, curl: -1, ph: 2.1 },
      { ang: 28 * deg, len: 0.71, w: 0.132, curl: 1, ph: 2.1 },
      { ang: 72 * deg, len: 0.6, w: 0.126, curl: 1, ph: 0.9 },
    ];
    for (const t of backRow) drawPlushTail(0, -0.22, t.ang, t.len, t.w, t.curl, t.ph, true);
    for (const t of frontRow) drawPlushTail(0, -0.21, t.ang, t.len, t.w, t.curl, t.ph, false);
  }

  // ── Body, Haunches & Legs ──
  const bodySX = isCrouch ? 1.08 : 1 + breathe * 0.014;
  const bodySY = isCrouch ? 0.86 : 1 - breathe * 0.014;

  if (isLeap) {
    // True athletic mid-air leaping fox silhouette tilted upward (~ -22°)
    ctx.save();
    ctx.translate(0.02 * s, -0.32 * s);
    ctx.rotate(-0.36);

    // TWO clearly separated splayed hind legs kicking back (far leg upper/darker, near leg lower/brighter)
    const drawHindLeg = (rot, lenMul, isFar) => {
      ctx.save();
      ctx.translate(-0.1 * s, (isFar ? -0.02 : 0.04) * s);
      ctx.rotate(rot);
      const hlg = ctx.createLinearGradient(0, 0, -0.26 * lenMul * s, 0.08 * s);
      hlg.addColorStop(0, isFar ? furDeep : furMid);
      hlg.addColorStop(0.68, isFar ? '#241e2e' : sockColor);
      hlg.addColorStop(1, isFar ? (isRelic ? '#8f8072' : '#d8e6e0') : pawTipLight);
      ctx.fillStyle = hlg;
      ctx.beginPath();
      ctx.moveTo(0.02 * s, -0.032 * s);
      ctx.bezierCurveTo(-0.1 * lenMul * s, -0.036 * s, -0.2 * lenMul * s, 0.005 * s, -0.26 * lenMul * s, 0.042 * s);
      ctx.quadraticCurveTo(-0.275 * lenMul * s, 0.072 * s, -0.22 * lenMul * s, 0.076 * s);
      ctx.bezierCurveTo(-0.15 * lenMul * s, 0.048 * s, -0.08 * lenMul * s, 0.034 * s, 0.02 * s, 0.032 * s);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = bodyStroke;
      ctx.lineWidth = Math.max(0.8, s * 0.0065);
      ctx.stroke();
      ctx.restore();
    };
    drawHindLeg(0.24, 0.94, true);
    drawHindLeg(-0.22, 1.05, false);

    // Graceful elongated torso
    const lbg = ctx.createLinearGradient(-0.14 * s, -0.1 * s, 0.18 * s, 0.08 * s);
    lbg.addColorStop(0, furDeep);
    lbg.addColorStop(0.45, furMid);
    lbg.addColorStop(0.85, furLight);
    lbg.addColorStop(1, ruffLight);
    ctx.fillStyle = lbg;
    ctx.beginPath();
    ctx.moveTo(-0.16 * s, -0.03 * s);
    ctx.bezierCurveTo(-0.06 * s, -0.12 * s, 0.08 * s, -0.12 * s, 0.17 * s, -0.05 * s);
    ctx.bezierCurveTo(0.2 * s, 0.03 * s, 0.14 * s, 0.11 * s, 0.02 * s, 0.1 * s);
    ctx.bezierCurveTo(-0.08 * s, 0.09 * s, -0.17 * s, 0.07 * s, -0.16 * s, -0.03 * s);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = bodyStroke;
    ctx.lineWidth = Math.max(0.85, s * 0.007);
    ctx.stroke();

    // Soft bright chest ruff crest flowing under the chin
    ctx.fillStyle = ruffLight;
    ctx.beginPath();
    ctx.moveTo(0.08 * s, -0.08 * s);
    ctx.quadraticCurveTo(0.2 * s, -0.05 * s, 0.2 * s, 0.05 * s);
    ctx.quadraticCurveTo(0.11 * s, 0.13 * s, 0.04 * s, 0.08 * s);
    ctx.quadraticCurveTo(0.0 * s, 0.04 * s, 0.08 * s, -0.08 * s);
    ctx.closePath();
    ctx.fill();

    // Crimson collar + gold diamond charm clearly visible under chest ruff during leap!
    ctx.strokeStyle = sealColor;
    ctx.lineWidth = Math.max(2.4, s * 0.022);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0.03 * s, -0.04 * s);
    ctx.quadraticCurveTo(0.11 * s, 0.025 * s, 0.18 * s, -0.02 * s);
    ctx.stroke();
    ctx.fillStyle = sealGold;
    ctx.strokeStyle = isRelic ? '#78350f' : '#5e4012';
    ctx.lineWidth = Math.max(0.8, s * 0.006);
    ctx.beginPath();
    ctx.moveTo(0.115 * s, 0.015 * s);
    ctx.lineTo(0.14 * s, 0.048 * s);
    ctx.lineTo(0.115 * s, 0.08 * s);
    ctx.lineTo(0.09 * s, 0.048 * s);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // TWO clearly separated reaching front paws (upper far paw high-forward, lower near paw angled down-forward)
    const drawReachPaw = (ox, oy, rot, lenMul, isFar) => {
      ctx.save();
      ctx.translate(ox * s, oy * s);
      ctx.rotate(rot);
      const fpg = ctx.createLinearGradient(0, 0, 0.24 * lenMul * s, 0);
      fpg.addColorStop(0, isFar ? furDeep : furMid);
      fpg.addColorStop(0.68, sockColor);
      fpg.addColorStop(1, pawTipLight);
      ctx.fillStyle = fpg;
      ctx.beginPath();
      ctx.moveTo(-0.02 * s, -0.024 * s);
      ctx.quadraticCurveTo(0.12 * lenMul * s, -0.026 * s, 0.22 * lenMul * s, 0.012 * s);
      ctx.quadraticCurveTo(0.245 * lenMul * s, 0.042 * s, 0.195 * lenMul * s, 0.048 * s);
      ctx.quadraticCurveTo(0.1 * lenMul * s, 0.024 * s, -0.02 * s, 0.026 * s);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = bodyStroke;
      ctx.lineWidth = Math.max(0.8, s * 0.0065);
      ctx.stroke();
      ctx.restore();
    };
    drawReachPaw(0.12, -0.04, -0.32, 1.0, true);
    drawReachPaw(0.09, 0.072, 0.52, 0.94, false);

    ctx.restore();
  } else {
    // Balanced noble seated fox posture
    ctx.save();
    ctx.scale(bodySX, bodySY);

    // Subtle symmetric back haunches on BOTH left and right sides
    const drawHaunch = (side) => {
      const hhg = ctx.createRadialGradient(side * 0.08 * s, -0.15 * s, 0.01 * s, side * 0.1 * s, -0.1 * s, 0.16 * s);
      hhg.addColorStop(0, furLight);
      hhg.addColorStop(0.6, furMid);
      hhg.addColorStop(1, furDeep);
      ctx.fillStyle = hhg;
      ctx.beginPath();
      ctx.moveTo(side * 0.04 * s, -0.26 * s);
      ctx.bezierCurveTo(side * 0.19 * s, -0.22 * s, side * 0.22 * s, -0.06 * s, side * 0.11 * s, -0.02 * s);
      ctx.quadraticCurveTo(side * 0.04 * s, -0.01 * s, side * 0.02 * s, -0.09 * s);
      ctx.closePath();
      ctx.fill();
      // Subtle outer rim highlight only (NO gold wire slicing inside haunch!)
      ctx.strokeStyle = bodyStroke;
      ctx.lineWidth = Math.max(0.8, s * 0.0065);
      ctx.stroke();
      if (isRelic) {
        ctx.strokeStyle = rimColor;
        ctx.globalAlpha = 0.28;
        ctx.lineWidth = Math.max(1.0, s * 0.0085);
        ctx.beginPath();
        ctx.moveTo(side * 0.05 * s, -0.255 * s);
        ctx.bezierCurveTo(side * 0.165 * s, -0.22 * s, side * 0.195 * s, -0.11 * s, side * 0.155 * s, -0.05 * s);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
    };
    drawHaunch(-1);
    drawHaunch(1);

    // Slender noble seated torso
    const bg = ctx.createRadialGradient(0.0 * s, -0.25 * s, 0.02 * s, 0, -0.2, 0.22 * s);
    bg.addColorStop(0, furLight);
    bg.addColorStop(0.58, furMid);
    bg.addColorStop(1, furDeep);
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.moveTo(-0.08 * s, -0.37 * s);
    ctx.bezierCurveTo(-0.14 * s, -0.26 * s, -0.13 * s, -0.09 * s, -0.03 * s, -0.03 * s);
    ctx.lineTo(0.03 * s, -0.03 * s);
    ctx.bezierCurveTo(0.13 * s, -0.09 * s, 0.14 * s, -0.26 * s, 0.08 * s, -0.37 * s);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = bodyStroke;
    ctx.lineWidth = Math.max(0.85, s * 0.007);
    ctx.stroke();

    // Soft AO shadow cast by chest ruff onto upper front legs
    ctx.fillStyle = aoShadow;
    ctx.beginPath();
    ctx.ellipse(0, -0.19 * s, 0.1 * s, 0.045 * s, 0, 0, Math.PI * 2);
    ctx.fill();

    // Slender tapered front legs ending in dainty rounded fox paws with toe-line flicks
    const drawSeatedLeg = (side) => {
      const lx = side * 0.052 * s;
      const lg = ctx.createLinearGradient(lx, -0.22 * s, lx, -0.015 * s);
      lg.addColorStop(0, furMid);
      lg.addColorStop(0.62, furLight);
      lg.addColorStop(0.84, sockColor);
      lg.addColorStop(1, pawTipLight);
      ctx.fillStyle = lg;
      ctx.beginPath();
      ctx.moveTo(lx - 0.034 * s, -0.22 * s);
      ctx.quadraticCurveTo(lx - 0.026 * s, -0.1 * s, lx - 0.024 * s, -0.045 * s);
      // Rounded dainty paw pad front flare
      ctx.quadraticCurveTo(lx - 0.034 * s, -0.012 * s, lx, -0.012 * s);
      ctx.quadraticCurveTo(lx + 0.034 * s, -0.012 * s, lx + 0.024 * s, -0.045 * s);
      ctx.quadraticCurveTo(lx + 0.026 * s, -0.1 * s, lx + 0.034 * s, -0.22 * s);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = bodyStroke;
      ctx.lineWidth = Math.max(0.75, s * 0.006);
      ctx.stroke();

      // Tiny toe separation ticks
      ctx.strokeStyle = isRelic ? 'rgba(20, 12, 18, 0.55)' : 'rgba(34, 74, 68, 0.4)';
      ctx.lineWidth = Math.max(0.7, s * 0.0055);
      ctx.beginPath();
      ctx.moveTo(lx - 0.009 * s, -0.014 * s);
      ctx.lineTo(lx - 0.009 * s, -0.032 * s);
      ctx.moveTo(lx + 0.009 * s, -0.014 * s);
      ctx.lineTo(lx + 0.009 * s, -0.032 * s);
      ctx.stroke();
    };
    drawSeatedLeg(-1);
    drawSeatedLeg(1);

    // Tapered 5-tuft downward-flowing luminous chest ruff
    const rg = ctx.createRadialGradient(0, -0.3 * s, 0.01 * s, 0, -0.25 * s, 0.16 * s);
    rg.addColorStop(0, ruffLight);
    rg.addColorStop(0.68, ruffMid);
    rg.addColorStop(1, ruffShadow);
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.moveTo(-0.1 * s, -0.365 * s);
    ctx.quadraticCurveTo(-0.13 * s, -0.295 * s, -0.08 * s, -0.245 * s);
    ctx.quadraticCurveTo(-0.065 * s, -0.21 * s, -0.035 * s, -0.225 * s);
    ctx.quadraticCurveTo(0, -0.145 * s, 0.035 * s, -0.225 * s);
    ctx.quadraticCurveTo(0.065 * s, -0.21 * s, 0.08 * s, -0.245 * s);
    ctx.quadraticCurveTo(0.13 * s, -0.295 * s, 0.1 * s, -0.365 * s);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = bodyStroke;
    ctx.lineWidth = Math.max(0.75, s * 0.006);
    ctx.stroke();

    // Complete symmetric crimson ribbon collar + gold jump-ring + faceted diamond charm
    ctx.strokeStyle = sealColor;
    ctx.lineWidth = Math.max(2.6, s * 0.025);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-0.095 * s, -0.362 * s);
    ctx.quadraticCurveTo(0, -0.318 * s, 0.095 * s, -0.362 * s);
    ctx.stroke();
    // Subtle gold top-stitch
    ctx.strokeStyle = sealGold;
    ctx.lineWidth = Math.max(0.8, s * 0.006);
    ctx.beginPath();
    ctx.moveTo(-0.075 * s, -0.352 * s);
    ctx.quadraticCurveTo(0, -0.316 * s, 0.075 * s, -0.352 * s);
    ctx.stroke();

    // Small jump ring
    ctx.strokeStyle = sealGold;
    ctx.lineWidth = Math.max(1.1, s * 0.01);
    ctx.beginPath();
    ctx.arc(0, -0.326 * s, 0.013 * s, 0, Math.PI * 2);
    ctx.stroke();

    // Faceted gold diamond amulet (strong contrast even on classic light bg!)
    const dg = ctx.createLinearGradient(-0.024 * s, -0.31 * s, 0.024 * s, -0.25 * s);
    dg.addColorStop(0, '#fff3c4');
    dg.addColorStop(0.5, sealGold);
    dg.addColorStop(1, '#9c6b1c');
    ctx.fillStyle = dg;
    ctx.strokeStyle = isRelic ? '#78350f' : '#5e4012';
    ctx.lineWidth = Math.max(0.8, s * 0.006);
    ctx.beginPath();
    ctx.moveTo(0, -0.314 * s);
    ctx.lineTo(0.024 * s, -0.28 * s);
    ctx.lineTo(0, -0.244 * s);
    ctx.lineTo(-0.024 * s, -0.28 * s);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.restore();
  }

  // ── Refined Spirit-Fox Head (wider cheekbones, shorter forehead, graceful tapered muzzle!) ──
  const headX = isLeap ? 0.14 * s : 0;
  const headY = (isCrouch ? -0.44 : isLeap ? -0.45 : -0.48) * s + breathe * 0.01 * s;
  const headTilt =
    (isLeap ? 0.14 : 0) +
    (mood === 'doubt' ? 0.12 : 0) +
    clamp(lookX, -1, 1) * 0.045 +
    Math.sin(now * 0.002) * 0.015;

  ctx.save();
  ctx.translate(headX, headY);
  ctx.rotate(headTilt);

  // Soft chin drop shadow onto neck/collar
  ctx.fillStyle = aoShadow;
  ctx.beginPath();
  ctx.ellipse(0, 0.12 * s, 0.095 * s, 0.04 * s, 0, 0, Math.PI * 2);
  ctx.fill();

  const earTwitchL = Math.sin(now * 0.0038) > 0.94 ? 0.1 : 0;
  const earTwitchR = Math.sin(now * 0.0051) > 0.96 ? -0.09 : 0;

  // Wider-base, outwardly angled (±25°) fox ears with fluffy jagged inner ear tufts!
  const drawFoxEar = (side, twitch) => {
    ctx.save();
    ctx.translate(side * 0.135 * s, -0.095 * s);
    ctx.rotate(side * 0.44 + twitch);

    const eg = ctx.createLinearGradient(0, 0.02 * s, 0, -0.24 * s);
    eg.addColorStop(0, furMid);
    eg.addColorStop(0.55, furLight);
    eg.addColorStop(0.84, tipMid);
    eg.addColorStop(1, isRelic ? '#f6be5e' : '#7dd6b8');
    ctx.fillStyle = eg;
    ctx.beginPath();
    ctx.moveTo(-0.088 * s, 0.03 * s);
    ctx.bezierCurveTo(-0.098 * s, -0.09 * s, -0.045 * s, -0.2 * s, 0, -0.255 * s);
    ctx.bezierCurveTo(0.055 * s, -0.19 * s, 0.098 * s, -0.08 * s, 0.088 * s, 0.03 * s);
    ctx.closePath();
    ctx.fill();

    // Inner concave hollow
    const ig = ctx.createLinearGradient(0, 0.01 * s, 0, -0.19 * s);
    ig.addColorStop(0, earInnerB);
    ig.addColorStop(1, earInnerA);
    ctx.fillStyle = ig;
    ctx.beginPath();
    ctx.moveTo(-0.048 * s, 0.01 * s);
    ctx.bezierCurveTo(-0.046 * s, -0.08 * s, -0.014 * s, -0.155 * s, 0, -0.188 * s);
    ctx.bezierCurveTo(0.018 * s, -0.15 * s, 0.048 * s, -0.075 * s, 0.048 * s, 0.01 * s);
    ctx.closePath();
    ctx.fill();

    // Plush 3-tuft inner ear fluff breaking straight edges
    ctx.fillStyle = ruffLight;
    ctx.beginPath();
    ctx.moveTo(side * -0.058 * s, 0.015 * s);
    ctx.lineTo(side * -0.018 * s, -0.072 * s);
    ctx.lineTo(side * 0.008 * s, -0.032 * s);
    ctx.lineTo(side * 0.028 * s, -0.082 * s);
    ctx.lineTo(side * 0.045 * s, -0.015 * s);
    ctx.lineTo(side * 0.015 * s, 0.022 * s);
    ctx.closePath();
    ctx.fill();

    // Directional rim highlight on outer ear curve
    ctx.strokeStyle = isRelic ? rimColor : inkLine;
    ctx.globalAlpha = isRelic ? 0.55 : 0.42;
    ctx.lineWidth = Math.max(0.9, s * 0.0085);
    ctx.beginPath();
    ctx.moveTo(side * -0.08 * s, 0.0 * s);
    ctx.bezierCurveTo(side * -0.086 * s, -0.095 * s, side * -0.038 * s, -0.19 * s, 0, -0.255 * s);
    ctx.stroke();
    ctx.globalAlpha = 1;

    ctx.restore();
  };
  drawFoxEar(-1, -earTwitchL);
  drawFoxEar(1, earTwitchR);

  // Swept cheekbone fur tufts (raised up to outer eye-corner level, NOT low bat wings!)
  const drawCheekPlume = (side) => {
    const cg = ctx.createLinearGradient(side * 0.14 * s, -0.02 * s, side * 0.28 * s, 0.07 * s);
    cg.addColorStop(0, furLight);
    cg.addColorStop(1, ruffLight);
    ctx.fillStyle = cg;
    ctx.beginPath();
    ctx.moveTo(side * 0.14 * s, -0.035 * s);
    ctx.quadraticCurveTo(side * 0.255 * s, -0.015 * s, side * 0.275 * s, 0.018 * s);
    ctx.quadraticCurveTo(side * 0.22 * s, 0.022 * s, side * 0.245 * s, 0.064 * s);
    ctx.quadraticCurveTo(side * 0.19 * s, 0.06 * s, side * 0.195 * s, 0.092 * s);
    ctx.quadraticCurveTo(side * 0.135 * s, 0.084 * s, side * 0.12 * s, 0.04 * s);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = inkLine;
    ctx.lineWidth = Math.max(0.8, s * 0.0065);
    ctx.stroke();
  };
  drawCheekPlume(-1);
  drawCheekPlume(1);

  // Sleek diamond / soft-heart fox skull (wider cheeks, flatter crown, delicate pointed chin!)
  const hg = ctx.createRadialGradient(0, -0.04 * s, 0.02 * s, 0, 0, 0.24 * s);
  hg.addColorStop(0, furLight);
  hg.addColorStop(0.65, furMid);
  hg.addColorStop(1, furDeep);
  ctx.fillStyle = hg;
  ctx.beginPath();
  ctx.moveTo(0, -0.148 * s);
  ctx.bezierCurveTo(0.145 * s, -0.148 * s, 0.22 * s, -0.06 * s, 0.2 * s, 0.022 * s);
  ctx.bezierCurveTo(0.18 * s, 0.088 * s, 0.08 * s, 0.125 * s, 0, 0.132 * s);
  ctx.bezierCurveTo(-0.08 * s, 0.125 * s, -0.18 * s, 0.088 * s, -0.2 * s, 0.022 * s);
  ctx.bezierCurveTo(-0.22 * s, -0.06 * s, -0.145 * s, -0.148 * s, 0, -0.148 * s);
  ctx.closePath();
  ctx.fill();

  // Delicate cream/ivory lower muzzle mask seamlessly tapering along cheekbones
  const mg = ctx.createRadialGradient(0, 0.072 * s, 0.01 * s, 0, 0.072 * s, 0.145 * s);
  mg.addColorStop(0, ruffLight);
  mg.addColorStop(0.65, ruffMid);
  mg.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = mg;
  ctx.beginPath();
  ctx.moveTo(-0.155 * s, 0.032 * s);
  ctx.quadraticCurveTo(0, 0.008 * s, 0.155 * s, 0.032 * s);
  ctx.quadraticCurveTo(0.115 * s, 0.118 * s, 0, 0.132 * s);
  ctx.quadraticCurveTo(-0.115 * s, 0.118 * s, -0.155 * s, 0.032 * s);
  ctx.closePath();
  ctx.fill();

  // Head contour / directional rim light
  ctx.strokeStyle = isRelic ? rimColor : inkLine;
  ctx.globalAlpha = isRelic ? 0.5 : 0.4;
  ctx.lineWidth = Math.max(0.95, s * 0.0085);
  ctx.beginPath();
  ctx.moveTo(-0.16 * s, -0.095 * s);
  ctx.bezierCurveTo(-0.08 * s, -0.152 * s, 0.08 * s, -0.152 * s, 0.16 * s, -0.095 * s);
  ctx.stroke();
  ctx.globalAlpha = 1;

  // Soft translucent blush
  ctx.fillStyle = isRelic ? 'rgba(220, 88, 72, 0.2)' : 'rgba(232, 130, 125, 0.28)';
  ctx.beginPath();
  ctx.ellipse(-0.112 * s, 0.038 * s, 0.034 * s, 0.016 * s, -0.08, 0, Math.PI * 2);
  ctx.ellipse(0.112 * s, 0.038 * s, 0.034 * s, 0.016 * s, 0.08, 0, Math.PI * 2);
  ctx.fill();

  // Glowing cinnabar lotus-flame forehead crest (centered, luminous halo, NO sad frown brows!)
  const sealGlow = isAlert ? 1 : 0.82 + Math.sin(now * 0.004) * 0.16;
  ctx.save();
  ctx.globalAlpha = sealGlow;
  const sg = ctx.createRadialGradient(0, -0.082 * s, 1, 0, -0.082 * s, 0.05 * s);
  sg.addColorStop(0, isRelic ? 'rgba(255, 195, 100, 0.42)' : 'rgba(220, 90, 72, 0.26)');
  sg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = sg;
  ctx.beginPath();
  ctx.arc(0, -0.082 * s, 0.05 * s, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = sealColor;
  ctx.beginPath();
  ctx.moveTo(0, -0.128 * s);
  ctx.bezierCurveTo(0.02 * s, -0.098 * s, 0.03 * s, -0.072 * s, 0, -0.048 * s);
  ctx.bezierCurveTo(-0.03 * s, -0.072 * s, -0.02 * s, -0.098 * s, 0, -0.128 * s);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = sealGold;
  ctx.beginPath();
  ctx.arc(0, -0.084 * s, 0.009 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Subtle short forehead brow marks that follow mood (lifted softly on happy, never worried!)
  const browLift = mood === 'happy' ? -0.016 * s : mood === 'alert' || mood === 'leap' ? -0.006 * s : 0;
  ctx.save();
  ctx.globalAlpha = mood === 'happy' ? 0.55 : 0.9;
  ctx.strokeStyle = isRelic ? 'rgba(246, 207, 130, 0.52)' : 'rgba(42, 92, 82, 0.45)';
  ctx.lineWidth = Math.max(1.0, s * 0.009);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-0.052 * s, -0.068 * s + browLift);
  ctx.quadraticCurveTo(-0.082 * s, -0.084 * s + browLift, -0.106 * s, -0.072 * s + browLift);
  ctx.moveTo(0.052 * s, -0.068 * s + browLift);
  ctx.quadraticCurveTo(0.082 * s, -0.084 * s + browLift, 0.106 * s, -0.072 * s + browLift);
  ctx.stroke();
  ctx.restore();

  // Perfectly symmetric uplifted almond spirit-fox eyes!
  drawFoxAlmondEye(
    ctx,
    -0.084 * s,
    -0.014 * s,
    0.056 * s,
    0.04 * s,
    0.1,
    -1,
    lookX,
    lookY,
    blink,
    mood,
    irisDark,
    irisMid,
    irisBright,
    lashColor,
  );
  drawFoxAlmondEye(
    ctx,
    0.084 * s,
    -0.014 * s,
    0.056 * s,
    0.04 * s,
    -0.1,
    1,
    lookX,
    lookY,
    blink,
    mood,
    irisDark,
    irisMid,
    irisBright,
    lashColor,
  );

  // Delicate tiny nose + understated graceful little mouth (no heavy meme 'w'!)
  ctx.fillStyle = isRelic ? '#1d1016' : '#312628';
  ctx.beginPath();
  ctx.moveTo(-0.014 * s, 0.056 * s);
  ctx.lineTo(0.014 * s, 0.056 * s);
  ctx.quadraticCurveTo(0, 0.076 * s, -0.014 * s, 0.056 * s);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = isRelic ? '#5f4b4a' : '#65595a';
  ctx.lineWidth = Math.max(0.85, s * 0.0085);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, 0.068 * s);
  ctx.quadraticCurveTo(-0.012 * s, 0.088 * s, -0.028 * s, 0.082 * s);
  ctx.moveTo(0, 0.068 * s);
  ctx.quadraticCurveTo(0.012 * s, 0.088 * s, 0.028 * s, 0.082 * s);
  ctx.stroke();

  ctx.restore();

  // Soft glowing floating spirit wisps (6 lush radial orbs, zero noisy dots!)
  const orbCount = isAlert || isLeap ? 7 : 5;
  for (let i = 0; i < orbCount; i += 1) {
    const phase = (now * 0.00055 + i / orbCount) % 1;
    const ang = i * 1.45 + Math.sin(now * 0.001 + i) * 0.35;
    const ox = Math.cos(ang) * s * (0.38 + phase * 0.14);
    const oy = -0.34 * s - phase * s * 0.32;
    const orbR = s * (0.024 + (i % 2) * 0.012) * Math.sin(phase * Math.PI);
    if (orbR < 1) continue;
    const og = ctx.createRadialGradient(ox, oy, 0.5, ox, oy, orbR);
    og.addColorStop(0, isRelic ? '#fff6d6' : '#f2fff9');
    og.addColorStop(0.45, tipGlow);
    og.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = og;
    ctx.globalAlpha = Math.sin(phase * Math.PI) * 0.85;
    ctx.beginPath();
    ctx.arc(ox, oy, orbR, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  ctx.restore();
}

function drawDragon(ctx, now, s, skin, mood, lookX, lookY, rimColor) {
  const isRelic = skin === 'relic';
  const bodyLight = isRelic ? '#474348' : '#79cbb8';
  const bodyMid = isRelic ? '#242329' : '#2e7d6c';
  const bodyDark = isRelic ? '#121116' : '#18443c';
  const wingMem = isRelic ? 'rgba(130, 56, 48, 0.72)' : 'rgba(92, 198, 172, 0.68)';
  const runeColor = isRelic ? '#e0be78' : '#b7f5e1';
  const coreColor = isRelic ? '#ef4444' : '#6ef2cf';
  const isLeap = mood === 'leap';
  const blink = isBlinking(now, 3);
  const flap = Math.sin(now * (isLeap ? 0.022 : 0.0046));
  const hover = Math.sin(now * 0.0034) * 0.025 * s;

  ctx.save();
  ctx.translate(0, hover);

  const drawWing = (side) => {
    ctx.save();
    ctx.translate(side * 0.14 * s, -0.32 * s);
    ctx.rotate(side * ((isLeap ? 0.35 : 0.12) + flap * (isLeap ? 0.55 : 0.18)));
    ctx.fillStyle = wingMem;
    ctx.strokeStyle = bodyLight;
    ctx.lineWidth = Math.max(1.1, s * 0.016);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(side * 0.24 * s, -0.26 * s, side * 0.38 * s, -0.1 * s);
    ctx.quadraticCurveTo(side * 0.28 * s, 0.02 * s, side * 0.26 * s, 0.1 * s);
    ctx.quadraticCurveTo(side * 0.16 * s, 0.02 * s, side * 0.1 * s, 0.1 * s);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  };
  drawWing(-1);
  drawWing(1);

  ctx.save();
  ctx.strokeStyle = bodyMid;
  ctx.lineWidth = s * 0.08;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-0.08 * s, -0.16 * s);
  ctx.quadraticCurveTo(-0.34 * s, -0.06 * s + Math.sin(now * 0.004) * 0.04 * s, -0.3 * s, -0.28 * s);
  ctx.stroke();
  ctx.restore();

  const bg = ctx.createRadialGradient(0.05 * s, -0.28 * s, 0.02 * s, 0, -0.24 * s, 0.24 * s);
  bg.addColorStop(0, bodyLight);
  bg.addColorStop(0.6, bodyMid);
  bg.addColorStop(1, bodyDark);
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.ellipse(0, -0.24 * s, 0.19 * s, 0.2 * s, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = rimColor;
  ctx.globalAlpha = 0.38;
  ctx.lineWidth = Math.max(0.9, s * 0.012);
  ctx.stroke();
  ctx.globalAlpha = 1;

  ctx.fillStyle = isRelic ? 'rgba(224, 190, 120, 0.22)' : 'rgba(205, 250, 236, 0.32)';
  ctx.beginPath();
  ctx.ellipse(0.01 * s, -0.17 * s, 0.1 * s, 0.11 * s, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = isRelic ? 'rgba(224, 190, 120, 0.38)' : 'rgba(225, 255, 245, 0.5)';
  ctx.lineWidth = Math.max(0.8, s * 0.01);
  ctx.beginPath();
  ctx.moveTo(-0.06 * s, -0.14 * s);
  ctx.quadraticCurveTo(0.01 * s, -0.12 * s, 0.08 * s, -0.14 * s);
  ctx.moveTo(-0.05 * s, -0.19 * s);
  ctx.quadraticCurveTo(0.01 * s, -0.17 * s, 0.07 * s, -0.19 * s);
  ctx.stroke();

  ctx.fillStyle = bodyLight;
  ctx.beginPath();
  ctx.ellipse(-0.09 * s, -0.075 * s, 0.048 * s, 0.032 * s, 0.2, 0, Math.PI * 2);
  ctx.ellipse(0.09 * s, -0.075 * s, 0.048 * s, 0.032 * s, -0.2, 0, Math.PI * 2);
  ctx.fill();

  const pulse = 0.72 + Math.sin(now * 0.005) * 0.28;
  ctx.save();
  ctx.fillStyle = coreColor;
  ctx.globalAlpha = pulse;
  ctx.beginPath();
  ctx.moveTo(0, -0.28 * s);
  ctx.lineTo(0.048 * s, -0.22 * s);
  ctx.lineTo(0, -0.155 * s);
  ctx.lineTo(-0.048 * s, -0.22 * s);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = runeColor;
  ctx.lineWidth = Math.max(0.9, s * 0.012);
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.translate(0.01 * s, -0.5 * s);
  ctx.rotate(clamp(lookX, -1, 1) * 0.06 + (mood === 'doubt' ? 0.12 : 0));

  const drawHorn = (side) => {
    ctx.strokeStyle = isRelic ? '#7a6f5d' : '#a8e6d5';
    ctx.lineWidth = s * 0.048;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(side * 0.09 * s, -0.13 * s);
    ctx.quadraticCurveTo(side * 0.18 * s, -0.26 * s, side * 0.12 * s, -0.34 * s);
    ctx.stroke();
  };
  drawHorn(-1);
  drawHorn(1);

  const hg = ctx.createRadialGradient(0.04 * s, -0.04 * s, 0.02 * s, 0, 0, 0.2 * s);
  hg.addColorStop(0, bodyLight);
  hg.addColorStop(0.65, bodyMid);
  hg.addColorStop(1, bodyDark);
  ctx.fillStyle = hg;
  ctx.beginPath();
  ctx.ellipse(0, 0, 0.185 * s, 0.165 * s, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = runeColor;
  ctx.lineWidth = Math.max(0.9, s * 0.012);
  ctx.globalAlpha = 0.85;
  ctx.beginPath();
  ctx.moveTo(0, -0.12 * s);
  ctx.lineTo(0, -0.04 * s);
  ctx.moveTo(-0.04 * s, -0.08 * s);
  ctx.lineTo(0.04 * s, -0.08 * s);
  ctx.stroke();
  ctx.globalAlpha = 1;

  drawEye(ctx, -0.068 * s, 0.015 * s, 0.044 * s, 0.046 * s, lookX, lookY, blink, mood, isRelic ? '#d99b38' : '#2fb393', isRelic ? '#fff0a8' : '#d8fff4', '#0d0a09', true);
  drawEye(ctx, 0.068 * s, 0.015 * s, 0.044 * s, 0.046 * s, lookX, lookY, blink, mood, isRelic ? '#d99b38' : '#2fb393', isRelic ? '#fff0a8' : '#d8fff4', '#0d0a09', true);
  ctx.restore();

  const orbX = Math.cos(now * 0.0028) * 0.34 * s;
  const orbY = -0.58 * s + Math.sin(now * 0.0028) * 0.08 * s;
  const og = ctx.createRadialGradient(orbX, orbY, 1, orbX, orbY, 0.07 * s);
  og.addColorStop(0, '#fff7dc');
  og.addColorStop(0.5, runeColor);
  og.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = og;
  ctx.beginPath();
  ctx.arc(orbX, orbY, 0.07 * s, 0, Math.PI * 2);
  ctx.fill();

  drawEmberSparks(ctx, now, s * 0.4, runeColor, coreColor, 4, -0.35 * s);
  ctx.restore();
}

function drawKoi(ctx, now, s, skin, mood, lookX, lookY, rimColor) {
  const isRelic = skin === 'relic';
  const bodyA = isRelic ? '#3a2224' : '#f7e5dc';
  const bodyB = isRelic ? '#171419' : '#d9634c';
  const finColor = isRelic ? 'rgba(195, 58, 46, 0.72)' : 'rgba(235, 118, 92, 0.72)';
  const accent = isRelic ? '#e6be6a' : '#ffe2b8';
  const speed = mood === 'leap' ? 0.015 : 0.0044;
  const swim = Math.sin(now * speed);
  const seg1 = Math.sin(now * speed - 0.65) * 0.032 * s;
  const seg2 = Math.sin(now * speed - 1.35) * 0.055 * s;
  const tailSwing = Math.sin(now * speed - 2.05) * 0.095 * s;
  const floatY = Math.sin(now * 0.0028) * 0.038 * s;
  const blink = isBlinking(now, 5);

  ctx.save();
  ctx.translate(0, -0.38 * s + floatY);
  ctx.rotate((mood === 'leap' ? -0.45 : -0.12) + swim * 0.07);

  ctx.save();
  ctx.translate(-0.22 * s, seg2);
  ctx.fillStyle = finColor;
  ctx.beginPath();
  ctx.moveTo(0, -0.03 * s);
  ctx.quadraticCurveTo(-0.22 * s, -0.24 * s + tailSwing, -0.32 * s, -0.12 * s + tailSwing);
  ctx.quadraticCurveTo(-0.16 * s, tailSwing * 0.45, -0.3 * s, 0.18 * s + tailSwing);
  ctx.quadraticCurveTo(-0.16 * s, 0.22 * s + tailSwing, 0, 0.04 * s);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = accent;
  ctx.globalAlpha = 0.36;
  ctx.lineWidth = Math.max(0.7, s * 0.008);
  ctx.beginPath();
  ctx.moveTo(-0.02 * s, -0.01 * s);
  ctx.quadraticCurveTo(-0.15 * s, -0.11 * s + tailSwing * 0.6, -0.28 * s, -0.1 * s + tailSwing * 0.9);
  ctx.moveTo(-0.02 * s, 0.02 * s);
  ctx.quadraticCurveTo(-0.15 * s, 0.11 * s + tailSwing * 0.6, -0.26 * s, 0.15 * s + tailSwing * 0.9);
  ctx.stroke();
  ctx.restore();

  const finFlap = Math.sin(now * speed - 0.6) * 0.2;
  ctx.save();
  ctx.translate(0.02 * s, 0.08 * s);
  ctx.rotate(finFlap);
  ctx.fillStyle = finColor;
  ctx.beginPath();
  ctx.ellipse(-0.04 * s, 0.09 * s, 0.125 * s, 0.052 * s, 0.55, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.fillStyle = bodyB;
  ctx.beginPath();
  ctx.ellipse(-0.16 * s, seg2 * 0.65, 0.115 * s, 0.075 * s, Math.sin(now * speed - 1.2) * 0.18, 0, Math.PI * 2);
  ctx.fill();

  const mg = ctx.createLinearGradient(-0.18 * s, -0.1 * s, 0.1 * s, 0.1 * s);
  mg.addColorStop(0, bodyB);
  mg.addColorStop(1, bodyA);
  ctx.fillStyle = mg;
  ctx.beginPath();
  ctx.ellipse(-0.04 * s, seg1 * 0.6, 0.175 * s, 0.128 * s, Math.sin(now * speed - 0.5) * 0.1, 0, Math.PI * 2);
  ctx.fill();

  const bg = ctx.createRadialGradient(0.1 * s, -0.04 * s, 0.02 * s, 0.06 * s, 0, 0.22 * s);
  bg.addColorStop(0, isRelic ? '#7c2320' : '#fff5ec');
  bg.addColorStop(0.55, bodyA);
  bg.addColorStop(1, bodyB);
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.ellipse(0.06 * s, 0, 0.195 * s, 0.145 * s, swim * 0.05, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = rimColor;
  ctx.globalAlpha = 0.45;
  ctx.lineWidth = Math.max(1, s * 0.012);
  ctx.stroke();
  ctx.globalAlpha = 1;

  ctx.fillStyle = finColor;
  ctx.globalAlpha = 0.72;
  ctx.beginPath();
  ctx.moveTo(0.04 * s, -0.135 * s);
  ctx.quadraticCurveTo(-0.06 * s, -0.22 * s + seg1, -0.14 * s, -0.095 * s + seg2 * 0.4);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;

  ctx.strokeStyle = accent;
  ctx.globalAlpha = 0.42;
  ctx.lineWidth = Math.max(0.8, s * 0.009);
  for (let i = -1; i <= 1; i += 1) {
    ctx.beginPath();
    ctx.arc(i * 0.075 * s, i < 0 ? seg1 * 0.4 : 0, 0.062 * s, -0.8, 0.8);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  drawEye(ctx, 0.135 * s, -0.025 * s, 0.04 * s, 0.042 * s, lookX, lookY, blink, mood, isRelic ? '#dc4a30' : '#d9534f', isRelic ? '#ffd38c' : '#ffe9cf', '#140b0a');

  ctx.strokeStyle = accent;
  ctx.lineWidth = Math.max(0.9, s * 0.011);
  ctx.beginPath();
  ctx.moveTo(0.24 * s, 0.02 * s);
  ctx.quadraticCurveTo(0.32 * s, 0.08 * s + swim * 0.03 * s, 0.36 * s, 0.02 * s);
  ctx.stroke();

  drawEmberSparks(ctx, now, s * 0.4, accent, finColor, 5, 0);
  ctx.restore();
}

function drawSparrow(ctx, now, s, skin, mood, lookX, lookY, rimColor) {
  const isRelic = skin === 'relic';
  const plumLight = isRelic ? '#4a4760' : '#9ad3b5';
  const plumMid = isRelic ? '#212030' : '#3c8c6b';
  const plumDark = isRelic ? '#101017' : '#1e4d3a';
  const scarfColor = isRelic ? '#9f1d22' : '#d97757';
  const gold = '#e6be6a';
  const isLeap = mood === 'leap';
  const blink = isBlinking(now, 7);
  const flap = Math.sin(now * (isLeap ? 0.025 : 0.005));
  const sway = Math.sin(now * 0.004);

  ctx.save();
  if (isLeap) ctx.translate(0, -0.06 * s);

  if (!isLeap) {
    ctx.strokeStyle = '#6c584c';
    ctx.lineWidth = Math.max(1.5, s * 0.024);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-0.06 * s, -0.1 * s);
    ctx.lineTo(-0.07 * s, -0.03 * s);
    ctx.moveTo(0.06 * s, -0.1 * s);
    ctx.lineTo(0.07 * s, -0.03 * s);
    ctx.stroke();
  }

  ctx.fillStyle = plumDark;
  ctx.beginPath();
  ctx.moveTo(-0.14 * s, -0.22 * s);
  ctx.lineTo(-0.34 * s, -0.14 * s + sway * 0.03 * s);
  ctx.lineTo(-0.28 * s, -0.08 * s);
  ctx.closePath();
  ctx.fill();

  ctx.save();
  ctx.translate(-0.02 * s, -0.3 * s);
  ctx.rotate((isLeap ? -0.42 : 0.08) + flap * (isLeap ? 0.65 : 0.14));
  const wg = ctx.createLinearGradient(0, 0, -0.22 * s, -0.18 * s);
  wg.addColorStop(0, plumLight);
  wg.addColorStop(1, plumDark);
  ctx.fillStyle = wg;
  ctx.beginPath();
  ctx.ellipse(-0.08 * s, -0.02 * s, 0.18 * s, 0.1 * s, -0.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const bg = ctx.createRadialGradient(0.05 * s, -0.36 * s, 0.02 * s, 0, -0.32 * s, 0.28 * s);
  bg.addColorStop(0, plumLight);
  bg.addColorStop(0.58, plumMid);
  bg.addColorStop(1, plumDark);
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.ellipse(0, -0.3 * s, 0.22 * s, 0.24 * s, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = rimColor;
  ctx.globalAlpha = 0.42;
  ctx.lineWidth = Math.max(0.9, s * 0.012);
  ctx.stroke();
  ctx.globalAlpha = 1;

  ctx.fillStyle = isRelic ? 'rgba(130, 122, 160, 0.22)' : 'rgba(232, 248, 238, 0.42)';
  ctx.beginPath();
  ctx.ellipse(0.04 * s, -0.22 * s, 0.12 * s, 0.1 * s, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = isRelic ? 'rgba(185, 68, 62, 0.24)' : 'rgba(235, 138, 120, 0.34)';
  ctx.beginPath();
  ctx.ellipse(-0.07 * s, -0.37 * s, 0.036 * s, 0.02 * s, 0, 0, Math.PI * 2);
  ctx.ellipse(0.115 * s, -0.37 * s, 0.028 * s, 0.017 * s, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = plumMid;
  ctx.beginPath();
  ctx.moveTo(-0.04 * s, -0.52 * s);
  ctx.lineTo(-0.1 * s, -0.62 * s);
  ctx.lineTo(0.02 * s, -0.54 * s);
  ctx.lineTo(0.0 * s, -0.64 * s);
  ctx.lineTo(0.08 * s, -0.52 * s);
  ctx.closePath();
  ctx.fill();

  ctx.save();
  ctx.fillStyle = scarfColor;
  ctx.beginPath();
  ctx.ellipse(0, -0.32 * s, 0.185 * s, 0.055 * s, 0.08, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-0.1 * s, -0.3 * s);
  ctx.quadraticCurveTo(-0.26 * s, -0.22 * s + sway * 0.05 * s, -0.32 * s, -0.14 * s + sway * 0.07 * s);
  ctx.lineTo(-0.24 * s, -0.11 * s + sway * 0.07 * s);
  ctx.quadraticCurveTo(-0.18 * s, -0.2 * s, -0.04 * s, -0.28 * s);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = gold;
  ctx.beginPath();
  ctx.moveTo(0.04 * s, -0.28 * s);
  ctx.lineTo(0.07 * s, -0.23 * s);
  ctx.lineTo(0.04 * s, -0.18 * s);
  ctx.lineTo(0.01 * s, -0.23 * s);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  ctx.fillStyle = isRelic ? '#3f3d44' : '#d99a4e';
  ctx.beginPath();
  ctx.moveTo(0.11 * s, -0.43 * s);
  ctx.lineTo(0.24 * s, -0.39 * s);
  ctx.lineTo(0.11 * s, -0.36 * s);
  ctx.closePath();
  ctx.fill();

  drawEye(ctx, -0.02 * s, -0.42 * s, 0.048 * s, 0.05 * s, lookX, lookY, blink, mood, isRelic ? '#d9532f' : '#2a8f72', isRelic ? '#ffd37a' : '#e6fff5', '#120b0c');
  drawEye(ctx, 0.095 * s, -0.42 * s, 0.036 * s, 0.04 * s, lookX, lookY, blink, mood, isRelic ? '#d9532f' : '#2a8f72', isRelic ? '#ffd37a' : '#e6fff5', '#120b0c');

  drawEmberSparks(ctx, now, s * 0.36, gold, scarfColor, 3, -0.32 * s);
  ctx.restore();
}

export function drawLivingPet(ctx, p) {
  const {
    speciesId = 'bamboo_fox',
    skinMode = 'classic',
    stage = 1,
    mood = 'idle',
    now = performance.now(),
    cx,
    cy,
    size,
    lookX = 0,
    lookY = 0,
    facing = 1,
    hopProgress = 0,
    showShadow = true,
    showFloorRune = false,
    rimLightColor,
  } = p;

  const hopLift = hopProgress > 0 && hopProgress < 1 ? Math.sin(hopProgress * Math.PI) * size * 0.24 : 0;
  const accent = skinMode === 'relic' ? '#c5a059' : '#65b891';
  const rim = rimLightColor || (skinMode === 'relic' ? 'rgba(240, 200, 128, 0.72)' : 'rgba(218, 255, 240, 0.65)');

  drawFloorShadowAndRune(
    ctx,
    cx,
    cy,
    size,
    hopLift,
    mood === 'alert' || mood === 'hint' ? '#dc2626' : accent,
    showShadow,
    showFloorRune || stage >= 2,
    now,
    mood === 'leap',
  );

  ctx.save();
  ctx.translate(cx, cy - hopLift);
  ctx.scale(facing, 1);

  switch (speciesId) {
    case 'celadon_dragon':
      drawDragon(ctx, now, size, skinMode, mood, lookX * facing, lookY, rim);
      break;
    case 'cinnabar_koi':
      drawKoi(ctx, now, size, skinMode, mood, lookX * facing, lookY, rim);
      break;
    case 'spirit_sparrow':
      drawSparrow(ctx, now, size, skinMode, mood, lookX * facing, lookY, rim);
      break;
    case 'bamboo_fox':
    default:
      drawFox(ctx, now, size, skinMode, mood, lookX * facing, lookY, rim);
      break;
  }

  ctx.restore();
}

/**
 * 挂载 60fps 活体灵宠 Canvas 至指定容器。
 * 返回 { update(opts), hop(), destroy() }。
 */
export function mountLivingPetCanvas(container, initialOpts = {}) {
  const canvas = document.createElement('canvas');
  canvas.className = 'pet-living-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  container.replaceChildren(canvas);

  const state = {
    speciesId: initialOpts.speciesId || 'bamboo_fox',
    skinMode: initialOpts.skinMode || 'classic',
    stage: Number(initialOpts.stage) || 1,
    mood: initialOpts.mood || 'idle',
    showRune: Boolean(initialOpts.showRune),
    lookX: 0,
    lookY: 0,
    hopStart: -1,
  };

  let rafId = 0;
  let destroyed = false;

  const resize = () => {
    const rect = container.getBoundingClientRect();
    const w = Math.max(180, Math.round(rect.width || initialOpts.size || 220));
    const h = Math.max(180, Math.round(rect.height || initialOpts.size || 220));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
    }
    return { w, h, dpr };
  };

  const onPointerMove = (e) => {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = ((e.clientX - (rect.left + rect.width / 2)) / (window.innerWidth * 0.35));
    const ny = ((e.clientY - (rect.top + rect.height / 2)) / (window.innerHeight * 0.35));
    state.lookX = clamp(nx, -1, 1);
    state.lookY = clamp(ny, -1, 1);
  };
  window.addEventListener('pointermove', onPointerMove, { passive: true });

  const render = (now) => {
    if (destroyed) return;
    const { w, h, dpr } = resize();
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);

      let hopProgress = 0;
      if (state.hopStart >= 0) {
        const elapsed = now - state.hopStart;
        if (elapsed < 560) {
          hopProgress = elapsed / 560;
        } else {
          state.hopStart = -1;
        }
      }

      const petSize = Math.min(w, h) * 0.88;
      drawLivingPet(ctx, {
        speciesId: state.speciesId,
        skinMode: state.skinMode,
        stage: state.stage,
        mood: state.mood,
        now,
        cx: w * 0.5,
        cy: h * 0.87,
        size: petSize,
        lookX: state.lookX,
        lookY: state.lookY,
        hopProgress,
        showShadow: true,
        showFloorRune: state.showRune,
      });
      ctx.restore();
    }
    rafId = window.requestAnimationFrame(render);
  };

  rafId = window.requestAnimationFrame(render);

  return {
    update(next = {}) {
      if (next.speciesId) state.speciesId = next.speciesId;
      if (next.skinMode) state.skinMode = next.skinMode;
      if (typeof next.stage === 'number') state.stage = next.stage;
      if (next.mood) state.mood = next.mood;
      if (typeof next.showRune === 'boolean') state.showRune = next.showRune;
    },
    hop() {
      state.hopStart = performance.now();
    },
    destroy() {
      destroyed = true;
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', onPointerMove);
    },
  };
}
