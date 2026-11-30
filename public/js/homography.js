(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.BadmintonHomography = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /**
   * Standard BWF Badminton Court dimensions in meters.
   * Origin (0, 0) = Top-Left outer doubles corner (Far Left)
   * (6.10, 13.40) = Bottom-Right outer doubles corner (Near Right)
   * Net is at y = 6.70 m.
   */
  const COURT_DIMS = {
    WIDTH_DOUBLES: 6.10,
    WIDTH_SINGLES: 5.18,
    SIDE_ALLEY: 0.46, // (6.10 - 5.18) / 2
    LENGTH: 13.40,
    HALF_LENGTH: 6.70,
    SHORT_SERVICE_DIST: 1.98, // from net
    DOUBLES_LONG_SERVICE_DIST: 0.76, // from back boundary
    LINE_WIDTH: 0.04,
    DEFAULT_LINE_TOLERANCE: 0.04 // shuttle radius + line thickness allowance
  };

  const COURT_CORNERS_METERS = [
    { x: 0, y: 0 },
    { x: COURT_DIMS.WIDTH_DOUBLES, y: 0 },
    { x: COURT_DIMS.WIDTH_DOUBLES, y: COURT_DIMS.LENGTH },
    { x: 0, y: COURT_DIMS.LENGTH }
  ];

  function solveLinearSystem(A, b) {
    const n = b.length;
    const M = A.map((row, i) => [...row, b[i]]);

    for (let col = 0; col < n; col++) {
      let pivotRow = col;
      let maxVal = Math.abs(M[col][col]);
      for (let r = col + 1; r < n; r++) {
        const val = Math.abs(M[r][col]);
        if (val > maxVal) {
          maxVal = val;
          pivotRow = r;
        }
      }
      if (maxVal < 1e-10) {
        throw new Error('Degenerate point configuration for homography');
      }
      if (pivotRow !== col) {
        const tmp = M[col];
        M[col] = M[pivotRow];
        M[pivotRow] = tmp;
      }

      const pivot = M[col][col];
      for (let j = col; j <= n; j++) {
        M[col][j] /= pivot;
      }
      for (let r = 0; r < n; r++) {
        if (r === col) continue;
        const factor = M[r][col];
        if (Math.abs(factor) < 1e-12) continue;
        for (let j = col; j <= n; j++) {
          M[r][j] -= factor * M[col][j];
        }
      }
    }

    return M.map((row) => row[n]);
  }

  /**
   * Computes 3x3 homography matrix H mapping srcPts -> dstPts.
   * Each array must contain 4 {x, y} points in consistent order.
   */
  function computeHomography(srcPts, dstPts) {
    if (!srcPts || !dstPts || srcPts.length !== 4 || dstPts.length !== 4) {
      throw new Error('Exactly 4 point correspondences are required');
    }

    const A = [];
    const b = [];
    for (let i = 0; i < 4; i++) {
      const sx = srcPts[i].x;
      const sy = srcPts[i].y;
      const dx = dstPts[i].x;
      const dy = dstPts[i].y;

      A.push([sx, sy, 1, 0, 0, 0, -dx * sx, -dx * sy]);
      b.push(dx);
      A.push([0, 0, 0, sx, sy, 1, -dy * sx, -dy * sy]);
      b.push(dy);
    }

    const h = solveLinearSystem(A, b);
    return [
      [h[0], h[1], h[2]],
      [h[3], h[4], h[5]],
      [h[6], h[7], 1]
    ];
  }

  function invert3x3(m) {
    const a = m[0][0], b = m[0][1], c = m[0][2];
    const d = m[1][0], e = m[1][1], f = m[1][2];
    const g = m[2][0], h = m[2][1], i = m[2][2];

    const A = e * i - f * h;
    const B = -(d * i - f * g);
    const C = d * h - e * g;
    const D = -(b * i - c * h);
    const E = a * i - c * g;
    const F = -(a * h - b * g);
    const G = b * f - c * e;
    const H = -(a * f - c * d);
    const I = a * e - b * d;

    const det = a * A + b * B + c * C;
    if (Math.abs(det) < 1e-12) {
      throw new Error('Matrix is singular and cannot be inverted');
    }
    const invDet = 1 / det;
    return [
      [A * invDet, D * invDet, G * invDet],
      [B * invDet, E * invDet, H * invDet],
      [C * invDet, F * invDet, I * invDet]
    ];
  }

  function projectPoint(H, x, y) {
    const w = H[2][0] * x + H[2][1] * y + H[2][2];
    if (Math.abs(w) < 1e-9) {
      return { x: NaN, y: NaN };
    }
    return {
      x: (H[0][0] * x + H[0][1] * y + H[0][2]) / w,
      y: (H[1][0] * x + H[1][1] * y + H[1][2]) / w
    };
  }

  function createCourtTransform(pixelCorners) {
    const pxToMeters = computeHomography(pixelCorners, COURT_CORNERS_METERS);
    const metersToPx = invert3x3(pxToMeters);

    return {
      pixelCorners: pixelCorners.map((p) => ({ x: p.x, y: p.y })),
      pxToMeters,
      metersToPx,
      toMeters(px, py) {
        return projectPoint(pxToMeters, px, py);
      },
      toPixels(mx, my) {
        return projectPoint(metersToPx, mx, my);
      },
      projectCourtCircle(mx, my, radiusM = 0.55, segments = 24) {
        const pts = [];
        for (let i = 0; i < segments; i++) {
          const ang = (i / segments) * Math.PI * 2;
          pts.push(projectPoint(metersToPx, mx + Math.cos(ang) * radiusM, my + Math.sin(ang) * radiusM));
        }
        return pts;
      }
    };
  }

  function isInsideExtendedCourt(mx, my, marginM = 1.4) {
    return (
      mx >= -marginM &&
      mx <= COURT_DIMS.WIDTH_DOUBLES + marginM &&
      my >= -marginM &&
      my <= COURT_DIMS.LENGTH + marginM
    );
  }

  /**
   * Evaluates whether a shuttlecock landing at (mx, my) in meters is IN or OUT.
   * mode: 'singles' | 'doubles'
   * isService: optional boolean (if checking service box rules; default false = rally play)
   */
  function judgeLanding(mx, my, mode = 'singles', tolerance = COURT_DIMS.DEFAULT_LINE_TOLERANCE) {
    const isDoubles = mode === 'doubles';
    const minX = isDoubles ? 0 : COURT_DIMS.SIDE_ALLEY;
    const maxX = isDoubles ? COURT_DIMS.WIDTH_DOUBLES : COURT_DIMS.WIDTH_DOUBLES - COURT_DIMS.SIDE_ALLEY;
    const minY = 0;
    const maxY = COURT_DIMS.LENGTH;

    const side = my < COURT_DIMS.HALF_LENGTH ? 'far' : 'near';

    const dxLeft = mx - minX;
    const dxRight = maxX - mx;
    const dyTop = my - minY;
    const dyBottom = maxY - my;

    const minSignedDist = Math.min(dxLeft, dxRight, dyTop, dyBottom);
    const inBounds = minSignedDist >= -tolerance;

    let outReason = null;
    if (!inBounds) {
      if (dyTop < -tolerance || dyBottom < -tolerance) {
        outReason = 'Ngoài đường biên cuối sân (Dài)';
      } else {
        outReason = isDoubles
          ? 'Ngoài đường biên dọc đôi (Rộng)'
          : 'Ngoài đường biên dọc đơn (Hành lang đôi)';
      }
    }

    return {
      inBounds,
      side, // 'far' (Đội B) or 'near' (Đội A)
      outReason,
      marginMeters: minSignedDist, // positive = inside, negative = outside
      marginCm: Math.round(Math.abs(minSignedDist) * 100),
      bounds: { minX, maxX, minY, maxY }
    };
  }

  /**
   * Returns all BWF court lines in meters for rendering overlays & mini-court.
   */
  function getCourtWireframeLines() {
    const W = COURT_DIMS.WIDTH_DOUBLES;
    const L = COURT_DIMS.LENGTH;
    const H = COURT_DIMS.HALF_LENGTH;
    const SA = COURT_DIMS.SIDE_ALLEY;
    const SS = COURT_DIMS.SHORT_SERVICE_DIST;
    const DLS = COURT_DIMS.DOUBLES_LONG_SERVICE_DIST;

    return [
      // Outer doubles boundary
      { x1: 0, y1: 0, x2: W, y2: 0, type: 'outer' },
      { x1: W, y1: 0, x2: W, y2: L, type: 'outer' },
      { x1: W, y1: L, x2: 0, y2: L, type: 'outer' },
      { x1: 0, y1: L, x2: 0, y2: 0, type: 'outer' },
      // Singles sidelines
      { x1: SA, y1: 0, x2: SA, y2: L, type: 'singles' },
      { x1: W - SA, y1: 0, x2: W - SA, y2: L, type: 'singles' },
      // Net line
      { x1: 0, y1: H, x2: W, y2: H, type: 'net' },
      // Short service lines
      { x1: 0, y1: H - SS, x2: W, y2: H - SS, type: 'service' },
      { x1: 0, y1: H + SS, x2: W, y2: H + SS, type: 'service' },
      // Doubles long service lines
      { x1: 0, y1: DLS, x2: W, y2: DLS, type: 'doubles-service' },
      { x1: 0, y1: L - DLS, x2: W, y2: L - DLS, type: 'doubles-service' },
      // Center service lines
      { x1: W / 2, y1: 0, x2: W / 2, y2: H - SS, type: 'center' },
      { x1: W / 2, y1: H + SS, x2: W / 2, y2: L, type: 'center' }
    ];
  }

  /**
   * Ray-casting point-in-polygon check (similar to cv2.pointPolygonTest).
   */
  function pointInPolygon(px, py, polygon) {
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

  /**
   * Checks whether pixel (px, py) lies inside the active playing court floor OR
   * the overhead clear-arc airspace strictly bounded between the left and right sidelines.
   */
  function isInsideCourtAirspace(px, py, pixelCorners, frameH = 270, xPadPx = 12) {
    if (!pixelCorners || pixelCorners.length !== 4) return true;
    const [tl, tr, br, bl] = pixelCorners;
    const minTopY = Math.min(tl.y, tr.y);
    const maxBotY = Math.max(bl.y, br.y);
    const skyMinY = Math.max(Math.floor(frameH * 0.04), Math.floor(minTopY - frameH * 0.36));
    if (py < skyMinY || py > maxBotY + 14) return false;

    const poly = [
      { x: tl.x - xPadPx, y: skyMinY },
      { x: tr.x + xPadPx, y: skyMinY },
      { x: tr.x + xPadPx, y: tr.y },
      { x: br.x + xPadPx, y: br.y + 14 },
      { x: bl.x - xPadPx, y: bl.y + 14 },
      { x: tl.x - xPadPx, y: tl.y }
    ];
    return pointInPolygon(px, py, poly);
  }

  return {
    COURT_DIMS,
    COURT_CORNERS_METERS,
    computeHomography,
    invert3x3,
    projectPoint,
    createCourtTransform,
    isInsideExtendedCourt,
    pointInPolygon,
    isInsideCourtAirspace,
    judgeLanding,
    getCourtWireframeLines
  };
});
