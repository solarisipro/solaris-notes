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

function drawFox(ctx, now, s, skin, mood, lookX, lookY, rimColor) {
  const isRelic = skin === 'relic';
  const furLight = isRelic ? '#3f383b' : '#f7f5ee';
  const furMid = isRelic ? '#211d21' : '#dce8e0';
  const furDark = isRelic ? '#121014' : '#9bbdad';
  const tipColor = isRelic ? '#b92b27' : '#4fa386';
  const earInner = isRelic ? '#6a2d2d' : '#e6aba3';
  const chestColor = isRelic ? '#3a3133' : '#fffaf0';
  const irisOuter = isRelic ? '#cf5b2e' : '#2a8f72';
  const irisInner = isRelic ? '#ffd37a' : '#8ef0ce';
  const runeColor = isRelic ? '#e6be6a' : '#358c6f';
  const isLeap = mood === 'leap';
  const isCrouch = mood === 'crouch';
  const isAlert = mood === 'alert' || mood === 'hint' || mood === 'surprised';
  const breathe = Math.sin(now * 0.0032);
  const blink = isBlinking(now, 1);
  const wagSpeed = isLeap ? 0.016 : isAlert ? 0.009 : 0.0036;

  ctx.save();
  if (isLeap) ctx.rotate(-0.18);

  const drawTail = (offsetX, baseAngle, lenMul, phaseShift) => {
    ctx.save();
    ctx.translate(offsetX * s, -0.26 * s);
    ctx.rotate(baseAngle + Math.sin(now * wagSpeed + phaseShift) * 0.14);
    const tg = ctx.createLinearGradient(0, 0, -0.44 * s * lenMul, -0.48 * s * lenMul);
    tg.addColorStop(0, furDark);
    tg.addColorStop(0.58, furMid);
    tg.addColorStop(0.84, tipColor);
    tg.addColorStop(1, isRelic ? '#f59e0b' : '#cfe9dc');
    ctx.fillStyle = tg;
    ctx.beginPath();
    ctx.moveTo(0, 0.04 * s);
    ctx.bezierCurveTo(-0.28 * s * lenMul, 0.08 * s, -0.52 * s * lenMul, -0.16 * s * lenMul, -0.36 * s * lenMul, -0.46 * s * lenMul);
    ctx.bezierCurveTo(-0.22 * s * lenMul, -0.28 * s * lenMul, -0.14 * s * lenMul, -0.08 * s, 0.02 * s, -0.06 * s);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = rimColor;
    ctx.lineWidth = Math.max(0.8, s * 0.012);
    ctx.globalAlpha = 0.45;
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.restore();
  };

  drawTail(-0.14, isLeap ? -0.95 : -0.28, 0.92, 1.3);
  drawTail(-0.08, isLeap ? -0.68 : 0.08, 1.08, 0);

  ctx.fillStyle = furDark;
  ctx.beginPath();
  if (isLeap) {
    ctx.ellipse(-0.22 * s, -0.14 * s, 0.14 * s, 0.055 * s, -0.45, 0, Math.PI * 2);
  } else {
    ctx.ellipse(-0.14 * s, -0.11 * s, 0.11 * s, 0.1 * s, -0.2, 0, Math.PI * 2);
  }
  ctx.fill();

  const bodySX = isCrouch ? 1.12 : isLeap ? 1.16 : 1 + breathe * 0.02;
  const bodySY = isCrouch ? 0.8 : isLeap ? 0.84 : 1 - breathe * 0.02;
  ctx.save();
  ctx.translate(0, (isLeap ? -0.24 : -0.22) * s);
  ctx.scale(bodySX, bodySY);
  const bg = ctx.createRadialGradient(0.06 * s, -0.08 * s, 0.02 * s, 0, 0, 0.28 * s);
  bg.addColorStop(0, furLight);
  bg.addColorStop(0.55, furMid);
  bg.addColorStop(1, furDark);
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.ellipse(0, 0, 0.22 * s, 0.18 * s, isLeap ? -0.15 : 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = rimColor;
  ctx.globalAlpha = 0.36;
  ctx.lineWidth = Math.max(0.9, s * 0.012);
  ctx.stroke();
  ctx.globalAlpha = 1;

  ctx.fillStyle = chestColor;
  ctx.beginPath();
  ctx.moveTo(-0.08 * s, -0.1 * s);
  ctx.quadraticCurveTo(0.06 * s, 0.12 * s, 0.18 * s, -0.04 * s);
  ctx.quadraticCurveTo(0.12 * s, -0.14 * s, -0.08 * s, -0.1 * s);
  ctx.fill();
  ctx.restore();

  ctx.fillStyle = furMid;
  if (isLeap) {
    ctx.beginPath();
    ctx.ellipse(0.24 * s, -0.22 * s, 0.12 * s, 0.045 * s, -0.28, 0, Math.PI * 2);
    ctx.ellipse(0.2 * s, -0.16 * s, 0.11 * s, 0.042 * s, -0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = furDark;
    ctx.beginPath();
    ctx.arc(0.32 * s, -0.25 * s, 0.032 * s, 0, Math.PI * 2);
    ctx.fill();
  } else {
    const pawY = isCrouch ? -0.045 * s : -0.055 * s;
    ctx.beginPath();
    ctx.ellipse(-0.04 * s, pawY, 0.052 * s, 0.042 * s, 0, 0, Math.PI * 2);
    ctx.ellipse(0.1 * s, pawY, 0.052 * s, 0.042 * s, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = furDark;
    ctx.lineWidth = Math.max(0.8, s * 0.01);
    ctx.stroke();
  }

  const headTilt = (mood === 'doubt' ? 0.14 : 0) + clamp(lookX, -1, 1) * 0.06 + Math.sin(now * 0.0022) * 0.025;
  const headY = (isCrouch ? -0.4 : isLeap ? -0.44 : -0.46) * s + breathe * 0.012 * s;
  ctx.save();
  ctx.translate(0.04 * s, headY);
  ctx.rotate(headTilt);

  const earTwitchL = Math.sin(now * 0.0041) > 0.94 ? 0.16 : 0;
  const earTwitchR = Math.sin(now * 0.0053) > 0.96 ? -0.15 : 0;
  const drawEar = (tx, ty, rot) => {
    ctx.save();
    ctx.translate(tx * s, ty * s);
    ctx.rotate(rot);
    const eg = ctx.createLinearGradient(0, 0, 0, -0.26 * s);
    eg.addColorStop(0, furDark);
    eg.addColorStop(0.75, furLight);
    eg.addColorStop(1, tipColor);
    ctx.fillStyle = eg;
    ctx.beginPath();
    ctx.moveTo(-0.08 * s, 0.02 * s);
    ctx.quadraticCurveTo(-0.05 * s, -0.18 * s, 0, -0.27 * s);
    ctx.quadraticCurveTo(0.07 * s, -0.16 * s, 0.08 * s, 0.02 * s);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = rimColor;
    ctx.globalAlpha = 0.42;
    ctx.lineWidth = Math.max(0.8, s * 0.011);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.fillStyle = earInner;
    ctx.beginPath();
    ctx.moveTo(-0.04 * s, -0.01 * s);
    ctx.quadraticCurveTo(0, -0.16 * s, 0.04 * s, -0.01 * s);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };
  drawEar(-0.14, -0.13, -0.34 - earTwitchL);
  drawEar(0.11, -0.14, 0.28 + earTwitchR);

  const hg = ctx.createRadialGradient(0.04 * s, -0.06 * s, 0.02 * s, 0, 0, 0.24 * s);
  hg.addColorStop(0, furLight);
  hg.addColorStop(0.62, furMid);
  hg.addColorStop(1, furDark);
  ctx.fillStyle = hg;
  ctx.beginPath();
  ctx.moveTo(0, -0.2 * s);
  ctx.bezierCurveTo(0.17 * s, -0.2 * s, 0.24 * s, -0.06 * s, 0.2 * s, 0.06 * s);
  ctx.quadraticCurveTo(0.24 * s, 0.1 * s, 0.15 * s, 0.13 * s);
  ctx.quadraticCurveTo(0.03 * s, 0.19 * s, -0.02 * s, 0.16 * s);
  ctx.quadraticCurveTo(-0.16 * s, 0.15 * s, -0.22 * s, 0.08 * s);
  ctx.bezierCurveTo(-0.26 * s, -0.04 * s, -0.18 * s, -0.2 * s, 0, -0.2 * s);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = rimColor;
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = Math.max(1, s * 0.013);
  ctx.beginPath();
  ctx.arc(0.02 * s, -0.01 * s, 0.19 * s, -Math.PI * 0.45, Math.PI * 0.2);
  ctx.stroke();
  ctx.globalAlpha = 1;

  if (!isRelic) {
    ctx.fillStyle = '#4ea37b';
    ctx.beginPath();
    ctx.ellipse(-0.04 * s, -0.2 * s, 0.06 * s, 0.025 * s, -0.45, 0, Math.PI * 2);
    ctx.ellipse(0.03 * s, -0.21 * s, 0.055 * s, 0.022 * s, 0.35, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = isRelic ? 'rgba(130, 80, 74, 0.28)' : 'rgba(232, 146, 134, 0.36)';
  ctx.beginPath();
  ctx.ellipse(-0.09 * s, 0.06 * s, 0.045 * s, 0.026 * s, 0, 0, Math.PI * 2);
  ctx.ellipse(0.11 * s, 0.06 * s, 0.042 * s, 0.024 * s, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.save();
  const runeGlow = isAlert ? 0.98 : 0.72 + Math.sin(now * 0.004) * 0.2;
  ctx.strokeStyle = runeColor;
  ctx.fillStyle = runeColor;
  ctx.globalAlpha = runeGlow;
  ctx.lineWidth = Math.max(1, s * 0.012);
  ctx.beginPath();
  ctx.moveTo(0.02 * s, -0.145 * s);
  ctx.lineTo(0.055 * s, -0.1 * s);
  ctx.lineTo(0.02 * s, -0.055 * s);
  ctx.lineTo(-0.015 * s, -0.1 * s);
  ctx.closePath();
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0.02 * s, -0.1 * s, 0.014 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  drawEye(ctx, -0.06 * s, 0.0, 0.048 * s, 0.052 * s, lookX, lookY, blink, mood, irisOuter, irisInner, '#110b0c');
  drawEye(ctx, 0.095 * s, 0.0, 0.044 * s, 0.05 * s, lookX, lookY, blink, mood, irisOuter, irisInner, '#110b0c');

  ctx.fillStyle = '#0e0a0b';
  ctx.beginPath();
  ctx.ellipse(0.025 * s, 0.078 * s, 0.024 * s, 0.018 * s, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = isRelic ? '#7c6f6d' : '#5f6f67';
  ctx.lineWidth = Math.max(0.9, s * 0.011);
  ctx.beginPath();
  ctx.moveTo(0.025 * s, 0.094 * s);
  ctx.quadraticCurveTo(0.005 * s, 0.118 * s, -0.02 * s, 0.106 * s);
  ctx.moveTo(0.025 * s, 0.094 * s);
  ctx.quadraticCurveTo(0.045 * s, 0.118 * s, 0.068 * s, 0.104 * s);
  ctx.stroke();

  ctx.restore();
  drawEmberSparks(ctx, now, s * 0.42, isRelic ? '#e6be6a' : '#8ef0ce', isRelic ? '#dc2626' : '#52b788', isAlert || isLeap ? 7 : 3, -0.25 * s);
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
