const test = require('node:test');
const assert = require('node:assert/strict');

const Homography = require('../public/js/homography');
const { detectBadmintonCourt, validateCourtPerspective } = require('../public/js/court-detector');
const { validateFullBodyInBox, extrapolateFootFromKeypoints } = require('../public/js/ai-pose');
const { BadmintonMatch } = require('../public/js/scoring');
const {
  BadmintonCVEngine,
  PlayerTracker,
  ShuttleKalmanFilter,
  PHYSICS,
  extractColorSignature,
  signatureSimilarity
} = require('../public/js/cv-engine');
const {
  buildTrackNetInputTensor,
  decodeTrackNetHeatmaps
} = require('../public/js/shuttle-ai');
const { DemoMatchSimulator } = require('../public/js/demo-simulator');
const { patchWebmBufferDuration } = require('../public/js/webm-fix');

test('Homography maps perspective corners to BWF court meters and back accurately', () => {
  const pxCorners = [
    { x: 144, y: 43 },
    { x: 336, y: 43 },
    { x: 422, y: 243 },
    { x: 58, y: 243 }
  ];
  const tf = Homography.createCourtTransform(pxCorners);

  // Corner round-trip
  const topLeftM = tf.toMeters(144, 43);
  assert.ok(Math.abs(topLeftM.x - 0) < 1e-4);
  assert.ok(Math.abs(topLeftM.y - 0) < 1e-4);

  const botRightM = tf.toMeters(422, 243);
  assert.ok(Math.abs(botRightM.x - 6.1) < 1e-4);
  assert.ok(Math.abs(botRightM.y - 13.4) < 1e-4);

  // Center of net (3.05, 6.70) round-trip
  const netCenterPx = tf.toPixels(3.05, 6.7);
  const netCenterM = tf.toMeters(netCenterPx.x, netCenterPx.y);
  assert.ok(Math.abs(netCenterM.x - 3.05) < 1e-4);
  assert.ok(Math.abs(netCenterM.y - 6.7) < 1e-4);
});

test('judgeLanding enforces Singles vs Doubles side alley rules', () => {
  // x = 5.88m is inside doubles sideline (<= 6.10m) but OUTSIDE singles sideline (> 5.64m)
  const singlesCall = Homography.judgeLanding(5.88, 3.2, 'singles');
  assert.equal(singlesCall.inBounds, false);
  assert.equal(singlesCall.side, 'far');

  const doublesCall = Homography.judgeLanding(5.88, 3.2, 'doubles');
  assert.equal(doublesCall.inBounds, true);
  assert.equal(doublesCall.side, 'far');

  // Baseline out for both modes
  const longOut = Homography.judgeLanding(3.0, 13.8, 'doubles');
  assert.equal(longOut.inBounds, false);
  assert.equal(longOut.side, 'near');

  // Line touch within 4cm tolerance is IN
  const lineTouch = Homography.judgeLanding(5.66, 4.0, 'singles');
  assert.equal(lineTouch.inBounds, true);
});

test('BadmintonMatch scores landings, BWF 21/30 cap, doubles rotation, and undo', () => {
  const match = new BadmintonMatch({ mode: 'doubles' });

  // Initially A serves from right box (A1) at 0-0
  assert.equal(match.servingTeam, 'A');
  assert.equal(match.getServiceBox(), 'right');
  assert.equal(match.playerLabels.A.right, 'A1');

  // Shuttle lands IN on far court (B's half) -> A scores (1-0) and A1/A2 swap boxes!
  const res1 = match.scoreFromLanding({ inBounds: true, side: 'far', marginCm: 45 });
  assert.equal(res1.winner, 'A');
  assert.deepEqual(match.scores, { A: 1, B: 0 });
  assert.equal(match.servingTeam, 'A');
  assert.equal(match.getServiceBox(), 'left');
  // A1 moved from right to left box after winning on own serve
  assert.equal(match.playerLabels.A.left, 'A1');

  // Shuttle lands OUT hit by A (lastHitterSide: 'near') -> B scores (1-1), side-out to B
  const res2 = match.scoreFromLanding({ inBounds: false, side: 'far', lastHitterSide: 'near', outReason: 'Dài' });
  assert.equal(res2.winner, 'B');
  assert.deepEqual(match.scores, { A: 1, B: 1 });
  assert.equal(match.servingTeam, 'B');
  assert.equal(match.getServiceBox(), 'left');

  // Undo restores 1-0 A serving
  assert.equal(match.undo(), true);
  assert.deepEqual(match.scores, { A: 1, B: 0 });
  assert.equal(match.servingTeam, 'A');

  // Test 29-29 -> 30 cap in Singles (BO3)
  const m2 = new BadmintonMatch({ mode: 'singles', bestOf: 3 });
  for (let i = 0; i < 29; i++) {
    m2.awardPoint('A');
    m2.awardPoint('B');
  }
  assert.deepEqual(m2.scores, { A: 29, B: 29 });
  assert.equal(m2.currentSet, 1);
  const winCap = m2.awardPoint('B');
  assert.equal(winCap.setEnded, true);
  assert.equal(winCap.setWinner, 'B');
  assert.equal(m2.currentSet, 2);
  assert.deepEqual(m2.setsWon, { A: 0, B: 1 });
});

test('PlayerTracker counts footsteps and distance accurately', () => {
  const tracker = new PlayerTracker('A', 'VĐV A', 'A', { strideLengthM: 0.6 });
  // Move 3.2m across court in steps of ~0.2m every 40ms
  for (let i = 0; i <= 25; i++) {
    tracker.update({ x: 1.5 + i * 0.14, y: 10.0 }, { x: 200, y: 180 + (i % 2) * 4, w: 20, h: 45 }, i * 40);
  }
  assert.ok(tracker.totalDistanceM > 2.4, `Expected > 2.4m, got ${tracker.totalDistanceM}`);
  assert.ok(tracker.steps >= 4, `Expected >= 4 steps, got ${tracker.steps}`);
  assert.ok(tracker.maxSpeedKmh > 5);
});

test('BadmintonCVEngine detects player motion, smash speed, and landing from pixel frames', () => {
  const W = 240;
  const H = 135;
  const engine = new BadmintonCVEngine({ analysisWidth: W, analysisHeight: H });
  const tf = Homography.createCourtTransform([
    { x: 60, y: 15 },
    { x: 180, y: 15 },
    { x: 220, y: 125 },
    { x: 20, y: 125 }
  ]);
  engine.setCourtTransform(tf);
  engine.setConfig({ smashThresholdKmh: 100, landingPauseMs: 80 });

  function makeFrame(playerPx, shuttlePx) {
    const data = new Uint8ClampedArray(W * H * 4);
    // Dark green court background
    for (let i = 0; i < data.length; i += 4) {
      data[i] = 20;
      data[i + 1] = 100;
      data[i + 2] = 60;
      data[i + 3] = 255;
    }
    // Draw dark blue player rectangle
    if (playerPx) {
      const x0 = Math.max(0, Math.round(playerPx.x - 10));
      const y0 = Math.max(0, Math.round(playerPx.y - 34));
      for (let y = y0; y < Math.min(H, y0 + 34); y++) {
        for (let x = x0; x < Math.min(W, x0 + 20); x++) {
          const idx = (y * W + x) * 4;
          data[idx] = 25;
          data[idx + 1] = 55;
          data[idx + 2] = 210;
        }
      }
    }
    // Draw bright white shuttlecock circle (r=3)
    if (shuttlePx) {
      const cx = Math.round(shuttlePx.x);
      const cy = Math.round(shuttlePx.y);
      for (let dy = -3; dy <= 3; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
          if (dx * dx + dy * dy > 9) continue;
          const x = cx + dx;
          const y = cy + dy;
          if (x < 0 || x >= W || y < 0 || y >= H) continue;
          const idx = (y * W + x) * 4;
          data[idx] = 255;
          data[idx + 1] = 255;
          data[idx + 2] = 255;
        }
      }
    }
    return { width: W, height: H, data };
  }

  // Frame 0: static background
  engine.processFrame(makeFrame(null, null), 0);

  let smashDetected = false;
  let landingDetected = false;

  // Simulate player moving on near court & fast downward smash from near->far or far->near
  // Fast smash from (x=120, y=30) -> (x=120, y=108) across 6 frames at 30fps (33ms/frame)
  const smashFrames = 7;
  for (let i = 1; i <= smashFrames; i++) {
    const t = i * 33;
    const playerX = 95 + i * 5;
    const shuttleY = 26 + i * 12; // fast downward pixel motion
    const res = engine.processFrame(makeFrame({ x: playerX, y: 112 }, { x: 120, y: shuttleY }), t);
    for (const ev of res.events) {
      if (ev.type === 'smash') smashDetected = true;
      if (ev.type === 'landing') landingDetected = true;
    }
  }

  // Shuttle stops on floor (no motion) for several frames -> should trigger landing!
  for (let j = 1; j <= 6; j++) {
    const t = smashFrames * 33 + j * 35;
    const res = engine.processFrame(makeFrame({ x: 132, y: 112 }, { x: 120, y: 110 }), t);
    for (const ev of res.events) {
      if (ev.type === 'landing') landingDetected = true;
    }
  }

  const stats = engine.getSummaryStats();
  assert.ok(stats.maxFlightSpeedKmh > 100, `Expected maxFlightSpeedKmh > 100, got ${stats.maxFlightSpeedKmh}`);
  assert.ok(stats.maxFlightSpeedKmh <= PHYSICS.MAX_SHUTTLE_SPEED_KMH, 'Shuttle speed must stay within physical limit');
  assert.equal(smashDetected, true, 'Expected smash event to be detected');
  assert.equal(landingDetected, true, 'Expected landing event to be detected');
  assert.ok(stats.teamADist > 0, `Expected Team A distance > 0, got ${stats.teamADist}`);
});

test('PlayerTracker & DemoMatchSimulator obey physical speed and aerodynamic drag limits', () => {
  // Even with exaggerated noisy displacement, player speed must stay <= MAX_PLAYER_SPEED_KMH (21.6 km/h)
  const p = new PlayerTracker('A', 'VĐV A', 'A');
  p.update({ x: 3.0, y: 10.0 }, { x: 100, y: 180, w: 20, h: 40 }, 0);
  for (let i = 1; i <= 15; i++) {
    p.update({ x: 3.0 + i * 0.45, y: 10.0 }, { x: 100 + i * 5, y: 180, w: 20, h: 40 }, i * 33);
  }
  assert.ok(p.maxSpeedKmh <= PHYSICS.MAX_PLAYER_SPEED_KMH + 0.1, `Player speed too high: ${p.maxSpeedKmh}`);

  // Reject sudden teleport (> 1.4m in 1 frame)
  const beforeX = p.pos.x;
  p.update({ x: beforeX + 3.5, y: 10.0 }, { x: 200, y: 180, w: 20, h: 40 }, 16 * 33);
  assert.equal(p.pos.x, beforeX);

  // Demo simulator uses aerodynamic drag (shuttle slows down from launch speed)
  const sim = new DemoMatchSimulator(960, 540);
  const smashShot = sim.rallies[0][2];
  assert.equal(smashShot.isSmash, true);
  assert.ok(smashShot.duration > 0.25 && smashShot.duration < 0.6, `Realistic smash duration expected, got ${smashShot.duration}`);

  const clearShot = sim.rallies[0][0];
  assert.ok(clearShot.duration > 0.9 && clearShot.duration < 1.8, `Realistic clear duration expected, got ${clearShot.duration}`);

  // 3D floor ring projection & AI pose ingestion
  assert.equal(sim.cameraAngle, 'diagonal3d');
  const ring = sim.transform.projectCourtCircle(3.05, 10.0, 0.55, 16);
  assert.equal(ring.length, 16);
  assert.ok(ring.every((pt) => Number.isFinite(pt.x) && Number.isFinite(pt.y)));

  const aiEngine = new BadmintonCVEngine({ analysisWidth: 480, analysisHeight: 270 });
  aiEngine.setMode('doubles');
  aiEngine.setCourtTransform(Homography.createCourtTransform(sim.getPixelCorners(480, 270)));
  const footA1 = aiEngine.transform.toPixels(4.2, 10.2);
  aiEngine.setAIPoses(
    [{ footPx: footA1, bbox: { x: footA1.x - 12, y: footA1.y - 45, w: 24, h: 45 }, score: 0.9 }],
    100
  );
  const emptyFrame = { width: 480, height: 270, data: new Uint8ClampedArray(480 * 270 * 4) };
  aiEngine.processFrame(emptyFrame, 100);
  aiEngine.processFrame(emptyFrame, 140);
  const aiSummary = aiEngine.getPlayerSummaries();
  assert.equal(aiSummary.A1.aiDetected, true);
  assert.ok(Math.abs(aiSummary.A1.pos.x - 4.2) < 0.1);
});

test('Player check-in signature lock keeps tracking correct jersey color when teammates cross', () => {
  const W = 240;
  const H = 135;
  const engine = new BadmintonCVEngine({ analysisWidth: W, analysisHeight: H });
  engine.setMode('doubles');
  engine.setCourtTransform(
    Homography.createCourtTransform([
      { x: 60, y: 15 },
      { x: 180, y: 15 },
      { x: 220, y: 125 },
      { x: 20, y: 125 }
    ])
  );

  function paintRect(data, bbox, r, g, b) {
    for (let y = Math.max(0, Math.round(bbox.y)); y < Math.min(H, Math.round(bbox.y + bbox.h)); y++) {
      for (let x = Math.max(0, Math.round(bbox.x)); x < Math.min(W, Math.round(bbox.x + bbox.w)); x++) {
        const idx = (y * W + x) * 4;
        data[idx] = r;
        data[idx + 1] = g;
        data[idx + 2] = b;
        data[idx + 3] = 255;
      }
    }
  }

  const img = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) };
  const blueBox = { x: 140, y: 75, w: 22, h: 42 };
  const redBox = { x: 75, y: 75, w: 22, h: 42 };
  paintRect(img.data, blueBox, 20, 90, 235);
  paintRect(img.data, redBox, 235, 35, 35);

  const blueSig = extractColorSignature(img, blueBox);
  const redSig = extractColorSignature(img, redBox);
  assert.ok(signatureSimilarity(blueSig, blueSig) > 0.95);
  assert.ok(signatureSimilarity(blueSig, redSig) < 0.55);

  engine._lastImageData = img;
  // Lock A1 to blueBox (right) and A2 to redBox (left)
  engine.players.A1.lock({ x: 4.5, y: 10.5 }, blueBox, blueSig, 100);
  engine.players.A2.lock({ x: 1.6, y: 10.5 }, redBox, redSig, 100);

  // resetTracking(true) preserves locks when match starts
  engine.resetTracking(true);
  assert.equal(engine.players.A1.locked, true);
  assert.equal(engine.players.A2.locked, true);

  // If candidates cross to opposite sides (blue moves slightly left, red moves slightly right within step limit)
  engine._matchSideSlots(
    [engine.players.A2, engine.players.A1],
    [
      { courtPos: { x: 3.9, y: 10.5 }, bbox: blueBox, signature: blueSig, isAi: true },
      { courtPos: { x: 2.2, y: 10.5 }, bbox: redBox, signature: redSig, isAi: true }
    ],
    140
  );
  assert.ok(engine.players.A1.pos.x > 3.5);
  assert.ok(engine.players.A2.pos.x < 2.5);
});

test('detectBadmintonCourt rejects non-court frame and dynamically finds perspective court corners', () => {
  const W = 240;
  const H = 135;

  // 1. Blank gray room wall -> must NOT detect a badminton court
  const wallData = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < wallData.length; i += 4) {
    wallData[i] = 150;
    wallData[i + 1] = 148;
    wallData[i + 2] = 145;
    wallData[i + 3] = 255;
  }
  const wallRes = detectBadmintonCourt({ width: W, height: H, data: wallData });
  assert.equal(wallRes.detected, false);
  assert.ok(wallRes.reason.includes('sân cầu lông'));

  // 2. Angled green court trapezoid with white outer lines -> must detect dynamically
  const courtData = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const idx = (y * W + x) * 4;
      // Dark indoor background
      courtData[idx] = 28;
      courtData[idx + 1] = 32;
      courtData[idx + 2] = 40;
      courtData[idx + 3] = 255;

      if (y >= 42 && y <= 122) {
        const t = (y - 42) / 80;
        const leftX = Math.round(62 - t * 34);
        const rightX = Math.round(176 + t * 44);
        if (x >= leftX && x <= rightX) {
          const isLine = y <= 44 || y >= 120 || x <= leftX + 3 || x >= rightX - 3;
          if (isLine) {
            courtData[idx] = 240;
            courtData[idx + 1] = 245;
            courtData[idx + 2] = 240;
          } else {
            courtData[idx] = 22;
            courtData[idx + 1] = 112;
            courtData[idx + 2] = 68;
          }
        }
      }
    }
  }
  const courtRes = detectBadmintonCourt({ width: W, height: H, data: courtData });
  assert.equal(courtRes.detected, true);
  assert.equal(courtRes.corners.length, 4);
  assert.ok(courtRes.corners[0].y < 55 && courtRes.corners[2].y > 110);
});

test('1-set 21-point match requires 2-point lead at 20-20 before finishing', () => {
  const m = new BadmintonMatch({ mode: 'doubles', bestOf: 1 });
  for (let i = 0; i < 20; i++) {
    m.awardPoint('A');
    m.awardPoint('B');
  }
  assert.deepEqual(m.scores, { A: 20, B: 20 });

  // 21-20 does NOT end the match yet
  const at21 = m.awardPoint('A');
  assert.equal(at21.matchWinner, null);

  // 22-20 wins by 2 points!
  const at22 = m.awardPoint('A');
  assert.equal(at22.matchWinner, 'A');
});

test('isValidHumanCandidate rejects flat horizontal lines and confirmScannedCandidate locks player', () => {
  const engine = new BadmintonCVEngine({ analysisWidth: 480, analysisHeight: 270 });
  engine.setMode('singles');

  // Flat court line noise (wide & short) must NOT pass human validation
  assert.equal(engine.isValidHumanCandidate({ bbox: { x: 40, y: 120, w: 70, h: 10 }, isAi: false }), false);
  // Upright human silhouette must pass
  const human = { bbox: { x: 200, y: 110, w: 22, h: 48 }, courtPos: { x: 3.1, y: 10.2 }, isAi: false };
  assert.equal(engine.isValidHumanCandidate(human), true);

  // Before confirming, areAllPlayersLocked is false
  assert.equal(engine.areAllPlayersLocked(), false);
  engine.confirmScannedCandidate('A', human, 100, 'data:image/jpeg;base64,abc');
  assert.equal(engine.players.A.confirmed, true);
  assert.equal(engine.players.A.snapshotUrl, 'data:image/jpeg;base64,abc');
  assert.equal(engine.areAllPlayersLocked(), false);

  const humanB = { bbox: { x: 210, y: 40, w: 18, h: 38 }, courtPos: { x: 3.0, y: 3.0 }, isAi: false };
  engine.confirmScannedCandidate('B', humanB, 150, 'data:image/jpeg;base64,def');
  assert.equal(engine.areAllPlayersLocked(), true);
});

test('detectBadmintonCourt supports wooden floors with lines and detectPersonInScanBox detects stationary person', () => {
  const W = 240;
  const H = 135;

  // Warm brown wooden floor with bright white court boundary lines
  const woodData = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const idx = (y * W + x) * 4;
      woodData[idx] = 148;
      woodData[idx + 1] = 104;
      woodData[idx + 2] = 68;
      woodData[idx + 3] = 255;

      if (y >= 42 && y <= 120) {
        const t = (y - 42) / 78;
        const lx = Math.round(58 - t * 30);
        const rx = Math.round(182 + t * 38);
        if ((x >= lx && x <= lx + 3) || (x >= rx - 3 && x <= rx) || (y <= 45 && x >= lx && x <= rx)) {
          woodData[idx] = 242;
          woodData[idx + 1] = 242;
          woodData[idx + 2] = 242;
        }
      }
    }
  }
  const woodRes = detectBadmintonCourt({ width: W, height: H, data: woodData });
  assert.equal(woodRes.detected, true);

  // Empty reference vs person standing still in scan box
  const eng = new BadmintonCVEngine({ analysisWidth: W, analysisHeight: H });
  eng.setCourtTransform(Homography.createCourtTransform(woodRes.corners));
  eng._lastImageData = { width: W, height: H, data: woodData };
  eng.captureScanReference();

  const withPerson = new Uint8ClampedArray(woodData);
  for (let y = 55; y < 115; y++) {
    for (let x = 108; x < 134; x++) {
      const idx = (y * W + x) * 4;
      withPerson[idx] = 30;
      withPerson[idx + 1] = 65;
      withPerson[idx + 2] = 210;
    }
  }
  eng._lastImageData = { width: W, height: H, data: withPerson };
  const found = eng.detectPersonInScanBox({ x: 80, y: 20, w: 80, h: 100 });
  assert.ok(found !== null, 'Expected stationary person to be detected inside scan box');
  assert.ok(found.bbox.h > found.bbox.w);
});

test('validateFullBodyInBox rejects missing feet/head or out-of-box body and accepts complete full body', () => {
  const scanBox = { x: 180, y: 30, w: 280, h: 300 };

  // Missing ankles (legs cut off)
  const noAnkles = [
    { name: 'nose', x: 320, y: 60, score: 0.9 },
    { name: 'left_shoulder', x: 300, y: 100, score: 0.9 },
    { name: 'right_shoulder', x: 340, y: 100, score: 0.9 },
    { name: 'left_wrist', x: 290, y: 150, score: 0.8 },
    { name: 'left_hip', x: 305, y: 175, score: 0.9 },
    { name: 'right_hip', x: 335, y: 175, score: 0.9 },
    { name: 'left_knee', x: 305, y: 230, score: 0.8 }
  ];
  const r1 = validateFullBodyInBox(noAnkles, scanBox);
  assert.equal(r1.valid, false);
  assert.ok(r1.missingParts.includes('Chân/Bàn chân'));

  // Ankle outside bottom of scanBox
  const clippedFoot = [
    ...noAnkles,
    { name: 'left_ankle', x: 305, y: 350, score: 0.85 }
  ];
  const r2 = validateFullBodyInBox(clippedFoot, scanBox);
  assert.equal(r2.valid, false);

  // Complete full body inside scanBox
  const fullBody = [
    ...noAnkles,
    { name: 'left_ankle', x: 305, y: 295, score: 0.85 },
    { name: 'right_ankle', x: 335, y: 295, score: 0.85 }
  ];
  const r3 = validateFullBodyInBox(fullBody, scanBox);
  assert.equal(r3.valid, true);
});

test('TrackNetV3 tensor packing and heatmap peak decoding', () => {
  const w = 8;
  const h = 8;
  const planeSize = w * h;
  const bgPlanar = new Float32Array(3 * planeSize).fill(0.25);
  const frames = Array.from({ length: 8 }, (_, k) =>
    new Float32Array(3 * planeSize).fill((k + 1) * 0.05)
  );

  const tensor = buildTrackNetInputTensor(bgPlanar, frames, w, h);
  assert.equal(tensor.length, 32 * planeSize);
  assert.ok(Math.abs(tensor[0] - 0.25) < 1e-6);
  // Channels 27..31 must stay zero-padded
  for (let i = 27 * planeSize; i < 32 * planeSize; i++) {
    assert.equal(tensor[i], 0);
  }

  // Build 2-frame heatmap batch: frame 0 has peak near (5, 3), frame 1 below threshold
  const out = new Float32Array(2 * planeSize);
  out[3 * w + 5] = 0.9;
  out[3 * w + 4] = 0.3;
  out[1 * planeSize + 2 * w + 2] = 0.12;

  const decoded = decodeTrackNetHeatmaps(out, 2, w, h, 0.35);
  assert.equal(decoded.length, 2);
  assert.ok(decoded[0] !== null);
  assert.ok(decoded[0].x > 4.5 && decoded[0].x < 5.0);
  assert.ok(Math.abs(decoded[0].y - 3) < 1e-6);
  assert.ok(decoded[0].conf >= 0.89);
  assert.equal(decoded[1], null);
});

test('ShuttleKalmanFilter occlusion bridge, elongated smash streak tracking, and TrackNet ingest', () => {
  const kf = new ShuttleKalmanFilter();
  kf.update(100, 200, 0);
  kf.update(140, 190, 33);
  kf.update(180, 182, 66);

  // Simulate missed frame (occlusion / sky glare): Kalman continues forward prediction
  const pred = kf.stepMissing(99);
  assert.ok(pred !== null);
  assert.ok(pred.x > 180 && pred.x < 260, `Expected forward predicted x, got ${pred.x}`);
  assert.equal(pred.predicted, true);

  // Synthetic 240x135 frame CV engine with 4-corner court transform
  const W = 240;
  const H = 135;
  const engine = new BadmintonCVEngine({ analysisWidth: W, analysisHeight: H });
  const tf = Homography.createCourtTransform([
    { x: 40, y: 15 },
    { x: 200, y: 15 },
    { x: 230, y: 125 },
    { x: 10, y: 125 }
  ]);
  engine.setCourtTransform(tf);

  const makeBlankFrame = () => {
    const data = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < data.length; i += 4) {
      data[i] = 40;
      data[i + 1] = 60;
      data[i + 2] = 50;
      data[i + 3] = 255;
    }
    return { width: W, height: H, data };
  };

  const paintStreak = (img, x0, y0, lenX, thickY = 2) => {
    for (let dy = 0; dy < thickY; dy++) {
      for (let dx = 0; dx < lenX; dx++) {
        const px = Math.round(x0 + dx);
        const py = Math.round(y0 + dy);
        if (px >= 0 && px < img.width && py >= 0 && py < img.height) {
          const idx = (py * img.width + px) * 4;
          img.data[idx] = 250;
          img.data[idx + 1] = 250;
          img.data[idx + 2] = 245;
        }
      }
    }
  };

  // Warmup background frames then feed moving 20px elongated horizontal smash streak
  engine.processFrame(makeBlankFrame(), 0);
  engine.processFrame(makeBlankFrame(), 16);

  const f3 = makeBlankFrame();
  paintStreak(f3, 50, 50, 20, 2);
  engine.processFrame(f3, 33);

  const f4 = makeBlankFrame();
  paintStreak(f4, 80, 54, 20, 2);
  engine.processFrame(f4, 50);

  const f5 = makeBlankFrame();
  paintStreak(f5, 110, 58, 20, 2);
  const res = engine.processFrame(f5, 66);

  assert.ok(res.shuttle !== null, 'Expected elongated smash streak to be tracked');
  const stats = engine.getSummaryStats();
  assert.ok(
    stats.maxFlightSpeedKmh > 0 && stats.maxFlightSpeedKmh <= PHYSICS.MAX_SHUTTLE_SPEED_KMH,
    `Expected speed within physical limit, got ${stats.maxFlightSpeedKmh}`
  );

  // Verify TrackNet AI detections can be fused directly
  const ok = engine.ingestTrackNetDetections([
    { xNorm: 0.45, yNorm: 0.35, conf: 0.9, timestampMs: 100 },
    { xNorm: 0.55, yNorm: 0.40, conf: 0.92, timestampMs: 133 }
  ]);
  assert.ok(ok !== false);
  assert.ok(engine.shuttlePos !== null);
});

test('autoLockDetectedPlayers automatically locks near and far players for pre-recorded video', () => {
  const engine = new BadmintonCVEngine({ analysisWidth: 240, analysisHeight: 135, mode: 'singles' });
  const tf = Homography.createCourtTransform([
    { x: 40, y: 15 },
    { x: 200, y: 15 },
    { x: 230, y: 125 },
    { x: 10, y: 125 }
  ]);
  engine.setCourtTransform(tf);

  const candidates = [
    { courtPos: { x: 3.0, y: 10.2 }, bbox: { x: 105, y: 78, w: 20, h: 42 }, isAi: false },
    { courtPos: { x: 3.1, y: 2.8 }, bbox: { x: 110, y: 22, w: 12, h: 24 }, isAi: false }
  ];

  const lockedCount = engine.autoLockDetectedPlayers(candidates, 50);
  assert.equal(lockedCount, 2);
  assert.equal(engine.players.A.locked, true);
  assert.equal(engine.players.B.locked, true);
  assert.equal(engine.areAllPlayersLocked(), true);

  // Verify resetBackground() followed by processFrame() does not crash when video loops
  const blank = {
    width: 240,
    height: 135,
    data: new Uint8ClampedArray(240 * 135 * 4).fill(80)
  };
  engine.processFrame(blank, 66);
  engine.processFrame(blank, 100);
  engine.resetBackground();
  assert.doesNotThrow(() => {
    engine.processFrame(blank, 0);
    engine.processFrame(blank, 33);
  });
});

test('Smash event includes hitterLabel and TrackNet local model URL is configured', () => {
  const shuttleAiMod = require('../public/js/shuttle-ai');
  assert.equal(shuttleAiMod.LOCAL_MODEL_URL, '/models/tracknet3_fp32.onnx');

  const W = 240;
  const H = 135;
  const engine = new BadmintonCVEngine({ analysisWidth: W, analysisHeight: H });
  engine.setCourtTransform(
    Homography.createCourtTransform([
      { x: 60, y: 15 },
      { x: 180, y: 15 },
      { x: 220, y: 125 },
      { x: 20, y: 125 }
    ])
  );
  engine.setConfig({ smashThresholdKmh: 95 });
  engine.confirmScannedCandidate(
    'A1',
    { courtPos: { x: 3.0, y: 10.0 }, bbox: { x: 105, y: 82, w: 20, h: 38 }, isAi: false },
    0
  );

  // Simulate fast downward smash over 4 consecutive frames
  const events = [];
  engine._updateShuttleState({ px: 120, py: 25, area: 8, conf: 0.9, source: 'tracknet' }, 10, events);
  engine._updateShuttleState({ px: 120, py: 45, area: 8, conf: 0.9, source: 'tracknet' }, 43, events);
  engine._updateShuttleState({ px: 120, py: 70, area: 9, conf: 0.9, source: 'tracknet' }, 76, events);
  engine._updateShuttleState({ px: 120, py: 95, area: 10, conf: 0.9, source: 'tracknet' }, 109, events);
  engine._updateShuttleState({ px: 120, py: 118, area: 10, conf: 0.9, source: 'tracknet' }, 142, events);

  const smashEv = events.find((e) => e.type === 'smash');
  assert.ok(smashEv, 'Expected smash event to fire');
  assert.ok(typeof smashEv.hitterLabel === 'string' && smashEv.hitterLabel.length > 0);
});

test('CV engine rejects 1-2 noisy sparkles and small jitter without phantom speed or footsteps', () => {
  const engine = new BadmintonCVEngine({ analysisWidth: 240, analysisHeight: 135, mode: 'singles' });
  engine.setCourtTransform(
    Homography.createCourtTransform([
      { x: 60, y: 15 },
      { x: 180, y: 15 },
      { x: 220, y: 125 },
      { x: 20, y: 125 }
    ])
  );

  // Feed 2 random isolated bright blips jumping randomly across screen
  engine._updateShuttleState({ px: 40, py: 30, area: 6, conf: 0.5, source: 'cv' }, 10, []);
  engine._updateShuttleState({ px: 210, py: 110, area: 6, conf: 0.5, source: 'cv' }, 43, []);
  const stats = engine.getSummaryStats();
  assert.equal(stats.maxFlightSpeedKmh, 0, '2 isolated blips must not invent phantom speed');
  assert.equal(stats.smashCount, 0, '2 isolated blips must not fire phantom smash');
  assert.equal(stats.rallyShots, 0, '2 isolated blips must not count phantom rally shots');

  // Small 3cm sensor jitter on stationary player must yield 0 steps and 0 speed
  const tracker = new PlayerTracker('A', 'VĐV A', 'A');
  tracker.update({ x: 3.0, y: 10.0 }, { x: 100, y: 80, w: 20, h: 40 }, 0);
  tracker.update({ x: 3.03, y: 10.02 }, { x: 101, y: 80, w: 20, h: 40 }, 33);
  tracker.update({ x: 2.98, y: 9.99 }, { x: 99, y: 80, w: 20, h: 40 }, 66);
  assert.equal(tracker.steps, 0);
  assert.equal(tracker.currentSpeedMps, 0);

  // Strict AI full-body requirement rejects empty room without AI skeleton
  const check = engine.validateFullBodyInScanBox(
    { x: 50, y: 10, w: 120, h: 110 },
    validateFullBodyInBox,
    true
  );
  assert.equal(check.valid, false);
});

async function registerTestUserAndGetCookie(base, name, email, password = 'password123') {
  const res = await fetch(`${base}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, email, password })
  });
  const cookieHeader = (res.headers.get('set-cookie') || '').split(';')[0];
  const json = await res.json();
  return { res, cookie: cookieHeader, json };
}

test('Server POST /api/matches and DELETE /api/matches/:id round-trip cleans up record', async () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bv-test18-'));
  const { createServer } = require('../server');
  const srv = createServer({ dataDir: tmpDir });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const { cookie } = await registerTestUserAndGetCookie(base, 'Tester 18', 't18@example.com');
    const createRes = await fetch(`${base}/api/matches`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ mode: 'doubles', maxSmashKmh: 188 })
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.ok(created.match && created.match.id);

    const delRes = await fetch(`${base}/api/matches/${encodeURIComponent(created.match.id)}`, {
      method: 'DELETE',
      headers: { Cookie: cookie }
    });
    assert.equal(delRes.status, 200);

    const listRes = await fetch(`${base}/api/matches`, { headers: { Cookie: cookie } });
    const listData = await listRes.json();
    assert.equal(
      listData.matches.some((m) => m.id === created.match.id),
      false,
      'Deleted match should no longer appear in /api/matches'
    );
  } finally {
    await new Promise((resolve) => srv.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('In-court player filter excludes outside spectators while tracking tiny far-court players & rejecting zigzag shuttle noise', () => {
  const engine = new BadmintonCVEngine({ analysisWidth: 384, analysisHeight: 216 });
  engine.setMode('doubles');
  engine.setCourtTransform(
    Homography.createCourtTransform([
      { x: 108, y: 108 },
      { x: 276, y: 108 },
      { x: 345, y: 194 },
      { x: 38, y: 194 }
    ])
  );

  // Spectator outside sideline (x = 7.3m) must fail auto-lock; tiny far player (12px tall at y = 2.0m) must lock cleanly
  const locked = engine.autoLockDetectedPlayers(
    [
      { courtPos: { x: 7.3, y: 8.5 }, bbox: { x: 350, y: 140, w: 20, h: 42 }, isAi: false },
      { courtPos: { x: 2.2, y: 2.0 }, bbox: { x: 165, y: 112, w: 6, h: 12 }, isAi: false },
      { courtPos: { x: 4.5, y: 10.5 }, bbox: { x: 230, y: 150, w: 24, h: 48 }, isAi: false }
    ],
    50
  );
  assert.equal(locked, 2);
  assert.equal(engine.players.B1.locked, true);
  assert.equal(engine.players.A1.locked, true);

  // Erratic zigzag noise across 4 frames (not coherent arc) must not fire fake smash or shots
  engine._updateShuttleState({ px: 180, py: 90, area: 6, conf: 0.5, source: 'cv' }, 10, []);
  engine._updateShuttleState({ px: 200, py: 95, area: 6, conf: 0.5, source: 'cv' }, 43, []);
  engine._updateShuttleState({ px: 170, py: 88, area: 6, conf: 0.5, source: 'cv' }, 76, []);
  const resEvents = [];
  engine._updateShuttleState({ px: 210, py: 102, area: 6, conf: 0.5, source: 'cv' }, 109, resEvents);
  assert.equal(resEvents.filter((e) => e.type === 'smash').length, 0);
  assert.equal(engine.rallyShots, 0);

  // Blank frame with only upper ceiling lights (y < 24%) must not trigger false court detection
  const ceilW = 240, ceilH = 135;
  const ceilData = new Uint8ClampedArray(ceilW * ceilH * 4);
  for (let y = 0; y < ceilH; y++) {
    for (let x = 0; x < ceilW; x++) {
      const idx = (y * ceilW + x) * 4;
      const isCeilingLight = y >= 10 && y <= 24 && x >= 30 && x <= 210;
      ceilData[idx] = isCeilingLight ? 245 : 70;
      ceilData[idx + 1] = isCeilingLight ? 245 : 72;
      ceilData[idx + 2] = isCeilingLight ? 245 : 75;
      ceilData[idx + 3] = 255;
    }
  }
  const ceilCourt = detectBadmintonCourt({ width: ceilW, height: ceilH, data: ceilData });
  assert.equal(ceilCourt.detected, false);
});

test('Shuttle detector rejects white skirt/torso blob while fusing AI poses with far-court CV players', () => {
  const W = 240, H = 135;
  const engine = new BadmintonCVEngine({ analysisWidth: W, analysisHeight: H });
  engine.setMode('doubles');
  engine.setCourtTransform(
    Homography.createCourtTransform([
      { x: 64, y: 68 },
      { x: 176, y: 68 },
      { x: 220, y: 126 },
      { x: 20, y: 126 }
    ])
  );

  // Simulate frame with large moving white skirt (20x16px) -> must NOT be detected as shuttle
  engine._shuttleGrid = new Uint8Array(Math.ceil(W / 4) * Math.ceil(H / 4));
  for (let r = 20; r <= 23; r++) {
    for (let c = 25; c <= 29; c++) {
      engine._shuttleGrid[r * Math.ceil(W / 4) + c] = 5;
    }
  }
  const blankImg = new Uint8ClampedArray(W * H * 4).fill(240);
  const skirtCand = engine._detectShuttleCandidate(blankImg, W, H, Math.ceil(W / 4), Math.ceil(H / 4), 4);
  assert.equal(skirtCand, null, 'Large white clothing patch must be rejected as shuttle');

  // Verify AI near pose fusion preserves small far-court CV player candidates
  engine.setAIPoses(
    [{ footPx: { x: 140, y: 118 }, bbox: { x: 130, y: 80, w: 20, h: 38 }, keypoints: [] }],
    performance.now()
  );
  const farCv = {
    courtPos: { x: 2.2, y: 2.5 },
    bbox: { x: 100, y: 74, w: 6, h: 12 },
    area: 72,
    signature: null,
    isAi: false
  };
  engine._mergeAndAssignWithAiPoses([farCv], engine._aiPoses, { width: W, height: H, data: blankImg }, 100);
  assert.equal(engine.players.B1.pos !== null, true);
  assert.equal(engine.players.A1.pos !== null || engine.players.A2.pos !== null, true);
});

test('Court perspective validator, static floor-line _bgLum filter, manual focusShuttleAtPixel, and flat wall ghost rejection', () => {
  // 1. Reject parallel wall-tilted quad (both left and right lean right / / like tin wall skew)
  const tiltedWall = validateCourtPerspective(
    [
      { x: 140, y: 70 },
      { x: 340, y: 70 },
      { x: 300, y: 240 },
      { x: 100, y: 240 }
    ],
    480,
    270
  );
  assert.equal(tiltedWall.valid, false);

  // Accept symmetrical converging BWF perspective trapezoid
  const goodQuad = validateCourtPerspective(
    [
      { x: 140, y: 120 },
      { x: 340, y: 120 },
      { x: 430, y: 245 },
      { x: 50, y: 245 }
    ],
    480,
    270
  );
  assert.equal(goodQuad.valid, true);

  // 2. Uncovered static white painted floor line must NOT trigger false shuttle after player shadow moves away
  const W = 240, H = 135;
  const eng = new BadmintonCVEngine({ analysisWidth: W, analysisHeight: H });
  eng.setCourtTransform(
    Homography.createCourtTransform([
      { x: 64, y: 68 },
      { x: 176, y: 68 },
      { x: 220, y: 126 },
      { x: 20, y: 126 }
    ])
  );
  const makeFloorWithWhiteSpot = (spotLum) => {
    const d = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        const isSpot = x >= 118 && x <= 122 && y >= 88 && y <= 92;
        const v = isSpot ? spotLum : 90;
        d[i] = v; d[i + 1] = v; d[i + 2] = v; d[i + 3] = 255;
      }
    }
    return { width: W, height: H, data: d };
  };
  eng.processFrame(makeFloorWithWhiteSpot(235), 0);   // Empty court: static white line recorded in _bgLum
  eng.processFrame(makeFloorWithWhiteSpot(55), 33);   // Shadow covers static line
  eng.processFrame(makeFloorWithWhiteSpot(235), 66);  // Line uncovered -> must be rejected by dBg!
  const uncoveredRes = eng.processFrame(makeFloorWithWhiteSpot(235), 99);
  assert.equal(uncoveredRes.shuttle, null);

  // 3. focusShuttleAtPixel seeds Kalman and predictedPos cleanly
  eng.focusShuttleAtPixel(132, 74, 150);
  assert.equal(eng.predictedPos.x, 132);
  assert.equal(eng.predictedPos.y, 74);
  assert.equal(eng.kalman.initialized, true);

  // 4. Flat uniform gray wall/door patch is rejected as non-human ghost
  const flatGray = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < flatGray.length; i += 4) {
    flatGray[i] = 148; flatGray[i + 1] = 150; flatGray[i + 2] = 152; flatGray[i + 3] = 255;
  }
  assert.equal(eng._isEmptyCourtGhost({ width: W, height: H, data: flatGray }, { x: 80, y: 60, w: 18, h: 34 }), true);
});

test('Court polygon exclusion, anatomical foot extrapolation, and 3-point shuttle tracklet residual filter', () => {
  // 1. Polygon airspace check excludes upper-right bench/doorway outside tapered trapezoid
  const corners = [
    { x: 140, y: 120 },
    { x: 340, y: 120 },
    { x: 430, y: 245 },
    { x: 50, y: 245 }
  ];
  assert.equal(Homography.pointInPolygon(240, 180, corners), true);
  assert.equal(Homography.pointInPolygon(405, 130, corners), false); // upper-right bench outside sideline
  assert.equal(Homography.isInsideCourtAirspace(240, 75, corners, 270), true);
  assert.equal(Homography.isInsideCourtAirspace(415, 75, corners, 270), false); // outside tapered top-right airspace

  // 2. Anatomical foot extrapolation places ground oval at shoes when ankles are occluded
  const poseNoAnkles = [
    { name: 'left_shoulder', x: 200, y: 120, score: 0.9 },
    { name: 'right_shoulder', x: 224, y: 120, score: 0.9 },
    { name: 'left_hip', x: 204, y: 160, score: 0.9 },
    { name: 'right_hip', x: 220, y: 160, score: 0.9 },
    { name: 'left_knee', x: 204, y: 192, score: 0.85 }
  ];
  const footEst = extrapolateFootFromKeypoints(poseNoAnkles, 270);
  assert.ok(footEst && footEst.footPx.y >= 214, `Expected extrapolated shoe Y >= 214, got ${footEst && footEst.footPx.y}`);

  // 3. Sharp zigzag residual noise at frame 3 must reset acquisition instead of locking a phantom shuttle
  const eng = new BadmintonCVEngine({ analysisWidth: 480, analysisHeight: 270 });
  eng.setCourtTransform(Homography.createCourtTransform(corners));
  const evs = [];
  eng._updateShuttleState({ px: 200, py: 130, area: 6, conf: 0.6, source: 'cv' }, 10, evs);
  eng._updateShuttleState({ px: 225, py: 130, area: 6, conf: 0.6, source: 'cv' }, 43, evs);
  eng._updateShuttleState({ px: 245, py: 170, area: 6, conf: 0.6, source: 'cv' }, 76, evs); // bent >20px off collinear flight
  assert.equal(eng.shuttlePos, null);
});

test('AI shoe anchor overrides clipped CV torso height, preserves footPx in summaries, and filters seated outer spectators', () => {
  const W = 480, H = 270;
  const eng = new BadmintonCVEngine({ analysisWidth: W, analysisHeight: H });
  eng.setMode('doubles');
  eng.setCourtTransform(
    Homography.createCourtTransform([
      { x: 115, y: 150 },
      { x: 345, y: 150 },
      { x: 403, y: 248 },
      { x: 57, y: 248 }
    ])
  );

  // Simulated near player: CV motion blob clipped at thighs (y=198), while AI COCO-SSD/MoveNet shoe foot is y=232
  const cvShortBlob = {
    courtPos: eng.transform.toMeters(220, 198),
    bbox: { x: 205, y: 145, w: 30, h: 53 },
    footPx: { x: 220, y: 198 },
    area: 1590,
    isAi: false
  };
  const aiShoePose = {
    footPx: { x: 222, y: 232 },
    bbox: { x: 206, y: 142, w: 32, h: 90 },
    keypoints: []
  };
  // Seated bench spectator near outer right sideline (low aspect 1.05 at x=5.9m) must be ignored
  const seatedSpectator = {
    footPx: { x: 392, y: 242 },
    bbox: { x: 374, y: 222, w: 36, h: 20 },
    keypoints: []
  };

  const blankImg = new Uint8ClampedArray(W * H * 4).fill(120);
  eng._mergeAndAssignWithAiPoses([cvShortBlob], [aiShoePose, seatedSpectator], { width: W, height: H, data: blankImg }, 100);
  const sum = eng.getPlayerSummaries();
  const activeA = sum.A1.footPx ? sum.A1 : sum.A2;
  assert.ok(activeA && activeA.footPx, 'Expected active near player to expose footPx');
  assert.ok(activeA.footPx.y >= 225, `Expected ground footPx near shoe y>=225, got ${activeA.footPx.y}`);

  // Seated spectator slot on right side must remain empty
  const otherA = sum.A1.footPx ? sum.A2 : sum.A1;
  assert.equal(otherA.footPx, null, 'Seated spectator at outer sideline must not lock a player slot');
});

test('Live 0ms CV tracks between AI ticks without freezing behind stale AI frames and enforces mid-air drag', () => {
  const eng = new BadmintonCVEngine({ analysisWidth: 480, analysisHeight: 270 });
  eng.setMode('doubles');
  eng.setCourtTransform(
    Homography.createCourtTransform([
      { x: 115, y: 150 },
      { x: 345, y: 150 },
      { x: 403, y: 248 },
      { x: 57, y: 248 }
    ])
  );

  // Physics mid-air drag cap keeps un-struck shuttle speed monotonic (<= 1.03x)
  assert.ok(PHYSICS.MAX_MIDAIR_ACCEL_RATIO <= 1.03);

  // When setAIPoses is called, _aiPoseApplied resets to false so the next frame consumes it once, then live CV takes over smoothly
  eng.setAIPoses([{ footPx: { x: 200, y: 225 }, bbox: { x: 185, y: 140, w: 30, h: 85 }, keypoints: [] }], 50);
  assert.equal(eng._aiPoseApplied, false);

  const blank = { width: 480, height: 270, data: new Uint8ClampedArray(480 * 270 * 4).fill(90) };
  eng.processFrame(blank, 0);
  eng.processFrame(blank, 66);
  assert.equal(eng._aiPoseApplied, true);
});

test('validateFullBodyInBox computes live partial % as body parts are detected inside B1 scan frame', () => {
  const box = { x: 130, y: 20, w: 220, h: 220 };

  // Head + shoulders only (like close-up webcam) -> 2/6 parts = 28%, valid=false
  const headAndShoulders = [
    { name: 'nose', x: 240, y: 120, score: 0.9 },
    { name: 'left_shoulder', x: 200, y: 185, score: 0.85 },
    { name: 'right_shoulder', x: 280, y: 185, score: 0.85 }
  ];
  const r2 = validateFullBodyInBox(headAndShoulders, box);
  assert.equal(r2.valid, false);
  assert.equal(r2.partCount, 2);
  assert.ok(r2.partPercent >= 25 && r2.partPercent <= 32, `Expected ~28%, got ${r2.partPercent}`);
  assert.deepEqual(r2.detectedParts, ['Đầu/Mặt', 'Vai']);

  // Upper body + arms + hips (4/6 parts) -> 57%, valid=false
  const upper4 = [
    ...headAndShoulders,
    { name: 'left_elbow', x: 180, y: 205, score: 0.7 },
    { name: 'left_hip', x: 215, y: 225, score: 0.8 },
    { name: 'right_hip', x: 265, y: 225, score: 0.8 }
  ];
  const r4 = validateFullBodyInBox(upper4, box);
  assert.equal(r4.valid, false);
  assert.equal(r4.partCount, 4);
  assert.ok(r4.partPercent >= 50 && r4.partPercent <= 62, `Expected ~57%, got ${r4.partPercent}`);

  // Full 6/6 parts inside scanBox with sufficient height -> 100%, valid=true
  const full6 = [
    { name: 'nose', x: 240, y: 40, score: 0.9 },
    { name: 'left_shoulder', x: 210, y: 75, score: 0.85 },
    { name: 'right_shoulder', x: 270, y: 75, score: 0.85 },
    { name: 'left_wrist', x: 195, y: 115, score: 0.8 },
    { name: 'left_hip', x: 220, y: 125, score: 0.8 },
    { name: 'right_hip', x: 260, y: 125, score: 0.8 },
    { name: 'left_knee', x: 220, y: 170, score: 0.8 },
    { name: 'left_ankle', x: 220, y: 215, score: 0.85 }
  ];
  const r6 = validateFullBodyInBox(full6, box);
  assert.equal(r6.valid, true);
  assert.equal(r6.partCount, 6);
  assert.equal(r6.partPercent, 100);
});

test('WebM Duration patcher + HTTP 206 range + PlayerTracker recovery + anti-glint shuttle', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { createServer } = require('../server');

  // 1. Minimal Chromium-like EBML + Segment(unknown size) + Info(size=7: TimecodeScale 1000000) without Duration
  const raw = new Uint8Array([
    0x1a, 0x45, 0xdf, 0xa3, 0x84, 0x42, 0x86, 0x81, 0x01, // EBML header (9 bytes)
    0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, // Segment unknown
    0x15, 0x49, 0xa9, 0x66, 0x87, // Info (size=7)
    0x2a, 0xd7, 0xb1, 0x83, 0x0f, 0x42, 0x40 // TimecodeScale = 1000000
  ]);
  const patchedAb = patchWebmBufferDuration(raw.buffer, 12340);
  const patched = new Uint8Array(patchedAb);
  assert.equal(patched.length, raw.length + 11);
  // Info VINT size updated from 0x87 (7) -> 0x92 (18)
  assert.equal(patched[25], 0x92);
  // Duration element 0x44 0x89 0x88 + float64 BE(12340)
  assert.equal(patched[33], 0x44);
  assert.equal(patched[34], 0x89);
  assert.equal(patched[35], 0x88);
  const dv = new DataView(patchedAb, 36, 8);
  assert.equal(dv.getFloat64(0, false), 12340);

  // 2. Server POST /api/videos + GET /api/videos/:name with HTTP Range -> 206 Partial Content
  const os = require('os');
  const tmpDir26 = fs.mkdtempSync(path.join(os.tmpdir(), 'bv-test26-'));
  const srv = createServer({ dataDir: tmpDir26 });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  const base = `http://127.0.0.1:${port}`;
  try {
    const { cookie } = await registerTestUserAndGetCookie(base, 'Range Tester', 'range26@example.com');
    const upRes = await fetch(`${base}/api/videos`, {
      method: 'POST',
      headers: { 'Content-Type': 'video/webm', Cookie: cookie },
      body: Buffer.from(patched)
    });
    assert.equal(upRes.status, 201);
    const upJson = await upRes.json();
    const rangeRes = await fetch(`${base}${upJson.url}`, {
      headers: { Range: 'bytes=0-3', Cookie: cookie }
    });
    assert.equal(rangeRes.status, 206);
    assert.equal(rangeRes.headers.get('accept-ranges'), 'bytes');
    assert.equal(rangeRes.headers.get('content-range'), `bytes 0-3/${patched.length}`);
    const chunk = new Uint8Array(await rangeRes.arrayBuffer());
    assert.deepEqual(Array.from(chunk), [0x1a, 0x45, 0xdf, 0xa3]);
  } finally {
    await new Promise((resolve) => srv.close(resolve));
    fs.rmSync(tmpDir26, { recursive: true, force: true });
  }

  // 3. PlayerTracker.update filters 1-frame jump noise and recovers cleanly on 2nd confirmed AI frame
  const tr = new PlayerTracker('A1', 'VĐV A', '#38bdf8');
  tr.update({ x: 1.5, y: 10.5 }, { x: 130, y: 150, w: 20, h: 50 }, 1000, true, { x: 140, y: 200 });
  tr.update({ x: 4.0, y: 11.2 }, { x: 290, y: 160, w: 20, h: 50 }, 1050, true, { x: 300, y: 210 });
  tr.update({ x: 4.02, y: 11.22 }, { x: 291, y: 160, w: 20, h: 50 }, 1100, true, { x: 301, y: 210 });
  assert.ok(tr.pos.x > 3.5, `Expected AI recovery snap without deadlock, got x=${tr.pos.x}`);

  // 4. Anti-glint: slow 3-frame creeping white edge (<12px total span) must not lock as flying shuttle
  const cv = new BadmintonCVEngine({ analysisWidth: 384, analysisHeight: 216 });
  cv.setCourtTransform(
    Homography.createCourtTransform([
      { x: 108, y: 54 },
      { x: 276, y: 54 },
      { x: 345, y: 194 },
      { x: 38, y: 194 }
    ])
  );
  cv._updateShuttleState({ px: 60, py: 180, area: 4, conf: 0.7, source: 'cv' }, 1000, []);
  cv._updateShuttleState({ px: 64, py: 182, area: 4, conf: 0.7, source: 'cv' }, 1040, []);
  cv._updateShuttleState({ px: 68, py: 184, area: 4, conf: 0.7, source: 'cv' }, 1080, []);
  assert.ok(cv._coherentShuttleFrames < 3, `Expected <3 coherent frames on 8px slow glint, got ${cv._coherentShuttleFrames}`);
  assert.equal(cv.shuttlePos, null);
});

test('WebM SeekHead+Cues indexing, shoe-anchored ring persistence, and sock/ankle shuttle exclusion', () => {
  // 1. Real multi-cluster WebM receives Duration + SeekHead (0x114D9B74) + Cues (0x1C53BB6B)
  const rawWithClusters = new Uint8Array([
    0x1a, 0x45, 0xdf, 0xa3, 0x84, 0x42, 0x86, 0x81, 0x01, // EBML Header
    0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, // Segment (unknown)
    0x15, 0x49, 0xa9, 0x66, 0x87, 0x2a, 0xd7, 0xb1, 0x83, 0x0f, 0x42, 0x40, // Info (TimecodeScale 1ms)
    // Cluster 0 @ timecode 0
    0x1f, 0x43, 0xb6, 0x75, 0x84, 0xe7, 0x81, 0x00, 0xa3, 0x00,
    // Cluster 1 @ timecode 500 (0x01F4)
    0x1f, 0x43, 0xb6, 0x75, 0x85, 0xe7, 0x82, 0x01, 0xf4, 0xa3, 0x00
  ]);
  const indexed = new Uint8Array(patchWebmBufferDuration(rawWithClusters.buffer, 1000));
  const hasIdx = (seq) => {
    for (let i = 0; i <= indexed.length - seq.length; i++) {
      if (seq.every((b, j) => indexed[i + j] === b)) return true;
    }
    return false;
  };
  assert.equal(hasIdx([0x44, 0x89]), true, 'Duration element present');
  assert.equal(hasIdx([0x11, 0x4d, 0x9b, 0x74]), true, 'SeekHead index present');
  assert.equal(hasIdx([0x1c, 0x53, 0xbb, 0x6b]), true, 'Cues cluster seek table present');

  // 2. Clipped CV skirt blob preserves AI-anchored shoe ring (does not snap up onto skirt/thighs)
  const tr = new PlayerTracker('A1', 'A1', '#38bdf8');
  tr.update({ x: 2.2, y: 10.5 }, { x: 180, y: 140, w: 30, h: 90 }, 1000, true, { x: 195, y: 232 });
  // Next CV tick sees clipped upper-body + white skirt stopping at y=190 (h=46)
  tr.update({ x: 2.25, y: 9.8 }, { x: 182, y: 144, w: 28, h: 46 }, 1033, false, null);
  assert.ok(tr.footPx.y >= 225, `Expected floor ring to stay near shoes (>=225), got ${tr.footPx.y}`);

  // 3. White socks/shoes remain excluded from shuttle tracking even after _coherentShuttleFrames >= 3
  const eng = new BadmintonCVEngine({ analysisWidth: 416, analysisHeight: 234 });
  eng.setMode('doubles');
  eng.setCourtTransform(
    Homography.createCourtTransform([
      { x: 100, y: 120 },
      { x: 316, y: 120 },
      { x: 380, y: 218 },
      { x: 36, y: 218 }
    ])
  );
  eng.players.A1.update({ x: 3.1, y: 11.2 }, { x: 185, y: 120, w: 36, h: 92 }, 1000, true, { x: 203, y: 212 });
  eng._coherentShuttleFrames = 5;
  // Pixel on white ankle/sock inside player feet must be excluded!
  assert.equal(eng._isInsidePlayerBody(203, 200), true, 'Lower ankle/sock must remain excluded after shuttle lock');
  // High flying shuttle clearly above player head must NOT be excluded!
  assert.equal(eng._isInsidePlayerBody(203, 72), false, 'High airborne shuttle above head must be trackable');
});

test('Bidirectional smash detection, shotVector velocity trajectory, and per-player half-court hit attribution', () => {
  const eng = new BadmintonCVEngine({ analysisWidth: 416, analysisHeight: 234 });
  eng.setMode('doubles');
  eng.setCourtTransform(
    Homography.createCourtTransform([
      { x: 100, y: 120 },
      { x: 316, y: 120 },
      { x: 380, y: 218 },
      { x: 36, y: 218 }
    ])
  );
  eng.players.A1.update({ x: 3.1, y: 11.4 }, { x: 195, y: 135, w: 30, h: 75 }, 0, true);
  eng.players.B1.update({ x: 3.0, y: 2.1 }, { x: 192, y: 92, w: 18, h: 36 }, 0, true);

  // Near-court player A1 smashes upward/deep across net (vyPx < 0) at ~180+ km/h
  const evs = [];
  eng._updateShuttleState({ px: 210, py: 205, area: 8, conf: 0.9, isStreak: true, source: 'cv' }, 100, evs);
  eng._updateShuttleState({ px: 209, py: 184, area: 9, conf: 0.9, isStreak: true, source: 'cv' }, 133, evs);
  eng._updateShuttleState({ px: 208, py: 158, area: 10, conf: 0.9, isStreak: true, source: 'cv' }, 166, evs);
  eng._updateShuttleState({ px: 207, py: 134, area: 9, conf: 0.9, isStreak: true, source: 'cv' }, 199, evs);

  assert.ok(eng.lastShotVector && eng.lastShotVector.points.length >= 2, 'shotVector trajectory polyline recorded');
  assert.ok(eng.players.A1.hits >= 1, `Expected A1 hits >= 1, got ${eng.players.A1.hits}`);
  assert.ok(
    evs.some((e) => e.type === 'smash' && e.speedKmh >= 115),
    `Expected near->far smash event to trigger cleanly, got ${JSON.stringify(evs)}`
  );
});

test('Pixel-vertical body merge prevents skirt-to-far split and enforces anti-overlap teammate separation', () => {
  const eng = new BadmintonCVEngine({ analysisWidth: 416, analysisHeight: 234 });
  eng.setMode('doubles');
  eng.setCourtTransform(
    Homography.createCourtTransform([
      { x: 110, y: 120 },
      { x: 306, y: 120 },
      { x: 375, y: 218 },
      { x: 42, y: 218 }
    ])
  );

  // One player split visually into upper torso+skirt (y=105..148) and lower sneakers (y=152..185) at same X=168
  const rawSplit = [
    {
      bbox: { x: 155, y: 105, w: 26, h: 43 },
      footPx: { x: 168, y: 148 },
      courtPos: eng.transform.toMeters(168, 148),
      area: 1118,
      isAi: false
    },
    {
      bbox: { x: 156, y: 152, w: 24, h: 33 },
      footPx: { x: 168, y: 185 },
      courtPos: eng.transform.toMeters(168, 185),
      area: 792,
      isAi: false
    }
  ];
  const merged = eng._mergeCloseCandidates(rawSplit, 0.92);
  assert.equal(merged.length, 1, `Expected skirt and shoes of same person to merge cleanly, got ${merged.length}`);
  assert.equal(merged[0].footPx.y, 185);

  // Two locked near slots must not collapse onto 2 closely spaced noise blobs under 1 player
  eng.players.A1.lock({ x: 1.8, y: 10.5 }, { x: 155, y: 105, w: 26, h: 80 }, null, 100);
  eng.players.A2.lock({ x: 4.4, y: 10.6 }, { x: 255, y: 108, w: 26, h: 80 }, null, 100);
  eng._assignCandidatesToSlots(
    [
      {
        bbox: { x: 155, y: 105, w: 26, h: 80 },
        footPx: { x: 168, y: 185 },
        courtPos: { x: 1.82, y: 10.5 },
        area: 2080,
        isAi: true
      },
      {
        bbox: { x: 162, y: 110, w: 22, h: 74 },
        footPx: { x: 173, y: 184 },
        courtPos: { x: 1.98, y: 10.48 },
        area: 1628,
        isAi: true
      }
    ],
    140
  );
  // A2 on the right must stay near x=4.4 (not pile onto A1 at x=1.98!)
  assert.ok(eng.players.A2.pos.x > 3.8, `Expected A2 to stay separated from A1, got x=${eng.players.A2.pos.x}`);
});

test('Low-angle perspective guard stops near-player skirt/torso fragments from hijacking far Team B slots', () => {
  const eng = new BadmintonCVEngine({ analysisWidth: 416, analysisHeight: 234 });
  eng.setMode('doubles');
  eng.setCourtTransform(
    Homography.createCourtTransform([
      { x: 100, y: 120 },
      { x: 316, y: 120 },
      { x: 380, y: 218 },
      { x: 36, y: 218 }
    ])
  );

  // Near player A2 (tall silhouette h=104), a trapped skirt fragment (inside A2's bbox!) that projects y=5.8m,
  // and one genuine far player B1 (short h=34px) across the net at x=2.2m, y=2.1m.
  eng._assignCandidatesToSlots(
    [
      {
        bbox: { x: 140, y: 92, w: 34, h: 104 },
        footPx: { x: 157, y: 196 },
        courtPos: { x: 1.85, y: 10.2 },
        area: 3536,
        isAi: true
      },
      {
        bbox: { x: 144, y: 118, w: 26, h: 40 },
        footPx: { x: 157, y: 158 },
        courtPos: { x: 1.85, y: 5.8 },
        area: 1040,
        isAi: false
      },
      {
        bbox: { x: 220, y: 102, w: 16, h: 34 },
        footPx: { x: 228, y: 136 },
        courtPos: { x: 3.8, y: 2.1 },
        area: 544,
        isAi: false
      }
    ],
    200
  );

  assert.equal(eng.players.B1.pos, null, 'Trapped near-player skirt fragment must not claim far slot B1');
  assert.ok(eng.players.B2.pos && Math.abs(eng.players.B2.pos.x - 3.8) < 0.3, 'Genuine far-right player B2 should lock cleanly');
});

test('High-res 720p shuttleImageData Pass 2 scaling, low-lum feather fix, and MHT distractor immunity', () => {
  const AW = 416;
  const AH = 234;
  const SW = 720;
  const SH = 405;
  const eng = new BadmintonCVEngine({ analysisWidth: AW, analysisHeight: AH, mode: 'singles' });
  eng.setCourtTransform(
    Homography.createCourtTransform([
      { x: 90, y: 78 },
      { x: 326, y: 78 },
      { x: 392, y: 222 },
      { x: 24, y: 222 }
    ])
  );

  const makeFrame = (w, h, bg = 45) => {
    const d = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < d.length; i += 4) {
      d[i] = bg;
      d[i + 1] = bg + 6;
      d[i + 2] = bg;
      d[i + 3] = 255;
    }
    return { width: w, height: h, data: d };
  };

  const paintSpot = (img, cx, cy, radius, val) => {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (dx * dx + dy * dy > radius * radius) continue;
        const x = Math.round(cx + dx);
        const y = Math.round(cy + dy);
        if (x >= 0 && x < img.width && y >= 0 && y < img.height) {
          const idx = (y * img.width + x) * 4;
          img.data[idx] = val;
          img.data[idx + 1] = val;
          img.data[idx + 2] = val;
        }
      }
    }
  };

  // Warmup background with blank base (416x234) and high-res (720x405) shuttle buffers
  eng.processFrame(makeFrame(AW, AH), 0, makeFrame(SW, SH));
  eng.processFrame(makeFrame(AW, AH), 16, makeFrame(SW, SH));

  // Real shuttle has subtle indoor brightness (120 < old 125 centroid floor bug!) while bright distractors (250) flash randomly elsewhere
  const shuttlePath720 = [
    { t: 33, sx: 260, sy: 140, dx: 470, dy: 255 },
    { t: 66, sx: 295, sy: 130, dx: 575, dy: 205 },
    { t: 99, sx: 330, sy: 120, dx: 410, dy: 285 }
  ];

  let lastRes = null;
  for (const step of shuttlePath720) {
    const hiRes = makeFrame(SW, SH);
    paintSpot(hiRes, step.sx, step.sy, 2, 120); // Subtle moving shuttle ONLY in 720p buffer
    paintSpot(hiRes, step.dx, step.dy, 3, 250); // Bright jumping distractor on same frame
    lastRes = eng.processFrame(makeFrame(AW, AH), step.t, hiRes);
  }

  const expectedAx = (330 * AW) / SW; // ~190.67
  const expectedAy = (120 * AH) / SH; // ~69.33
  assert.ok(lastRes && lastRes.shuttle !== null, 'MHT + 720p shuttleImageData should lock onto subtle coherent shuttle trajectory');
  const distToExpected = Math.hypot(lastRes.shuttle.px - expectedAx, lastRes.shuttle.py - expectedAy);
  assert.ok(
    distToExpected < 14,
    `Expected scaled shuttle near (${expectedAx.toFixed(1)}, ${expectedAy.toFixed(1)}), got (${lastRes.shuttle.px.toFixed(1)}, ${lastRes.shuttle.py.toFixed(1)}), err=${distToExpected.toFixed(1)}`
  );
  assert.ok(eng.currentSpeedKmh >= 18, `Expected valid shuttle flight speed >= 18 km/h, got ${eng.currentSpeedKmh}`);
});

test('v29 autoLock & slot self-healing keep Team B on far players, guard PlayerTracker bbox on outliers, and preserve overhead shuttle launches', () => {
  const AW = 416;
  const AH = 234;
  const eng = new BadmintonCVEngine({ analysisWidth: AW, analysisHeight: AH });
  eng.setMode('doubles');
  eng.setCourtTransform(
    Homography.createCourtTransform([
      { x: 100, y: 80 },
      { x: 316, y: 80 },
      { x: 392, y: 226 },
      { x: 24, y: 226 }
    ])
  );

  // 1. autoLockDetectedPlayers must NOT lock a near player's raised arm/skirt fragment (same X column) into Team B
  eng.autoLockDetectedPlayers(
    [
      { bbox: { x: 145, y: 118, w: 34, h: 98 }, footPx: { x: 162, y: 216 }, courtPos: { x: 1.9, y: 10.1 }, area: 3332, isAi: false },
      { bbox: { x: 148, y: 102, w: 22, h: 32 }, footPx: { x: 159, y: 134 }, courtPos: { x: 1.9, y: 5.4 }, area: 704, isAi: false },
      { bbox: { x: 222, y: 92, w: 15, h: 32 }, footPx: { x: 229.5, y: 124 }, courtPos: { x: 3.7, y: 2.3 }, area: 480, isAi: false }
    ],
    100
  );
  assert.equal(eng.players.B1.locked, false, 'Occluded near-player raised arm fragment must not lock into far slot B1');
  assert.ok(eng.players.B2.locked && eng.players.B2.pos.y < 3.5, 'Genuine far player B2 should lock cleanly');

  // 2. Self-healing: if a far slot was hijacked onto net height, verified AI pose far back reclaims it and locks onto real player
  eng.players.B1.lock({ x: 1.9, y: 5.9 }, { x: 148, y: 112, w: 22, h: 32 }, [120, 120, 120], 110, null);
  eng.players.B1.lastAiTimeMs = -Infinity;
  eng._assignCandidatesToSlots(
    [
      { bbox: { x: 145, y: 118, w: 34, h: 98 }, footPx: { x: 162, y: 216 }, courtPos: { x: 1.9, y: 10.1 }, area: 3332, isAi: true },
      { bbox: { x: 164, y: 90, w: 14, h: 30 }, footPx: { x: 171, y: 120 }, courtPos: { x: 2.1, y: 2.2 }, area: 420, isAi: true },
      { bbox: { x: 222, y: 92, w: 15, h: 32 }, footPx: { x: 229.5, y: 124 }, courtPos: { x: 3.7, y: 2.3 }, area: 480, isAi: true }
    ],
    1800
  );
  assert.ok(eng.players.B1.pos && eng.players.B1.pos.y < 3.5, `Trapped B1 slot should self-heal onto real far AI player (got y=${eng.players.B1.pos && eng.players.B1.pos.y})`);

  // 3. PlayerTracker outlier guard must not overwrite rawBbox/footPx when rejecting a >1.35m CV spike
  const prevBox = { ...eng.players.A2.rawBbox };
  eng.players.A2.update({ x: 4.9, y: 10.1 }, { x: 310, y: 118, w: 30, h: 90 }, 1850, false, { x: 325, y: 208 });
  assert.equal(eng.players.A2.rawBbox.x, prevBox.x, 'Rejected >1.35m CV jump must not corrupt player rawBbox');

  // 4. Overhead shuttle launch right above near player A1 head height must NOT be swallowed by body mask
  eng.players.B1.footPx = { x: 260, y: 118 };
  eng.players.B1.rawBbox = { x: 253, y: 88, w: 14, h: 30 };
  eng._coherentShuttleFrames = 0;
  assert.equal(eng._isInsidePlayerBody(162, 124), false, 'Overhead shuttle near near-player head height should pass body mask cleanly');
  assert.equal(eng._isInsidePlayerBody(162, 200), true, 'Sock/ankle zone at foot level must stay strictly excluded');
});

test('v40 Server reports bundled FP16 TrackNetV3 model and serves custom replay player without native controls', async () => {
  const fs = require('fs');
  const path = require('path');
  const { createServer } = require('../server');
  const srv = createServer();
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const infoRes = await fetch(`${base}/api/server-info`);
    assert.equal(infoRes.status, 200);
    const info = await infoRes.json();
    assert.equal(info.localModelAvailable, true, '/api/server-info should report local FP16 TrackNetV3 ONNX model available');

    const headRes = await fetch(`${base}/models/tracknet3_fp16.onnx`, { method: 'GET' });
    assert.equal(headRes.status, 200);
    await headRes.arrayBuffer();

    const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    assert.ok(html.includes('id="replayVideoEl"'), 'Replay video element exists');
    assert.equal(
      /<video[^>]*id="replayVideoEl"[^>]*\bcontrols\b/.test(html),
      false,
      'Replay video must not duplicate native controls bar'
    );
    assert.ok(html.includes('id="btnStepBack"') && html.includes('id="btnStepFwd"') && html.includes('id="btnReplayFullscreen"'));
  } finally {
    await new Promise((resolve) => srv.close(resolve));
  }
});

test('v44 Streaming POST /api/videos + HTTP 206 range + DELETE match cleans up video file on Windows cleanly', async () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bv-test34-'));
  const { createServer } = require('../server');
  const srv = createServer({ dataDir: tmpDir });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const { cookie } = await registerTestUserAndGetCookie(base, 'Video Owner', 'vid@example.com');
    const sampleBuf = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08]);
    const upRes = await fetch(`${base}/api/videos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-Video-Ext': 'webm', Cookie: cookie },
      body: sampleBuf
    });
    assert.equal(upRes.status, 201);
    const upJson = await upRes.json();
    assert.ok(upJson.ok && upJson.filename && upJson.bytes === sampleBuf.length);

    const rangeRes = await fetch(`${base}${upJson.url}`, { headers: { Range: 'bytes=0-3', Cookie: cookie } });
    assert.equal(rangeRes.status, 206);
    const slice = Buffer.from(await rangeRes.arrayBuffer());
    assert.equal(slice.length, 4);

    const mRes = await fetch(`${base}/api/matches`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ mode: 'doubles', maxSmashKmh: 150, videoFilename: upJson.filename, videoUrl: upJson.url })
    });
    assert.equal(mRes.status, 201);
    const { match } = await mRes.json();

    const delRes = await fetch(`${base}/api/matches/${encodeURIComponent(match.id)}`, {
      method: 'DELETE',
      headers: { Cookie: cookie }
    });
    assert.equal(delRes.status, 200);
    const vidPath = path.join(tmpDir, 'videos', upJson.filename);
    assert.equal(fs.existsSync(vidPath), false, 'Uploaded test video file should be deleted cleanly from disk');
  } finally {
    await new Promise((resolve) => srv.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('VPS production hardening: cache headers for SW/ONNX and valid PM2 ecosystem config', async () => {
  const eco = require('../ecosystem.config.js');
  assert.ok(Array.isArray(eco.apps) && eco.apps[0].name === 'badminton-vision');
  assert.equal(eco.apps[0].env_production.DISABLE_LOCAL_HTTPS, '1');
  assert.equal(eco.apps[0].env_production.HOST, '127.0.0.1');

  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bv-test35-'));
  const { createServer } = require('../server');
  const srv = createServer({ dataDir: tmpDir });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const swRes = await fetch(`${base}/sw.js`);
    assert.equal(swRes.status, 200);
    assert.equal(swRes.headers.get('cache-control'), 'no-cache');
    await swRes.text();

    const cssRes = await fetch(`${base}/css/styles.css?v=47`);
    assert.equal(cssRes.status, 200);
    assert.equal(cssRes.headers.get('cache-control'), 'no-cache');
    await cssRes.text();

    const jsRes = await fetch(`${base}/js/app.js?v=47`);
    assert.equal(jsRes.status, 200);
    assert.equal(jsRes.headers.get('cache-control'), 'no-cache');
    await jsRes.text();

    const onnxRes = await fetch(`${base}/models/tracknet3_fp16.onnx`);
    assert.equal(onnxRes.status, 200);
    assert.equal(onnxRes.headers.get('cache-control'), 'public, max-age=604800');
    await onnxRes.arrayBuffer();
  } finally {
    await new Promise((resolve) => srv.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Cloud room isolation separates matches per roomId and blocks cross-room DELETE with 403', async () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'Dockerfile')), 'Dockerfile must exist for Koyeb/Docker Cloud Free deploy');
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'render.yaml')), 'render.yaml must exist for Render Free deploy');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bv-test36-'));
  const { createServer } = require('../server');
  const srv = createServer({ dataDir: tmpDir });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const { cookie } = await registerTestUserAndGetCookie(base, 'Room Owner', 'room@example.com');
    const createA = await fetch(`${base}/api/matches?room=clubA`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ mode: 'doubles', maxSmashKmh: 175, roomId: 'clubA' })
    });
    assert.equal(createA.status, 201);
    const { match: mA } = await createA.json();
    assert.equal(mA.roomId, 'clubA');

    const listA = await (await fetch(`${base}/api/matches?room=clubA`, { headers: { Cookie: cookie } })).json();
    const listB = await (await fetch(`${base}/api/matches?room=clubB`, { headers: { Cookie: cookie } })).json();
    assert.equal(listA.matches.some((m) => m.id === mA.id), true, 'clubA should see its own match');
    assert.equal(listB.matches.some((m) => m.id === mA.id), false, 'clubB must NOT see clubA match');

    const crossDel = await fetch(`${base}/api/matches/${encodeURIComponent(mA.id)}?room=clubB`, {
      method: 'DELETE',
      headers: { Cookie: cookie }
    });
    assert.equal(crossDel.status, 403, 'Deleting another room match must return 403');

    const cleanDel = await fetch(`${base}/api/matches/${encodeURIComponent(mA.id)}?room=clubA`, {
      method: 'DELETE',
      headers: { Cookie: cookie }
    });
    assert.equal(cleanDel.status, 200);
  } finally {
    await new Promise((resolve) => srv.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Auth & Google Sign-In strictly enforce per-account video and match ownership (401 unauth, 403 cross-user)', async () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bv-auth-'));
  const { createServer } = require('../server');
  const MOCK_CLIENT_ID = 'mock-google-client-123.apps.googleusercontent.com';

  const srv = createServer({
    dataDir: tmpDir,
    googleClientId: MOCK_CLIENT_ID,
    verifyGoogleToken: async (credential) => {
      if (credential === 'valid-google-token-user-b') {
        return {
          aud: MOCK_CLIENT_ID,
          sub: 'google-sub-999',
          email: 'googleplayer@gmail.com',
          email_verified: 'true',
          name: 'Google Smasher',
          picture: 'https://example.com/avatar.png',
          exp: Math.floor(Date.now() / 1000) + 3600
        };
      }
      throw new Error('Bad Google token');
    }
  });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // 1. Unauthenticated requests to matches/videos must be blocked (401)
    assert.equal((await fetch(`${base}/api/matches`)).status, 401);
    assert.equal((await fetch(`${base}/api/videos`, { method: 'POST', body: Buffer.from('abc') })).status, 401);
    assert.equal((await fetch(`${base}/api/auth/me`)).status, 200);
    assert.equal((await (await fetch(`${base}/api/auth/me`)).json()).user, null);

    // 2. Register User A, reject duplicate email (409), verify wrong password (401) & valid login
    const { res: regRes, cookie: cookieA } = await registerTestUserAndGetCookie(base, 'Player A', 'a@badminton.vn', 'secret123');
    assert.equal(regRes.status, 201);
    const dupRes = await registerTestUserAndGetCookie(base, 'Player A2', 'a@badminton.vn', 'secret123');
    assert.equal(dupRes.res.status, 409);

    const badLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'a@badminton.vn', password: 'wrong' })
    });
    assert.equal(badLogin.status, 401);

    // 3. Google Sign-In User B succeeds with valid mock credential and rejects invalid credential
    const badGoogle = await fetch(`${base}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: 'tampered' })
    });
    assert.equal(badGoogle.status, 401);

    const gRes = await fetch(`${base}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: 'valid-google-token-user-b' })
    });
    assert.equal(gRes.status, 200);
    const cookieB = (gRes.headers.get('set-cookie') || '').split(';')[0];
    const gJson = await gRes.json();
    assert.equal(gJson.user.provider, 'google');
    assert.equal(gJson.user.email, 'googleplayer@gmail.com');

    // 4. User A uploads a video & saves a match -> User B MUST NOT read video (403), list match, or delete match (403)
    const upA = await fetch(`${base}/api/videos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-Video-Ext': 'webm', Cookie: cookieA },
      body: Buffer.from('user-a-private-video-bytes')
    });
    assert.equal(upA.status, 201);
    const vidA = await upA.json();

    const mResA = await fetch(`${base}/api/matches`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({ mode: 'singles', maxSmashKmh: 205, videoFilename: vidA.filename, videoUrl: vidA.url })
    });
    assert.equal(mResA.status, 201);
    const { match: matchA } = await mResA.json();

    // User A can watch own video & see match
    assert.equal((await fetch(`${base}${vidA.url}`, { headers: { Cookie: cookieA } })).status, 200);
    const listA = await (await fetch(`${base}/api/matches`, { headers: { Cookie: cookieA } })).json();
    assert.equal(listA.matches.length, 1);

    // User B cannot see A's match, cannot stream A's video (403), cannot delete A's match (403)
    const listB = await (await fetch(`${base}/api/matches`, { headers: { Cookie: cookieB } })).json();
    assert.equal(listB.matches.length, 0);
    assert.equal((await fetch(`${base}${vidA.url}`, { headers: { Cookie: cookieB } })).status, 403);
    assert.equal((await fetch(`${base}/api/matches/${encodeURIComponent(matchA.id)}`, { method: 'DELETE', headers: { Cookie: cookieB } })).status, 403);
  } finally {
    await new Promise((resolve) => srv.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
