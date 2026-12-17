// ⚖️ 위기 대응 비교(옛 '순환매 연습' 앱에서 옮김, v0.5.0): 같은 과거 1분봉에서 7가지 대응을 똑같은 조건으로 자동 실행해 비교한다.
// 계산은 이 앱의 모의 선물 엔진(Engine)으로 한다 — 격리 증거금, 양방향(헤지용), 수수료(테이커), 펀딩비(8시간마다),
// 강제청산은 그 포지션 증거금이 0원이 될 때만(사장님 기준). 1분봉은 체결 4번(양봉 시가→저가→고가→종가, 음봉 시가→고가→저가→종가)으로 푼다.
// 청산은 1분봉 체결가를 마크 가격으로 보고 계산한다(과거 마크 가격 봉을 따로 받지 않음).
(function (root) {
  'use strict';
  const E = (typeof module !== 'undefined' && module.exports) ? require('./engine.js') : root.Engine;
  const FUND_MS = 8 * 3600e3;

  const METHODS = [
    { id: 'hold', name: '버티기(아무것도 안 함)', color: '#9aa4b2', rule: '아무 대응도 하지 않습니다. 손실이 본전으로 돌아오면 정리하고, 증거금이 0원이 되면 강제청산됩니다. 비교 기준입니다.' },
    { id: 'stop', name: '전량 손절', color: '#ff5a6e', rule: '위기 신호 가격(증거금 대비 손실 %)에 닿으면 바로 전부 정리하고 끝냅니다.' },
    { id: 'partial', name: '부분 손절', color: '#f0a33a', rule: '위기 신호에서 절반을 정리하고, 그 거리의 1.6배만큼 더 밀리면 나머지도 정리합니다. 중간에 본전으로 돌아오면 정리.' },
    { id: 'hedge', name: '헤지(반대 포지션)', color: '#a78bfa', rule: '위기 신호에서 같은 수량의 반대 포지션을 엽니다(양방향). 가장 밀린 가격에서 정한 %만큼 되돌아오면 헤지를 풀고, 푼 가격에서 같은 %만큼 다시 밀리면 또 겁니다(최대 3번). 전체 손익이 본전이면 모두 정리.' },
    { id: 'margin', name: '증거금 추가', color: '#5b9bff', rule: '강제청산가까지 1.5% 안으로 오면 처음 증거금만큼 더 넣습니다(정한 횟수까지). 수량은 그대로, 강제청산가만 멀어집니다.' },
    { id: 'rotation', name: '순환매', color: '#25c46a', rule: '마지막 차수보다 추매 간격만큼 빠질 때마다 처음과 같은 수량을 추매하고, 그 차수 가격보다 정리 목표만큼 오르면 그 분만 정리합니다(추매 한도까지). 본전이면 전량 정리.' },
    { id: 'avg', name: '물타기', color: '#d4a017', rule: '추매 간격만큼 빠질 때마다 같은 수량을 추매만 합니다(정리 없음, 한도까지). 본전에 오면 전량 정리.' },
  ];

  const pathOf = (c) => (c.close >= c.open ? [c.open, c.low, c.high, c.close] : [c.open, c.high, c.low, c.close]);
  const OFF = [0, 15e3, 30e3, 59e3];
  // m1 = [{time, open, high, low, close}] 오래된 것부터, e = 진입 봉 번호(그 봉 시가에 진입)
  // P = {inst?, side, seed, marginPct, lev, trig, hedgeRel, marginAdds, feeT, feeM, step, tp, maxAdds, fundRate(t)→비율}
  function run(m1, e, P, mid) {
    const inst = P.inst || 'BTC', sp = E.spec(inst);
    const mk = (p, t) => ({ inst, asks: [[p, 1e9]], bids: [[p, 1e9]], last: p, mark: p, t });
    const d = P.side === 'long' ? 1 : -1;
    const dir = P.side, opp = d > 0 ? 'short' : 'long';
    const s = E.create(P.seed, 'hedge');
    s.lev = P.lev; s.mode = 'isolated'; s.feeT = P.feeT; s.feeM = P.feeM;
    const B = E.posOf(s, inst);
    const entryP = m1[e].open, t0 = m1[e].time;
    const M0 = P.seed * P.marginPct / 100;
    const q0 = E.floorQ(M0 * P.lev / entryP, inst);
    const trigMove = P.trig / 100 / P.lev;
    const trigP = entryP * (1 - d * trigMove);
    const passed = (p, lv) => (d > 0 ? p <= lv : p >= lv);
    const log = [];
    let acts = 0;
    const say = (t, m, act) => { log.push({ t, m }); if (act !== false) acts += 1; };
    const fx = (v) => v.toLocaleString('en-US', { maximumFractionDigits: sp.dec });
    const open = (side, q, p, t) => E.place(s, { inst, kind: 'market', side: side === 'long' ? 'buy' : 'sell', posSide: side, qty: q, tag: '비교' }, mk(p, t));
    const close = (side, q, p, t, tag) => {
      const ps = B[side]; if (!ps) return null;
      return E.place(s, { inst, kind: 'market', side: side === 'long' ? 'sell' : 'buy', posSide: side, qty: Math.min(q, ps.qty), reduceOnly: true, tag: tag || '정리' }, mk(p, t));
    };
    const closeAll = (p, t, tag) => { for (const ps of E.list(s)) close(ps.side, ps.qty, p, t, tag); };
    const fundRate = P.fundRate || (() => 0.0001);

    const r0 = open(dir, q0, entryP, t0);
    if (!r0.ok) return { id: mid, error: r0.msg, final: 0, pct: 0, worst: 0, worstPct: 0, liq: false, reason: '진입 못 함', exitT: t0, acts: 0, log: [{ t: t0, m: '진입 못 함: ' + r0.msg }], curve: [], entryP, trigP, fees: 0, funding: 0 };
    say(t0, (dir === 'long' ? '롱' : '숏') + ' 진입 ' + q0.toFixed(sp.qdec) + ' ' + inst + ' @ ' + fx(entryP) + ' (격리 증거금 ' + M0.toFixed(0) + ' USDT, ' + P.lev + '배)', false);
    const st = { hedgeN: 0, ext: 0, rehedgeAt: 0, marginAdds: 0, partialDone: 0 };
    let crisis = false, done = false, reason = '', exitT = 0, worst = 0, liq = false;
    let nextF = Math.ceil((t0 + 1) / FUND_MS) * FUND_MS;
    const curve = [];
    let p = entryP, t = t0;

    for (let i = e; i < m1.length && !done; i++) {
      const c = m1[i], ticks = pathOf(c);
      for (let k = 0; k < 4 && !done; k++) {
        p = ticks[k]; t = c.time + OFF[k];
        if (i === e && k === 0) continue; // 진입한 바로 그 가격
        // 0) 펀딩비(UTC 0·8·16시)
        while (t >= nextF) { if (E.list(s).length) E.applyFunding(s, fundRate(nextF), p, nextF); nextF += FUND_MS; }
        // 1) 강제청산(포지션마다 증거금 0원)
        const had = { main: !!B[dir], hedge: !!B[opp] };
        E.onMark(s, p, mk(p, t));
        if (had.hedge && !B[opp]) { liq = true; say(t, '⚠️ 헤지 포지션 강제청산 @ ' + fx(p), false); }
        if (had.main && !B[dir]) {
          liq = true; say(t, '⚠️ 본 포지션 강제청산 @ ' + fx(p) + ' (증거금 0원)', false);
          closeAll(p, t); done = true; reason = '강제청산'; exitT = t; break;
        }
        const main = B[dir];
        // 2) 위기 신호
        if (!crisis && passed(p, trigP)) { crisis = true; say(t, '위기 신호 @ ' + fx(p) + ' (증거금 대비 −' + P.trig + '%)', false); }
        // 3) 방법별 행동
        if (mid === 'stop' && crisis) { closeAll(p, t, '손절'); say(t, '전량 손절 @ ' + fx(p)); done = true; reason = '손절'; exitT = t; break; }
        if (mid === 'partial' && crisis) {
          if (st.partialDone === 0) { close(dir, E.floorQ(main.qty / 2, inst), p, t, '부분 손절'); st.partialDone = 1; say(t, '절반 손절 @ ' + fx(p)); }
          else if (passed(p, entryP * (1 - d * trigMove * 1.6))) { closeAll(p, t, '손절'); say(t, '나머지 손절 @ ' + fx(p)); done = true; reason = '손절'; exitT = t; break; }
        }
        if (mid === 'hedge') {
          const h = B[opp];
          if (h) {
            st.ext = d > 0 ? Math.min(st.ext, p) : Math.max(st.ext, p);
            if (d > 0 ? p >= st.ext * (1 + P.hedgeRel / 100) : p <= st.ext * (1 - P.hedgeRel / 100)) {
              const r = close(opp, h.qty, p, t, '헤지 풀기');
              const pnl = r && r.ok ? s.fills[0].pnl : 0;
              st.rehedgeAt = p * (1 - d * P.hedgeRel / 100);
              say(t, '헤지 풀기 @ ' + fx(p) + ' (헤지 손익 ' + (pnl >= 0 ? '+' : '−') + Math.abs(pnl).toFixed(0) + ' USDT)');
            }
          } else if (st.hedgeN < 3 && crisis && (st.hedgeN === 0 || passed(p, st.rehedgeAt))) {
            const r = open(opp, main.qty, p, t);
            if (r.ok) { st.hedgeN += 1; st.ext = p; say(t, '헤지 ' + st.hedgeN + '번째 @ ' + fx(p)); }
            else { st.hedgeN = 3; say(t, '헤지 못 함(' + r.msg + ')', false); }
          }
        }
        if (mid === 'margin') {
          const lp = E.liqPrice(s, main);
          if (lp && Math.abs(p - lp) / p < 0.015 && st.marginAdds < P.marginAdds) {
            const r = E.addMargin(s, dir, M0, p, t, inst);
            if (r.ok) { st.marginAdds += 1; crisis = true; say(t, '증거금 추가 ' + st.marginAdds + '번째 +' + M0.toFixed(0) + ' USDT → 강제청산가 ' + fx(E.liqPrice(s, main))); }
            else st.marginAdds = P.marginAdds;
          }
        }
        if (mid === 'rotation' || mid === 'avg') {
          const last = main.lots[main.lots.length - 1];
          if (main.lots.length - 1 < P.maxAdds && passed(p, last.px * (1 - d * P.step / 100))) {
            const r = open(dir, q0, p, t);
            if (r.ok) { crisis = true; say(t, (main.lots.length - 1) + '번째 추매 @ ' + fx(p) + ' → 평단 ' + fx(main.entry)); }
          }
          if (mid === 'rotation' && main.lots.length > 1) {
            const l2 = main.lots[main.lots.length - 1];
            if (d > 0 ? p >= l2.px * (1 + P.tp / 100) : p <= l2.px * (1 - P.tp / 100)) {
              const r = close(dir, l2.qty, p, t, '추가분 정리');
              const pnl = r && r.ok ? s.fills[0].pnl : 0;
              say(t, '추가분 정리 @ ' + fx(p) + ' (' + (pnl >= 0 ? '+' : '−') + Math.abs(pnl).toFixed(0) + ' USDT)');
            }
          }
        }
        // 4) 본전 탈출: 위기가 있었던 뒤 전체 손익이 나올 때 수수료까지 빼고 0 이상
        const eqNow = E.equity(s, p);
        if (crisis && E.list(s).length) {
          const closeFee = E.list(s).reduce((a, x) => a + x.qty * p * s.feeT, 0);
          if (eqNow - closeFee >= P.seed) { closeAll(p, t, '본전 탈출'); say(t, '본전 이상에서 전부 정리 @ ' + fx(p)); done = true; reason = '본전 탈출'; exitT = t; break; }
        }
        worst = Math.min(worst, eqNow - P.seed);
      }
      if (!done && (i - e) % 5 === 0) curve.push({ t: c.time, v: E.equity(s, c.close) - P.seed });
    }
    if (!done) { closeAll(p, t, '기간 끝'); reason = crisis ? '기간 끝(마감 정리)' : '기간 끝(위기 없음)'; exitT = t; say(t, '기간 끝, 전부 정리 @ ' + fx(p), false); }
    const final = E.equity(s, p) - P.seed;
    curve.push({ t: exitT, v: final });
    worst = Math.min(worst, final);
    const fees = s.posHist.reduce((a, h) => a + (h.fees || 0), 0);
    const funding = s.posHist.reduce((a, h) => a + (h.funding || 0), 0);
    return { id: mid, final, pct: final / P.seed * 100, worst, worstPct: worst / P.seed * 100, liq, reason, exitT, acts, log, curve, entryP, trigP, q0, M0, fees, funding };
  }

  function runAll(m1, e, P) { return METHODS.map((m) => Object.assign({}, m, run(m1, e, P, m.id))); }

  // 4시간봉에서 '급락(롱)·급등(숏)' 장면 후보: 고점(저점)에서 다음 4개 봉(16시간) 안에 minMove% 이상 밀린 곳
  function findScenes(h4, side, minMove) {
    const out = [];
    for (let i = 0; i < h4.length - 3; i++) {
      const c = h4[i], nxt = h4.slice(i, i + 4), prev = h4.slice(Math.max(0, i - 3), i + 1);
      if (side === 'long') {
        const lo = Math.min(...nxt.map((x) => x.low)), mv = (c.high - lo) / c.high * 100;
        if (mv >= minMove && c.high >= Math.max(...prev.map((x) => x.high))) out.push({ t: c.time, move: mv });
      } else {
        const hi = Math.max(...nxt.map((x) => x.high)), mv = (hi - c.low) / c.low * 100;
        if (mv >= minMove && c.low <= Math.min(...prev.map((x) => x.low))) out.push({ t: c.time, move: mv });
      }
    }
    const pick = [];
    for (const sc of out.sort((a, b) => b.move - a.move)) if (!pick.some((x) => Math.abs(x.t - sc.t) < 86400e3)) pick.push(sc);
    return pick;
  }

  // 장면 1분봉에서 진입 위치: 앞 upto개 봉 중 가장 높은(롱) / 낮은(숏) 봉의 다음 봉
  function entryIndex(m1, side, upto) {
    let best = 0;
    for (let i = 1; i < Math.min(upto, m1.length); i++) if (side === 'long' ? m1[i].high > m1[best].high : m1[i].low < m1[best].low) best = i;
    return Math.min(best + 1, m1.length - 1);
  }

  // 진입 뒤 가장 밀린 곳(%)
  function sceneMove(m1, e, side) {
    const p0 = m1[e].open;
    const ext = side === 'long' ? Math.min(...m1.slice(e).map((c) => c.low)) : Math.max(...m1.slice(e).map((c) => c.high));
    return (ext / p0 - 1) * 100;
  }

  const api = { METHODS, run, runAll, findScenes, entryIndex, sceneMove, pathOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Crisis = api;
})(typeof self !== 'undefined' ? self : this);
