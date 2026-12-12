// 화면 연결: 시세 → 차트·호가·엔진, 주문 패널, 계좌, 아래 표, 설정
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const KEY = 'btcsim-v1';
  const CT = 0.01;

  // ---------- 저장 ----------
  let S, P; // S = 엔진 계좌, P = 화면 설정
  const defP = { src: 'okx', tf: '15m', unit: 'BTC', kind: 'limit', oc: 'open', ma: true, lines: true, clickPx: true, color: 'okx', confirm: false, sound: true, grp: '0.1', lastFunding: 0 };
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (raw && raw.S && (raw.S.v === 1 || raw.S.v === 2)) { S = Engine.migrate(raw.S); P = Object.assign({}, defP, raw.P); }
  } catch (e) { /* 새로 시작 */ }
  if (!S) { S = Engine.create(10000, 'hedge'); P = Object.assign({}, defP); }
  const PS = () => Engine.list(S); // 지금 포지션들(롱·숏)
  const sideName = (d) => (d === 'long' ? '롱' : '숏');
  let dirty = false;
  const save = () => { dirty = true; };
  setInterval(() => { if (dirty) { dirty = false; try { localStorage.setItem(KEY, JSON.stringify({ S, P })); } catch (e) {} } }, 1500);
  document.addEventListener('visibilitychange', () => { if (document.hidden) { try { localStorage.setItem(KEY, JSON.stringify({ S, P })); } catch (e) {} } });

  // ---------- 숫자 모양 ----------
  const fp = (x) => (x == null || !isFinite(x)) ? '-' : x.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const fu = (x, d = 2) => (x == null || !isFinite(x)) ? '-' : x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  const fq = (x) => (x == null || !isFinite(x)) ? '-' : x.toFixed(4);
  const fs = (x, d = 2) => (x == null || !isFinite(x)) ? '-' : (x > 0 ? '+' : '') + fu(x, d);
  const big = (x) => !isFinite(x) ? '-' : x >= 1e9 ? (x / 1e9).toFixed(2) + 'B' : x >= 1e6 ? (x / 1e6).toFixed(2) + 'M' : x >= 1e3 ? (x / 1e3).toFixed(2) + 'K' : x.toFixed(2);
  const pctTxt = (r) => (r * 100).toLocaleString('en-US', { maximumFractionDigits: r >= 10 ? 0 : 2 }) + '%';
  const cls = (x) => x > 0 ? 'up' : x < 0 ? 'down' : '';
  const p2 = (n) => String(n).padStart(2, '0');
  const tm = (t) => { const d = new Date(t); return p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds()); };
  const dtm = (t) => { const d = new Date(t); return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + tm(t); };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const parse = (v) => { const x = parseFloat(String(v).replace(/,/g, '')); return isFinite(x) ? x : NaN; };

  // ---------- 시장 상태 ----------
  const M = { last: 0, prevLast: 0, mark: 0, index: 0, asks: [], bids: [], tick: null, fund: null, trades: [] };
  const mkt = () => ({ asks: M.asks, bids: M.bids, last: M.last, mark: M.mark || M.last, t: Date.now() });

  // ---------- 알림 ----------
  let actx;
  function beep(up) {
    if (!P.sound) return;
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      const o = actx.createOscillator(), g = actx.createGain();
      o.frequency.value = up ? 880 : 520; g.gain.value = 0.06;
      o.connect(g); g.connect(actx.destination); o.start(); o.stop(actx.currentTime + 0.09);
    } catch (e) {}
  }
  function toast(title, msg, kind) {
    const el = document.createElement('div');
    el.className = 'toast ' + (kind || '');
    el.innerHTML = '<b>' + esc(title) + '</b>' + (msg ? '<span class="mut">' + esc(msg) + '</span>' : '');
    $('toasts').prepend(el);
    setTimeout(() => el.remove(), kind === 'bad' ? 6000 : 3500);
    while ($('toasts').children.length > 4) $('toasts').lastChild.remove();
  }

  // 체결이 새로 생기면 알림
  let seenFills = S.fills.length ? S.fills[0].t + ':' + S.fills.length : '';
  function announceFills(before) {
    const added = S.fills.length - before;
    if (added <= 0) return;
    for (const f of S.fills.slice(0, Math.min(added, 3)).reverse()) {
      const L = f.side === 'buy';
      toast((f.act || '체결') + ' · ' + (L ? '매수' : '매도'), fq(f.qty) + ' BTC @ ' + fp(f.px) + (f.pnl ? ' · 손익 ' + fs(f.pnl) : '') + (f.maker ? ' · 메이커' : ' · 테이커'), f.act === '강제 청산' ? 'bad' : 'ok');
      beep(L);
    }
    seenFills = S.fills[0].t + ':' + S.fills.length;
    void seenFills;
  }

  // ---------- 차트 ----------
  const COLORS = { okx: { up: '#25a750', down: '#ca3f64' }, kr: { up: '#f6465d', down: '#3b82f6' } };
  document.body.className = P.color === 'kr' ? 'c-kr' : 'c-okx';
  if (!window.LightweightCharts) {
    $('chart').innerHTML = '<div class="empty">차트 프로그램을 받지 못했어요. 인터넷 연결을 확인하고 새로 고침 해 주세요.</div>';
  }
  const hasChart = !!window.LightweightCharts;
  if (hasChart) Chart.init($('chart'), { colors: COLORS[P.color] || COLORS.okx });

  let loadSeq = 0;
  async function loadChart() {
    const my = ++loadSeq;
    if (!hasChart) return;
    $('legend').textContent = '차트 불러오는 중…';
    try {
      const bars = await Feed.history(P.tf);
      if (my !== loadSeq) return;
      Chart.setBars(bars, Feed.TF_MS[P.tf], (oldest) => Feed.history(P.tf, oldest));
      Chart.setMA(P.ma);
      drawLines(); Chart.setFills(S.fills);
      legend(Chart.lastBar(), Chart.maAt(Chart.barsCount - 1));
    } catch (e) {
      $('legend').textContent = '차트를 받지 못했어요(' + e.message + '). 잠시 뒤 다시 시도합니다.';
      setTimeout(() => { if (my === loadSeq) loadChart(); }, 5000);
    }
  }
  function legend(b, mas) {
    if (!b) return;
    const ch = b.close - b.open, pc = ch / b.open * 100;
    let h = '<b>BTCUSDT · ' + tfName(P.tf) + '</b>시 <span class="' + cls(ch) + '">' + fp(b.open) + '</span> 고 <span class="' + cls(ch) + '">' + fp(b.high) + '</span> 저 <span class="' + cls(ch) + '">' + fp(b.low) + '</span> 종 <span class="' + cls(ch) + '">' + fp(b.close) + '</span> <span class="' + cls(ch) + '">' + fs(ch, 1) + ' (' + fs(pc) + '%)</span> 량 ' + big(b.volume);
    if (P.ma && mas) h += '  ' + mas.filter(Boolean).map((m) => '<span style="color:' + m.c + '">MA' + m.n + ' ' + fp(m.v) + '</span>').join(' ');
    $('legend').innerHTML = h;
  }
  const tfName = (t) => ({ '1m': '1분', '3m': '3분', '5m': '5분', '15m': '15분', '30m': '30분', '1h': '1시간', '4h': '4시간', '1d': '일봉' }[t]);
  if (hasChart) {
    let hoverOn = false;
    Chart.onHover((b, mas) => { hoverOn = true; legend(b, mas); });
    Chart.onClickPrice((px) => {
      if (!P.clickPx || P.oc === 'close' && P.kind === 'market') return;
      if (P.kind === 'limit') { bbo = false; syncBbo(); $('inPx').value = px.toFixed(1); toast('가격 넣음', fp(px) + ' USDT', ''); }
      else if (P.kind === 'trigger') { $('inTrig').value = px.toFixed(1); toast('조건 가격 넣음', fp(px) + ' USDT', ''); }
      updateOrderInfo();
    });
    void hoverOn;
  }

  function drawLines() {
    if (!hasChart) return;
    if (!P.lines) { Chart.setLines([]); return; }
    const c = COLORS[P.color] || COLORS.okx;
    const ls = [];
    const many = PS().length > 1;
    const lqDone = new Set();
    for (const p of PS()) {
      const nm = many ? sideName(p.side) + ' ' : '';
      ls.push({ price: p.entry, color: p.side === 'long' ? c.up : c.down, title: sideName(p.side) + ' ' + fq(p.qty), style: 0 });
      const lq = Engine.liqPrice(S, p);
      if (lq && !lqDone.has(Math.round(lq * 10))) { lqDone.add(Math.round(lq * 10)); ls.push({ price: lq, color: '#f0a33a', title: (p.mode === 'cross' ? '' : nm) + '청산가' }); }
      const rb = Engine.roundBreakEven(S, p); if (rb && p.adds + p.reduces > 1) ls.push({ price: rb, color: '#9aa4b2', title: nm + '본전(판)' });
      if (p.tp) ls.push({ price: p.tp, color: c.up, title: nm + 'TP' });
      if (p.sl) ls.push({ price: p.sl, color: c.down, title: nm + 'SL' });
    }
    for (const o of S.orders) {
      const px = o.kind === 'limit' ? o.px : o.trigPx;
      ls.push({ price: px, color: o.side === 'buy' ? c.up : c.down, title: (o.kind === 'limit' ? '지정 ' : '조건 ') + ordName(o) + ' ' + fq(o.qty - o.filled), style: 2 });
    }
    Chart.setLines(ls);
  }

  // ---------- 시세 받기 ----------
  Feed.on('status', (s) => { $('hDot').className = 'dot ' + s; $('hDot').title = { live: '실시간 연결됨', reconnecting: '다시 연결 중', connecting: '연결 중', off: '끊김' }[s] || s; });
  Feed.on('ticker', (d) => { M.tick = d; if (!M.last) setLast(d.last); });
  Feed.on('index', (d) => { M.index = d.index; });
  Feed.on('funding', (d) => { M.fund = d; });
  Feed.on('book', (d) => { M.asks = d.asks; M.bids = d.bids; dirtyBook = true; });
  Feed.on('candle', (b) => { if (b.tf === P.tf && hasChart) Chart.update(b); });
  Feed.on('trade', (d) => {
    setLast(d.px);
    M.trades.unshift(d); if (M.trades.length > 60) M.trades.length = 60;
    dirtyTrades = true;
    if (hasChart) Chart.tick(d.px, d.qty, d.ts);
    if (S.orders.length || PS().some((p) => p.tp || p.sl)) {
      const before = S.fills.length;
      const done = Engine.onTrade(S, d.px, mkt());
      if (done.length) { announceFills(before); afterChange(); }
    }
  });
  Feed.on('mark', (d) => {
    M.mark = d.mark;
    const before = S.fills.length;
    const r = Engine.onMark(S, d.mark, mkt());
    if (S.fills.length !== before) {
      announceFills(before);
      if (r && r.liq) toast('강제 청산되었습니다', '유지증거금률이 100% 아래로 내려갔어요. 포지션 기록에서 확인하세요.', 'bad');
      afterChange();
    }
    dirtyAcct = true;
  });
  function setLast(px) {
    const first = !M.last;
    M.prevLast = M.last || px; M.last = px; dirtyHead = true;
    if (first) { // 첫 가격이 오면 비어 있는 가격 칸 채우기
      if (P.kind === 'limit' && !bbo && !$('inPx').value) $('inPx').value = px.toFixed(1);
      if (P.kind === 'trigger' && !$('inTrig').value) $('inTrig').value = px.toFixed(1);
      if ($('qcPx') && !$('qcPx').value) $('qcPx').value = px.toFixed(1);
    }
  }

  function afterChange() { save(); drawLines(); if (hasChart) Chart.setFills(S.fills); dirtyAcct = true; dirtyTable = true; posKey = ''; }

  // ---------- 그리기(한 화면에 몰아서) ----------
  let dirtyHead = true, dirtyBook = true, dirtyTrades = true, dirtyAcct = true, dirtyTable = true;
  let lastDraw = 0;
  function frame(ts) {
    if (ts - lastDraw > 120) {
      lastDraw = ts;
      if (dirtyHead) { dirtyHead = false; drawHead(); }
      if (dirtyBook) { dirtyBook = false; drawBook(); }
      if (dirtyTrades && !$('tradesView').classList.contains('hide')) { dirtyTrades = false; drawTrades(); }
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  setInterval(() => { drawAcct(); drawTable(); drawHead(true); countdown(); fundingTick(); }, 400);

  let lastDir = 0;
  function drawHead(slow) {
    if (!M.last) return;
    if (M.last !== M.prevLast) lastDir = M.last > M.prevLast ? 1 : -1;
    $('hLast').textContent = fp(M.last);
    $('hLast').className = lastDir > 0 ? 'up' : lastDir < 0 ? 'down' : '';
    $('midPx').textContent = fp(M.last) + (lastDir > 0 ? ' ↑' : lastDir < 0 ? ' ↓' : '');
    $('midPx').className = lastDir > 0 ? 'up' : lastDir < 0 ? 'down' : '';
    if (!slow) return;
    const t = M.tick;
    if (t && t.open24h) { const ch = M.last - t.open24h; $('hChg').textContent = fs(ch, 1) + ' (' + fs(ch / t.open24h * 100) + '%)'; $('hChg').className = cls(ch); }
    if (t) { $('hHigh').textContent = fp(t.high24h); $('hLow').textContent = fp(t.low24h); $('hVol').textContent = big(t.vol24h); $('hTurn').textContent = big(t.turnover24h); }
    $('hMark').textContent = fp(M.mark); $('midMark').textContent = '마크 ' + fp(M.mark);
    $('hIdx').textContent = fp(M.index);
    if (M.fund) {
      $('hFund').textContent = (M.fund.rate * 100).toFixed(4) + '%';
      $('hFund').className = cls(M.fund.rate);
      const left = Math.max(0, M.fund.next - Date.now());
      $('hFundT').textContent = hms(left);
    }
    document.title = fp(M.last) + ' BTCUSDT · 순환매 연습';
  }
  const hms = (ms) => { const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':' + String(x).padStart(2, '0'); };
  function countdown() {
    const ms = Feed.TF_MS[P.tf];
    const left = ms - (Date.now() % ms);
    $('cdown').textContent = P.tf === '1d' ? '' : '봉 마감 ' + (left >= 3600e3 ? hms(left) : hms(left).slice(3));
  }
  // 펀딩 시각이 지나면 그때 펀딩비를 계산(앱이 켜져 있을 때만)
  function fundingTick() {
    const f = M.fund;
    if (!f || !f.next) return;
    if (Date.now() >= f.next && P.lastFunding < f.next) {
      P.lastFunding = f.next; save();
      if (PS().length && M.mark) {
        const amt = Engine.applyFunding(S, f.rate, M.mark, f.next);
        toast('펀딩비 ' + (amt > 0 ? '냄' : '받음'), fu(Math.abs(amt), 4) + ' USDT (' + (f.rate * 100).toFixed(4) + '%)', amt > 0 ? 'warn' : 'ok');
        afterChange();
      }
    }
  }

  // ---------- 호가창 ----------
  function group(levels, g, isAsk) {
    if (g <= 0.1) return levels.map((l) => [l[0], l[1]]);
    const m = new Map();
    for (const [px, q] of levels) { const k = isAsk ? Math.ceil(px / g - 1e-9) * g : Math.floor(px / g + 1e-9) * g; m.set(k, (m.get(k) || 0) + q); }
    return [...m.entries()].sort((a, b) => isAsk ? a[0] - b[0] : b[0] - a[0]);
  }
  function rowsN() { return window.innerWidth <= 720 ? 7 : Math.max(8, Math.min(16, Math.floor(($('bookView').clientHeight - 110) / 38))); }
  function drawBook() {
    const g = parseFloat(P.grp) || 0.1, n = rowsN();
    const asks = group(M.asks, g, true).slice(0, n), bids = group(M.bids, g, false).slice(0, n);
    let cum = 0; const ac = asks.map((l) => (cum += l[1]));
    let cb = 0; const bc = bids.map((l) => (cb += l[1]));
    const max = Math.max(ac[ac.length - 1] || 0, bc[bc.length - 1] || 0) || 1;
    const mine = new Set(S.orders.filter((o) => o.kind === 'limit').map((o) => g <= 0.1 ? o.px : (o.side === 'sell' ? Math.ceil(o.px / g) * g : Math.floor(o.px / g) * g)));
    const row = (l, c) => '<div class="lv3' + (mine.has(l[0]) ? ' mine' : '') + '" data-px="' + l[0] + '"><i style="width:' + (c / max * 100).toFixed(1) + '%"></i><span>' + fp(l[0]) + '</span><span>' + fq(l[1]) + '</span><span>' + fq(c) + '</span></div>';
    $('asks').innerHTML = asks.map((l, i) => row(l, ac[i])).reverse().join('');
    $('bids').innerHTML = bids.map((l, i) => row(l, bc[i])).join('');
    const tb = cb, ta = cum, tot = tb + ta || 1;
    $('rB').textContent = 'B ' + (tb / tot * 100).toFixed(1) + '%'; $('rS').textContent = (ta / tot * 100).toFixed(1) + '% S';
    $('rBar').style.width = (tb / tot * 100).toFixed(1) + '%';
  }
  $('grp').value = P.grp;
  $('grp').onchange = () => { P.grp = $('grp').value; save(); drawBook(); };
  document.querySelector('.bookp').addEventListener('click', (e) => {
    const r = e.target.closest('.lv3[data-px]');
    if (!r || !$('tradesView').classList.contains('hide') && false) return;
    if (!r) return;
    if (P.kind === 'market') setKind('limit');
    bbo = false; syncBbo();
    if (P.kind === 'trigger') $('inTrig').value = (+r.dataset.px).toFixed(1); else $('inPx').value = (+r.dataset.px).toFixed(1);
    updateOrderInfo();
  });
  function drawTrades() {
    $('trades').innerHTML = M.trades.slice(0, 30).map((t) => '<div class="lv3"><span class="' + (t.side === 'buy' ? 'up' : 'down') + '">' + fp(t.px) + '</span><span>' + fq(t.qty) + '</span><span>' + tm(t.ts) + '</span></div>').join('');
  }
  document.querySelectorAll('[data-bt]').forEach((b) => b.onclick = () => {
    document.querySelectorAll('[data-bt]').forEach((x) => x.classList.toggle('on', x === b));
    $('bookView').classList.toggle('hide', b.dataset.bt !== 'book');
    $('tradesView').classList.toggle('hide', b.dataset.bt !== 'trades');
    $('grp').classList.toggle('hide', b.dataset.bt !== 'book');
    dirtyTrades = true;
  });

  // ---------- 주문 패널 ----------
  let bbo = false;
  function setOC(oc) {
    P.oc = oc; save();
    document.querySelectorAll('[data-oc]').forEach((b) => b.classList.toggle('on', b.dataset.oc === oc));
    $('rowTpsl').classList.toggle('hide', oc === 'close');
    $('tpslBox').classList.toggle('hide', oc === 'close' || !$('chkTpsl').checked);
    $('lblBuy').textContent = oc === 'open' ? '매수 / 롱' : '숏 종료';
    $('lblSell').textContent = oc === 'open' ? '매도 / 숏' : '롱 종료';
    updateOrderInfo();
  }
  function setKind(k) {
    P.kind = k; save();
    document.querySelectorAll('[data-k]').forEach((b) => b.classList.toggle('on', b.dataset.k === k));
    $('fPx').classList.toggle('hide', k !== 'limit');
    $('fMkt').classList.toggle('hide', k === 'limit');
    $('fTrig').classList.toggle('hide', k !== 'trigger');
    if (k === 'limit' && !$('inPx').value && M.last) $('inPx').value = M.last.toFixed(1);
    if (k === 'trigger' && !$('inTrig').value && M.last) $('inTrig').value = M.last.toFixed(1);
    updateOrderInfo();
  }
  document.querySelectorAll('[data-oc]').forEach((b) => b.onclick = () => setOC(b.dataset.oc));
  document.querySelectorAll('[data-k]').forEach((b) => b.onclick = () => setKind(b.dataset.k));
  function syncBbo() { $('bbo').classList.toggle('on', bbo); $('inPx').disabled = bbo; if (bbo) $('inPx').value = ''; $('inPx').placeholder = bbo ? '최우선 호가' : ''; }
  $('bbo').onclick = () => { bbo = !bbo; syncBbo(); updateOrderInfo(); };
  $('inPx').addEventListener('input', updateOrderInfo);
  $('inQty').addEventListener('input', () => { $('pct').value = 0; updateOrderInfo(); });
  $('chkTpsl').onchange = () => { $('tpslBox').classList.toggle('hide', !$('chkTpsl').checked); };
  const UNITS = ['BTC', 'USDT', '계약'];
  $('unitBtn').onclick = () => {
    const q = qtyBTC('buy');
    P.unit = UNITS[(UNITS.indexOf(P.unit) + 1) % UNITS.length]; save();
    $('unitBtn').textContent = P.unit;
    if (q > 0) $('inQty').value = fromBTC(q);
    updateOrderInfo();
  };
  $('unitBtn').textContent = P.unit;
  const refPx = (side) => {
    if (P.kind === 'limit') return bbo ? (side === 'buy' ? (M.bids[0] || [])[0] : (M.asks[0] || [])[0]) : parse($('inPx').value);
    if (P.kind === 'trigger') return parse($('inTrig').value);
    return side === 'buy' ? ((M.asks[0] || [])[0] || M.last) : ((M.bids[0] || [])[0] || M.last);
  };
  function qtyBTC(side) {
    const v = parse($('inQty').value);
    if (!(v > 0)) return 0;
    if (P.unit === 'BTC') return v;
    if (P.unit === '계약') return v * CT;
    const px = refPx(side) || M.last;
    return px > 0 ? v / px : 0;
  }
  function fromBTC(q) {
    if (P.unit === 'BTC') return Engine.floorQ(q).toFixed(4);
    if (P.unit === '계약') return (Engine.floorQ(q) / CT).toFixed(2);
    return (q * (refPx('buy') || M.last)).toFixed(2);
  }
  function setPct(p) {
    $('pct').value = p;
    let q;
    if (P.oc === 'close') { const ps = PS(); q = ps.length ? Math.max(...ps.map((x) => x.qty)) * p / 100 : 0; }
    else {
      const px = refPx('buy') || M.last;
      q = px > 0 ? Engine.available(S, M.mark || px) * S.lev / (px * (1 + S.lev * S.feeT)) * p / 100 : 0;
    }
    $('inQty').value = q > 0 ? fromBTC(Engine.floorQ(q)) : '';
    updateOrderInfo();
  }
  $('pct').addEventListener('input', () => setPct(+$('pct').value));
  document.querySelectorAll('.pticks i').forEach((i) => i.onclick = () => setPct(+i.dataset.p));

  function updateOrderInfo() {
    const mk = M.mark || M.last;
    $('avail').textContent = fu(Engine.available(S, mk)) + ' USDT';
    if (!M.last) return;
    if (P.oc === 'close') {
      const L = S.pos.long, Sh = S.pos.short;
      $('maxBuy').textContent = Sh ? '최대 ' + fq(Sh.qty) : '숏 포지션 없음';
      $('maxSell').textContent = L ? '최대 ' + fq(L.qty) : '롱 포지션 없음';
      $('btnBuy').disabled = !Sh; $('btnSell').disabled = !L;
      $('qHint').textContent = L || Sh ? (L ? '롱 ' + fq(L.qty) : '') + (L && Sh ? ' · ' : '') + (Sh ? '숏 ' + fq(Sh.qty) : '') + ' BTC · 감소 전용' : '정리할 포지션이 없습니다';
      return;
    }
    $('btnBuy').disabled = false; $('btnSell').disabled = false;
    const pb = refPx('buy') || M.last, ps = refPx('sell') || M.last;
    $('maxBuy').textContent = '최대 ' + fq(Engine.maxQty(S, 'buy', pb, mk));
    $('maxSell').textContent = '최대 ' + fq(Engine.maxQty(S, 'sell', ps, mk));
    const q = qtyBTC('buy');
    if (q > 0) $('qHint').textContent = '≈ ' + fq(q) + ' BTC · 명목 ' + fu(q * pb) + ' USDT · 증거금 ' + fu(q * pb / S.lev) + ' USDT';
    else $('qHint').textContent = '';
  }

  function submit(side) {
    if (!M.last) { toast('아직 시세가 없어요', '연결될 때까지 잠깐 기다려 주세요', 'warn'); return; }
    const close = P.oc === 'close';
    let qty = Engine.floorQ(qtyBTC(side));
    const tgt = close ? S.pos[side === 'buy' ? 'short' : 'long'] : null;
    if (tgt && qty > tgt.qty) qty = tgt.qty;
    if (!(qty > 0)) { toast('수량을 넣어 주세요', '', 'warn'); return; }
    const o = { kind: P.kind, side, qty, reduceOnly: close };
    if (P.kind === 'limit') { o.px = refPx(side); if (!(o.px > 0)) { toast('가격을 넣어 주세요', '', 'warn'); return; } }
    if (P.kind === 'trigger') { o.trigPx = parse($('inTrig').value); o.trigBy = $('selTrigBy').value; if (!(o.trigPx > 0)) { toast('조건 가격을 넣어 주세요', '', 'warn'); return; } }
    if (!close && $('chkTpsl').checked) {
      const tp = parse($('inTp').value), sl = parse($('inSl').value);
      const ref = o.px || o.trigPx || M.last;
      if (tp > 0) { if (side === 'buy' ? tp <= ref : tp >= ref) { toast('익절 가격 확인', side === 'buy' ? '롱 익절은 진입가보다 높아야 해요' : '숏 익절은 진입가보다 낮아야 해요', 'warn'); return; } o.tp = tp; }
      if (sl > 0) { if (side === 'buy' ? sl >= ref : sl <= ref) { toast('손절 가격 확인', side === 'buy' ? '롱 손절은 진입가보다 낮아야 해요' : '숏 손절은 진입가보다 높아야 해요', 'warn'); return; } o.sl = sl; }
    }
    const go = () => {
      const before = S.fills.length;
      const r = Engine.place(S, o, mkt());
      if (!r.ok) { toast('주문 안 됨', r.msg, 'bad'); return; }
      if (S.fills.length === before) toast('주문 접수', (P.kind === 'limit' ? '지정가 ' + fp(o.px) : '조건 ' + fp(o.trigPx)) + ' · ' + (side === 'buy' ? '매수 ' : '매도 ') + fq(qty) + ' BTC', '');
      announceFills(before);
      $('inQty').value = ''; $('pct').value = 0;
      afterChange(); updateOrderInfo();
    };
    if (P.confirm) {
      openModal('주문 확인', '<div class="row"><span>종류</span><b>' + ({ limit: '지정가', market: '시장가', trigger: '조건부' }[P.kind]) + (close ? ' · 감소 전용' : '') + '</b></div>' +
        '<div class="row"><span>방향</span><b class="' + (side === 'buy' ? 'up' : 'down') + '">' + ordName({ side, reduceOnly: close }) + '</b></div>' +
        (o.px ? '<div class="row"><span>가격</span><b>' + fp(o.px) + '</b></div>' : '') + (o.trigPx ? '<div class="row"><span>조건 가격</span><b>' + fp(o.trigPx) + '</b></div>' : '') +
        '<div class="row"><span>수량</span><b>' + fq(qty) + ' BTC</b></div><div class="row"><span>레버리지</span><b>' + S.lev + 'x ' + (S.mode === 'cross' ? '교차' : '격리') + '</b></div>' +
        '<button class="go" id="mGo">주문하기</button>');
      $('mGo').onclick = () => { closeModal(); go(); };
    } else go();
  }
  $('btnBuy').onclick = () => submit('buy');
  $('btnSell').onclick = () => submit('sell');

  // ---------- 레버리지·교차/격리 ----------
  function levModal(focusMode) {
    let lev = S.lev, mode = PS().length ? PS()[0].mode : S.mode;
    const tierMax = PS().length ? Math.min(...PS().map((p) => Engine.tierFor(S, p.qty).maxLev)) : 100;
    openModal(focusMode ? '증거금 방식' : '레버리지 조정',
      '<div class="seg"><button data-m="cross">교차</button><button data-m="isolated">격리</button></div>' +
      '<p>교차: 지갑 전체가 담보(손실이 커지면 계좌 전체가 청산될 수 있음). 격리: 이 포지션에 넣은 증거금만 잃음.</p>' +
      '<div class="levv" id="lvV"></div><input type="range" id="lvR" min="1" max="' + Math.floor(tierMax) + '" step="1">' +
      '<div class="levs"><span>1x</span><span>25x</span><span>50x</span><span>75x</span><span>' + Math.floor(tierMax) + 'x</span></div>' +
      '<p class="note" id="lvN"></p><button class="go" id="lvGo">확인</button>');
    const draw = () => {
      $('lvV').textContent = lev + '.00x'; $('lvR').value = lev;
      document.querySelectorAll('[data-m]').forEach((b) => b.classList.toggle('on', b.dataset.m === mode));
      const mk = M.mark || M.last;
      $('lvN').textContent = mk ? '지금 가격으로 최대 ' + fq(Engine.available(S, mk) * lev / mk) + ' BTC (명목 ' + fu(Engine.available(S, mk) * lev) + ' USDT) 열 수 있어요.' + (lev >= 50 ? ' 높은 레버리지는 조금만 움직여도 청산됩니다.' : '') : '';
    };
    document.querySelectorAll('[data-m]').forEach((b) => b.onclick = () => { mode = b.dataset.m; draw(); });
    $('lvR').oninput = () => { lev = +$('lvR').value; draw(); };
    draw();
    $('lvGo').onclick = () => {
      const r = Engine.setLeverage(S, lev, mode, M.mark || M.last);
      if (!r.ok) { toast('바꿀 수 없어요', r.msg, 'bad'); return; }
      closeModal(); afterChange(); drawModeBtns(); updateOrderInfo();
    };
  }
  function drawModeBtns() {
    const lev = S.lev, mode = PS().length ? PS()[0].mode : S.mode;
    $('btnMode').textContent = mode === 'cross' ? '교차' : '격리';
    $('btnPM').textContent = S.posMode === 'hedge' ? '양방향' : '단방향';
    $('btnLev2').textContent = (+lev).toFixed(2) + 'x';
    $('hLev').textContent = lev + 'x';
    $('acMode').textContent = 'USDT ' + (mode === 'cross' ? '교차' : '격리') + ' · ' + (S.posMode === 'hedge' ? '양방향' : '단방향');
  }
  $('btnMode').onclick = () => levModal(true);
  $('btnPM').onclick = () => {
    const to = S.posMode === 'hedge' ? 'net' : 'hedge';
    openModal('포지션 모드', '<p><b>양방향(롱/숏 모드)</b>: 롱과 숏을 동시에 따로 가집니다. 매수/롱=롱 열기, 매도/숏=숏 열기, 종료 탭에서 롱 종료·숏 종료.</p><p><b>단방향</b>: 포지션 하나만 가집니다. 반대 주문은 먼저 정리되고, 남으면 반대 포지션이 열립니다.</p>' +
      '<p class="note">지금: ' + (S.posMode === 'hedge' ? '양방향' : '단방향') + '. 포지션과 미체결 주문이 없을 때만 바꿀 수 있어요(OKX와 같음).</p><button class="go" id="pmGo">' + (to === 'hedge' ? '양방향' : '단방향') + '으로 바꾸기</button>');
    $('pmGo').onclick = () => { const r = Engine.setPosMode(S, to); if (!r.ok) { toast('바꿀 수 없어요', r.msg, 'bad'); return; } closeModal(); afterChange(); drawModeBtns(); setOC(P.oc); toast((to === 'hedge' ? '양방향' : '단방향') + ' 모드', '', 'ok'); };
  };
  $('btnLev2').onclick = () => levModal(false);
  $('instBtn').onclick = () => levModal(false);

  // ---------- 계좌 ----------
  function drawAcct() {
    const mk = M.mark || M.last;
    if (!mk) return;
    const eq = Engine.equity(S, mk), up = Engine.upnlAll(S, mk);
    $('acEq').textContent = fu(eq);
    $('acCash').textContent = fu(S.cash + PS().reduce((a, p) => a + (p.mode === 'isolated' ? p.margin : 0), 0));
    $('acUpl').textContent = fs(up); $('acUpl').className = cls(up);
    $('acIM').textContent = fu(Engine.im(S, mk));
    $('acFz').textContent = fu(Engine.frozen(S));
    $('acMM').textContent = fu(Engine.mm(S, mk));
    const mr = Engine.marginRatio(S, mk);
    $('acMR').innerHTML = mr == null ? '-' : pctTxt(mr) + ' <small>' + (mr > 3 ? '낮은 위험' : mr > 1.5 ? '중간 위험' : '높은 위험') + '</small>';
    $('acMR').style.color = mr == null || mr > 3 ? 'var(--up)' : mr > 1.5 ? 'var(--warn)' : 'var(--down)';
    const risk = mr == null ? 0 : Math.min(100, 100 / mr);
    $('acMRbar').style.width = Math.max(2, risk) + '%';
    $('acMRbar').style.background = mr == null || mr > 3 ? 'var(--up)' : mr > 1.5 ? 'var(--warn)' : 'var(--down)';
    const d0 = new Date(); d0.setHours(0, 0, 0, 0);
    const today = S.bills.filter((b) => b.t >= d0.getTime() && /손익|수수료|펀딩|청산/.test(b.type)).reduce((a, b) => a + b.amt, 0);
    $('acToday').textContent = fs(today); $('acToday').className = cls(today);
    const inv = Engine.invested(S), tot = eq - inv;
    $('acTotal').textContent = fs(tot) + ' (' + fs(inv > 0 ? tot / inv * 100 : 0) + '%)'; $('acTotal').className = cls(tot);
    $('acInv').textContent = fu(inv);
    updateOrderInfo();
  }
  $('btnReset').onclick = () => {
    openModal('모의 자금 다시 설정', '<p>지금 포지션·미체결·기록을 모두 지우고 새 돈으로 시작합니다. 되돌릴 수 없어요.</p>' +
      '<label class="sel">시작 금액(USDT) <input id="rsAmt" inputmode="decimal" value="' + S.seed + '"></label>' +
      '<div class="seg"><button data-a="1000">1,000</button><button data-a="10000">10,000</button></div>' +
      '<button class="go" id="rsGo">새로 시작</button>');
    document.querySelectorAll('[data-a]').forEach((b) => b.onclick = () => { $('rsAmt').value = b.dataset.a; });
    $('rsGo').onclick = () => {
      const a = parse($('rsAmt').value);
      if (!(a >= 10 && a <= 1e8)) { toast('금액 확인', '10 ~ 1억 USDT 사이로 넣어 주세요', 'warn'); return; }
      const keep = { lev: S.lev, mode: S.mode, feeM: S.feeM, feeT: S.feeT, fillRule: S.fillRule, tiers: S.tiers };
      S = Object.assign(Engine.create(a, S.posMode), keep);
      closeModal(); afterChange(); drawModeBtns(); toast('새로 시작', fu(a) + ' USDT', 'ok');
    };
  };

  // ---------- 아래 표 ----------
  let btab = 'pos', posKey = '';
  document.querySelectorAll('[data-bt2]').forEach((b) => b.onclick = () => {
    btab = b.dataset.bt2;
    document.querySelectorAll('[data-bt2]').forEach((x) => x.classList.toggle('on', x === b));
    posKey = ''; dirtyTable = true; drawTable();
  });
  const sideTxt = (s) => s === 'long' || s === 'buy' ? '<span class="up">' + (s === 'long' ? '롱' : '매수') + '</span>' : '<span class="down">' + (s === 'short' ? '숏' : '매도') + '</span>';
  // 주문 이름: 양방향이면 '롱 열기/롱 정리/숏 열기/숏 정리', 단방향이면 '매수/매도'
  function ordName(o) {
    const close = !!o.reduceOnly;
    if (S.posMode !== 'hedge' && o.posSide !== 'long' && o.posSide !== 'short') return (o.side === 'buy' ? '매수' : '매도') + (close ? '(감소)' : '');
    const d = o.posSide === 'long' || o.posSide === 'short' ? o.posSide : (close ? (o.side === 'buy' ? 'short' : 'long') : (o.side === 'buy' ? 'long' : 'short'));
    return sideName(d) + (close ? ' 정리' : ' 열기');
  }
  const ordTxt = (o) => '<span class="' + (o.side === 'buy' ? 'up' : 'down') + '">' + ordName(o) + '</span>';
  const td = (l, v, c) => '<td data-l="' + l + '"' + (c ? ' class="' + c + '"' : '') + '>' + v + '</td>';

  function drawTable() {
    $('cPos').textContent = PS().length;
    $('cOpen').textContent = S.orders.length;
    const v = $('bview');
    if (btab === 'pos') return drawPos(v);
    if (!dirtyTable) return;
    dirtyTable = false;
    if (btab === 'open') {
      v.innerHTML = !S.orders.length ? '<div class="empty">미체결 주문이 없습니다</div>' :
        '<table class="t"><thead><tr><th>시간</th><th>종류</th><th>방향</th><th>가격 / 조건</th><th>수량(BTC)</th><th>체결</th><th>옵션</th><th></th></tr></thead><tbody>' +
        S.orders.map((o) => '<tr>' + td('시간', dtm(o.t)) + td('종류', o.kind === 'limit' ? '지정가' : '조건부 → 시장가') + td('방향', ordTxt(o)) +
          td('가격', o.kind === 'limit' ? fp(o.px) : (o.dirUp ? '≥ ' : '≤ ') + fp(o.trigPx) + ' <span class="tag">' + (o.trigBy === 'mark' ? '마크' : '최종가') + '</span>', 'n') +
          td('수량', fq(o.qty), 'n') + td('체결', fq(o.filled), 'n') + td('옵션', (o.reduceOnly && S.posMode === 'net' ? '감소 전용 ' : '') + (o.tp ? 'TP ' + fp(o.tp) + ' ' : '') + (o.sl ? 'SL ' + fp(o.sl) : '') || '-') +
          '<td class="full"><span class="act"><button data-cx="' + o.id + '">취소</button></span></td></tr>').join('') + '</tbody></table>';
    } else if (btab === 'ohist') {
      v.innerHTML = !S.orderHist.length ? '<div class="empty">주문 기록이 없습니다</div>' :
        '<table class="t"><thead><tr><th>시간</th><th>종류</th><th>방향</th><th>주문 가격</th><th>평균 체결가</th><th>수량</th><th>체결</th><th>상태</th></tr></thead><tbody>' +
        S.orderHist.slice(0, 100).map((o) => '<tr>' + td('시간', dtm(o.doneAt || o.t)) + td('종류', (o.tag ? o.tag : o.kind === 'limit' ? '지정가' : o.kind === 'market' ? '시장가' : '조건부') + (o.reduceOnly && o.posSide === 'net' ? ' <span class="tag">감소</span>' : '')) + td('방향', ordTxt(o)) +
          td('주문 가격', o.px ? fp(o.px) : o.trigPx ? '조건 ' + fp(o.trigPx) : '시장가', 'n') + td('평균 체결가', o.filled ? fp(o.avg) : '-', 'n') + td('수량', fq(o.qty), 'n') + td('체결', fq(o.filled), 'n') +
          td('상태', { filled: '체결', canceled: '취소', partial: '일부 체결 후 취소' }[o.status] + (o.why ? ' <span class="mut">(' + esc(o.why) + ')</span>' : '')) + '</tr>').join('') + '</tbody></table>';
    } else if (btab === 'fills') {
      v.innerHTML = !S.fills.length ? '<div class="empty">체결 내역이 없습니다</div>' :
        '<table class="t"><thead><tr><th>시간</th><th>구분</th><th>방향</th><th>체결가</th><th>수량(BTC)</th><th>수수료</th><th>실현 손익</th><th>역할</th></tr></thead><tbody>' +
        S.fills.slice(0, 150).map((f) => '<tr>' + td('시간', dtm(f.t)) + td('구분', esc(f.act || '')) + td('방향', sideTxt(f.side) + (f.ps ? ' <span class="tag">' + sideName(f.ps) + '</span>' : '')) + td('체결가', fp(f.px), 'n') + td('수량', fq(f.qty), 'n') +
          td('수수료', fu(-f.fee, 4), 'n') + td('실현 손익', f.pnl ? '<span class="' + cls(f.pnl) + '">' + fs(f.pnl) + '</span>' : '-', 'n') + td('역할', f.maker ? '메이커' : '테이커') + '</tr>').join('') + '</tbody></table>';
    } else if (btab === 'phist') {
      v.innerHTML = !S.posHist.length ? '<div class="empty">끝난 포지션이 없습니다</div>' :
        '<table class="t"><thead><tr><th>종료</th><th>방향</th><th>방식</th><th>최대 수량</th><th>평균 진입</th><th>평균 정리</th><th>추매·정리</th><th>실현</th><th>수수료·펀딩</th><th>순손익</th><th>판 중 최저</th><th>끝난 이유</th></tr></thead><tbody>' +
        S.posHist.slice(0, 100).map((h) => '<tr>' + td('종료', dtm(h.closedAt)) + td('방향', sideTxt(h.side)) + td('방식', (h.mode === 'cross' ? '교차 ' : '격리 ') + h.lev + 'x') + td('최대 수량', fq(h.maxQty), 'n') +
          td('평균 진입', fp(h.openAvg), 'n') + td('평균 정리', fp(h.closeAvg), 'n') + td('추매·정리', h.adds + '번 · ' + h.reduces + '번') + td('실현', fs(h.realized), 'n ' + cls(h.realized)) +
          td('수수료·펀딩', fu(-(h.fees + h.funding)), 'n') + td('순손익', '<b class="' + cls(h.net) + '">' + fs(h.net) + '</b>', 'n') + td('판 중 최저', fs(h.minPnl), 'n ' + cls(h.minPnl)) + td('이유', esc(h.how || '')) + '</tr>').join('') + '</tbody></table>';
    } else if (btab === 'bills') {
      v.innerHTML = !S.bills.length ? '<div class="empty">자산 변동이 없습니다</div>' :
        '<table class="t"><thead><tr><th>시간</th><th>종류</th><th>금액(USDT)</th><th>지갑 잔고</th><th>메모</th></tr></thead><tbody>' +
        S.bills.slice(0, 200).map((b) => '<tr>' + td('시간', dtm(b.t)) + td('종류', esc(b.type)) + td('금액', '<span class="' + cls(b.amt) + '">' + fs(b.amt, 4) + '</span>', 'n') + td('잔고', fu(b.bal), 'n') + td('메모', esc(b.note || '-')) + '</tr>').join('') + '</tbody></table>';
    }
  }

  // 포지션 표: 모양이 바뀔 때만 새로 만들고, 숫자는 그 자리에서만 바꾼다(입력 칸이 지워지지 않게)
  // 양방향이면 롱 줄·숏 줄이 따로 나온다.
  const lotsOpen = new Set();
  function drawPos(v) {
    const ps = PS(), mk = M.mark || M.last;
    const key = ps.map((p) => [p.id, p.qty, p.entry, p.tp, p.sl, p.lots.length, p.mode, p.lev, lotsOpen.has(p.side)].join('|')).join('/') || 'none';
    if (key !== posKey) {
      posKey = key;
      if (!ps.length) { v.innerHTML = '<div class="empty">포지션이 없습니다<br><span class="mut">' + (S.posMode === 'hedge' ? '양방향 모드: 롱과 숏을 동시에 가질 수 있어요. ' : '') + '오른쪽 주문 칸에서 매수/롱 또는 매도/숏을 눌러 시작하세요</span></div>'; return; }
      const keepPx = {}, keepQ = {};
      v.querySelectorAll('[data-qpx]').forEach((e) => { keepPx[e.dataset.qpx] = e.value; });
      v.querySelectorAll('[data-qq]').forEach((e) => { keepQ[e.dataset.qq] = e.value; });
      v.innerHTML = '<table class="t"><thead><tr><th>종목</th><th>수량(BTC)</th><th>마크 가격</th><th>진입가</th><th>예상 청산가</th><th>손익분기</th><th>본전(이번 판)</th><th>평가손익(ROE)</th><th>유지증거금률</th><th>증거금</th><th>빠른 정리</th><th>TP / SL</th><th></th></tr></thead><tbody>' +
        ps.map((p) => {
          const d = p.side, sideC = d === 'long' ? 'var(--up)' : 'var(--down)';
          return '<tr data-ps="' + d + '">' + td('종목', '<span class="side" style="background:' + sideC + '"></span><b>BTCUSDT 무기한</b> ' + sideTxt(d) + ' <span class="tag">' + p.lev + 'x ' + (p.mode === 'cross' ? '교차' : '격리') + '</span>', 'full') +
            td('수량', fq(p.qty), 'n') + td('마크 가격', '<span data-f="mark"></span>', 'n') + td('진입가', fp(p.entry), 'n') + td('예상 청산가', '<span data-f="liq" style="color:var(--warn)"></span>', 'n') +
            td('손익분기', '<span data-f="be"></span>', 'n') + td('본전(이번 판)', '<span data-f="rbe"></span>', 'n') + td('평가손익', '<span data-f="upl"></span>', 'n') + td('유지증거금률', '<span data-f="mr"></span>', 'n') +
            td('증거금', '<span data-f="im"></span>' + (p.mode === 'isolated' ? ' <span class="act"><button data-mg="1">±</button></span>' : ''), 'n') +
            '<td class="full" data-l="빠른 정리"><span class="act"><input class="qi" data-qpx="' + d + '" placeholder="가격" inputmode="decimal"><input class="qi" data-qq="' + d + '" placeholder="수량(BTC)" inputmode="decimal"><button data-qc="limit">지정가</button><button data-qc="market">시장가</button><button data-qc="all">전량</button></span></td>' +
            td('TP / SL', '<span class="act"><button data-tpsl="1">' + (p.tp || p.sl ? (p.tp ? fp(p.tp) : '-') + ' / ' + (p.sl ? fp(p.sl) : '-') : '+ 추가') + '</button></span>') +
            '<td class="full"><span class="act"><button data-rev="1" title="' + (S.posMode === 'hedge' ? '이 포지션을 정리하고 같은 수량으로 반대 포지션을 엽니다' : '반대로 두 배 주문') + '">반전</button><button data-lots="1">차수 ' + p.lots.length + (lotsOpen.has(d) ? ' ▴' : ' ▾') + '</button><button data-last="1" title="마지막에 넣은 차수만큼 시장가로 정리">마지막 차수 정리</button></span></td></tr>' +
            (lotsOpen.has(d) ? p.lots.slice().reverse().map((l) => '<tr class="lots" data-ps="' + d + '"><td colspan="13" class="full">' + sideName(d) + ' ' + l.n + '차 · ' + fq(l.qty) + ' BTC @ ' + fp(l.px) + ' · ' + dtm(l.t) + ' · 지금 정리하면 차수 손익 <span data-lot="' + l.px + '|' + l.qty + '"></span></td></tr>').join('') +
              '<tr class="lots" data-ps="' + d + '"><td colspan="13" class="full">' + sideName(d) + ' 이번 판: 추매 ' + (p.adds - 1) + '번 · 정리 ' + p.reduces + '번 · 실현 ' + fs(p.realized) + ' · 수수료 ' + fu(p.fees) + ' · 펀딩 ' + fs(-p.funding, 4) + ' · 판 손익 <span data-f="round"></span></td></tr>' : '');
        }).join('') + '</tbody></table>';
      v.querySelectorAll('[data-qpx]').forEach((e) => { e.value = keepPx[e.dataset.qpx] || (M.last ? M.last.toFixed(1) : ''); });
      v.querySelectorAll('[data-qq]').forEach((e) => { e.value = keepQ[e.dataset.qq] || ''; });
    }
    if (!ps.length || !mk) return;
    for (const p of ps) {
      const rows = v.querySelectorAll('tr[data-ps="' + p.side + '"]');
      const set = (f, h) => rows.forEach((r) => { const e = r.querySelector('[data-f="' + f + '"]'); if (e) e.innerHTML = h; });
      const up = Engine.upnl(p, mk);
      const roe = up / (p.qty * p.entry / p.lev) * 100;
      set('mark', fp(mk)); set('liq', fp(Engine.liqPrice(S, p))); set('be', fp(Engine.breakEven(S, p))); set('rbe', fp(Engine.roundBreakEven(S, p)));
      set('upl', '<span class="' + cls(up) + '">' + fs(up) + ' USDT<br>(' + fs(roe) + '%)</span>');
      const mr = Engine.marginRatio(S, mk, p); set('mr', mr == null ? '-' : pctTxt(mr));
      set('im', fu(p.mode === 'isolated' ? p.margin : p.qty * mk / p.lev));
      const rp = Engine.roundPnl(S, mk, p); set('round', '<b class="' + cls(rp) + '">' + fs(rp) + '</b>');
      rows.forEach((r) => r.querySelectorAll('[data-lot]').forEach((e) => { const [px, q] = e.dataset.lot.split('|').map(Number); const x = (p.side === 'long' ? 1 : -1) * (mk - px) * q; e.innerHTML = '<span class="' + cls(x) + '">' + fs(x) + '</span>'; }));
    }
  }

  // 포지션 정리 주문(양방향이면 그 포지션만 겨눈다)
  const closeOrd = (p, extra) => Object.assign({ side: p.side === 'long' ? 'sell' : 'buy', posSide: S.posMode === 'hedge' ? p.side : undefined, reduceOnly: true }, extra);

  $('bview').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const before = S.fills.length;
    if (b.dataset.cx) { Engine.cancel(S, b.dataset.cx, Date.now()); toast('주문 취소', '', ''); afterChange(); return; }
    const row = b.closest('tr[data-ps]');
    const p = row ? S.pos[row.dataset.ps] : null;
    if (!p) return;
    let r = null;
    if (b.dataset.qc) {
      const k = b.dataset.qc;
      let q = k === 'all' ? p.qty : parse(row.querySelector('[data-qq]').value);
      if (!(q > 0)) q = p.qty;
      q = Math.min(q, p.qty);
      if (k === 'limit') r = Engine.place(S, closeOrd(p, { kind: 'limit', qty: q, px: parse(row.querySelector('[data-qpx]').value) }), mkt());
      else r = Engine.place(S, closeOrd(p, { kind: 'market', qty: q, tag: k === 'all' ? '전량 정리' : '' }), mkt());
    } else if (b.dataset.rev) {
      const q = p.qty, opp = p.side === 'long' ? 'sell' : 'buy';
      if (S.posMode === 'hedge') {
        r = Engine.place(S, closeOrd(p, { kind: 'market', qty: q, tag: '반전' }), mkt());
        if (r.ok) r = Engine.place(S, { kind: 'market', side: opp, qty: q, tag: '반전' }, mkt());
      } else r = Engine.place(S, { kind: 'market', side: opp, qty: Engine.floorQ(q * 2), tag: '반전' }, mkt());
    } else if (b.dataset.last) {
      const l = p.lots[p.lots.length - 1];
      r = Engine.place(S, closeOrd(p, { kind: 'market', qty: l.qty, tag: l.n + '차 정리' }), mkt());
    } else if (b.dataset.lots) { if (lotsOpen.has(p.side)) lotsOpen.delete(p.side); else lotsOpen.add(p.side); posKey = ''; drawTable(); return; }
    else if (b.dataset.tpsl) { tpslModal(p.side); return; }
    else if (b.dataset.mg) { marginModal(p.side); return; }
    if (r) {
      if (!r.ok) toast('안 됨', r.msg, 'bad');
      else if (S.fills.length === before) toast('주문 접수', '', '');
      announceFills(before); afterChange();
    }
  });

  function tpslModal(side) {
    const p = S.pos[side]; if (!p) return;
    openModal(sideName(side) + ' 포지션 TP / SL', '<p>최종 체결가가 닿으면 시장가로 이 포지션을 전량 정리합니다. 비우면 없앱니다.</p>' +
      '<label class="sel">익절(TP) 가격 <input id="tpI" inputmode="decimal" value="' + (p.tp || '') + '"></label>' +
      '<label class="sel">손절(SL) 가격 <input id="slI" inputmode="decimal" value="' + (p.sl || '') + '"></label>' +
      '<p class="note">진입가 ' + fp(p.entry) + ' · 예상 청산가 ' + fp(Engine.liqPrice(S, p)) + '</p><button class="go" id="tsGo">저장</button>');
    $('tsGo').onclick = () => {
      const tp = parse($('tpI').value), sl = parse($('slI').value), L = p.side === 'long', ref = M.last || p.entry;
      if (tp > 0 && (L ? tp <= ref : tp >= ref)) { toast('익절 가격 확인', '지금 가격보다 ' + (L ? '높아야' : '낮아야') + ' 해요', 'warn'); return; }
      if (sl > 0 && (L ? sl >= ref : sl <= ref)) { toast('손절 가격 확인', '지금 가격보다 ' + (L ? '낮아야' : '높아야') + ' 해요', 'warn'); return; }
      p.tp = tp > 0 ? tp : null; p.sl = sl > 0 ? sl : null;
      closeModal(); afterChange();
    };
  }
  function marginModal(side) {
    const p = S.pos[side]; if (!p) return;
    openModal(sideName(side) + ' 격리 증거금 조정', '<div class="row"><span>지금 증거금</span><b>' + fu(p.margin) + '</b></div><div class="row"><span>가능 잔고</span><b>' + fu(Engine.available(S, M.mark)) + '</b></div>' +
      '<label class="sel">금액(USDT, 빼려면 -) <input id="mgA" inputmode="decimal"></label><button class="go" id="mgGo">확인</button>');
    $('mgGo').onclick = () => { const r = Engine.addMargin(S, side, parse($('mgA').value), M.mark || M.last, Date.now()); if (!r.ok) { toast('안 됨', r.msg, 'bad'); return; } closeModal(); afterChange(); };
  }

  // ---------- USDT 충전·빼기 ----------
  function depositModal() {
    const mk = M.mark || M.last || 0;
    openModal('모의 USDT 충전', '<p>연습용 지갑에 USDT를 넣습니다. 진짜 돈은 오가지 않아요. 넣은 돈은 \'처음 대비\' 손익 기준(넣은 돈 합계)에 더해집니다.</p>' +
      '<div class="row"><span>지갑 잔고</span><b>' + fu(S.cash) + ' USDT</b></div><div class="row"><span>넣은 돈 합계</span><b>' + fu(Engine.invested(S)) + ' USDT</b></div>' +
      '<label class="sel">금액(USDT) <input id="dpA" inputmode="decimal" placeholder="예: 1000"></label>' +
      '<div class="seg"><button data-dp="100">+100</button><button data-dp="1000">+1,000</button><button data-dp="10000">+10,000</button><button data-dp="100000">+100,000</button></div>' +
      '<button class="go" id="dpGo">충전하기</button><button class="ghost" id="dpOut">이 금액 빼기 (가능 잔고 ' + fu(Engine.available(S, mk)) + ' 까지)</button>');
    document.querySelectorAll('[data-dp]').forEach((b) => b.onclick = () => { $('dpA').value = ((parse($('dpA').value) || 0) + +b.dataset.dp).toString(); });
    const go = (sign) => {
      const a = parse($('dpA').value);
      if (!(a > 0)) { toast('금액을 넣어 주세요', '', 'warn'); return; }
      const r = Engine.deposit(S, sign * a, mk, Date.now());
      if (!r.ok) { toast('안 됨', r.msg, 'bad'); return; }
      closeModal(); afterChange(); toast(sign > 0 ? '충전 완료' : '빼기 완료', fu(a) + ' USDT · 지갑 ' + fu(S.cash), 'ok');
    };
    $('dpGo').onclick = () => go(1);
    $('dpOut').onclick = () => go(-1);
  }
  $('btnDeposit').onclick = depositModal;

  $('btnCancelAll').onclick = () => { if (!S.orders.length) return; Engine.cancelAll(S, Date.now()); toast('미체결 모두 취소', '', ''); afterChange(); };
  $('btnCloseAll').onclick = () => {
    const ps = PS(); if (!ps.length) { toast('포지션이 없습니다', '', 'warn'); return; }
    const before = S.fills.length;
    for (const p of ps) {
      const r = Engine.place(S, closeOrd(p, { kind: 'market', qty: p.qty, tag: '전량 정리' }), mkt());
      if (!r.ok) toast('안 됨', r.msg, 'bad');
    }
    announceFills(before); afterChange();
  };

  // ---------- 창 ----------
  function openModal(title, html) { $('mTitle').textContent = title; $('mBody').innerHTML = html; $('modal').classList.remove('hide'); }
  function closeModal() { $('modal').classList.add('hide'); }
  $('mClose').onclick = closeModal;
  $('modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });

  // ---------- 설정 ----------
  $('btnSet').onclick = () => {
    openModal('설정',
      '<label class="sel">포지션 모드 <select id="sPM"><option value="hedge">양방향(롱/숏 모드) — 롱·숏 동시에</option><option value="net">단방향 — 포지션 하나</option></select></label>' +
      '<label class="sel">시세 출처 <select id="sSrc"><option value="okx">OKX (BTC-USDT-SWAP)</option><option value="binance">바이낸스 (BTCUSDT 무기한)</option></select></label>' +
      '<label class="sel">색 <select id="sCol"><option value="okx">OKX식 (상승 초록·하락 빨강)</option><option value="kr">한국식 (상승 빨강·하락 파랑)</option></select></label>' +
      '<label class="sel">지정가 체결 기준 <select id="sFill"><option value="through">가격을 뚫어야 체결(보수적)</option><option value="touch">가격에 닿으면 체결</option></select></label>' +
      '<label class="sel">메이커 수수료(%) <input id="sFm" inputmode="decimal" value="' + (S.feeM * 100) + '"></label>' +
      '<label class="sel">테이커 수수료(%) <input id="sFt" inputmode="decimal" value="' + (S.feeT * 100) + '"></label>' +
      '<label class="sel">주문 전 확인 창 <select id="sCf"><option value="0">끔</option><option value="1">켬</option></select></label>' +
      '<label class="sel">체결 소리 <select id="sSnd"><option value="1">켬</option><option value="0">끔</option></select></label>' +
      '<p class="note">수수료 기본값은 OKX·바이낸스 일반 등급(메이커 0.02%, 테이커 0.05%). 유지증거금률은 OKX 공개 단계표(1단계 0.4%)를 씁니다. 펀딩비는 앱이 켜져 있을 때 펀딩 시각에 계산합니다. 지정가는 대기 순서를 알 수 없어 위 기준으로 체결로 봅니다.</p>' +
      '<button class="go" id="sGo">저장</button>');
    $('sPM').value = S.posMode; $('sSrc').value = P.src; $('sCol').value = P.color; $('sFill').value = S.fillRule; $('sCf').value = P.confirm ? '1' : '0'; $('sSnd').value = P.sound ? '1' : '0';
    $('sGo').onclick = () => {
      const fm = parse($('sFm').value), ft = parse($('sFt').value);
      if (!(fm >= -0.1 && fm <= 1 && ft >= 0 && ft <= 1)) { toast('수수료 확인', '0 ~ 1% 사이로 넣어 주세요', 'warn'); return; }
      S.feeM = fm / 100; S.feeT = ft / 100; S.fillRule = $('sFill').value;
      P.confirm = $('sCf').value === '1'; P.sound = $('sSnd').value === '1';
      const col = $('sCol').value;
      if (col !== P.color) { P.color = col; document.body.className = col === 'kr' ? 'c-kr' : 'c-okx'; if (hasChart) Chart.setColors(COLORS[col]); drawLines(); }
      const pm = $('sPM').value;
      if (pm !== S.posMode) { const r = Engine.setPosMode(S, pm); if (!r.ok) { toast('포지션 모드는 못 바꿨어요', r.msg, 'bad'); return; } drawModeBtns(); setOC(P.oc); posKey = ''; }
      const src = $('sSrc').value;
      if (src !== P.src) { P.src = src; startFeed(); }
      $('feeLine').textContent = '수수료 메이커 ' + (S.feeM * 100) + '% · 테이커 ' + (S.feeT * 100) + '%';
      save(); closeModal(); toast('설정 저장', '', 'ok');
    };
  };

  // ---------- 시간봉·보기 ----------
  function setTf(tf) {
    P.tf = tf; save();
    document.querySelectorAll('[data-tf]').forEach((b) => b.classList.toggle('on', b.dataset.tf === tf));
    Feed.setTf(tf);
    loadChart();
  }
  document.querySelectorAll('[data-tf]').forEach((b) => b.onclick = () => setTf(b.dataset.tf));
  $('tgMA').checked = P.ma; $('tgLines').checked = P.lines; $('tgClick').checked = P.clickPx;
  $('tgMA').onchange = () => { P.ma = $('tgMA').checked; save(); if (hasChart) Chart.setMA(P.ma); };
  $('tgLines').onchange = () => { P.lines = $('tgLines').checked; save(); drawLines(); };
  $('tgClick').onchange = () => { P.clickPx = $('tgClick').checked; save(); };

  function startFeed() {
    const name = P.src === 'okx' ? 'OKX' : '바이낸스';
    $('hSrc').textContent = name; $('fSrc').textContent = name;
    M.asks = []; M.bids = []; M.trades = []; M.last = 0; M.mark = 0; M.fund = null;
    Feed.start(P.src, P.tf);
    loadChart();
    if (P.src === 'okx') Feed.tiers().then((t) => { if (t) { S.tiers = t; save(); } });
  }

  // ---------- 시작 ----------
  $('feeLine').textContent = '수수료 메이커 ' + (S.feeM * 100) + '% · 테이커 ' + (S.feeT * 100) + '%';
  document.querySelectorAll('[data-tf]').forEach((b) => b.classList.toggle('on', b.dataset.tf === P.tf));
  setOC(P.oc); setKind(P.kind); drawModeBtns();
  startFeed();
  if (window.updButton) $('upd').innerHTML = 'v' + APP_VERSION + ' ' + window.updButton(APP_VERSION);
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  window.addEventListener('resize', () => { dirtyBook = true; });
  // 화면을 다시 열면 놓친 사이 가격을 따라잡도록 시세를 새로 연결
  document.addEventListener('visibilitychange', () => { if (!document.hidden && (Feed.status === 'off' || Feed.status === 'reconnecting')) startFeed(); });
  window.__sim = { get S() { return S; }, M, Engine };
})();
