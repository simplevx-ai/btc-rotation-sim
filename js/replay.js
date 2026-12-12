// 과거 차트 재생 시계: 고른 시각부터 OKX 1분봉을 받아, 봉 하나를 체결 4번(시가→저가/고가→종가)으로 풀어 흘려보낸다.
// 화면과 상관없이 '틱'만 만든다. 받는 쪽(app.js)이 엔진·차트·호가에 넣는다.
//  - 양봉은 시가→저가→고가→종가, 음봉은 시가→고가→저가→종가 순서로 움직였다고 본다(1분 안의 순서는 알 수 없어서).
//  - 마크 가격은 OKX 마크 가격 1분봉을 같은 방식으로 쓴다(없으면 체결가).
const Replay = (() => {
  'use strict';
  const MIN = 60e3;
  const OFF = [0, 15e3, 30e3, 59e3]; // 1분 안 체결 시각
  // 봉 하나 → 가격 4개
  const pathOf = (c) => (c.close >= c.open ? [c.open, c.low, c.high, c.close] : [c.open, c.high, c.low, c.close]);

  let st = null, timer = 0;

  function emptyState() {
    return { t: 0, speed: 60, playing: false, buf: [], mark: new Map(), loadingTo: 0, loading: false, end: false, cache: new Map(), queue: [], h: null, lastReal: 0 };
  }

  // 1분봉 더 받기(앞으로 100개씩)
  async function load() {
    if (!st || st.loading || st.end) return;
    st.loading = true;
    const my = st;
    try {
      const from = st.loadingTo;
      if (from > Date.now() - 2 * MIN) { st.end = true; return; }
      const [cs, ms] = await Promise.all([Feed.range('1m', from), Feed.markRange('1m', from).catch(() => [])]);
      if (my !== st) return;
      for (const m of ms) st.mark.set(m.time, m);
      const fresh = cs.filter((c) => c.time >= from);
      if (!fresh.length) { st.loadingTo = from + 100 * MIN; if (st.loadingTo > Date.now()) st.end = true; return; }
      for (const c of fresh) { st.buf.push(c); st.cache.set(c.time, c); }
      st.loadingTo = fresh[fresh.length - 1].time + MIN;
    } catch (e) {
      if (st && st.h && st.h.onError) st.h.onError(e);
    } finally { if (my === st) st.loading = false; }
  }

  // 버퍼의 봉을 틱 큐로
  function fillQueue() {
    while (st.queue.length < 8 && st.buf.length) {
      const c = st.buf.shift();
      const m = st.mark.get(c.time) || c;
      const lp = pathOf(c), mp = pathOf(m);
      for (let i = 0; i < 4; i++) st.queue.push({ ts: c.time + OFF[i], px: lp[i], mark: mp[i], qty: c.volume / 4, c, i });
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
      st.t = Math.max(st.t, q.ts);
      st.h.onTick(q);
      if (q.i === 3) st.h.onMinute && st.h.onMinute(q.c);
      if (++n > 20000) break;
    }
    // 받은 데이터 끝까지 왔으면 시계를 거기 멈춤(다음 받기를 기다림)
    const lastQ = st.queue[0] ? st.queue[0].ts : (st.buf[0] ? st.buf[0].time : st.loadingTo);
    st.t = Math.min(toT, Math.max(st.t, lastQ - 1));
    if (st.buf.length < 300) load();
  }

  function loop() {
    if (!st) return;
    const now = performance.now();
    const dt = st.lastReal ? now - st.lastReal : 0;
    st.lastReal = now;
    if (st.playing) {
      advanceTo(st.t + dt * st.speed);
      if (st.end && !st.buf.length && !st.queue.length) { st.playing = false; st.h.onEnd && st.h.onEnd(); }
    }
    st.h.onClock && st.h.onClock(st.t, st);
  }

  // 시작: startMs부터. handlers = {onTick(q), onMinute(c), onClock(t, st), onEnd(), onError(e)}
  async function start(startMs, handlers, opts) {
    stop();
    st = emptyState();
    st.h = handlers;
    st.t = startMs;
    st.loadingTo = Math.floor(startMs / MIN) * MIN;
    st.speed = (opts && opts.speed) || 60;
    // 시작 분의 이미 지난 틱은 건너뛰기 위해 먼저 받고 맞춘다
    await load();
    if (!st) return;
    while (st.queue.length || st.buf.length) { fillQueue(); if (st.queue[0] && st.queue[0].ts < startMs) st.queue.shift(); else break; }
    st.lastReal = performance.now();
    timer = setInterval(loop, 100);
  }
  function stop() { clearInterval(timer); timer = 0; st = null; }
  function play(on) { if (st) { st.playing = on == null ? !st.playing : !!on; st.lastReal = performance.now(); } }
  function setSpeed(x) { if (st) st.speed = x; }
  // 다음 bucketMs 경계까지 한 번에(예: 다음 15분봉)
  function stepTo(toT) { if (st) advanceTo(toT); }
  // 이미 받아 둔 1분봉 중 [a, b) 구간(차트 지금 봉 만들기용)
  function m1Cached(a, b) { if (!st) return []; const out = []; for (let t = a; t < b; t += MIN) { const c = st.cache.get(t); if (c) out.push(c); } return out; }
  // 구간의 1분봉을 받아 캐시에 넣음(재생 시작 전 부분)
  async function fetchM1(a, b) {
    if (!st) return;
    for (let t = a; t < b;) {
      if (st.cache.has(t)) { t += MIN; continue; }
      const cs = await Feed.range('1m', t);
      if (!st) return;
      if (!cs.length) break;
      for (const c of cs) if (c.time < b && !st.cache.has(c.time)) st.cache.set(c.time, c);
      t = cs[cs.length - 1].time + MIN;
    }
  }

  return {
    start, stop, play, setSpeed, stepTo, m1Cached, fetchM1, pathOf, OFF,
    get on() { return !!st; }, get t() { return st ? st.t : 0; }, get playing() { return !!(st && st.playing); },
    get speed() { return st ? st.speed : 0; }, get waiting() { return !!(st && st.playing && !st.queue.length && !st.buf.length && !st.end); }, get ended() { return !!(st && st.end && !st.buf.length && !st.queue.length); },
  };
})();
