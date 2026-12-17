// 순환매 도우미 계산(옛 '순환매 연습' 앱에서 옮김, v0.5.0) — 화면 없이 숫자만. 노드에서도 시험할 수 있다.
// 계산은 모두 이 앱의 모의 선물 엔진(Engine)으로 한다: 수수료(메이커·테이커)·펀딩비·강제청산(증거금 0원일 때만) 그대로.
//  - plan: 다음 추매 가격·수량, 추매하면 평단·본전(판)·강제청산가·증거금, 추가분 정리 가격, 전량 정리 목표(본전)
//  - 본전 따라가는 전량 정리 주문(dyn 'be'), 판이 끝나면 도우미 추매 주문 취소
//  - 판 손절(넣은 돈의 %): 자동이면 시장가 전량 정리, 끄면 경고만
//  - 지금 장 점검(참고 표시, 예측 아님), 연습 성적, 옛 '순환매 연습' 기록(localStorage 'crot-v1') 읽기
(function (root) {
  'use strict';
  const E = (typeof module !== 'undefined' && module.exports) ? require('./engine.js') : root.Engine;
  const DEF = { split: 20, step: 1.0, tp: 0.6, addMode: 'same', maxAdds: 4, stopPct: 10, autoStop: false };
  const cfg = (P) => Object.assign({}, DEF, (P && P.rot) || {});
  const EPS = 1e-9;
  const r1 = (x) => Math.round(x * 10) / 10;
  const sideOf = (dir) => (dir === 'long' ? 'buy' : 'sell');
  const posKey = (s, dir) => (s.posMode === 'hedge' ? dir : undefined);
  // 테스트·계산용 시장: 그 가격에 무한히 체결되는 호가
  const flatMkt = (px, t) => ({ asks: [[px, 1e9]], bids: [[px, 1e9]], last: px, mark: px, t: t || Date.now() });

  // 이 포지션에 qty를 px에 더했다고 치면(복사본에서 계산, 실제 계좌는 안 바뀜)
  function simAdd(s, dir, qty, px, maker) {
    if (!(qty > 0 && px > 0)) return null;
    try {
      const c = structuredClone(s);
      E.applyFill(c, { side: sideOf(dir), posSide: posKey(c, dir), qty, px, maker: !!maker, t: Date.now() });
      const p = c.posMode === 'hedge' ? c.pos[dir] : E.netPos(c);
      if (!p) return null;
      return { qty: p.qty, entry: p.entry, rbe: E.roundBreakEven(c, p), liq: E.liqPrice(c, p), im: p.mode === 'isolated' ? p.margin : p.qty * px / p.lev };
    } catch (e) { return null; }
  }

  // 포지션이 없을 때: 1/N 규칙 수량(가능 잔고의 1/N을 증거금으로)
  function flatQty(s, R, px, mark) {
    if (!(px > 0)) return { qty: 0, margin: 0 };
    const margin = E.available(s, mark || px) / Math.max(1, R.split);
    return { qty: E.floorQ(margin * s.lev / px), margin };
  }

  // 순환매 계획(포지션 하나)
  function plan(s, p, R, mark) {
    if (!p || !p.lots || !p.lots.length) return null;
    const d = p.side === 'long' ? 1 : -1;
    const lots = p.lots, base = lots[0], last = lots[lots.length - 1];
    const nextPx = r1(last.px * (1 - d * R.step / 100));
    let q = base.qty;
    if (R.addMode === 'amount') q = base.qty * base.px / nextPx;
    if (R.addMode === 'double') q = last.qty * 2;
    const nextQty = Math.max(E.QSTEP, E.floorQ(q));
    const passed = mark > 0 && (d > 0 ? mark <= nextPx : mark >= nextPx);
    const adds = lots.length - 1;
    const addsLeft = R.maxAdds - adds;
    const maxQ = E.maxQty(s, sideOf(p.side), nextPx, mark || nextPx, posKey(s, p.side), false);
    return {
      d, base, last, nextPx, nextQty, passed, adds, addsLeft, maxQ, canAdd: nextQty <= maxQ + EPS,
      after: simAdd(s, p.side, nextQty, nextPx, true),
      sellLast: lots.length > 1 ? r1(last.px * (1 + d * R.tp / 100)) : null,
      rbe: E.roundBreakEven(s, p), liq: E.liqPrice(s, p),
    };
  }

  // 본전 전량 정리 가격: 롱은 위로, 숏은 아래로 0.1 단위 올림(본전보다 손해 보지 않게)
  const bePx = (p, rbe) => (p.side === 'long' ? Math.ceil(rbe * 10 - 1e-6) / 10 : Math.floor(rbe * 10 + 1e-6) / 10);
  const ordPos = (s, o) => (o.posSide === 'long' || o.posSide === 'short' ? s.pos[o.posSide] : E.netPos(s));

  // 도우미 주문 걸기. kind: 'add' 추매 지정가 · 'sell' 마지막 차수 정리 지정가 · 'be' 본전 전량 정리(따라감)
  function placeHelper(s, dir, kind, R, mkt) {
    const p = s.pos[dir] || (s.posMode !== 'hedge' ? E.netPos(s) : null);
    if (!p) return { ok: false, msg: '포지션이 없습니다' };
    const pl = plan(s, p, R, mkt.mark || mkt.last);
    const close = { side: p.side === 'long' ? 'sell' : 'buy', posSide: posKey(s, p.side), reduceOnly: true };
    let r;
    if (kind === 'add') {
      if (pl.addsLeft <= 0) return { ok: false, msg: '추매 한도(' + R.maxAdds + '번)에 닿았습니다' };
      r = E.place(s, { kind: 'limit', side: sideOf(p.side), posSide: posKey(s, p.side), qty: pl.nextQty, px: pl.nextPx, tag: '도우미 추매' }, mkt);
      if (r.ok && r.order && s.orders.includes(r.order)) r.order.rot = 'add';
    } else if (kind === 'sell') {
      if (!pl.sellLast) return { ok: false, msg: '추가분이 없습니다(1차 물량만 있음)' };
      r = E.place(s, Object.assign({ kind: 'limit', qty: pl.last.qty, px: pl.sellLast, tag: pl.last.n + '차 추가분 정리' }, close), mkt);
    } else if (kind === 'be') {
      const rbe = E.roundBreakEven(s, p);
      if (!rbe) return { ok: false, msg: '본전 가격을 계산할 수 없습니다' };
      for (const o of s.orders.slice()) if (o.dyn === 'be' && ordPos(s, o) === p) E.cancel(s, o.id, mkt.t);
      r = E.place(s, Object.assign({ kind: 'limit', qty: p.qty, px: bePx(p, rbe), tag: '본전 전량 정리' }, close), mkt);
      if (r.ok && r.order && s.orders.includes(r.order)) r.order.dyn = 'be';
    } else return { ok: false, msg: '알 수 없는 주문' };
    if (r.ok) r.plan = pl;
    return r;
  }

  // 엔진에 가격을 넣기 전에: 판이 끝난 쪽의 도우미 추매는 취소, 본전 주문은 지금 본전·수량을 따라감
  function pre(s, t) {
    for (const o of s.orders.slice()) {
      if (o.rot === 'add' && !ordPos(s, o)) {
        E.cancel(s, o.id, t);
        if (s.orderHist[0] === o) o.why = '판이 끝나 취소';
      }
    }
    for (const o of s.orders) {
      if (o.dyn !== 'be' || o.filled > 0) continue;
      const p = ordPos(s, o);
      if (!p) continue;
      const rbe = E.roundBreakEven(s, p);
      if (rbe) { o.px = bePx(p, rbe); o.qty = p.qty; }
    }
  }

  // 판 손절: 이번 판 손익(실현·수수료·펀딩·평가)이 넣은 돈의 stopPct% 손실 이하면
  //  autoStop이면 시장가 전량 정리, 아니면 경고만. 돌려주는 값: [{side, rp, done}]
  function post(s, R, mark, mkt) {
    const out = [];
    if (!(R.stopPct > 0) || !(mark > 0)) return out;
    const lim = -E.invested(s) * R.stopPct / 100;
    for (const p of E.list(s)) {
      const rp = E.roundPnl(s, mark, p);
      if (rp > lim) continue;
      if (!R.autoStop) { out.push({ side: p.side, rp, done: false }); continue; }
      const r = E.place(s, { kind: 'market', side: p.side === 'long' ? 'sell' : 'buy', posSide: posKey(s, p.side), qty: p.qty, reduceOnly: true, tag: '판 손절(자동)' }, mkt);
      out.push({ side: p.side, rp, done: !!r.ok, msg: r.msg });
    }
    return out;
  }

  // ---------- 지금 장 점검(참고 표시, 예측 아님) ----------
  function ema(v, n) {
    const out = []; const k = 2 / (n + 1); let e = null;
    for (let i = 0; i < v.length; i++) { e = e == null ? v[i] : v[i] * k + e * (1 - k); out.push(e); }
    return out;
  }
  // c15·c1h = [{open,high,low,close}] 오래된 것부터. t = 지금 시각(재생이면 재생 시각)
  function warnings(s, R, mark, c15, c1h, t) {
    const out = [];
    if (!(mark > 0)) return out;
    const nm = (d) => (d === 'long' ? '롱' : '숏');
    if (c1h && c1h.length > 50) {
      const cl = c1h.map((c) => c.close), e20 = ema(cl, 20), e50 = ema(cl, 50), i = cl.length - 1;
      const lows = c1h.slice(-12).map((c) => c.low), highs = c1h.slice(-12).map((c) => c.high);
      if (e20[i] < e50[i] && mark < e20[i]) {
        const ll = lows[lows.length - 1] < Math.min(...lows.slice(0, 6));
        out.push({ lv: s.pos.long ? 'bad' : 'warn', m: '1시간봉 하락 추세(20선이 50선 아래, 가격이 20선 아래)' + (ll ? ' · 저점이 계속 낮아짐' : '') + ' — 롱 순환매가 계속 물릴 수 있는 장' });
      } else if (e20[i] > e50[i] && mark > e20[i]) {
        const hh = highs[highs.length - 1] > Math.max(...highs.slice(0, 6));
        out.push({ lv: s.pos.short ? 'bad' : 'warn', m: '1시간봉 상승 추세(20선이 50선 위, 가격이 20선 위)' + (hh ? ' · 고점이 계속 높아짐' : '') + ' — 숏 순환매가 계속 물릴 수 있는 장' });
      } else out.push({ lv: 'info', m: '1시간봉 뚜렷한 추세 없음(20선·50선 사이에서 움직임)' });
    }
    if (c15 && c15.length > 20) {
      const tr = c15.slice(-14).map((c) => c.high - c.low);
      const atr = tr.reduce((a, b) => a + b, 0) / tr.length / mark * 100;
      if (atr < 0.15) out.push({ lv: 'warn', m: '변동성 작음(15분봉 평균 폭 ' + atr.toFixed(2) + '%) — 반등 폭이 작아 추가분을 정리할 기회가 적은 장' });
      else out.push({ lv: 'info', m: '15분봉 평균 폭 ' + atr.toFixed(2) + '% — 추매 간격 ' + R.step + '%와 비교해 보세요' });
    }
    const inv = E.invested(s);
    for (const p of E.list(s)) {
      const lq = E.liqPrice(s, p);
      const dist = lq ? Math.abs(mark - lq) / mark * 100 : 99;
      if (dist < R.step * 3) out.push({ lv: 'bad', m: nm(p.side) + ' 강제청산가까지 ' + dist.toFixed(1) + '%뿐' + (p.mode === 'cross' ? ' — 교차라 추매하면 더 가까워집니다' : ' — 추매 간격 ' + R.step + '%의 3배보다 가까움') });
      const adds = p.lots.length - 1;
      if (adds >= R.maxAdds) out.push({ lv: 'bad', m: nm(p.side) + ' 추매 ' + adds + '번 — 정한 한도(' + R.maxAdds + '번)에 닿았습니다. 더 넣지 말고 손절·정리 기준 확인' });
      const rp = E.roundPnl(s, mark, p) / inv * 100;
      if (R.stopPct > 0 && rp <= -R.stopPct) out.push({ lv: 'bad', m: nm(p.side) + ' 이번 판 ' + rp.toFixed(1) + '% — 판 손절 기준(−' + R.stopPct + '%)을 넘었습니다' + (R.autoStop ? '' : '(자동 정리 꺼짐, 규칙대로라면 지금 정리)') });
      else if (R.stopPct > 0 && rp < -R.stopPct * 0.7) out.push({ lv: 'bad', m: nm(p.side) + ' 이번 판 ' + rp.toFixed(1) + '% — 판 손절 기준(−' + R.stopPct + '%)에 가까움' });
    }
    if (E.list(s).length) {
      const used = E.im(s, mark) / inv * 100;
      if (used > 50) out.push({ lv: 'warn', m: '넣은 돈의 ' + used.toFixed(0) + '%가 증거금으로 묶임 — 다음 바닥에 쓸 돈이 모자랄 수 있음' });
    }
    if (t && (t % 300000) / 1000 < 120) out.push({ lv: 'info', m: '5분봉이 막 새로 시작했습니다 — 1~2분은 바닥 판단을 미루는 습관' });
    return out;
  }

  // ---------- 연습 성적 ----------
  // items = [{net, adds(진입 포함 횟수), minPnl, stop(손절·청산으로 끝남)}], base = 기준 돈(넣은 돈·시드)
  function stats(items, base) {
    const n = items.length;
    const b = base > 0 ? base : 1;
    const wins = items.filter((x) => x.net > 0).length;
    const tot = items.reduce((a, x) => a + (x.net || 0), 0);
    return {
      n, wins, winPct: n ? wins / n * 100 : 0, tot,
      avgAdds: n ? items.reduce((a, x) => a + Math.max(0, (x.adds || 1) - 1), 0) / n : 0,
      best: n ? Math.max(...items.map((x) => (x.net || 0) / b * 100)) : 0,
      worst: n ? Math.min(...items.map((x) => (x.minPnl || 0) / b * 100)) : 0,
      stops: items.filter((x) => x.stop).length,
    };
  }
  const histItems = (posHist) => (posHist || []).map((h) => ({ net: h.net, adds: h.adds, minPnl: h.minPnl, stop: /손절|강제/.test(h.how || '') }));

  // ---------- 옛 '순환매 연습' 기록(crot-v1) 읽기 — 읽기만, 바꾸지 않음 ----------
  function parseCrot(j) {
    if (!j || typeof j !== 'object' || !j.s || !(j.live || j.replay)) return null;
    const norm = (a) => {
      if (!a || typeof a !== 'object') return null;
      const rounds = Array.isArray(a.rounds) ? a.rounds.filter((r) => r && isFinite(r.net)) : [];
      let pos = null;
      if (a.pos && Array.isArray(a.pos.lots) && a.pos.lots.length) {
        const q = a.pos.lots.reduce((x, l) => x + (+l.qty || 0), 0);
        pos = { side: a.pos.side, qty: q, avg: q ? a.pos.cost / q : 0, adds: a.pos.lots.length - 1, openedAt: a.pos.openedAt, realized: a.pos.realized || 0, fees: a.pos.fees || 0, lots: a.pos.lots };
      }
      return { seed: +a.seed || 0, cash: +a.cash || 0, rounds, pos };
    };
    const accts = { live: norm(j.live), replay: norm(j.replay) };
    const count = (accts.live ? accts.live.rounds.length : 0) + (accts.replay ? accts.replay.rounds.length : 0);
    const open = (accts.live && accts.live.pos ? 1 : 0) + (accts.replay && accts.replay.pos ? 1 : 0);
    return { s: j.s, accts, count, open };
  }
  const crotItems = (rounds) => (rounds || []).map((r) => ({ net: r.net, adds: r.adds, minPnl: r.minPnl, stop: !!r.reason }));

  const api = { DEF, cfg, flatMkt, simAdd, flatQty, plan, placeHelper, pre, post, ema, warnings, stats, histItems, parseCrot, crotItems, bePx };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Rot = api;
})(typeof self !== 'undefined' ? self : this);
