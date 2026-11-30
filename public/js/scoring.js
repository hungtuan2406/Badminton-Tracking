(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.BadmintonScoring = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  class BadmintonMatch {
    constructor(options = {}) {
      this.reset(options);
    }

    reset(options = {}) {
      this.mode = options.mode === 'doubles' ? 'doubles' : 'singles';
      this.teamNames = {
        A: options.teamAName || (this.mode === 'doubles' ? 'Đội A (Sân Dưới)' : 'Người chơi A (Sân Dưới)'),
        B: options.teamBName || (this.mode === 'doubles' ? 'Đội B (Sân Trên)' : 'Người chơi B (Sân Trên)')
      };
      this.playerLabels = {
        A: this.mode === 'doubles' ? { right: 'A1', left: 'A2' } : { current: 'A' },
        B: this.mode === 'doubles' ? { right: 'B1', left: 'B2' } : { current: 'B' }
      };

      this.bestOf = options.bestOf || 1;
      this.pointsToWin = options.pointsToWin || 21;
      this.maxPointsCap = options.maxPointsCap || 30;

      this.scores = { A: 0, B: 0 };
      this.setsWon = { A: 0, B: 0 };
      this.setHistory = [];
      this.currentSet = 1;
      this.servingTeam = options.initialServer || 'A';
      this.matchWinner = null;
      this.rallyLog = [];
      this._undoStack = [];
    }

    setMode(mode, bestOf = this.bestOf) {
      const nextMode = mode === 'doubles' ? 'doubles' : 'singles';
      if (this.mode !== nextMode || this.bestOf !== bestOf) {
        this.reset({ mode: nextMode, bestOf });
      }
    }

    _cloneState() {
      return JSON.parse(
        JSON.stringify({
          mode: this.mode,
          teamNames: this.teamNames,
          playerLabels: this.playerLabels,
          scores: this.scores,
          setsWon: this.setsWon,
          setHistory: this.setHistory,
          currentSet: this.currentSet,
          servingTeam: this.servingTeam,
          matchWinner: this.matchWinner,
          rallyLog: this.rallyLog
        })
      );
    }

    getServiceBox() {
      const serverScore = this.scores[this.servingTeam];
      return serverScore % 2 === 0 ? 'right' : 'left';
    }

    getCurrentServerLabel() {
      const box = this.getServiceBox();
      if (this.mode === 'singles') {
        return `${this.servingTeam} (${box === 'right' ? 'Ô Phải' : 'Ô Trái'})`;
      }
      const player = this.playerLabels[this.servingTeam][box];
      return `${player} (${box === 'right' ? 'Ô Phải' : 'Ô Trái'})`;
    }

    _hasWonSet(a, b) {
      if (a >= this.maxPointsCap || b >= this.maxPointsCap) {
        return a !== b;
      }
      if (a >= this.pointsToWin && a - b >= 2) return true;
      if (b >= this.pointsToWin && b - a >= 2) return true;
      return false;
    }

    /**
     * Determines scoring team from court landing judgement.
     * landing: { inBounds: boolean, side: 'near'|'far', lastHitterSide?: 'near'|'far' }
     * 'near' = Team A's half (y >= 6.70), 'far' = Team B's half (y < 6.70)
     */
    resolvePointFromLanding(landing) {
      if (landing.inBounds) {
        return landing.side === 'far' ? 'A' : 'B';
      }
      // Out of bounds: whoever hit it loses the point
      const hitterSide = landing.lastHitterSide || (landing.side === 'far' ? 'near' : 'far');
      return hitterSide === 'near' ? 'B' : 'A';
    }

    awardPoint(winnerTeam, meta = {}) {
      if (this.matchWinner) {
        return { scored: false, reason: 'Trận đấu đã kết thúc', snapshot: this.getSnapshot() };
      }
      if (winnerTeam !== 'A' && winnerTeam !== 'B') {
        throw new Error('winnerTeam must be A or B');
      }

      this._undoStack.push(this._cloneState());

      const prevServing = this.servingTeam;
      this.scores[winnerTeam] += 1;

      // BWF Doubles rotation: if the serving team wins the rally, its 2 players swap left/right boxes
      if (this.mode === 'doubles' && prevServing === winnerTeam) {
        const tmp = this.playerLabels[winnerTeam].right;
        this.playerLabels[winnerTeam].right = this.playerLabels[winnerTeam].left;
        this.playerLabels[winnerTeam].left = tmp;
      }

      // Winner serves next rally
      this.servingTeam = winnerTeam;

      const entry = {
        id: this.rallyLog.length + 1,
        set: this.currentSet,
        winner: winnerTeam,
        scoreAfter: { A: this.scores.A, B: this.scores.B },
        inBounds: meta.inBounds !== undefined ? meta.inBounds : null,
        callText: meta.callText || (meta.manual ? 'Cộng điểm thủ công' : 'Ghi điểm'),
        smashKmh: meta.smashKmh || 0,
        courtPos: meta.courtPos || null,
        marginCm: meta.marginCm ?? null,
        timestamp: meta.timestamp || Date.now()
      };
      this.rallyLog.push(entry);

      let setEnded = false;
      let setWinner = null;

      if (this._hasWonSet(this.scores.A, this.scores.B)) {
        setEnded = true;
        setWinner = this.scores.A > this.scores.B ? 'A' : 'B';
        this.setsWon[setWinner] += 1;
        this.setHistory.push({
          set: this.currentSet,
          A: this.scores.A,
          B: this.scores.B,
          winner: setWinner
        });

        const setsNeeded = Math.ceil(this.bestOf / 2);
        if (this.setsWon[setWinner] >= setsNeeded) {
          this.matchWinner = setWinner;
        } else {
          this.currentSet += 1;
          this.scores = { A: 0, B: 0 };
          this.servingTeam = setWinner;
        }
      }

      return {
        scored: true,
        winner: winnerTeam,
        setEnded,
        setWinner,
        matchWinner: this.matchWinner,
        entry,
        snapshot: this.getSnapshot()
      };
    }

    scoreFromLanding(landing, meta = {}) {
      const winner = this.resolvePointFromLanding(landing);
      const sideLabel = landing.side === 'far' ? 'Sân B' : 'Sân A';
      const callText = landing.inBounds
        ? `TRONG SÂN (${sideLabel}${landing.marginCm != null ? `, cách biên ${landing.marginCm} cm` : ''})`
        : `NGOÀI SÂN (${landing.outReason || sideLabel}${landing.marginCm != null ? `, lệch ${landing.marginCm} cm` : ''})`;

      return this.awardPoint(winner, {
        ...meta,
        inBounds: landing.inBounds,
        marginCm: landing.marginCm,
        callText
      });
    }

    toggleServer() {
      this._undoStack.push(this._cloneState());
      this.servingTeam = this.servingTeam === 'A' ? 'B' : 'A';
      return this.getSnapshot();
    }

    undo() {
      if (this._undoStack.length === 0) return false;
      const prev = this._undoStack.pop();
      Object.assign(this, prev);
      return true;
    }

    getSnapshot() {
      return {
        mode: this.mode,
        scores: { ...this.scores },
        setsWon: { ...this.setsWon },
        setHistory: this.setHistory.map((s) => ({ ...s })),
        currentSet: this.currentSet,
        servingTeam: this.servingTeam,
        serviceBox: this.getServiceBox(),
        serverLabel: this.getCurrentServerLabel(),
        playerLabels: JSON.parse(JSON.stringify(this.playerLabels)),
        matchWinner: this.matchWinner,
        rallyLog: [...this.rallyLog]
      };
    }
  }

  return { BadmintonMatch };
});
