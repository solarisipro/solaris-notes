/**
 * 《云枢灵宠》HTML5 Canvas 2D 游戏粒子与彩色飘字特效引擎
 * 零依赖，自动适配 DPR 与 prefers-reduced-motion，支持离屏自动暂停。
 */

function prefersReducedMotion() {
  try {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

export function createStageFx(canvas, { ambient = true } = {}) {
  if (!canvas || typeof canvas.getContext !== 'function') {
    return {
      resize() {},
      destroy() {},
      burstHearts() {},
      burstFeed() {},
      burstWash() {},
      burstBook() {},
      burstEvolution() {},
      shootProjectile() {},
      burstImpact() {},
    };
  }

  const ctx = canvas.getContext('2d');
  const reduced = prefersReducedMotion();
  let width = 300;
  let height = 240;
  let rafId = 0;
  let lastTs = 0;
  let destroyed = false;

  const particles = [];
  const projectiles = [];
  const rings = [];
  const leaves = [];
  const fireflies = [];
  const beams = [];

  function seedAmbient() {
    leaves.length = 0;
    fireflies.length = 0;
    if (!ambient || reduced) return;
    const leafCount = width > 500 ? 10 : 6;
    const flyCount = width > 500 ? 18 : 11;
    for (let i = 0; i < leafCount; i += 1) {
      leaves.push({
        x: Math.random() * width,
        y: Math.random() * height,
        vx: 8 + Math.random() * 14,
        vy: 14 + Math.random() * 18,
        size: 5 + Math.random() * 4,
        rot: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 1.4,
        swayPhase: Math.random() * Math.PI * 2,
        alpha: 0.25 + Math.random() * 0.3,
      });
    }
    for (let i = 0; i < flyCount; i += 1) {
      fireflies.push({
        x: Math.random() * width,
        y: Math.random() * height,
        r: 1.4 + Math.random() * 2.2,
        vy: -(8 + Math.random() * 14),
        phase: Math.random() * Math.PI * 2,
        gold: i % 3 === 0,
      });
    }
  }

  function resize() {
    if (destroyed) return;
    const rect = canvas.parentElement?.getBoundingClientRect() || canvas.getBoundingClientRect();
    const w = Math.max(120, Math.round(rect.width || 300));
    const h = Math.max(120, Math.round(rect.height || 240));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    width = w;
    height = h;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (ambient && leaves.length === 0 && fireflies.length === 0) {
      seedAmbient();
    }
  }

  function addRing(x, y, maxR, color, lineWidth = 3, duration = 0.65) {
    rings.push({ x, y, r: 10, maxR, color, lineWidth, t: 0, duration });
  }

  function spawnSparkles(x, y, count, colors, speed = 130, shape = 'star') {
    if (reduced) return;
    for (let i = 0; i < count; i += 1) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.45;
      const spd = speed * (0.45 + Math.random() * 0.75);
      particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 20,
        gravity: shape === 'drop' ? 240 : shape === 'heart' ? -35 : 80,
        size: shape === 'heart' ? 7 + Math.random() * 5 : 3 + Math.random() * 4,
        color: colors[i % colors.length],
        shape,
        t: 0,
        duration: 0.55 + Math.random() * 0.45,
        rot: Math.random() * Math.PI * 2,
      });
    }
  }

  function burstHearts(x = width * 0.5, y = height * 0.46) {
    addRing(x, y, 64, '#e07a60', 2.4, 0.5);
    spawnSparkles(x, y, 9, ['#e07a60', '#f4a28c', '#f6c85f'], 95, 'heart');
    spawnSparkles(x, y, 8, ['#f6d47d', '#9cefd4'], 115, 'star');
  }

  function burstFeed(x = width * 0.5, y = height * 0.52) {
    addRing(x, y, 68, '#4db898', 2.6, 0.52);
    spawnSparkles(x, y, 12, ['#4db898', '#8ce3c5', '#f6d47d'], 125, 'drop');
    spawnSparkles(x, y, 7, ['#f6d47d', '#ffffff'], 90, 'star');
  }

  function burstWash(isRare = false) {
    const cx = width * 0.5;
    const cy = height * 0.52;
    addRing(cx, cy, isRare ? 130 : 95, isRare ? '#d9a441' : '#4db898', isRare ? 4 : 2.8, 0.72);
    if (isRare) {
      addRing(cx, cy, 100, '#c9563c', 2.5, 0.9);
      beams.push({ x: cx, width: 88, t: 0, duration: 0.95, color: 'rgba(217,164,65,0.42)' });
      spawnSparkles(cx, cy, 26, ['#f5cb66', '#d96b55', '#7de0c0', '#ffffff'], 190, 'star');
    } else {
      spawnSparkles(cx, cy, 16, ['#4db898', '#9cefd4', '#ffffff'], 140, 'star');
    }
  }

  function burstBook() {
    const cx = width * 0.5;
    const cy = height * 0.5;
    addRing(cx, cy, 105, '#d9a441', 3, 0.65);
    spawnSparkles(cx, cy, 18, ['#f5cb66', '#e07a60', '#9cefd4'], 150, 'star');
  }

  function burstEvolution() {
    const cx = width * 0.5;
    const cy = height * 0.5;
    beams.push({ x: cx, width: 120, t: 0, duration: 1.25, color: 'rgba(245,203,102,0.52)' });
    addRing(cx, cy, 155, '#f5cb66', 4.5, 0.85);
    addRing(cx, cy, 118, '#4db898', 3.2, 1.05);
    spawnSparkles(cx, cy, 34, ['#f5cb66', '#ffffff', '#7de0c0', '#e07a60'], 220, 'star');
  }

  function burstImpact(x, y, kind = 'phys') {
    const colors = kind === 'crit'
      ? ['#f5cb66', '#ff8c52', '#ffffff']
      : kind === 'magic'
        ? ['#63d7b8', '#a9f3de', '#f5cb66']
        : kind === 'heal'
          ? ['#4db898', '#a9f3de', '#ffffff']
          : ['#f4a28c', '#f5cb66', '#ffffff'];
    addRing(x, y, kind === 'crit' ? 68 : 48, colors[0], kind === 'crit' ? 3.5 : 2.2, 0.38);
    spawnSparkles(x, y, kind === 'crit' ? 18 : 10, colors, kind === 'crit' ? 175 : 120, 'star');
  }

  function shootProjectile({ fromX, fromY, toX, toY, kind = 'phys', duration = 0.24 } = {}) {
    if (reduced) {
      burstImpact(toX, toY, kind);
      return;
    }
    projectiles.push({ fromX, fromY, toX, toY, kind, t: 0, duration });
  }

  function drawHeart(x, y, s, color, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.translate(x, y);
    ctx.scale(s / 10, s / 10);
    ctx.beginPath();
    ctx.moveTo(0, 3);
    ctx.bezierCurveTo(-5, -2, -9, 2, 0, 9);
    ctx.bezierCurveTo(9, 2, 5, -2, 0, 3);
    ctx.fill();
    ctx.restore();
  }

  function drawStar(x, y, s, color, alpha, rot) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.beginPath();
    for (let i = 0; i < 4; i += 1) {
      const a = (i * Math.PI) / 2;
      ctx.lineTo(Math.cos(a) * s, Math.sin(a) * s);
      const b = a + Math.PI / 4;
      ctx.lineTo(Math.cos(b) * s * 0.32, Math.sin(b) * s * 0.32);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function tick(ts) {
    if (destroyed) return;
    rafId = window.requestAnimationFrame(tick);
    if (document.hidden || !ctx) return;

    const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0.016;
    lastTs = ts;
    ctx.clearRect(0, 0, width, height);

    // 1. 突破金光柱
    for (let i = beams.length - 1; i >= 0; i -= 1) {
      const b = beams[i];
      b.t += dt;
      if (b.t >= b.duration) {
        beams.splice(i, 1);
        continue;
      }
      const p = b.t / b.duration;
      const alpha = Math.sin(p * Math.PI);
      const w = b.width * (0.65 + p * 0.65);
      const grad = ctx.createLinearGradient(b.x, height, b.x, 0);
      grad.addColorStop(0, b.color);
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = grad;
      ctx.fillRect(b.x - w / 2, 0, w, height);
      ctx.restore();
    }

    // 2. 常驻竹叶
    for (const lf of leaves) {
      lf.swayPhase += dt * 1.8;
      lf.x += (lf.vx + Math.sin(lf.swayPhase) * 12) * dt;
      lf.y += lf.vy * dt;
      lf.rot += lf.vRot * dt;
      if (lf.y > height + 16 || lf.x > width + 20) {
        lf.x = Math.random() * width * 0.85 - 20;
        lf.y = -14;
      }
      ctx.save();
      ctx.globalAlpha = lf.alpha;
      ctx.translate(lf.x, lf.y);
      ctx.rotate(lf.rot);
      ctx.fillStyle = '#4db898';
      ctx.beginPath();
      ctx.ellipse(0, 0, lf.size, lf.size * 0.34, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 3. 常驻青金灵气萤火
    for (const f of fireflies) {
      f.phase += dt * 2.4;
      f.y += f.vy * dt;
      f.x += Math.sin(f.phase * 0.7) * 8 * dt;
      if (f.y < -12) {
        f.y = height + 8;
        f.x = Math.random() * width;
      }
      const alpha = 0.25 + 0.5 * (0.5 + 0.5 * Math.sin(f.phase));
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = f.gold ? '#f5cb66' : '#8ce3c5';
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 4. 扩散法阵光环
    for (let i = rings.length - 1; i >= 0; i -= 1) {
      const r = rings[i];
      r.t += dt;
      if (r.t >= r.duration) {
        rings.splice(i, 1);
        continue;
      }
      const p = r.t / r.duration;
      const eased = 1 - Math.pow(1 - p, 3);
      ctx.save();
      ctx.globalAlpha = (1 - p) * 0.85;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = r.lineWidth * (1 - p * 0.5);
      ctx.beginPath();
      ctx.arc(r.x, r.y, 10 + (r.maxR - 10) * eased, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 5. 战斗投射物（斩击弧光 / 法术灵球）
    for (let i = projectiles.length - 1; i >= 0; i -= 1) {
      const pr = projectiles[i];
      pr.t += dt;
      const p = Math.min(1, pr.t / pr.duration);
      const x = pr.fromX + (pr.toX - pr.fromX) * p;
      const arc = pr.kind === 'magic' ? Math.sin(p * Math.PI) * -28 : 0;
      const y = pr.fromY + (pr.toY - pr.fromY) * p + arc;

      ctx.save();
      const grad = ctx.createRadialGradient(x, y, 2, x, y, pr.kind === 'magic' ? 20 : 14);
      if (pr.kind === 'magic') {
        grad.addColorStop(0, '#ffffff');
        grad.addColorStop(0.45, '#63d7b8');
        grad.addColorStop(1, 'rgba(99,215,184,0)');
      } else if (pr.kind === 'crit') {
        grad.addColorStop(0, '#ffffff');
        grad.addColorStop(0.45, '#f5cb66');
        grad.addColorStop(1, 'rgba(217,107,85,0)');
      } else {
        grad.addColorStop(0, '#ffffff');
        grad.addColorStop(0.5, '#f4a28c');
        grad.addColorStop(1, 'rgba(244,162,140,0)');
      }
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(x, y, pr.kind === 'magic' ? 20 : 14, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      if (p >= 1) {
        burstImpact(pr.toX, pr.toY, pr.kind);
        projectiles.splice(i, 1);
      }
    }

    // 6. 爆裂粒子
    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const pt = particles[i];
      pt.t += dt;
      if (pt.t >= pt.duration) {
        particles.splice(i, 1);
        continue;
      }
      pt.vy += pt.gravity * dt;
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.rot += dt * 3.5;
      const alpha = 1 - pt.t / pt.duration;
      if (pt.shape === 'heart') {
        drawHeart(pt.x, pt.y, pt.size, pt.color, alpha);
      } else if (pt.shape === 'drop') {
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = pt.color;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.size * 0.72, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else {
        drawStar(pt.x, pt.y, pt.size, pt.color, alpha, pt.rot);
      }
    }
  }

  resize();
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : null;
  if (ro && canvas.parentElement) ro.observe(canvas.parentElement);
  rafId = window.requestAnimationFrame(tick);

  return {
    resize,
    destroy() {
      destroyed = true;
      window.cancelAnimationFrame(rafId);
      ro?.disconnect();
    },
    burstHearts,
    burstFeed,
    burstWash,
    burstBook,
    burstEvolution,
    shootProjectile,
    burstImpact,
  };
}

export function spawnFloatingText(layer, { text, tone = 'gain', x = 50, y = 45 } = {}) {
  if (!layer || !text) return;
  const el = document.createElement('span');
  el.className = `pet-float-text pet-float-text--${tone}`;
  el.textContent = String(text);
  el.style.left = `${x}%`;
  el.style.top = `${y}%`;
  layer.appendChild(el);
  window.setTimeout(() => {
    el.remove();
  }, 1150);
}
