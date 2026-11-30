(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.BadmintonCourtDetector = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function isCourtSurfacePixel(r, g, b) {
    // Green / emerald court mat (broad indoor lighting tolerance)
    const isGreenMat = g >= 46 && g > r * 1.12 && g >= b * 0.90;
    // Blue / teal tournament court mat
    const isBlueMat = b >= 62 && g >= 52 && b > r * 1.15;
    // Red / terracotta outdoor or acrylic court
    const isRedCourt = r >= 95 && r > g * 1.32 && r > b * 1.35;
    return isGreenMat || isBlueMat || isRedCourt;
  }

  function isWhiteLinePixel(r, g, b) {
    const minC = Math.min(r, g, b);
    const maxC = Math.max(r, g, b);
    const isWhite = minC >= 162 && maxC - minC <= 52;
    const isYellowLine = r >= 175 && g >= 165 && b <= 125 && r - b >= 55;
    return isWhite || isYellowLine;
  }

  function percentile(arr, p) {
    if (arr.length === 0) return 0;
    const sorted = [...arr].sort((a, b) => a - b);
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(p * (sorted.length - 1))));
    return sorted[idx];
  }

  function quadArea(pts) {
    let sum = 0;
    for (let i = 0; i < 4; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % 4];
      sum += a.x * b.y - b.x * a.y;
    }
    return Math.abs(sum) * 0.5;
  }

  /**
   * Detects a real badminton court from live camera/video pixels:
   * - Supports green, blue/teal, red acrylic mats AND wooden/cement floors with contrasted lines.
   * - Dynamically fits 4 outer perspective corners [TL, TR, BR, BL] based on actual camera view.
   */
  function detectBadmintonCourt(imageData) {
    if (!imageData || !imageData.data) {
      return { detected: false, reason: 'Không có dữ liệu hình ảnh từ camera.' };
    }

    const w = imageData.width;
    const h = imageData.height;
    const data = imageData.data;

    let matSamples = 0;
    let totalSamples = 0;
    const rowBounds = new Array(h).fill(null);

    // Pass 1: Scan court mat pixels (skip upper ceiling lights/tin roof y < 24%)
    const matStartY = Math.floor(h * 0.24);
    for (let y = matStartY; y < h; y += 2) {
      let rowMat = 0;
      let minX = w;
      let maxX = -1;
      const rowOffset = y * w * 4;

      for (let x = 0; x < w; x += 2) {
        totalSamples++;
        const idx = rowOffset + x * 4;
        if (isCourtSurfacePixel(data[idx], data[idx + 1], data[idx + 2])) {
          matSamples++;
          rowMat++;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
        }
      }

      if (rowMat >= Math.max(8, Math.floor((w / 2) * 0.11))) {
        rowBounds[y] = { minX, maxX, count: rowMat };
      }
    }

    const matRatio = totalSamples > 0 ? matSamples / totalSamples : 0;
    const validMatRows = [];
    for (let y = 0; y < h; y += 2) {
      if (rowBounds[y]) validMatRows.push({ y, ...rowBounds[y] });
    }

    // Mode A: Colored Court Mat + White/Yellow Lines
    if (matRatio >= 0.08 && validMatRows.length >= Math.floor((h / 2) * 0.15)) {
      const topY = validMatRows[0].y;
      const botY = validMatRows[validMatRows.length - 1].y;
      if (botY - topY >= h * 0.18) {
        const lineRowBounds = [];
        for (const rInfo of validMatRows) {
          const y = rInfo.y;
          const rowOffset = y * w * 4;
          const searchStart = Math.max(0, rInfo.minX - 6);
          const searchEnd = Math.min(w - 1, rInfo.maxX + 6);
          let lMin = w;
          let lMax = -1;
          let lineHits = 0;

          for (let x = searchStart; x <= searchEnd; x += 2) {
            const idx = rowOffset + x * 4;
            if (isWhiteLinePixel(data[idx], data[idx + 1], data[idx + 2])) {
              lineHits++;
              if (x < lMin) lMin = x;
              if (x > lMax) lMax = x;
            }
          }

          const useLines = lineHits >= 2 && lMax - lMin >= (rInfo.maxX - rInfo.minX) * 0.42;
          lineRowBounds.push({
            y,
            leftX: useLines ? lMin : rInfo.minX,
            rightX: useLines ? lMax : rInfo.maxX,
            hasLines: useLines
          });
        }

        const linesConfirmedRows = lineRowBounds.filter((r) => r.hasLines).length;
        if (linesConfirmedRows >= Math.max(3, Math.floor(validMatRows.length * 0.10))) {
          return _buildQuadResult(lineRowBounds, w, h, matRatio);
        }
      }
    }

    // Mode B: Wooden / Gray Cement Gym Floor with high-contrast painted court lines
    const floorStartY = Math.floor(h * 0.28);
    const floorEndY = Math.floor(h * 0.96);
    const woodLineRows = [];
    for (let y = floorStartY; y < floorEndY; y += 2) {
      const rowOffset = y * w * 4;
      let lMin = w;
      let lMax = -1;
      let contrastedLineHits = 0;
      let lumSum = 0;
      let rowSamples = 0;
      let prevBright = false;
      let edgeFlips = 0;

      for (let x = 8; x < w - 8; x += 2) {
        const idx = rowOffset + x * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const lumCenter = 0.299 * r + 0.587 * g + 0.114 * b;
        lumSum += lumCenter;
        rowSamples++;

        const whitePix = isWhiteLinePixel(r, g, b);
        if (whitePix !== prevBright) {
          edgeFlips++;
          prevBright = whitePix;
        }
        if (!whitePix) continue;

        // Verify local contrast against neighboring floor pixels (prevents plain white wall / doorway glare)
        const idxL = rowOffset + (x - 6) * 4;
        const idxR = rowOffset + (x + 6) * 4;
        const lumL = 0.299 * data[idxL] + 0.587 * data[idxL + 1] + 0.114 * data[idxL + 2];
        const lumR = 0.299 * data[idxR] + 0.587 * data[idxR + 1] + 0.114 * data[idxR + 2];
        if (lumCenter - Math.min(lumL, lumR) >= 34 && lumCenter - Math.max(lumL, lumR) >= 12) {
          contrastedLineHits++;
          if (x < lMin) lMin = x;
          if (x > lMax) lMax = x;
        }
      }

      const avgRowLum = rowSamples > 0 ? lumSum / rowSamples : 255;
      const minHitsNeeded = y >= h * 0.62 ? 2 : 3;
      const minSpanNeeded = y >= h * 0.62 ? w * 0.42 : w * 0.22;
      // Reject high-frequency noisy walls/ribs (edgeFlips > 16) and blown-out sunlit walls
      if (avgRowLum < 185 && edgeFlips <= 16 && contrastedLineHits >= minHitsNeeded && lMax - lMin >= minSpanNeeded) {
        woodLineRows.push({ y, leftX: lMin, rightX: lMax, hasLines: true });
      }
    }

    if (woodLineRows.length >= Math.max(10, Math.floor((h / 2) * 0.14))) {
      return _buildQuadResult(woodLineRows, w, h, matRatio, { data, w, h, isModeB: true });
    }

    return {
      detected: false,
      matRatio,
      reason: 'Không thấy sân cầu lông! Hãy hướng camera thật vào sân có đường kẻ biên (hoặc bấm Chỉnh 4 góc sân).'
    };
  }

  function _fitMedianEdge(rows, pickX) {
    if (rows.length < 4) return null;
    const step = Math.max(1, Math.floor(rows.length / 18));
    const sampled = [];
    for (let i = 0; i < rows.length; i += step) sampled.push(rows[i]);
    if (sampled[sampled.length - 1] !== rows[rows.length - 1]) {
      sampled.push(rows[rows.length - 1]);
    }
    const slopes = [];
    for (let i = 0; i < sampled.length; i++) {
      for (let j = i + 1; j < sampled.length; j++) {
        const dy = sampled[j].y - sampled[i].y;
        if (Math.abs(dy) < 6) continue;
        slopes.push((pickX(sampled[j]) - pickX(sampled[i])) / dy);
      }
    }
    if (slopes.length === 0) return null;
    const slope = percentile(slopes, 0.5);
    const intercepts = sampled.map((r) => pickX(r) - slope * r.y);
    const intercept = percentile(intercepts, 0.5);
    return { slope, intercept };
  }

  function _scoreQuadBwfLines(imageCtx, corners) {
    if (!imageCtx || !imageCtx.data) return 0.65;
    const { data, w, h } = imageCtx;
    const [tl, tr, br, bl] = corners;
    const lerpQuad = (u, v) => {
      const topX = tl.x + (tr.x - tl.x) * u;
      const topY = tl.y + (tr.y - tl.y) * u;
      const botX = bl.x + (br.x - bl.x) * u;
      const botY = bl.y + (br.y - bl.y) * u;
      return {
        x: topX + (botX - topX) * v,
        y: topY + (botY - topY) * v
      };
    };

    const hasWhiteNearby = (px, py) => {
      const x0 = Math.max(0, Math.round(px) - 3);
      const x1 = Math.min(w - 1, Math.round(px) + 3);
      const y0 = Math.max(0, Math.round(py) - 3);
      const y1 = Math.min(h - 1, Math.round(py) + 3);
      for (let yy = y0; yy <= y1; yy += 2) {
        const off = yy * w * 4;
        for (let xx = x0; xx <= x1; xx += 2) {
          const i = off + xx * 4;
          if (isWhiteLinePixel(data[i], data[i + 1], data[i + 2])) return true;
        }
      }
      return false;
    };

    // Sample far baseline (v=0), near service/center/sides
    const sampleUVs = [];
    for (let s = 1; s <= 9; s++) {
      const t = s / 10;
      sampleUVs.push([t, 0]);       // far baseline
      sampleUVs.push([0, t]);       // left doubles sideline
      sampleUVs.push([1, t]);       // right doubles sideline
      sampleUVs.push([0.5, 0.15 + t * 0.7]); // center line
    }
    let hits = 0;
    for (const [u, v] of sampleUVs) {
      const pt = lerpQuad(u, v);
      if (hasWhiteNearby(pt.x, pt.y)) hits++;
    }
    return sampleUVs.length > 0 ? hits / sampleUVs.length : 0;
  }

  function validateCourtPerspective(corners, w, h) {
    if (!corners || corners.length !== 4) {
      return { valid: false, reason: 'Thiếu 4 góc sân.' };
    }
    const [tl, tr, br, bl] = corners;
    const topW = tr.x - tl.x;
    const botW = br.x - bl.x;
    const areaRatio = quadArea(corners) / Math.max(1, w * h);
    const topMidX = (tl.x + tr.x) * 0.5;
    const botMidX = (bl.x + br.x) * 0.5;
    const leftShift = tl.x - bl.x;
    const rightShift = tr.x - br.x;
    // Reject parallel sideways tilt onto walls/doorframes
    const parallelWallSkew =
      (leftShift < -w * 0.05 && rightShift < -w * 0.05) ||
      (leftShift > w * 0.05 && rightShift > w * 0.05);

    if (
      topW < w * 0.14 ||
      botW < w * 0.22 ||
      topW > botW * 0.94 ||
      areaRatio < 0.11 ||
      tl.y >= bl.y - h * 0.08 ||
      tr.y >= br.y - h * 0.08 ||
      Math.abs(topMidX - botMidX) > w * 0.18 ||
      parallelWallSkew
    ) {
      return {
        valid: false,
        areaRatio,
        taperRatio: botW > 0 ? topW / botW : 1,
        reason: 'Khung sân bị nghiêng/lệch phối cảnh chuẩn BWF (6.10m × 13.40m). Hãy kéo 4 góc đúng 4 vạch biên ngoài!'
      };
    }

    return {
      valid: true,
      areaRatio,
      taperRatio: topW / botW,
      reason: '✅ Tỷ lệ phối cảnh chuẩn BWF (6.10m × 13.40m)'
    };
  }

  function _pickPrimaryFloorCluster(rowList, h) {
    if (rowList.length < 6) return rowList;
    const clusters = [];
    let cur = [rowList[0]];
    for (let i = 1; i < rowList.length; i++) {
      // Allow bridging player feet/leg occlusion gaps up to 13% of frame height across lower court
      const gapThresh = rowList[i].y > h * 0.56 ? Math.max(12, Math.floor(h * 0.13)) : Math.max(8, Math.floor(h * 0.05));
      if (rowList[i].y - rowList[i - 1].y <= gapThresh) {
        cur.push(rowList[i]);
      } else {
        clusters.push(cur);
        cur = [rowList[i]];
      }
    }
    clusters.push(cur);
    // Prefer largest dense cluster anchored in lower floor area
    clusters.sort((a, b) => {
      const aBot = a[a.length - 1].y;
      const bBot = b[b.length - 1].y;
      const aScore = a.length + (aBot > h * 0.58 ? 10 : 0);
      const bScore = b.length + (bBot > h * 0.58 ? 10 : 0);
      return bScore - aScore;
    });
    return clusters[0];
  }

  function _buildQuadResult(rowList, w, h, matRatio, imageCtx = null) {
    const clustered = _pickPrimaryFloorCluster(rowList, h);
    // Discard noisy outliers whose center or width deviates sharply from floor perspective
    const spans = clustered.map((r) => r.rightX - r.leftX);
    const mids = clustered.map((r) => (r.leftX + r.rightX) * 0.5);
    const medMid = percentile(mids, 0.5);
    const medSpan = percentile(spans, 0.5);

    const filtered = clustered.filter((r) => {
      const span = r.rightX - r.leftX;
      const mid = (r.leftX + r.rightX) * 0.5;
      return Math.abs(mid - medMid) <= w * 0.16 && span >= medSpan * 0.45;
    });

    const usable = filtered.length >= 6 ? filtered : clustered;
    const bandCount = Math.max(3, Math.floor(usable.length * 0.18));
    const topBand = usable.slice(0, bandCount);
    const botBand = usable.slice(-bandCount);

    const topY = topBand[0].y;
    let botY = botBand[botBand.length - 1].y;
    if (imageCtx && imageCtx.isModeB && botY < h * 0.80 && rowList[rowList.length - 1].y >= botY) {
      botY = Math.min(Math.floor(h * 0.92), Math.max(botY, rowList[rowList.length - 1].y));
    }

    const leftFit = _fitMedianEdge(usable, (r) => r.leftX);
    const rightFit = _fitMedianEdge(usable, (r) => r.rightX);

    let tlX = leftFit ? leftFit.slope * topY + leftFit.intercept : percentile(topBand.map((r) => r.leftX), 0.35);
    let trX = rightFit ? rightFit.slope * topY + rightFit.intercept : percentile(topBand.map((r) => r.rightX), 0.65);
    let blX = leftFit ? leftFit.slope * botY + leftFit.intercept : percentile(botBand.map((r) => r.leftX), 0.25);
    let brX = rightFit ? rightFit.slope * botY + rightFit.intercept : percentile(botBand.map((r) => r.rightX), 0.75);

    tlX = Math.max(2, Math.min(w - 4, tlX));
    trX = Math.max(tlX + w * 0.14, Math.min(w - 2, trX));
    blX = Math.max(2, Math.min(w - 4, blX));
    brX = Math.max(blX + w * 0.22, Math.min(w - 2, brX));

    // Enforce perspective taper: far baseline must be strictly narrower than near baseline
    const botW = brX - blX;
    let topW = trX - tlX;
    if (topW > botW * 0.92) {
      const midTop = (tlX + trX) * 0.5;
      const clampedW = botW * 0.70;
      tlX = midTop - clampedW * 0.5;
      trX = midTop + clampedW * 0.5;
      topW = clampedW;
    }

    const tl = { x: tlX, y: topY };
    const tr = { x: trX, y: topY };
    const br = { x: brX, y: botY };
    const bl = { x: blX, y: botY };

    const corners = [tl, tr, br, bl];
    const perspectiveCheck = validateCourtPerspective(corners, w, h);
    const bwfLineScore = _scoreQuadBwfLines(imageCtx, corners);

    if (!perspectiveCheck.valid || (imageCtx && imageCtx.isModeB && bwfLineScore < 0.15)) {
      return {
        detected: false,
        matRatio,
        bwfLineScore,
        reason: 'Góc quay chưa bao quát đủ 4 góc sân cầu lông. Hãy đặt camera lùi lại!'
      };
    }

    return {
      detected: true,
      corners,
      matRatio,
      bwfLineScore,
      areaRatio: perspectiveCheck.areaRatio,
      confidence: Math.min(1, Math.max(0.55, Math.max(matRatio * 2.0, bwfLineScore * 0.95)))
    };
  }

  return {
    detectBadmintonCourt,
    validateCourtPerspective,
    isCourtSurfacePixel,
    isWhiteLinePixel
  };
});
