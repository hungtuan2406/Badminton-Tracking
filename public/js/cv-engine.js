(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.BadmintonCV = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function _pointInPolygon(px, py, polygon) {
    if (!polygon || polygon.length < 3) return true;
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const xi = polygon[i].x, yi = polygon[i].y;
      const xj = polygon[j].x, yj = polygon[j].y;
      const intersect = ((yi > py) !== (yj > py)) &&
        (px < ((xj - xi) * (py - yi)) / ((yj - yi) || 1e-9) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  function _isInsideCourtPolygon(px, py, corners, padX = 10, topY = null, botY = null) {
    if (!corners || corners.length !== 4) return true;
    const [tl, tr, br, bl] = corners;
    const poly = [
      { x: tl.x - padX, y: topY !== null ? topY : tl.y - 6 },
      { x: tr.x + padX, y: topY !== null ? topY : tr.y - 6 },
      { x: br.x + padX, y: botY !== null ? botY : br.y + 10 },
      { x: bl.x - padX, y: botY !== null ? botY : bl.y + 10 }
    ];
    return _pointInPolygon(px, py, poly);
  }

  const PHYSICS = {
    MAX_PLAYER_SPEED_MPS: 6.0,
    MAX_PLAYER_SPEED_KMH: 21.6,
    MAX_PLAYER_ACCEL_MPS2: 8.5,
    MAX_SHUTTLE_SPEED_KMH: 340,
    MAX_MIDAIR_ACCEL_RATIO: 1.03
  };

  const PLAYER_COLORS = {
    A: '#38bdf8',
    B: '#f59e0b',
    A1: '#38bdf8',
    A2: '#34d399',
    B1: '#a78bfa',
    B2: '#f59e0b'
  };

  /**
   * Extracts a compact jersey + shorts color signature from an ImageData inside bbox.
   */
  function extractColorSignature(imageData, bbox) {
    if (!imageData || !bbox || bbox.w < 4 || bbox.h < 8) return null;
    const w = imageData.width;
    const h = imageData.height;
    const data = imageData.data;

    const x0 = Math.max(0, Math.floor(bbox.x + bbox.w * 0.2));
    const x1 = Math.min(w - 1, Math.ceil(bbox.x + bbox.w * 0.8));
    const torsoY0 = Math.max(0, Math.floor(bbox.y + bbox.h * 0.16));
    const torsoY1 = Math.min(h - 1, Math.ceil(bbox.y + bbox.h * 0.58));
    const legY0 = Math.max(0, Math.floor(bbox.y + bbox.h * 0.58));
    const legY1 = Math.min(h - 1, Math.ceil(bbox.y + bbox.h * 0.90));

    // 8-bin coarse RGB (2x2x2) for torso + 8-bin for legs = 16 bins
    const hist = new Float32Array(16);
    let tr = 0, tg = 0, tb = 0, tCount = 0;
    let lCount = 0;

    for (let y = torsoY0; y <= torsoY1; y += 2) {
      for (let x = x0; x <= x1; x += 2) {
        const idx = (y * w + x) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        tr += r;
        tg += g;
        tb += b;
        tCount++;
        const bin = ((r >> 7) << 2) | ((g >> 7) << 1) | (b >> 7);
        hist[bin] += 1;
      }
    }

    for (let y = legY0; y <= legY1; y += 2) {
      for (let x = x0; x <= x1; x += 2) {
        const idx = (y * w + x) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        lCount++;
        const bin = 8 + (((r >> 7) << 2) | ((g >> 7) << 1) | (b >> 7));
        hist[bin] += 1;
      }
    }

    if (tCount > 0) {
      for (let i = 0; i < 8; i++) hist[i] /= tCount;
    }
    if (lCount > 0) {
      for (let i = 8; i < 16; i++) hist[i] /= lCount;
    }

    return {
      torsoRgb: tCount > 0 ? [tr / tCount, tg / tCount, tb / tCount] : [128, 128, 128],
      hist: Array.from(hist)
    };
  }

  function signatureSimilarity(sigA, sigB) {
    if (!sigA || !sigB) return 0.5;
    const dr = sigA.torsoRgb[0] - sigB.torsoRgb[0];
    const dg = sigA.torsoRgb[1] - sigB.torsoRgb[1];
    const db = sigA.torsoRgb[2] - sigB.torsoRgb[2];
    const colorDist = Math.hypot(dr, dg, db) / 441.67; // 0..1
    const colorSim = Math.max(0, 1 - colorDist);

    let histIntersect = 0;
    for (let i = 0; i < 16; i++) {
      histIntersect += Math.min(sigA.hist[i] || 0, sigB.hist[i] || 0);
    }
    // histIntersect max is 2.0 (1.0 torso + 1.0 legs)
    const histSim = Math.min(1, histIntersect / 2.0);
    return colorSim * 0.6 + histSim * 0.4;
  }

  /**
   * Tracks player movement, distance, speed, footsteps, hits, lock state, and heatmap.
   */
  class PlayerTracker {
    constructor(id, label, team, options = {}) {
      this.id = id;
      this.label = label;
      this.team = team;
      this.color = options.color || PLAYER_COLORS[id] || '#38bdf8';
      this.strideLengthM = options.strideLengthM || 0.62;
      this.deadbandM = options.deadbandM || 0.075;
      this.locked = false;
      this.confirmed = false;
      this.lockedSignature = null;
      this.lockedInitialPos = null;
      this.snapshotUrl = null;
      this.reset();
    }

    reset(keepLock = false) {
      this.pos = keepLock && this.lockedInitialPos ? { ...this.lockedInitialPos } : null;
      this.rawBbox = null;
      this.totalDistanceM = 0;
      this.stepAccumulatorM = 0;
      this.steps = 0;
      this.hits = 0;
      this.currentSpeedMps = 0;
      this.topSpeedMps = 0;
      this.currentSpeedKmh = 0;
      this.maxSpeedKmh = 0;
      this._speedWindow = [];
      this.lastUpdateMs = 0;
      this.lastStepTimeMs = 0;
      this.lastFootBobSign = 0;
      this.prevFootY = null;
      this.heatmap = [];
      this._lastHeatMs = 0;
      this.aiDetected = false;
      this.aiBodyHeightPx = 0;
      if (!keepLock) {
        this.locked = false;
        this.confirmed = false;
        this.lockedSignature = null;
        this.lockedInitialPos = null;
        this.snapshotUrl = null;
      }
    }

    lock(courtPos, bbox, signature, timestampMs, snapshotUrl = null) {
      this.locked = true;
      this.confirmed = true;
      this.lockedInitialPos = { x: courtPos.x, y: courtPos.y };
      this.lockedSignature = signature || null;
      this.snapshotUrl = snapshotUrl || this.snapshotUrl;
      this.pos = { x: courtPos.x, y: courtPos.y };
      this.rawBbox = bbox ? { ...bbox } : null;
      this.footPx = bbox ? { x: bbox.x + bbox.w * 0.5, y: bbox.y + bbox.h } : null;
      this.lastUpdateMs = timestampMs || 0;
      this.prevFootY = bbox ? bbox.y + bbox.h : null;
    }

    unlock() {
      this.locked = false;
      this.confirmed = false;
      this.lockedSignature = null;
      this.lockedInitialPos = null;
      this.snapshotUrl = null;
      this.footPx = null;
    }

    update(courtPos, bbox, timestampMs, isAi = false, explicitFootPx = null) {
      if (!courtPos || Number.isNaN(courtPos.x) || Number.isNaN(courtPos.y)) return;

      if (this.pos) {
        const checkDt = Math.max((timestampMs - this.lastUpdateMs) / 1000, 0.012);
        const checkDist = Math.hypot(courtPos.x - this.pos.x, courtPos.y - this.pos.y);
        // Guard against non-AI CV outlier jumps AND avoid instantaneous multi-meter AI teleports on 1 glitch frame BEFORE mutating bbox/footPx!
        if (!isAi && checkDist > 1.35 && checkDt < 0.32) return;
        if (isAi && checkDist > 1.8) {
          this._pendingAiSnap = (this._pendingAiSnap || 0) + 1;
          if (this._pendingAiSnap < 2 && checkDt < 0.55) return;
          this._pendingAiSnap = 0;
        }
      }

      if (isAi) this.lastAiTimeMs = timestampMs;
      this.aiDetected = isAi;
      let targetFootPx = explicitFootPx || (bbox ? { x: bbox.x + bbox.w * 0.5, y: bbox.y + bbox.h } : null);
      let effectiveBbox = bbox ? { ...bbox } : null;
      if (isAi && effectiveBbox && targetFootPx) {
        const aiH = Math.max(effectiveBbox.h, targetFootPx.y - effectiveBbox.y);
        if (aiH >= 18) this.aiBodyHeightPx = aiH;
        effectiveBbox.h = aiH;
      } else if (!isAi && effectiveBbox && targetFootPx && this.aiBodyHeightPx >= 24 && effectiveBbox.h < this.aiBodyHeightPx * 0.80) {
        // Clipped CV blob (e.g. white skirt/shorts stops above dark court shoes): keep box & ring anchored down to shoes!
        const prevFootY = this.footPx ? this.footPx.y : targetFootPx.y;
        const expectedTopY = prevFootY - this.aiBodyHeightPx;
        if (Math.abs(effectiveBbox.y - expectedTopY) < this.aiBodyHeightPx * 0.35) {
          targetFootPx = { x: targetFootPx.x, y: effectiveBbox.y + this.aiBodyHeightPx * 0.96 };
          effectiveBbox.h = Math.max(effectiveBbox.h, targetFootPx.y - effectiveBbox.y);
        }
      }
      this.rawBbox = effectiveBbox;
      if (targetFootPx) {
        this.footPx = this.footPx
          ? { x: this.footPx.x * 0.25 + targetFootPx.x * 0.75, y: this.footPx.y * 0.25 + targetFootPx.y * 0.75 }
          : { ...targetFootPx };
      }

      if (!this.pos) {
        this.pos = { x: courtPos.x, y: courtPos.y };
        this.lastUpdateMs = timestampMs;
        this.prevFootY = effectiveBbox ? effectiveBbox.y + effectiveBbox.h : null;
        return;
      }

      const dt = Math.max((timestampMs - this.lastUpdateMs) / 1000, 0.012);
      if (dt > 0.65) {
        this.pos = { x: courtPos.x, y: courtPos.y };
        this.lastUpdateMs = timestampMs;
        this.currentSpeedMps = 0;
        this.currentSpeedKmh = 0;
        return;
      }
      this.lastUpdateMs = timestampMs;

      const rawDx = courtPos.x - this.pos.x;
      const rawDy = courtPos.y - this.pos.y;
      const rawDist = Math.hypot(rawDx, rawDy);

      if (isAi && rawDist > 1.8) {
        this.pos = { x: courtPos.x, y: courtPos.y };
        this.footPx = targetFootPx ? { ...targetFootPx } : this.footPx;
        return;
      }
      this._pendingAiSnap = 0;

      const alpha = isAi ? 0.56 : 0.44;
      let stepDx = alpha * rawDx;
      let stepDy = alpha * rawDy;
      let dist = Math.hypot(stepDx, stepDy);
      const maxPhysDist = PHYSICS.MAX_PLAYER_SPEED_MPS * dt * 1.15;
      if (dist > maxPhysDist && dist > 0) {
        const s = maxPhysDist / dist;
        stepDx *= s;
        stepDy *= s;
        dist = maxPhysDist;
      }

      const nx = this.pos.x + stepDx;
      const ny = this.pos.y + stepDy;
      this.pos = { x: nx, y: ny };

      if (dist > this.deadbandM) {
        this.totalDistanceM += dist;
        this.stepAccumulatorM += dist;

        const rawMps = dist / dt;
        const maxNextMps = this.currentSpeedMps + PHYSICS.MAX_PLAYER_ACCEL_MPS2 * dt;
        const physMps = Math.min(rawMps, maxNextMps, PHYSICS.MAX_PLAYER_SPEED_MPS);

        this._speedWindow.push(physMps);
        if (this._speedWindow.length > 4) this._speedWindow.shift();
        const avgMps = this._speedWindow.reduce((a, b) => a + b, 0) / this._speedWindow.length;

        this.currentSpeedMps = this.currentSpeedMps * 0.45 + avgMps * 0.55;
        if (this.currentSpeedMps > this.topSpeedMps) {
          this.topSpeedMps = this.currentSpeedMps;
        }
        this.currentSpeedKmh = this.currentSpeedMps * 3.6;
        this.maxSpeedKmh = this.topSpeedMps * 3.6;

        while (this.stepAccumulatorM >= this.strideLengthM) {
          this.stepAccumulatorM -= this.strideLengthM;
          if (timestampMs - (this.lastStepTimeMs || 0) >= 150) {
            this.steps += 1;
            this.lastStepTimeMs = timestampMs;
          }
        }
      } else {
        this.currentSpeedMps *= 0.8;
        if (this.currentSpeedMps < 0.08) this.currentSpeedMps = 0;
        this.currentSpeedKmh = this.currentSpeedMps * 3.6;
      }

      if (bbox) {
        const footY = bbox.y + bbox.h;
        if (this.prevFootY !== null) {
          const dyPx = footY - this.prevFootY;
          if (Math.abs(dyPx) > 2.0) {
            const sign = dyPx > 0 ? 1 : -1;
            if (this.lastFootBobSign !== 0 && sign !== this.lastFootBobSign && this.currentSpeedMps > 0.9) {
              this.stepAccumulatorM += this.strideLengthM * 0.22;
              if (this.stepAccumulatorM >= this.strideLengthM) {
                this.stepAccumulatorM -= this.strideLengthM;
                if (timestampMs - (this.lastStepTimeMs || 0) >= 150) {
                  this.steps += 1;
                  this.lastStepTimeMs = timestampMs;
                }
              }
            }
            this.lastFootBobSign = sign;
          }
        }
        this.prevFootY = footY;
      }

      if (timestampMs - this._lastHeatMs >= 160) {
        this._lastHeatMs = timestampMs;
        this.heatmap.push({ x: nx, y: ny });
        if (this.heatmap.length > 450) {
          this.heatmap.shift();
        }
      }
    }
  }

  /**
   * 2D Alpha-Beta / Kalman Tracker with gravity prediction for shuttlecock trajectory.
   * Bridges short sky/white-background occlusions smoothly without dropping speed to zero.
   */
  class ShuttleKalmanFilter {
    constructor() {
      this.reset();
    }

    reset() {
      this.initialized = false;
      this.x = 0;
      this.y = 0;
      this.vx = 0;
      this.vy = 0;
      this.lastTimeMs = 0;
      this.missedFrames = 0;
    }

    predict(dtSec) {
      if (!this.initialized) return null;
      const gPx = 220; // gentle downward screen-space gravity pull
      const px = this.x + this.vx * dtSec;
      const py = this.y + this.vy * dtSec + 0.5 * gPx * dtSec * dtSec;
      return { x: px, y: py };
    }

    stepMissing(timestampMs) {
      if (!this.initialized) return null;
      const dt = Math.max((timestampMs - this.lastTimeMs) / 1000, 0.008);
      if (dt > 0.25 || this.missedFrames >= 4) {
        return null;
      }
      this.missedFrames += 1;
      const gPx = 220;
      this.x += this.vx * dt;
      this.y += this.vy * dt + 0.5 * gPx * dt * dt;
      this.vy = (this.vy + gPx * dt) * 0.94;
      this.vx *= 0.94;
      this.lastTimeMs = timestampMs;
      return { x: this.x, y: this.y, predicted: true };
    }

    update(obsX, obsY, timestampMs) {
      if (!this.initialized || timestampMs - this.lastTimeMs > 380) {
        this.initialized = true;
        this.x = obsX;
        this.y = obsY;
        this.vx = 0;
        this.vy = 0;
        this.lastTimeMs = timestampMs;
        this.missedFrames = 0;
        return { x: this.x, y: this.y, vx: 0, vy: 0 };
      }

      const dt = Math.max((timestampMs - this.lastTimeMs) / 1000, 0.012);
      const pred = this.predict(dt);
      const rx = obsX - pred.x;
      const ry = obsY - pred.y;

      // Adaptive gain: fast snap on sharp smash reversals, smooth on steady flight
      const residual = Math.hypot(rx, ry);
      const alpha = residual > 35 ? 0.85 : 0.72;
      const beta = residual > 35 ? 0.68 : 0.52;

      this.x = pred.x + alpha * rx;
      this.y = pred.y + alpha * ry;
      this.vx = this.vx + (beta * rx) / dt;
      this.vy = this.vy + (beta * ry) / dt;
      this.lastTimeMs = timestampMs;
      this.missedFrames = 0;

      return { x: this.x, y: this.y, vx: this.vx, vy: this.vy };
    }
  }

  class BadmintonCVEngine {
    constructor(options = {}) {
      this.analysisWidth = options.analysisWidth || 640;
      this.analysisHeight = options.analysisHeight || 360;

      this.config = {
        motionThreshold: 22,
        brightnessThreshold: 145, // handles real motion-blurred shuttles on .mp4 & live video
        shuttleColorMode: 'white', // 'white' | 'yellow' | 'auto'
        smashThresholdKmh: 135,
        flightScale: 0.78,
        landingPauseMs: 220,
        landingCooldownMs: 1600,
        strideLengthM: 0.62,
        autoScoreEnabled: false
      };

      this.transform = null;
      this.mode = 'singles';
      this.customNames = {};

      this._prevFrame = null;
      this._prevLum = null;
      this._prevLum2 = null;
      this._bgFrame = null;
      this._bgLum = null;
      this._staticBrightFrames = null;
      this._scanRefFrame = null;
      this._lastImageData = null;
      this._aiPoses = null;
      this._aiPoseTimestamp = 0;
      this.latestCandidates = [];
      this.kalman = new ShuttleKalmanFilter();
      this._trackNetPending = []; // queued AI TrackNetV3 detections

      this.players = this._createPlayers('singles');
      this.resetTracking();
    }

    _createPlayers(mode) {
      if (mode === 'doubles') {
        return {
          A1: new PlayerTracker('A1', this.customNames.A1 || 'A1', 'A', { strideLengthM: this.config.strideLengthM }),
          A2: new PlayerTracker('A2', this.customNames.A2 || 'A2', 'A', { strideLengthM: this.config.strideLengthM }),
          B1: new PlayerTracker('B1', this.customNames.B1 || 'B1', 'B', { strideLengthM: this.config.strideLengthM }),
          B2: new PlayerTracker('B2', this.customNames.B2 || 'B2', 'B', { strideLengthM: this.config.strideLengthM })
        };
      }
      return {
        A: new PlayerTracker('A', this.customNames.A || 'VĐV A', 'A', { strideLengthM: this.config.strideLengthM }),
        B: new PlayerTracker('B', this.customNames.B || 'VĐV B', 'B', { strideLengthM: this.config.strideLengthM })
      };
    }

    setPlayerName(id, name) {
      const clean = String(name || '').trim().slice(0, 14);
      if (!clean) return;
      this.customNames[id] = clean;
      if (this.players[id]) {
        this.players[id].label = clean;
      }
    }

    setMode(mode) {
      const next = mode === 'doubles' ? 'doubles' : 'singles';
      if (this.mode !== next) {
        this.mode = next;
        this.players = this._createPlayers(next);
      }
    }

    setConfig(partial) {
      Object.assign(this.config, partial);
      if (partial.strideLengthM) {
        Object.values(this.players).forEach((p) => {
          p.strideLengthM = partial.strideLengthM;
        });
      }
    }

    setCourtTransform(transform) {
      this.transform = transform;
    }

    setAIPoses(poses, timestampMs) {
      this._aiPoses = poses;
      this._aiPoseTimestamp = timestampMs;
      this._aiPoseWallMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      this._aiPoseApplied = false;
    }

    resetBackground() {
      this._bgFrame = null;
      this._bgLum = null;
      this._prevFrame = null;
      this._staticBrightFrames = null;
      this._sPrevLum = null;
      this._sPrevLum2 = null;
      this._sBgLum = null;
      this._sShuttleGrid = null;
      this._sStaticBrightFrames = null;
      this._mhtHypotheses = [];
    }

    /**
     * Manual tap-to-focus helper: seeds Kalman & predictedPos directly on the shuttlecock at (px, py)
     * and calibrates local luminance threshold so the tracker locks right onto it.
     */
    focusShuttleAtPixel(px, py, timestampMs = 0) {
      const t = timestampMs || this._lastFrameMs || 0;
      this.predictedPos = { x: px, y: py };
      this._rawShuttleCandidatePos = null;
      this._prevRawDir = null;
      this._prevStepPx = 0;
      this._coherentShuttleFrames = 2; // faster lock right near tapped location
      this._lastShuttleSeenMs = t;
      this._mhtHypotheses = [
        { pts: [{ px, py, t }], vx: 0, vy: 0, lastT: t, misses: 0, totalScore: 50 }
      ];
      if (this.kalman) {
        this.kalman.reset();
        this.kalman.update(px, py, t);
      }

      if (this._lastImageData && this._lastImageData.data) {
        const w = this._lastImageData.width;
        const h = this._lastImageData.height;
        const d = this._lastImageData.data;
        let peakLum = 0;
        const x0 = Math.max(0, Math.round(px) - 5);
        const x1 = Math.min(w - 1, Math.round(px) + 5);
        const y0 = Math.max(0, Math.round(py) - 5);
        const y1 = Math.min(h - 1, Math.round(py) + 5);
        for (let yy = y0; yy <= y1; yy++) {
          for (let xx = x0; xx <= x1; xx++) {
            const idx = (yy * w + xx) * 4;
            const lum = 0.299 * d[idx] + 0.587 * d[idx + 1] + 0.114 * d[idx + 2];
            if (lum > peakLum) peakLum = lum;
          }
        }
        if (peakLum >= 120) {
          this.config.brightnessThreshold = Math.max(120, Math.min(210, Math.round(peakLum * 0.72)));
        }
      }
    }

    /**
     * Captures an empty-box reference frame right before a real player steps in front of the camera.
     */
    captureScanReference() {
      if (this._lastImageData && this._lastImageData.data) {
        this._scanRefFrame = new Uint8ClampedArray(this._lastImageData.data);
      }
    }

    clearScanReference() {
      this._scanRefFrame = null;
    }

    detectPersonInScanBox(scanBox) {
      if (!this._lastImageData || !this._scanRefFrame || !this.transform) return null;
      const w = this._lastImageData.width;
      const h = this._lastImageData.height;
      const data = this._lastImageData.data;
      const ref = this._scanRefFrame;
      if (ref.length !== data.length) return null;

      const x0 = Math.max(0, Math.floor(scanBox.x));
      const x1 = Math.min(w - 1, Math.ceil(scanBox.x + scanBox.w));
      const y0 = Math.max(0, Math.floor(scanBox.y));
      const y1 = Math.min(h - 1, Math.ceil(scanBox.y + scanBox.h));

      let minX = w, maxX = -1, minY = h, maxY = -1, hits = 0;
      for (let y = y0; y <= y1; y += 2) {
        const rowOff = y * w * 4;
        for (let x = x0; x <= x1; x += 2) {
          const idx = rowOff + x * 4;
          const diff =
            Math.abs(data[idx] - ref[idx]) +
            Math.abs(data[idx + 1] - ref[idx + 1]) +
            Math.abs(data[idx + 2] - ref[idx + 2]);
          if (diff > 65) {
            hits++;
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }

      if (hits < 45 || maxX <= minX || maxY <= minY) return null;
      const bbox = { x: minX, y: minY, w: maxX - minX + 2, h: maxY - minY + 2 };
      const cand = {
        bbox,
        courtPos: this.transform.toMeters(bbox.x + bbox.w * 0.5, bbox.y + bbox.h),
        area: bbox.w * bbox.h,
        signature: extractColorSignature(this._lastImageData, bbox),
        isAi: false
      };
      return this.isValidHumanCandidate(cand) ? cand : null;
    }

    /**
     * Validates that a full body from head to foot is standing cleanly inside scanBox.
     * When requireAiPose=true and fullBodyFn is provided, rejects noisy silhouette blobs.
     * Returns { valid, candidate, reason }.
     */
    validateFullBodyInScanBox(scanBox, fullBodyFn = null, requireAiPose = true) {
      // 1. Check AI MoveNet poses (head, shoulders, arms, hips, knees, ankles)
      const poseAge = performance.now() - (this._aiPoseWallMs || this._aiPoseTimestamp || 0);
      if (this._aiPoses && this._aiPoses.length > 0 && poseAge < 1500) {
        let bestPose = null;
        let bestScore = -1;
        for (const p of this._aiPoses) {
          let insideCount = 0;
          for (const kp of p.keypoints || []) {
            if ((kp.score || 0) >= 0.16 && kp.x >= scanBox.x - 16 && kp.x <= scanBox.x + scanBox.w + 16 && kp.y >= scanBox.y - 16 && kp.y <= scanBox.y + scanBox.h + 16) {
              insideCount++;
            }
          }
          const cx = p.bbox.x + p.bbox.w * 0.5;
          const cy = p.bbox.y + p.bbox.h * 0.5;
          const centerInside =
            cx >= scanBox.x - 24 &&
            cx <= scanBox.x + scanBox.w + 24 &&
            cy >= scanBox.y - 24 &&
            cy <= scanBox.y + scanBox.h + 24;
          if (centerInside || insideCount >= 2) {
            const area = p.bbox.w * p.bbox.h;
            const rank = insideCount * 1000 + area;
            if (rank > bestScore) {
              bestScore = rank;
              bestPose = p;
            }
          }
        }
        if (bestPose && fullBodyFn && bestPose.keypoints) {
          const check = fullBodyFn(bestPose.keypoints, scanBox);
          if (!check.valid) {
            return {
              valid: false,
              candidate: null,
              reason: check.reason,
              partCount: check.partCount || 0,
              partPercent: check.partPercent || 0,
              detectedParts: check.detectedParts || [],
              missingParts: check.missingParts || []
            };
          }
          const cand = {
            bbox: bestPose.bbox,
            courtPos: this.transform
              ? this.transform.toMeters(bestPose.footPx.x, bestPose.footPx.y)
              : { x: 3.05, y: 10 },
            keypoints: bestPose.keypoints,
            area: bestPose.bbox.w * bestPose.bbox.h,
            signature: this._lastImageData ? extractColorSignature(this._lastImageData, bestPose.bbox) : null,
            isAi: true
          };
          return {
            valid: true,
            candidate: cand,
            reason: check.reason,
            partCount: check.partCount || 6,
            partPercent: 100,
            detectedParts: check.detectedParts || [],
            missingParts: []
          };
        }
      }

      if (requireAiPose && fullBodyFn) {
        return {
          valid: false,
          candidate: null,
          partCount: 0,
          partPercent: 0,
          detectedParts: [],
          missingParts: ['all'],
          reason: 'Chưa thấy người trong khung (0%) — Đưa người vào giữa khung nét đứt!'
        };
      }

      // 2. Fallback: silhouette full-body check inside scanBox (when AI pose is disabled/explicitly allowed)
      const cand = this.detectPersonInScanBox(scanBox);
      if (!cand) {
        return {
          valid: false,
          candidate: null,
          reason: 'Chưa thấy người đứng vào khung quét — Hãy đứng thẳng vào giữa khung hình!'
        };
      }
      const b = cand.bbox;
      const topClear = b.y - scanBox.y;
      const botClear = scanBox.y + scanBox.h - (b.y + b.h);
      const heightRatio = b.h / scanBox.h;
      const aspect = b.h / Math.max(1, b.w);

      if (topClear < 4) {
        return { valid: false, candidate: null, reason: '⚠️ Phần đầu bị chạm/cắt mép trên — Hãy lùi xa camera hơn!' };
      }
      if (botClear < 4) {
        return { valid: false, candidate: null, reason: '⚠️ Bàn chân bị chạm/cắt mép dưới — Hãy lùi xa hơn để thấy cả chân!' };
      }
      if (heightRatio < 0.36 || aspect < 1.25) {
        return { valid: false, candidate: null, reason: '⚠️ Chưa thấy đủ toàn thân từ đầu đến chân trong khung quét!' };
      }
      return { valid: true, candidate: cand, reason: '✅ Đủ toàn thân từ đầu đến chân — Đang quét...' };
    }

    resetTracking(keepLocks = false) {
      this._prevFrame = null;
      this._prevLum = null;
      this._prevLum2 = null;
      this._bgFrame = null;
      this._bgLum = null;
      this._sPrevLum = null;
      this._sPrevLum2 = null;
      this._sBgLum = null;
      this._sShuttleGrid = null;
      this._sStaticBrightFrames = null;
      this._mhtHypotheses = [];
      this.shuttleTrail = [];
      this.shuttlePos = null;
      this._rawShuttleCandidatePos = null;
      this._prevRawDir = null;
      this._prevStepPx = 0;
      this._acqTracklet = [];
      this._coherentShuttleFrames = 0;
      this._consecutiveFastSmashFrames = 0;
      this.predictedPos = null;
      this.shuttleVelPx = { vx: 0, vy: 0 };
      this.shuttleVelM = { vx: 0, vy: 0 };
      this._speedSamples = [];
      this.currentSpeedKmh = 0;
      this.lastShotSpeedKmh = 0;
      this.maxFlightSpeedKmh = 0;
      this.lastSmashKmh = 0;
      this.maxSmashKmh = 0;
      this.smashCount = 0;
      this.lastSmashTimeMs = -Infinity;
      this.lastStrikeTimeMs = -Infinity;
      this.lastLandingTimeMs = -Infinity;
      this.lastHitterSide = null;
      this.lastHitterLabel = null;
      this.lastShotVector = null;
      this._lastShuttleSeenMs = 0;
      this._activeFlightPeakKmh = 0;
      this._lastDownwardCandidate = null;
      this._stationaryFrames = 0;
      this.lastLandingMarker = null;

      this.rallyActive = false;
      this.rallyStartMs = 0;
      this.rallyTimeMs = 0;
      this.rallyShots = 0;
      if (this.kalman) this.kalman.reset();
      this._trackNetPending = [];

      Object.values(this.players).forEach((p) => p.reset(keepLocks));
    }

    isValidHumanCandidate(c) {
      if (!c || !c.bbox) return false;
      const { w, h } = c.bbox;
      if (c.isAi) return h >= 12 && w >= 5;
      // Perspective-aware upright size: far-court players appear small (down to 9px in 384x216)
      if (c.courtPos && c.courtPos.y < 6.7) {
        return h >= 9 && w >= 4 && w * h >= 42 && h / w >= 1.1;
      }
      return h >= 18 && w >= 6 && w * h >= 120 && h / w >= 1.05;
    }

    findBestScanCandidate(playerId, scanBoxAnalysis = null) {
      const player = this.players[playerId];
      if (!player) return null;

      const confirmedOthers = Object.values(this.players).filter(
        (p) => p.id !== playerId && p.confirmed && p.pos
      );
      const isAlreadyClaimed = (c) =>
        confirmedOthers.some((other) => Math.hypot(c.courtPos.x - other.pos.x, c.courtPos.y - other.pos.y) < 0.95);

      // Prefer valid human inside the foreground scan box (when not already claimed by another confirmed player)
      if (scanBoxAnalysis) {
        const inside = this.latestCandidates.filter((c) => {
          if (!this.isValidHumanCandidate(c) || isAlreadyClaimed(c)) return false;
          const cx = c.bbox.x + c.bbox.w * 0.5;
          const cy = c.bbox.y + c.bbox.h * 0.5;
          return (
            cx >= scanBoxAnalysis.x &&
            cx <= scanBoxAnalysis.x + scanBoxAnalysis.w &&
            cy >= scanBoxAnalysis.y &&
            cy <= scanBoxAnalysis.y + scanBoxAnalysis.h
          );
        });
        if (inside.length > 0) {
          inside.sort((a, b) => b.area - a.area);
          return inside[0];
        }
      }

      // Fallback: valid human standing in that player's court half
      const isNear = player.team === 'A';
      const pool = this.latestCandidates.filter(
        (c) =>
          this.isValidHumanCandidate(c) &&
          !isAlreadyClaimed(c) &&
          (isNear ? c.courtPos.y >= 6.4 : c.courtPos.y < 6.7)
      );
      if (pool.length === 0) return null;

      let best = null;
      let bestScore = -Infinity;
      for (const c of pool) {
        let s = c.area;
        if (playerId === 'A1' || playerId === 'B2') {
          if (c.courtPos.x >= 3.05) s += 1500;
        } else if (playerId === 'A2' || playerId === 'B1') {
          if (c.courtPos.x < 3.05) s += 1500;
        }
        if (s > bestScore) {
          bestScore = s;
          best = c;
        }
      }
      return best;
    }

    /**
     * Locks a player ID to a detected candidate or manual tap point (in analysis pixels).
     */
    lockPlayerAtPixel(playerId, analysisPx, analysisPy, timestampMs, snapshotUrl = null) {
      const player = this.players[playerId];
      if (!player || !this.transform) return null;

      let chosen = null;
      let minD = 45;
      for (const c of this.latestCandidates) {
        if (!this.isValidHumanCandidate(c)) continue;
        const cx = c.bbox.x + c.bbox.w * 0.5;
        const cy = c.bbox.y + c.bbox.h * 0.5;
        const d = Math.hypot(cx - analysisPx, cy - analysisPy);
        if (d < minD) {
          minD = d;
          chosen = c;
        }
      }

      if (chosen) {
        const sig = chosen.signature || extractColorSignature(this._lastImageData, chosen.bbox);
        player.lock(chosen.courtPos, chosen.bbox, sig, timestampMs, snapshotUrl);
        return player;
      }

      const fallbackBbox = {
        x: Math.max(0, analysisPx - 18),
        y: Math.max(0, analysisPy - 44),
        w: 36,
        h: 56
      };
      const footCourt = this.transform.toMeters(analysisPx, Math.min(this.analysisHeight - 1, analysisPy + 12));
      const sig = extractColorSignature(this._lastImageData, fallbackBbox);
      player.lock(footCourt, fallbackBbox, sig, timestampMs, snapshotUrl);
      return player;
    }

    lockPlayerFromBestCandidate(playerId, timestampMs, snapshotUrl = null) {
      const best = this.findBestScanCandidate(playerId);
      if (!best) return null;
      const sig = best.signature || extractColorSignature(this._lastImageData, best.bbox);
      this.players[playerId].lock(best.courtPos, best.bbox, sig, timestampMs, snapshotUrl);
      return this.players[playerId];
    }

    confirmScannedCandidate(playerId, candidate, timestampMs, snapshotUrl = null) {
      const player = this.players[playerId];
      if (!player || !candidate) return null;
      const sig = candidate.signature || extractColorSignature(this._lastImageData, candidate.bbox);
      player.lock(candidate.courtPos, candidate.bbox, sig, timestampMs, snapshotUrl);
      return player;
    }

    unlockAllPlayers() {
      Object.values(this.players).forEach((p) => p.unlock());
    }

    areAllPlayersLocked() {
      return Object.values(this.players).every((p) => p.locked && p.confirmed);
    }

    /**
     * Automatically locks unlocked player slots from detected candidates (used for pre-recorded videos).
     */
    autoLockDetectedPlayers(candidates, timestampMs = 0) {
      if (!this.transform || !candidates || candidates.length === 0) {
        return Object.values(this.players).filter((p) => p.locked).length;
      }
      const valid = candidates.filter(
        (c) =>
          this.isValidHumanCandidate(c) &&
          c.courtPos &&
          c.courtPos.x >= -0.25 &&
          c.courtPos.x <= 6.35 &&
          c.courtPos.y >= -0.30 &&
          c.courtPos.y <= 13.70
      );
      if (valid.length === 0) {
        return Object.values(this.players).filter((p) => p.locked).length;
      }

      const lockSide = (slots, sideCands) => {
        if (sideCands.length === 0) return;
        const sortedByX = [...sideCands].sort((a, b) => a.courtPos.x - b.courtPos.x);
        for (const cand of sortedByX) {
          const alreadyOwned = slots.some(
            (s) =>
              s.locked &&
              s.pos &&
              Math.hypot(s.pos.x - cand.courtPos.x, s.pos.y - cand.courtPos.y) < 0.75
          );
          if (alreadyOwned) continue;
          let target = null;
          if (slots.length === 2) {
            target =
              cand.courtPos.x >= 3.05
                ? (!slots[1].locked ? slots[1] : !slots[0].locked ? slots[0] : null)
                : (!slots[0].locked ? slots[0] : !slots[1].locked ? slots[1] : null);
          } else {
            target = !slots[0].locked ? slots[0] : null;
          }
          if (target) {
            const sig = cand.signature || extractColorSignature(this._lastImageData, cand.bbox);
            target.lock(cand.courtPos, cand.bbox, sig, timestampMs, null);
          }
        }
      };

      const nearCands = valid.filter((c) => c.courtPos.y >= 6.75);
      const farCands = this._filterFarCandidates(valid, nearCands, 6.65);

      if (this.mode === 'singles') {
        lockSide([this.players.A], nearCands);
        lockSide([this.players.B], farCands);
      } else {
        lockSide([this.players.A2, this.players.A1], nearCands);
        lockSide([this.players.B1, this.players.B2], farCands);
      }

      return Object.values(this.players).filter((p) => p.locked).length;
    }

    _getNearSilhouettes(nearCands) {
      const boxes = [];
      for (const nc of nearCands) {
        if (!nc.bbox) continue;
        boxes.push({ ...nc.bbox, footY: nc.footPx ? nc.footPx.y : nc.bbox.y + nc.bbox.h });
      }
      for (const pl of Object.values(this.players)) {
        if (pl.team !== 'A') continue;
        if (pl.rawBbox) {
          const footY = pl.footPx ? pl.footPx.y : pl.rawBbox.y + pl.rawBbox.h;
          const fullH = Math.max(pl.rawBbox.h, pl.aiBodyHeightPx || 0);
          boxes.push({
            x: pl.rawBbox.x,
            y: Math.min(pl.rawBbox.y, footY - fullH),
            w: pl.rawBbox.w,
            h: fullH,
            footY
          });
        } else if (pl.footPx && pl.aiBodyHeightPx >= 24) {
          boxes.push({
            x: pl.footPx.x - 16,
            y: pl.footPx.y - pl.aiBodyHeightPx,
            w: 32,
            h: pl.aiBodyHeightPx,
            footY: pl.footPx.y
          });
        }
      }
      return boxes;
    }

    _filterFarCandidates(allCands, nearCands, maxFarY = 6.62) {
      const maxFarBoxH = this.analysisHeight * 0.34;
      const nearSilhouettes = this._getNearSilhouettes(nearCands);
      const nearHeights = [];
      for (const nb of nearSilhouettes) {
        if (nb.h >= 24) nearHeights.push(nb.h);
      }
      const avgNearH = nearHeights.length > 0 ? nearHeights.reduce((s, v) => s + v, 0) / nearHeights.length : 0;
      const farHeightCap = avgNearH > 40 ? Math.min(this.analysisHeight * 0.30, avgNearH * 0.62) : maxFarBoxH;

      return allCands.filter((c) => {
        if (!c.courtPos || c.courtPos.y >= maxFarY) return false;
        if (c.bbox && c.bbox.h > farHeightCap) return false;
        if (c.bbox && c.footPx) {
          const occludedByNear = nearSilhouettes.some((nb) => {
            const strictlyInside =
              nb.h > c.bbox.h * 1.15 &&
              c.footPx.x >= nb.x - 6 &&
              c.footPx.x <= nb.x + nb.w + 6 &&
              c.bbox.y >= nb.y - 10 &&
              c.footPx.y <= nb.y + nb.h + 6;
            if (strictlyInside) return true;
            // Non-AI near-player body column overlap (hip/skirt/torso/raised-arm fragments cannot hijack far Team B slots)
            if (!c.isAi) {
              const padCol = Math.max(8, nb.w * 0.28);
              const sameCol = c.footPx.x >= nb.x - padCol && c.footPx.x <= nb.x + nb.w + padCol;
              const inBodyOrNetZone =
                c.bbox.y >= nb.y - 24 &&
                c.footPx.y >= nb.y - 6 &&
                c.footPx.y <= nb.footY + 8;
              if (sameCol && inBodyOrNetZone) return true;
            }
            return false;
          });
          if (occludedByNear) return false;
        }
        return true;
      });
    }

    processFrame(imageData, timestampMs, shuttleImageData = null) {
      const w = imageData.width;
      const h = imageData.height;
      const data = imageData.data;
      const events = [];
      this._lastImageData = imageData;
      this._lastFrameMs = timestampMs;

      if (this.rallyActive) {
        this.rallyTimeMs = Math.max(0, timestampMs - this.rallyStartMs);
      }

      const sImg =
        shuttleImageData && shuttleImageData.data && shuttleImageData.width >= w
          ? shuttleImageData
          : null;
      const sw = sImg ? sImg.width : w;
      const sh = sImg ? sImg.height : h;
      const sData = sImg ? sImg.data : data;
      const sScaleX = sw / w;
      const sScaleY = sh / h;

      if (!this._prevFrame || this._prevFrame.length !== data.length) {
        this._prevFrame = new Uint8ClampedArray(data);
        this._bgFrame = new Float32Array(data.length);
        this._bgLum = new Float32Array(w * h);
        this._prevLum = new Uint8Array(w * h);
        this._prevLum2 = new Uint8Array(w * h);
        for (let i = 0; i < data.length; i++) {
          this._bgFrame[i] = data[i];
        }
        for (let p = 0, q = 0; p < data.length; p += 4, q++) {
          const lum = (0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]) | 0;
          this._prevLum[q] = lum;
          this._prevLum2[q] = lum;
          this._bgLum[q] = lum;
        }
        this._sBgLum = new Float32Array(sw * sh);
        this._sPrevLum = new Uint8Array(sw * sh);
        this._sPrevLum2 = new Uint8Array(sw * sh);
        for (let p = 0, q = 0; p < sData.length; p += 4, q++) {
          const lum = (0.299 * sData[p] + 0.587 * sData[p + 1] + 0.114 * sData[p + 2]) | 0;
          this._sPrevLum[q] = lum;
          this._sPrevLum2[q] = lum;
          this._sBgLum[q] = lum;
        }
        return { shuttle: null, trail: [], players: this.getPlayerSummaries(), candidates: [], events };
      }

      const prev = this._prevFrame;
      const bg = this._bgFrame;
      const bgLum = this._bgLum;
      const prevLum = this._prevLum;
      const prevLum2 = this._prevLum2;

      // Player foreground grid (6x6)
      const cellSize = 6;
      const cols = Math.ceil(w / cellSize);
      const rows = Math.ceil(h / cellSize);
      // High-resolution shuttle grid (4x4 at 416p, 5x5 at 720p) for crisp distant shuttle separation
      const sCell = sw > 520 ? 5 : 4;
      const sCols = Math.ceil(sw / sCell);
      const sRows = Math.ceil(sh / sCell);

      if (!this._fgGrid || this._fgGrid.length !== cols * rows) {
        this._fgGrid = new Uint8Array(cols * rows);
      } else {
        this._fgGrid.fill(0);
      }
      if (!this._sShuttleGrid || this._sShuttleGrid.length !== sCols * sRows) {
        this._sShuttleGrid = new Uint8Array(sCols * sRows);
      } else {
        this._sShuttleGrid.fill(0);
      }
      this._shuttleGrid = this._sShuttleGrid;
      if (!this._sStaticBrightFrames || this._sStaticBrightFrames.length !== sCols * sRows) {
        this._sStaticBrightFrames = new Uint8Array(sCols * sRows);
      }

      const motionThresh = this.config.motionThreshold;
      const brightThresh = this.config.brightnessThreshold;
      const whiteLumFloor = Math.max(105, brightThresh - 36);
      const staticHighLum = brightThresh + 14;
      const staticLowLum = brightThresh - 10;

      // Pre-flatten player bboxes once per frame so Pass 1 & Pass 2 have ZERO Object.values() / GC allocations inside pixel loops!
      const pBoxes = [];
      const addBox = (b) => {
        if (b) pBoxes.push(b.x - 4, b.y - 4, b.x + b.w + 4, b.y + b.h + 4);
      };
      for (const k in this.players) {
        const p = this.players[k];
        if (p && p.rawBbox) addBox(p.rawBbox);
      }
      if (this.latestCandidates) {
        for (let i = 0; i < this.latestCandidates.length; i++) addBox(this.latestCandidates[i].bbox);
      }
      if (this._aiPoses) {
        for (let i = 0; i < this._aiPoses.length; i++) addBox(this._aiPoses[i].bbox);
      }
      const pBoxLen = pBoxes.length;

      // Pass 1: Player foreground motion (step 2)
      let fgHits = 0;
      let fgSamples = 0;
      for (let y = 0; y < h; y += 2) {
        const cy = (y / cellSize) | 0;
        const rowOffset = y * w * 4;
        for (let x = 0; x < w; x += 2) {
          fgSamples++;
          const idx = rowOffset + x * 4;
          const r = data[idx];
          const g = data[idx + 1];
          const b = data[idx + 2];

          const bgDiff = Math.abs(r - bg[idx]) + Math.abs(g - bg[idx + 1]) + Math.abs(b - bg[idx + 2]);
          const cellIdx = cy * cols + ((x / cellSize) | 0);

          if (bgDiff > motionThresh * 1.65) {
            this._fgGrid[cellIdx] += 1;
            fgHits++;
          } else {
            let insideP = false;
            for (let bi = 0; bi < pBoxLen; bi += 4) {
              if (x >= pBoxes[bi] && y >= pBoxes[bi + 1] && x <= pBoxes[bi + 2] && y <= pBoxes[bi + 3]) {
                insideP = true;
                break;
              }
            }
            if (!insideP) {
              bg[idx] += 0.015 * (r - bg[idx]);
              bg[idx + 1] += 0.015 * (g - bg[idx + 1]);
              bg[idx + 2] += 0.015 * (b - bg[idx + 2]);
            }
          }
        }
      }

      // Reject whole-frame auto-exposure flicker or camera shake so stationary rooms don't generate fake speeds/steps
      if (fgSamples > 0 && fgHits / fgSamples > 0.42) {
        for (let i = 0; i < data.length; i++) {
          bg[i] += 0.35 * (data[i] - bg[i]);
        }
        this._prevFrame.set(data);
        for (let p = 0, q = 0; p < data.length; p += 4, q++) {
          const lum = (0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]) | 0;
          prevLum2[q] = lum;
          prevLum[q] = lum;
          bgLum[q] += 0.35 * (lum - bgLum[q]);
        }
        this._sPrevLum = null;
        return {
          shuttle: null,
          trail: this.shuttleTrail,
          players: this.getPlayerSummaries(),
          candidates: this.latestCandidates,
          events
        };
      }

      let sJustInit = false;
      if (!this._sPrevLum || this._sPrevLum.length !== sw * sh) {
        this._sBgLum = new Float32Array(sw * sh);
        this._sPrevLum = new Uint8Array(sw * sh);
        this._sPrevLum2 = new Uint8Array(sw * sh);
        for (let p = 0, q = 0; p < sData.length; p += 4, q++) {
          const lum = (0.299 * sData[p] + 0.587 * sData[p + 1] + 0.114 * sData[p + 2]) | 0;
          this._sPrevLum[q] = lum;
          this._sPrevLum2[q] = lum;
          this._sBgLum[q] = lum;
        }
        sJustInit = true;
      }

      const sBgLum = this._sBgLum;
      const sPrevLum = this._sPrevLum;
      const sPrevLum2 = this._sPrevLum2;

      // Pass 2: Full pixel-resolution (720p court-ROI when available) 3-frame signed shuttle luminance detection strictly inside court airspace polygon
      let roiMinX = 0, roiMaxX = sw - 1, roiMinY = Math.floor(sh * 0.05), roiMaxY = sh - 1;
      let hasCourtAirspace = false;
      let airRowMin = null;
      let airRowMax = null;
      if (this.transform && this.transform.pixelCorners) {
        const scCorners = this.transform.pixelCorners.map((p) => ({ x: p.x * sScaleX, y: p.y * sScaleY }));
        const [tl, tr, br, bl] = scCorners;
        const xs = scCorners.map((p) => p.x);
        const ys = scCorners.map((p) => p.y);
        roiMinX = Math.max(0, Math.floor(Math.min(...xs) - 6 * sScaleX));
        roiMaxX = Math.min(sw - 1, Math.ceil(Math.max(...xs) + 6 * sScaleX));
        const minCourtY = Math.min(...ys);
        // Skip top caption strip & high ceiling rafters, keep full clear arc above far baseline
        roiMinY = Math.max(Math.floor(sh * 0.05), Math.floor(minCourtY - sh * 0.36));
        roiMaxY = Math.min(sh - 1, Math.ceil(Math.max(...ys) + 8 * sScaleY));
        hasCourtAirspace = true;
        // Precompute exact per-row airspace [minX..maxX] span in O(H) instead of calling point-in-polygon per pixel
        airRowMin = new Int16Array(sh);
        airRowMax = new Int16Array(sh);
        const leftTopX = tl.x - 4 * sScaleX;
        const rightTopX = tr.x + 4 * sScaleX;
        const leftBotX = bl.x - 4 * sScaleX;
        const rightBotX = br.x + 4 * sScaleX;
        const topEdgeY = (tl.y + tr.y) * 0.5;
        const botEdgeY = Math.max(1, (bl.y + br.y) * 0.5);
        for (let y = roiMinY; y <= roiMaxY; y++) {
          if (y <= topEdgeY) {
            airRowMin[y] = Math.max(roiMinX, Math.floor(leftTopX));
            airRowMax[y] = Math.min(roiMaxX, Math.ceil(rightTopX));
          } else {
            const tRow = Math.min(1, (y - topEdgeY) / Math.max(1, botEdgeY - topEdgeY));
            airRowMin[y] = Math.max(roiMinX, Math.floor(leftTopX + (leftBotX - leftTopX) * tRow));
            airRowMax[y] = Math.min(roiMaxX, Math.ceil(rightTopX + (rightBotX - rightTopX) * tRow));
          }
        }
      }

      const shuttleMode = this.config.shuttleColorMode || 'white';
      const sBoxes = new Float32Array(pBoxLen);
      for (let bi = 0; bi < pBoxLen; bi += 4) {
        sBoxes[bi] = pBoxes[bi] * sScaleX;
        sBoxes[bi + 1] = pBoxes[bi + 1] * sScaleY;
        sBoxes[bi + 2] = pBoxes[bi + 2] * sScaleX;
        sBoxes[bi + 3] = pBoxes[bi + 3] * sScaleY;
      }
      const sStaticFrames = this._sStaticBrightFrames;
      const sShuttleGrid = this._sShuttleGrid;

      if (!sJustInit) {
        for (let y = roiMinY; y <= roiMaxY; y++) {
          const scy = (y / sCell) | 0;
          const sRowBase = scy * sCols;
          const lumRow = y * sw;
          const pxRow = lumRow * 4;
          const rMinX = hasCourtAirspace ? airRowMin[y] : roiMinX;
          const rMaxX = hasCourtAirspace ? airRowMax[y] : roiMaxX;
          const yEven = (y & 1) === 0;
          for (let x = rMinX; x <= rMaxX; x++) {
            const lIdx = lumRow + x;
            const idx = pxRow + x * 4;
            const r = sData[idx];
            const g = sData[idx + 1];
            const b = sData[idx + 2];
            const lum = (77 * r + 150 * g + 29 * b) >> 8;

            const p1 = sPrevLum[lIdx];
            const p2 = sPrevLum2[lIdx];
            const d1 = lum - p1;
            const d2 = lum - p2;
            const bgL = sBgLum[lIdx];
            const dBg = lum - bgL;

            if (d1 >= 12 && dBg >= 10 && (d2 >= 10 || dBg >= 12)) {
              const maxC = r >= g ? (r >= b ? r : b) : (g >= b ? g : b);
              const minC = r <= g ? (r <= b ? r : b) : (g <= b ? g : b);
              const isWhiteFeather = maxC - minC <= 60 && lum >= whiteLumFloor;
              const isYellowNeon = r > 155 && g > 160 && b < 118;
              const colorMatch =
                shuttleMode === 'white'
                  ? isWhiteFeather
                  : shuttleMode === 'yellow'
                    ? isYellowNeon
                    : isWhiteFeather || isYellowNeon;
              if (colorMatch) {
                const sIdx = sRowBase + ((x / sCell) | 0);
                if (sStaticFrames[sIdx] < 8) {
                  sShuttleGrid[sIdx] += 1;
                }
              }
            } else if (yEven && (x & 1) === 0) {
              // Subsampled 2x2 adaptive court background & static ceiling light mask (4x faster, identical accuracy)
              if (lum >= staticHighLum && d1 > -12 && d1 < 12) {
                const sIdx = sRowBase + ((x / sCell) | 0);
                if (sStaticFrames[sIdx] < 250) sStaticFrames[sIdx] += 2;
              } else if (lum < staticLowLum) {
                const sIdx = sRowBase + ((x / sCell) | 0);
                if (sStaticFrames[sIdx] > 0) sStaticFrames[sIdx] -= 1;
              }
              if (d1 > -9 && d1 < 9) {
                let insideP = false;
                for (let bi = 0; bi < pBoxLen; bi += 4) {
                  if (x >= sBoxes[bi] && y >= sBoxes[bi + 1] && x <= sBoxes[bi + 2] && y <= sBoxes[bi + 3]) {
                    insideP = true;
                    break;
                  }
                }
                if (!insideP) {
                  sBgLum[lIdx] = bgL + 0.05 * (lum - bgL);
                }
              }
            }

            sPrevLum2[lIdx] = p1;
            sPrevLum[lIdx] = lum;
          }
        }
      }

      this._prevFrame.set(data);

      // Always run 0ms-latency live CV player tracking; fuse AI poses ONLY once when freshly received so stale AI frames never freeze real motion!
      const cvCands = this._detectPlayers(cols, rows, cellSize, imageData, timestampMs, false);
      const nowWall = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const hasUnappliedAi =
        !this._aiPoseApplied &&
        this._aiPoses &&
        this._aiPoses.length > 0 &&
        nowWall - (this._aiPoseWallMs || 0) < 420;
      if (hasUnappliedAi) {
        this._aiPoseApplied = true;
        this._mergeAndAssignWithAiPoses(cvCands, this._aiPoses, imageData, timestampMs);
      } else {
        this.latestCandidates = cvCands;
        this._assignCandidatesToSlots(cvCands, timestampMs);
      }

      const rawShuttleCands = sJustInit
        ? []
        : this._extractShuttleCandidates(sData, sw, sh, sCols, sRows, sCell, sScaleX, sScaleY);
      const candidate = this._selectMhtShuttleCandidate(rawShuttleCands, timestampMs, w, h);

      if (candidate) {
        this._updateShuttleState(candidate, timestampMs, events);
      } else {
        this._handleShuttleMissing(timestampMs, events);
      }

      this._lastFrameMs = timestampMs;
      return {
        shuttle: this.shuttlePos,
        trail: this.shuttleTrail,
        shotVector:
          this.lastShotVector && timestampMs <= (this.lastShotVector.untilMs || 0)
            ? this.lastShotVector
            : null,
        players: this.getPlayerSummaries(),
        candidates: this.latestCandidates,
        events
      };
    }

    _mergeAndAssignWithAiPoses(cvCands, poses, imageData, timestampMs) {
      if (!this.transform) return;
      const consumedCv = new Set();
      const aiMerged = [];
      for (const p of poses) {
        const footPx = p.footPx || { x: p.bbox.x + p.bbox.w * 0.5, y: p.bbox.y + p.bbox.h };
        if (this.transform.pixelCorners && !_isInsideCourtPolygon(footPx.x, footPx.y, this.transform.pixelCorners, 4)) {
          continue;
        }
        const courtPos = this.transform.toMeters(footPx.x, footPx.y);
        if (courtPos.x < -0.14 || courtPos.x > 6.24 || courtPos.y < -0.18 || courtPos.y > 13.58) continue;
        // Reject seated/crouched spectators near outer sidelines (low aspect ratio)
        const aspect = p.bbox.h / Math.max(1, p.bbox.w);
        if ((courtPos.x < 0.35 || courtPos.x > 5.75) && aspect < 1.28) continue;

        // Absorb ALL overlapping CV fragments (upper torso, skirt, raised arm) belonging to this skeleton so orphan pieces never hijack far Team B slots!
        let primaryMatch = null;
        let bestOverlapScore = Infinity;
        const aiCx = p.bbox.x + p.bbox.w * 0.5;
        for (let ci = 0; ci < cvCands.length; ci++) {
          if (consumedCv.has(ci)) continue;
          const c = cvCands[ci];
          if (c.isAi) continue;
          const cvCx = c.bbox.x + c.bbox.w * 0.5;
          const dxPx = Math.abs(cvCx - aiCx);
          const vOverlap = Math.min(p.bbox.y + p.bbox.h, c.bbox.y + c.bbox.h) - Math.max(p.bbox.y, c.bbox.y);
          const dMeters = Math.hypot(c.courtPos.x - courtPos.x, c.courtPos.y - courtPos.y);
          const alignedOverlap = dxPx <= Math.max(p.bbox.w, c.bbox.w) * 0.90 && vOverlap >= -10;
          if (alignedOverlap || dMeters < 0.95) {
            consumedCv.add(ci);
            const score = dxPx + Math.max(0, -vOverlap);
            if (score < bestOverlapScore) {
              bestOverlapScore = score;
              primaryMatch = c;
            }
          }
        }

        aiMerged.push({
          courtPos: primaryMatch
            ? {
                x: primaryMatch.courtPos.x * 0.15 + courtPos.x * 0.85,
                y: primaryMatch.courtPos.y * 0.15 + courtPos.y * 0.85
              }
            : courtPos,
          bbox: { ...p.bbox },
          footPx: { ...footPx },
          keypoints: p.keypoints || null,
          area: p.bbox.w * p.bbox.h,
          signature: primaryMatch ? primaryMatch.signature : extractColorSignature(imageData, p.bbox),
          isAi: true
        });
      }
      const leftoverCv = cvCands.filter((_, ci) => !consumedCv.has(ci));
      const merged = [...aiMerged, ...leftoverCv];
      this.latestCandidates = merged;
      this._assignCandidatesToSlots(merged, timestampMs);
    }

    _extractBlobs(grid, cols, rows, minCells, minHitsPerCell) {
      const visited = new Uint8Array(cols * rows);
      const blobs = [];
      const stack = [];

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const idx = r * cols + c;
          if (visited[idx] || grid[idx] < minHitsPerCell) continue;

          visited[idx] = 1;
          stack.push(idx);
          let minC = c, maxC = c, minR = r, maxR = r;
          let count = 0;
          let weightSum = 0;
          let sumC = 0, sumR = 0;

          while (stack.length > 0) {
            const cur = stack.pop();
            const cr = (cur / cols) | 0;
            const cc = cur % cols;
            const w = grid[cur];
            count++;
            weightSum += w;
            sumC += cc * w;
            sumR += cr * w;
            if (cc < minC) minC = cc;
            if (cc > maxC) maxC = cc;
            if (cr < minR) minR = cr;
            if (cr > maxR) maxR = cr;

            for (let dr = -1; dr <= 1; dr++) {
              for (let dc = -1; dc <= 1; dc++) {
                if (dr === 0 && dc === 0) continue;
                const nr = cr + dr;
                const nc = cc + dc;
                if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
                const nIdx = nr * cols + nc;
                if (!visited[nIdx] && grid[nIdx] >= minHitsPerCell) {
                  visited[nIdx] = 1;
                  stack.push(nIdx);
                }
              }
            }
          }

          if (count >= minCells) {
            blobs.push({
              minC, maxC, minR, maxR,
              cells: count,
              weight: weightSum,
              centerC: sumC / weightSum,
              centerR: sumR / weightSum
            });
          }
        }
      }

      return blobs;
    }

    _isEmptyCourtGhost(imageData, bbox) {
      if (!imageData || !bbox) return false;
      const w = imageData.width;
      const h = imageData.height;
      const data = imageData.data;
      const x0 = Math.max(0, Math.floor(bbox.x + bbox.w * 0.15));
      const x1 = Math.min(w - 1, Math.ceil(bbox.x + bbox.w * 0.85));
      const y0 = Math.max(0, Math.floor(bbox.y + bbox.h * 0.15));
      const y1 = Math.min(h - 1, Math.ceil(bbox.y + bbox.h * 0.85));
      let total = 0;
      let greenOrLine = 0;
      let gradSum = 0;
      let gradCount = 0;
      let satSum = 0;
      for (let y = y0; y <= y1; y += 2) {
        for (let x = x0; x <= x1; x += 2) {
          const idx = (y * w + x) * 4;
          const r = data[idx];
          const g = data[idx + 1];
          const b = data[idx + 2];
          total++;
          const isGreen = g >= 50 && g > r * 1.12 && g >= b * 0.9;
          if (isGreen) greenOrLine++;
          satSum += Math.max(r, g, b) - Math.min(r, g, b);
          if (y + 2 <= y1) {
            const idxDown = ((y + 2) * w + x) * 4;
            const lum1 = 0.299 * r + 0.587 * g + 0.114 * b;
            const lum2 = 0.299 * data[idxDown] + 0.587 * data[idxDown + 1] + 0.114 * data[idxDown + 2];
            gradSum += Math.abs(lum1 - lum2);
            gradCount++;
          }
        }
      }
      if (total > 0 && greenOrLine / total >= 0.72) return true;
      // Reject flat monochrome walls/door panels/floor shadows with neither vertical limb edges nor clothing color
      if (total >= 6 && gradCount > 0) {
        const avgGrad = gradSum / gradCount;
        const avgSat = satSum / total;
        if (avgGrad < 3.6 && avgSat < 22) return true;
      }
      return false;
    }

    _detectPlayers(cols, rows, cellSize, imageData, timestampMs, assign = true) {
      if (!this.transform) return [];

      const blobs = this._extractBlobs(this._fgGrid, cols, rows, 2, 2);
      const playerCandidates = [];

      for (const b of blobs) {
        const pxX = b.minC * cellSize;
        const pxY = b.minR * cellSize;
        const pxW = (b.maxC - b.minC + 1) * cellSize;
        const pxH = (b.maxR - b.minR + 1) * cellSize;
        if (pxH < 9 || pxW * pxH < 42) continue;
        // Reject merged multi-body/ceiling/wall doorway blobs (>24% screen width or spanning ceiling rafters)
        if (pxW > imageData.width * 0.24 || (pxY < imageData.height * 0.16 && pxH > imageData.height * 0.62)) {
          continue;
        }

        const bbox = { x: pxX, y: pxY, w: pxW, h: pxH };
        if (this._isEmptyCourtGhost(imageData, bbox)) continue;

        const footPxX = pxX + pxW * 0.5;
        const footPxY = pxY + pxH;
        if (this.transform.pixelCorners && !_isInsideCourtPolygon(footPxX, footPxY, this.transform.pixelCorners, 4)) {
          continue;
        }
        const courtPos = this.transform.toMeters(footPxX, footPxY);

        // Strictly reject players on neighboring courts or spectators outside sidelines/baselines
        if (courtPos.x < -0.14 || courtPos.x > 6.24 || courtPos.y < -0.18 || courtPos.y > 13.58) {
          continue;
        }
        if ((courtPos.x < 0.35 || courtPos.x > 5.75) && pxH / Math.max(1, pxW) < 1.28) {
          continue;
        }
        // Reject tiny near-court shadows/shoes while preserving tiny far-court players
        if (courtPos.y >= 6.7 && (pxH < 18 || pxW * pxH < 120)) {
          continue;
        }
        if (pxH / Math.max(1, pxW) < 1.05) continue;

        playerCandidates.push({
          courtPos,
          bbox,
          footPx: { x: footPxX, y: footPxY },
          area: pxW * pxH,
          signature: extractColorSignature(imageData, bbox),
          isAi: false
        });
      }

      const deduped = this._mergeCloseCandidates(playerCandidates, 0.92);
      if (assign) {
        this.latestCandidates = deduped;
        this._assignCandidatesToSlots(deduped, timestampMs);
      }
      return deduped;
    }

    _mergeCloseCandidates(candidates, minDistM) {
      const sorted = [...candidates].sort((a, b) => b.area - a.area);
      const merged = [];
      for (const c of sorted) {
        const threshold = c.courtPos && c.courtPos.y < 6.7 ? Math.min(minDistM, 0.58) : minDistM;
        const cxC = c.bbox.x + c.bbox.w * 0.5;
        const existing = merged.find((m) => {
          const cxM = m.bbox.x + m.bbox.w * 0.5;
          const dxPx = Math.abs(cxM - cxC);
          // Merge vertically stacked parts of ONE body (shirt/skirt + legs/shoes) by pixel alignment BEFORE far/near classification!
          const vGap = Math.max(c.bbox.y - (m.bbox.y + m.bbox.h), m.bbox.y - (c.bbox.y + c.bbox.h));
          const sameVerticalPerson =
            dxPx <= Math.max(m.bbox.w, c.bbox.w, 18) * 0.90 &&
            vGap <= Math.max(m.bbox.h, c.bbox.h) * 0.45 &&
            Math.abs(m.courtPos.x - c.courtPos.x) < 1.35;
          const vOverlap = Math.min(m.bbox.y + m.bbox.h, c.bbox.y + c.bbox.h) - Math.max(m.bbox.y, c.bbox.y);
          const overlap2D = dxPx <= Math.max(m.bbox.w, c.bbox.w) * 0.72 && vOverlap >= -6;
          return (
            sameVerticalPerson ||
            (overlap2D && Math.hypot(m.courtPos.x - c.courtPos.x, m.courtPos.y - c.courtPos.y) < threshold)
          );
        });
        if (existing) {
          const minX = Math.min(existing.bbox.x, c.bbox.x);
          const minY = Math.min(existing.bbox.y, c.bbox.y);
          const maxX = Math.max(existing.bbox.x + existing.bbox.w, c.bbox.x + c.bbox.w);
          const maxY = Math.max(existing.bbox.y + existing.bbox.h, c.bbox.y + c.bbox.h);
          existing.bbox = { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
          existing.footPx = { x: minX + existing.bbox.w * 0.5, y: maxY };
          existing.area = existing.bbox.w * existing.bbox.h;
          if (this.transform) {
            existing.courtPos = this.transform.toMeters(minX + existing.bbox.w * 0.5, maxY);
          }
        } else {
          merged.push({ ...c, bbox: { ...c.bbox }, courtPos: { ...c.courtPos } });
        }
      }
      return merged;
    }

    _assignCandidatesToSlots(playerCandidates, timestampMs) {
      const sorted = [...playerCandidates].sort((a, b) => b.area - a.area);
      const nearCands = sorted.filter((c) => c.courtPos.y >= 6.70);
      const farCands = this._filterFarCandidates(sorted, nearCands, 6.62);

      // Heal far Team B slots if previously hijacked onto net-line / near-player torso & legs
      const nearBoxes = this._getNearSilhouettes(nearCands);
      for (const pl of Object.values(this.players)) {
        if (pl.team !== 'B' || !pl.pos) continue;
        const staleNonAi = !pl.lastAiTimeMs || timestampMs - pl.lastAiTimeMs > 1200;
        const stuckNearNet = pl.pos.y >= 5.35 && staleNonAi;
        const insideNear =
          pl.footPx &&
          nearBoxes.some((nb) => {
            const padCol = Math.max(8, nb.w * 0.28);
            const inCol = pl.footPx.x >= nb.x - padCol && pl.footPx.x <= nb.x + nb.w + padCol;
            const bHeight = pl.rawBbox ? pl.rawBbox.h : 24;
            const inVert = pl.footPx.y >= nb.y - 8 && pl.footPx.y <= nb.footY + 8;
            return inCol && inVert && (staleNonAi || nb.h > bHeight * 1.15);
          });
        if (stuckNearNet || insideNear) {
          pl.pos = null;
          pl.rawBbox = null;
          pl.footPx = null;
          pl.locked = false;
          pl.confirmed = false;
          pl.lockedSignature = null;
        }
      }

      if (this.mode === 'singles') {
        this._matchSideSlots([this.players.A], nearCands, timestampMs);
        this._matchSideSlots([this.players.B], farCands, timestampMs);
      } else {
        this._matchSideSlots([this.players.A2, this.players.A1], nearCands, timestampMs);
        this._matchSideSlots([this.players.B1, this.players.B2], farCands, timestampMs);
      }
    }

    /**
     * Matches candidates on one half-court to player slots using locked color signature + spatial continuity.
     */
    _matchSideSlots(slots, candidates, timestampMs) {
      if (candidates.length === 0) return;

      const hasLocks = slots.some((s) => s.locked);
      if (!hasLocks && slots.length === 2) {
        // Unlocked fallback: spatial left/right split
        if (candidates.length === 1) {
          const c = candidates[0];
          const target = c.courtPos.x >= 3.05 ? slots[1] : slots[0];
          target.update(c.courtPos, c.bbox, timestampMs, c.isAi, c.footPx || null);
          return;
        }
        const byX = candidates.slice(0, 2).sort((a, b) => a.courtPos.x - b.courtPos.x);
        slots[0].update(byX[0].courtPos, byX[0].bbox, timestampMs, byX[0].isAi, byX[0].footPx || null);
        slots[1].update(byX[1].courtPos, byX[1].bbox, timestampMs, byX[1].isAi, byX[1].footPx || null);
        return;
      }

      if (slots.length === 1) {
        const slot = slots[0];
        let best = candidates[0];
        let bestScore = 1;
        if (slot.locked) {
          bestScore = -Infinity;
          for (const c of candidates) {
            const d = slot.pos ? Math.hypot(c.courtPos.x - slot.pos.x, c.courtPos.y - slot.pos.y) : 0;
            const sim = signatureSimilarity(c.signature, slot.lockedSignature);
            const aiBoost = c.isAi ? 0.16 : 0;
            const score = Math.exp(-d / 2.2) * 0.55 + sim * 0.45 + aiBoost;
            if (score > bestScore) {
              bestScore = score;
              best = c;
            }
          }
          if (bestScore < 0.30) return;
        }
        slot.update(best.courtPos, best.bbox, timestampMs, best.isAi, best.footPx || null);
        return;
      }

      // 2-player locked matching: score every (slot, candidate) pair
      const pairs = [];
      for (let si = 0; si < slots.length; si++) {
        const slot = slots[si];
        const slotStaleAi = !slot.lastAiTimeMs || timestampMs - slot.lastAiTimeMs > 1600;
        for (let ci = 0; ci < candidates.length; ci++) {
          const c = candidates[ci];
          const d = slot.pos ? Math.hypot(c.courtPos.x - slot.pos.x, c.courtPos.y - slot.pos.y) : 3.0;
          // Prevent sudden teleport onto background flicker far from confirmed player unless verified by AI pose
          if (slot.locked && slot.pos && d > 1.95 && !c.isAi) continue;
          const spatialScore = Math.exp(-d / 1.8);
          const colorScore = slot.lockedSignature ? signatureSimilarity(c.signature, slot.lockedSignature) : 0.5;
          const aiReclaim = c.isAi ? (slotStaleAi ? 0.28 : 0.12) : 0;
          const totalScore = spatialScore * 0.55 + colorScore * 0.45 + aiReclaim;
          pairs.push({ si, ci, totalScore });
        }
      }

      pairs.sort((a, b) => b.totalScore - a.totalScore);
      const usedSlots = new Set();
      const usedCands = new Set();
      const assignedCoords = [];
      for (const pair of pairs) {
        if (usedSlots.has(pair.si) || usedCands.has(pair.ci)) continue;
        const slot = slots[pair.si];
        // Require minimal plausibility if locked
        if (slot.locked && pair.totalScore < 0.34) continue;
        const c = candidates[pair.ci];
        // Anti-overlap mutex: prevent two teammate rings from piling onto the same player's shoes
        const tooCloseToAssigned = assignedCoords.some((ac) => {
          const dm = Math.hypot(ac.courtPos.x - c.courtPos.x, ac.courtPos.y - c.courtPos.y);
          const dp = ac.footPx && c.footPx ? Math.hypot(ac.footPx.x - c.footPx.x, ac.footPx.y - c.footPx.y) : Infinity;
          return dm < 0.65 || dp < 22;
        });
        if (tooCloseToAssigned) continue;
        // Also avoid stealing a candidate sitting right under a stationary sibling who already holds that spot recently
        const sibling = slots[1 - pair.si];
        if (
          sibling &&
          sibling.pos &&
          !usedSlots.has(1 - pair.si) &&
          Math.abs(timestampMs - (sibling.lastUpdateMs || 0)) < 700
        ) {
          const dSib = Math.hypot(sibling.pos.x - c.courtPos.x, sibling.pos.y - c.courtPos.y);
          const dSelf = slot.pos ? Math.hypot(slot.pos.x - c.courtPos.x, slot.pos.y - c.courtPos.y) : Infinity;
          if (dSib < 0.55 && dSelf > 1.0) continue;
        }
        usedSlots.add(pair.si);
        usedCands.add(pair.ci);
        assignedCoords.push({ courtPos: c.courtPos, footPx: c.footPx });
        slot.update(c.courtPos, c.bbox, timestampMs, c.isAi, c.footPx || null);
      }
    }

    _isInsideAnyPlayerBbox(px, py) {
      for (const p of Object.values(this.players)) {
        const b = p.rawBbox;
        if (!b) continue;
        if (px >= b.x - 4 && px <= b.x + b.w + 4 && py >= b.y - 4 && py <= b.y + b.h + 4) {
          return true;
        }
      }
      return false;
    }

    _isInsidePlayerBody(px, py) {
      // Unconditionally exclude torso, lower legs, skirts/shorts, white socks & shoes while allowing overhead launches above shoulders
      const isConfirmed = this._coherentShuttleFrames >= 3;
      const topPadRatio = isConfirmed ? 0.34 : 0.24;
      const padX = isConfirmed ? 8 : 6;
      const padBot = 16;
      const boxHits = (b) =>
        b &&
        px >= b.x - padX &&
        px <= b.x + b.w + padX &&
        py >= b.y + b.h * topPadRatio &&
        py <= b.y + b.h + padBot;

      for (const p of Object.values(this.players)) {
        if (boxHits(p.rawBbox)) return true;
        if (p.footPx && Math.abs(px - p.footPx.x) <= 22 && py >= p.footPx.y - 40 && py <= p.footPx.y + 16) {
          return true;
        }
      }
      for (const c of this.latestCandidates || []) {
        if (boxHits(c.bbox)) return true;
        if (c.footPx && Math.abs(px - c.footPx.x) <= 22 && py >= c.footPx.y - 36 && py <= c.footPx.y + 16) {
          return true;
        }
      }
      for (const ap of this._aiPoses || []) {
        if (boxHits(ap.bbox)) return true;
      }
      return false;
    }

    /**
     * Ingests batch shuttle detections from TrackNetV3 ONNX model and updates speed/smash state.
     */
    ingestTrackNetDetections(detections) {
      if (!detections || detections.length === 0) return [];
      const events = [];
      for (const det of detections) {
        const nx = det.xNorm ?? det.normX;
        const ny = det.yNorm ?? det.normY;
        if (!Number.isFinite(nx) || !Number.isFinite(ny)) continue;
        const px = nx * this.analysisWidth;
        const py = ny * this.analysisHeight;
        this._updateShuttleState(
          { px, py, area: 10, conf: det.conf, source: 'tracknet' },
          det.timestampMs,
          events
        );
      }
      return events;
    }

    _detectShuttleCandidate(data, w, h, cols, rows, cellSize) {
      const cands = this._extractShuttleCandidates(data, w, h, cols, rows, cellSize, 1, 1, 8);
      return this._selectMhtShuttleCandidate(cands, this._lastFrameMs || 0, w, h);
    }

    _extractShuttleCandidates(data, w, h, cols, rows, cellSize, scaleX = 1, scaleY = 1, maxCands = 8) {
      const grid = this._sShuttleGrid || this._shuttleGrid;
      const blobs = grid ? this._extractBlobs(grid, cols, rows, 1, 1) : [];
      if (blobs.length === 0) return [];

      const baseW = this.analysisWidth || Math.round(w / scaleX);
      const baseH = this.analysisHeight || Math.round(h / scaleY);
      const shapeScale = (scaleX + scaleY) * 0.5;
      const invSX = 1 / scaleX;
      const invSY = 1 / scaleY;
      const maxSpan = shapeScale > 1.3 ? 13 : 12;
      const maxBlobCells = shapeScale > 1.3 ? 20 : 14;
      const lumFloor = Math.max(105, this.config.brightnessThreshold - 36);

      let courtMinX = 0, courtMaxX = baseW, courtMinY = 0, courtMaxY = baseH;
      if (this.transform && this.transform.pixelCorners) {
        const xs = this.transform.pixelCorners.map((p) => p.x);
        const ys = this.transform.pixelCorners.map((p) => p.y);
        courtMinX = Math.max(0, Math.min(...xs) - 8);
        courtMaxX = Math.min(baseW, Math.max(...xs) + 8);
        courtMinY = 0;
        courtMaxY = Math.min(baseH, Math.max(...ys) + 8);
      }

      const candidates = [];

      for (const b of blobs) {
        const spanC = b.maxC - b.minC + 1;
        const spanR = b.maxR - b.minR + 1;
        // Real shuttlecock is a tiny white spot or thin fast smash streak
        if (spanC > maxSpan || spanR > maxSpan || b.cells > maxBlobCells) continue;

        const cx = ((b.centerC + 0.5) * cellSize) * invSX;
        const cy = ((b.centerR + 0.5) * cellSize) * invSY;

        if (cx < courtMinX || cx > courtMaxX || cy < courtMinY || cy > courtMaxY) continue;
        if (this.transform && this.transform.pixelCorners && !_isInsideCourtPolygon(cx, cy, this.transform.pixelCorners, 6, Math.floor(baseH * 0.05), courtMaxY)) {
          continue;
        }
        if (this._isInsidePlayerBody(cx, cy)) continue;

        const x0 = Math.max(0, b.minC * cellSize);
        const y0 = Math.max(0, b.minR * cellSize);
        const x1 = Math.min(w - 1, (b.maxC + 1) * cellSize);
        const y1 = Math.min(h - 1, (b.maxR + 1) * cellSize);

        let sumX = 0, sumY = 0, sumW = 0, count = 0;
        let sumXX = 0, sumYY = 0, sumXY = 0;
        for (let py = y0; py <= y1; py++) {
          for (let px = x0; px <= x1; px++) {
            const idx = (py * w + px) * 4;
            const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
            if (lum >= lumFloor) {
              const wPx = Math.max(1, lum - lumFloor + 8);
              sumX += px * wPx;
              sumY += py * wPx;
              sumXX += px * px * wPx;
              sumYY += py * py * wPx;
              sumXY += px * py * wPx;
              sumW += wPx;
              count++;
            }
          }
        }

        if (count === 0 || sumW <= 0) continue;
        let rx = sumX / sumW;
        let ry = sumY / sumW;

        // Covariance eigenvalue shape analysis: accept tiny compact shuttles OR thin smash streaks, reject skirts/shirts
        const varX = Math.max(0, sumXX / sumW - rx * rx);
        const varY = Math.max(0, sumYY / sumW - ry * ry);
        const covXY = sumXY / sumW - rx * ry;
        const trace = varX + varY;
        const detTerm = Math.sqrt(Math.max(0, (varX - varY) * (varX - varY) + 4 * covXY * covXY));
        const lambda1 = 0.5 * (trace + detTerm);
        const lambda2 = Math.max(0, 0.5 * (trace - detTerm));
        const majorLen = 4 * Math.sqrt(lambda1);
        const minorThick = 4 * Math.sqrt(lambda2);

        const maxThick = Math.max(7.2 * shapeScale, w * 0.021);
        const maxMajor = Math.max(24 * shapeScale, w * 0.125);
        if (minorThick > maxThick || majorLen > maxMajor) continue;

        const isStreak = majorLen >= 10 * shapeScale && majorLen / Math.max(1.4 * shapeScale, minorThick) >= 1.55;
        if (!isStreak && b.cells > (shapeScale > 1.3 ? 10 : 7)) continue;

        // Center-surround isolation check: true shuttlecock is a small bright core surrounded by darker airspace/floor
        let surroundContrast = 0;
        const crx = Math.round(rx);
        const cry = Math.round(ry);
        if (crx >= 0 && crx < w && cry >= 0 && cry < h) {
          const cIdx = (cry * w + crx) * 4;
          const centerLum = 0.299 * data[cIdx] + 0.587 * data[cIdx + 1] + 0.114 * data[cIdx + 2];
          if (isStreak) {
            const ang = 0.5 * Math.atan2(2 * covXY, varX - varY);
            const perpX = -Math.sin(ang);
            const perpY = Math.cos(ang);
            const perpDist = Math.max(4 * shapeScale, minorThick * 0.75);
            let darkSides = 0;
            for (const sgn of [-1, 1]) {
              const nx = Math.max(0, Math.min(w - 1, Math.round(crx + perpX * perpDist * sgn)));
              const ny = Math.max(0, Math.min(h - 1, Math.round(cry + perpY * perpDist * sgn)));
              const nIdx = (ny * w + nx) * 4;
              const nLum = 0.299 * data[nIdx] + 0.587 * data[nIdx + 1] + 0.114 * data[nIdx + 2];
              if (centerLum - nLum >= 14) {
                darkSides++;
                surroundContrast += centerLum - nLum;
              }
            }
            if (darkSides < 1) continue;
            surroundContrast *= 0.5;
          } else {
            const haloR = Math.max(4, Math.round(w * 0.013));
            let darkerRing = 0;
            for (let k = 0; k < 8; k++) {
              const a = (k / 8) * Math.PI * 2;
              const nx = Math.max(0, Math.min(w - 1, Math.round(crx + Math.cos(a) * haloR)));
              const ny = Math.max(0, Math.min(h - 1, Math.round(cry + Math.sin(a) * haloR)));
              const nIdx = (ny * w + nx) * 4;
              const nLum = 0.299 * data[nIdx] + 0.587 * data[nIdx + 1] + 0.114 * data[nIdx + 2];
              if (centerLum - nLum >= 14) {
                darkerRing++;
                surroundContrast += centerLum - nLum;
              }
            }
            if (darkerRing < 4) continue;
            surroundContrast /= darkerRing;
          }
        }

        if (isStreak && this.kalman && this.kalman.initialized) {
          // Pick leading tip of motion-blurred smash streak aligned with Kalman velocity
          const ang = 0.5 * Math.atan2(2 * covXY, varX - varY);
          let ux = Math.cos(ang);
          let uy = Math.sin(ang);
          if (ux * this.kalman.vx + uy * this.kalman.vy < 0) {
            ux = -ux;
            uy = -uy;
          }
          rx += ux * majorLen * 0.35;
          ry += uy * majorLen * 0.35;
        }

        const bx = rx * invSX;
        const by = ry * invSY;
        const morphScore =
          b.weight * 2 - b.cells * 1.5 + (isStreak ? 12 : 0) + Math.min(8, surroundContrast * 0.08);
        candidates.push({
          px: bx,
          py: by,
          area: Math.max(count, Math.round(b.weight / shapeScale)),
          isStreak,
          morphScore
        });
      }

      candidates.sort((a, b) => b.morphScore - a.morphScore);
      return candidates.slice(0, maxCands);
    }

    _selectMhtShuttleCandidate(cands, timestampMs, w, h) {
      if (!this._mhtHypotheses) this._mhtHypotheses = [];
      this._mhtHypotheses = this._mhtHypotheses.filter(
        (hyp) => timestampMs - hyp.lastT <= 220 && hyp.misses <= 2
      );

      if (!cands || cands.length === 0) {
        for (const hyp of this._mhtHypotheses) hyp.misses += 1;
        return null;
      }

      const maxJump = Math.max(48, w * 0.24);
      const links = [];

      for (let hi = 0; hi < this._mhtHypotheses.length; hi++) {
        const hyp = this._mhtHypotheses[hi];
        const last = hyp.pts[hyp.pts.length - 1];
        const dt = Math.max(0.012, (timestampMs - last.t) / 1000);
        if (dt >= 0.35) continue;

        for (let ci = 0; ci < cands.length; ci++) {
          const c = cands[ci];
          const dx = c.px - last.px;
          const dy = c.py - last.py;
          const dist = Math.hypot(dx, dy);
          if (dist > maxJump) continue;

          if (hyp.pts.length === 1) {
            links.push({ hi, ci, score: c.morphScore - dist * 0.35 + 20 });
          } else {
            const predX = last.px + hyp.vx * dt;
            const predY = last.py + hyp.vy * dt;
            const predErr = Math.hypot(c.px - predX, c.py - predY);
            const hypSpd = Math.hypot(hyp.vx, hyp.vy);
            const kinGate = Math.max(24, hypSpd * dt * 1.7 + 16);
            if (predErr > kinGate) continue;
            if (hypSpd > 20 && dist > 3) {
              const dot = (dx * hyp.vx + dy * hyp.vy) / (dist * hypSpd);
              if (dot < 0.38) continue;
            }
            links.push({
              hi,
              ci,
              score: c.morphScore + hyp.pts.length * 18 - predErr * 0.85 + 36
            });
          }
        }
      }

      links.sort((a, b) => b.score - a.score);
      const usedHyp = new Set();
      const usedCand = new Set();
      const candMatchedHyp = new Array(cands.length).fill(null);

      for (const link of links) {
        if (usedHyp.has(link.hi) || usedCand.has(link.ci)) continue;
        usedHyp.add(link.hi);
        usedCand.add(link.ci);

        const hyp = this._mhtHypotheses[link.hi];
        const c = cands[link.ci];
        const last = hyp.pts[hyp.pts.length - 1];
        const dt = Math.max(0.012, (timestampMs - last.t) / 1000);
        const ivx = (c.px - last.px) / dt;
        const ivy = (c.py - last.py) / dt;
        if (hyp.pts.length >= 2) {
          hyp.vx = hyp.vx * 0.4 + ivx * 0.6;
          hyp.vy = hyp.vy * 0.4 + ivy * 0.6;
        } else {
          hyp.vx = ivx;
          hyp.vy = ivy;
        }
        hyp.pts.push({ px: c.px, py: c.py, t: timestampMs });
        if (hyp.pts.length > 6) hyp.pts.shift();
        hyp.lastT = timestampMs;
        hyp.misses = 0;
        hyp.matchedAt = timestampMs;
        hyp.totalScore = Math.min(240, hyp.totalScore + 18 + Math.max(0, c.morphScore * 0.3));
        hyp.lastCand = c;
        candMatchedHyp[link.ci] = hyp;
      }

      for (let hi = 0; hi < this._mhtHypotheses.length; hi++) {
        if (!usedHyp.has(hi)) this._mhtHypotheses[hi].misses += 1;
      }

      for (let ci = 0; ci < cands.length; ci++) {
        if (usedCand.has(ci)) continue;
        const c = cands[ci];
        const newHyp = {
          pts: [{ px: c.px, py: c.py, t: timestampMs }],
          vx: 0,
          vy: 0,
          lastT: timestampMs,
          misses: 0,
          matchedAt: timestampMs,
          totalScore: Math.max(0, c.morphScore * 0.5),
          lastCand: c
        };
        this._mhtHypotheses.push(newHyp);
        candMatchedHyp[ci] = newHyp;
      }

      this._mhtHypotheses.sort(
        (a, b) =>
          b.pts.length * 25 + b.totalScore - b.misses * 15 - (a.pts.length * 25 + a.totalScore - a.misses * 15)
      );
      if (this._mhtHypotheses.length > 12) this._mhtHypotheses.length = 12;

      // Active confirmed lock mode: enforce Kalman cone gate to stay glued onto tracked shuttlecock
      if (this.shuttlePos && this._coherentShuttleFrames >= 3 && this.predictedPos) {
        const curPxSpeed = Math.hypot(this.shuttleVelPx.vx, this.shuttleVelPx.vy);
        const hardGatePx = Math.max(46, curPxSpeed * 0.068 + w * 0.08);
        let best = null;
        let bestScore = -Infinity;

        for (let ci = 0; ci < cands.length; ci++) {
          const c = cands[ci];
          const dist = Math.hypot(c.px - this.predictedPos.x, c.py - this.predictedPos.y);
          if (dist > hardGatePx) continue;
          const hyp = candMatchedHyp[ci];
          const hypBonus = hyp && hyp.pts.length >= 2 ? 12 : 0;
          const score = c.morphScore - dist * 0.68 + hypBonus;
          if (score > bestScore) {
            bestScore = score;
            best = c;
          }
        }
        if (best) return best;

        // If old track missed a frame (>= 42ms) and a clean >=3-frame MHT tracklet already formed elsewhere, switch onto it cleanly
        if (timestampMs - this._lastShuttleSeenMs >= 42) {
          for (const hyp of this._mhtHypotheses) {
            if (hyp.matchedAt !== timestampMs || hyp.pts.length < 3 || !hyp.lastCand) continue;
            const p0 = hyp.pts[0];
            const p2 = hyp.pts[hyp.pts.length - 1];
            if (Math.hypot(p2.px - p0.px, p2.py - p0.py) >= 12) {
              this.predictedPos = null;
              return { ...hyp.lastCand, mhtPts: hyp.pts.slice(-4) };
            }
          }
        }
        return null;
      }

      // Acquisition mode: prefer multi-frame coherent MHT tracklets over isolated 1-frame flash distractors
      let bestCand = null;
      let bestHypScore = -Infinity;
      for (const hyp of this._mhtHypotheses) {
        if (hyp.matchedAt !== timestampMs || !hyp.lastCand) continue;
        const ptsLen = hyp.pts.length;
        const spanOk =
          ptsLen >= 2 &&
          Math.hypot(hyp.pts[ptsLen - 1].px - hyp.pts[0].px, hyp.pts[ptsLen - 1].py - hyp.pts[0].py) >= 2.5;
        const mhtBonus = ptsLen >= 3 ? 65 : spanOk ? 30 : 0;
        const score = hyp.lastCand.morphScore + mhtBonus + hyp.totalScore * 0.15;
        if (score > bestHypScore) {
          bestHypScore = score;
          bestCand = ptsLen >= 3 ? { ...hyp.lastCand, mhtPts: hyp.pts.slice(-4) } : hyp.lastCand;
        }
      }
      return bestCand;
    }

    _isNearPlayerWrist(px, py) {
      for (const c of this.latestCandidates) {
        if (!c.keypoints) continue;
        for (const kp of c.keypoints) {
          if ((kp.name === 'left_wrist' || kp.name === 'right_wrist') && (kp.score || 0) >= 0.25) {
            if (Math.hypot(kp.x - px, kp.y - py) <= 42) return true;
          }
        }
      }
      return false;
    }

    _attributeHitToNearestPlayer(mxPt, prevMxPt, timestampMs) {
      if (timestampMs - this.lastStrikeTimeMs < 340) return;
      this.lastStrikeTimeMs = timestampMs;

      if (!this.rallyActive) {
        this.rallyActive = true;
        this.rallyStartMs = timestampMs;
        this.rallyTimeMs = 0;
        this.rallyShots = 0;
      }
      this.rallyShots += 1;

      const hitOrigin = prevMxPt || mxPt;
      const hitTeam = hitOrigin.y < 6.70 ? 'B' : 'A';
      const allPlayers = Object.values(this.players).filter((p) => p.pos);
      const halfCourtPlayers = allPlayers.filter((p) => p.team === hitTeam);
      const pool = halfCourtPlayers.length > 0 ? halfCourtPlayers : Object.values(this.players);
      let nearest = null;
      let minDist = Infinity;
      for (const p of pool) {
        const px = p.pos ? p.pos.x : 3.05;
        const py = p.pos ? p.pos.y : (p.team === 'A' ? 10.0 : 3.3);
        const d = Math.hypot(px - hitOrigin.x, py - hitOrigin.y);
        if (d < minDist) {
          minDist = d;
          nearest = p;
        }
      }
      if (nearest) {
        nearest.hits += 1;
        this.lastHitterSide = nearest.team === 'A' ? 'near' : 'far';
        this.lastHitterLabel = nearest.label || nearest.id;
      }
    }

    _updateShuttleState(candidate, timestampMs, events) {
      const prevRaw = this._rawShuttleCandidatePos;
      const maxJumpPx = Math.max(48, Math.round(this.analysisWidth * 0.24));
      if (
        this.kalman &&
        candidate.mhtPts &&
        candidate.mhtPts.length >= 3 &&
        candidate.source !== 'tracknet' &&
        (!prevRaw || Math.hypot(candidate.px - prevRaw.px, candidate.py - prevRaw.py) > maxJumpPx || Math.hypot(candidate.px - candidate.mhtPts[candidate.mhtPts.length - 2].px, candidate.py - candidate.mhtPts[candidate.mhtPts.length - 2].py) < Math.hypot(candidate.px - prevRaw.px, candidate.py - prevRaw.py) * 0.6)
      ) {
        this.kalman.reset();
        const prior = candidate.mhtPts;
        for (let i = Math.max(0, prior.length - 3); i < prior.length - 1; i++) {
          this.kalman.update(prior[i].px, prior[i].py, prior[i].t);
        }
      }
      const kState = this.kalman ? this.kalman.update(candidate.px, candidate.py, timestampMs) : { x: candidate.px, y: candidate.py };
      const smoothPx = candidate.source === 'tracknet' ? candidate.px : kState.x;
      const smoothPy = candidate.source === 'tracknet' ? candidate.py : kState.y;

      const mxPt = this.transform
        ? this.transform.toMeters(smoothPx, smoothPy)
        : { x: smoothPx / 50, y: smoothPy / 50 };

      // Require >= 3 coherent trajectory-consistent frames before confirming a real shuttlecock flight
      if (!prevRaw) {
        this._coherentShuttleFrames = 1;
        this._prevRawDir = null;
        this._prevStepPx = 0;
        this._acqTracklet = [{ px: smoothPx, py: smoothPy, mx: mxPt.x, my: mxPt.y, t: timestampMs }];
        this._speedSamples = [];
      } else {
        const dtRaw = Math.max((timestampMs - prevRaw.t) / 1000, 0.012);
        const dx = smoothPx - prevRaw.px;
        const dy = smoothPy - prevRaw.py;
        const jumpPx = Math.hypot(dx, dy);
        if (dtRaw >= 0.35 || jumpPx > maxJumpPx) {
          this._coherentShuttleFrames = 1;
          this._prevRawDir = null;
          this._prevStepPx = 0;
          this._acqTracklet = [{ px: smoothPx, py: smoothPy, mx: mxPt.x, my: mxPt.y, t: timestampMs }];
          this._speedSamples = [];
          this._activeFlightPeakKmh = 0;
        } else if (jumpPx >= 2.5) {
          const dir = { x: dx / jumpPx, y: dy / jumpPx };
          let erraticZigzag = false;
          if (this._coherentShuttleFrames < 3 && this._prevRawDir) {
            const cohDot = dir.x * this._prevRawDir.x + dir.y * this._prevRawDir.y;
            const prevStep = this._prevStepPx || jumpPx;
            const stepRatio = jumpPx / Math.max(4, prevStep);
            if (cohDot < 0.65 || stepRatio > 3.5) erraticZigzag = true;
          }
          if (!erraticZigzag && this._acqTracklet.length >= 2 && this._coherentShuttleFrames === 2) {
            // 3-point collinearity & real flight distance verification before confirming shuttlecock acquisition
            const p0 = this._acqTracklet[this._acqTracklet.length - 2];
            const p1 = this._acqTracklet[this._acqTracklet.length - 1];
            const segX = smoothPx - p0.px;
            const segY = smoothPy - p0.py;
            const span = Math.hypot(segX, segY);
            if (candidate.source !== 'tracknet' && span < 12) {
              erraticZigzag = true;
            } else if (span > 6) {
              const perpDist = Math.abs(segY * p1.px - segX * p1.py + smoothPx * p0.py - smoothPy * p0.px) / span;
              if (perpDist > Math.max(7, span * 0.14)) erraticZigzag = true;
            }
          }
          if (erraticZigzag) {
            this._coherentShuttleFrames = 1;
            this._prevRawDir = dir;
            this._prevStepPx = jumpPx;
            this._acqTracklet = [{ px: smoothPx, py: smoothPy, mx: mxPt.x, my: mxPt.y, t: timestampMs }];
            this._speedSamples = [];
          } else {
            this._coherentShuttleFrames += 1;
            this._prevRawDir = dir;
            this._prevStepPx = jumpPx;
            this._acqTracklet.push({ px: smoothPx, py: smoothPy, mx: mxPt.x, my: mxPt.y, t: timestampMs });
            if (this._acqTracklet.length > 5) this._acqTracklet.shift();
          }
        }
      }
      this._rawShuttleCandidatePos = { px: smoothPx, py: smoothPy, mx: mxPt.x, my: mxPt.y, t: timestampMs };

      let mhtPromotedPrev = null;
      if (this._coherentShuttleFrames < 3 && candidate.mhtPts && candidate.mhtPts.length >= 3 && candidate.source !== 'tracknet') {
        const p0 = candidate.mhtPts[candidate.mhtPts.length - 3];
        const p1 = candidate.mhtPts[candidate.mhtPts.length - 2];
        const segX = smoothPx - p0.px;
        const segY = smoothPy - p0.py;
        const span = Math.hypot(segX, segY);
        const perpDist = span > 6
          ? Math.abs(segY * p1.px - segX * p1.py + smoothPx * p0.py - smoothPy * p0.px) / span
          : Infinity;
        if (span >= 12 && perpDist <= Math.max(7, span * 0.14)) {
          const mx0 = this.transform ? this.transform.toMeters(p0.px, p0.py) : { x: p0.px / 50, y: p0.py / 50 };
          const mx1 = this.transform ? this.transform.toMeters(p1.px, p1.py) : { x: p1.px / 50, y: p1.py / 50 };
          const dt02 = Math.max((timestampMs - p0.t) / 1000, 0.02);
          const estKmh = (Math.hypot(mxPt.x - mx0.x, mxPt.y - mx0.y) * this.config.flightScale / dt02) * 3.6;
          if (estKmh >= 18) {
            this._coherentShuttleFrames = 3;
            this._acqTracklet = [
              { px: p0.px, py: p0.py, mx: mx0.x, my: mx0.y, t: p0.t },
              { px: p1.px, py: p1.py, mx: mx1.x, my: mx1.y, t: p1.t },
              { px: smoothPx, py: smoothPy, mx: mxPt.x, my: mxPt.y, t: timestampMs }
            ];
            mhtPromotedPrev = this._acqTracklet[1];
          }
        }
      }

      if (this._coherentShuttleFrames < 3) {
        this._lastShuttleSeenMs = timestampMs;
        this.predictedPos = prevRaw
          ? { x: smoothPx + (smoothPx - prevRaw.px) * 0.65, y: smoothPy + (smoothPy - prevRaw.py) * 0.65 }
          : { x: smoothPx, y: smoothPy };
        if (this._coherentShuttleFrames === 2 && prevRaw) {
          const dtRaw = Math.max((timestampMs - prevRaw.t) / 1000, 0.012);
          this.shuttleVelPx = { vx: (smoothPx - prevRaw.px) / dtRaw, vy: (smoothPy - prevRaw.py) / dtRaw };
          this.shuttleVelM = { vx: (mxPt.x - prevRaw.mx) / dtRaw, vy: (mxPt.y - prevRaw.my) / dtRaw };
        }
        return;
      }

      const prev = this.shuttlePos || mhtPromotedPrev || prevRaw;
      const multiAnchor =
        this._acqTracklet && this._acqTracklet.length >= 3
          ? this._acqTracklet[this._acqTracklet.length - 3]
          : null;
      let instSpeedKmh = 0;
      let vxPx = 0;
      let vyPx = 0;
      let isStrikeEvent = false;

      if (prev) {
        const dt = Math.max((timestampMs - prev.t) / 1000, 0.012);
        if (dt < 0.35) {
          vxPx = (smoothPx - prev.px) / dt;
          vyPx = (smoothPy - prev.py) / dt;
          const vxM = (mxPt.x - prev.mx) / dt;
          const vyM = (mxPt.y - prev.my) / dt;

          const prevSpeedM = Math.hypot(this.shuttleVelM.vx, this.shuttleVelM.vy);
          const curSpeedM = Math.hypot(vxM, vyM);
          const dot = prevSpeedM > 0.5 && curSpeedM > 0.5
            ? (this.shuttleVelM.vx * vxM + this.shuttleVelM.vy * vyM) / (prevSpeedM * curSpeedM)
            : 0;

          const wristHit = this._isNearPlayerWrist(smoothPx, smoothPy);
          isStrikeEvent = dot < 0.22 || this.currentSpeedKmh < 32 || wristHit;

          this.shuttleVelPx = { vx: vxPx, vy: vyPx };
          this.shuttleVelM = { vx: vxM, vy: vyM };

          const depthFactor = 0.88 + (Math.max(0, Math.min(13.4, mxPt.y)) / 13.4) * 0.24;
          const highClearRatio = vyPx < -12 && smoothPy < this.analysisHeight * 0.48
            ? Math.max(0, (this.analysisHeight * 0.48 - smoothPy) / (this.analysisHeight * 0.48))
            : 0;
          const altitudeDamp = 1.0 - highClearRatio * 0.24;
          const instDistM = Math.hypot(mxPt.x - prev.mx, mxPt.y - prev.my) * this.config.flightScale * depthFactor * altitudeDamp;
          let rawKmh = (instDistM / dt) * 3.6;

          if (!isStrikeEvent && multiAnchor) {
            const dtMulti = (timestampMs - multiAnchor.t) / 1000;
            if (dtMulti >= 0.025 && dtMulti < 0.24) {
              const spanM = Math.hypot(mxPt.x - multiAnchor.mx, mxPt.y - multiAnchor.my) * this.config.flightScale * depthFactor * altitudeDamp;
              const multiKmh = (spanM / dtMulti) * 3.6;
              rawKmh = rawKmh * 0.45 + multiKmh * 0.55;
            }
          }

          if (rawKmh > PHYSICS.MAX_SHUTTLE_SPEED_KMH) {
            rawKmh = Math.min(this.currentSpeedKmh || 165, PHYSICS.MAX_SHUTTLE_SPEED_KMH);
          }

          if (!isStrikeEvent && this.currentSpeedKmh > 40) {
            rawKmh = Math.min(rawKmh, this.currentSpeedKmh * PHYSICS.MAX_MIDAIR_ACCEL_RATIO);
          } else if (rawKmh > 250 && this.currentSpeedKmh < 120) {
            rawKmh = Math.min(rawKmh, 210);
          }

          this._speedSamples.push(rawKmh);
          if (this._speedSamples.length > 3) this._speedSamples.shift();
          const sorted = [...this._speedSamples].sort((a, b) => a - b);
          const medianKmh = sorted[Math.floor(sorted.length / 2)];

          instSpeedKmh = this.currentSpeedKmh > 0
            ? this.currentSpeedKmh * 0.35 + medianKmh * 0.65
            : medianKmh;

          if (isStrikeEvent && instSpeedKmh >= 32) {
            this._attributeHitToNearestPlayer(mxPt, { x: prev.mx, y: prev.my }, timestampMs);
            this.lastShotSpeedKmh = Math.round(instSpeedKmh);
            const anchor0 = this._acqTracklet && this._acqTracklet.length > 0 ? this._acqTracklet[0] : prev;
            this.lastShotVector = {
              points: [{ px: anchor0.px, py: anchor0.py }, { px: candidate.px, py: candidate.py }],
              speedKmh: Math.round(instSpeedKmh),
              isSmash: instSpeedKmh >= this.config.smashThresholdKmh,
              hitterLabel: this.lastHitterLabel || '',
              untilMs: timestampMs + 1500
            };
          } else if (instSpeedKmh > this.lastShotSpeedKmh && timestampMs - this.lastStrikeTimeMs < 240) {
            this.lastShotSpeedKmh = Math.round(instSpeedKmh);
          }
          if (this.lastShotVector && timestampMs <= this.lastShotVector.untilMs && instSpeedKmh >= 22) {
            this.lastShotVector.points.push({ px: candidate.px, py: candidate.py });
            if (this.lastShotVector.points.length > 18) this.lastShotVector.points.shift();
            this.lastShotVector.speedKmh = Math.max(this.lastShotVector.speedKmh, Math.round(instSpeedKmh));
            this.lastShotVector.isSmash = this.lastShotVector.speedKmh >= this.config.smashThresholdKmh;
            this.lastShotVector.untilMs = timestampMs + 1200;
          }
        } else {
          instSpeedKmh = 0;
          this._speedSamples = [];
          this._activeFlightPeakKmh = 0;
          this._consecutiveFastSmashFrames = 0;
        }
      }

      // Reject slow creeping < 18 km/h body/clothing drift during initial lock so stationary edges never lock at 11 km/h
      if (this._coherentShuttleFrames === 3 && !this.shuttlePos && candidate.source !== 'tracknet' && instSpeedKmh < 18) {
        this._coherentShuttleFrames = 1;
        this._acqTracklet = [{ px: smoothPx, py: smoothPy, mx: mxPt.x, my: mxPt.y, t: timestampMs }];
        this._speedSamples = [];
        return;
      }

      instSpeedKmh = Math.min(instSpeedKmh, PHYSICS.MAX_SHUTTLE_SPEED_KMH);
      this.currentSpeedKmh = instSpeedKmh;
      if (instSpeedKmh > this.maxFlightSpeedKmh) {
        this.maxFlightSpeedKmh = instSpeedKmh;
      }
      if (instSpeedKmh > this._activeFlightPeakKmh) {
        this._activeFlightPeakKmh = instSpeedKmh;
      }

      if (prev && instSpeedKmh > 35) {
        if (prev.my >= 6.70 && mxPt.y < prev.my - 0.15) {
          this.lastHitterSide = 'near';
        } else if (prev.my < 6.70 && mxPt.y > prev.my + 0.15) {
          this.lastHitterSide = 'far';
        }
      }

      // Support fast attack drives & overhead smashes in BOTH directions (far -> near vyPx > 12 AND near -> far vyPx < -12)
      const isAttackVelocity = Math.hypot(vxPx, vyPx) > 115 && Math.abs(vyPx) > 12;
      if (instSpeedKmh >= this.config.smashThresholdKmh * 0.85 && isAttackVelocity) {
        this._consecutiveFastSmashFrames = (this._consecutiveFastSmashFrames || 0) + 1;
      } else {
        this._consecutiveFastSmashFrames = 0;
      }

      const requiredSmashFrames = candidate.isStreak || instSpeedKmh >= this.config.smashThresholdKmh * 1.15 ? 1 : 2;
      if (
        this._coherentShuttleFrames >= 3 &&
        this._consecutiveFastSmashFrames >= requiredSmashFrames &&
        instSpeedKmh >= this.config.smashThresholdKmh &&
        isAttackVelocity &&
        mxPt.x >= -0.4 &&
        mxPt.x <= 6.5 &&
        timestampMs - this.lastSmashTimeMs >= 900
      ) {
        this.lastSmashTimeMs = timestampMs;
        this.lastSmashKmh = Math.round(instSpeedKmh);
        if (this.lastSmashKmh > this.maxSmashKmh) {
          this.maxSmashKmh = this.lastSmashKmh;
        }
        this.smashCount += 1;
        events.push({
          type: 'smash',
          speedKmh: this.lastSmashKmh,
          hitterSide: this.lastHitterSide || (mxPt.y >= 6.7 ? 'near' : 'far'),
          hitterLabel: this.lastHitterLabel || (this.lastHitterSide === 'far' ? 'Đội B' : 'Đội A'),
          courtPos: { x: mxPt.x, y: mxPt.y },
          pxPos: { x: candidate.px, y: candidate.py },
          timestampMs
        });
      }

      if (instSpeedKmh > 18) {
        this._lastDownwardCandidate = {
          px: candidate.px,
          py: candidate.py,
          mx: mxPt.x,
          my: mxPt.y,
          speedKmh: instSpeedKmh,
          t: timestampMs
        };
        this._stationaryFrames = 0;
      } else if (instSpeedKmh < 10 && this._activeFlightPeakKmh > 28) {
        this._stationaryFrames += 1;
        if (this._stationaryFrames >= 2) {
          this._emitLandingIfReady(
            { px: candidate.px, py: candidate.py, mx: mxPt.x, my: mxPt.y },
            timestampMs,
            events
          );
        }
      }

      this.shuttlePos = {
        px: candidate.px,
        py: candidate.py,
        mx: mxPt.x,
        my: mxPt.y,
        speedKmh: Math.round(instSpeedKmh),
        t: timestampMs
      };
      this._lastShuttleSeenMs = timestampMs;

      this.predictedPos = {
        x: candidate.px + vxPx * 0.033,
        y: candidate.py + vyPx * 0.033
      };

      this.shuttleTrail.push({ ...this.shuttlePos });
      if (this.shuttleTrail.length > 26) {
        this.shuttleTrail.shift();
      }
    }

    _handleShuttleMissing(timestampMs, events) {
      // Kalman occlusion bridging: keeps tracking confirmed fast flight across up to 4 bright sky/shirt frames
      if (this.kalman && this._coherentShuttleFrames >= 3 && this.currentSpeedKmh >= 42) {
        const pred = this.kalman.stepMissing(timestampMs);
        if (pred) {
          const mxPt = this.transform ? this.transform.toMeters(pred.x, pred.y) : { x: pred.x / 50, y: pred.y / 50 };
          this.currentSpeedKmh *= 0.94;
          this.shuttlePos = {
            px: pred.x,
            py: pred.y,
            mx: mxPt.x,
            my: mxPt.y,
            speedKmh: Math.round(this.currentSpeedKmh),
            predicted: true,
            t: timestampMs
          };
          this.predictedPos = { x: pred.x + this.kalman.vx * 0.033, y: pred.y + this.kalman.vy * 0.033 };
          return;
        }
      }

      this.currentSpeedKmh *= 0.72;
      if (
        this._lastDownwardCandidate &&
        this._activeFlightPeakKmh > 24 &&
        timestampMs - this._lastShuttleSeenMs >= this.config.landingPauseMs &&
        timestampMs - this._lastShuttleSeenMs <= 700
      ) {
        this._emitLandingIfReady(this._lastDownwardCandidate, timestampMs, events);
      }
      if (timestampMs - this._lastShuttleSeenMs > 280) {
        this.shuttlePos = null;
        this.currentSpeedKmh = 0;
        this._coherentShuttleFrames = 0;
        this._rawShuttleCandidatePos = null;
        this._prevRawDir = null;
        this.predictedPos = null;
        if (this.kalman) this.kalman.reset();
      }
      if (this.rallyActive && timestampMs - this._lastShuttleSeenMs > 1200) {
        this.rallyActive = false;
      }
    }

    _emitLandingIfReady(point, timestampMs, events) {
      if (timestampMs - this.lastLandingTimeMs < this.config.landingCooldownMs) {
        return;
      }
      this.lastLandingTimeMs = timestampMs;
      this._activeFlightPeakKmh = 0;
      this._lastDownwardCandidate = null;
      this._stationaryFrames = 0;
      this.rallyActive = false;

      this.lastLandingMarker = {
        px: point.px,
        py: point.py,
        mx: point.mx,
        my: point.my,
        t: timestampMs
      };

      events.push({
        type: 'landing',
        courtPos: { x: point.mx, y: point.my },
        pxPos: { x: point.px, y: point.py },
        lastHitterSide: this.lastHitterSide,
        peakSmashKmh: this.lastSmashKmh,
        rallyShots: this.rallyShots,
        rallyTimeMs: this.rallyTimeMs,
        timestampMs
      });
    }

    getPlayerSummaries() {
      const out = {};
      for (const [k, p] of Object.entries(this.players)) {
        out[k] = {
          id: p.id,
          label: p.label,
          team: p.team,
          color: p.color,
          locked: p.locked,
          confirmed: p.confirmed,
          snapshotUrl: p.snapshotUrl,
          steps: p.steps,
          hits: p.hits,
          distanceM: Number(p.totalDistanceM.toFixed(1)),
          currentSpeedMps: Number(p.currentSpeedMps.toFixed(1)),
          topSpeedMps: Number(p.topSpeedMps.toFixed(1)),
          currentSpeedKmh: Number(p.currentSpeedKmh.toFixed(1)),
          maxSpeedKmh: Number(p.maxSpeedKmh.toFixed(1)),
          pos: p.pos ? { ...p.pos } : null,
          bbox: p.rawBbox ? { ...p.rawBbox } : null,
          footPx: p.footPx ? { ...p.footPx } : null,
          lastUpdateMs: p.lastUpdateMs,
          heatmap: p.heatmap,
          aiDetected: p.aiDetected
        };
      }
      return out;
    }

    getSummaryStats() {
      const players = this.getPlayerSummaries();
      let teamASteps = 0, teamBSteps = 0, teamADist = 0, teamBDist = 0, totalHits = 0;
      for (const p of Object.values(players)) {
        totalHits += p.hits || 0;
        if (p.team === 'A') {
          teamASteps += p.steps;
          teamADist += p.distanceM;
        } else {
          teamBSteps += p.steps;
          teamBDist += p.distanceM;
        }
      }
      return {
        currentSpeedKmh: Math.round(this.currentSpeedKmh),
        lastShotSpeedKmh: this.lastShotSpeedKmh,
        maxFlightSpeedKmh: Math.round(this.maxFlightSpeedKmh),
        lastSmashKmh: this.lastSmashKmh,
        maxSmashKmh: this.maxSmashKmh,
        smashCount: this.smashCount,
        rallyTimeMs: this.rallyTimeMs,
        rallyShots: this.rallyShots,
        totalHits,
        teamASteps,
        teamBSteps,
        teamADist: Number(teamADist.toFixed(1)),
        teamBDist: Number(teamBDist.toFixed(1)),
        players
      };
    }
  }

  return {
    PHYSICS,
    PLAYER_COLORS,
    extractColorSignature,
    signatureSimilarity,
    ShuttleKalmanFilter,
    PlayerTracker,
    BadmintonCVEngine
  };
});
