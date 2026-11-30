(function (root) {
  'use strict';

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      if (document.querySelector(`script[src="${src}"]`)) {
        resolve();
        return;
      }
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = resolve;
      s.onerror = () => reject(new Error(`Không tải được ${src}`));
      document.head.appendChild(s);
    });
  }

  /**
   * Validates body regions from head to foot inside `scanBox`.
   * Always computes live partial progress (partCount 0..6, partPercent 0..85% partial -> 100% full)
   * so users immediately see % climb as each body part enters frame, while strictly requiring full body for valid=true.
   */
  function validateFullBodyInBox(keypoints, scanBox) {
    if (!keypoints || keypoints.length === 0) {
      return {
        valid: false,
        reason: 'Chưa thấy người đứng trong khung quét (0%)',
        missingParts: ['all'],
        detectedParts: [],
        partCount: 0,
        partPercent: 0
      };
    }

    const byName = {};
    for (const kp of keypoints) {
      if (kp && kp.name) byName[kp.name] = kp;
    }

    const ok = (name, minScore = 0.22) => byName[name] && (byName[name].score || 0) >= minScore;
    const inside = (kp, pad = 6) =>
      kp &&
      kp.x >= scanBox.x - pad &&
      kp.x <= scanBox.x + scanBox.w + pad &&
      kp.y >= scanBox.y - pad &&
      kp.y <= scanBox.y + scanBox.h + pad;

    const headKp =
      (ok('nose', 0.20) && byName.nose) ||
      (ok('left_eye', 0.20) && byName.left_eye) ||
      (ok('right_eye', 0.20) && byName.right_eye) ||
      (ok('left_ear', 0.20) && byName.left_ear) ||
      (ok('right_ear', 0.20) && byName.right_ear);

    const shL = ok('left_shoulder', 0.20) ? byName.left_shoulder : null;
    const shR = ok('right_shoulder', 0.20) ? byName.right_shoulder : null;
    const armKps = [byName.left_wrist, byName.right_wrist, byName.left_elbow, byName.right_elbow].filter(
      (k) => k && (k.score || 0) >= 0.18
    );
    const hipL = ok('left_hip', 0.20) ? byName.left_hip : null;
    const hipR = ok('right_hip', 0.20) ? byName.right_hip : null;
    const kneeL = ok('left_knee', 0.20) ? byName.left_knee : null;
    const kneeR = ok('right_knee', 0.20) ? byName.right_knee : null;
    const ankleL = ok('left_ankle', 0.20) ? byName.left_ankle : null;
    const ankleR = ok('right_ankle', 0.20) ? byName.right_ankle : null;

    const headIn = Boolean(headKp && inside(headKp));
    const shouldersIn = Boolean((shL && inside(shL)) || (shR && inside(shR)));
    const hasBothShouldersIn = Boolean(shL && shR && inside(shL) && inside(shR));
    const armsIn = armKps.some((k) => inside(k));
    const hipsIn = Boolean((hipL && inside(hipL)) || (hipR && inside(hipR)));
    const hasBothHipsIn = Boolean(hipL && hipR && inside(hipL) && inside(hipR));
    const kneesIn = Boolean((kneeL && inside(kneeL)) || (kneeR && inside(kneeR)));
    const anklesIn = Boolean((ankleL && inside(ankleL)) || (ankleR && inside(ankleR)));

    const detectedParts = [];
    const missingStrict = [];
    if (headIn) detectedParts.push('Đầu/Mặt'); else missingStrict.push('Đầu/Mặt');
    if (shouldersIn) detectedParts.push('Vai');
    if (!hasBothShouldersIn) missingStrict.push('Vai');
    if (armsIn) detectedParts.push('Tay'); else missingStrict.push('Tay');
    if (hipsIn) detectedParts.push('Hông');
    if (!hasBothHipsIn) missingStrict.push('Hông');
    if (kneesIn) detectedParts.push('Đầu gối'); else missingStrict.push('Đầu gối');
    if (anklesIn) detectedParts.push('Chân/Bàn chân'); else missingStrict.push('Chân/Bàn chân');

    const partCount = detectedParts.length;
    const partPercent = Math.round((partCount / 6) * 85);

    if (missingStrict.length > 0) {
      const seenTxt = detectedParts.length > 0 ? `✓ Đã quét: ${detectedParts.join(', ')} (${partPercent}%) • ` : '';
      return {
        valid: false,
        reason: `${seenTxt}Còn thiếu: ${missingStrict.join(', ')} — Lùi ra để cam thấy trọn từ đầu đến chân!`,
        missingParts: missingStrict,
        detectedParts,
        partCount,
        partPercent
      };
    }

    const topY = headKp.y;
    const botY = Math.max(ankleL ? ankleL.y : 0, ankleR ? ankleR.y : 0);
    const spanRatio = (botY - topY) / Math.max(1, scanBox.h);
    if (spanRatio < 0.34) {
      return {
        valid: false,
        reason: `✓ Đã quét 6/6 bộ phận (${partPercent}%) — Tiến gần khung hơn chút để quét chuẩn!`,
        missingParts: ['too_small'],
        detectedParts,
        partCount,
        partPercent
      };
    }

    return {
      valid: true,
      reason: '✅ Đủ 6/6 bộ phận từ đầu đến chân — Đang chốt quét 100%...',
      missingParts: [],
      detectedParts,
      partCount: 6,
      partPercent: 100,
      spanRatio
    };
  }

  function extrapolateFootFromKeypoints(keypoints, canvasH = Infinity, minKpScore = 0.20) {
    if (!keypoints || keypoints.length === 0) return null;
    let leftAnkle = null, rightAnkle = null;
    let leftKnee = null, rightKnee = null;
    let leftHip = null, rightHip = null;
    let leftShoulder = null, rightShoulder = null;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;

    for (const kp of keypoints) {
      if ((kp.score || 0) < minKpScore) continue;
      if (kp.x < minX) minX = kp.x;
      if (kp.y < minY) minY = kp.y;
      if (kp.x > maxX) maxX = kp.x;
      if (kp.y > maxY) maxY = kp.y;
      if (kp.name === 'left_ankle') leftAnkle = kp;
      if (kp.name === 'right_ankle') rightAnkle = kp;
      if (kp.name === 'left_knee') leftKnee = kp;
      if (kp.name === 'right_knee') rightKnee = kp;
      if (kp.name === 'left_hip') leftHip = kp;
      if (kp.name === 'right_hip') rightHip = kp;
      if (kp.name === 'left_shoulder') leftShoulder = kp;
      if (kp.name === 'right_shoulder') rightShoulder = kp;
    }

    if (!Number.isFinite(minX)) return null;

    let footX = (minX + maxX) * 0.5;
    let footY = maxY;

    if (leftAnkle && rightAnkle) {
      footX = (leftAnkle.x + rightAnkle.x) * 0.5;
      footY = Math.min(canvasH - 2, Math.max(leftAnkle.y, rightAnkle.y) + 4);
    } else if (leftAnkle || rightAnkle) {
      const a = leftAnkle || rightAnkle;
      footX = a.x;
      footY = Math.min(canvasH - 2, a.y + 4);
    } else if ((leftHip || rightHip) && (leftKnee || rightKnee)) {
      const hipY = leftHip && rightHip ? (leftHip.y + rightHip.y) * 0.5 : (leftHip || rightHip).y;
      const kneeY = leftKnee && rightKnee ? Math.max(leftKnee.y, rightKnee.y) : (leftKnee || rightKnee).y;
      const thighH = Math.max(8, kneeY - hipY);
      footX = leftHip && rightHip ? (leftHip.x + rightHip.x) * 0.5 : (leftKnee || rightKnee).x;
      footY = Math.min(canvasH - 2, kneeY + thighH * 0.85);
    } else if ((leftShoulder || rightShoulder) && (leftHip || rightHip)) {
      const shY = leftShoulder && rightShoulder ? (leftShoulder.y + rightShoulder.y) * 0.5 : (leftShoulder || rightShoulder).y;
      const hipY = leftHip && rightHip ? (leftHip.y + rightHip.y) * 0.5 : (leftHip || rightHip).y;
      const torsoH = Math.max(10, hipY - shY);
      footX = leftHip && rightHip ? (leftHip.x + rightHip.x) * 0.5 : (minX + maxX) * 0.5;
      footY = Math.min(canvasH - 2, hipY + torsoH * 1.38);
    }

    const bodyMaxY = Math.max(maxY, footY);
    const padX = Math.max(6, (maxX - minX) * 0.14);
    const padY = Math.max(6, (bodyMaxY - minY) * 0.08);
    return {
      footPx: { x: footX, y: footY },
      bbox: {
        x: Math.max(0, minX - padX),
        y: Math.max(0, minY - padY),
        w: Math.max(14, maxX - minX + padX * 2),
        h: Math.max(24, bodyMaxY - minY + padY * 2)
      }
    };
  }

  class AIPoseTracker {
    constructor() {
      this.status = 'idle'; // 'idle' | 'loading' | 'ready' | 'unavailable'
      this.detector = null;
      this.personDetector = null; // COCO-SSD full-body detector (head-to-shoes at any camera angle)
      this.busy = false;
      this.enabled = true;
      this.lastRunMs = 0;
      this.minIntervalMs = 220;
    }

    async init(onStatusChange) {
      if (this.status === 'ready' || this.status === 'loading') return this.status === 'ready';
      this.status = 'loading';
      if (onStatusChange) onStatusChange('loading', 'Đang tải AI nhận diện toàn thân...');

      try {
        await loadScript('https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.20.0/dist/tf.min.js');
        await loadScript('https://cdn.jsdelivr.net/npm/@tensorflow-models/pose-detection@2.1.3/dist/pose-detection.min.js');

        if (!window.poseDetection || !window.tf) {
          throw new Error('PoseDetection unavailable');
        }
        await window.tf.ready();

        this.detector = await window.poseDetection.createDetector(
          window.poseDetection.SupportedModels.MoveNet,
          {
            modelType: window.poseDetection.movenet.modelType.MULTIPOSE_LIGHTNING,
            enableSmoothing: true,
            minPoseScore: 0.14
          }
        );

        // Fast MoveNet MultiPose Lightning (~8-14ms) everywhere: avoids heavy synchronous COCO-SSD WebGL stalls during playback
        this.status = 'ready';
        if (onStatusChange) onStatusChange('ready', 'AI MoveNet sẵn sàng');
        return true;
      } catch {
        this.status = 'unavailable';
        if (onStatusChange) onStatusChange('unavailable', 'CV Offline');
        return false;
      }
    }

    async detectAsync(canvas, nowMs, onPoses, opts = {}) {
      if (!this.enabled || this.status !== 'ready' || !this.detector || this.busy) return;
      if (nowMs - this.lastRunMs < this.minIntervalMs) return;

      this.busy = true;
      this.lastRunMs = nowMs;
      try {
        // Use fast WebGL MoveNet MultiPose Lightning directly (~8-14ms) so live video playback stays silky smooth without frame stutter
        const rawPoses = await this.detector.estimatePoses(canvas, { flipHorizontal: false, maxPoses: 6 });
        const moveNetParsed = [];
        const isSetup = opts.mode === 'setup';
        const isFar = Boolean(opts.isFarCrop);
        const minPoseScore = isSetup ? 0.14 : isFar ? 0.11 : 0.18;
        const minKpScore = isSetup ? 0.16 : isFar ? 0.13 : 0.18;
        const minBoxH = isSetup ? 0 : isFar ? 10 : 16;
        for (const pose of rawPoses) {
          if ((pose.score || 0) < minPoseScore || !pose.keypoints) continue;
          const geom = extrapolateFootFromKeypoints(pose.keypoints, canvas.height || Infinity, minKpScore);
          if (!geom || geom.bbox.h < minBoxH) continue;
          moveNetParsed.push({
            footPx: geom.footPx,
            bbox: geom.bbox,
            keypoints: pose.keypoints,
            score: pose.score
          });
        }
        onPoses(moveNetParsed, performance.now());
      } catch {
        // Ignore single frame pose failure
      } finally {
        this.busy = false;
      }
    }
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = { AIPoseTracker, validateFullBodyInBox, extrapolateFootFromKeypoints };
  } else {
    root.BadmintonAIPose = AIPoseTracker;
    root.validateFullBodyInBox = validateFullBodyInBox;
  }
})(typeof self !== 'undefined' ? self : this);
