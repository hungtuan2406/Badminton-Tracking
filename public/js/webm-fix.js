(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.BadmintonWebmFix = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function readEbmlVint(bytes, offset) {
    if (offset >= bytes.length) return null;
    const first = bytes[offset];
    if (first === 0) return null;
    let width = 1;
    let mask = 0x80;
    while (width <= 8 && (first & mask) === 0) {
      mask >>= 1;
      width++;
    }
    if (width > 8 || offset + width > bytes.length) return null;
    let val = first & (mask - 1);
    let allOnes = val === mask - 1;
    for (let i = 1; i < width; i++) {
      val = val * 256 + bytes[offset + i];
      if (bytes[offset + i] !== 0xff) allOnes = false;
    }
    return { val, width, unknown: allOnes };
  }

  function findPattern(bytes, pattern, start = 0, end = bytes.length) {
    const limit = Math.min(end, bytes.length) - pattern.length;
    for (let i = start; i <= limit; i++) {
      let ok = true;
      for (let j = 0; j < pattern.length; j++) {
        if (bytes[i + j] !== pattern[j]) {
          ok = false;
          break;
        }
      }
      if (ok) return i;
    }
    return -1;
  }

  function encodeUint(val) {
    if (val === 0) return [0];
    const out = [];
    let v = val;
    while (v > 0) {
      out.unshift(v & 0xff);
      v = Math.floor(v / 256);
    }
    return out;
  }

  function makeVintSize(len) {
    if (len < 127) return new Uint8Array([0x80 | len]);
    if (len < 16383) return new Uint8Array([0x40 | (len >> 8), len & 0xff]);
    if (len < 2097151) return new Uint8Array([0x20 | (len >> 16), (len >> 8) & 0xff, len & 0xff]);
    return new Uint8Array([0x10 | ((len >> 24) & 0x0f), (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff]);
  }

  function makeEbmlElem(idBytes, payload) {
    const sz = makeVintSize(payload.length);
    const out = new Uint8Array(idBytes.length + sz.length + payload.length);
    out.set(idBytes, 0);
    out.set(sz, idBytes.length);
    out.set(payload, idBytes.length + sz.length);
    return out;
  }

  function concatUint8(arrays) {
    let total = 0;
    for (const a of arrays) total += a.length;
    const out = new Uint8Array(total);
    let off = 0;
    for (const a of arrays) {
      out.set(a, off);
      off += a.length;
    }
    return out;
  }

  function readEbmlIdWidth(firstByte) {
    if (firstByte === 0) return 0;
    let mask = 0x80;
    let w = 1;
    while (w <= 4 && (firstByte & mask) === 0) {
      mask >>= 1;
      w++;
    }
    return w <= 4 ? w : 0;
  }

  function collectClusterOffsets(bytes, segBodyStart, endLimit) {
    const clusters = [];
    let pos = segBodyStart;
    while (pos + 4 < endLimit) {
      const idW = readEbmlIdWidth(bytes[pos]);
      if (!idW || pos + idW >= endLimit) break;
      const isCluster =
        idW === 4 &&
        bytes[pos] === 0x1f &&
        bytes[pos + 1] === 0x43 &&
        bytes[pos + 2] === 0xb6 &&
        bytes[pos + 3] === 0x75;
      const sz = readEbmlVint(bytes, pos + idW);
      if (!sz) break;
      const elemBody = pos + idW + sz.width;
      if (isCluster) {
        // Parse Cluster's Timecode child element (0xE7) near start of Cluster body
        let tc = 0;
        const tcLimit = Math.min(endLimit, elemBody + 32);
        if (bytes[elemBody] === 0xe7) {
          const tcSz = readEbmlVint(bytes, elemBody + 1);
          if (tcSz && elemBody + 1 + tcSz.width + tcSz.val <= tcLimit) {
            for (let i = 0; i < tcSz.val; i++) {
              tc = tc * 256 + bytes[elemBody + 1 + tcSz.width + i];
            }
          }
        }
        clusters.push({ segRelOffset: pos - segBodyStart, timecode: tc });
      }
      if (sz.unknown) {
        // Unknown-size Cluster fallback: jump straight to next Cluster marker
        const nextIdx = findPattern(bytes, [0x1f, 0x43, 0xb6, 0x75], elemBody + 4, endLimit);
        if (nextIdx < 0) break;
        pos = nextIdx;
      } else {
        const nextPos = elemBody + sz.val;
        if (nextPos <= pos || nextPos > endLimit) break;
        pos = nextPos;
      }
    }
    return clusters;
  }

  function appendSeekHeadAndCues(bytes) {
    const segIdx = findPattern(bytes, [0x18, 0x53, 0x80, 0x67], 0, 256);
    if (segIdx < 0) return bytes;
    const segVint = readEbmlVint(bytes, segIdx + 4);
    if (!segVint) return bytes;
    const segBodyStart = segIdx + 4 + segVint.width;

    // Only build SeekHead + Cues when at least one Cluster exists and Cues isn't already embedded
    const clusters = collectClusterOffsets(bytes, segBodyStart, bytes.length);
    if (clusters.length === 0) return bytes;
    if (findPattern(bytes, [0x1c, 0x53, 0xbb, 0x6b], segBodyStart, Math.min(bytes.length, segBodyStart + 4096)) >= 0) {
      return bytes;
    }

    // Reserve fixed 21-byte SeekHead right at segBodyStart pointing to Cues at end of Segment
    // Layout of SeekHead: 4(ID) + 1(VINT 16) + [Seek 2+1+13]: SeekID(2+1+4=7) + SeekPosition(2+1+4=7)? Wait let's build exact placeholder first!
    const buildSeekHead = (cuesPos) => {
      const seekIdElem = makeEbmlElem([0x53, 0xab], new Uint8Array([0x1c, 0x53, 0xbb, 0x6b]));
      // Fixed 4-byte uint32 Cue position so SeekHead length stays strictly constant across passes
      const posArr = new Uint8Array([
        (cuesPos >>> 24) & 0xff,
        (cuesPos >>> 16) & 0xff,
        (cuesPos >>> 8) & 0xff,
        cuesPos & 0xff
      ]);
      const seekPosElem = makeEbmlElem([0x53, 0xac], posArr);
      const seekEntry = makeEbmlElem([0x4d, 0xbb], concatUint8([seekIdElem, seekPosElem]));
      return makeEbmlElem([0x11, 0x4d, 0x9b, 0x74], seekEntry);
    };

    const seekHeadPlaceholder = buildSeekHead(0);
    const shiftLen = seekHeadPlaceholder.length;
    const segBodyLen = bytes.length - segBodyStart;
    const cuesSegRelOffset = segBodyLen + shiftLen;
    const seekHead = buildSeekHead(cuesSegRelOffset);

    // Build Cues index over every Cluster
    const cuePoints = [];
    for (const cl of clusters) {
      const cueTime = makeEbmlElem([0xb3], new Uint8Array(encodeUint(cl.timecode)));
      const cueTrack = makeEbmlElem([0xf7], new Uint8Array([1]));
      const cueClusterPos = makeEbmlElem([0xf1], new Uint8Array(encodeUint(cl.segRelOffset + shiftLen)));
      const cueTrackPos = makeEbmlElem([0xb7], concatUint8([cueTrack, cueClusterPos]));
      cuePoints.push(makeEbmlElem([0xbb], concatUint8([cueTime, cueTrackPos])));
    }
    const cuesElem = makeEbmlElem([0x1c, 0x53, 0xbb, 0x6b], concatUint8(cuePoints));

    const out = concatUint8([
      bytes.subarray(0, segBodyStart),
      seekHead,
      bytes.subarray(segBodyStart),
      cuesElem
    ]);

    if (!segVint.unknown) {
      const newSegSize = segVint.val + shiftLen + cuesElem.length;
      const segMax = Math.pow(2, 7 * segVint.width) - 2;
      if (newSegSize <= segMax) {
        let sRem = newSegSize;
        for (let i = segVint.width - 1; i >= 0; i--) {
          out[segIdx + 4 + i] = sRem & 0xff;
          sRem = Math.floor(sRem / 256);
        }
        out[segIdx + 4] |= 1 << (8 - segVint.width);
      }
    }
    return out;
  }

  /**
   * Patches/injects EBML Segment Info Duration (ID 0x44 0x89, float64 BE) AND
   * appends SeekHead + Cues Cluster seek table so recorded WebM videos seek instantly everywhere.
   */
  function patchWebmBufferDuration(inputBuffer, durationMs) {
    if (!inputBuffer || !Number.isFinite(durationMs) || durationMs <= 0) {
      return inputBuffer;
    }
    const bytes = inputBuffer instanceof Uint8Array ? inputBuffer : new Uint8Array(inputBuffer);
    const searchLimit = Math.min(bytes.length, 4096);
    const infoIdx = findPattern(bytes, [0x15, 0x49, 0xa9, 0x66], 0, searchLimit);
    if (infoIdx < 0) return inputBuffer;

    const infoSizeVint = readEbmlVint(bytes, infoIdx + 4);
    if (!infoSizeVint || infoSizeVint.unknown) return inputBuffer;

    const infoBodyStart = infoIdx + 4 + infoSizeVint.width;
    const infoBodyEnd = infoBodyStart + infoSizeVint.val;
    if (infoBodyEnd > bytes.length) return inputBuffer;

    // Parse TimecodeScale (0x2A 0xD7 0xB1), defaulting to 1,000,000 ns (1ms)
    let timecodeScale = 1000000;
    const tsIdx = findPattern(bytes, [0x2a, 0xd7, 0xb1], infoBodyStart, infoBodyEnd);
    if (tsIdx >= 0) {
      const tsVint = readEbmlVint(bytes, tsIdx + 3);
      if (tsVint && tsIdx + 3 + tsVint.width + tsVint.val <= infoBodyEnd) {
        let scaleVal = 0;
        const valStart = tsIdx + 3 + tsVint.width;
        for (let i = 0; i < tsVint.val; i++) {
          scaleVal = scaleVal * 256 + bytes[valStart + i];
        }
        if (scaleVal > 0) timecodeScale = scaleVal;
      }
    }

    const durationUnits = durationMs * (1000000 / timecodeScale);

    // Check if Duration element (0x44 0x89) already exists inside Info
    const durIdx = findPattern(bytes, [0x44, 0x89], infoBodyStart, infoBodyEnd);
    if (durIdx >= 0) {
      const durVint = readEbmlVint(bytes, durIdx + 2);
      if (durVint && (durVint.val === 4 || durVint.val === 8)) {
        const out = new Uint8Array(bytes);
        const dv = new DataView(out.buffer, out.byteOffset, out.byteLength);
        const dataOffset = durIdx + 2 + durVint.width;
        if (durVint.val === 8) dv.setFloat64(dataOffset, durationUnits, false);
        else dv.setFloat32(dataOffset, durationUnits, false);
        return appendSeekHeadAndCues(out).buffer;
      }
    }

    // Inject 11-byte Duration element (0x44 0x89 0x88 + float64 BE) at end of Info
    const durElem = new Uint8Array(11);
    durElem[0] = 0x44;
    durElem[1] = 0x89;
    durElem[2] = 0x88; // VINT size = 8
    new DataView(durElem.buffer).setFloat64(3, durationUnits, false);

    const newInfoSize = infoSizeVint.val + 11;
    // Update single-byte or multi-byte Info VINT cleanly when size fits within its bit width
    const maxForWidth = Math.pow(2, 7 * infoSizeVint.width) - 2;
    if (newInfoSize > maxForWidth) {
      return appendSeekHeadAndCues(bytes).buffer;
    }

    const out = new Uint8Array(bytes.length + 11);
    out.set(bytes.subarray(0, infoBodyEnd), 0);
    out.set(durElem, infoBodyEnd);
    out.set(bytes.subarray(infoBodyEnd), infoBodyEnd + 11);

    // Encode newInfoSize back into infoIdx + 4 with existing VINT width
    let rem = newInfoSize;
    for (let i = infoSizeVint.width - 1; i >= 0; i--) {
      out[infoIdx + 4 + i] = rem & 0xff;
      rem = Math.floor(rem / 256);
    }
    const markerBit = 1 << (8 - infoSizeVint.width);
    out[infoIdx + 4] |= markerBit;

    // Also update Segment size if Segment uses a fixed VINT size (rather than unknown 0x01ffffffffffffff)
    const segIdx = findPattern(out, [0x18, 0x53, 0x80, 0x67], 0, 128);
    if (segIdx >= 0) {
      const segVint = readEbmlVint(out, segIdx + 4);
      if (segVint && !segVint.unknown) {
        const newSegSize = segVint.val + 11;
        const segMax = Math.pow(2, 7 * segVint.width) - 2;
        if (newSegSize <= segMax) {
          let sRem = newSegSize;
          for (let i = segVint.width - 1; i >= 0; i--) {
            out[segIdx + 4 + i] = sRem & 0xff;
            sRem = Math.floor(sRem / 256);
          }
          out[segIdx + 4] |= 1 << (8 - segVint.width);
        }
      }
    }

    return appendSeekHeadAndCues(out).buffer;
  }

  async function fixWebmBlobDuration(blob, durationMs) {
    if (!blob || !blob.type || !blob.type.includes('webm') || !Number.isFinite(durationMs) || durationMs <= 0) {
      return blob;
    }
    try {
      const ab = await blob.arrayBuffer();
      const fixedAb = patchWebmBufferDuration(ab, durationMs);
      return new Blob([fixedAb], { type: blob.type });
    } catch {
      return blob;
    }
  }

  return {
    patchWebmBufferDuration,
    fixWebmBlobDuration
  };
});
