// 모의 선물 엔진 — USDT 무기한(선형) 선물, 교차/격리 증거금. 종목 여러 개(BTC·ETH·SOL·XRP)를 USDT 지갑 하나로.
// 포지션 모드 두 가지(OKX와 같음, 계좌 전체에 하나)
//  - 'hedge'(양방향, 롱/숏 모드): 종목마다 롱 포지션과 숏 포지션을 동시에 따로 가진다. 매수=롱 열기, 매도=숏 열기,
//    정리(감소 전용) 매도=롱 줄이기, 정리 매수=숏 줄이기.
//  - 'net'(단방향): 종목마다 포지션 하나. 반대 주문은 먼저 정리하고 남으면 반대로 연다.
// 화면(DOM)과 상관없이 숫자만 계산한다. 노드에서도 시험할 수 있게 만들었다.
// 계산 방식
//  - 평가손익·청산·증거금률은 마크 가격, 체결은 호가(시장가)·지정가 가격으로 한다.
//  - 시장가는 지금 호가창을 위에서부터 먹으며 평균 체결가를 낸다(미끄러짐 포함).
//  - 지정가는 실제 체결 가격이 내 가격을 "뚫거나(기본)" "닿으면" 체결된 것으로 본다(대기 순서는 알 수 없어서).
//  - 유지 증거금률은 OKX 공개 단계표(종목별)를 쓰고, 못 받으면 아래 기본값을 쓴다.
//  - 교차 포지션들은 종목과 상관없이 지갑 잔고를 함께 담보로 쓰고(모든 교차 포지션 평가손익을 합침),
//    격리 포지션은 각자 넣은 증거금만 담보다.
//  - 강제청산은 담보가 0원이 될 때만(사장님 기준 12-15). 유지증거금률 100% 아래는 경고만.
//    교차: 지갑 + 모든 종목 교차 포지션 평가손익 합 ≤ 0 이면 교차 포지션 전부. 격리: 그 포지션 증거금 + 평가손익 ≤ 0 이면 그 포지션만.
//  - 순환매용으로 진입·추매를 '차수(lot)'로 기록하고, 줄일 때는 마지막 차수부터 줄인다(LIFO).
// 마크 가격 넘기는 법(mk): 숫자면 모든 포지션에 그 값(한 종목만 쓸 때), {BTC: 값, ETH: 값} 모양이면 종목별,
//  없으면 계좌에 저장된 종목별 마지막 마크(s.mk). 종목이 정해진 함수(maxQty·previewLiq 등)는 숫자를 그 종목 마크로 본다.
(function (root) {
  'use strict';
  const EPS = 1e-9;
  const T = (rows) => rows.map(([maxQty, mmr, maxLev]) => ({ maxQty, mmr, maxLev }));
  // 종목별 계약 정보 — OKX 공개 API에서 2026-12-18 확인
  //  /api/v5/public/instruments?instType=SWAP : tickSz(가격 단위)·lotSz 0.01계약·ctVal(1계약 크기)·lever(최대 레버리지 100배)
  //  /api/v5/public/position-tiers?tdMode=cross : 1~5단계 maxSz(계약)×ctVal = 코인 수, mmr(유지증거금률), maxLever
  //  /api/v5/public/funding-rate : 펀딩 간격 8시간(UTC 0·8·16시), 네 종목 모두
  //  수수료: OKX 일반 등급 USDT 무기한 메이커 0.02%·테이커 0.05%(네 종목 같음, 계좌 설정에서 바꿀 수 있음)
  //  바이낸스(USDⓈ-M, /fapi/v1/exchangeInfo)는 가격 단위가 같고 최소 수량만 다름(BTC 0.001·ETH 0.001·SOL 0.01·XRP 0.1) — 이 앱은 OKX 단위를 씀
  //  step = 최소 수량(코인) = 0.01계약 × 1계약 크기, dec = 가격 소수 자리, qdec = 수량 소수 자리
  const INST = {
    BTC: { id: 'BTC', name: '비트코인', sym: '₿', ct: 0.01, tick: 0.1, step: 0.0001, dec: 1, qdec: 4, maxLev: 100, fundH: 8, grp: [0.1, 1, 10, 50, 100],
      tiers: T([[10, 0.004, 100], [50, 0.005, 66.66], [200, 0.0075, 50], [400, 0.0125, 40], [600, 0.0175, 33.33], [Infinity, 0.0225, 28.57]]) },
    ETH: { id: 'ETH', name: '이더리움', sym: 'Ξ', ct: 0.1, tick: 0.01, step: 0.001, dec: 2, qdec: 3, maxLev: 100, fundH: 8, grp: [0.01, 0.1, 1, 5, 10],
      tiers: T([[500, 0.004, 100], [1000, 0.005, 66.66], [2500, 0.0075, 50], [5000, 0.0125, 40], [7500, 0.0175, 33.33], [Infinity, 0.0225, 28.57]]) },
    SOL: { id: 'SOL', name: '솔라나', sym: '◎', ct: 1, tick: 0.01, step: 0.01, dec: 2, qdec: 2, maxLev: 100, fundH: 8, grp: [0.01, 0.1, 0.5, 1, 5],
      tiers: T([[5000, 0.004, 100], [10000, 0.005, 66.66], [20000, 0.0075, 50], [40000, 0.0125, 40], [60000, 0.0175, 33.33], [Infinity, 0.0225, 28.57]]) },
    XRP: { id: 'XRP', name: '리플', sym: '✕', ct: 100, tick: 0.0001, step: 1, dec: 4, qdec: 0, maxLev: 100, fundH: 8, grp: [0.0001, 0.001, 0.01, 0.05, 0.1],
      tiers: T([[250000, 0.004, 100], [500000, 0.005, 66.66], [1000000, 0.0075, 50], [2000000, 0.0125, 40], [3000000, 0.0175, 33.33], [Infinity, 0.0225, 28.57]]) },
  };
  const KEYS = Object.keys(INST);
  const QSTEP = INST.BTC.step; // 비트코인 최소 수량(옛 이름 그대로 둠)
  const DEF_TIERS = INST.BTC.tiers;
  const spec = (inst) => INST[inst] || INST.BTC;
  const instOf = (x) => (x && x.inst) || 'BTC'; // 종목이 안 적힌 옛 기록은 비트코인
  const stepOf = (inst) => spec(inst).step;

  const r4 = (x) => Math.round(x * 1e4) / 1e4;
  const r8 = (x) => Math.round(x * 1e8) / 1e8;
  const floorQ = (x, inst) => { const st = stepOf(inst); return r8(Math.floor(x / st + 1e-6) * st); };
  // 가격을 그 종목 가격 단위로: dir 1 올림, -1 내림, 0 반올림
  function roundPx(x, inst, dir) {
    const sp = spec(inst), n = x / sp.tick;
    const k = dir > 0 ? Math.ceil(n - 1e-6) : dir < 0 ? Math.floor(n + 1e-6) : Math.round(n);
    return +(k * sp.tick).toFixed(sp.dec);
  }
  const sgn = (side) => (side === 'long' || side === 'buy' ? 1 : -1);
  const dirOf = (side) => (sgn(side) > 0 ? 'long' : 'short');
  const blankPos = () => { const o = {}; for (const k of KEYS) o[k] = { long: null, short: null }; return o; };

  function create(seed, posMode) {
    seed = seed > 0 ? seed : 10000;
    return {
      v: 2, multi: 1, seed, deposits: 0, cash: seed, lev: 10, mode: 'cross', posMode: posMode === 'net' ? 'net' : 'hedge',
      feeM: 0.0002, feeT: 0.0005, fillRule: 'touch', fillV: 2,
      set: {}, tiers: {}, mk: {}, fundT: {},
      pos: blankPos(), orders: [], fills: [], orderHist: [], posHist: [], bills: [],
      seq: 1, createdAt: Date.now(),
    };
  }
  // 예전 저장을 새 모양으로(지우는 것 없음)
  //  v1(단방향 하나짜리) → v2(롱·숏) → multi(종목별: pos = {BTC: {long, short}, ETH: …})
  //  저장 번호 v는 2 그대로 둔다(옛 버전 앱이 열려도 새 계좌로 덮어쓰지 않게) — 새 모양 표시는 multi: 1
  function migrate(s) {
    if (!s) return s;
    // fillV 2: 지정가 체결 기준 기본값을 "닿으면 체결"로 바꿈(v0.4.3). 전에 기본값 그대로 쓰던 계좌도 한 번 바꿔 줌.
    if (s.fillV !== 2) { s.fillRule = 'touch'; s.fillV = 2; }
    // 용어 바꿈(v0.4.6): 옛 기록의 '강제 청산' → '강제청산' (나스닥 앱·매매 복기와 같은 말)
    for (const f of s.fills || []) if (f.act === '강제 청산') f.act = '강제청산';
    for (const h of s.posHist || []) for (const k of ['how', 'why']) if (h[k] === '강제 청산') h[k] = '강제청산';
    for (const b of s.bills || []) if (b.type === '강제 청산 손실') b.type = '강제청산 손실';
    if (s.v !== 2) {
      const old = s.pos;
      s.pos = { long: null, short: null };
      if (old && old.side) s.pos[old.side] = old;
      s.posMode = 'net'; s.deposits = s.deposits || 0;
      for (const o of s.orders || []) o.posSide = 'net';
      s.v = 2;
    }
    // v0.6.0: 여러 종목. 옛 계좌의 롱·숏은 비트코인 자리로, 옛 기록(체결·포지션 기록)은 종목 없음 = 비트코인으로 읽는다.
    if (!s.multi) {
      const old = s.pos || {};
      s.pos = blankPos();
      if ('long' in old || 'short' in old) s.pos.BTC = { long: old.long || null, short: old.short || null };
      else for (const k of Object.keys(old)) if (old[k] && typeof old[k] === 'object') s.pos[k] = { long: old[k].long || null, short: old[k].short || null };
      for (const k of Object.keys(s.pos)) for (const d of ['long', 'short']) { const p = s.pos[k][d]; if (p && !p.inst) p.inst = k; }
      for (const o of s.orders || []) if (!o.inst) o.inst = 'BTC';
      s.tiers = Array.isArray(s.tiers) ? { BTC: s.tiers } : (s.tiers && typeof s.tiers === 'object' ? s.tiers : {});
      s.set = s.set && typeof s.set === 'object' ? s.set : {};
      s.mk = s.mk && typeof s.mk === 'object' ? s.mk : {};
      s.fundT = s.fundT && typeof s.fundT === 'object' ? s.fundT : {};
      if (s.lastFundT != null && s.fundT.BTC == null) s.fundT.BTC = s.lastFundT;
      for (const k of ['orders', 'fills', 'orderHist', 'posHist', 'bills']) if (!Array.isArray(s[k])) s[k] = [];
      if (!s.seq) s.seq = 1;
      s.multi = 1;
    }
    for (const k of KEYS) if (!s.pos[k]) s.pos[k] = { long: null, short: null };
    return s;
  }

  const nid = (s, p) => p + (s.seq++).toString(36);
  function posOf(s, inst) {
    inst = inst || 'BTC';
    let b = s.pos[inst];
    if (!b) b = s.pos[inst] = { long: null, short: null };
    return b;
  }
  // inst를 주면 그 종목 포지션만, 안 주면 모든 종목
  function list(s, inst) {
    const out = [];
    for (const k of inst ? [inst] : Object.keys(s.pos || {})) {
      const b = s.pos[k];
      if (b && b.long) out.push(b.long);
      if (b && b.short) out.push(b.short);
    }
    return out;
  }
  const netPos = (s, inst) => { if (inst) { const b = posOf(s, inst); return b.long || b.short; } return list(s)[0] || null; };
  const crossList = (s) => list(s).filter((p) => p.mode === 'cross');
  // 레버리지·교차/격리는 종목마다(OKX와 같음). 따로 정한 적 없으면 계좌 기본값
  const levOf = (s, inst) => (s.set && s.set[inst] && s.set[inst].lev) || s.lev;
  const modeOf = (s, inst) => (s.set && s.set[inst] && s.set[inst].mode) || s.mode;
  function tiersOf(s, inst) {
    const t = Array.isArray(s.tiers) ? (inst === 'BTC' ? s.tiers : null) : (s.tiers ? s.tiers[inst] : null);
    return t && t.length ? t : spec(inst).tiers;
  }
  function tierFor(s, qty, inst) {
    const t = tiersOf(s, inst || 'BTC');
    for (const x of t) if (qty <= x.maxQty + EPS) return x;
    return t[t.length - 1];
  }
  const mmrFor = (s, qty, inst) => tierFor(s, qty, inst).mmr;

  // 주문이 어느 포지션을 겨누는지: { target: 'long'|'short'|null, close: 정리인지 }
  function targetOf(s, side, posSide, reduceOnly, inst) {
    if (s.posMode === 'hedge') {
      let target = posSide === 'long' || posSide === 'short' ? posSide : (reduceOnly ? dirOf(side === 'buy' ? 'sell' : 'buy') : dirOf(side));
      return { target, close: sgn(target) !== sgn(side) };
    }
    const p = netPos(s, inst || 'BTC');
    return { target: p ? p.side : dirOf(side), close: !!(p && sgn(p.side) !== sgn(side)) };
  }
  const ordTarget = (s, o) => targetOf(s, o.side, o.posSide, o.reduceOnly, instOf(o));

  // 마크 가격 고르기(위 설명 참고)
  function markOf(s, mk, inst) {
    if (typeof mk === 'number') return mk > 0 ? mk : null;
    if (mk && mk[inst] > 0) return mk[inst];
    return s.mk && s.mk[inst] > 0 ? s.mk[inst] : null;
  }
  const pm = (s, mk, p) => markOf(s, mk, instOf(p)) || p.entry; // 마크를 아직 모르면 진입가(평가손익 0)
  function marksWith(s, inst, mark) { const o = Object.assign({}, s.mk); if (mark > 0) o[inst || 'BTC'] = mark; return o; }
  const asMap = (s, mk, inst) => (typeof mk === 'number' ? marksWith(s, inst, mk) : mk);

  function upnl(pos, mark) { return pos ? sgn(pos.side) * (mark - pos.entry) * pos.qty : 0; }
  const upnlAll = (s, mk) => list(s).reduce((a, p) => a + upnl(p, pm(s, mk, p)), 0);
  const posIm = (p, mark) => (p.mode === 'isolated' ? p.margin : p.qty * mark / p.lev);
  const posMm = (s, p, mark) => p.qty * mark * mmrFor(s, p.qty, instOf(p));
  const pick = (s, side, inst) => (side ? [posOf(s, inst || 'BTC')[side]].filter(Boolean) : list(s, inst));
  function im(s, mk, side, inst) { return pick(s, side, inst).reduce((a, p) => a + posIm(p, pm(s, mk, p)), 0); }
  function mm(s, mk, side, inst) { return pick(s, side, inst).reduce((a, p) => a + posMm(s, p, pm(s, mk, p)), 0); }
  const isoMargin = (s) => list(s).reduce((a, p) => a + (p.mode === 'isolated' ? p.margin : 0), 0);

  // 미체결 주문이 묶어 두는 증거금(포지션을 늘리는 부분만). inst를 주면 그 종목 주문만
  function frozen(s, inst) {
    let f = 0;
    const opp = {}; // 단방향: 반대 방향 주문은 그 종목 포지션 크기만큼은 정리라서 안 묶임
    for (const o of s.orders) {
      const k = instOf(o);
      if (inst && k !== inst) continue;
      if (o.reduceOnly || o.kind === 'trigger') continue;
      let q = o.qty - o.filled;
      const p = s.posMode === 'net' ? netPos(s, k) : null;
      if (p && sgn(o.side) !== sgn(p.side)) { if (opp[k] == null) opp[k] = p.qty; const c = Math.min(q, opp[k]); opp[k] -= c; q -= c; }
      if (q > EPS) f += q * o.px / (o.lev || levOf(s, k)) * (1 + s.feeM);
    }
    return f;
  }

  function equity(s, mk) { return s.cash + isoMargin(s) + upnlAll(s, mk); }
  // 새로 쓸 수 있는 돈: 지갑 − 교차 포지션 증거금 − 교차 평가손실 − 주문 증거금 (평가이익은 못 씀) — 모든 종목 합
  function available(s, mk) {
    const cl = crossList(s);
    const u = cl.reduce((a, p) => a + upnl(p, pm(s, mk, p)), 0);
    const a = s.cash + Math.min(0, u) - cl.reduce((x, p) => x + posIm(p, pm(s, mk, p)), 0) - frozen(s);
    return Math.max(0, a);
  }
  // 증거금률(OKX식): 담보 ÷ 유지 증거금 — 100% 아래면 경고만(강제청산은 0원에서)
  //  p를 주면 그 포지션 기준(격리면 그 포지션만, 교차면 교차 전체), 안 주면 계좌 전체에서 가장 위험한 값
  function marginRatio(s, mk, p) {
    if (p) {
      if (p.mode === 'isolated') { const m = pm(s, mk, p), x = posMm(s, p, m); return x > 0 ? (p.margin + upnl(p, m)) / x : null; }
      return crossRatio(s, mk);
    }
    const rs = [];
    if (crossList(s).length) rs.push(crossRatio(s, mk));
    for (const x of list(s)) if (x.mode === 'isolated') rs.push(marginRatio(s, mk, x));
    const ok = rs.filter((r) => r != null);
    return ok.length ? Math.min(...ok) : null;
  }
  function crossRatio(s, mk) {
    const cl = crossList(s);
    if (!cl.length) return null;
    const m = cl.reduce((a, p) => a + posMm(s, p, pm(s, mk, p)), 0);
    const eq = s.cash + cl.reduce((a, p) => a + upnl(p, pm(s, mk, p)), 0);
    return m > 0 ? eq / m : null;
  }

  // 예상 강제청산가: 담보 + 손익 = 0원이 되는 가격(증거금을 넣으면 멀어짐).
  //  격리: 그 포지션만. 교차: 같은 종목 교차 포지션(롱·숏 함께)은 가격 P에 대해 직선이라 한 식으로 풀고,
  //  다른 종목 교차 포지션은 지금 마크 가격의 평가손익을 그대로 더한다(다른 종목이 움직이면 이 값도 바뀜).
  function liqPrice(s, p, mk) {
    p = p || netPos(s);
    if (!p) return null;
    let px;
    if (p.mode === 'isolated') {
      const q = p.qty, E = p.entry, r = 0, M = p.margin; // 0원 기준
      px = p.side === 'long' ? (E * q - M) / (q * (1 - r)) : (E * q + M) / (q * (1 + r));
    } else {
      const k = instOf(p);
      let a = 0, b = 0, other = 0;
      for (const x of crossList(s)) {
        if (instOf(x) === k) { const d = sgn(x.side); a += d * x.entry * x.qty; b += d * x.qty; } else other += upnl(x, pm(s, mk, x));
      }
      if (Math.abs(b) < EPS) return null;
      px = (a - s.cash - other) / b;
    }
    return px > 0 && isFinite(px) ? px : null;
  }
  // 손익분기(거래소식): 진입가 + 들어갈 때·나올 때 수수료
  function breakEven(s, p) {
    p = p || netPos(s);
    if (!p) return null;
    const f = s.feeT;
    return p.side === 'long' ? p.entry * (1 + f) / (1 - f) : p.entry * (1 - f) / (1 + f);
  }
  // 본전(이번 판): 이 판에서 이미 실현한 손익·수수료·펀딩비까지 합쳐 0이 되는 가격(나올 때 수수료 포함) — 순환매용
  function roundBreakEven(s, p) {
    p = p || netPos(s);
    if (!p) return null;
    const q = p.qty, E = p.entry, f = s.feeT;
    const net = p.realized - p.fees - p.funding;
    const px = p.side === 'long' ? (E * q - net) / (q * (1 - f)) : (E * q + net) / (q * (1 + f));
    return px > 0 ? px : null;
  }
  function roundPnl(s, mk, p) {
    p = p || netPos(s);
    return p ? p.realized - p.fees - p.funding + upnl(p, pm(s, mk, p)) : 0;
  }

  // 지금 넣을 수 있는 최대 수량(그 종목 코인 수). 정리 주문이면 정리할 포지션 수량, 단방향 반대 주문이면 정리 몫을 더한다.
  function maxQty(s, side, px, mk, posSide, reduceOnly, inst) {
    if (!(px > 0)) return 0;
    inst = inst || 'BTC';
    const { target, close } = targetOf(s, side, posSide, reduceOnly, inst);
    const tp = posOf(s, inst)[target];
    if (s.posMode === 'hedge' && close) return tp ? floorQ(tp.qty, inst) : 0;
    if (reduceOnly) return close && tp ? floorQ(tp.qty, inst) : 0;
    const lev = !close && tp ? tp.lev : levOf(s, inst);
    const av = available(s, mk && typeof mk === 'object' ? mk : marksWith(s, inst, mk || px));
    const open = av * lev / (px * (1 + lev * s.feeT));
    const closeQ = s.posMode === 'net' && close && tp ? tp.qty : 0;
    return floorQ(Math.max(0, open) + closeQ, inst);
  }

  // 호가창을 먹으며 체결: levels = [[가격, 수량(코인)], ...] 가까운 것부터
  function walkBook(levels, qty, limitPx, side) {
    let left = qty, cost = 0, got = 0, last = null;
    for (const [px, sz] of levels || []) {
      if (limitPx != null && (side === 'buy' ? px > limitPx + EPS : px < limitPx - EPS)) break;
      const take = Math.min(left, sz);
      cost += take * px; got += take; left -= take; last = px;
      if (left <= EPS) break;
    }
    return { got, avg: got > 0 ? cost / got : null, left: Math.max(0, left), last };
  }

  function bill(s, t, type, amt, note, inst) {
    const b = { t, type, amt, bal: s.cash, note: note || '' };
    if (inst) b.inst = inst;
    s.bills.unshift(b);
    if (s.bills.length > 500) s.bills.length = 500;
  }

  function closePos(s, p, t, how) {
    const k = instOf(p);
    const net = p.realized - p.fees - p.funding;
    s.posHist.unshift({
      id: p.id, inst: k, side: p.side, mode: p.mode, lev: p.lev, openedAt: p.openedAt, closedAt: t,
      maxQty: p.maxQty, openAvg: p.openCost / Math.max(p.openQty, EPS), closeAvg: p.closeQty > 0 ? p.closeCost / p.closeQty : null,
      realized: p.realized, fees: p.fees, funding: p.funding, net, how: how || '정리', adds: p.adds, reduces: p.reduces,
      minPnl: p.minPnl, maxPnl: p.maxPnl,
      // 매매 복기용 추가 기록(12-15)
      lots: (p.lots || []).slice(0, 50), sl: p.sl, tp: p.tp, slEver: !!(p.slEver || p.sl != null), eq0: p.eq0, liq0: p.liq0,
    });
    if (s.posHist.length > 300) s.posHist.length = 300;
    posOf(s, k)[p.side] = null;
    // 이 포지션을 줄이려던 감소 전용 주문은 의미가 없어 취소
    for (const o of s.orders.filter((x) => x.reduceOnly && instOf(x) === k && (s.posMode === 'net' || ordTarget(s, x).target === p.side))) finishOrder(s, o, 'canceled', t, '포지션 없음');
  }

  // 포지션 줄이기
  function reduce(s, p, qty, px, feeRate, f) {
    const { side, t } = f;
    const k = instOf(p);
    const cq = Math.min(qty, p.qty);
    const pnl = sgn(p.side) * (px - p.entry) * cq;
    const fee = cq * px * feeRate;
    if (p.mode === 'isolated') { const rel = p.margin * cq / p.qty; p.margin -= rel; s.cash += rel; }
    s.cash += pnl - fee;
    p.realized += pnl; p.fees += fee; p.closeQty += cq; p.closeCost += cq * px; p.reduces += 1;
    p.qty = r4(p.qty - cq);
    let left = cq;
    while (left > EPS && p.lots.length) {
      const l = p.lots[p.lots.length - 1];
      if (l.qty <= left + EPS) { left -= l.qty; p.lots.pop(); } else { l.qty = r4(l.qty - left); left = 0; }
    }
    s.fills.unshift({ t, inst: k, side, ps: p.side, qty: cq, px, fee, pnl, maker: !!f.maker, act: f.liq ? '강제청산' : (p.qty < EPS ? '전량 정리' : '부분 정리'), oid: f.oid || '' });
    if (pnl) bill(s, t, '실현 손익', pnl, '', k);
    bill(s, t, '수수료', -fee, '', k);
    if (p.qty < EPS) closePos(s, p, t, f.liq ? '강제청산' : f.how);
    return { cq, pnl, fee };
  }

  // 포지션 열기·늘리기
  function add(s, dir, qty, px, feeRate, f) {
    const { side, t } = f;
    const k = f.inst || 'BTC';
    const b = posOf(s, k);
    let p = b[dir];
    const lev = p ? p.lev : levOf(s, k);
    const fee = qty * px * feeRate;
    const need = qty * px / lev;
    if (!p) {
      p = b[dir] = {
        id: nid(s, 'P'), inst: k, side: dir, mode: modeOf(s, k), lev, qty: 0, entry: 0, margin: 0,
        lots: [], realized: 0, fees: 0, funding: 0, adds: 0, reduces: 0, openedAt: t, maxQty: 0,
        openQty: 0, openCost: 0, closeQty: 0, closeCost: 0, tp: null, sl: null, minPnl: 0, maxPnl: 0,
      };
    }
    p.entry = (p.entry * p.qty + px * qty) / (p.qty + qty);
    p.qty = r4(p.qty + qty);
    p.maxQty = Math.max(p.maxQty, p.qty);
    p.openQty += qty; p.openCost += qty * px; p.adds += 1;
    p.lots.push({ n: p.adds, qty, px, t });
    if (p.mode === 'isolated') { s.cash -= need; p.margin += need; }
    s.cash -= fee; p.fees += fee;
    s.fills.unshift({ t, inst: k, side, ps: dir, qty, px, fee, pnl: 0, maker: !!f.maker, act: p.adds === 1 ? '진입' : p.adds + '차 추매', oid: f.oid || '' });
    bill(s, t, '수수료', -fee, '', k);
    if (f.tp != null) p.tp = f.tp;
    if (f.sl != null) { p.sl = f.sl; p.slEver = true; }
    // 12-15 매매 복기용: 처음 들어갈 때 계좌 돈·강제청산가 기록
    if (p.adds === 1 && p.eq0 == null) { const m = marksWith(s, k, px); p.eq0 = equity(s, m); p.liq0 = liqPrice(s, p, m); }
    return fee;
  }

  // 체결 한 건 처리(핵심). f = {inst?, side:'buy'|'sell', qty, px, maker, t, posSide?, reduceOnly?, liq?, how?, tp?, sl?}
  function applyFill(s, f) {
    if (!f.inst) f = Object.assign({}, f, { inst: 'BTC' });
    const { side, px, inst } = f;
    let qty = r4(f.qty);
    if (!(qty > 0) || !(px > 0)) return null;
    const feeRate = f.maker ? s.feeM : s.feeT;
    const res = { closed: 0, opened: 0, pnl: 0, fee: 0 };
    const { target, close } = targetOf(s, side, f.posSide, f.reduceOnly, inst);
    // 1) 정리
    if (close) {
      const p = posOf(s, inst)[target];
      if (p) {
        const r = reduce(s, p, qty, px, feeRate, f);
        res.closed = r.cq; res.pnl = r.pnl; res.fee += r.fee;
        qty = r4(qty - r.cq);
      }
      // 양방향·감소 전용은 정리만 한다. 단방향은 남는 수량으로 반대 포지션을 연다.
      if (s.posMode === 'hedge' || f.reduceOnly) qty = 0;
    }
    // 2) 열기·추가
    if (qty > EPS) {
      res.fee += add(s, dirOf(side), qty, px, feeRate, f);
      res.opened = qty;
    }
    if (s.fills.length > 1000) s.fills.length = 1000;
    return res;
  }

  function finishOrder(s, o, status, t, why) {
    o.status = status; o.doneAt = t; if (why) o.why = why;
    s.orders = s.orders.filter((x) => x !== o);
    s.orderHist.unshift(o);
    if (s.orderHist.length > 500) s.orderHist.length = 500;
  }

  const bestPx = (mkt, side) => (side === 'buy' ? (mkt.asks && mkt.asks[0] ? mkt.asks[0][0] : mkt.last) : (mkt.bids && mkt.bids[0] ? mkt.bids[0][0] : mkt.last));

  // 주문 넣기. o = {inst?, kind:'market'|'limit'|'trigger', side:'buy'|'sell', qty, px?, trigPx?, trigBy?, posSide?, reduceOnly?, tp?, sl?, tag?}
  // mkt = {inst, bids, asks, last, mark, t} — 그 종목 시장
  function place(s, o, mkt) {
    const t = mkt.t || Date.now();
    const inst = o.inst || mkt.inst || 'BTC', sp = spec(inst);
    const side = sgn(o.side) > 0 ? 'buy' : 'sell';
    const qty = floorQ(o.qty, inst);
    if (!(qty >= sp.step - EPS)) return { ok: false, msg: '수량이 너무 작습니다(최소 ' + sp.step + ' ' + inst + ')' };
    const { target, close } = targetOf(s, side, o.posSide, o.reduceOnly, inst);
    const tp = posOf(s, inst)[target];
    const reduceOnly = !!o.reduceOnly || (s.posMode === 'hedge' && close);
    if (reduceOnly) {
      if (!tp) return { ok: false, msg: '정리할 ' + inst + ' ' + (target === 'long' ? '롱' : '숏') + ' 포지션이 없습니다' };
      if (!close) return { ok: false, msg: '감소 전용은 포지션과 반대 방향만 됩니다' };
    }
    const ord = {
      id: nid(s, 'O'), inst, kind: o.kind, side, qty, filled: 0, avg: 0, px: o.px || null,
      trigPx: o.trigPx || null, trigBy: o.trigBy || 'last', reduceOnly,
      posSide: s.posMode === 'hedge' ? target : 'net', lev: !close && tp ? tp.lev : levOf(s, inst),
      tp: o.tp || null, sl: o.sl || null, t, status: 'live', tag: o.tag || '',
    };
    const refPx = o.kind === 'limit' ? o.px : bestPx(mkt, side);
    if (!(refPx > 0)) return { ok: false, msg: '가격 정보가 아직 없습니다' };
    // 증거금 확인(포지션을 늘리는 몫만)
    if (!reduceOnly && o.kind !== 'trigger') {
      const mx = maxQty(s, side, refPx, mkt.mark, ord.posSide, false, inst);
      if (qty > mx + EPS) return { ok: false, msg: '증거금이 모자랍니다 (최대 ' + mx.toFixed(sp.qdec) + ' ' + inst + ')' };
    }
    if (reduceOnly) ord.qty = Math.min(qty, tp.qty);
    if (o.kind === 'market') return execMarket(s, ord, mkt, t);
    if (o.kind === 'limit') {
      if (!(o.px > 0)) return { ok: false, msg: '가격을 넣으세요' };
      const book = side === 'buy' ? mkt.asks : mkt.bids;
      const crosses = book && book[0] && (side === 'buy' ? o.px >= book[0][0] : o.px <= book[0][0]);
      if (crosses) {
        // 바로 체결되는 지정가 = 테이커. 내 가격까지 호가를 먹고 남으면 걸어 둔다.
        const w = walkBook(book, ord.qty, o.px, side);
        if (w.got > 0) fillOrder(s, ord, w.got, w.avg, false, t);
        if (ord.qty - ord.filled < sp.step / 2) { finishOrder(s, ord, 'filled', t); return { ok: true, order: ord, msg: '바로 체결(테이커)' }; }
      }
      s.orders.push(ord);
      return { ok: true, order: ord };
    }
    if (o.kind === 'trigger') {
      if (!(o.trigPx > 0)) return { ok: false, msg: '조건 가격을 넣으세요' };
      const cur = ord.trigBy === 'mark' ? mkt.mark : mkt.last;
      ord.dirUp = o.trigPx > cur; // 위로 닿으면 / 아래로 닿으면
      s.orders.push(ord);
      return { ok: true, order: ord };
    }
    return { ok: false, msg: '알 수 없는 주문' };
  }

  function fillOrder(s, ord, qty, px, maker, t) {
    const r = applyFill(s, { inst: instOf(ord), side: ord.side, qty, px, maker, t, reduceOnly: ord.reduceOnly, posSide: ord.posSide, oid: ord.id, tp: ord.tp, sl: ord.sl, how: ord.tag || (ord.kind === 'market' ? '시장가' : '지정가') });
    ord.avg = (ord.avg * ord.filled + px * qty) / (ord.filled + qty);
    ord.filled = r4(ord.filled + qty);
    return r;
  }

  function execMarket(s, ord, mkt, t) {
    if (ord.reduceOnly && !posOf(s, instOf(ord))[ordTarget(s, ord).target]) return { ok: false, msg: '정리할 포지션이 없습니다' };
    const book = ord.side === 'buy' ? mkt.asks : mkt.bids;
    const w = walkBook(book, ord.qty, null, ord.side);
    let got = w.got, avg = w.avg;
    if (w.left > EPS) { // 호가가 모자라면 남은 수량은 마지막 가격(없으면 최근가)에 체결
      const px = w.last || mkt.last;
      avg = got > 0 ? (avg * got + px * w.left) / ord.qty : px; got = ord.qty;
    }
    if (!(avg > 0)) return { ok: false, msg: '호가 정보가 없습니다' };
    fillOrder(s, ord, got, avg, false, t);
    finishOrder(s, ord, 'filled', t);
    return { ok: true, order: ord };
  }

  function cancel(s, id, t) {
    const o = s.orders.find((x) => x.id === id);
    if (!o) return false;
    finishOrder(s, o, o.filled > 0 ? 'partial' : 'canceled', t || Date.now(), '직접 취소');
    return true;
  }
  function cancelAll(s, t, filter) { for (const o of s.orders.slice()) if (!filter || filter(o)) cancel(s, o.id, t); }

  // 호가가 걸어 둔 지정가에 닿을 때(매도: 최우선 매수호가 ≥ 내 가격, 매수: 최우선 매도호가 ≤ 내 가격) 내 가격으로 체결(메이커).
  //  mkt.inst 종목 주문만 본다.
  function crossBook(s, mkt) {
    const t = mkt.t || Date.now(), inst = mkt.inst || 'BTC';
    const out = [];
    for (const o of s.orders.slice()) {
      if (o.status !== 'live' || o.kind !== 'limit' || instOf(o) !== inst) continue;
      const book = o.side === 'buy' ? mkt.asks : mkt.bids;
      const best = book && book[0] ? book[0][0] : null;
      if (!(best > 0)) continue;
      if (o.side === 'buy' ? best > o.px + EPS : best < o.px - EPS) continue;
      let q = o.qty - o.filled;
      if (o.reduceOnly) {
        const tp = posOf(s, inst)[ordTarget(s, o).target];
        if (!tp) { finishOrder(s, o, 'canceled', t, '포지션 없음'); continue; }
        q = Math.min(q, tp.qty);
      }
      fillOrder(s, o, q, o.px, true, t);
      finishOrder(s, o, 'filled', t);
      out.push(o);
    }
    return out;
  }
  // 실제 체결(거래) 하나가 들어올 때(mkt.inst 종목): 지정가 체결, 최근가 기준 조건부·TP/SL 확인
  function onTrade(s, px, mkt) {
    const t = mkt.t || Date.now(), inst = mkt.inst || 'BTC';
    const out = [];
    for (const o of s.orders.slice()) {
      if (o.status !== 'live' || instOf(o) !== inst) continue;
      if (o.kind === 'limit') {
        const hit = s.fillRule === 'touch'
          ? (o.side === 'buy' ? px <= o.px + EPS : px >= o.px - EPS)
          : (o.side === 'buy' ? px < o.px - EPS : px > o.px + EPS);
        if (hit) {
          let q = o.qty - o.filled;
          if (o.reduceOnly) {
            const tp = posOf(s, inst)[ordTarget(s, o).target];
            if (!tp) { finishOrder(s, o, 'canceled', t, '포지션 없음'); continue; }
            q = Math.min(q, tp.qty);
          }
          fillOrder(s, o, q, o.px, true, t);
          finishOrder(s, o, 'filled', t);
          out.push(o);
        }
      } else if (o.kind === 'trigger' && o.trigBy === 'last') {
        if (o.dirUp ? px >= o.trigPx : px <= o.trigPx) { trigger(s, o, mkt, t); out.push(o); }
      }
    }
    for (const p of list(s, inst)) {
      if (!(p.tp || p.sl) || posOf(s, inst)[p.side] !== p) continue;
      const L = p.side === 'long';
      const hitTp = p.tp && (L ? px >= p.tp : px <= p.tp);
      const hitSl = p.sl && (L ? px <= p.sl : px >= p.sl);
      if (hitTp || hitSl) {
        const ord = { id: nid(s, 'O'), inst, kind: 'market', side: L ? 'sell' : 'buy', posSide: s.posMode === 'hedge' ? p.side : 'net', qty: p.qty, filled: 0, avg: 0, reduceOnly: true, t, status: 'live', tag: hitTp ? '익절(TP)' : '손절(SL)' };
        execMarket(s, ord, mkt, t);
        out.push(ord);
      }
    }
    return out;
  }

  function trigger(s, o, mkt, t) {
    s.orders = s.orders.filter((x) => x !== o);
    const ord = Object.assign({}, o, { kind: 'market', status: 'live', tag: '조건부' });
    const k = instOf(o);
    if (o.reduceOnly) {
      const tp = posOf(s, k)[ordTarget(s, o).target];
      if (!tp) { s.orders.push(o); finishOrder(s, o, 'canceled', t, '포지션 없음'); return; }
      ord.qty = Math.min(ord.qty, tp.qty);
    } else {
      const mx = maxQty(s, o.side, bestPx(mkt, o.side), mkt.mark, o.posSide, false, k);
      if (ord.qty > mx + EPS) { s.orders.push(o); finishOrder(s, o, 'canceled', t, '증거금 부족'); return; }
    }
    execMarket(s, ord, mkt, t);
  }

  // 마크 가격이 바뀔 때(mkt.inst 종목): 마크 기준 조건부, 강제청산, 최저·최고 손익 기록
  //  교차 강제청산은 모든 종목 교차 포지션의 평가손익(종목마다 그 종목 마지막 마크)을 합쳐 본다.
  function onMark(s, mark, mkt) {
    const t = mkt.t || Date.now(), inst = mkt.inst || 'BTC';
    if (!s.mk) s.mk = {};
    if (mark > 0) s.mk[inst] = mark;
    for (const o of s.orders.slice()) {
      if (instOf(o) === inst && o.kind === 'trigger' && o.trigBy === 'mark' && (o.dirUp ? mark >= o.trigPx : mark <= o.trigPx)) trigger(s, o, Object.assign({}, mkt, { mark, inst }), t);
    }
    for (const p of list(s, inst)) { const rp = roundPnl(s, mark, p); p.minPnl = Math.min(p.minPnl, rp); p.maxPnl = Math.max(p.maxPnl, rp); }
    let res = null;
    // 격리: 포지션마다
    for (const p of list(s, inst)) {
      if (p.mode !== 'isolated') continue;
      if (p.margin + upnl(p, mark) <= 0) res = liquidateIsolated(s, p, mark, t);
    }
    // 교차: 모든 종목 교차 포지션 전체
    const cl0 = crossList(s);
    if (cl0.length && s.cash + cl0.reduce((a, x) => a + upnl(x, pm(s, null, x)), 0) <= 0) res = liquidateCross(s, null, t);
    return res;
  }

  // 주문 전 미리 보기: 이 주문이 체결되면 강제청산가가 얼마가 되는지(복사본에서 계산, 실제 계좌는 안 바뀜)
  function previewLiq(s, side, qty, px, inst, mk) {
    if (!(qty > 0 && px > 0)) return null;
    inst = inst || 'BTC';
    try {
      const c = structuredClone(s);
      if (typeof mk === 'number') c.mk = marksWith(c, inst, mk); else if (mk) c.mk = Object.assign({}, c.mk, mk);
      const dir = dirOf(side);
      applyFill(c, { inst, side, posSide: c.posMode === 'hedge' ? dir : undefined, qty, px, maker: false, t: Date.now() });
      const p = c.posMode === 'hedge' ? posOf(c, inst)[dir] : netPos(c, inst);
      return p ? liqPrice(c, p) : null;
    } catch (e) { return null; }
  }

  // 교차 강제청산: 모든 종목 교차 포지션을 그 종목 마크 가격에 정리하고, 남은 지갑 잔고도 잃는다(거래소 보험기금으로)
  function liquidateCross(s, mk, t) {
    const cl = crossList(s);
    cancelAll(s, t, (o) => !o.reduceOnly || cl.some((p) => instOf(p) === instOf(o) && (s.posMode === 'net' || p.side === ordTarget(s, o).target)));
    const before = equity(s, mk);
    let q = 0, px0 = null;
    for (const p of cl) {
      const m = pm(s, mk, p);
      if (px0 == null) px0 = m;
      q += p.qty;
      applyFill(s, { inst: instOf(p), side: p.side === 'long' ? 'sell' : 'buy', posSide: s.posMode === 'hedge' ? p.side : undefined, qty: p.qty, px: m, maker: false, t, liq: true, reduceOnly: true, how: '강제청산' });
    }
    const gone = Math.max(0, s.cash);
    s.cash -= gone;
    const h = s.posHist[0];
    if (h) { h.net -= gone; h.liqFee = gone; }
    const ins = [...new Set(cl.map(instOf))];
    if (gone) { bill(s, t, '강제청산 손실', -gone, ins.join('·') + ' 교차', ins.length === 1 ? ins[0] : null); if (ins.length > 1) s.bills[0].insts = ins; }
    // 가격이 한 번에 크게 튀어 0원 아래로 갔으면 거래소 보험기금이 메워 준다(코인 거래소는 잔고가 마이너스가 되지 않음)
    if (s.cash < 0) { const cover = -s.cash; s.cash = 0; if (h) h.net += cover; bill(s, t, '보험기금 보전', cover); }
    return { liq: true, qty: q, px: px0, before, insts: ins };
  }

  // 격리 강제청산: 그 포지션 증거금만 전부 잃음(더 잃지도 돌려받지도 않음)
  function liquidateIsolated(s, p, mark, t) {
    const k = instOf(p);
    cancelAll(s, t, (o) => instOf(o) === k && (s.posMode === 'net' || ordTarget(s, o).target === p.side));
    const q = p.qty;
    const cashBefore = s.cash;
    applyFill(s, { inst: k, side: p.side === 'long' ? 'sell' : 'buy', posSide: s.posMode === 'hedge' ? p.side : undefined, qty: q, px: mark, maker: false, t, liq: true, reduceOnly: true, how: '강제청산' });
    const diff = s.cash - cashBefore; // 돌려받은 증거금 + 손익 - 수수료
    if (Math.abs(diff) > EPS) { s.cash = cashBefore; const h = s.posHist[0]; if (h) { h.net -= diff; h.liqFee = diff; } bill(s, t, '강제청산 손실', -diff, '', k); }
    return { liq: true, qty: q, px: mark, insts: [k] };
  }

  // 펀딩비: 롱은 펀딩비가 +면 낸다. 금액 = 포지션 명목가(마크) × 펀딩비. 돌려주는 값 = 낸 돈 합(+면 냄)
  //  inst를 주면 그 종목 포지션만(종목마다 펀딩비가 다름), 안 주면 모든 포지션(한 종목만 쓸 때)
  function applyFunding(s, rate, mark, t, inst) {
    if (!(mark > 0)) return 0;
    let tot = 0;
    for (const p of list(s, inst || undefined)) {
      const amt = sgn(p.side) * rate * p.qty * mark;
      if (p.mode === 'isolated') p.margin -= amt; else s.cash -= amt;
      p.funding += amt; tot += amt;
      bill(s, t, '펀딩비', -amt, (inst ? inst + ' ' : '') + (p.side === 'long' ? '롱 ' : '숏 ') + (rate * 100).toFixed(4) + '%', instOf(p));
    }
    return tot;
  }

  // 격리 증거금 넣기·빼기
  function addMargin(s, side, amt, mk, t, inst) {
    inst = inst || 'BTC';
    const p = posOf(s, inst)[side];
    if (!p || p.mode !== 'isolated') return { ok: false, msg: '격리 포지션에서만 됩니다' };
    if (!(Math.abs(amt) > 0)) return { ok: false, msg: '금액을 넣으세요' };
    const m = asMap(s, mk, inst);
    if (amt > 0 && amt > available(s, m)) return { ok: false, msg: '가능 잔고가 모자랍니다' };
    if (amt < 0 && p.margin + amt < p.qty * pm(s, m, p) / p.lev) return { ok: false, msg: '초기 증거금보다 적게 뺄 수 없습니다' };
    p.margin += amt; s.cash -= amt;
    bill(s, t || Date.now(), amt > 0 ? '증거금 추가' : '증거금 빼기', -amt, inst + ' ' + (p.side === 'long' ? '롱' : '숏'), inst);
    return { ok: true };
  }

  // 모의 USDT 충전(+)·빼기(−). '처음 대비' 손익은 넣은 돈 합계를 기준으로 계산한다.
  function deposit(s, amt, mk, t) {
    if (!(isFinite(amt) && Math.abs(amt) > 0)) return { ok: false, msg: '금액을 넣으세요' };
    if (amt > 0 && s.cash + amt > 1e9) return { ok: false, msg: '지갑은 10억 USDT까지만 됩니다' };
    if (amt < 0 && -amt > available(s, mk || undefined) + EPS) return { ok: false, msg: '뺄 수 있는 돈은 가능 잔고까지입니다' };
    s.cash += amt; s.deposits = (s.deposits || 0) + amt;
    bill(s, t || Date.now(), amt > 0 ? '충전' : '빼기', amt);
    return { ok: true };
  }
  const invested = (s) => s.seed + (s.deposits || 0);

  // 포지션 모드 바꾸기(모든 종목에 포지션·미체결이 없을 때만 — OKX와 같음)
  function setPosMode(s, mode) {
    if (mode !== 'net' && mode !== 'hedge') return { ok: false, msg: '알 수 없는 모드' };
    if (list(s).length || s.orders.length) return { ok: false, msg: '모든 종목에 포지션과 미체결 주문이 없을 때만 바꿀 수 있습니다' };
    s.posMode = mode;
    return { ok: true };
  }

  // 레버리지·교차/격리 바꾸기. inst를 주면 그 종목만(OKX처럼 종목마다), 안 주면 계좌 기본값(옛 방식)
  function setLeverage(s, lev, mode, mk, inst) {
    lev = Math.max(1, Math.min(spec(inst).maxLev, Math.round(lev * 100) / 100));
    const ps = inst ? list(s, inst) : list(s);
    const m = asMap(s, mk, inst);
    if (ps.length) {
      if (mode && mode !== ps[0].mode) return { ok: false, msg: '포지션이 있을 때는 교차/격리를 바꿀 수 없습니다' };
      if (ps.some((p) => p.mode === 'isolated')) return { ok: false, msg: '격리 포지션이 있을 때는 레버리지를 바꿀 수 없습니다(증거금 넣기·빼기를 쓰세요)' };
      for (const p of ps) { const tier = tierFor(s, p.qty, instOf(p)); if (lev > tier.maxLev) return { ok: false, msg: '이 수량의 최대 레버리지는 ' + tier.maxLev + '배입니다' }; }
      const old = ps.map((p) => p.lev);
      ps.forEach((p) => { p.lev = lev; });
      const cl = crossList(s);
      const room = s.cash + Math.min(0, cl.reduce((a, p) => a + upnl(p, pm(s, m, p)), 0)) - cl.reduce((a, p) => a + posIm(p, pm(s, m, p)), 0) - frozen(s);
      if (room < -EPS) { ps.forEach((p, i) => { p.lev = old[i]; }); return { ok: false, msg: '증거금이 모자라 레버리지를 낮출 수 없습니다' }; }
    }
    if (inst) {
      if (!s.set) s.set = {};
      s.set[inst] = { lev, mode: mode && !ps.length ? mode : modeOf(s, inst) };
    } else { s.lev = lev; if (mode && !ps.length) s.mode = mode; }
    return { ok: true };
  }

  const api = {
    INST, KEYS, QSTEP, DEF_TIERS, spec, instOf, stepOf, roundPx, posOf, levOf, modeOf, markOf, marksWith,
    create, migrate, list, netPos, targetOf, tierFor, mmrFor, upnl, upnlAll, im, mm, frozen, equity, available, marginRatio,
    liqPrice, previewLiq, breakEven, roundBreakEven, roundPnl, maxQty, walkBook, applyFill, place, cancel, cancelAll,
    onTrade, crossBook, onMark, applyFunding, addMargin, deposit, invested, setPosMode, setLeverage, floorQ,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Engine = api;
})(typeof self !== 'undefined' ? self : this);
