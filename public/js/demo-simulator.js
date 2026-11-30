(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./homography'));
  } else {
    root.BadmintonDemoSimulator = factory(root.BadmintonHomography);
  }
})(typeof self !== 'undefined' ? self : this, function (Homography) {
  'use strict';

  // Aerodynamic drag constant k = g / v_terminal^2 for feather shuttlecock (v_t ≈ 6.8 m/s)
  const DRAG_K = 0.21;
  const MAX_PLAYER_SPEED_MPS = 4.6; // ~16.5 km/h realistic on-court sprint/lunge
  const PLAYER_ACCEL = 11.0;

  /**
   * Renders a physically-accurate, realistic perspective badminton match (Singles or Doubles)
   * with aerodynamic shuttlecock drag, continuous player footwork kinematics, net mesh,
   * court shading, and racket swing animations.
   */
  class DemoMatchSimulator {
    constructor(width = 960, height = 540) {
      this.width = width;
      this.height = height;
      this.mode = 'doubles';
      this.cameraAngle = 'diagonal3d'; // 'diagonal3d' | 'baseline'
      this.time = 0;

      this.anglePresets = {
        // Diagonal 3D corner tripod perspective (matches real phone tripod behind corner)
        diagonal3d: [
          { x: 0.14, y: 0.43 },
          { x: 0.57, y: 0.38 },
          { x: 0.94, y: 0.85 },
          { x: 0.12, y: 0.94 }
        ],
        // High center-baseline camera
        baseline: [
          { x: 0.30, y: 0.18 },
          { x: 0.70, y: 0.18 },
          { x: 0.88, y: 0.90 },
          { x: 0.12, y: 0.90 }
        ]
      };

      this.normCorners = this.anglePresets[this.cameraAngle];
      this._updateTransform();
      this._initScriptedRallies();
    }

    setCameraAngle(angle) {
      this.cameraAngle = angle === 'baseline' ? 'baseline' : 'diagonal3d';
      this.normCorners = this.anglePresets[this.cameraAngle];
      this._updateTransform();
    }

    _updateTransform() {
      const pxCorners = this.getPixelCorners(this.width, this.height);
      this.transform = Homography.createCourtTransform(pxCorners);
    }

    getPixelCorners(targetW = this.width, targetH = this.height) {
      return this.normCorners.map((c) => ({
        x: c.x * targetW,
        y: c.y * targetH
      }));
    }

    setMode(mode) {
      this.mode = mode === 'doubles' ? 'doubles' : 'singles';
      this.reset();
    }

    _initPlayers() {
      if (this.mode === 'singles') {
        this.simPlayers = {
          A: { id: 'A', x: 3.05, y: 10.4, vx: 0, vy: 0, color: '#2563eb', accent: '#93c5fd', swing: 0, stridePhase: 0 },
          B: { id: 'B', x: 3.05, y: 3.0, vx: 0, vy: 0, color: '#dc2626', accent: '#fca5a5', swing: 0, stridePhase: 0 }
        };
      } else {
        this.simPlayers = {
          A1: { id: 'A1', x: 4.4, y: 10.6, vx: 0, vy: 0, color: '#2563eb', accent: '#93c5fd', swing: 0, stridePhase: 0 },
          A2: { id: 'A2', x: 1.7, y: 9.2, vx: 0, vy: 0, color: '#0284c7', accent: '#bae6fd', swing: 0, stridePhase: 0.8 },
          B1: { id: 'B1', x: 1.7, y: 2.8, vx: 0, vy: 0, color: '#dc2626', accent: '#fca5a5', swing: 0, stridePhase: 0.3 },
          B2: { id: 'B2', x: 4.4, y: 4.2, vx: 0, vy: 0, color: '#ea580c', accent: '#fed7aa', swing: 0, stridePhase: 1.2 }
        };
      }
    }

    reset() {
      this.time = 0;
      this.rallyIdx = 0;
      this.shotIdx = 0;
      this.shotElapsed = 0;
      this.pauseRemaining = 0.45;
      this._initPlayers();
    }

    _makeShot(from, to, launchKmh, peakZ, isSmash = false) {
      const dist = Math.hypot(to.x - from.x, to.y - from.y);
      const v0 = Math.max(launchKmh / 3.6, 10);
      // Exact flight time under quadratic air drag: T = (exp(k*D) - 1) / (k * v0)
      const duration = (Math.exp(DRAG_K * dist) - 1) / (DRAG_K * v0);
      return { from, to, dist, v0, duration, peakZ, isSmash };
    }

    _initScriptedRallies() {
      this.rallies = [
        // Rally 1: High clear -> Drop -> Fast Smash (~230 km/h launch) IN on Far court
        [
          this._makeShot({ x: 4.4, y: 11.1 }, { x: 1.4, y: 1.3 }, 108, 3.6, false),
          this._makeShot({ x: 1.4, y: 1.3 }, { x: 3.7, y: 10.1 }, 74, 2.2, false),
          this._makeShot({ x: 3.7, y: 10.1 }, { x: 2.1, y: 2.6 }, 232, 2.5, true)
        ],
        // Rally 2: Clear -> Sideline shot at x=5.88 (OUT in Singles, IN in Doubles!)
        [
          this._makeShot({ x: 1.9, y: 2.1 }, { x: 4.5, y: 11.4 }, 110, 3.5, false),
          this._makeShot({ x: 4.5, y: 11.4 }, { x: 5.88, y: 3.2 }, 138, 1.9, false)
        ],
        // Rally 3: Lift -> Far Smash (~218 km/h launch) IN on Near court
        [
          this._makeShot({ x: 3.1, y: 10.6 }, { x: 4.2, y: 1.9 }, 104, 3.4, false),
          this._makeShot({ x: 4.2, y: 1.9 }, { x: 1.9, y: 9.7 }, 218, 2.4, true)
        ],
        // Rally 4: Attacking clear slightly long OUT behind baseline (y=13.85)
        [
          this._makeShot({ x: 2.4, y: 10.9 }, { x: 3.1, y: 2.3 }, 98, 3.1, false),
          this._makeShot({ x: 3.1, y: 2.3 }, { x: 3.7, y: 13.85 }, 118, 3.0, false)
        ]
      ];
      this.reset();
    }

    _movePlayerToward(p, tx, ty, dtSec) {
      const dx = tx - p.x;
      const dy = ty - p.y;
      const dist = Math.hypot(dx, dy);

      if (dist < 0.05) {
        p.vx *= Math.max(0, 1 - dtSec * 10);
        p.vy *= Math.max(0, 1 - dtSec * 10);
      } else {
        // Desired velocity ramps down smoothly as player arrives
        const desiredSpeed = Math.min(MAX_PLAYER_SPEED_MPS, dist * 3.8);
        const dvx = (dx / dist) * desiredSpeed - p.vx;
        const dvy = (dy / dist) * desiredSpeed - p.vy;
        const dv = Math.hypot(dvx, dvy);
        const maxDv = PLAYER_ACCEL * dtSec;
        if (dv > maxDv && dv > 0) {
          p.vx += (dvx / dv) * maxDv;
          p.vy += (dvy / dv) * maxDv;
        } else {
          p.vx += dvx;
          p.vy += dvy;
        }
      }

      p.x += p.vx * dtSec;
      p.y += p.vy * dtSec;
      const speed = Math.hypot(p.vx, p.vy);
      p.stridePhase += speed * dtSec * 4.4;
      p.swing = Math.max(0, p.swing - dtSec * 3.2);
    }

    step(dtSec) {
      this.time += dtSec;

      const rally = this.rallies[this.rallyIdx];
      let targetA = { x: 3.05, y: 10.1 };
      let targetB = { x: 3.05, y: 3.3 };

      if (this.pauseRemaining > 0) {
        this.pauseRemaining -= dtSec;
        if (this.pauseRemaining <= 0.55) {
          const nextShot = rally[0];
          if (nextShot.from.y >= 6.7) targetA = nextShot.from;
          else targetB = nextShot.from;
        }
      } else {
        const shot = rally[this.shotIdx];
        this.shotElapsed += dtSec;

        // Anticipate where shuttle is going so receiving player runs naturally toward it
        if (shot.to.y >= 6.7) {
          targetA = { x: Math.max(0.5, Math.min(5.6, shot.to.x)), y: Math.max(7.4, Math.min(12.6, shot.to.y)) };
          targetB = { x: 3.05 + (shot.from.x - 3.05) * 0.25, y: 3.3 };
        } else {
          targetB = { x: Math.max(0.5, Math.min(5.6, shot.to.x)), y: Math.max(0.8, Math.min(6.0, shot.to.y)) };
          targetA = { x: 3.05 + (shot.from.x - 3.05) * 0.25, y: 10.1 };
        }

        if (this.shotElapsed >= shot.duration) {
          this.shotElapsed = 0;
          this.shotIdx += 1;
          if (this.shotIdx >= rally.length) {
            this.pauseRemaining = 1.95;
            this.shotIdx = 0;
            this.rallyIdx = (this.rallyIdx + 1) % this.rallies.length;
          } else {
            // Trigger racket swing on player hitting next shot
            const nextFrom = rally[this.shotIdx].from;
            const list = Object.values(this.simPlayers);
            let hitter = list[0];
            let bestD = Infinity;
            for (const pl of list) {
              const d = Math.hypot(pl.x - nextFrom.x, pl.y - nextFrom.y);
              if (d < bestD) {
                bestD = d;
                hitter = pl;
              }
            }
            if (hitter) hitter.swing = 1.0;
          }
        }
      }

      if (this.mode === 'singles') {
        this._movePlayerToward(this.simPlayers.A, targetA.x, targetA.y, dtSec);
        this._movePlayerToward(this.simPlayers.B, targetB.x, targetB.y, dtSec);
      } else {
        // Doubles formation: active movement for all 4 players across their court quadrants
        const oscX = Math.sin(this.time * 1.55) * 0.9;
        const oscY = Math.cos(this.time * 1.25) * 0.85;
        this._movePlayerToward(
          this.simPlayers.A1,
          Math.min(5.2, Math.max(3.4, targetA.x + 1.0 + oscX * 0.4)),
          Math.min(12.2, Math.max(10.2, targetA.y + 0.5 + oscY * 0.45)),
          dtSec
        );
        this._movePlayerToward(
          this.simPlayers.A2,
          Math.max(0.9, Math.min(2.7, 1.85 + oscX)),
          Math.max(8.2, Math.min(10.6, 9.4 - oscY)),
          dtSec
        );
        this._movePlayerToward(
          this.simPlayers.B1,
          Math.max(0.9, Math.min(2.7, targetB.x - 1.0 - oscX * 0.35)),
          Math.max(1.0, Math.min(3.1, targetB.y - 0.4)),
          dtSec
        );
        this._movePlayerToward(
          this.simPlayers.B2,
          Math.min(5.2, Math.max(3.4, targetB.x + 1.0 + oscX * 0.35)),
          Math.min(5.5, Math.max(3.5, targetB.y + 0.9 + oscY * 0.4)),
          dtSec
        );
      }
    }

    _getShuttleState() {
      const rally = this.rallies[this.rallyIdx];
      if (this.pauseRemaining > 0) {
        const prevRallyIdx = (this.rallyIdx - 1 + this.rallies.length) % this.rallies.length;
        const lastShot = this.rallies[prevRallyIdx][this.rallies[prevRallyIdx].length - 1];
        if (this.pauseRemaining > 0.65) {
          return { x: lastShot.to.x, y: lastShot.to.y, z: 0.03 };
        }
        return { x: rally[0].from.x, y: rally[0].from.y, z: 1.05 };
      }

      const shot = rally[this.shotIdx];
      const t = Math.min(shot.duration, this.shotElapsed);
      // Aerodynamic distance ratio u(t) = ln(1 + k*v0*t) / (k*D)
      const u = Math.min(1, Math.log(1 + DRAG_K * shot.v0 * t) / (DRAG_K * shot.dist));
      const sx = shot.from.x + (shot.to.x - shot.from.x) * u;
      const sy = shot.from.y + (shot.to.y - shot.from.y) * u;

      let sz;
      if (shot.isSmash) {
        // Steep downward smash from ~2.5m jump contact to floor
        sz = shot.peakZ * (1 - u) + 0.05 * u;
      } else {
        // Asymmetric aerodynamic clear/drop parabola (falls steeper on descent)
        const skewed = Math.sin(Math.pow(u, 0.82) * Math.PI);
        sz = 0.85 * (1 - u) + 0.04 * u + skewed * shot.peakZ;
      }

      return { x: sx, y: sy, z: Math.max(0.03, sz) };
    }

    render(ctx) {
      const w = this.width;
      const h = this.height;
      ctx.save();

      // Realistic indoor hall background with rafters & back wall
      const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
      bgGrad.addColorStop(0, '#141923');
      bgGrad.addColorStop(0.45, '#1e2530');
      bgGrad.addColorStop(1, '#1a2029');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, w, h);

      // Subtle ceiling beams / trusses (non-moving, adds 3D indoor depth)
      ctx.strokeStyle = 'rgba(255,255,255,0.05)';
      ctx.lineWidth = 3;
      for (let bx = 0; bx <= w; bx += 140) {
        ctx.beginPath();
        ctx.moveTo(bx, 0);
        ctx.lineTo(w * 0.42, h * 0.36);
        ctx.stroke();
      }

      // Outer dark-slate / tournament court apron
      const c = this.getPixelCorners(w, h);
      const padT = 14;
      const padB = 34;
      const padX = 28;
      ctx.fillStyle = '#202b36';
      ctx.beginPath();
      ctx.moveTo(c[0].x - padX * 0.6, c[0].y - padT);
      ctx.lineTo(c[1].x + padX * 0.6, c[1].y - padT);
      ctx.lineTo(c[2].x + padX * 1.4, c[2].y + padB);
      ctx.lineTo(c[3].x - padX * 1.4, c[3].y + padB);
      ctx.closePath();
      ctx.fill();

      // Main court mat (deep tournament dark-teal/emerald)
      ctx.fillStyle = '#185b43';
      ctx.beginPath();
      ctx.moveTo(c[0].x, c[0].y);
      ctx.lineTo(c[1].x, c[1].y);
      ctx.lineTo(c[2].x, c[2].y);
      ctx.lineTo(c[3].x, c[3].y);
      ctx.closePath();
      ctx.fill();

      // Overhead stadium light falloff
      const grad = ctx.createRadialGradient(w * 0.5, h * 0.45, 40, w * 0.5, h * 0.5, w * 0.6);
      grad.addColorStop(0, 'rgba(255,255,255,0.09)');
      grad.addColorStop(1, 'rgba(0,0,0,0.18)');
      ctx.fillStyle = grad;
      ctx.fill();

      // Crisp BWF court lines
      const lines = Homography.getCourtWireframeLines();
      ctx.strokeStyle = 'rgba(248, 250, 248, 0.90)';
      ctx.lineWidth = 2.2;
      for (const l of lines) {
        if (l.type === 'net') continue;
        const p1 = this.transform.toPixels(l.x1, l.y1);
        const p2 = this.transform.toPixels(l.x2, l.y2);
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();
      }

      const playersList = Object.values(this.simPlayers);
      const shuttle = this._getShuttleState();

      // Far players
      for (const p of playersList.filter((pl) => pl.y < 6.7)) {
        this._drawPlayer(ctx, p);
      }

      // Realistic 3D Net with posts and mesh grid
      const netL = this.transform.toPixels(0, 6.7);
      const netR = this.transform.toPixels(6.1, 6.7);
      const netHeightPx = Math.abs(netR.x - netL.x) * 0.145;

      // Net posts
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(netL.x, netL.y);
      ctx.lineTo(netL.x, netL.y - netHeightPx - 3);
      ctx.moveTo(netR.x, netR.y);
      ctx.lineTo(netR.x, netR.y - netHeightPx - 3);
      ctx.stroke();

      // Net mesh
      ctx.fillStyle = 'rgba(15, 23, 42, 0.22)';
      ctx.beginPath();
      ctx.moveTo(netL.x, netL.y);
      ctx.lineTo(netL.x, netL.y - netHeightPx);
      ctx.lineTo(netR.x, netR.y - netHeightPx);
      ctx.lineTo(netR.x, netR.y);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = 'rgba(255,255,255,0.20)';
      ctx.lineWidth = 1;
      for (let i = 1; i <= 18; i++) {
        const rx = netL.x + ((netR.x - netL.x) * i) / 19;
        ctx.beginPath();
        ctx.moveTo(rx, netL.y);
        ctx.lineTo(rx, netL.y - netHeightPx);
        ctx.stroke();
      }

      // White top net tape
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(netL.x, netL.y - netHeightPx);
      ctx.lineTo(netR.x, netR.y - netHeightPx);
      ctx.stroke();

      // Near players
      for (const p of playersList.filter((pl) => pl.y >= 6.7)) {
        this._drawPlayer(ctx, p);
      }

      // Shuttlecock
      if (shuttle) {
        this._drawShuttle(ctx, shuttle);
      }

      ctx.restore();
    }

    _drawPlayer(ctx, p) {
      const foot = this.transform.toPixels(p.x, p.y);
      const depthScale = 0.56 + (p.y / 13.4) * 0.62;
      const hPx = 70 * depthScale;
      const wPx = 28 * depthScale;
      const legOsc = Math.sin(p.stridePhase) * 9 * depthScale;
      const speedNorm = Math.min(1, Math.hypot(p.vx, p.vy) / 3.5);

      ctx.save();
      // Ground shadow
      ctx.fillStyle = 'rgba(0,0,0,0.34)';
      ctx.beginPath();
      ctx.ellipse(foot.x, foot.y, wPx * 0.58, wPx * 0.22, 0, 0, Math.PI * 2);
      ctx.fill();

      // Athletic legs + court shoes (clearly visible against court mat, kept below shuttle brightness threshold)
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 5 * depthScale;
      ctx.lineCap = 'round';
      const lFootX = foot.x - (5 + legOsc * speedNorm) * depthScale;
      const rFootX = foot.x + (5 + legOsc * speedNorm) * depthScale;
      ctx.beginPath();
      ctx.moveTo(foot.x - 4 * depthScale, foot.y - hPx * 0.36);
      ctx.lineTo(lFootX, foot.y);
      ctx.moveTo(foot.x + 4 * depthScale, foot.y - hPx * 0.36);
      ctx.lineTo(rFootX, foot.y);
      ctx.stroke();

      // Court shoes
      ctx.fillStyle = '#94a3b8';
      ctx.beginPath();
      ctx.ellipse(lFootX, foot.y, 4.5 * depthScale, 2.2 * depthScale, 0, 0, Math.PI * 2);
      ctx.ellipse(rFootX, foot.y, 4.5 * depthScale, 2.2 * depthScale, 0, 0, Math.PI * 2);
      ctx.fill();

      // Jersey torso
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.roundRect(foot.x - wPx * 0.44, foot.y - hPx * 0.78, wPx * 0.88, hPx * 0.44, 5 * depthScale);
      ctx.fill();

      // Head
      ctx.fillStyle = '#c27849';
      ctx.beginPath();
      ctx.arc(foot.x, foot.y - hPx * 0.90, wPx * 0.26, 0, Math.PI * 2);
      ctx.fill();

      // Racket arm + oval racket head (swings on shot!)
      const swingAngle = -0.6 + p.swing * 1.4;
      const handX = foot.x + wPx * 0.45;
      const handY = foot.y - hPx * 0.62;
      const tipX = handX + Math.cos(swingAngle) * 26 * depthScale;
      const tipY = handY + Math.sin(swingAngle) * 26 * depthScale;

      ctx.strokeStyle = p.accent;
      ctx.lineWidth = 2.2 * depthScale;
      ctx.beginPath();
      ctx.moveTo(handX, handY);
      ctx.lineTo(tipX, tipY);
      ctx.stroke();

      ctx.beginPath();
      ctx.ellipse(tipX, tipY, 5 * depthScale, 7 * depthScale, swingAngle, 0, Math.PI * 2);
      ctx.stroke();

      ctx.restore();
    }

    _drawShuttle(ctx, s) {
      const ground = this.transform.toPixels(s.x, s.y);
      const depthScale = 0.56 + (s.y / 13.4) * 0.62;
      const zPx = s.z * 32 * depthScale;
      const sx = ground.x;
      const sy = ground.y - zPx;

      ctx.save();
      // Court shadow fades slightly when high
      const shadowAlpha = Math.max(0.08, 0.28 - s.z * 0.04);
      ctx.fillStyle = `rgba(0,0,0,${shadowAlpha.toFixed(2)})`;
      ctx.beginPath();
      ctx.ellipse(ground.x, ground.y, 4 * depthScale, 2 * depthScale, 0, 0, Math.PI * 2);
      ctx.fill();

      // Crisp white feather cone + cork dot
      ctx.fillStyle = '#ffffff';
      ctx.shadowColor = 'rgba(255,255,255,0.8)';
      ctx.shadowBlur = 4;
      ctx.beginPath();
      ctx.arc(sx, sy, 4.8 * depthScale, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  return { DemoMatchSimulator, DRAG_K };
});
