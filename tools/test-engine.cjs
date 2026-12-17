// 모의 선물 엔진 시험: node tools/test-engine.cjs
const E = require('../js/engine.js');
let n = 0, bad = 0;
const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
function ok(c, msg) { n++; if (!c) { bad++; console.log('실패:', msg); } }
const book = (mid) => ({ asks: [[mid + 0.1, 0.5], [mid + 0.2, 1], [mid + 1, 5]], bids: [[mid, 0.5], [mid - 0.1, 1], [mid - 1, 5]], last: mid, mark: mid, t: 1 });

// 1) 시장가 롱 진입: 호가를 먹으며 평균가
{
  const s = E.create(10000, 'net'); s.lev = 10;
  const r = E.place(s, { kind: 'market', side: 'buy', qty: 1 }, book(50000));
  ok(r.ok, '시장가 진입');
  ok(near(E.netPos(s).entry, (0.5 * 50000.1 + 0.5 * 50000.2) / 1), '평균 체결가 ' + E.netPos(s).entry);
  ok(near(s.cash, 10000 - 1 * E.netPos(s).entry * 0.0005), '수수료 차감(교차)');
  ok(near(E.upnl(E.netPos(s), 51000), 51000 - E.netPos(s).entry), '평가손익');
  // 교차 청산가(0원 기준, v0.4~): 지갑 + 평가손익 = 0 → L = E − cash/q
  const L = E.liqPrice(s);
  ok(near(L, E.netPos(s).entry - s.cash), '교차 청산가 ' + L);
  // 청산가에서 자산 = 0원
  ok(Math.abs(E.equity(s, L)) < 1e-6, '청산가에서 자산 0원');
}

// 2) 증거금 부족
{
  const s = E.create(1000, 'net'); s.lev = 10;
  const r = E.place(s, { kind: 'market', side: 'buy', qty: 1 }, book(50000));
  ok(!r.ok, '증거금 부족 막기');
  const mx = E.maxQty(s, 'buy', 50000, 50000);
  ok(mx > 0.19 && mx < 0.2, '최대 수량 ' + mx);
}

// 3) 순환매: 진입 → 추매 → 추가분만 정리 → 본전 가격
{
  const s = E.create(10000, 'net'); s.lev = 10; s.feeT = 0; s.feeM = 0;
  E.applyFill(s, { side: 'buy', qty: 0.1, px: 50000, t: 1 });
  E.applyFill(s, { side: 'buy', qty: 0.1, px: 48000, t: 2 });
  ok(near(E.netPos(s).entry, 49000), '평단 49000');
  ok(E.netPos(s).lots.length === 2, '차수 2');
  E.applyFill(s, { side: 'sell', qty: 0.1, px: 49500, t: 3 }); // 추매분 정리
  ok(near(E.netPos(s).realized, 50), '실현 +50 (평단 기준)');
  ok(E.netPos(s).lots.length === 1 && E.netPos(s).lots[0].px === 50000, '마지막 차수부터 줄임(LIFO)');
  ok(near(E.roundBreakEven(s), 49000 - 50 / 0.1), '본전(판) = 48500');
  ok(near(E.breakEven(s), 49000), '수수료 0이면 손익분기 = 진입가');
  E.applyFill(s, { side: 'sell', qty: 0.1, px: 48500, t: 4 });
  ok(!E.netPos(s) && s.posHist.length === 1 && near(s.posHist[0].net, 0), '본전에서 전량 정리 = 0');
}

// 4) 반대 주문이 더 크면 정리 후 반대로 열기
{
  const s = E.create(10000, 'net'); s.feeT = 0; s.feeM = 0;
  E.applyFill(s, { side: 'buy', qty: 0.1, px: 50000, t: 1 });
  E.applyFill(s, { side: 'sell', qty: 0.3, px: 51000, t: 2 });
  ok(E.netPos(s) && E.netPos(s).side === 'short' && near(E.netPos(s).qty, 0.2) && near(E.netPos(s).entry, 51000), '롱 정리 후 숏 0.2');
  ok(near(s.cash, 10100), '롱 이익 +100');
  E.applyFill(s, { side: 'buy', qty: 0.2, px: 50000, t: 3 });
  ok(!E.netPos(s) && near(s.cash, 10300), '숏 이익 +200');
}

// 5) 지정가: "뚫어야 체결"으로 고른 경우, 메이커 수수료
{
  const s = E.create(10000, 'net'); s.lev = 10; s.fillRule = 'through';
  const r = E.place(s, { kind: 'limit', side: 'buy', qty: 0.1, px: 49000 }, book(50000));
  ok(r.ok && s.orders.length === 1, '지정가 걸기');
  ok(E.frozen(s) > 0, '주문 증거금 묶임');
  E.onTrade(s, 49000, book(49000));
  ok(s.orders.length === 1, '닿기만 하면 아직 안 됨(뚫어야)');
  E.onTrade(s, 48999.9, book(48999.9));
  ok(s.orders.length === 0 && E.netPos(s) && near(E.netPos(s).entry, 49000), '뚫으면 내 가격에 체결');
  ok(near(10000 - s.cash, 0.1 * 49000 * 0.0002), '메이커 수수료');
  s.fillRule = 'touch';
  E.place(s, { kind: 'limit', side: 'sell', qty: 0.1, px: 49500, reduceOnly: true }, book(49000));
  E.onTrade(s, 49500, book(49500));
  ok(!E.netPos(s), '닿으면 체결 설정');
}

// 5-2) 기본값은 "닿으면 체결", 호가가 지정가에 닿아도 체결(체결이 없어도)
{
  const s = E.create(10000, 'net'); s.lev = 10;
  ok(s.fillRule === 'touch', '기본 체결 기준 = 닿으면 체결');
  ok(E.migrate({ v: 2, fillRule: 'through' }).fillRule === 'touch', '옛 계좌도 한 번 닿으면 체결로');
  E.applyFill(s, { side: 'buy', qty: 0.1, px: 50000, t: 1 });
  const r = E.place(s, { kind: 'limit', side: 'sell', qty: 0.1, px: 50500, reduceOnly: true }, book(50000));
  ok(r.ok && s.orders.length === 1, '지정가 매도(정리) 걸림');
  ok(E.crossBook(s, book(50400)).length === 0 && s.orders.length === 1, '호가가 아직 못 미치면 대기');
  ok(E.crossBook(s, book(50500)).length === 1 && !s.pos.long, '최우선 매수호가가 내 매도 가격에 닿으면 체결·정리');
  ok(Math.abs(s.fills[0].px - 50500) < 1e-6, '내 가격으로 체결');
  const h = E.create(10000, 'hedge'); h.lev = 10;
  E.applyFill(h, { side: 'buy', qty: 0.1, px: 50000, t: 1, posSide: 'long' });
  const r2 = E.place(h, { kind: 'limit', side: 'sell', qty: 0.1, px: 50500, reduceOnly: true, posSide: 'long' }, book(50000));
  ok(r2.ok, '양방향: 롱 정리 지정가 매도 걸림');
  E.onTrade(h, 50500, book(50000));
  ok(!h.pos.long, '양방향: 닿으면 롱 정리');
}

// 6) 지정가가 바로 체결되는 가격이면 테이커
{
  const s = E.create(10000, 'net');
  const r = E.place(s, { kind: 'limit', side: 'buy', qty: 0.4, px: 50000.15 }, book(50000));
  ok(r.ok && E.netPos(s) && near(E.netPos(s).qty, 0.4) && near(E.netPos(s).entry, 50000.1), '바로 체결 테이커');
}

// 7) 조건부 손절·TP/SL
{
  const s = E.create(10000, 'net'); s.feeT = 0;
  E.place(s, { kind: 'market', side: 'buy', qty: 0.1, tp: 52000, sl: 49000 }, book(50000));
  ok(E.netPos(s).tp === 52000 && E.netPos(s).sl === 49000, 'TP/SL 붙음');
  E.onTrade(s, 49500, book(49500));
  ok(!!E.netPos(s), '아직 손절 안 됨');
  E.onTrade(s, 48990, book(48990));
  ok(!E.netPos(s) && s.posHist[0].how === '손절(SL)', '손절 실행');
  E.place(s, { kind: 'market', side: 'sell', qty: 0.1 }, book(50000));
  E.place(s, { kind: 'trigger', side: 'buy', qty: 0.1, trigPx: 50500, reduceOnly: true }, book(50000));
  E.onTrade(s, 50600, book(50600));
  ok(!E.netPos(s), '조건부(위로 닿으면) 숏 정리');
}

// 8) 강제청산(교차: 계좌 0, 격리: 증거금만 잃음)
{
  const s = E.create(1000, 'net'); s.lev = 20; s.feeT = 0;
  E.place(s, { kind: 'market', side: 'buy', qty: 0.3, }, book(50000));
  const L = E.liqPrice(s);
  const r = E.onMark(s, L - 1, book(L - 1));
  ok(r && r.liq && !E.netPos(s), '교차 강제청산');
  ok(near(s.cash, 0), '교차 청산 후 0');
  ok(s.posHist[0].how === '강제청산', '기록');
}
{
  const s = E.create(1000, 'net'); s.lev = 10; s.mode = 'isolated'; s.feeT = 0;
  E.place(s, { kind: 'market', side: 'short', qty: 0.1 }, book(50000)); // side 'short'도 매도로
  ok(E.netPos(s) && E.netPos(s).side === 'short' && near(E.netPos(s).margin, 500.01, 1e-3), '격리 숏 증거금 ' + (E.netPos(s) && E.netPos(s).margin));
  ok(near(s.cash, 1000 - E.netPos(s).margin), '격리 증거금 분리');
  const L = E.liqPrice(s);
  ok(Math.abs(E.netPos(s).margin + E.upnl(E.netPos(s), L)) < 1e-6, '격리 청산가에서 증거금 0원');
  E.onMark(s, L + 1, book(L + 1));
  ok(!E.netPos(s) && near(s.cash, 1000 - 500, 1e-3), '격리 청산: 증거금만 잃음 ' + s.cash);
}

// 9) 펀딩비: 롱, +0.01% → 냄
{
  const s = E.create(10000, 'net'); s.feeT = 0;
  E.applyFill(s, { side: 'buy', qty: 1, px: 50000, t: 1 });
  const a = E.applyFunding(s, 0.0001, 50000, 2);
  ok(near(a, 5) && near(s.cash, 9995), '펀딩비 5 USDT 냄');
}

// 10) 레버리지 바꾸기
{
  const s = E.create(1000, 'net');
  E.place(s, { kind: 'market', side: 'buy', qty: 0.15 }, book(50000));
  ok(!E.setLeverage(s, 1, null, 50000).ok, '증거금 모자라면 레버리지 못 낮춤');
  ok(E.setLeverage(s, 20, null, 50000).ok, '레버리지 올리기');
}


// 11) 양방향: 롱·숏 동시에, 따로 정리
{
  const s = E.create(10000); s.lev = 10; s.feeT = 0; s.feeM = 0;
  ok(s.posMode === 'hedge', '기본은 양방향');
  E.place(s, { kind: 'market', side: 'buy', qty: 0.1 }, book(50000));
  E.place(s, { kind: 'market', side: 'sell', qty: 0.1 }, book(50000));
  ok(s.pos.long && s.pos.short && near(s.pos.long.qty, 0.1) && near(s.pos.short.qty, 0.1), '롱·숏 둘 다 열림');
  ok(near(E.upnlAll(s, 51000), (51000 - s.pos.long.entry) * 0.1 + (s.pos.short.entry - 51000) * 0.1), '평가손익 합');
  // 매수 감소 전용 = 숏 정리, 롱은 그대로
  const r = E.place(s, { kind: 'market', side: 'buy', qty: 0.05, reduceOnly: true }, book(49000));
  ok(r.ok && near(s.pos.short.qty, 0.05) && near(s.pos.long.qty, 0.1), '숏만 반 정리');
  // posSide로 롱 지정 정리 — 수량이 더 커도 롱만큼만
  E.place(s, { kind: 'market', side: 'sell', posSide: 'long', qty: 1 }, book(52000));
  ok(!s.pos.long && near(s.pos.short.qty, 0.05), '롱 전량 정리, 숏 남음(반대로 열리지 않음)');
  ok(E.maxQty(s, 'buy', 50000, 50000, 'short') === 0.05, '숏 정리 최대 = 숏 수량');
  ok(!E.place(s, { kind: 'market', side: 'sell', qty: 0.1, reduceOnly: true }, book(50000)).ok, '롱 없으면 롱 정리 안 됨');
}

// 12) 양방향 교차 청산가: 롱·숏을 함께 넣은 식에서 지갑 + 평가손익 = 0원
{
  const s = E.create(2000); s.lev = 20; s.feeT = 0;
  E.applyFill(s, { side: 'buy', qty: 0.4, px: 50000, t: 1 });
  E.applyFill(s, { side: 'sell', qty: 0.1, px: 50000, t: 2 });
  const L = E.liqPrice(s, s.pos.long);
  ok(L && Math.abs(s.cash + E.upnlAll(s, L)) < 1e-6, '교차 롱+숏 청산가에서 0원 ' + L);
  ok(near(E.liqPrice(s, s.pos.short), L), '교차는 롱·숏 청산가가 같음');
  const res = E.onMark(s, L - 1, book(L - 1));
  ok(res && res.liq && !s.pos.long && !s.pos.short && near(s.cash, 0), '교차 청산: 둘 다 정리, 지갑 0');
}

// 13) 양방향 격리: 한쪽만 청산
{
  const s = E.create(2000); s.lev = 10; s.mode = 'isolated'; s.feeT = 0;
  E.applyFill(s, { side: 'buy', qty: 0.1, px: 50000, t: 1 });
  E.applyFill(s, { side: 'sell', qty: 0.1, px: 50000, t: 2 });
  ok(near(s.cash, 1000), '격리 증거금 2개 분리');
  const Ll = E.liqPrice(s, s.pos.long);
  E.onMark(s, Ll - 1, book(Ll - 1));
  ok(!s.pos.long && s.pos.short && near(s.cash, 1000), '롱만 청산, 숏 증거금 그대로');
}

// 14) 충전·빼기, 처음 대비 기준
{
  const s = E.create(1000);
  ok(E.deposit(s, 500, 50000, 1).ok && near(s.cash, 1500) && E.invested(s) === 1500, '충전 500');
  ok(!E.deposit(s, -2000, 50000, 2).ok, '가능 잔고보다 많이 못 뺌');
  ok(E.deposit(s, -200, 50000, 3).ok && near(s.cash, 1300) && E.invested(s) === 1300, '빼기 200');
  ok(s.bills[0].type === '빼기' && s.bills[1].type === '충전', '자산 변동 기록');
}

// 15) 모드 바꾸기·예전 저장 옮기기
{
  const s = E.create(1000);
  E.applyFill(s, { side: 'buy', qty: 0.01, px: 50000, t: 1 });
  ok(!E.setPosMode(s, 'net').ok, '포지션 있으면 모드 못 바꿈');
  const old = { v: 1, seed: 1000, cash: 990, pos: { side: 'short', qty: 0.1, entry: 50000, lots: [] }, orders: [{ id: 'O1' }] };
  E.migrate(old);
  ok(old.v === 2 && old.posMode === 'net' && old.pos.short && old.pos.short.qty === 0.1 && !old.pos.long, '예전 저장 옮기기');
}

// 옛 기록 용어 바꾸기
{
  const m = E.migrate({ v: 2, fillV: 2, pos: { long: null, short: null }, fills: [{ act: '강제 청산' }], posHist: [{ how: '강제 청산' }], bills: [{ type: '강제 청산 손실' }] });
  ok(m.fills[0].act === '강제청산' && m.posHist[0].how === '강제청산' && m.bills[0].type === '강제청산 손실', '옛 기록 용어 → 강제청산');
}

console.log(bad ? `실패 ${bad} / ${n}` : `엔진 시험 ${n}개 모두 통과`);
process.exit(bad ? 1 : 0);
