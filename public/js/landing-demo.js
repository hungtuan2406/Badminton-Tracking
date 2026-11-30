(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.BadmintonLandingDemo = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function createLandingDemo(canvasEl, options = {}) {
    if (!canvasEl || !canvasEl.getContext) return { start() {}, stop() {}, setMode() {} };
    const ctx = canvasEl.getContext('2d');
    const W = canvasEl.width || 720;
    const H = canvasEl.height || 405;

    // Court perspective polygon (normalized to canvas dimensions)
    const tl = { x: W * 0.25, y: H * 0.22 };
    const tr = { x: W * 0.75, y: H * 0.22 };
    const br = { x: W * 0.90, y: H * 0.89 };
    const bl = { x: W * 0.10, y: H * 0.89 };

    // Bilinear perspective projector (u in [0..6.1m], v in [0..13.4m])
    function project(mx, my, zMeters = 0) {
      const u = mx / 6.1;
      const v = my / 13.4;
      const topX = tl.x + (tr.x - tl.x) * u;
      const botX = bl.x + (br.x - bl.x) * u;
      const x = topX + (botX - topX) * v;
      const yBase = tl.y + (bl.y - tl.y) * Math.pow(v, 1.07);
      const pxPerMeter = 12 + v * 22;
      return { x, y: yBase - zMeters * pxPerMeter, scale: 0.45 + v * 0.68 };
    }

    let rafId = null;
    let running = false;
    let mode = 'smash'; // 'smash' | 'heatmap' | 'hawkeye'
    let lastMs = performance.now();
    let lastDomSyncMs = 0;

    const players = [
      { id: 'A1', team: 'A', color: '#10b981', mx: 1.8, my: 9.8, tx: 1.8, ty: 9.8, steps: 18, swing: 0, stride: 0 },
      { id: 'A2', team: 'A', color: '#38bdf8', mx: 4.3, my: 10.7, tx: 4.3, ty: 10.7, steps: 24, swing: 0, stride: 1.2 },
      { id: 'B1', team: 'B', color: '#a78bfa', mx: 1.9, my: 3.1, tx: 1.9, ty: 3.1, steps: 16, swing: 0, stride: 2.1 },
      { id: 'B2', team: 'B', color: '#f59e0b', mx: 4.2, my: 4.1, tx: 4.2, ty: 4.1, steps: 21, swing: 0, stride: 0.7 }
    ];

    const heatBlobs = [];
    const trail = [];
    const shockwaves = [];
    let callout = null; // { x, y, text, color, until }

    let shuttle = {
      sx: 1.8, sy: 9.8, sz: 1.2,
      ex: 4.2, ey: 3.8, ez: 1.5,
      x: 1.8, y: 9.8, z: 1.2,
      t: 0, dur: 0.62, peakZ: 3.4,
      speedKmh: 286, peakKmh: 294, rallyShots: 12,
      isSmash: true, hitterIdx: 0
    };

    function pickTarget(fromIdx, forcedMx = null, forcedMy = null) {
      const fromP = players[fromIdx];
      const targetTeam = fromP.team === 'A' ? 'B' : 'A';
      const candidates = players.map((p, idx) => ({ p, idx })).filter((o) => o.p.team === targetTeam);
      const chosen = candidates[Math.floor(Math.random() * candidates.length)];
      const isSmash = forcedMx !== null ? true : Math.random() < 0.42;

      const destX = forcedMx !== null ? Math.max(0.4, Math.min(5.7, forcedMx)) : 0.7 + Math.random() * 4.7;
      const destY =
        forcedMy !== null
          ? Math.max(0.6, Math.min(12.8, forcedMy))
          : targetTeam === 'B'
            ? (isSmash ? 2.8 + Math.random() * 2.2 : 1.0 + Math.random() * 3.8)
            : (isSmash ? 8.3 + Math.random() * 2.6 : 8.5 + Math.random() * 3.8);

      shuttle.sx = fromP.mx;
      shuttle.sy = fromP.my;
      shuttle.sz = isSmash ? 2.45 : 1.15;
      shuttle.ex = destX;
      shuttle.ey = destY;
      shuttle.ez = isSmash ? 0.55 : 1.25;
      shuttle.t = 0;
      shuttle.dur = isSmash ? 0.36 + Math.random() * 0.12 : 0.72 + Math.random() * 0.25;
      shuttle.peakZ = isSmash ? 2.5 : 3.9 + Math.random() * 1.1;
      shuttle.isSmash = isSmash;
      shuttle.speedKmh = isSmash ? Math.round(248 + Math.random() * 64) : Math.round(118 + Math.random() * 62);
      if (shuttle.speedKmh > shuttle.peakKmh) shuttle.peakKmh = shuttle.speedKmh;
      shuttle.rallyShots += 1;

      fromP.swing = 1.0;
      chosen.p.tx = Math.max(0.45, Math.min(5.65, destX));
      chosen.p.ty = targetTeam === 'B'
        ? Math.max(0.8, Math.min(5.9, destY))
        : Math.max(7.4, Math.min(12.5, destY));

      // Reposition teammate slightly for doubles rotation
      const partner = candidates.find((o) => o.idx !== chosen.idx);
      if (partner) {
        partner.p.tx = destX < 3.05 ? 4.35 : 1.75;
        partner.p.ty = targetTeam === 'B' ? (destY < 3.3 ? 4.4 : 2.1) : (destY > 10.0 ? 8.8 : 11.1);
      }

      shuttle.hitterIdx = chosen.idx;
      const org = project(fromP.mx, fromP.my, shuttle.sz);
      shockwaves.push({ x: org.x, y: org.y, r: 6, maxR: isSmash ? 44 : 26, color: isSmash ? '#f43f5e' : '#38bdf8', alpha: 0.9 });
      if (isSmash) {
        const land = project(destX, destY, 0);
        const isIn = destX >= 0.0 && destX <= 6.1 && destY >= 0.0 && destY <= 13.4;
        callout = {
          x: land.x,
          y: land.y,
          text: isIn ? `IN • ${shuttle.speedKmh} km/h` : 'OUT',
          color: isIn ? '#10b981' : '#f43f5e',
          until: performance.now() + 950
        };
      }
    }

    function drawCourt() {
      // Arena spotlight glow
      const glow = ctx.createRadialGradient(W * 0.5, H * 0.42, 30, W * 0.5, H * 0.52, W * 0.58);
      glow.addColorStop(0, 'rgba(16, 185, 129, 0.16)');
      glow.addColorStop(0.55, 'rgba(14, 165, 233, 0.08)');
      glow.addColorStop(1, 'rgba(7, 13, 22, 0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, W, H);

      // Court mat fill
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(tl.x, tl.y);
      ctx.lineTo(tr.x, tr.y);
      ctx.lineTo(br.x, br.y);
      ctx.lineTo(bl.x, bl.y);
      ctx.closePath();
      const matGrad = ctx.createLinearGradient(0, tl.y, 0, br.y);
      matGrad.addColorStop(0, 'rgba(6, 78, 59, 0.58)');
      matGrad.addColorStop(1, 'rgba(4, 120, 87, 0.44)');
      ctx.fillStyle = matGrad;
      ctx.fill();

      // Perspective court grid lines
      const drawLine = (x1, y1, x2, y2, color = 'rgba(236, 253, 245, 0.72)', width = 1.4, dash = []) => {
        const p1 = project(x1, y1, 0);
        const p2 = project(x2, y2, 0);
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.setLineDash(dash);
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();
      };

      // Outer doubles boundaries
      drawLine(0, 0, 6.1, 0, '#6ee7b7', 2);
      drawLine(6.1, 0, 6.1, 13.4, '#6ee7b7', 2);
      drawLine(6.1, 13.4, 0, 13.4, '#6ee7b7', 2);
      drawLine(0, 13.4, 0, 0, '#6ee7b7', 2);
      // Singles sidelines & back doubles service lines
      drawLine(0.46, 0, 0.46, 13.4, 'rgba(167, 243, 208, 0.55)', 1.2);
      drawLine(5.64, 0, 5.64, 13.4, 'rgba(167, 243, 208, 0.55)', 1.2);
      drawLine(0, 0.76, 6.1, 0.76, 'rgba(167, 243, 208, 0.5)', 1.1);
      drawLine(0, 12.64, 6.1, 12.64, 'rgba(167, 243, 208, 0.5)', 1.1);
      // Short service lines & center line
      drawLine(0, 4.72, 6.1, 4.72, 'rgba(236, 253, 245, 0.7)', 1.3);
      drawLine(0, 8.68, 6.1, 8.68, 'rgba(236, 253, 245, 0.7)', 1.3);
      drawLine(3.05, 0, 3.05, 4.72, 'rgba(236, 253, 245, 0.65)', 1.2);
      drawLine(3.05, 8.68, 3.05, 13.4, 'rgba(236, 253, 245, 0.65)', 1.2);

      // Extra Hawk-Eye BWF coordinate mesh when hawkeye mode active
      if (mode === 'hawkeye') {
        for (let gx = 1; gx <= 5; gx++) {
          drawLine(gx, 0, gx, 13.4, 'rgba(56, 189, 248, 0.25)', 1, [3, 4]);
        }
        for (let gy = 2; gy <= 12; gy += 2) {
          drawLine(0, gy, 6.1, gy, 'rgba(56, 189, 248, 0.25)', 1, [3, 4]);
        }
        // Corner Homography Reticles
        [tl, tr, br, bl].forEach((pt, idx) => {
          ctx.fillStyle = '#fbbf24';
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, 4.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = 'rgba(251, 191, 36, 0.6)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, 10, 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = '#fde68a';
          ctx.font = '700 9px monospace';
          ctx.fillText(`C${idx + 1}`, pt.x + 8, pt.y - 6);
        });
      }

      // 3D Net mesh ribbon across y = 6.7m
      const nl = project(0, 6.7, 0);
      const nr = project(6.1, 6.7, 0);
      const nlTop = project(0, 6.7, 1.52);
      const nrTop = project(6.1, 6.7, 1.52);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
      ctx.beginPath();
      ctx.moveTo(nlTop.x, nlTop.y);
      ctx.lineTo(nrTop.x, nrTop.y);
      ctx.lineTo(nr.x, nr.y);
      ctx.lineTo(nl.x, nl.y);
      ctx.closePath();
      ctx.fill();

      ctx.setLineDash([]);
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(nlTop.x, nlTop.y);
      ctx.lineTo(nrTop.x, nrTop.y);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(nl.x, nl.y);
      ctx.lineTo(nlTop.x, nlTop.y - 4);
      ctx.moveTo(nr.x, nr.y);
      ctx.lineTo(nrTop.x, nrTop.y - 4);
      ctx.stroke();
      ctx.restore();
    }

    function drawHeatmap() {
      if (mode !== 'heatmap' && heatBlobs.length === 0) return;
      const alphaMul = mode === 'heatmap' ? 0.34 : 0.12;
      for (const b of heatBlobs) {
        const pt = project(b.x, b.y, 0);
        const r = (mode === 'heatmap' ? 18 : 11) * pt.scale;
        ctx.fillStyle = `${b.color}${Math.round(alphaMul * 255).toString(16).padStart(2, '0')}`;
        ctx.beginPath();
        ctx.ellipse(pt.x, pt.y, r, r * 0.42, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    function drawPlayer(p, nowMs) {
      const base = project(p.mx, p.my, 0);
      const s = base.scale;
      const bodyH = 62 * s;
      const bodyW = 28 * s;

      ctx.save();
      // Shoe tracking ellipse
      const rx = 20 * s;
      const ry = 7 * s;
      ctx.fillStyle = `${p.color}26`;
      ctx.beginPath();
      ctx.ellipse(base.x, base.y, rx + 5, ry + 3, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = p.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(base.x, base.y, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();

      // Athletic pose skeleton silhouette
      const legSpread = Math.sin(p.stride * 4) * 5.5 * s;
      const hipY = base.y - bodyH * 0.42;
      const shY = base.y - bodyH * 0.78;
      const headY = base.y - bodyH * 0.94;
      const racketRaise = p.swing > 0 ? Math.sin(p.swing * Math.PI) * 18 * s : 0;

      ctx.strokeStyle = 'rgba(248, 250, 252, 0.92)';
      ctx.lineWidth = Math.max(1.8, 2.8 * s);
      ctx.lineCap = 'round';
      ctx.beginPath();
      // Legs
      ctx.moveTo(base.x - 5 * s - legSpread, base.y);
      ctx.lineTo(base.x - 3 * s, hipY);
      ctx.lineTo(base.x + 5 * s + legSpread, base.y);
      // Spine + shoulders
      ctx.moveTo(base.x, hipY);
      ctx.lineTo(base.x, shY);
      ctx.moveTo(base.x - 9 * s, shY);
      ctx.lineTo(base.x + 9 * s, shY);
      // Arms + racket swing
      ctx.moveTo(base.x - 9 * s, shY);
      ctx.lineTo(base.x - 14 * s, shY + 12 * s);
      ctx.moveTo(base.x + 9 * s, shY);
      ctx.lineTo(base.x + 15 * s, shY - 6 * s - racketRaise);
      ctx.stroke();

      // Racket head
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = Math.max(1.2, 1.8 * s);
      ctx.beginPath();
      ctx.ellipse(base.x + 18 * s, shY - 12 * s - racketRaise, 4.5 * s, 6.5 * s, -0.35, 0, Math.PI * 2);
      ctx.stroke();

      // Head
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(base.x, headY, Math.max(3, 5.5 * s), 0, Math.PI * 2);
      ctx.fill();

      // Corner tactical brackets
      const bx = base.x - bodyW * 0.56;
      const by = base.y - bodyH * 1.06;
      const bw = bodyW * 1.12;
      const bh = bodyH * 1.06;
      const c = Math.max(5, 9 * s);
      ctx.strokeStyle = `${p.color}cc`;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(bx, by + c); ctx.lineTo(bx, by); ctx.lineTo(bx + c, by);
      ctx.moveTo(bx + bw - c, by); ctx.lineTo(bx + bw, by); ctx.lineTo(bx + bw, by + c);
      ctx.moveTo(bx, by + bh - c); ctx.lineTo(bx, by + bh); ctx.lineTo(bx + c, by + bh);
      ctx.moveTo(bx + bw - c, by + bh); ctx.lineTo(bx + bw, by + bh); ctx.lineTo(bx + bw, by + bh - c);
      ctx.stroke();

      // Tag pill
      const tag = `${p.id} · ${p.steps}b`;
      ctx.font = '700 10px "JetBrains Mono", monospace';
      const tw = ctx.measureText(tag).width + 14;
      const ty = Math.max(14, by - 11);
      ctx.fillStyle = 'rgba(7, 13, 22, 0.88)';
      ctx.strokeStyle = p.color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(base.x - tw * 0.5, ty - 8, tw, 17, 8.5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#f8fafc';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(tag, base.x, ty + 0.5);
      ctx.restore();
    }

    function drawShuttleAndVfx(nowMs) {
      // Shockwaves
      for (let i = shockwaves.length - 1; i >= 0; i--) {
        const sw = shockwaves[i];
        sw.r += 1.6;
        sw.alpha *= 0.91;
        if (sw.alpha < 0.04 || sw.r >= sw.maxR) {
          shockwaves.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.strokeStyle = sw.color;
        ctx.globalAlpha = sw.alpha;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(sw.x, sw.y, sw.r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Trajectory ribbon
      if (trail.length >= 2) {
        ctx.save();
        ctx.lineCap = 'round';
        for (let i = 1; i < trail.length; i++) {
          const p0 = trail[i - 1];
          const p1 = trail[i];
          const frac = i / (trail.length - 1);
          ctx.strokeStyle = shuttle.isSmash
            ? `rgba(244, 63, 94, ${(0.18 + frac * 0.78).toFixed(2)})`
            : `rgba(56, 189, 248, ${(0.16 + frac * 0.75).toFixed(2)})`;
          ctx.lineWidth = 1.5 + frac * (shuttle.isSmash ? 5.5 : 3.5);
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
          ctx.stroke();
        }
        ctx.restore();
      }

      // Shuttlecock reticle + speed tag
      const shPt = project(shuttle.x, shuttle.y, shuttle.z);
      const groundPt = project(shuttle.x, shuttle.y, 0);
      ctx.save();
      ctx.fillStyle = 'rgba(0,0,0,0.38)';
      ctx.beginPath();
      ctx.ellipse(groundPt.x, groundPt.y, 6, 2.5, 0, 0, Math.PI * 2);
      ctx.fill();

      const retColor = shuttle.isSmash ? '#fb7185' : '#facc15';
      ctx.fillStyle = shuttle.isSmash ? 'rgba(244, 63, 94, 0.25)' : 'rgba(250, 204, 21, 0.2)';
      ctx.beginPath();
      ctx.arc(shPt.x, shPt.y, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = retColor;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(shPt.x, shPt.y, 7.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(shPt.x, shPt.y, 3, 0, Math.PI * 2);
      ctx.fill();

      const badge = shuttle.isSmash ? `⚡ ${shuttle.speedKmh} km/h` : `${shuttle.speedKmh} km/h`;
      ctx.font = '700 10.5px "JetBrains Mono", monospace';
      const bw = ctx.measureText(badge).width + 14;
      const bx = Math.min(W - bw - 8, shPt.x + 12);
      const by = Math.max(10, shPt.y - 12);
      ctx.fillStyle = shuttle.isSmash ? 'rgba(225, 29, 72, 0.94)' : 'rgba(15, 23, 42, 0.9)';
      ctx.strokeStyle = shuttle.isSmash ? 'rgba(255,255,255,0.6)' : '#facc15';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, 20, 10);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(badge, bx + bw * 0.5, by + 10);

      // Live Hawk-Eye IN/OUT flash banner
      if (callout && nowMs < callout.until) {
        ctx.fillStyle = 'rgba(7, 13, 22, 0.88)';
        ctx.strokeStyle = callout.color;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.roundRect(callout.x - 56, callout.y - 26, 112, 22, 11);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = callout.color;
        ctx.font = '700 10px "JetBrains Mono", monospace';
        ctx.fillText(callout.text, callout.x, callout.y - 15);
      }
      ctx.restore();
    }

    function drawInsetRadar() {
      const rw = 82;
      const rh = 132;
      const rx = W - rw - 14;
      const ry = 14;
      ctx.save();
      ctx.fillStyle = 'rgba(7, 13, 22, 0.82)';
      ctx.strokeStyle = 'rgba(52, 211, 153, 0.35)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.roundRect(rx, ry, rw, rh, 10);
      ctx.fill();
      ctx.stroke();

      const pad = 8;
      const cw = rw - pad * 2;
      const ch = rh - pad * 2 - 12;
      const oy = ry + pad + 12;
      ctx.fillStyle = 'rgba(16, 185, 129, 0.16)';
      ctx.strokeStyle = 'rgba(110, 231, 183, 0.65)';
      ctx.lineWidth = 1;
      ctx.fillRect(rx + pad, oy, cw, ch);
      ctx.strokeRect(rx + pad, oy, cw, ch);

      // Net & center
      ctx.beginPath();
      ctx.moveTo(rx + pad, oy + ch * 0.5);
      ctx.lineTo(rx + pad + cw, oy + ch * 0.5);
      ctx.stroke();

      ctx.fillStyle = '#94a3b8';
      ctx.font = '700 7.5px monospace';
      ctx.textAlign = 'center';
      ctx.fillText('2D RADAR', rx + rw * 0.5, ry + 11);

      for (const p of players) {
        const px = rx + pad + (p.mx / 6.1) * cw;
        const py = oy + (p.my / 13.4) * ch;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(px, py, 3.6, 0, Math.PI * 2);
        ctx.fill();
      }
      const sx = rx + pad + (shuttle.x / 6.1) * cw;
      const sy = oy + (shuttle.y / 13.4) * ch;
      ctx.fillStyle = '#fde047';
      ctx.beginPath();
      ctx.arc(sx, sy, 2.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    function step(nowMs) {
      if (!running) return;
      const dt = Math.min(0.05, Math.max(0.004, (nowMs - lastMs) / 1000));
      lastMs = nowMs;

      // Advance players toward targets with smooth spring-damped motion
      const followRate = 1 - Math.exp(-dt * 6.8);
      for (const p of players) {
        const dx = p.tx - p.mx;
        const dy = p.ty - p.my;
        const dist = Math.hypot(dx, dy);
        if (dist > 0.03) {
          p.mx += dx * followRate;
          p.my += dy * followRate;
          p.stride += dt * (2.6 + Math.min(3.5, dist * 1.4));
          if (Math.random() < dt * 4.5) {
            p.steps += 1;
            heatBlobs.push({ x: p.mx, y: p.my, color: p.color });
            if (heatBlobs.length > 75) heatBlobs.shift();
          }
        }
        if (p.swing > 0) p.swing = Math.max(0, p.swing - dt * 3.1);
      }

      // Advance shuttle trajectory with aerodynamic drag easing
      shuttle.t += dt / shuttle.dur;
      if (shuttle.t >= 1) {
        pickTarget(shuttle.hitterIdx);
      }
      const rawT = Math.max(0, Math.min(1, shuttle.t));
      const f = shuttle.isSmash
        ? 1 - Math.pow(1 - rawT, 1.45)
        : 0.5 - 0.5 * Math.cos(Math.PI * rawT);
      shuttle.x = shuttle.sx + (shuttle.ex - shuttle.sx) * f;
      shuttle.y = shuttle.sy + (shuttle.ey - shuttle.sy) * f;
      const arcZ = shuttle.isSmash
        ? shuttle.sz + (shuttle.ez - shuttle.sz) * f + Math.sin(f * Math.PI) * 0.45
        : shuttle.sz + (shuttle.ez - shuttle.sz) * f + Math.sin(f * Math.PI) * shuttle.peakZ;
      shuttle.z = arcZ;
      const shPt = project(shuttle.x, shuttle.y, shuttle.z);
      trail.push({ x: shPt.x, y: shPt.y });
      if (trail.length > 16) trail.shift();

      // Render stage
      ctx.clearRect(0, 0, W, H);
      drawCourt();
      drawHeatmap();
      // Draw far players first, then net feel, then near players
      players.filter((p) => p.team === 'B').forEach((p) => drawPlayer(p, nowMs));
      players.filter((p) => p.team === 'A').forEach((p) => drawPlayer(p, nowMs));
      drawShuttleAndVfx(nowMs);
      drawInsetRadar();

      // Sync optional DOM readout gauges at ~10Hz
      if (typeof options.onMetrics === 'function' && nowMs - lastDomSyncMs > 120) {
        lastDomSyncMs = nowMs;
        options.onMetrics({
          speedKmh: shuttle.speedKmh,
          peakKmh: shuttle.peakKmh,
          rallyShots: shuttle.rallyShots,
          isSmash: shuttle.isSmash,
          players: players.map((p) => ({ id: p.id, steps: p.steps, color: p.color }))
        });
      }

      rafId = requestAnimationFrame(step);
    }

    // Interactive click on court launches a smash toward where the visitor clicked!
    canvasEl.addEventListener('pointerdown', (evt) => {
      const rect = canvasEl.getBoundingClientRect();
      const cx = ((evt.clientX - rect.left) / rect.width) * W;
      const cy = ((evt.clientY - rect.top) / rect.height) * H;
      const vEst = Math.max(0.05, Math.min(0.95, (cy - tl.y) / (bl.y - tl.y)));
      const leftEdge = tl.x + (bl.x - tl.x) * vEst;
      const rightEdge = tr.x + (br.x - tr.x) * vEst;
      const uEst = Math.max(0.06, Math.min(0.94, (cx - leftEdge) / (rightEdge - leftEdge)));
      const targetMx = uEst * 6.1;
      const targetMy = vEst * 13.4;
      const hitterIdx = targetMy < 6.7 ? Math.floor(Math.random() * 2) : 2 + Math.floor(Math.random() * 2);
      pickTarget(hitterIdx, targetMx, targetMy);
    });

    return {
      start() {
        if (running) return;
        running = true;
        lastMs = performance.now();
        rafId = requestAnimationFrame(step);
      },
      stop() {
        running = false;
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
      },
      setMode(nextMode) {
        mode = nextMode || 'smash';
      }
    };
  }

  return { createLandingDemo };
});
