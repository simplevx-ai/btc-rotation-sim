// 실시간 시세: OKX(기본)·바이낸스 USDT 무기한 선물 공개 데이터(BTC·ETH·SOL·XRP). 키 없이 읽기만 한다.
//  - 보고 있는 종목(main): 호가·체결·봉·지수 가격까지
//  - 네 종목 모두: 시세(최근가·최우선 호가)·마크 가격·펀딩비 — 다른 종목 포지션·주문도 계속 계산하려고
// 내보내는 이벤트(모두 inst 붙음): ticker, mark, book, trade, candle, funding, index, status
const Feed = (() => {
  'use strict';
  const INST = (typeof Engine !== 'undefined' && Engine.INST) || { BTC: { ct: 0.01 }, ETH: { ct: 0.1 }, SOL: { ct: 1 }, XRP: { ct: 100 } };
  const ALL = Object.keys(INST);
  const okxId = (k) => k + '-USDT-SWAP';
  const bnId = (k) => k.toLowerCase() + 'usdt';
  const ctOf = (k) => (INST[k] || INST.BTC).ct; // OKX 1계약 = 코인 몇 개
  const fromOkx = (id) => String(id || '').split('-')[0];
  const fromBn = (sym) => String(sym || '').toUpperCase().replace(/USDT$/, '');
  const TF_MS = { '1m': 60e3, '3m': 180e3, '5m': 300e3, '15m': 900e3, '30m': 1800e3, '1h': 3600e3, '4h': 14400e3, '1d': 86400e3 };
  const OKX_BAR = { '1m': '1m', '3m': '3m', '5m': '5m', '15m': '15m', '30m': '30m', '1h': '1H', '4h': '4H', '1d': '1Dutc' };
  const L = {};
  const on = (ev, fn) => { (L[ev] = L[ev] || []).push(fn); };
  const emit = (ev, d) => { for (const fn of L[ev] || []) { try { fn(d); } catch (e) { console.error(e); } } };

  let src = 'okx', tf = '1m', main = 'BTC';
  let sockets = [], timers = [], alive = true;
  const book = { asks: new Map(), bids: new Map() };
  const state = { status: 'off' };

  function setStatus(s) { if (state.status !== s) { state.status = s; emit('status', s); } }

  async function getJSON(url) {
    const r = await fetch(url, { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }

  // 과거 봉: endMs 이전(없으면 최근) 봉을 오래된 것부터. inst 없으면 보고 있는 종목
  async function history(tfName, endMs, forceOkx, inst) {
    const k = inst || main;
    if (src === 'okx' || forceOkx) {
      const bar = OKX_BAR[tfName];
      const base = 'https://www.okx.com/api/v5/market/';
      let rows;
      if (!endMs) {
        rows = (await getJSON(base + 'candles?instId=' + okxId(k) + '&bar=' + bar + '&limit=300')).data || [];
      } else {
        rows = (await getJSON(base + 'history-candles?instId=' + okxId(k) + '&bar=' + bar + '&limit=100&after=' + endMs)).data || [];
      }
      return rows.map((r) => ({ time: +r[0], open: +r[1], high: +r[2], low: +r[3], close: +r[4], volume: +r[6], done: r[8] === '1' })).reverse();
    }
    const u = 'https://fapi.binance.com/fapi/v1/klines?symbol=' + k + 'USDT&interval=' + tfName + '&limit=' + (endMs ? 500 : 600) + (endMs ? '&endTime=' + (endMs - 1) : '');
    const rows = await getJSON(u);
    return rows.map((r) => ({ time: r[0], open: +r[1], high: +r[2], low: +r[3], close: +r[4], volume: +r[5], done: r[6] < Date.now() }));
  }

  // ---- 과거 데이터(재생·꺼져 있던 동안 따라잡기용, 항상 OKX 공개 API) ----
  const OKX = 'https://www.okx.com/api/v5/';
  const rowsToBars = (rows) => rows.map((r) => ({ time: +r[0], open: +r[1], high: +r[2], low: +r[3], close: +r[4], volume: r.length > 6 ? +r[6] : 0 })).reverse();
  // startMs부터 앞으로 봉 최대 100개(오래된 것부터). bar: '1m' 등
  async function range(tfName, startMs, inst) {
    const ms = TF_MS[tfName];
    const j = await getJSON(OKX + 'market/history-candles?instId=' + okxId(inst || main) + '&bar=' + OKX_BAR[tfName] + '&limit=100&after=' + (startMs + 100 * ms));
    return rowsToBars(j.data || []).filter((b) => b.time >= startMs);
  }
  // 마크 가격 봉(청산 계산용)
  async function markRange(tfName, startMs, inst) {
    const ms = TF_MS[tfName];
    const j = await getJSON(OKX + 'market/history-mark-price-candles?instId=' + okxId(inst || main) + '&bar=' + OKX_BAR[tfName] + '&limit=100&after=' + (startMs + 100 * ms));
    return rowsToBars(j.data || []).filter((b) => b.time >= startMs);
  }
  // 실제 펀딩비 기록 [{t, rate}] 오래된 것부터 (OKX는 최근 약 3달만 줌)
  async function fundingHist(fromMs, toMs, inst) {
    const out = [];
    let after = toMs + 1;
    for (let i = 0; i < 12; i++) {
      const j = await getJSON(OKX + 'public/funding-rate-history?instId=' + okxId(inst || main) + '&limit=100&after=' + after);
      const d = j.data || [];
      if (!d.length) break;
      for (const x of d) { const t = +x.fundingTime; if (t >= fromMs && t <= toMs) out.push({ t, rate: +(x.realizedRate || x.fundingRate) }); }
      after = +d[d.length - 1].fundingTime;
      if (after < fromMs) break;
    }
    return out.sort((a, b) => a.t - b.t);
  }

  // OKX 공개 유지증거금 단계표(교차) — 계약 수를 코인 수로 바꿔서
  async function tiers(inst) {
    const k = inst || main;
    try {
      const j = await getJSON('https://www.okx.com/api/v5/public/position-tiers?instType=SWAP&tdMode=cross&instFamily=' + k + '-USDT');
      const t = (j.data || []).map((x) => ({ maxQty: +x.maxSz * ctOf(k), mmr: +x.mmr, maxLev: +x.maxLever })).filter((x) => x.mmr > 0);
      if (t.length) t[t.length - 1].maxQty = Infinity;
      return t.length ? t : null;
    } catch (e) { return null; }
  }

  function bookOut() {
    const asks = [...book.asks.entries()].sort((a, b) => a[0] - b[0]).slice(0, 40);
    const bids = [...book.bids.entries()].sort((a, b) => b[0] - a[0]).slice(0, 40);
    emit('book', { inst: main, asks, bids });
  }
  let bookTimer = 0;
  function bookSoon() { if (!bookTimer) bookTimer = setTimeout(() => { bookTimer = 0; bookOut(); }, 100); }

  function ws(url, onOpen, onMsg, name) {
    let sock, pingT, retry = 0, closedByUs = false;
    const open = () => {
      if (!alive) return;
      sock = new WebSocket(url);
      sock._name = name;
      sock.onopen = () => { retry = 0; onOpen(sock); pingT = setInterval(() => { try { if (src === 'okx') sock.send('ping'); } catch (e) {} }, 20000); setStatus('live'); };
      sock.onmessage = (e) => { if (e.data === 'pong') return; let d; try { d = JSON.parse(e.data); } catch (x) { return; } onMsg(d, sock); };
      sock.onclose = () => {
        clearInterval(pingT);
        if (closedByUs || !alive) return;
        setStatus('reconnecting');
        const wait = Math.min(15000, 1000 * Math.pow(2, retry++));
        timers.push(setTimeout(open, wait));
      };
      sock.onerror = () => { try { sock.close(); } catch (e) {} };
    };
    open();
    const h = { send: (o) => { if (sock && sock.readyState === 1) sock.send(JSON.stringify(o)); }, close: () => { closedByUs = true; clearInterval(pingT); try { sock.close(); } catch (e) {} }, get raw() { return sock; } };
    sockets.push(h);
    return h;
  }

  let candleSock = null;

  function startOkx() {
    const m = main;
    ws('wss://ws.okx.com/ws/v5/public', (s) => {
      book.asks.clear(); book.bids.clear();
      const args = [];
      for (const k of ALL) for (const c of ['tickers', 'mark-price', 'funding-rate']) args.push({ channel: c, instId: okxId(k) });
      for (const c of ['books', 'trades']) args.push({ channel: c, instId: okxId(m) });
      args.push({ channel: 'index-tickers', instId: m + '-USDT' });
      s.send(JSON.stringify({ op: 'subscribe', args }));
    }, (msg) => {
      if (!msg.arg || !msg.data) return;
      const c = msg.arg.channel, k = fromOkx(msg.arg.instId);
      if (c === 'tickers') {
        const d = msg.data[0];
        emit('ticker', { inst: k, last: +d.last, open24h: +d.open24h, high24h: +d.high24h, low24h: +d.low24h, vol24h: +d.volCcy24h, turnover24h: +d.volCcy24h * +d.last, bid: +d.bidPx, ask: +d.askPx, ts: +d.ts });
      } else if (c === 'mark-price') emit('mark', { inst: k, mark: +msg.data[0].markPx, ts: +msg.data[0].ts });
      else if (c === 'index-tickers') emit('index', { inst: m, index: +msg.data[0].idxPx });
      else if (c === 'trades') {
        for (const d of msg.data) emit('trade', { inst: k, px: +d.px, qty: +d.sz * ctOf(k), side: d.side, ts: +d.ts });
      } else if (c === 'funding-rate') {
        const d = msg.data[0];
        emit('funding', { inst: k, rate: +d.fundingRate, next: +d.fundingTime, after: +d.nextFundingTime });
      } else if (c === 'books') {
        const d = msg.data[0], ct = ctOf(k);
        if (msg.action === 'snapshot') { book.asks.clear(); book.bids.clear(); }
        for (const [p, sz] of d.asks) { const px = +p, q = +sz * ct; if (q > 0) book.asks.set(px, q); else book.asks.delete(px); }
        for (const [p, sz] of d.bids) { const px = +p, q = +sz * ct; if (q > 0) book.bids.set(px, q); else book.bids.delete(px); }
        bookSoon();
      }
    }, 'okx-pub');
    candleSock = ws('wss://ws.okx.com/ws/v5/business', (s) => {
      s.send(JSON.stringify({ op: 'subscribe', args: [{ channel: 'candle' + OKX_BAR[tf], instId: okxId(m) }] }));
    }, (msg) => {
      if (!msg.arg || !msg.data || !msg.arg.channel.startsWith('candle')) return;
      if (msg.arg.channel !== 'candle' + OKX_BAR[tf]) return;
      for (const r of msg.data) emit('candle', { inst: m, tf, time: +r[0], open: +r[1], high: +r[2], low: +r[3], close: +r[4], volume: +r[6], done: r[8] === '1' });
    }, 'okx-biz');
  }

  function startBinance() {
    const m = main, bm = bnId(m);
    // 바이낸스는 2025년부터 실시간 주소가 나뉨: 호가는 /public, 체결·마크·봉·24시간은 /market
    ws('wss://fstream.binance.com/public/stream?streams=' + bm + '@depth20@100ms', () => {}, (msg) => {
      const d = msg.data;
      if (d && d.a) emit('book', { inst: m, asks: d.a.map((x) => [+x[0], +x[1]]), bids: d.b.map((x) => [+x[0], +x[1]]) });
    }, 'binance-public');
    const streams = [bm + '@aggTrade', bm + '@kline_' + tf];
    for (const k of ALL) streams.push(bnId(k) + '@markPrice@1s', bnId(k) + '@ticker');
    candleSock = ws('wss://fstream.binance.com/market/stream?streams=' + streams.join('/'), () => {}, (msg) => {
      const st = msg.stream || '', d = msg.data;
      if (!d) return;
      const k = fromBn(d.s);
      if (st.endsWith('@aggTrade')) emit('trade', { inst: k, px: +d.p, qty: +d.q, side: d.m ? 'sell' : 'buy', ts: d.T });
      else if (st.includes('@markPrice')) {
        emit('mark', { inst: k, mark: +d.p, ts: d.E });
        if (k === m) emit('index', { inst: k, index: +d.i });
        emit('funding', { inst: k, rate: +d.r, next: +d.T });
      } else if (st.endsWith('@ticker')) {
        emit('ticker', { inst: k, last: +d.c, open24h: +d.o, high24h: +d.h, low24h: +d.l, vol24h: +d.v, turnover24h: +d.q, ts: d.E });
      } else if (st.includes('@kline_')) {
        const kl = d.k;
        if (kl.i !== tf) return;
        emit('candle', { inst: k, tf, time: kl.t, open: +kl.o, high: +kl.h, low: +kl.l, close: +kl.c, volume: +kl.v, done: kl.x });
      }
    }, 'binance');
  }

  function stop() {
    alive = false;
    for (const s of sockets) s.close();
    for (const t of timers) clearTimeout(t);
    sockets = []; timers = []; candleSock = null;
    clearTimeout(bookTimer); bookTimer = 0;
    setStatus('off');
  }
  // 시작(종목을 바꿀 때도 다시 시작 — 0.5초쯤 다시 연결)
  function start(source, timeframe, inst) {
    stop();
    alive = true;
    src = source || src; tf = timeframe || tf; main = inst || main;
    setStatus('connecting');
    if (src === 'okx') startOkx(); else startBinance();
  }
  function setTf(newTf) {
    const old = tf; tf = newTf;
    if (!candleSock) return;
    if (src === 'okx') {
      candleSock.send({ op: 'unsubscribe', args: [{ channel: 'candle' + OKX_BAR[old], instId: okxId(main) }] });
      candleSock.send({ op: 'subscribe', args: [{ channel: 'candle' + OKX_BAR[newTf], instId: okxId(main) }] });
    } else {
      candleSock.send({ method: 'UNSUBSCRIBE', params: [bnId(main) + '@kline_' + old], id: Date.now() });
      candleSock.send({ method: 'SUBSCRIBE', params: [bnId(main) + '@kline_' + newTf], id: Date.now() + 1 });
    }
  }

  return {
    on, start, stop, setTf, history, range, markRange, fundingHist, tiers, TF_MS, ALL,
    get src() { return src; }, get tf() { return tf; }, get inst() { return main; }, set inst(k) { main = k; }, get status() { return state.status; },
  };
})();
