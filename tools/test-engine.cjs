// 모의 선물 엔진 시험: node tools/test-engine.cjs
const E = require('../js/engine.js');
let n = 0, bad = 0;
const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
function ok(c, msg) { n++; if (!c) { bad++; console.log('실패:', msg); } }
const book = (mid) => ({ asks: [[mid + 0.1, 0.5], [mid + 0.2, 1], [mid + 1, 5]], bids: [[mid, 0.5], [mid - 0.1, 1], [mid - 1, 5]], last: mid, mark: mid, t: 1 });

// 1) 시장가 롱 진입: 호가를 먹으며 평균가
{
  const s = E.create(10000); s.lev = 10;
  const r = E.place(s, { kind: 'market', side: 'buy', qty: 1 }, book(50000));
  ok(r.ok, '시장가 진입');
  ok(near(s.pos.entry, (0.5 * 50000.1 + 0.5 * 50000.2) / 1), '평균 체결가 ' + s.pos.entry);
  ok(near(s.cash, 10000 - 1 * s.pos.entry * 0.0005), '수수료 차감(교차)');
  ok(near(E.upnl(s.pos, 51000), 51000 - s.pos.entry), '평가손익');
  // 교차 청산가: (E q - cash)/(q(1-mmr))
  const L = E.liqPrice(s);
  ok(near(L, (s.pos.entry - s.cash) / (1 - 0.004)), '교차 청산가 ' + L);
  // 청산가에서 증거금률 = 100%
  ok(near(E.marginRatio(s, L), 1, 1e-9), '청산가에서 증거금률 100%');
}

// 2) 증거금 부족
{
  const s = E.create(1000); s.lev = 10;
  const r = E.place(s, { kind: 'market', side: 'buy', qty: 1 }, book(50000));
  ok(!r.ok, '증거금 부족 막기');
  const mx = E.maxQty(s, 'buy', 50000, 50000);
  ok(mx > 0.19 && mx < 0.2, '최대 수량 ' + mx);
}

// 3) 순환매: 진입 → 추매 → 추가분만 정리 → 본전 가격
{
  const s = E.create(10000); s.lev = 10; s.feeT = 0; s.feeM = 0;
  E.applyFill(s, { side: 'buy', qty: 0.1, px: 50000, t: 1 });
  E.applyFill(s, { side: 'buy', qty: 0.1, px: 48000, t: 2 });
  ok(near(s.pos.entry, 49000), '평단 49000');
  ok(s.pos.lots.length === 2, '차수 2');
  E.applyFill(s, { side: 'sell', qty: 0.1, px: 49500, t: 3 }); // 추매분 정리
  ok(near(s.pos.realized, 50), '실현 +50 (평단 기준)');
  ok(s.pos.lots.length === 1 && s.pos.lots[0].px === 50000, '마지막 차수부터 줄임(LIFO)');
  ok(near(E.roundBreakEven(s), 49000 - 50 / 0.1), '본전(판) = 48500');
  ok(near(E.breakEven(s), 49000), '수수료 0이면 손익분기 = 진입가');
  E.applyFill(s, { side: 'sell', qty: 0.1, px: 48500, t: 4 });
  ok(!s.pos && s.posHist.length === 1 && near(s.posHist[0].net, 0), '본전에서 전량 정리 = 0');
}

// 4) 반대 주문이 더 크면 정리 후 반대로 열기
{
  const s = E.create(10000); s.feeT = 0; s.feeM = 0;
  E.applyFill(s, { side: 'buy', qty: 0.1, px: 50000, t: 1 });
  E.applyFill(s, { side: 'sell', qty: 0.3, px: 51000, t: 2 });
  ok(s.pos && s.pos.side === 'short' && near(s.pos.qty, 0.2) && near(s.pos.entry, 51000), '롱 정리 후 숏 0.2');
  ok(near(s.cash, 10100), '롱 이익 +100');
  E.applyFill(s, { side: 'buy', qty: 0.2, px: 50000, t: 3 });
  ok(!s.pos && near(s.cash, 10300), '숏 이익 +200');
}

// 5) 지정가: 뚫어야 체결, 메이커 수수료
{
  const s = E.create(10000); s.lev = 10;
  const r = E.place(s, { kind: 'limit', side: 'buy', qty: 0.1, px: 49000 }, book(50000));
  ok(r.ok && s.orders.length === 1, '지정가 걸기');
  ok(E.frozen(s) > 0, '주문 증거금 묶임');
  E.onTrade(s, 49000, book(49000));
  ok(s.orders.length === 1, '닿기만 하면 아직 안 됨(뚫어야)');
  E.onTrade(s, 48999.9, book(48999.9));
  ok(s.orders.length === 0 && s.pos && near(s.pos.entry, 49000), '뚫으면 내 가격에 체결');
  ok(near(10000 - s.cash, 0.1 * 49000 * 0.0002), '메이커 수수료');
  s.fillRule = 'touch';
  E.place(s, { kind: 'limit', side: 'sell', qty: 0.1, px: 49500, reduceOnly: true }, book(49000));
  E.onTrade(s, 49500, book(49500));
  ok(!s.pos, '닿으면 체결 설정');
}

// 6) 지정가가 바로 체결되는 가격이면 테이커
{
  const s = E.create(10000);
  const r = E.place(s, { kind: 'limit', side: 'buy', qty: 0.4, px: 50000.15 }, book(50000));
  ok(r.ok && s.pos && near(s.pos.qty, 0.4) && near(s.pos.entry, 50000.1), '바로 체결 테이커');
}

// 7) 조건부 손절·TP/SL
{
  const s = E.create(10000); s.feeT = 0;
  E.place(s, { kind: 'market', side: 'buy', qty: 0.1, tp: 52000, sl: 49000 }, book(50000));
  ok(s.pos.tp === 52000 && s.pos.sl === 49000, 'TP/SL 붙음');
  E.onTrade(s, 49500, book(49500));
  ok(!!s.pos, '아직 손절 안 됨');
  E.onTrade(s, 48990, book(48990));
  ok(!s.pos && s.posHist[0].how === '손절(SL)', '손절 실행');
  E.place(s, { kind: 'market', side: 'sell', qty: 0.1 }, book(50000));
  E.place(s, { kind: 'trigger', side: 'buy', qty: 0.1, trigPx: 50500, reduceOnly: true }, book(50000));
  E.onTrade(s, 50600, book(50600));
  ok(!s.pos, '조건부(위로 닿으면) 숏 정리');
}

// 8) 강제 청산(교차: 계좌 0, 격리: 증거금만 잃음)
{
  const s = E.create(1000); s.lev = 20; s.feeT = 0;
  E.place(s, { kind: 'market', side: 'buy', qty: 0.3, }, book(50000));
  const L = E.liqPrice(s);
  const r = E.onMark(s, L - 1, book(L - 1));
  ok(r && r.liq && !s.pos, '교차 강제 청산');
  ok(near(s.cash, 0), '교차 청산 후 0');
  ok(s.posHist[0].how === '강제 청산', '기록');
}
{
  const s = E.create(1000); s.lev = 10; s.mode = 'isolated'; s.feeT = 0;
  E.place(s, { kind: 'market', side: 'short', qty: 0.1 }, book(50000)); // side 'short'도 매도로
  ok(s.pos && s.pos.side === 'short' && near(s.pos.margin, 500.01, 1e-3), '격리 숏 증거금 ' + (s.pos && s.pos.margin));
  ok(near(s.cash, 1000 - s.pos.margin), '격리 증거금 분리');
  const L = E.liqPrice(s);
  ok(near(E.marginRatio(s, L), 1, 1e-9), '격리 청산가에서 100%');
  E.onMark(s, L + 1, book(L + 1));
  ok(!s.pos && near(s.cash, 1000 - 500, 1e-3), '격리 청산: 증거금만 잃음 ' + s.cash);
}

// 9) 펀딩비: 롱, +0.01% → 냄
{
  const s = E.create(10000); s.feeT = 0;
  E.applyFill(s, { side: 'buy', qty: 1, px: 50000, t: 1 });
  const a = E.applyFunding(s, 0.0001, 50000, 2);
  ok(near(a, 5) && near(s.cash, 9995), '펀딩비 5 USDT 냄');
}

// 10) 레버리지 바꾸기
{
  const s = E.create(1000);
  E.place(s, { kind: 'market', side: 'buy', qty: 0.15 }, book(50000));
  ok(!E.setLeverage(s, 1, null, 50000).ok, '증거금 모자라면 레버리지 못 낮춤');
  ok(E.setLeverage(s, 20, null, 50000).ok, '레버리지 올리기');
}

console.log(bad ? `실패 ${bad} / ${n}` : `엔진 시험 ${n}개 모두 통과`);
process.exit(bad ? 1 : 0);
