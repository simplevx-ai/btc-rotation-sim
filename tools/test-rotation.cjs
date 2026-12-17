// 순환매 도우미·위기 대응 비교 시험(v0.5.0): node tools/test-rotation.cjs
const E = require('../js/engine.js');
const Rot = require('../js/rotation.js');
const Crisis = require('../js/crisis.js');
let n = 0, bad = 0;
const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
function ok(c, msg) { n++; if (!c) { bad++; console.log('실패:', msg); } }
const mk = Rot.flatMkt;

// 1) 기본 규칙과 바꾼 값
{
  const R = Rot.cfg({});
  ok(R.split === 20 && R.step === 1 && R.tp === 0.6 && R.addMode === 'same' && R.maxAdds === 4 && R.stopPct === 10 && R.autoStop === false, '기본 규칙(판 손절 자동은 꺼짐)');
  const R2 = Rot.cfg({ rot: { step: 2, autoStop: true } });
  ok(R2.step === 2 && R2.autoStop === true && R2.split === 20, '바꾼 값만 덮어씀');
}

// 2) 1/N 수량: 가능 잔고 10000 / 20 × 10배 / 50000 = 0.1
{
  const s = E.create(10000, 'hedge'); s.lev = 10;
  const f = Rot.flatQty(s, Rot.cfg({}), 50000, 50000);
  ok(near(f.qty, 0.1) && near(f.margin, 500), '1/N 수량 ' + f.qty);
}

// 3) 계획: 다음 추매 가격·수량, 추매하면, 추가분 정리 가격, 본전
{
  const s = E.create(10000, 'hedge'); s.lev = 10;
  E.place(s, { kind: 'market', side: 'buy', posSide: 'long', qty: 0.1 }, mk(50000, 1));
  const p = s.pos.BTC.long, R = Rot.cfg({});
  let pl = Rot.plan(s, p, R, 50000);
  ok(pl.nextPx === 49500 && near(pl.nextQty, 0.1), '다음 추매 49500 · 0.1 (' + pl.nextPx + ')');
  ok(pl.adds === 0 && pl.addsLeft === 4 && !pl.passed && pl.sellLast === null, '추매 0번·남은 4번·추가분 없음');
  ok(pl.after && near(pl.after.entry, 49750) && near(pl.after.qty, 0.2), '추매하면 평단 49750 · 0.2');
  ok(pl.after.liq === E.previewLiq(s, 'buy', 0.1, 49500) || near(pl.after.liq, E.previewLiq(s, 'buy', 0.1, 49500), 1e-4), '추매하면 강제청산가 = 엔진 미리 보기');
  ok(near(pl.rbe, E.roundBreakEven(s, p)), '본전(판) = 엔진 값');
  ok(Rot.plan(s, p, R, 49400).passed, '가격이 지나면 표시');
  ok(near(Rot.plan(s, p, Rot.cfg({ rot: { addMode: 'amount' } }), 50000).nextQty, 0.101), '같은 금액 방식 수량');
  ok(near(Rot.plan(s, p, Rot.cfg({ rot: { addMode: 'double' } }), 50000).nextQty, 0.2), '2배 방식 수량');
  // 숏은 반대 방향
  E.place(s, { kind: 'market', side: 'sell', posSide: 'short', qty: 0.1 }, mk(50000, 2));
  const ps = Rot.plan(s, s.pos.BTC.short, R, 50000);
  ok(ps.nextPx === 50500 && Rot.plan(s, s.pos.BTC.short, R, 50600).passed, '숏 다음 추매 50500(위로)');
}

// 4) 도우미 주문: 추매 지정가 → 체결 → 추가분 정리 → 본전 전량 정리(따라감) → 판이 끝나면 추매 주문 취소
{
  const s = E.create(10000, 'hedge'); s.lev = 10;
  const R = Rot.cfg({});
  E.place(s, { kind: 'market', side: 'buy', posSide: 'long', qty: 0.1 }, mk(50000, 1));
  let r = Rot.placeHelper(s, 'long', 'add', R, mk(50000, 2));
  ok(r.ok && r.order.kind === 'limit' && r.order.px === 49500 && r.order.rot === 'add' && s.orders.length === 1, '추매 지정가 걸림');
  E.onTrade(s, 49500, mk(49500, 3));
  ok(s.pos.BTC.long.lots.length === 2 && s.orders.length === 0 && s.fills[0].maker, '추매 체결(메이커)');
  r = Rot.placeHelper(s, 'long', 'sell', R, mk(49500, 4));
  ok(r.ok && r.order.reduceOnly && near(r.order.px, 49797) && near(r.order.qty, 0.1), '추가분 정리 지정가 49797 · 0.1 (' + r.order.px + ')');
  E.cancel(s, r.order.id, 5);
  r = Rot.placeHelper(s, 'long', 'be', R, mk(49500, 6));
  const o = r.order, rbe = E.roundBreakEven(s, s.pos.BTC.long);
  ok(r.ok && o.dyn === 'be' && o.px >= rbe && o.px - rbe < 0.1 + 1e-9 && near(o.qty, 0.2), '본전 주문 = 본전(판) 위로 0.1 올림 ' + o.px + ' / ' + rbe);
  // 펀딩비가 나가면 본전이 올라가고 주문도 따라감
  E.applyFunding(s, 0.001, 49500, 7);
  Rot.pre(s, 8);
  const rbe2 = E.roundBreakEven(s, s.pos.BTC.long);
  ok(rbe2 > rbe && o.px >= rbe2 && o.px - rbe2 < 0.1 + 1e-9, '펀딩 뒤 본전 주문이 따라 올라감 ' + o.px);
  // 다시 걸면 이전 본전 주문은 취소(한 개만)
  Rot.placeHelper(s, 'long', 'be', R, mk(49500, 9));
  ok(s.orders.filter((x) => x.dyn === 'be').length === 1, '본전 주문은 한 개만');
  // 본전에 체결되면 이번 판 손익이 0 이상(나올 때 메이커라 조금 남음)
  const bo = s.orders.find((x) => x.dyn === 'be');
  E.onTrade(s, bo.px + 1, mk(bo.px + 1, 10));
  ok(!s.pos.BTC.long && s.posHist[0].net >= 0 && s.posHist[0].net < 0.2 * 49800 * 0.0003 + 0.05, '본전 전량 정리 → 판 손익 ' + s.posHist[0].net.toFixed(4));
  ok(s.posHist[0].how === '본전 전량 정리', '포지션 기록에 정리 방법');
  // 판이 끝난 뒤 남은 도우미 추매는 취소
  E.place(s, { kind: 'market', side: 'buy', posSide: 'long', qty: 0.1 }, mk(50000, 11));
  Rot.placeHelper(s, 'long', 'add', R, mk(50000, 12));
  E.place(s, { kind: 'market', side: 'sell', posSide: 'long', qty: 0.1, reduceOnly: true }, mk(50000, 13));
  ok(s.orders.length === 1, '정리 뒤에도 추매 주문은 남아 있음(엔진은 안 지움)');
  Rot.pre(s, 14);
  ok(s.orders.length === 0 && s.orderHist[0].why === '판이 끝나 취소', '판이 끝나면 도우미 추매 자동 취소');
  // 한도에 닿으면 추매 막기
  E.place(s, { kind: 'market', side: 'buy', posSide: 'long', qty: 0.01 }, mk(50000, 15));
  const r0 = Rot.placeHelper(s, 'long', 'add', Rot.cfg({ rot: { maxAdds: 0 } }), mk(50000, 16));
  ok(!r0.ok && /한도/.test(r0.msg), '추매 한도면 막음');
  ok(!Rot.placeHelper(s, 'long', 'sell', R, mk(50000, 17)).ok, '1차 물량만 있으면 추가분 정리 없음');
}

// 5) 판 손절: 넣은 돈의 10% 손실 → 끔이면 경고만, 켬이면 시장가 전량 정리
{
  const mkS = () => { const s = E.create(10000, 'hedge'); s.lev = 10; E.place(s, { kind: 'market', side: 'buy', posSide: 'long', qty: 0.2 }, mk(50000, 1)); return s; };
  let s = mkS();
  ok(Rot.post(s, Rot.cfg({}), 46000, mk(46000, 2)).length === 0, '손실 8%면 아무것도 안 함');
  const w = Rot.post(s, Rot.cfg({}), 44900, mk(44900, 3));
  ok(w.length === 1 && !w[0].done && s.pos.BTC.long, '끔: 경고만(포지션 그대로)');
  s = mkS();
  const a = Rot.post(s, Rot.cfg({ rot: { autoStop: true } }), 44900, mk(44900, 4));
  ok(a.length === 1 && a[0].done && !s.pos.BTC.long && s.posHist[0].how === '판 손절(자동)', '켬: 시장가 전량 정리, 기록 태그');
  s = mkS(); E.deposit(s, 10000, 50000, 5);
  ok(Rot.post(s, Rot.cfg({ rot: { autoStop: true } }), 44900, mk(44900, 6)).length === 0, '충전하면 기준(넣은 돈)도 커짐');
  ok(Rot.post(mkS(), Rot.cfg({ rot: { stopPct: 0, autoStop: true } }), 30000, mk(30000, 7)).length === 0, '판 손절 0이면 없음');
}

// 6) 지금 장 점검(참고 표시)
{
  const s = E.create(10000, 'hedge'); s.lev = 10;
  const down = Array.from({ length: 80 }, (_, i) => { const c = 60000 - i * 100; return { open: c + 50, high: c + 80, low: c - 80, close: c }; });
  const flat = Array.from({ length: 40 }, () => ({ open: 52100, high: 52110, low: 52090, close: 52100 }));
  E.place(s, { kind: 'market', side: 'buy', posSide: 'long', qty: 0.2 }, mk(52100, 1));
  const w = Rot.warnings(s, Rot.cfg({}), 52100, flat, down, Date.UTC(2026, 0, 1, 0, 5, 30));
  const has = (re, lv) => w.some((x) => re.test(x.m) && (!lv || x.lv === lv));
  ok(has(/하락 추세/, 'bad'), '롱 보유 중 하락 추세 = 빨강');
  ok(has(/변동성 작음/, 'warn'), '변동성 작음 경고');
  ok(has(/막 새로 시작/, 'info'), '5분봉 시작 2분 안 안내');
  ok(!w.some((x) => /추천|사세요|매수하세요/.test(x.m)), '추천 문구 없음');
  const up = down.slice().reverse().map((c) => ({ open: c.close, high: c.high, low: c.low, close: c.open }));
  const s2 = E.create(10000, 'hedge'); s2.lev = 10;
  ok(Rot.warnings(s2, Rot.cfg({}), 60100, [], up, 0).some((x) => /상승 추세/.test(x.m) && x.lv === 'warn'), '포지션 없으면 상승 추세 = 노랑');
  // 청산가 가까움·추매 한도·판 손절 가까움
  const s3 = E.create(1000, 'hedge'); s3.lev = 50; s3.mode = 'isolated';
  E.place(s3, { kind: 'market', side: 'buy', posSide: 'long', qty: 0.5 }, mk(50000, 1));
  const w3 = Rot.warnings(s3, Rot.cfg({ rot: { maxAdds: 0 } }), 49500, [], [], 0);
  ok(w3.some((x) => /강제청산가까지/.test(x.m)), '강제청산가 가까움');
  ok(w3.some((x) => /정한 한도/.test(x.m)), '추매 한도 닿음');
  ok(w3.some((x) => /판 손절 기준/.test(x.m)), '판 손절 기준 경고');
}

// 7) 연습 성적
{
  const st = Rot.stats([{ net: 100, adds: 1, minPnl: -20 }, { net: -300, adds: 3, minPnl: -800, stop: true }, { net: 50, adds: 2, minPnl: -10 }], 10000);
  ok(st.n === 3 && st.wins === 2 && near(st.winPct, 66.6666667) && near(st.tot, -150), '판 수·이긴 판·합계');
  ok(near(st.avgAdds, 1) && near(st.best, 1) && near(st.worst, -8) && st.stops === 1, '평균 추매·최고·최대 손실·손절 수');
  ok(Rot.stats([], 10000).n === 0, '빈 기록');
  const hi = Rot.histItems([{ net: 5, adds: 2, minPnl: -3, how: '판 손절(자동)' }, { net: 1, adds: 1, minPnl: 0, how: '지정가' }, { net: -9, adds: 1, minPnl: -9, how: '강제청산' }]);
  ok(hi.filter((x) => x.stop).length === 2, '포지션 기록에서 손절·청산 판 세기');
}

// 8) 옛 '순환매 연습' 기록(crot-v1) 읽기
{
  const old = {
    s: { seed: 10000, lev: 10, split: 20 },
    live: { seed: 10000, cash: 10120, rounds: [{ id: 1, side: 'long', openedAt: 1, closedAt: 2, adds: 3, net: 150, pctSeed: 1.5, minPnl: -200, fills: [] }, { id: 2, side: 'short', openedAt: 3, closedAt: 4, adds: 1, net: -30, pctSeed: -0.3, minPnl: -40, reason: '판 손절', fills: [] }], pos: null },
    replay: { seed: 10000, cash: 9900, rounds: [{ id: 3, side: 'long', openedAt: 5, closedAt: 6, adds: 2, net: 10, pctSeed: 0.1, minPnl: -5, fills: [] }], pos: { side: 'long', lots: [{ id: 1, n: 1, qty: 0.1, price: 50000 }, { id: 2, n: 2, qty: 0.1, price: 49000 }], cost: 9900, realized: 0, fees: 2, openedAt: 7 } },
  };
  const d = Rot.parseCrot(old);
  ok(d && d.count === 3 && d.open === 1, '판 3개 · 끝나지 않은 판 1개');
  ok(near(d.accts.replay.pos.avg, 49500) && d.accts.replay.pos.adds === 1, '끝나지 않은 판 평단 49500');
  const st = Rot.stats(Rot.crotItems(d.accts.live.rounds), d.accts.live.seed);
  ok(st.n === 2 && st.stops === 1 && near(st.tot, 120), '옛 기록 성적');
  ok(Rot.parseCrot(null) === null && Rot.parseCrot({ S: {}, P: {} }) === null && Rot.parseCrot({ s: {} }) === null, '다른 형식은 무시');
  ok(JSON.stringify(old).length > 0 && old.live.rounds.length === 2, '읽기만 함(원본 그대로)');
}

// 8-2) 옛 기록에 ETH·SOL·XRP 판이 있으면 그 종목으로(옛 앱은 판마다 종목을 안 적어서 체결 가격대로 짐작)
{
  const f = (price) => [{ t: 1, type: '진입', side: 'buy', qty: 1, price, fee: 0, pnl: 0 }];
  const R = (id, fills) => ({ id, side: 'long', openedAt: id, closedAt: id + 1, adds: 1, net: 1, pctSeed: 0.01, minPnl: 0, fills });
  const old = {
    s: { seed: 10000, inst: 'ETH-USDT-SWAP' },
    live: { seed: 10000, cash: 10000, rounds: [R(1, f(3100)), R(2, f(150.5)), R(3, f(2.21)), R(4, f(96000)), R(5, [])], pos: { side: 'short', lots: [{ n: 1, qty: 3, price: 140 }], cost: 420, realized: 0, fees: 0 } },
    replay: null,
  };
  const d = Rot.parseCrot(old);
  ok(d.def === 'ETH' && d.accts.live.rounds.map((r) => r.inst).join() === 'ETH,SOL,XRP,BTC,ETH', '판마다 종목 짐작(가격 없으면 옛 설정 종목) ' + d.accts.live.rounds.map((r) => r.inst).join());
  ok(d.accts.live.pos.inst === 'SOL' && d.insts.ETH === 2 && d.insts.SOL === 2 && d.insts.XRP === 1 && d.insts.BTC === 1, '끝나지 않은 판 SOL · 종목별 판 수');
  ok(!('inst' in old.live.rounds[0]), '원본은 그대로(읽기만)');
  ok(Rot.guessInst(0, 'XRP') === 'XRP' && Rot.guessInst(25000) === 'BTC' && Rot.guessInst(700) === 'ETH' && Rot.guessInst(9) === 'SOL' && Rot.guessInst(0.5) === 'XRP', '가격대 경계');
}

// 8-3) 다른 종목 순환매 도우미(ETH): 가격 0.01 · 수량 0.001 단위
{
  const s = E.create(10000, 'hedge'); s.lev = 10;
  const R = Rot.cfg({});
  const f = Rot.flatQty(s, R, 3000, 3000, 'ETH');
  ok(near(f.qty, 1.666) && f.lev === 10, 'ETH 1/20 수량 = 500×10/3000 → 1.666 (0.001 단위로 내림) ' + f.qty);
  E.place(s, { inst: 'ETH', kind: 'market', side: 'buy', qty: f.qty }, mk(3000.37, 1, 'ETH'));
  E.place(s, { inst: 'BTC', kind: 'market', side: 'sell', qty: 0.01 }, mk(50000, 1, 'BTC'));
  const p = E.posOf(s, 'ETH').long;
  const pl = Rot.plan(s, p, R, 3000);
  ok(near(pl.nextPx, 2970.37) && near(pl.nextQty, 1.666), '다음 추매 2970.37 · 같은 수량 ' + pl.nextPx);
  ok(pl.after && near(pl.after.qty, 3.332) && near(pl.after.entry, 2985.37) && pl.after.liq === null && E.posOf(s, 'BTC').short, '추매 뒤 미리 보기(평단 2985.37 · 지갑이 커서 청산가 없음 · BTC 숏 그대로)');
  const r = Rot.placeHelper(s, 'long', 'be', R, mk(3000, 2, 'ETH'));
  ok(r.ok && r.order.inst === 'ETH' && near(r.order.px * 100, Math.round(r.order.px * 100)), '본전 정리 주문도 ETH · 0.01 단위 ' + (r.order && r.order.px));
  ok(Rot.post(s, Object.assign({}, R, { stopPct: 0.0001, autoStop: false }), 2990, mk(2990, 3, 'ETH')).every((x) => x.inst === 'ETH'), '판 손절은 그 종목만');
  const w = Rot.warnings(s, R, 3000, [], [], 3, 'ETH');
  ok(Array.isArray(w), '장 점검(ETH)');
}

// 9) 위기 대응 비교: 이 앱 엔진(격리·수수료·펀딩·0원 청산)으로 7가지
{
  const t0 = Date.UTC(2026, 0, 1, 7, 0);
  const m1 = [];
  let px = 50000;
  const push = (to, k) => { for (let i = 0; i < k; i++) { const nx = px + (to - px) / (k - i); m1.push({ time: t0 + m1.length * 60e3, open: px, high: Math.max(px, nx) + 5, low: Math.min(px, nx) - 5, close: nx }); px = nx; } };
  push(50000, 30); push(47000, 300); push(50600, 600);
  const P = { side: 'long', seed: 10000, marginPct: 10, lev: 20, trig: 50, hedgeRel: 2, marginAdds: 2, feeT: 0.0005, feeM: 0.0002, step: 1, tp: 0.6, maxAdds: 4, fundRate: () => 0.0001 };
  const res = Crisis.runAll(m1, 30, P);
  const by = (id) => res.find((r) => r.id === id);
  ok(res.length === 7 && res.every((r) => isFinite(r.final) && isFinite(r.worst) && r.curve.length > 1), '7가지 모두 결과');
  ok(near(by('hold').q0, 0.4) && near(by('hold').trigP, 48750), '진입 수량 0.4 · 위기 신호 48750');
  ok(by('hold').liq && by('hold').reason === '강제청산' && by('hold').final < -1000 && by('hold').final > -1060, '버티기: 0원 강제청산(증거금+수수료만 잃음) ' + by('hold').final.toFixed(2));
  ok(by('stop').reason === '손절' && by('stop').final < -500 && by('stop').final > -560, '전량 손절 ≈ −500 − 수수료 ' + by('stop').final.toFixed(2));
  ok(!by('margin').liq && by('margin').acts >= 1 && by('margin').final > by('hold').final, '증거금 추가: 청산 피함');
  ok(by('partial').acts >= 1 && by('partial').final > by('hold').final, '부분 손절: 버티기보다 덜 잃음');
  ok(res.every((r) => r.fees > 0), '모든 방법에 수수료');
  ok(res.some((r) => Math.abs(r.funding) > 0), '8시간마다 펀딩비 계산');
  const rot = by('rotation'), avg = by('avg');
  ok(rot.log.some((l) => /추매/.test(l.m)) && avg.log.some((l) => /추매/.test(l.m)), '순환매·물타기 추매');
  ok(rot.log.some((l) => /추가분 정리/.test(l.m)) && !avg.log.some((l) => /추가분 정리/.test(l.m)), '추가분 정리는 순환매만');
  ok(by('hedge').log.some((l) => /헤지 1번째/.test(l.m)), '헤지 걸림');
  // 숏: 급등 장면
  const m2 = m1.map((c) => ({ time: c.time, open: 100000 - c.open, high: 100000 - c.low, low: 100000 - c.high, close: 100000 - c.close }));
  const rs = Crisis.runAll(m2, 30, Object.assign({}, P, { side: 'short' }));
  ok(rs.find((r) => r.id === 'hold').liq && rs.find((r) => r.id === 'stop').reason === '손절', '숏도 같은 규칙');
  // 장면 찾기·진입 위치
  const h4 = Array.from({ length: 30 }, (_, i) => ({ time: i * 14400e3, open: 50000, high: i === 10 ? 52000 : 50100, low: i === 12 ? 48000 : 49900, close: 50000 }));
  const sc = Crisis.findScenes(h4, 'long', 3);
  ok(sc.length === 1 && sc[0].t === 10 * 14400e3, '급락 장면 찾기');
  ok(Crisis.entryIndex([{ high: 1, low: 1 }, { high: 5, low: 1 }, { high: 3, low: 1 }, { high: 2, low: 1 }], 'long', 4) === 2, '진입 = 고점 다음 봉');
  // 다른 종목(SOL, 가격 1/333): 같은 모양 장면이면 같은 결론
  const m3 = m1.map((c) => ({ time: c.time, open: c.open / 333.3333, high: c.high / 333.3333, low: c.low / 333.3333, close: c.close / 333.3333 }));
  const rsol = Crisis.runAll(m3, 30, Object.assign({}, P, { inst: 'SOL' }));
  const hs = rsol.find((r) => r.id === 'hold');
  ok(hs.liq && near(hs.q0, Math.floor(1000 * 20 / 150 / 0.01) * 0.01) && rsol.every((r) => isFinite(r.final)), 'SOL 위기 비교(수량 0.01 단위) ' + hs.q0);
}

console.log(bad ? `실패 ${bad} / ${n}` : `순환매 시험 ${n}개 모두 통과`);
process.exit(bad ? 1 : 0);
