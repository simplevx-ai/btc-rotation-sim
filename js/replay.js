// 과거 차트 재생 시계: 고른 시각부터 1분봉(OKX, 옛 시기는 바이낸스·비트스탬프 — feed.js 참고)을 받아, 봉 하나를 체결 4번(시가→저가/고가→종가)으로 풀어 흘려보낸다.
// 화면과 상관없이 '틱'만 만든다. 받는 쪽(app.js)이 엔진·차트·호가에 넣는다.
//  - 양봉은 시가→저가→고가→종가, 음봉은 시가→고가→저가→종가 순서로 움직였다고 본다(1분 안의 순서는 알 수 없어서).
//  - 마크 가격은 OKX 마크 가격 1분봉을 같은 방식으로 쓴다(없으면 체결가).
//  - 종목 여러 개(v0.6.0): 보고 있는 종목(main)과 포지션·주문이 있는 종목을 함께 받아, 같은 분의 틱을 시각 순서대로 섞어 보낸다.
//    한 종목이라도 그 분 자료를 아직 못 받았으면 받을 때까지 기다린다(교차 강제청산을 모든 종목 같은 시각 가격으로 보려고).
const Replay = (() => {
  'use strict';
  const MIN = 60e3;
  const OFF = [0, 15e3, 30e3, 59e3]; // 1분 안 체결 시각
  // 봉 하나 → 가격 4개
  const pathOf = (c) => (c.close >= c.open ? [c.open, c.low, c.high, c.close] : [c.open, c.high, c.low, c.close]);

  let st = null, timer = 0;

  function emptyState() {
    return { t: 0, speed: 60, playing: false, queue: [], h: null, lastReal: 0, main: 'BTC', D: {} };
  }
  // 종목 하나의 받은 자료. skip = 이 시각 전 틱은 엔진에 넣지 않음(중간에 더한 종목), 그 전 마지막 틱 하나만 가격 보여 주기용으로 보냄
  const newData = (from, skip) => ({ buf: [], mark: new Map(), loadingTo: Math.floor(from / MIN) * MIN, loading: false, end: false, cache: new Map(), skip: skip || 0 });

  // 1분봉 더 받기(앞으로 100개씩)
  async function loadOne(k) {
    const d = st && st.D[k];
    if (!d || d.loading || d.end || Date.now() < (d.retryAt || 0)) return;
    d.loading = true;
    const my = st;
    try {
      const from = d.loadingTo;
      if (from > Date.now() - 2 * MIN) { d.end = true; return; }
      const [cs, ms] = await Promise.all([Feed.range('1m', from, k), Feed.markRange('1m', from, k).catch(() => [])]);
      if (my !== st || st.D[k] !== d) return;
      for (const m of ms) d.mark.set(m.time, m);
      if (cs.src) d.src = cs.src;
      const fresh = cs.filter((c) => c.time >= from);
      // 받은 게 없으면 앞으로 건너뜀(그 종목 자료가 아직 시작 전이면 시작 시각까지 한 번에)
      if (!fresh.length) { d.loadingTo = Math.max(from + 100 * MIN, Math.ceil((Feed.earliest ? Feed.earliest(k) : 0) / MIN) * MIN); if (d.loadingTo > Date.now()) d.end = true; return; }
      for (const c of fresh) { d.buf.push(c); d.cache.set(c.time, c); }
      d.loadingTo = fresh[fresh.length - 1].time + MIN;
    } catch (e) {
      d.retryAt = Date.now() + 5000; // 0.1초마다 도는 loop가 바로 다시 불러 요청·알림이 쏟아지지 않게 5초 쉼
      if (my === st && st.h && st.h.onError) st.h.onError(e);
    } finally { d.loading = false; }
  }
  const load = () => Promise.all(Object.keys(st.D).map(loadOne));

  // 버퍼의 봉을 틱 큐로(종목 여러 개면 분 단위로 맞춰 섞음)
  function fillQueue() {
    const ks = Object.keys(st.D);
    while (st.queue.length < 8 * ks.length) {
      let T = Infinity;
      for (const k of ks) { const d = st.D[k]; if (d.buf.length) T = Math.min(T, d.buf[0].time); }
      if (T === Infinity) break;
      if (ks.some((k) => { const d = st.D[k]; return !d.end && !d.buf.length && d.loadingTo <= T; })) break; // 아직 그 분까지 못 받은 종목이 있음
      const add = [];
      for (const k of ks) {
        const d = st.D[k];
        if (!d.buf.length || d.buf[0].time !== T) continue;
        const c = d.buf.shift();
        const m = d.mark.get(c.time) || c;
        const lp = pathOf(c), mp = pathOf(m);
        let peek = null;
        for (let i = 0; i < 4; i++) {
          const q = { inst: k, ts: c.time + OFF[i], px: lp[i], mark: mp[i], qty: c.volume / 4, c, i };
          if (d.skip && q.ts < d.skip) { peek = q; continue; }
          add.push(q);
        }
        if (peek) add.push(Object.assign(peek, { peek: true })); // 중간에 더한 종목: 지금 가격만 바로 보이게
        if (d.skip && c.time + MIN > d.skip) d.skip = 0;
      }
      st.queue.push(...add);
      st.queue.sort((a, b) => a.ts - b.ts); // 같은 시각이면 들어온 순서 그대로(안정 정렬)
    }
  }

  // 시각 toT까지의 틱을 모두 흘려보냄. 데이터가 모자라면 받은 데까지만.
  function advanceTo(toT) {
    let n = 0;
    for (;;) {
      fillQueue();
      const q = st.queue[0];
      if (!q) break;
      if (q.ts > toT) break;
      st.queue.shift();
      if (!q.peek) st.t = Math.max(st.t, q.ts);
      st.h.onTick(q);
      if (q.i === 3 && q.inst === st.main && !q.peek) st.h.onMinute && st.h.onMinute(q.c);
      if (++n > 40000) break;
    }
    // 받은 데이터 끝까지 왔으면 시계를 거기 멈춤(다음 받기를 기다림)
    const ks = Object.keys(st.D);
    let lastQ = st.queue[0] ? st.queue[0].ts : Infinity;
    if (!st.queue[0]) for (const k of ks) { const d = st.D[k]; const v = d.buf[0] ? d.buf[0].time : (d.end ? Infinity : d.loadingTo); lastQ = Math.min(lastQ, v); }
    if (lastQ === Infinity) lastQ = toT + 1;
    st.t = Math.min(toT, Math.max(st.t, lastQ - 1));
    if (ks.some((k) => st.D[k].buf.length < 300)) load();
  }

  function loop() {
    if (!st) return;
    const now = performance.now();
    const dt = st.lastReal ? now - st.lastReal : 0;
    st.lastReal = now;
    if (st.playing) {
      advanceTo(st.t + dt * st.speed);
      if (ended()) { st.playing = false; st.h.onEnd && st.h.onEnd(); }
    } else advanceTo(st.t); // 멈춘 채로 종목을 바꿔도 지금 시각 가격이 보이게
    st.h.onClock && st.h.onClock(st.t, st);
  }
  const ended = () => !!(st && !st.queue.length && Object.values(st.D).every((d) => d.end && !d.buf.length));

  // 시작: startMs부터. handlers = {onTick(q), onMinute(c), onClock(t, st), onEnd(), onError(e)}
  // opts = {speed, main: 보고 있는 종목, insts: 함께 받을 종목들}
  async function start(startMs, handlers, opts) {
    stop();
    opts = opts || {};
    st = emptyState();
    st.h = handlers;
    st.t = startMs;
    st.main = opts.main || 'BTC';
    st.speed = opts.speed || 60;
    for (const k of new Set([st.main].concat(opts.insts || []))) st.D[k] = newData(startMs);
    // 시작 분의 이미 지난 틱은 건너뛰기 위해 먼저 받고 맞춘다
    const my = st;
    await load();
    if (!st || st !== my) return; // 받는 동안 나갔거나 다른 시각으로 다시 시작함
    while (st.queue.length || Object.values(st.D).some((d) => d.buf.length)) { fillQueue(); if (st.queue[0] && st.queue[0].ts < startMs) st.queue.shift(); else break; }
    st.lastReal = performance.now();
    timer = setInterval(loop, 100);
  }
  // 받을 종목 맞추기(보고 있는 종목을 바꾸거나 다른 종목에 포지션이 생길 때). 새로 더한 종목은 지금 시각부터
  function setInsts(main, insts) {
    if (!st) return;
    st.main = main || st.main;
    const want = new Set([st.main].concat(insts || []));
    for (const k of Object.keys(st.D)) if (!want.has(k)) { delete st.D[k]; st.queue = st.queue.filter((q) => q.inst !== k); }
    for (const k of want) if (!st.D[k]) { st.D[k] = newData(st.t, st.t); loadOne(k); }
  }
  function stop() { clearInterval(timer); timer = 0; st = null; }
  function play(on) { if (st) { st.playing = on == null ? !st.playing : !!on; st.lastReal = performance.now(); } }
  function setSpeed(x) { if (st) st.speed = x; }
  // 다음 bucketMs 경계까지 한 번에(예: 다음 15분봉)
  function stepTo(toT) { if (st) advanceTo(toT); }
  // 이미 받아 둔 1분봉 중 [a, b) 구간(차트 지금 봉 만들기용)
  function m1Cached(a, b, inst) { const d = st && st.D[inst || st.main]; if (!d) return []; const out = []; for (let t = a; t < b; t += MIN) { const c = d.cache.get(t); if (c) out.push(c); } return out; }
  // 구간의 1분봉을 받아 캐시에 넣음(재생 시작 전 부분)
  async function fetchM1(a, b, inst) {
    const k = inst || (st && st.main);
    for (let t = a; t < b;) {
      const d = st && st.D[k];
      if (!d) return;
      if (d.cache.has(t)) { t += MIN; continue; }
      const cs = await Feed.range('1m', t, k);
      if (!st || st.D[k] !== d) return;
      if (!cs.length) break;
      for (const c of cs) if (c.time < b && !d.cache.has(c.time)) d.cache.set(c.time, c);
      t = cs[cs.length - 1].time + MIN;
    }
  }

  return {
    start, stop, play, setSpeed, stepTo, setInsts, m1Cached, fetchM1, pathOf, OFF,
    get on() { return !!st; }, get t() { return st ? st.t : 0; }, get playing() { return !!(st && st.playing); }, get main() { return st ? st.main : null; },
    get insts() { return st ? Object.keys(st.D) : []; }, srcOf: (k) => (st && st.D[k] && st.D[k].src) || '',
    get speed() { return st ? st.speed : 0; }, get waiting() { return !!(st && st.playing && !st.queue.length && !ended()); }, get ended() { return ended(); },
  };
})();
