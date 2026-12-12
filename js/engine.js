// 모의 선물 엔진 — USDT 무기한(선형) 선물, 단방향(한 종목에 포지션 하나), 교차/격리 증거금.
// 화면(DOM)과 상관없이 숫자만 계산한다. 노드에서도 시험할 수 있게 만들었다.
// 계산 방식
//  - 평가손익·청산·증거금률은 마크 가격, 체결은 호가(시장가)·지정가 가격으로 한다.
//  - 시장가는 지금 호가창을 위에서부터 먹으며 평균 체결가를 낸다(미끄러짐 포함).
//  - 지정가는 실제 체결 가격이 내 가격을 "뚫거나(기본)" "닿으면" 체결된 것으로 본다(대기 순서는 알 수 없어서).
//  - 유지 증거금률은 OKX 공개 단계표(BTC-USDT)를 쓰고, 못 받으면 아래 기본값을 쓴다.
//  - 순환매용으로 진입·추매를 '차수(lot)'로 기록하고, 줄일 때는 마지막 차수부터 줄인다(LIFO).
(function (root) {
  'use strict';
  const EPS = 1e-9;
  const QSTEP = 0.0001; // 최소 수량 단위 BTC (OKX 0.01계약 = 0.0001 BTC)
  // OKX BTC-USDT 교차 단계표(2026-12-12 공개 API 값, 계약→BTC 환산: 1계약 = 0.01 BTC)
  const DEF_TIERS = [
    { maxQty: 10, mmr: 0.004, maxLev: 100 },
    { maxQty: 50, mmr: 0.005, maxLev: 66.66 },
    { maxQty: 200, mmr: 0.0075, maxLev: 50 },
    { maxQty: 400, mmr: 0.01, maxLev: 40 },
    { maxQty: Infinity, mmr: 0.02, maxLev: 20 },
  ];

  const r4 = (x) => Math.round(x * 1e4) / 1e4;
  const floorQ = (x) => Math.floor(x / QSTEP + 1e-6) * QSTEP;
  const sgn = (side) => (side === 'long' || side === 'buy' ? 1 : -1);

  function create(seed) {
    seed = seed > 0 ? seed : 10000;
    return {
      v: 1, seed, cash: seed, lev: 10, mode: 'cross',
      feeM: 0.0002, feeT: 0.0005, fillRule: 'through',
      tiers: DEF_TIERS.slice(),
      pos: null, orders: [], fills: [], orderHist: [], posHist: [], bills: [],
      seq: 1, createdAt: Date.now(),
    };
  }

  const nid = (s, p) => p + (s.seq++).toString(36);

  function tierFor(s, qty) {
    const t = s.tiers && s.tiers.length ? s.tiers : DEF_TIERS;
    for (const x of t) if (qty <= x.maxQty + EPS) return x;
    return t[t.length - 1];
  }
  const mmrFor = (s, qty) => tierFor(s, qty).mmr;

  function upnl(pos, mark) { return pos ? sgn(pos.side) * (mark - pos.entry) * pos.qty : 0; }
  function im(s, mark) {
    const p = s.pos;
    if (!p) return 0;
    return p.mode === 'isolated' ? p.margin : p.qty * mark / p.lev;
  }
  function mm(s, mark) { const p = s.pos; return p ? p.qty * mark * mmrFor(s, p.qty) : 0; }

  // 미체결 주문이 묶어 두는 증거금(포지션을 늘리는 부분만)
  function frozen(s) {
    let f = 0;
    const p = s.pos;
    let opp = p ? p.qty : 0; // 반대 방향 주문은 포지션 크기만큼은 정리라서 안 묶임
    for (const o of s.orders) {
      if (o.reduceOnly || o.kind === 'trigger') continue;
      let q = o.qty - o.filled;
      if (p && sgn(o.side) !== sgn(p.side)) { const c = Math.min(q, opp); opp -= c; q -= c; }
      if (q > EPS) f += q * o.px / s.lev * (1 + s.feeM);
    }
    return f;
  }

  function equity(s, mark) {
    const p = s.pos;
    return s.cash + (p && p.mode === 'isolated' ? p.margin : 0) + upnl(p, mark);
  }
  // 새로 쓸 수 있는 돈
  function available(s, mark) {
    const p = s.pos;
    let a;
    if (p && p.mode === 'cross') a = s.cash + Math.min(0, upnl(p, mark)) - im(s, mark) - frozen(s);
    else a = s.cash - frozen(s);
    return Math.max(0, a);
  }
  // 증거금률(OKX식): 자산 ÷ (유지 증거금) — 100% 아래로 가면 강제 청산
  function marginRatio(s, mark) {
    const p = s.pos;
    if (!p) return null;
    const m = mm(s, mark);
    const eq = p.mode === 'isolated' ? p.margin + upnl(p, mark) : s.cash + upnl(p, mark);
    return m > 0 ? eq / m : null;
  }

  // 예상 청산가: 담보 + 손익 = 유지 증거금이 되는 가격
  function liqPrice(s) {
    const p = s.pos;
    if (!p) return null;
    const M = p.mode === 'isolated' ? p.margin : s.cash;
    const q = p.qty, E = p.entry, r = mmrFor(s, q);
    const px = p.side === 'long' ? (E * q - M) / (q * (1 - r)) : (E * q + M) / (q * (1 + r));
    return px > 0 && isFinite(px) ? px : null;
  }
  // 손익분기(거래소식): 진입가 + 들어갈 때·나올 때 수수료
  function breakEven(s) {
    const p = s.pos;
    if (!p) return null;
    const f = s.feeT;
    return p.side === 'long' ? p.entry * (1 + f) / (1 - f) : p.entry * (1 - f) / (1 + f);
  }
  // 본전(이번 판): 이 판에서 이미 실현한 손익·수수료·펀딩비까지 합쳐 0이 되는 가격(나올 때 수수료 포함) — 순환매용
  function roundBreakEven(s) {
    const p = s.pos;
    if (!p) return null;
    const q = p.qty, E = p.entry, f = s.feeT;
    const net = p.realized - p.fees - p.funding;
    const px = p.side === 'long' ? (E * q - net) / (q * (1 - f)) : (E * q + net) / (q * (1 + f));
    return px > 0 ? px : null;
  }
  function roundPnl(s, mark) {
    const p = s.pos;
    return p ? p.realized - p.fees - p.funding + upnl(p, mark) : 0;
  }

  // 지금 열 수 있는 최대 수량(같은 방향 추가 기준). 반대 방향이면 포지션 정리 몫을 더한다.
  function maxQty(s, side, px, mark) {
    if (!(px > 0)) return 0;
    const p = s.pos;
    const av = available(s, mark || px);
    const open = av * s.lev / (px * (1 + s.lev * s.feeT));
    const close = p && sgn(p.side) !== sgn(side) ? p.qty : 0;
    return floorQ(Math.max(0, open) + close);
  }

  // 호가창을 먹으며 체결: levels = [[가격, 수량(BTC)], ...] 가까운 것부터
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

  function bill(s, t, type, amt, note) {
    s.bills.unshift({ t, type, amt, bal: s.cash, note: note || '' });
    if (s.bills.length > 500) s.bills.length = 500;
  }

  function closePos(s, t, how) {
    const p = s.pos;
    if (!p) return;
    const net = p.realized - p.fees - p.funding;
    s.posHist.unshift({
      id: p.id, side: p.side, mode: p.mode, lev: p.lev, openedAt: p.openedAt, closedAt: t,
      maxQty: p.maxQty, openAvg: p.openCost / Math.max(p.openQty, EPS), closeAvg: p.closeQty > 0 ? p.closeCost / p.closeQty : null,
      realized: p.realized, fees: p.fees, funding: p.funding, net, how: how || '정리', adds: p.adds, reduces: p.reduces,
      minPnl: p.minPnl, maxPnl: p.maxPnl,
    });
    if (s.posHist.length > 300) s.posHist.length = 300;
    s.pos = null;
    // 포지션이 없어지면 감소 전용 주문은 의미가 없어 취소
    for (const o of s.orders.filter((x) => x.reduceOnly)) finishOrder(s, o, 'canceled', t, '포지션 없음');
  }

  // 체결 한 건 처리(핵심). side: 'buy' | 'sell'
  function applyFill(s, f) {
    const { side, px, maker, t } = f;
    let qty = r4(f.qty);
    if (!(qty > 0) || !(px > 0)) return null;
    const feeRate = maker ? s.feeM : s.feeT;
    let p = s.pos;
    const res = { closed: 0, opened: 0, pnl: 0, fee: 0 };
    // 1) 반대 방향이면 먼저 정리
    if (p && sgn(p.side) !== sgn(side)) {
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
      res.closed = cq; res.pnl = pnl; res.fee += fee;
      s.fills.unshift({ t, side, qty: cq, px, fee, pnl, maker: !!maker, act: f.liq ? '강제 청산' : (p.qty < EPS ? '전량 정리' : '부분 정리'), oid: f.oid || '' });
      if (pnl) bill(s, t, '실현 손익', pnl);
      bill(s, t, '수수료', -fee);
      if (p.qty < EPS) closePos(s, t, f.liq ? '강제 청산' : f.how);
      qty = r4(qty - cq);
      if (f.reduceOnly) qty = 0;
    }
    // 2) 남은 수량은 같은 방향으로 열기·추가
    if (qty > EPS) {
      p = s.pos;
      const lev = p ? p.lev : s.lev;
      const fee = qty * px * feeRate;
      const need = qty * px / lev;
      if (!p) {
        p = s.pos = {
          id: nid(s, 'P'), side: sgn(side) > 0 ? 'long' : 'short', mode: s.mode, lev, qty: 0, entry: 0, margin: 0,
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
      res.opened = qty; res.fee += fee;
      s.fills.unshift({ t, side, qty, px, fee, pnl: 0, maker: !!maker, act: p.adds === 1 ? '진입' : p.adds + '차 추매', oid: f.oid || '' });
      bill(s, t, '수수료', -fee);
      if (f.tp != null) p.tp = f.tp;
      if (f.sl != null) p.sl = f.sl;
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

  // 주문 넣기. o = {kind:'market'|'limit'|'trigger', side, qty, px?, trigPx?, trigBy?, reduceOnly?, tp?, sl?}
  // mkt = {bids, asks, last, mark, t}
  function place(s, o, mkt) {
    const t = mkt.t || Date.now();
    const qty = floorQ(o.qty);
    if (!(qty >= QSTEP)) return { ok: false, msg: '수량이 너무 작습니다(최소 0.0001 BTC)' };
    const p = s.pos;
    if (o.reduceOnly) {
      if (!p) return { ok: false, msg: '정리할 포지션이 없습니다' };
      if (sgn(o.side) === sgn(p.side)) return { ok: false, msg: '감소 전용은 포지션과 반대 방향만 됩니다' };
    }
    const ord = {
      id: nid(s, 'O'), kind: o.kind, side: o.side, qty, filled: 0, avg: 0, px: o.px || null,
      trigPx: o.trigPx || null, trigBy: o.trigBy || 'last', reduceOnly: !!o.reduceOnly,
      tp: o.tp || null, sl: o.sl || null, t, status: 'live', tag: o.tag || '',
    };
    const refPx = o.kind === 'limit' ? o.px : (o.side === 'buy' ? (mkt.asks && mkt.asks[0] ? mkt.asks[0][0] : mkt.last) : (mkt.bids && mkt.bids[0] ? mkt.bids[0][0] : mkt.last));
    if (!(refPx > 0)) return { ok: false, msg: '가격 정보가 아직 없습니다' };
    // 증거금 확인(포지션을 늘리는 몫만)
    if (!o.reduceOnly && o.kind !== 'trigger') {
      const mx = maxQty(s, o.side, refPx, mkt.mark);
      if (qty > mx + EPS) return { ok: false, msg: '증거금이 모자랍니다 (최대 ' + mx.toFixed(4) + ' BTC)' };
    }
    if (o.reduceOnly && p) ord.qty = Math.min(qty, p.qty);
    if (o.kind === 'market') return execMarket(s, ord, mkt, t);
    if (o.kind === 'limit') {
      if (!(o.px > 0)) return { ok: false, msg: '가격을 넣으세요' };
      const book = o.side === 'buy' ? mkt.asks : mkt.bids;
      const crosses = book && book[0] && (o.side === 'buy' ? o.px >= book[0][0] : o.px <= book[0][0]);
      if (crosses) {
        // 바로 체결되는 지정가 = 테이커. 내 가격까지 호가를 먹고 남으면 걸어 둔다.
        const w = walkBook(book, ord.qty, o.px, o.side);
        if (w.got > 0) fillOrder(s, ord, w.got, w.avg, false, t);
        if (ord.qty - ord.filled < QSTEP / 2) { finishOrder(s, ord, 'filled', t); return { ok: true, order: ord, msg: '바로 체결(테이커)' }; }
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
    const r = applyFill(s, { side: ord.side, qty, px, maker, t, reduceOnly: ord.reduceOnly, oid: ord.id, tp: ord.tp, sl: ord.sl, how: ord.tag || (ord.kind === 'market' ? '시장가' : '지정가') });
    ord.avg = (ord.avg * ord.filled + px * qty) / (ord.filled + qty);
    ord.filled = r4(ord.filled + qty);
    return r;
  }

  function execMarket(s, ord, mkt, t) {
    const book = ord.side === 'buy' ? mkt.asks : mkt.bids;
    let w = walkBook(book, ord.qty, null, ord.side);
    let got = w.got, avg = w.avg;
    if (w.left > EPS) { // 호가가 모자라면 남은 수량은 마지막 가격(없으면 최근가)에 체결
      const px = w.last || mkt.last;
      avg = got > 0 ? (avg * got + px * w.left) / ord.qty : px; got = ord.qty;
    }
    if (!(avg > 0)) return { ok: false, msg: '호가 정보가 없습니다' };
    if (ord.reduceOnly && !s.pos) return { ok: false, msg: '정리할 포지션이 없습니다' };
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
  function cancelAll(s, t) { for (const o of s.orders.slice()) cancel(s, o.id, t); }

  // 실제 체결(거래) 하나가 들어올 때: 지정가 체결, 최근가 기준 조건부·TP/SL 확인
  function onTrade(s, px, mkt) {
    const t = mkt.t || Date.now();
    const out = [];
    for (const o of s.orders.slice()) {
      if (o.status !== 'live') continue;
      if (o.kind === 'limit') {
        const hit = s.fillRule === 'touch'
          ? (o.side === 'buy' ? px <= o.px + EPS : px >= o.px - EPS)
          : (o.side === 'buy' ? px < o.px - EPS : px > o.px + EPS);
        if (hit) {
          if (o.reduceOnly && !s.pos) { finishOrder(s, o, 'canceled', t, '포지션 없음'); continue; }
          const q = o.reduceOnly ? Math.min(o.qty - o.filled, s.pos.qty) : o.qty - o.filled;
          fillOrder(s, o, q, o.px, true, t);
          finishOrder(s, o, 'filled', t);
          out.push(o);
        }
      } else if (o.kind === 'trigger' && o.trigBy === 'last') {
        if (o.dirUp ? px >= o.trigPx : px <= o.trigPx) { trigger(s, o, mkt, t); out.push(o); }
      }
    }
    const p = s.pos;
    if (p && (p.tp || p.sl)) {
      const L = p.side === 'long';
      const hitTp = p.tp && (L ? px >= p.tp : px <= p.tp);
      const hitSl = p.sl && (L ? px <= p.sl : px >= p.sl);
      if (hitTp || hitSl) {
        const ord = { id: nid(s, 'O'), kind: 'market', side: L ? 'sell' : 'buy', qty: p.qty, filled: 0, avg: 0, reduceOnly: true, t, status: 'live', tag: hitTp ? '익절(TP)' : '손절(SL)' };
        execMarket(s, ord, mkt, t);
        out.push(ord);
      }
    }
    return out;
  }

  function trigger(s, o, mkt, t) {
    s.orders = s.orders.filter((x) => x !== o);
    const ord = Object.assign({}, o, { kind: 'market', status: 'live', tag: '조건부' });
    if (o.reduceOnly && !s.pos) { finishOrder(s, Object.assign(o, {}), 'canceled', t, '포지션 없음'); return; }
    if (o.reduceOnly) ord.qty = Math.min(ord.qty, s.pos.qty);
    else {
      const ref = o.side === 'buy' ? (mkt.asks && mkt.asks[0] ? mkt.asks[0][0] : mkt.last) : (mkt.bids && mkt.bids[0] ? mkt.bids[0][0] : mkt.last);
      const mx = maxQty(s, o.side, ref, mkt.mark);
      if (ord.qty > mx + EPS) { o.status = 'live'; finishOrder(s, o, 'canceled', t, '증거금 부족'); return; }
    }
    execMarket(s, ord, mkt, t);
  }

  // 마크 가격이 바뀔 때: 마크 기준 조건부, 강제 청산, 최저·최고 손익 기록
  function onMark(s, mark, mkt) {
    const t = mkt.t || Date.now();
    for (const o of s.orders.slice()) {
      if (o.kind === 'trigger' && o.trigBy === 'mark' && (o.dirUp ? mark >= o.trigPx : mark <= o.trigPx)) trigger(s, o, Object.assign({}, mkt, { mark }), t);
    }
    const p = s.pos;
    if (!p) return null;
    const rp = roundPnl(s, mark);
    p.minPnl = Math.min(p.minPnl, rp); p.maxPnl = Math.max(p.maxPnl, rp);
    const mr = marginRatio(s, mark);
    if (mr != null && mr <= 1) return liquidate(s, mark, t);
    return null;
  }

  function liquidate(s, mark, t) {
    const p = s.pos;
    if (!p) return null;
    cancelAll(s, t);
    const before = equity(s, mark);
    const q = p.qty;
    applyFill(s, { side: p.side === 'long' ? 'sell' : 'buy', qty: q, px: mark, maker: false, t, liq: true, how: '강제 청산' });
    // 남은 유지 증거금은 청산 과정에서 사라진다(거래소 보험기금으로). 교차는 계좌 전체, 격리는 그 포지션 증거금.
    const lost = s.posHist[0];
    if (lost && lost.mode === 'cross') { const gone = Math.max(0, s.cash); s.cash -= gone; lost.net -= gone; lost.liqFee = gone; bill(s, t, '강제 청산 손실', -gone); }
    return { liq: true, qty: q, px: mark, before };
  }

  // 격리 강제 청산 정확히: 증거금 전부 잃음
  function liquidateIsolated(s, mark, t) {
    const p = s.pos;
    const q = p.qty;
    const cashBefore = s.cash;
    applyFill(s, { side: p.side === 'long' ? 'sell' : 'buy', qty: q, px: mark, maker: false, t, liq: true, how: '강제 청산' });
    const got = s.cash - cashBefore; // 돌려받은 증거금 + 손익 - 수수료
    if (got > 0) { s.cash -= got; const h = s.posHist[0]; if (h) { h.net -= got; h.liqFee = got; } bill(s, t, '강제 청산 손실', -got); }
    return { liq: true, qty: q, px: mark };
  }

  function onMarkSafe(s, mark, mkt) {
    const p = s.pos;
    if (p && p.mode === 'isolated') {
      const mr = marginRatio(s, mark);
      if (mr != null && mr <= 1) { cancelAll(s, mkt.t); return liquidateIsolated(s, mark, mkt.t || Date.now()); }
    }
    return onMark(s, mark, mkt);
  }

  // 펀딩비: 롱은 펀딩비가 +면 낸다. 금액 = 포지션 명목가(마크) × 펀딩비
  function applyFunding(s, rate, mark, t) {
    const p = s.pos;
    if (!p || !(mark > 0)) return 0;
    const amt = sgn(p.side) * rate * p.qty * mark; // +면 내가 냄
    if (p.mode === 'isolated') p.margin -= amt; else s.cash -= amt;
    p.funding += amt;
    bill(s, t, '펀딩비', -amt, (rate * 100).toFixed(4) + '%');
    return amt;
  }

  // 격리 증거금 넣기·빼기
  function addMargin(s, amt, mark, t) {
    const p = s.pos;
    if (!p || p.mode !== 'isolated') return { ok: false, msg: '격리 포지션에서만 됩니다' };
    if (amt > 0 && amt > available(s, mark)) return { ok: false, msg: '가능 잔고가 모자랍니다' };
    if (amt < 0 && p.margin + amt < p.qty * mark / p.lev) return { ok: false, msg: '초기 증거금보다 적게 뺄 수 없습니다' };
    p.margin += amt; s.cash -= amt;
    bill(s, t || Date.now(), amt > 0 ? '증거금 추가' : '증거금 빼기', -amt);
    return { ok: true };
  }

  function setLeverage(s, lev, mode, mark) {
    lev = Math.max(1, Math.min(100, Math.round(lev * 100) / 100));
    const p = s.pos;
    if (p) {
      if (mode && mode !== p.mode) return { ok: false, msg: '포지션이 있을 때는 교차/격리를 바꿀 수 없습니다' };
      if (p.mode === 'isolated') return { ok: false, msg: '격리 포지션이 있을 때는 레버리지를 바꿀 수 없습니다(증거금 넣기·빼기를 쓰세요)' };
      const tier = tierFor(s, p.qty);
      if (lev > tier.maxLev) return { ok: false, msg: '이 수량의 최대 레버리지는 ' + tier.maxLev + '배입니다' };
      const old = p.lev; p.lev = lev;
      if (s.cash + Math.min(0, upnl(p, mark)) - im(s, mark) - frozen(s) < -EPS) { p.lev = old; return { ok: false, msg: '증거금이 모자라 레버리지를 낮출 수 없습니다' }; }
    }
    s.lev = lev; if (mode && !p) s.mode = mode;
    return { ok: true };
  }

  const api = {
    QSTEP, DEF_TIERS, create, tierFor, mmrFor, upnl, im, mm, frozen, equity, available, marginRatio,
    liqPrice, breakEven, roundBreakEven, roundPnl, maxQty, walkBook, applyFill, place, cancel, cancelAll,
    onTrade, onMark: onMarkSafe, applyFunding, addMargin, setLeverage, floorQ,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Engine = api;
})(typeof self !== 'undefined' ? self : this);
