// 실시간 시세: OKX(기본)·바이낸스 BTCUSDT 무기한 선물 공개 데이터. 키 없이 읽기만 한다.
// 내보내는 이벤트: ticker, mark, book, trade, candle, funding, status
const Feed = (() => {
  'use strict';
  const CT = 0.01; // OKX BTC-USDT-SWAP 1계약 = 0.01 BTC
  const TF_MS = { '1m': 60e3, '3m': 180e3, '5m': 300e3, '15m': 900e3, '30m': 1800e3, '1h': 3600e3, '4h': 14400e3, '1d': 86400e3 };
  const OKX_BAR = { '1m': '1m', '3m': '3m', '5m': '5m', '15m': '15m', '30m': '30m', '1h': '1H', '4h': '4H', '1d': '1Dutc' };
  const L = {};
  const on = (ev, fn) => { (L[ev] = L[ev] || []).push(fn); };
  const emit = (ev, d) => { for (const fn of L[ev] || []) { try { fn(d); } catch (e) { console.error(e); } } };

  let src = 'okx', tf = '1m';
  let sockets = [], timers = [], alive = true;
  const book = { asks: new Map(), bids: new Map() };
  const state = { status: 'off' };

  function setStatus(s) { if (state.status !== s) { state.status = s; emit('status', s); } }

  async function getJSON(url) {
    const r = await fetch(url, { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }

  // 과거 봉: endMs 이전(없으면 최근) 봉을 오래된 것부터
  async function history(tfName, endMs, forceOkx) {
    if (src === 'okx' || forceOkx) {
      const bar = OKX_BAR[tfName];
      const base = 'https://www.okx.com/api/v5/market/';
      let rows;
      if (!endMs) {
        rows = (await getJSON(base + 'candles?instId=BTC-USDT-SWAP&bar=' + bar + '&limit=300')).data || [];
      } else {
        rows = (await getJSON(base + 'history-candles?instId=BTC-USDT-SWAP&bar=' + bar + '&limit=100&after=' + endMs)).data || [];
      }
      return rows.map((r) => ({ time: +r[0], open: +r[1], high: +r[2], low: +r[3], close: +r[4], volume: +r[6], done: r[8] === '1' })).reverse();
    }
    const u = 'https://fapi.binance.com/fapi/v1/klines?symbol=BTCUSDT&interval=' + tfName + '&limit=' + (endMs ? 500 : 600) + (endMs ? '&endTime=' + (endMs - 1) : '');
    const rows = await getJSON(u);
    return rows.map((r) => ({ time: r[0], open: +r[1], high: +r[2], low: +r[3], close: +r[4], volume: +r[5], done: r[6] < Date.now() }));
  }

  // ---- 과거 데이터(재생·꺼져 있던 동안 따라잡기용, 항상 OKX 공개 API) ----
  const OKX = 'https://www.okx.com/api/v5/';
  const rowsToBars = (rows) => rows.map((r) => ({ time: +r[0], open: +r[1], high: +r[2], low: +r[3], close: +r[4], volume: r.length > 6 ? +r[6] : 0 })).reverse();
  // startMs부터 앞으로 봉 최대 100개(오래된 것부터). bar: '1m' 등
  async function range(tfName, startMs) {
    const ms = TF_MS[tfName];
    const j = await getJSON(OKX + 'market/history-candles?instId=BTC-USDT-SWAP&bar=' + OKX_BAR[tfName] + '&limit=100&after=' + (startMs + 100 * ms));
    return rowsToBars(j.data || []).filter((b) => b.time >= startMs);
  }
  // 마크 가격 봉(청산 계산용)
  async function markRange(tfName, startMs) {
    const ms = TF_MS[tfName];
    const j = await getJSON(OKX + 'market/history-mark-price-candles?instId=BTC-USDT-SWAP&bar=' + OKX_BAR[tfName] + '&limit=100&after=' + (startMs + 100 * ms));
    return rowsToBars(j.data || []).filter((b) => b.time >= startMs);
  }
  // 실제 펀딩비 기록 [{t, rate}] 오래된 것부터 (OKX는 최근 약 3달만 줌)
  async function fundingHist(fromMs, toMs) {
    const out = [];
    let after = toMs + 1;
    for (let i = 0; i < 12; i++) {
      const j = await getJSON(OKX + 'public/funding-rate-history?instId=BTC-USDT-SWAP&limit=100&after=' + after);
      const d = j.data || [];
      if (!d.length) break;
      for (const x of d) { const t = +x.fundingTime; if (t >= fromMs && t <= toMs) out.push({ t, rate: +(x.realizedRate || x.fundingRate) }); }
      after = +d[d.length - 1].fundingTime;
      if (after < fromMs) break;
    }
    return out.sort((a, b) => a.t - b.t);
  }

  async function tiers() {
    if (src !== 'okx') return null;
    try {
      const j = await getJSON('https://www.okx.com/api/v5/public/position-tiers?instType=SWAP&tdMode=cross&instFamily=BTC-USDT');
      const t = (j.data || []).map((x) => ({ maxQty: +x.maxSz * CT, mmr: +x.mmr, maxLev: +x.maxLever })).filter((x) => x.mmr > 0);
      if (t.length) t[t.length - 1].maxQty = Infinity;
      return t.length ? t : null;
    } catch (e) { return null; }
  }

  function bookOut() {
    const asks = [...book.asks.entries()].sort((a, b) => a[0] - b[0]).slice(0, 40);
    const bids = [...book.bids.entries()].sort((a, b) => b[0] - a[0]).slice(0, 40);
    emit('book', { asks, bids });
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
    ws('wss://ws.okx.com/ws/v5/public', (s) => {
      book.asks.clear(); book.bids.clear();
      s.send(JSON.stringify({ op: 'subscribe', args: ['tickers', 'mark-price', 'books', 'trades', 'funding-rate'].map((c) => ({ channel: c, instId: 'BTC-USDT-SWAP' })).concat([{ channel: 'index-tickers', instId: 'BTC-USDT' }]) }));
    }, (m) => {
      if (!m.arg || !m.data) return;
      const c = m.arg.channel;
      if (c === 'tickers') {
        const d = m.data[0];
        emit('ticker', { last: +d.last, open24h: +d.open24h, high24h: +d.high24h, low24h: +d.low24h, vol24h: +d.volCcy24h, turnover24h: +d.volCcy24h * +d.last, bid: +d.bidPx, ask: +d.askPx, ts: +d.ts });
      } else if (c === 'mark-price') emit('mark', { mark: +m.data[0].markPx, ts: +m.data[0].ts });
      else if (c === 'index-tickers') emit('index', { index: +m.data[0].idxPx });
      else if (c === 'trades') {
        for (const d of m.data) emit('trade', { px: +d.px, qty: +d.sz * CT, side: d.side, ts: +d.ts });
      } else if (c === 'funding-rate') {
        const d = m.data[0];
        emit('funding', { rate: +d.fundingRate, next: +d.fundingTime, after: +d.nextFundingTime });
      } else if (c === 'books') {
        const d = m.data[0];
        if (m.action === 'snapshot') { book.asks.clear(); book.bids.clear(); }
        for (const [p, sz] of d.asks) { const px = +p, q = +sz * CT; if (q > 0) book.asks.set(px, q); else book.asks.delete(px); }
        for (const [p, sz] of d.bids) { const px = +p, q = +sz * CT; if (q > 0) book.bids.set(px, q); else book.bids.delete(px); }
        bookSoon();
      }
    }, 'okx-pub');
    candleSock = ws('wss://ws.okx.com/ws/v5/business', (s) => {
      s.send(JSON.stringify({ op: 'subscribe', args: [{ channel: 'candle' + OKX_BAR[tf], instId: 'BTC-USDT-SWAP' }] }));
    }, (m) => {
      if (!m.arg || !m.data || !m.arg.channel.startsWith('candle')) return;
      if (m.arg.channel !== 'candle' + OKX_BAR[tf]) return;
      for (const r of m.data) emit('candle', { tf, time: +r[0], open: +r[1], high: +r[2], low: +r[3], close: +r[4], volume: +r[6], done: r[8] === '1' });
    }, 'okx-biz');
  }

  function startBinance() {
    // 바이낸스는 2025년부터 실시간 주소가 나뉨: 호가는 /public, 체결·마크·봉·24시간은 /market
    ws('wss://fstream.binance.com/public/stream?streams=btcusdt@depth20@100ms', () => {}, (m) => {
      const d = m.data;
      if (d && d.a) emit('book', { asks: d.a.map((x) => [+x[0], +x[1]]), bids: d.b.map((x) => [+x[0], +x[1]]) });
    }, 'binance-public');
    const streams = ['btcusdt@aggTrade', 'btcusdt@markPrice@1s', 'btcusdt@ticker', 'btcusdt@kline_' + tf];
    candleSock = ws('wss://fstream.binance.com/market/stream?streams=' + streams.join('/'), () => {}, (m) => {
      const st = m.stream || '', d = m.data;
      if (!d) return;
      if (st.endsWith('@aggTrade')) emit('trade', { px: +d.p, qty: +d.q, side: d.m ? 'sell' : 'buy', ts: d.T });
      else if (st.includes('@markPrice')) {
        emit('mark', { mark: +d.p, ts: d.E }); emit('index', { index: +d.i });
        emit('funding', { rate: +d.r, next: +d.T });
      } else if (st.endsWith('@ticker')) {
        emit('ticker', { last: +d.c, open24h: +d.o, high24h: +d.h, low24h: +d.l, vol24h: +d.v, turnover24h: +d.q, ts: d.E });
      } else if (st.includes('@kline_')) {
        const k = d.k;
        if (k.i !== tf) return;
        emit('candle', { tf, time: k.t, open: +k.o, high: +k.h, low: +k.l, close: +k.c, volume: +k.v, done: k.x });
      }
    }, 'binance');
  }

  function stop() {
    alive = false;
    for (const s of sockets) s.close();
    for (const t of timers) clearTimeout(t);
    sockets = []; timers = []; candleSock = null;
    setStatus('off');
  }
  function start(source, timeframe) {
    stop();
    alive = true;
    src = source || src; tf = timeframe || tf;
    setStatus('connecting');
    if (src === 'okx') startOkx(); else startBinance();
  }
  function setTf(newTf) {
    const old = tf; tf = newTf;
    if (!candleSock) return;
    if (src === 'okx') {
      candleSock.send({ op: 'unsubscribe', args: [{ channel: 'candle' + OKX_BAR[old], instId: 'BTC-USDT-SWAP' }] });
      candleSock.send({ op: 'subscribe', args: [{ channel: 'candle' + OKX_BAR[newTf], instId: 'BTC-USDT-SWAP' }] });
    } else {
      candleSock.send({ method: 'UNSUBSCRIBE', params: ['btcusdt@kline_' + old], id: Date.now() });
      candleSock.send({ method: 'SUBSCRIBE', params: ['btcusdt@kline_' + newTf], id: Date.now() + 1 });
    }
  }

  return { on, start, stop, setTf, history, range, markRange, fundingHist, tiers, TF_MS, get src() { return src; }, get tf() { return tf; }, get status() { return state.status; } };
})();
