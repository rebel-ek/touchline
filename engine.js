/* 전술 축구 — 경기 엔진
 * 모든 선수는 같은 능력치. 결과를 바꾸는 건 선수 배치(포메이션)와 감독 지시뿐이다.
 * 지시가 선수 위치를 바꾸고, 공 주변의 숫자 싸움·공간이 성공 확률을 정한다.
 */
(function (root) {
  'use strict';

  const PL = 105, PW = 68;          // 경기장 길이·폭(m)
  const TICK_SEC = 3;               // 한 번의 행동 = 경기 시간 3초

  function rngFrom(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const sig = (z) => 1 / (1 + Math.exp(-z));
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);

  // f: 자기 골대(0) → 상대 골대(1), y: 0~1 (공격 방향 기준 왼쪽 → 오른쪽)
  const FORMATIONS = {
    '4-4-2': [['GK', .03, .5], ['LB', .2, .12], ['CB', .18, .37], ['CB', .18, .63], ['RB', .2, .88],
      ['LM', .44, .13], ['CM', .41, .38], ['CM', .41, .62], ['RM', .44, .87], ['ST', .64, .38], ['ST', .64, .62]],
    '4-3-3': [['GK', .03, .5], ['LB', .2, .12], ['CB', .18, .37], ['CB', .18, .63], ['RB', .2, .88],
      ['DM', .34, .5], ['CM', .45, .3], ['CM', .45, .7], ['LW', .64, .14], ['ST', .68, .5], ['RW', .64, .86]],
    '4-2-3-1': [['GK', .03, .5], ['LB', .2, .12], ['CB', .18, .37], ['CB', .18, .63], ['RB', .2, .88],
      ['DM', .35, .38], ['DM', .35, .62], ['LW', .54, .15], ['AM', .55, .5], ['RW', .54, .85], ['ST', .68, .5]],
    '3-5-2': [['GK', .03, .5], ['CB', .17, .27], ['CB', .16, .5], ['CB', .17, .73], ['LWB', .37, .08],
      ['DM', .35, .5], ['CM', .45, .32], ['CM', .45, .68], ['RWB', .37, .92], ['ST', .65, .38], ['ST', .65, .62]],
    '5-3-2': [['GK', .03, .5], ['LWB', .24, .08], ['CB', .17, .29], ['CB', .16, .5], ['CB', .17, .71], ['RWB', .24, .92],
      ['CM', .41, .28], ['CM', .39, .5], ['CM', .41, .72], ['ST', .62, .4], ['ST', .62, .6]],
    '3-4-3': [['GK', .03, .5], ['CB', .17, .27], ['CB', .16, .5], ['CB', .17, .73], ['LM', .41, .1],
      ['CM', .39, .38], ['CM', .39, .62], ['RM', .41, .9], ['LW', .63, .18], ['ST', .68, .5], ['RW', .63, .82]],
  };

  const TACTIC_OPTIONS = {
    mentality: { label: '공격 성향', opts: ['매우 수비', '수비', '균형', '공격', '매우 공격'] },
    line: { label: '수비 라인', opts: ['낮게', '보통', '높게'] },
    press: { label: '압박 강도', opts: ['낮게', '보통', '높게'] },
    width: { label: '대형 폭', opts: ['좁게', '보통', '넓게'] },
    passing: { label: '패스 길이', opts: ['짧게', '섞어서', '길게'] },
    tempo: { label: '공격 템포', opts: ['느리게', '보통', '빠르게'] },
    focus: { label: '공격 방향', opts: ['중앙', '골고루', '측면'] },
    shooting: { label: '슈팅', opts: ['확실할 때', '보통', '중거리도'] },
    dribbling: { label: '드리블', opts: ['자제', '보통', '적극'] },
  };

  const PRESETS = {
    '점유 지배형': { formation: '4-3-3', mentality: 3, line: 2, press: 1, width: 2, passing: 0, tempo: 0, focus: 1, shooting: 0, dribbling: 1 },
    '역습형': { formation: '4-4-2', mentality: 1, line: 0, press: 0, width: 1, passing: 2, tempo: 2, focus: 1, shooting: 1, dribbling: 2 },
    '전방 압박형': { formation: '4-3-3', mentality: 3, line: 2, press: 2, width: 1, passing: 1, tempo: 2, focus: 0, shooting: 2, dribbling: 1 },
    '두 줄 수비형': { formation: '5-3-2', mentality: 0, line: 0, press: 0, width: 0, passing: 2, tempo: 1, focus: 1, shooting: 2, dribbling: 0 },
    '측면 크로스형': { formation: '4-4-2', mentality: 2, line: 1, press: 1, width: 2, passing: 1, tempo: 1, focus: 2, shooting: 1, dribbling: 1 },
    '균형형': { formation: '4-2-3-1', mentality: 2, line: 1, press: 1, width: 1, passing: 1, tempo: 1, focus: 1, shooting: 1, dribbling: 1 },
    '윙백 공세형': { formation: '3-5-2', mentality: 3, line: 1, press: 1, width: 2, passing: 1, tempo: 2, focus: 2, shooting: 1, dribbling: 2 },
  };

  const WIDE_ROLES = { LB: 1, RB: 1, LWB: 1, RWB: 1 };
  // 포지션별 기본 활동량(체력 소모 배수). 지시에 따라 더 붙는다.
  const WORK = { GK: 0.15, CB: 0.8, LB: 1.1, RB: 1.1, LWB: 1.3, RWB: 1.3, DM: 1.0, CM: 1.15, LM: 1.2, RM: 1.2, AM: 1.05, LW: 1.15, RW: 1.15, ST: 1.0 };
  const PRESSERS = { ST: 1, LW: 1, RW: 1, AM: 1, CM: 1, LM: 1, RM: 1 };
  const FLANK = { LB: 1, RB: 1, LWB: 1, RWB: 1, LM: 1, RM: 1, LW: 1, RW: 1 };
  function workload(role, tc) {
    let w = WORK[role] || 1;
    if (PRESSERS[role]) w *= 1 + 0.14 * tc.press;          // 압박이 높으면 앞선이 더 뛴다
    if (FLANK[role]) w *= 1 + 0.08 * tc.width;             // 넓게 벌리면 측면이 더 뛴다
    if (WIDE_ROLES[role]) w *= 1 + 0.07 * Math.max(0, tc.mentality - 2); // 공격적이면 풀백이 오르내린다
    return w;
  }

  function makeTeam(name, tactic, side) {
    return {
      name, side, tactic: Object.assign({ shooting: 1, dribbling: 1 }, tactic), stam: 1, subs: 5, windows: 3,
      players: [],
      stats: { goals: 0, shots: 0, onTarget: 0, xg: 0, passes: 0, passOk: 0, poss: 0, through: 0, throughOk: 0,
        crosses: 0, offsides: 0, pressWins: 0, counters: 0, bigChances: 0, fouls: 0, yellows: 0, corners: 0, longShots: 0, carries: 0, takeOns: 0 },
      // 상대가 눈으로 관찰할 수 있는 경향(최근 약 10분 가중 평균). 감독 지시값 자체는 아니다.
      obs: { line: null, width: null, winAt: null, longRate: null, wideRate: null, passesPerPoss: null },
    };
  }

  class Match {
    constructor(opts) {
      this.rng = rngFrom(opts.seed != null ? opts.seed : (Math.random() * 1e9) | 0);
      this.teams = [makeTeam(opts.home.name, opts.home.tactic, 0), makeTeam(opts.away.name, opts.away.tactic, 1)];
      this.time = 0; this.half = 1;
      this.stoppage = [60 + ((this.rng() * 3) | 0) * 60, 120 + ((this.rng() * 4) | 0) * 60];
      this.ball = { x: PL / 2, y: PW / 2 };
      this.poss = 0; this.carrier = 0;
      this.over = false; this.halfTimePending = false;
      this.log = []; this.lastAction = null;
      this.sinceTurnover = 99; this.turnoverOwnHalf = false; this.counterFlag = false;
      this.dead = 0; this.justReceived = false; this.carryRun = 0;
      this.firstKick = this.rng() < 0.5 ? 0 : 1;
      for (const t of this.teams) this.buildPlayers(t);
      this.kickoff(this.firstKick);
    }

    // ---------- 좌표 ----------
    toWorld(team, f, y) { return team.side === 0 ? [f * PL, y * PW] : [(1 - f) * PL, (1 - y) * PW]; }
    toLocal(team, X, Y) { return team.side === 0 ? [X / PL, Y / PW] : [1 - X / PL, 1 - Y / PW]; }

    buildPlayers(team) {
      const f = FORMATIONS[team.tactic.formation];
      const old = team.players;
      const adj = (team.tactic.adjust && team.tactic.adjust[team.tactic.formation]) || {};
      team.players = f.map(([role, bf0, by0], i) => {
        const p = old[i] || {}, a = role === 'GK' ? null : adj[i];
        const bf = a ? clamp(bf0 + a[0], 0.12, 0.78) : bf0, by = a ? clamp(by0 + a[1], 0.05, 0.95) : by0;
        return { role, bf, by, x: p.x || 0, y: p.y || 0, px: p.x || 0, py: p.y || 0, st: p.st == null ? 1 : p.st };
      });
    }

    setTactic(idx, patch) {
      const t = this.teams[idx];
      const formChanged = (patch.formation && patch.formation !== t.tactic.formation) || patch.adjust !== undefined;
      Object.assign(t.tactic, patch);
      if (t.tactic.shooting == null) t.tactic.shooting = 1; if (t.tactic.dribbling == null) t.tactic.dribbling = 1;
      if (formChanged) this.buildPlayers(t);
    }

    // 교체: 한 경기 5명, 경기 중 교체 기회 3번(하프타임 교체는 기회를 쓰지 않는다)
    // picks = 바꿀 선수 번호 목록. 생략하면 가장 지친 필드 선수 1명.
    canSubstitute(idx, n, freeWindow) {
      const t = this.teams[idx];
      return !this.over && n > 0 && n <= t.subs && (freeWindow || t.windows > 0);
    }
    substitute(idx, picks, freeWindow) {
      const t = this.teams[idx];
      if (!picks || !picks.length) {
        let w = -1; t.players.forEach((p, i) => { if (p.role !== 'GK' && (w < 0 || p.st < t.players[w].st)) w = i; });
        picks = [w];
      }
      picks = [...new Set(picks)].filter((i) => t.players[i]);
      if (!this.canSubstitute(idx, picks.length, freeWindow)) return false;
      if (!freeWindow) t.windows--;
      t.subs -= picks.length;
      for (const i of picks) t.players[i].st = 1;
      this.refreshStam(t);
      this.emit('sub', idx, `${t.name} 교체: ${picks.map((i) => t.players[i].role).join(', ')} 새 선수 투입 (남은 교체 ${t.subs}명)`);
      return true;
    }
    refreshStam(t) {
      let sum = 0, n = 0; for (const p of t.players) if (p.role !== 'GK') { sum += p.st; n++; }
      t.stam = n ? sum / n : 1;
    }

    kickoff(teamIdx) {
      this.poss = teamIdx; this.ball.x = PL / 2; this.ball.y = PW / 2;
      for (const t of this.teams) {
        for (const p of t.players) {
          const f = p.role === 'GK' ? 0.03 : Math.min(0.47, 0.12 + (p.bf - 0.15) * 0.85);
          const [x, y] = this.toWorld(t, f, 0.5 + (p.by - 0.5) * 0.85);
          p.x = p.px = x; p.y = p.py = y;
        }
      }
      const att = this.teams[teamIdx];
      let best = 0, bd = 1e9;
      att.players.forEach((p, i) => { if (p.role === 'GK') return; const d = Math.abs(p.bf - 0.7) + Math.abs(p.by - 0.5); if (d < bd) { bd = d; best = i; } });
      this.carrier = best; att.players[best].x = att.players[best].px = PL / 2; att.players[best].y = att.players[best].py = PW / 2;
      this.sinceTurnover = 99; this.dead = 3; this.justReceived = false; this.carryRun = 0;
    }

    emit(type, team, text, extra) {
      const ev = Object.assign({ type, team, text, minute: this.minuteLabel() }, extra || {});
      this.log.push(ev); this.tickEvents.push(ev); return ev;
    }

    minuteLabel() {
      const base = this.half === 1 ? 0 : 45 * 60;
      const el = this.time - (this.half === 1 ? 0 : 45 * 60 + this.stoppage[0]);
      const m = Math.floor(el / 60) + (this.half === 1 ? 0 : 45);
      const cap = this.half === 1 ? 45 : 90;
      if (m >= cap) return `${cap}+${m - cap + 1}'`;
      return `${m + 1}'`;
      void base;
    }

    // ---------- 공간 계산 ----------
    pressureAt(teamIdx, X, Y, R, skipGK) {
      const t = this.teams[teamIdx]; let s = 0;
      for (const p of t.players) {
        if (skipGK && p.role === 'GK') continue;
        const d = dist(p.x, p.y, X, Y); if (d < R) s += (1 - d / R) * (0.75 + 0.25 * p.st);
      }
      return s;
    }

    // 공과 골문 사이(골문 쪽)에 서 있는 수비수 수
    goalSide(defIdx, bx, by, R) {
      const D = this.teams[defIdx];
      const [gx, gy] = this.toWorld(D, 0, 0.5);
      const bd = dist(bx, by, gx, gy);
      let n = 0;
      for (const p of D.players) {
        if (p.role === 'GK') continue;
        const d = dist(p.x, p.y, bx, by);
        if (d < R && dist(p.x, p.y, gx, gy) < bd) n += 1 - d / (R * 1.4);
      }
      return n;
    }

    laneBlock(defIdx, x1, y1, x2, y2) {
      let s = 0;
      for (const fr of [0.3, 0.55, 0.8]) s += this.pressureAt(defIdx, x1 + (x2 - x1) * fr, y1 + (y2 - y1) * fr, 4.5, false);
      return s;
    }

    // 공격팀 기준 상대 최종 수비 라인(로컬 f)
    offsideLine(attIdx) {
      const att = this.teams[attIdx], def = this.teams[1 - attIdx];
      let line = 0;
      for (const p of def.players) { if (p.role === 'GK') continue; const [f] = this.toLocal(att, p.x, p.y); if (f > line) line = f; }
      const [bf] = this.toLocal(att, this.ball.x, this.ball.y);
      return Math.max(line, bf, 0.5);
    }

    threat(f, y) { // 그 위치에서 공을 가졌을 때의 득점 가치
      const d = Math.hypot((1 - f) * PL, (y - 0.5) * PW);
      return 0.4 * Math.exp(-d / 11) + 0.02 * f;
    }

    // ---------- 선수 위치 ----------
    targetsFor(idx) {
      const team = this.teams[idx], tc = team.tactic, inPoss = this.poss === idx;
      const [bf, byl] = this.toLocal(team, this.ball.x, this.ball.y);
      const ment = (tc.mentality - 2) / 2;
      const lineBase = [0.16, 0.22, 0.3][tc.line];
      const out = [];
      let defLine, spread;
      if (inPoss) {
        defLine = clamp(lineBase + 0.05 + ment * 0.05 + bf * 0.22, 0.1, 0.48);
        spread = 1.05 + ment * 0.15 + tc.tempo * 0.03;
      } else {
        defLine = Math.max(lineBase + (bf - 0.5) * 0.2 + ment * 0.03, 0.155); // 공이 멀면 페널티박스 앞을 지킨다
        defLine = clamp(Math.min(defLine, bf - 0.03), 0.04, 0.45);
        spread = 0.8 + tc.press * 0.06;
      }
      const offLine = inPoss ? this.offsideLine(idx) : 1;
      const attW = [0.66, 0.86, 1.02][tc.width], defW = [0.6, 0.72, 0.82][tc.width];
      for (const p of team.players) {
        let f, y;
        if (p.role === 'GK') {
          f = inPoss ? 0.05 + tc.line * 0.02 : 0.025 + tc.line * 0.025;
          y = 0.5 + (byl - 0.5) * 0.15;
        } else {
          f = defLine + (p.bf - 0.18) * spread;
          if (WIDE_ROLES[p.role]) f += inPoss ? 0.05 + ment * 0.08 + (tc.width === 2 ? 0.04 : 0) : 0;
          if (inPoss) {
            y = 0.5 + (p.by - 0.5) * attW + (byl - 0.5) * 0.15;
            f = Math.min(f, offLine - 0.008);
          } else {
            const nearGoal = clamp((0.42 - bf) / 0.25, 0, 1); // 공이 우리 골문 쪽일수록 1
            y = 0.5 + (byl - 0.5) * (0.32 + 0.2 * nearGoal) + (p.by - 0.5) * defW * (1 - 0.35 * nearGoal);
            if (p.bf > 0.5) f += tc.press * 0.04;
            // 공보다 앞에 있던 선수는 골문 쪽으로 복귀 (최전방은 덜)
            if (f > bf) f = bf + (f - bf) * (p.bf > 0.6 ? 0.75 : 0.35);
          }
        }
        const [x, yy] = this.toWorld(team, clamp(f, 0.01, 0.97), clamp(y, 0.03, 0.97));
        out.push([x, yy]);
      }
      if (inPoss) {
        out[this.carrier] = [this.ball.x, this.ball.y];
      } else {
        // 대인 마크: 가까운 상대를 골문 쪽에서 붙어 막는다 (우리 진영일수록 강하게)
        const opp = this.teams[1 - idx];
        const [ogx, ogy] = this.toWorld(team, 0, 0.5);
        const markW = 0.2 + 0.4 * clamp((0.55 - bf) / 0.4, 0, 1);
        const taken = new Set();
        team.players.forEach((p, i) => {
          if (p.role === 'GK') return;
          let best = -1, bd = 14;
          opp.players.forEach((q, j) => {
            if (q.role === 'GK' || taken.has(j)) return;
            const d = dist(out[i][0], out[i][1], q.x, q.y); if (d < bd) { bd = d; best = j; }
          });
          if (best < 0) return;
          taken.add(best);
          const q = opp.players[best], gd = dist(q.x, q.y, ogx, ogy) || 1;
          const mx = q.x + (ogx - q.x) / gd * 2.2, my = q.y + (ogy - q.y) / gd * 2.2;
          out[i] = [out[i][0] + (mx - out[i][0]) * markW, out[i][1] + (my - out[i][1]) * markW];
        });
        // 골키퍼는 슈팅 각도를 좁히러 나온다
        const gi = team.players.findIndex((p) => p.role === 'GK');
        const bd = dist(this.ball.x, this.ball.y, ogx, ogy);
        if (bd < 25) { const w = 0.12 + 0.1 * (25 - bd) / 25; out[gi] = [ogx + (this.ball.x - ogx) * w, ogy + (this.ball.y - ogy) * w]; }
        // 압박: 공에서 가까운 선수들이 공으로 달려든다
        const engageZone = [0.42, 0.62, 1.01][tc.press];
        const ownBall = bf; // 수비팀 기준 공의 위치(0=우리 골대)
        const order = team.players.map((p, i) => [i, p.role === 'GK' ? 1e9 : dist(p.x, p.y, this.ball.x, this.ball.y)]).sort((a, b) => a[1] - b[1]);
        const n = ownBall < engageZone ? [1, 2, 3][tc.press] : 1;
        const pull = ownBall < engageZone ? [0.7, 0.85, 0.95][tc.press] : 0.35;
        for (let k = 0; k < n; k++) {
          const i = order[k][0], w = k === 0 ? pull : pull * 0.6;
          out[i] = [out[i][0] + (this.ball.x - out[i][0]) * w, out[i][1] + (this.ball.y - out[i][1]) * w];
        }
      }
      return out;
    }

    movePlayers() {
      for (let idx = 0; idx < 2; idx++) {
        const team = this.teams[idx], tg = this.targetsFor(idx);
        const defending = this.poss !== idx;
        const [gx, gy] = this.toWorld(team, 0, 0.5);
        const ballToGoal = dist(this.ball.x, this.ball.y, gx, gy);
        team.players.forEach((p, i) => {
          p.px = p.x; p.py = p.y;
          // 공보다 뒤처진 수비수는 전력으로 복귀한다
          const sprint = defending && dist(p.x, p.y, gx, gy) > ballToGoal ? 2.2 : 0;
          const dx = tg[i][0] - p.x, dy = tg[i][1] - p.y, d = Math.hypot(dx, dy);
          if (d < 1e-6) return;
          const step = Math.min(d * (sprint ? 0.45 : 0.33), 3.7 + 1.1 * p.st + sprint * 0.6);
          p.x += dx / d * step; p.y += dy / d * step;
        });
      }
      const c = this.teams[this.poss].players[this.carrier];
      c.x = this.ball.x; c.y = this.ball.y;
      // 관찰: 수비 팀의 최종 수비 라인 높이, 공격 팀의 대형 폭(m)
      const D = this.teams[1 - this.poss], A = this.teams[this.poss];
      let deepest = 1, minY = PW, maxY = 0;
      for (const p of D.players) { if (p.role === 'GK') continue; const [f] = this.toLocal(D, p.x, p.y); if (f < deepest) deepest = f; }
      for (const p of A.players) { if (p.role === 'GK') continue; if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y; }
      this.observe(D, 'line', deepest * PL, 0.005);
      this.observe(A, 'width', maxY - minY, 0.005);
    }

    observe(team, key, v, alpha) {
      const o = team.obs; o[key] = o[key] == null ? v : o[key] + (v - o[key]) * alpha;
    }

    notePass(A, d, tx, ty) {
      this.possPasses = (this.possPasses || 0) + 1;
      this.observe(A, 'longRate', d > 30 ? 1 : 0, 0.02);
      const [tf, tyl] = this.toLocal(A, tx, ty);
      if (tf > 0.62) this.observe(A, 'wideRate', Math.abs(tyl - 0.5) > 0.25 ? 1 : 0, 0.04);
    }

    // ---------- 공 소유 변경 ----------
    turnover(newIdx, X, Y, why) {
      const prev = this.poss;
      this.poss = newIdx;
      const t = this.teams[newIdx];
      let best = 0, bd = 1e9;
      t.players.forEach((p, i) => { const d = dist(p.x, p.y, X, Y); if (d < bd) { bd = d; best = i; } });
      this.carrier = best;
      this.ball.x = clamp(X, 1, PL - 1); this.ball.y = clamp(Y, 1, PW - 1);
      const [f] = this.toLocal(t, X, Y);
      this.sinceTurnover = 0; this.counterFlag = false; this.justReceived = false; this.carryRun = 0;
      this.observe(t, 'winAt', f * PL, 0.08);
      this.observe(this.teams[prev], 'passesPerPoss', this.possPasses || 0, 0.08);
      this.possPasses = 0;
      if (why === 'press' && f > 0.5) {
        t.stats.pressWins++;
        this.emit('press', newIdx, `${t.name} 압박으로 공을 빼앗았습니다 (상대 진영)`);
      }
      void prev;
    }

    // ---------- 한 번의 행동 ----------
    tick() {
      this.tickEvents = [];
      if (this.over) return this.tickEvents;
      this.lastAction = null;
      this.movePlayers();
      const ai = this.poss, di = 1 - ai, A = this.teams[ai], D = this.teams[di];
      if (this.dead > 0) this.dead--; // 스로인·프리킥·골킥을 준비하는 시간
      else {
        A.stats.poss++;
        this.sinceTurnover++;
        this.decideAndAct(ai, di, A, D);
      }

      // 체력
      for (const t of this.teams) {
        const tc = t.tactic;
        let drain = 0.000115 * (1 + 0.45 * tc.press + 0.22 * tc.tempo + 0.13 * Math.max(0, tc.mentality - 2));
        if (this.poss !== t.side) drain *= 1.15;
        let wsum = 0, wn = 0; for (const p of t.players) if (p.role !== 'GK') { wsum += workload(p.role, tc); wn++; }
        const norm = wn / wsum; // 팀 평균 소모량은 지시가 같으면 포메이션과 무관하게 같다
        for (const p of t.players) p.st = Math.max(0.2, p.st - drain * workload(p.role, tc) * (p.role === 'GK' ? 1 : norm));
        this.refreshStam(t);
      }

      this.time += TICK_SEC;
      if (this.half === 1 && this.time >= 45 * 60 + this.stoppage[0]) {
        this.half = 2; this.halfTimePending = true;
        this.emit('half', -1, '전반 종료');
        for (const t of this.teams) { for (const p of t.players) p.st = Math.min(1, p.st + 0.06); this.refreshStam(t); }
        this.kickoff(1 - this.firstKick);
      } else if (this.half === 2 && this.time >= 45 * 60 + this.stoppage[0] + 45 * 60 + this.stoppage[1]) {
        this.over = true;
        this.emit('end', -1, `경기 종료 ${this.teams[0].stats.goals} : ${this.teams[1].stats.goals}`);
      }
      return this.tickEvents;
    }

    decideAndAct(ai, di, A, D) {
      const rng = this.rng, tc = A.tactic, dtc = D.tactic;
      const bx = this.ball.x, by = this.ball.y;
      const [bf, byl] = this.toLocal(A, bx, by);
      const ment = (tc.mentality - 2) / 2;
      const stamDiff = A.stam - D.stam;

      // 1) 압박에 공을 뺏길 위험
      const ownBallD = 1 - bf;
      const engage = ownBallD < [0.42, 0.62, 1.01][dtc.press];
      const pressMult = (engage ? [0.75, 1.1, 1.9][dtc.press] : 0.6) * (1 + 1.0 * clamp((bf - 0.62) / 0.25, 0, 1)); // 골문 앞에서는 더 거칠게 붙는다
      const carrierP = this.pressureAt(di, bx, by, 5, true);
      const holdRisk = [0.85, 1.0, 0.95][tc.tempo];
      if (rng() < 0.022 * carrierP * pressMult * holdRisk * (1 - 0.3 * stamDiff) * (1 + 0.5 * (1 - A.players[this.carrier].st))) { // 지친 선수는 공을 더 잘 뺏긴다
        this.lastAction = { type: 'tackle', fx: bx, fy: by, tx: bx, ty: by, ok: false };
        if (this.maybeFoul(ai, di, bx, by)) return;
        this.turnover(di, bx, by, 'press');
        return;
      }

      const options = [];
      const caution = [1.5, 1.0, 0.75][tc.tempo] * (1 - 0.15 * ment);
      const lossCost = (f) => caution * (0.9 * this.threat(1 - f, 0.5) + 0.01);
      const V = (f, y) => this.threat(f, y) + 0.03 + 0.05 * f; // 그 위치에서 공을 지킬 때의 가치

      // 2) 패스 후보
      const players = A.players;
      const tg = this.targetsFor(ai);
      players.forEach((p, i) => {
        if (i === this.carrier) return;
        const tx = p.x + (tg[i][0] - p.x) * 0.5, ty = p.y + (tg[i][1] - p.y) * 0.5;
        const d = dist(bx, by, tx, ty);
        if (d < 4 || d > 60) return;
        const [tf, tyl] = this.toLocal(A, tx, ty);
        if (p.role === 'GK' && bf > 0.4) return;
        const lb = this.laneBlock(di, bx, by, tx, ty);
        const rp = this.pressureAt(di, tx, ty, 7, false);
        let style = 0;
        if (tc.passing === 0) style = d < 20 ? 0.35 : d > 30 ? -0.45 : 0;
        else if (tc.passing === 2) style = d > 28 ? 0.35 : d < 15 ? -0.15 : 0;
        const longPen = d > 30 ? -0.6 - 0.02 * (d - 30) : 0;
        const s = sig(3.7 - 0.04 * d - 1.5 * lb - 1.1 * rp + style + longPen + 0.6 * stamDiff + [0.2, 0, -0.12][tc.tempo]);
        let u = s * V(tf, tyl) - (1 - s) * lossCost((bf + tf) / 2);
        const gain = (tf - bf) * PL;
        u += [0, 0.0007, 0.0016][tc.tempo] * gain;
        if (tc.passing === 0 && d > 28) u *= 0.5;
        if (tc.passing === 2 && d > 28) u *= 1.4;
        const wide = Math.abs(tyl - 0.5) > 0.27;
        if (tc.focus === 2 && wide && tf > 0.45) u += 0.022;
        if (tc.focus === 0 && !wide && tf > 0.45) u += 0.015;
        if (p.role === 'GK') u -= 0.02;
        options.push({ kind: 'pass', i, tx, ty, s, u, d });
      });

      // 3) 스루 패스 (수비 라인 뒤 공간)
      const off = this.offsideLine(ai);
      const space = (1 - off) * PL - 6;
      if (space > 11 && bf > 0.3 && bf < 0.88) {
        players.forEach((p, i) => {
          if (i === this.carrier || p.role === 'GK') return;
          const [pf, pyl] = this.toLocal(A, p.x, p.y);
          if (pf < off - 0.035 || pf < bf - 0.02) return;
          const run = Math.min(space - 3, 16);
          const tf = Math.min(off + run / PL, 0.86), tyl = clamp(pyl + (0.5 - pyl) * 0.25, 0.12, 0.88);
          const [tx, ty] = this.toWorld(A, tf, tyl);
          const d = dist(bx, by, tx, ty);
          if (d > 55) return;
          const lb = this.laneBlock(di, bx, by, tx, ty);
          const rp = this.pressureAt(di, tx, ty, 9, false);
          const s = sig(-0.5 - 1.4 * lb - 1.1 * rp + 0.04 * (space - 18) - 0.02 * Math.max(0, d - 25)
            + [-0.15, 0, 0.3][tc.tempo] + (tc.passing === 2 ? 0.15 : 0) + 0.5 * stamDiff);
          const offP = [0.05, 0.11, 0.19][dtc.line];
          let u = s * (1 - offP) * V(tf, tyl) - (1 - s * (1 - offP)) * lossCost((bf + tf) / 2) * 0.6;
          u += [-0.01, 0, 0.012][tc.tempo] - 0.012;
          options.push({ kind: 'through', i, tx, ty, s, u, offP, space });
        });
      }

      // 걷어내기: 우리 진영 깊은 곳에서 앞쪽으로 길게
      if (bf < 0.32) {
        const fwd = players.filter((p) => p.role !== 'GK').map((p) => this.toLocal(A, p.x, p.y)).sort((a, b) => b[0] - a[0])[0];
        const [tx, ty] = this.toWorld(A, clamp(Math.max(fwd[0], 0.5), 0.5, 0.72), clamp(fwd[1], 0.15, 0.85));
        const aN = this.pressureAt(ai, tx, ty, 13, true), dN = this.pressureAt(di, tx, ty, 13, true);
        const p = sig(0.9 * (aN - dN) - 0.2 + (tc.passing === 2 ? 0.25 : 0));
        const [tf, tyl] = this.toLocal(A, tx, ty);
        const u = p * V(tf, tyl) - (1 - p) * lossCost(tf) + 0.012 * carrierP;
        options.push({ kind: 'clear', tx, ty, s: p, u });
      }

      // 4) 드리블 전진
      {
        const [tx, ty] = this.toWorld(A, Math.min(bf + 6 / PL, 0.97), byl + (0.5 - byl) * 0.12);
        const path = this.pressureAt(di, (bx + tx) / 2, (by + ty) / 2, 7, false) + this.pressureAt(di, tx, ty, 7, false);
        const s = sig(1.0 - 1.0 * this.pressureAt(di, bx, by, 6, true) - 1.1 * path - 0.7 * this.goalSide(di, bx, by, 14) + 0.4 * stamDiff);
        const [tf, tyl] = this.toLocal(A, tx, ty);
        const u = s * V(tf, tyl) - (1 - s) * lossCost(bf) + [-0.004, 0, 0.004][tc.tempo] + [-0.012, -0.002, 0.008][tc.dribbling];
        options.push({ kind: 'dribble', tx, ty, s, u });
      }

      // 4-1) 운반: 수비가 없는 쪽으로 공을 몰고 간다 (실제 축구의 '공 잡고 보기')
      {
        let best = null;
        for (const [df, dy] of [[4.5, 0], [3.5, -4], [3.5, 4], [0, -5], [0, 5], [-3, 0]]) {
          const [cf, cyl] = [clamp(bf + df / PL, 0.02, 0.95), clamp(byl + dy / PW, 0.04, 0.96)];
          const [tx, ty] = this.toWorld(A, cf, cyl);
          if (df > 0 && cf > 0.8) continue;                       // 박스 근처에서는 몰고 들어갈 수 없다(돌파·패스·슈팅뿐)
          const pr = this.pressureAt(di, tx, ty, 7, false);
          const gs = df > 0 ? this.goalSide(di, bx, by, 13) * (0.5 + 1.6 * clamp((bf - 0.45) / 0.3, 0, 1)) : 0; // 앞을 막는 수비
          const s = sig(3.2 - 2.0 * pr - 0.9 * carrierP - 1.1 * gs);
          const u = s * V(cf, cyl) - (1 - s) * lossCost(bf);
          if (!best || u > best.u) best = { kind: 'carry', tx, ty, s, u };
        }
        best.u += [0.017, 0.011, 0.004][tc.tempo] + (this.justReceived ? 0.008 : 0) - 0.007 * this.carryRun + [-0.004, 0, 0.003][tc.dribbling];
        options.push(best);
      }

      // 5) 슈팅
      const gx = A.side === 0 ? PL : 0, gy = PW / 2;
      const dGoal = dist(bx, by, gx, gy);
      if (dGoal < 34) {
        const xg = this.shotXg(ai, di, bx, by);
        const long = dGoal > 18;
        let u = xg * (1.5 + 0.3 * ment) + 0.006;
        if (long) u += [-0.03, -0.006, 0.012][tc.shooting];      // 중거리: 지시에 따라 아끼거나 과감하게
        else if (tc.shooting === 0 && xg < 0.1) u -= 0.012;      // '확실할 때'는 박스 안에서도 더 만든다
        options.push({ kind: 'shot', xg, u, long });
      }

      // 6) 크로스
      if (bf > 0.66 && Math.abs(byl - 0.5) > 0.25) {
        const [tx, ty] = this.toWorld(A, 0.915, 0.5 + (rng() - 0.5) * 0.16);
        const aN = this.pressureAt(ai, tx, ty, 11, true), dN = this.pressureAt(di, tx, ty, 11, true);
        const pHead = sig(-0.7 + 0.6 * (aN - 0.55 * dN) + (tc.focus === 2 ? 0.3 : 0));
        const xgH = clamp(0.11 * (1 + 0.15 * (aN - dN)), 0.05, 0.2);
        const u = (pHead * xgH * 1.25 + 0.009) * [0.7, 1, 1.25][tc.width] * (tc.focus === 2 ? 1.2 : tc.focus === 0 ? 0.75 : 1);
        options.push({ kind: 'cross', tx, ty, pHead, xgH, u });
      }

      // 선택: 효용이 높은 것을 확률적으로
      const beta = 55;
      let mx = -1e9; for (const o of options) if (o.u > mx) mx = o.u;
      let tot = 0; for (const o of options) { o.w = Math.exp(beta * (o.u - mx)); tot += o.w; }
      let r = rng() * tot, pick = options[0];
      for (const o of options) { r -= o.w; if (r <= 0) { pick = o; break; } }

      const wasReceived = this.justReceived; this.justReceived = false;
      if (pick.kind !== 'carry') this.carryRun = 0;
      void wasReceived;
      this.execute(pick, ai, di, A, D, bf);
    }

    shotXg(ai, di, bx, by) {
      const A = this.teams[ai], D = this.teams[di];
      const gx = A.side === 0 ? PL : 0, gy = PW / 2;
      const d = dist(bx, by, gx, gy);
      const a1 = Math.atan2(gy - 3.66 - by, gx - bx), a2 = Math.atan2(gy + 3.66 - by, gx - bx);
      let ang = Math.abs(a1 - a2); if (ang > Math.PI) ang = 2 * Math.PI - ang;
      let xg = 0.95 * sig(-1.3 + 2.0 * ang - 0.1 * d);
      // 슈팅 각도 안의 수비수(골키퍼 제외)가 막는다
      let cone = 0;
      for (const p of D.players) {
        if (p.role === 'GK') continue;
        const vx = gx - bx, vy = gy - by, wx = p.x - bx, wy = p.y - by;
        const t = (vx * wx + vy * wy) / (vx * vx + vy * vy);
        if (t <= 0 || t >= 1) continue;
        const half = 3.66 * t + 1.2;
        const perp = Math.abs(vx * wy - vy * wx) / Math.hypot(vx, vy);
        if (perp < half) cone += 1 - perp / (half + 0.5);
      }
      xg *= 1 / (1 + 0.85 * cone);
      xg *= 1 - 0.25 * Math.min(1.6, this.pressureAt(di, bx, by, 5, true));
      xg *= 0.9 + 0.1 * A.stam;
      // 골키퍼가 자리를 비웠으면(높게 나와 있으면) 기회가 커진다
      const gk = D.players.find((p) => p.role === 'GK');
      const gkOff = dist(gk.x, gk.y, gx, gy);
      if (gkOff > 9) xg = Math.min(0.9, xg * (1 + (gkOff - 9) * 0.04));
      return clamp(xg, 0.01, 0.92);
    }

    execute(o, ai, di, A, D, bf) {
      const rng = this.rng, bx = this.ball.x, by = this.ball.y;
      const counterNow = this.sinceTurnover <= 8 && !this.counterFlag && bf > 0.62;
      if (counterNow) {
        const [, ] = [0];
        const fromF = 1;
        void fromF;
      }
      switch (o.kind) {
        case 'pass': {
          A.stats.passes++;
          this.notePass(A, o.d, o.tx, o.ty);
          if (rng() < o.s) {
            A.stats.passOk++;
            this.lastAction = { type: 'pass', fx: bx, fy: by, tx: o.tx, ty: o.ty, ok: true };
            this.ball.x = o.tx; this.ball.y = o.ty; this.carrier = o.i;
            const p = A.players[o.i]; p.x = o.tx; p.y = o.ty; this.justReceived = true;
          } else {
            const fr = 0.45 + rng() * 0.55;
            let ix = bx + (o.tx - bx) * fr, iy = by + (o.ty - by) * fr;
            const nearLine = Math.min(o.ty, PW - o.ty) < 9;
            if (rng() < (nearLine ? 0.5 : 0.12)) { // 터치라인 밖으로: 상대 스로인
              ix = o.tx; iy = o.ty < PW / 2 ? 0.5 : PW - 0.5;
              this.lastAction = { type: 'pass', fx: bx, fy: by, tx: ix, ty: iy, ok: false };
              this.turnover(di, ix, iy, 'out'); this.dead = 2; D.stats.throwIns = (D.stats.throwIns || 0) + 1;
            } else {
              this.lastAction = { type: 'pass', fx: bx, fy: by, tx: ix, ty: iy, ok: false };
              this.turnover(di, ix, iy, 'intercept');
            }
          }
          break;
        }
        case 'through': {
          A.stats.through++; A.stats.passes++;
          this.notePass(A, dist(bx, by, o.tx, o.ty), o.tx, o.ty);
          if (rng() < o.offP) {
            A.stats.offsides++;
            this.lastAction = { type: 'through', fx: bx, fy: by, tx: o.tx, ty: o.ty, ok: false };
            this.emit('offside', ai, `${A.name} 침투 패스 — 오프사이드! (${D.name} 라인 컨트롤)`);
            const [lx, ly] = this.toWorld(D, 0.2, 0.5);
            this.turnover(di, lx, ly, 'offside'); this.dead = 2;
          } else if (rng() < o.s) {
            A.stats.throughOk++; A.stats.passOk++;
            this.lastAction = { type: 'through', fx: bx, fy: by, tx: o.tx, ty: o.ty, ok: true };
            this.ball.x = o.tx; this.ball.y = o.ty; this.carrier = o.i;
            const p = A.players[o.i]; p.x = o.tx; p.y = o.ty;
            const [tf] = this.toLocal(A, o.tx, o.ty);
            if (tf > 0.72) this.emit('through', ai, `${A.name} 수비 뒤 공간으로 스루 패스 성공! (뒷공간 ${Math.round(o.space)}m)`);
          } else {
            const fr = 0.6 + rng() * 0.4;
            const ix = bx + (o.tx - bx) * fr, iy = by + (o.ty - by) * fr;
            this.lastAction = { type: 'through', fx: bx, fy: by, tx: ix, ty: iy, ok: false };
            this.turnover(di, ix, iy, 'intercept');
          }
          break;
        }
        case 'clear': {
          A.stats.clears = (A.stats.clears || 0) + 1;
          this.notePass(A, dist(bx, by, o.tx, o.ty), o.tx, o.ty);
          if (rng() < o.s) {
            this.lastAction = { type: 'pass', fx: bx, fy: by, tx: o.tx, ty: o.ty, ok: true };
            let best = this.carrier, bd = 1e9;
            A.players.forEach((p, i) => { if (p.role === 'GK') return; const d = dist(p.x, p.y, o.tx, o.ty); if (d < bd) { bd = d; best = i; } });
            this.ball.x = o.tx; this.ball.y = o.ty; this.carrier = best; A.players[best].x = o.tx; A.players[best].y = o.ty;
          } else {
            this.lastAction = { type: 'pass', fx: bx, fy: by, tx: o.tx, ty: o.ty, ok: false };
            this.turnover(di, o.tx, o.ty, 'clear');
          }
          break;
        }
        case 'dribble': case 'carry': {
          if (o.kind === 'carry') { A.stats.carries++; this.carryRun++; } else A.stats.takeOns++;
          if (rng() < o.s) {
            this.lastAction = { type: 'dribble', fx: bx, fy: by, tx: o.tx, ty: o.ty, ok: true };
            this.ball.x = o.tx; this.ball.y = o.ty;
            const p = A.players[this.carrier]; p.x = o.tx; p.y = o.ty;
          } else {
            this.lastAction = { type: 'tackle', fx: bx, fy: by, tx: bx, ty: by, ok: false };
            if (this.maybeFoul(ai, di, bx, by)) break;
            this.turnover(di, bx, by, 'press');
          }
          break;
        }
        case 'shot': if (o.long) A.stats.longShots++; this.resolveShot(ai, di, o.xg, bx, by, o.long ? 'long' : 'shot', counterNow); break;
        case 'cross': {
          A.stats.crosses++;
          this.observe(A, 'wideRate', 1, 0.04);
          this.lastAction = { type: 'cross', fx: bx, fy: by, tx: o.tx, ty: o.ty, ok: true };
          if (rng() < o.pHead) {
            this.ball.x = o.tx; this.ball.y = o.ty;
            let best = this.carrier, bd = 1e9;
            A.players.forEach((p, i) => { if (p.role === 'GK') return; const d = dist(p.x, p.y, o.tx, o.ty); if (d < bd) { bd = d; best = i; } });
            this.carrier = best; A.players[best].x = o.tx; A.players[best].y = o.ty;
            this.resolveShot(ai, di, o.xgH, o.tx, o.ty, 'header', counterNow);
          } else {
            this.lastAction.ok = false;
            if (rng() < 0.4) { this.corner(ai, di); break; } // 수비가 걷어내 코너킥
            const [cx, cy] = this.toWorld(D, 0.14 + rng() * 0.12, 0.3 + rng() * 0.4);
            this.turnover(di, cx, cy, 'clear');
          }
          break;
        }
      }
    }

    resolveShot(ai, di, xg, sx, sy, kind, counter) {
      const A = this.teams[ai], D = this.teams[di], rng = this.rng;
      A.stats.shots++; A.stats.xg += xg;
      this.observe(A, 'passesPerPoss', this.possPasses || 0, 0.08); this.possPasses = 0;
      if (xg >= 0.3) A.stats.bigChances++;
      if (counter) { A.stats.counters++; this.counterFlag = true; }
      const gx = A.side === 0 ? PL : 0;
      const tag = (counter ? '역습 ' : '') + (kind === 'header' ? '헤더' : kind === 'long' ? '중거리슛' : kind === 'fk' ? '프리킥' : '슈팅');
      const xgTxt = `기대득점 ${xg.toFixed(2)}`;
      const goalY = PW / 2 + (rng() - 0.5) * 6;
      if (rng() < xg) {
        A.stats.goals++; A.stats.onTarget++;
        this.lastAction = { type: 'shot', fx: sx, fy: sy, tx: gx, ty: goalY, ok: true };
        this.emit('goal', ai, `골! ${A.name} ${tag} 득점 (${xgTxt}) — ${this.teams[0].stats.goals}:${this.teams[1].stats.goals}`);
        this.kickoff(di);
        return;
      }
      const onT = rng() < 0.32 + xg * 0.6;
      if (onT) A.stats.onTarget++;
      this.lastAction = { type: 'shot', fx: sx, fy: sy, tx: gx, ty: onT ? goalY : PW / 2 + (rng() < .5 ? -1 : 1) * (5 + rng() * 6), ok: false };
      if (xg >= 0.15 || A.stats.shots % 3 === 0) this.emit('shot', ai, `${A.name} ${tag} — ${onT ? '골키퍼 선방' : '골문 벗어남'} (${xgTxt})`);
      if (onT && rng() < 0.35) this.corner(ai, di);
      else {
        const gk = D.players.findIndex((p) => p.role === 'GK');
        this.poss = di; this.carrier = gk;
        const [kx, ky] = this.toWorld(D, 0.05, 0.5);
        this.ball.x = kx; this.ball.y = ky; D.players[gk].x = kx; D.players[gk].y = ky;
        this.sinceTurnover = 0; this.counterFlag = false; this.dead = 3; this.justReceived = false; this.carryRun = 0;
      }
    }

    // 태클이 반칙이 되는 경우: 공격팀이 프리킥으로 이어간다. 골문 근처면 직접 슈팅.
    maybeFoul(ai, di, bx, by) {
      const A = this.teams[ai], D = this.teams[di], rng = this.rng;
      if (rng() >= [0.2, 0.26, 0.33][D.tactic.press]) return false;
      D.stats.fouls++;
      const gx = A.side === 0 ? PL : 0, d = dist(bx, by, gx, PW / 2), central = Math.abs(by - PW / 2) < 16;
      if (rng() < 0.14) { D.stats.yellows++; this.emit('card', di, `${D.name} 거친 태클로 경고`); }
      this.dead = 3; this.justReceived = false; this.carryRun = 0;
      if (d < 30 && d > 17 && central && rng() < 0.6) {
        this.dead = 0;
        this.resolveShot(ai, di, 0.055 + 0.03 * (30 - d) / 13, bx, by, 'fk', false);
      }
      return true;
    }

    corner(ai, di) {
      const A = this.teams[ai], D = this.teams[di], rng = this.rng;
      const aN = 4 + (A.tactic.mentality >= 3 ? 1 : 0), dN = 6 + (D.tactic.mentality <= 1 ? 1 : 0);
      const pHead = sig(-0.9 + 0.35 * (aN - dN));
      const [cx, cy] = this.toWorld(A, 0.995, rng() < 0.5 ? 0.01 : 0.99);
      const [tx, ty] = this.toWorld(A, 0.93, 0.45 + rng() * 0.1);
      A.stats.crosses++; A.stats.corners++;
      if (rng() < pHead) {
        this.ball.x = tx; this.ball.y = ty;
        this.resolveShot(ai, di, 0.07 + 0.01 * (aN - dN + 2), tx, ty, 'header', false);
        this.lastAction = Object.assign(this.lastAction || {}, {});
      } else {
        const [rx, ry] = this.toWorld(D, 0.18 + rng() * 0.15, 0.3 + rng() * 0.4);
        this.lastAction = { type: 'cross', fx: cx, fy: cy, tx: rx, ty: ry, ok: false };
        this.turnover(di, rx, ry, 'clear');
      }
    }
  }

  // ---------- AI 감독 ----------
  // level 0: 전술 고정, 1: 점수·시간에 반응, 2: 상대 전술까지 읽고 대응
  function aiAdjust(match, aiIdx, level) {
    const me = match.teams[aiIdx], opp = match.teams[1 - aiIdx];
    const minute = match.time / 60;
    const diff = me.stats.goals - opp.stats.goals;
    const t = Object.assign({}, me.tactic), o = opp.tactic;
    const reasons = [];
    if (level >= 2) {
      if (o.line === 2 && t.passing !== 2) { t.passing = 2; t.tempo = 2; reasons.push('상대 높은 라인 뒤를 노려 롱패스·빠른 템포'); }
      else if (o.press === 2 && o.line < 2 && t.passing === 0) { t.passing = 1; reasons.push('상대 압박을 피하려 패스 길이 조정'); }
      if (o.width === 0 && t.focus !== 2) { t.focus = 2; t.width = 2; reasons.push('좁게 선 상대의 측면 공략'); }
      else if (o.width === 2 && t.focus === 2) { t.focus = 0; reasons.push('넓게 벌린 상대의 중앙 공략'); }
      if (o.line === 0 && o.mentality <= 1 && t.press === 2) { t.press = 1; reasons.push('내려앉은 상대에 압박 완화(체력 관리)'); }
      if (opp.stats.through >= 4 && opp.stats.throughOk / Math.max(1, opp.stats.through) > 0.4 && t.line === 2) { t.line = 1; reasons.push('뒷공간 허용이 많아 라인 내림'); }
    }
    if (level >= 1) {
      if (diff < 0 && minute >= 60 && t.mentality < 4) { t.mentality = Math.min(4, t.mentality + (minute >= 78 ? 2 : 1)); t.tempo = 2; reasons.push('뒤지고 있어 공격 강화'); }
      if (diff > 0 && minute >= 70 && t.mentality > 1) { t.mentality = 1; t.line = Math.min(t.line, 1); t.tempo = 0; reasons.push('앞서고 있어 잠그기'); }
      if (me.stam < 0.55 && t.press === 2) { t.press = 1; reasons.push('체력 저하로 압박 낮춤'); }
      if (me.subs > 0 && me.windows > 0 && minute >= 55) {
        const limit = minute >= 75 ? 0.72 : 0.62;
        const tired = me.players.map((p, i) => [p.st, i, p.role]).filter((x) => x[2] !== 'GK' && x[0] < limit).sort((a, b) => a[0] - b[0]);
        const n = Math.min(tired.length, me.subs, minute >= 75 ? 3 : 2);
        if (n > 0) match.substitute(aiIdx, tired.slice(0, n).map((x) => x[1]));
      }
    }
    const changed = Object.keys(t).filter((k) => t[k] !== me.tactic[k]);
    if (changed.length) {
      match.setTactic(aiIdx, t);
      match.emit('tactic', aiIdx, `${me.name} 감독 전술 변경: ${reasons.join(', ')}`);
    }
    return changed;
  }

  const api = { Match, FORMATIONS, TACTIC_OPTIONS, PRESETS, aiAdjust, PL, PW, TICK_SEC };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TacticsEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);
