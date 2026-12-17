// 화면 연결: 시세 → 차트·호가·엔진, 주문 패널, 계좌, 아래 표, 설정
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const KEY = 'btcsim-v1';
  const CT = 0.01;

  // ---------- 저장 ----------
  // S = 지금 보고 있는 계좌(실시간이면 SL, 과거 재생이면 SR), P = 화면 설정, RS = 재생 위치
  let S, SL, SR = null, RS = null, P;
  const defP = { src: 'okx', tf: '15m', unit: 'BTC', kind: 'limit', oc: 'open', ma: true, lines: true, clickPx: true, color: 'okx', confirm: false, sound: true, grp: '0.1', lastFunding: 0, rpSpeed: 60 };
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (raw && raw.S && (raw.S.v === 1 || raw.S.v === 2)) {
      SL = Engine.migrate(raw.S); P = Object.assign({}, defP, raw.P);
      if (raw.R && raw.R.v) SR = Engine.migrate(raw.R);
      if (raw.RS && raw.RS.t) RS = raw.RS;
    }
  } catch (e) { /* 새로 시작 */ }
  if (!SL) { SL = Engine.create(10000, 'hedge'); P = Object.assign({}, defP); }
  if (SL.lastFundT == null) SL.lastFundT = P.lastFunding || 0;
  S = SL;
  let mode = 'live'; // 'live' | 'replay'
  const nowT = () => (mode === 'replay' ? Replay.t : Date.now());
  const PS = () => Engine.list(S); // 지금 포지션들(롱·숏)
  const sideName = (d) => (d === 'long' ? '롱' : '숏');
  let dirty = false;
  const save = () => { dirty = true; };
  // 껐다 켜도 그대로: 1.5초마다, 화면을 내리거나 닫을 때 바로 저장
  let noSave = false; // 백업 파일을 불러와 새로 고침하는 동안은 저장하지 않음
  function saveNow() {
    if (noSave) return;
    if (mode === 'replay' && Replay.on) RS = Object.assign({}, RS, { t: Replay.t });
    try { localStorage.setItem(KEY, JSON.stringify({ S: SL, P, R: SR, RS })); } catch (e) { toast('저장 안 됨', '브라우저 저장 공간이 모자라요', 'bad'); }
  }
  setInterval(() => { if (dirty) { dirty = false; saveNow(); } }, 1500);
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveNow(); });
  window.addEventListener('pagehide', saveNow);
  // 브라우저가 저장 내용을 함부로 지우지 않게 요청(지원하는 곳만)
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}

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
  const mkt = () => ({ asks: M.asks, bids: M.bids, last: M.last, mark: M.mark || M.last, t: nowT() });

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
  // 유지 증거금 아래 경고(한 번만) — 강제청산은 0원에서만
  let mcWarned = false;
  function mcWarn(mk) {
    const mr = Engine.marginRatio(S, mk);
    if (mr != null && mr < 1) {
      if (!mcWarned) { mcWarned = true; toast('유지증거금률 100% 아래예요', '실제 거래소라면 지금 강제청산돼요. 이 앱은 증거금이 0원이 될 때만 청산해요.', 'warn'); }
    } else mcWarned = false;
  }
  // 체결 알림에 붙일 지금 강제청산가
  function liqTxt(f) {
    const p = f.act === '강제청산' ? null : S.pos[f.ps];
    const lp = p && Engine.liqPrice(S, p);
    return p ? ' · 강제청산가 ' + (lp ? fp(lp) : '없음') : '';
  }
  // 주문 전 강제청산가 미리 보기(체결되면 이 가격에서 0원)
  function liqPrev(side, q, px) {
    const v = Engine.previewLiq(S, side, q, px);
    return v ? fp(v) + ' (' + (v > px ? '+' : '') + ((v / px - 1) * 100).toFixed(1) + '%)' : '없음';
  }
  // 수량 막대 위 % 말풍선
  function pctUI(p) {
    const o = $('pctOut');
    if (!o) return;
    o.textContent = p + '%';
    o.style.left = 'calc(' + p + '% + ' + (8 - p * 0.16) + 'px)';
    o.classList.toggle('off', !(p > 0));
  }
  function announceFills(before) {
    const added = S.fills.length - before;
    if (added <= 0) return;
    for (const f of S.fills.slice(0, Math.min(added, 3)).reverse()) {
      const L = f.side === 'buy';
      toast((f.act || '체결') + ' · ' + (L ? '매수' : '매도'), fq(f.qty) + ' BTC @ ' + fp(f.px) + (f.pnl ? ' · 손익 ' + fs(f.pnl) : '') + (f.maker ? ' · 메이커' : ' · 테이커') + liqTxt(f), f.act === '강제청산' ? 'bad' : 'ok');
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
      if (lq && !lqDone.has(Math.round(lq * 10))) { lqDone.add(Math.round(lq * 10)); ls.push({ price: lq, color: '#f0a33a', title: (p.mode === 'cross' ? '' : nm) + '강제청산가' }); }
      const rb = Engine.roundBreakEven(S, p); if (rb && p.adds + p.reduces > 1) ls.push({ price: rb, color: '#9aa4b2', title: nm + '본전(판)' });
      if (p.lots.length > 1) for (const l of p.lots) ls.push({ price: l.px, color: '#7d8596', title: sideName(p.side) + ' ' + l.n + '차', style: 1, axis: false });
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
  Feed.on('status', (s) => { if (mode !== 'live') return; $('hDot').className = 'dot ' + s; $('hDot').title = { live: '실시간 연결됨', reconnecting: '다시 연결 중', connecting: '연결 중', off: '끊김' }[s] || s; });
  Feed.on('ticker', (d) => { if (mode !== 'live') return; M.tick = d; if (!M.last) setLast(d.last); });
  Feed.on('index', (d) => { if (mode !== 'live') return; M.index = d.index; });
  Feed.on('funding', (d) => { if (mode !== 'live') return; M.fund = d; });
  Feed.on('book', (d) => {
    if (mode !== 'live') return; M.asks = d.asks; M.bids = d.bids; dirtyBook = true;
    // 호가가 걸어 둔 지정가에 닿으면 체결(체결이 드물어도 지정가 매도·매수가 걸려 있지 않게)
    if (catching || !S.orders.length) return;
    Rot.pre(S, nowT());
    const before = S.fills.length;
    if (Engine.crossBook(S, mkt()).length) { announceFills(before); afterChange(); updateOrderInfo(); }
  });
  Feed.on('candle', (b) => { if (mode !== 'live') return; if (b.tf === P.tf && hasChart) Chart.update(b); });
  Feed.on('trade', (d) => {
    if (mode !== 'live') return;
    setLast(d.px);
    M.trades.unshift(d); if (M.trades.length > 60) M.trades.length = 60;
    dirtyTrades = true;
    if (hasChart) Chart.tick(d.px, d.qty, d.ts);
    if (catching) return; // 꺼져 있던 동안을 맞추는 중에는 엔진에 넣지 않음(끝나면 이어서)
    if (S.orders.length || PS().some((p) => p.tp || p.sl)) {
      Rot.pre(S, nowT());
      const before = S.fills.length;
      const done = Engine.onTrade(S, d.px, mkt());
      if (done.length) { announceFills(before); afterChange(); }
    }
    S.seenT = d.ts || Date.now(); dirty = true;
  });
  Feed.on('mark', (d) => {
    if (mode !== 'live') return;
    M.mark = d.mark;
    if (catching) return;
    const before = S.fills.length;
    const r = Engine.onMark(S, d.mark, mkt());
    if (S.fills.length !== before) {
      announceFills(before);
      if (r && r.liq) toast('강제청산(반대매매)되었습니다', '증거금이 0원이 되었어요. 포지션 기록에서 확인하세요.', 'bad');
      afterChange();
    }
    rotPost(d.mark);
    mcWarn(d.mark);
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

  // 순환매 판 손절(⚙ 순환매 규칙): 자동이면 시장가 전량 정리, 꺼져 있으면 판마다 한 번만 경고
  const stopWarned = new Set();
  function rotPost(mark) {
    if (!PS().length) return;
    const R = Rot.cfg(P);
    if (!(R.stopPct > 0)) return;
    const before = S.fills.length;
    for (const x of Rot.post(S, R, mark, mkt())) {
      if (x.done) toast('판 손절(자동)', sideName(x.side) + ' 이번 판 손실이 넣은 돈의 ' + R.stopPct + '%에 닿아 시장가로 전량 정리했어요', 'bad');
      else if (!x.done && x.msg) toast('판 손절 못 함', x.msg, 'bad');
      else {
        const k = S.pos[x.side] && S.pos[x.side].id;
        if (k && !stopWarned.has(k)) { stopWarned.add(k); toast('판 손절 기준에 닿았어요', sideName(x.side) + ' 이번 판 ' + fs(x.rp) + ' USDT · 규칙대로라면 지금 정리(자동 정리는 꺼져 있어요)', 'warn'); }
      }
    }
    if (S.fills.length !== before) { announceFills(before); afterChange(); }
  }
  function afterChange() { Rot.pre(S, nowT()); save(); drawLines(); if (hasChart) Chart.setFills(S.fills); dirtyAcct = true; dirtyTable = true; posKey = ''; }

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
    if (mode === 'replay') { for (const id of ['hChg', 'hHigh', 'hLow', 'hVol', 'hTurn']) $(id).textContent = '-'; }
    else if (t && t.open24h) { const ch = M.last - t.open24h; $('hChg').textContent = fs(ch, 1) + ' (' + fs(ch / t.open24h * 100) + '%)'; $('hChg').className = cls(ch); }
    if (t && mode === 'live') { $('hHigh').textContent = fp(t.high24h); $('hLow').textContent = fp(t.low24h); $('hVol').textContent = big(t.vol24h); $('hTurn').textContent = big(t.turnover24h); }
    $('hMark').textContent = fp(M.mark); $('midMark').textContent = '마크 ' + fp(M.mark);
    $('hIdx').textContent = fp(M.index);
    if (M.fund) {
      $('hFund').textContent = (M.fund.rate * 100).toFixed(4) + '%';
      $('hFund').className = cls(M.fund.rate);
      const left = Math.max(0, M.fund.next - nowT());
      $('hFundT').textContent = hms(left);
    }
    document.title = fp(M.last) + (mode === 'replay' ? ' 재생' : '') + ' BTCUSDT · 코인 선물 모의투자';
  }
  const hms = (ms) => { const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':' + String(x).padStart(2, '0'); };
  function countdown() {
    const ms = Feed.TF_MS[P.tf];
    const left = ms - (nowT() % ms);
    $('cdown').textContent = P.tf === '1d' ? '' : '봉 마감 ' + (left >= 3600e3 ? hms(left) : hms(left).slice(3));
  }
  // 펀딩 시각이 지나면 그때 펀딩비를 계산(앱이 켜져 있을 때만)
  function fundingTick() {
    const f = M.fund;
    if (!f || !f.next) return;
    if (mode !== 'live' || catching) return;
    if (Date.now() >= f.next && (S.lastFundT || 0) < f.next) {
      S.lastFundT = f.next; save();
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
  // 호가는 넉넉히 그리고(위아래로 밀어서 봄), 매도 쪽은 아래(가운데 가격 쪽)부터 보이게 CSS(column-reverse)로 쌓음
  // (줄 수는 drawBook 안에서 40으로 — 그리기 반복이 먼저 돌 수 있어 바깥 상수로 두지 않음)
  function drawBook() {
    const g = parseFloat(P.grp) || 0.1, n = 40;
    const asks = group(M.asks, g, true).slice(0, n), bids = group(M.bids, g, false).slice(0, n);
    let cum = 0; const ac = asks.map((l) => (cum += l[1]));
    let cb = 0; const bc = bids.map((l) => (cb += l[1]));
    const max = Math.max(ac[ac.length - 1] || 0, bc[bc.length - 1] || 0) || 1;
    const mine = new Set(S.orders.filter((o) => o.kind === 'limit').map((o) => g <= 0.1 ? o.px : (o.side === 'sell' ? Math.ceil(o.px / g) * g : Math.floor(o.px / g) * g)));
    const row = (l, c) => '<div class="lv3' + (mine.has(l[0]) ? ' mine' : '') + '" data-px="' + l[0] + '"><i style="width:' + (c / max * 100).toFixed(1) + '%"></i><span>' + fp(l[0]) + '</span><span>' + fq(l[1]) + '</span><span>' + fq(c) + '</span></div>';
    $('asks').innerHTML = asks.map((l, i) => row(l, ac[i])).join(''); // 가까운 가격부터(화면에서는 아래부터 쌓임)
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
  $('inQty').addEventListener('input', () => { $('pct').value = 0; pctUI(0); updateOrderInfo(); });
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
    $('pct').value = p; pctUI(p);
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
    if (q > 0) $('qHint').innerHTML = '≈ ' + fq(q) + ' BTC · 명목 ' + fu(q * pb) + ' USDT · 증거금 ' + fu(q * pb / S.lev) + ' USDT' +
      '<br><span class="lqh" title="증거금이 0원이 되어 반대매매되는 가격">강제청산가 롱 ' + liqPrev('buy', q, pb) + ' · 숏 ' + liqPrev('sell', q, ps) + '</span>';
    else $('qHint').textContent = '';
  }

  function submit(side) {
    if (catching) { toast('잠깐만요', '꺼져 있던 동안의 시세로 맞추는 중이에요', 'warn'); return; }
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
      if (S.fills.length === before) {
        const wait = P.kind === 'limit' ? (side === 'buy' ? ' · 가격이 ' + fp(o.px) + (S.fillRule === 'touch' ? ' 이하로' : ' 아래로') + ' 내려오면 체결' : ' · 가격이 ' + fp(o.px) + (S.fillRule === 'touch' ? ' 이상으로' : ' 위로') + ' 올라가면 체결') : '';
        toast('주문 접수', (P.kind === 'limit' ? '지정가 ' + fp(o.px) : '조건 ' + fp(o.trigPx)) + ' · ' + (side === 'buy' ? '매수 ' : '매도 ') + fq(qty) + ' BTC' + wait, '');
      }
      announceFills(before);
      $('inQty').value = ''; $('pct').value = 0; pctUI(0);
      afterChange(); updateOrderInfo();
    };
    if (P.confirm) {
      openModal('주문 확인', '<div class="row"><span>종류</span><b>' + ({ limit: '지정가', market: '시장가', trigger: '조건부' }[P.kind]) + (close ? ' · 감소 전용' : '') + '</b></div>' +
        '<div class="row"><span>방향</span><b class="' + (side === 'buy' ? 'up' : 'down') + '">' + ordName({ side, reduceOnly: close }) + '</b></div>' +
        (o.px ? '<div class="row"><span>가격</span><b>' + fp(o.px) + '</b></div>' : '') + (o.trigPx ? '<div class="row"><span>조건 가격</span><b>' + fp(o.trigPx) + '</b></div>' : '') +
        '<div class="row"><span>수량</span><b>' + fq(qty) + ' BTC</b></div><div class="row"><span>레버리지</span><b>' + S.lev + 'x ' + (S.mode === 'cross' ? '교차' : '격리') + '</b></div>' +
        (close ? '' : '<div class="row"><span>예상 강제청산가</span><b style="color:var(--warn)">' + liqPrev(side, qty, o.px || o.trigPx || refPx(side) || M.last) + '</b></div>') +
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
    const d0 = new Date(nowT()); d0.setHours(0, 0, 0, 0);
    const today = S.bills.filter((b) => b.t >= d0.getTime() && /손익|수수료|펀딩|청산/.test(b.type)).reduce((a, b) => a + b.amt, 0);
    $('acToday').textContent = fs(today); $('acToday').className = cls(today);
    const inv = Engine.invested(S), tot = eq - inv;
    $('acTotal').textContent = fs(tot) + ' (' + fs(inv > 0 ? tot / inv * 100 : 0) + '%)'; $('acTotal').className = cls(tot);
    $('acInv').textContent = fu(inv);
    updateOrderInfo();
  }
  $('btnReset').onclick = () => {
    openModal((mode === 'replay' ? '재생 계좌' : '실시간 계좌') + ' 초기화', '<p>' + (mode === 'replay' ? '과거 재생' : '실시간') + ' 계좌의 포지션·미체결·기록을 모두 지우고 새 돈으로 시작합니다. 되돌릴 수 없어요.</p>' +
      '<label class="sel">시작 금액(USDT) <input id="rsAmt" inputmode="decimal" value="' + S.seed + '"></label>' +
      '<div class="seg"><button data-a="1000">1,000</button><button data-a="10000">10,000</button></div>' +
      '<button class="go" id="rsGo">새로 시작</button>');
    document.querySelectorAll('[data-a]').forEach((b) => b.onclick = () => { $('rsAmt').value = b.dataset.a; });
    $('rsGo').onclick = () => {
      const a = parse($('rsAmt').value);
      if (!(a >= 10 && a <= 1e8)) { toast('금액 확인', '10 ~ 1억 USDT 사이로 넣어 주세요', 'warn'); return; }
      const keep = { lev: S.lev, mode: S.mode, feeM: S.feeM, feeT: S.feeT, fillRule: S.fillRule, tiers: S.tiers };
      S = Object.assign(Engine.create(a, S.posMode), keep);
      if (mode === 'replay') SR = S; else { SL = S; SL.seenT = Date.now(); SL.lastFundT = Date.now(); }
      posKey = ''; lotsOpen.clear();
      closeModal(); afterChange(); drawModeBtns(); toast('새로 시작', fu(a) + ' USDT', 'ok');
    };
  };

  // ---------- 아래 표 ----------
  let btab = 'pos', posKey = '';
  document.querySelectorAll('[data-bt2]').forEach((b) => b.onclick = () => {
    btab = b.dataset.bt2;
    document.querySelectorAll('[data-bt2]').forEach((x) => x.classList.toggle('on', x === b));
    posKey = ''; dirtyTable = true; RotUI.invalidate(); drawTable();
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
    if (btab === 'rot') return RotUI.draw(v);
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
      v.innerHTML = '<table class="t"><thead><tr><th>종목</th><th>수량(BTC)</th><th>마크 가격</th><th>진입가</th><th>예상 강제청산가</th><th>손익분기</th><th>본전(이번 판)</th><th>평가손익(ROE)</th><th>유지증거금률</th><th>증거금</th><th>빠른 정리</th><th>TP / SL</th><th></th></tr></thead><tbody>' +
        ps.map((p) => {
          const d = p.side, sideC = d === 'long' ? 'var(--up)' : 'var(--down)';
          return '<tr data-ps="' + d + '">' + td('종목', '<span class="side" style="background:' + sideC + '"></span><b>BTCUSDT 무기한</b> ' + sideTxt(d) + ' <span class="tag">' + p.lev + 'x ' + (p.mode === 'cross' ? '교차' : '격리') + '</span>', 'full') +
            td('수량', fq(p.qty), 'n') + td('마크 가격', '<span data-f="mark"></span>', 'n') + td('진입가', fp(p.entry), 'n') + td('예상 강제청산가', '<span data-f="liq" style="color:var(--warn)"></span>', 'n') +
            td('손익분기', '<span data-f="be"></span>', 'n') + td('본전(이번 판)', '<span data-f="rbe"></span>', 'n') + td('평가손익', '<span data-f="upl"></span>', 'n') + td('유지증거금률', '<span data-f="mr"></span>', 'n') +
            td('증거금', '<span data-f="im"></span>' + (p.mode === 'isolated' ? ' <span class="act"><button data-mg="1">±</button></span>' : ''), 'n') +
            '<td class="full" data-l="빠른 정리"><span class="act"><input class="qi" data-qpx="' + d + '" placeholder="가격" inputmode="decimal"><input class="qi" data-qq="' + d + '" placeholder="수량(BTC)" inputmode="decimal"><button data-qc="limit">지정가</button><button data-qc="market">시장가</button><button data-qc="all">전량</button></span></td>' +
            td('TP / SL', '<span class="act"><button data-tpsl="1">' + (p.tp || p.sl ? (p.tp ? fp(p.tp) : '-') + ' / ' + (p.sl ? fp(p.sl) : '-') : '+ 추가') + '</button></span>') +
            '<td class="full"><span class="act"><button data-rev="1" title="' + (S.posMode === 'hedge' ? '이 포지션을 정리하고 같은 수량으로 반대 포지션을 엽니다' : '반대로 두 배 주문') + '">반전</button><button data-lots="1">차수 ' + p.lots.length + (lotsOpen.has(d) ? ' ▴' : ' ▾') + '</button><button data-last="1" title="마지막에 넣은 차수만큼 시장가로 정리">마지막 차수 정리</button><button data-half="1" title="절반을 시장가로 정리(부분 손절) — 교차면 강제청산가도 멀어집니다">절반 정리</button></span></td></tr>' +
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
    if (b.dataset.cx) { Engine.cancel(S, b.dataset.cx, nowT()); toast('주문 취소', '', ''); afterChange(); return; }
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
    } else if (b.dataset.half) {
      const q = Engine.floorQ(p.qty / 2);
      if (!(q >= Engine.QSTEP)) { toast('수량이 너무 작아요', '절반이 0.0001 BTC보다 작습니다', 'warn'); return; }
      r = Engine.place(S, closeOrd(p, { kind: 'market', qty: q, tag: '부분 손절(절반)' }), mkt());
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
      '<p class="note">진입가 ' + fp(p.entry) + ' · 예상 강제청산가 ' + fp(Engine.liqPrice(S, p)) + '</p><button class="go" id="tsGo">저장</button>');
    $('tsGo').onclick = () => {
      const tp = parse($('tpI').value), sl = parse($('slI').value), L = p.side === 'long', ref = M.last || p.entry;
      if (tp > 0 && (L ? tp <= ref : tp >= ref)) { toast('익절 가격 확인', '지금 가격보다 ' + (L ? '높아야' : '낮아야') + ' 해요', 'warn'); return; }
      if (sl > 0 && (L ? sl >= ref : sl <= ref)) { toast('손절 가격 확인', '지금 가격보다 ' + (L ? '낮아야' : '높아야') + ' 해요', 'warn'); return; }
      p.tp = tp > 0 ? tp : null; p.sl = sl > 0 ? sl : null; if (p.sl) p.slEver = true;
      closeModal(); afterChange();
    };
  }
  function marginModal(side) {
    const p = S.pos[side]; if (!p) return;
    openModal(sideName(side) + ' 격리 증거금 조정', '<div class="row"><span>지금 증거금</span><b>' + fu(p.margin) + '</b></div><div class="row"><span>가능 잔고</span><b>' + fu(Engine.available(S, M.mark)) + '</b></div>' +
      '<label class="sel">금액(USDT, 빼려면 -) <input id="mgA" inputmode="decimal"></label><button class="go" id="mgGo">확인</button>');
    $('mgGo').onclick = () => { const r = Engine.addMargin(S, side, parse($('mgA').value), M.mark || M.last, nowT()); if (!r.ok) { toast('안 됨', r.msg, 'bad'); return; } closeModal(); afterChange(); };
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
      const r = Engine.deposit(S, sign * a, mk, nowT());
      if (!r.ok) { toast('안 됨', r.msg, 'bad'); return; }
      closeModal(); afterChange(); toast(sign > 0 ? '충전 완료' : '빼기 완료', fu(a) + ' USDT · 지갑 ' + fu(S.cash), 'ok');
    };
    $('dpGo').onclick = () => go(1);
    $('dpOut').onclick = () => go(-1);
  }
  $('btnDeposit').onclick = depositModal;

  $('btnCancelAll').onclick = () => { if (!S.orders.length) return; Engine.cancelAll(S, nowT()); toast('미체결 모두 취소', '', ''); afterChange(); };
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
  function openModal(title, html, wide) { $('mTitle').textContent = title; $('mBody').innerHTML = html; $('modal').querySelector('.mbox').classList.toggle('wide', !!wide); $('modal').classList.remove('hide'); $('mBody').scrollTop = 0; }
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
      '<button class="go" id="sGo">저장</button>' +
      '<h5>기록 백업</h5><p class="note">이 기기의 기록(실시간·과거 재생 계좌, 설정)을 파일로 저장하거나, 저장해 둔 파일을 불러옵니다. 옛 \'순환매 연습\' 백업 파일을 고르면 순환매 탭 › 옛 순환매 연습 기록에서 볼 수 있어요. 매매 복기 앱에서도 이 파일을 가져올 수 있어요.</p>' +
      '<button class="wbtn" id="bkSave">백업 파일 저장</button><label class="wbtn" style="display:block;text-align:center;cursor:pointer">백업 파일 불러오기<input type="file" id="bkLoad" accept="application/json,.json" hidden></label>');
    $('bkSave').onclick = backupSave;
    $('bkLoad').onchange = () => backupLoad($('bkLoad').files[0]);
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

  // ---------- 기록 백업(파일) ----------
  function backupSave() {
    saveNow();
    const txt = JSON.stringify({ by: 'btcsim', at: Date.now(), S: SL, P, R: SR, RS });
    const u = URL.createObjectURL(new Blob([txt], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = u; a.download = '코인선물모의투자_백업_' + kst(Date.now()).slice(0, 10) + '.json'; a.click();
    setTimeout(() => URL.revokeObjectURL(u), 3000);
    toast('백업 파일 저장', '다운로드 폴더를 확인하세요', 'ok');
  }
  async function backupLoad(f) {
    if (!f) return;
    let txt = '', j = null;
    try { txt = await f.text(); j = JSON.parse(txt); } catch (e) { j = null; }
    if (j && j.btcsim) j = j.btcsim; // 매매 복기 앱에서 내보낸 파일
    if (j && Rot.parseCrot(j)) { // 옛 '순환매 연습' 백업: 따로 보관(이 앱 계좌와 안 섞음)
      try { localStorage.setItem('btcsim-crot-import-v1', txt); } catch (e) { toast('저장 공간이 모자라요', '', 'bad'); return; }
      RotUI.openOld('imp'); toast('옛 순환매 연습 기록 불러옴', '', 'ok'); return;
    }
    if (!j || !j.S || !(j.S.v === 1 || j.S.v === 2) || !Array.isArray(j.S.posHist)) { toast('이 앱 백업 파일이 아니에요', '코인선물모의투자_백업_….json 파일을 골라 주세요', 'bad'); return; }
    const nNow = SL.posHist.length + (SR ? SR.posHist.length : 0), nNew = j.S.posHist.length + (j.R && j.R.posHist ? j.R.posHist.length : 0);
    openModal('백업 파일로 바꾸기', '<p>이 기기의 지금 기록이 파일 내용으로 <b>바뀝니다</b>(끝난 포지션 ' + nNow + '개 → ' + nNew + '개, 파일 저장 시각 ' + (j.at ? kst(j.at) : '알 수 없음') + ').</p><p class="warnline">지금 기록은 되돌릴 수 없어요. 필요하면 먼저 \'백업 파일 저장\'을 해 두세요.</p>' +
      '<button class="go" id="bkGo">바꾸고 새로 시작</button><button class="wbtn sub" id="bkNo">그만두기</button>');
    $('bkNo').onclick = closeModal;
    $('bkGo').onclick = () => {
      try { localStorage.setItem(KEY, JSON.stringify({ S: j.S, P: Object.assign({}, P, j.P || {}), R: j.R || null, RS: j.RS || null })); } catch (e) { toast('저장 공간이 모자라요', '', 'bad'); return; }
      noSave = true; location.reload();
    };
  }

  // ---------- 가상 호가(재생·따라잡기용): 체결가 둘레에 0.1 간격, 층마다 2 BTC ----------
  function fakeBook(px) {
    const a = [], b = [];
    for (let i = 0; i < 20; i++) { a.push([Math.round((px + 0.1 * (i + 1)) * 10) / 10, 2]); b.push([Math.round((px - 0.1 * i) * 10) / 10, 2]); }
    return { asks: a, bids: b };
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const kst = (t) => { const d = new Date(t); return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes()); };
  const durTxt = (ms) => { const m = Math.round(ms / 60e3), h = Math.floor(m / 60), d = Math.floor(h / 24); return d ? d + '일 ' + (h % 24) + '시간' : h ? h + '시간 ' + (m % 60) + '분' : m + '분'; };

  // ---------- 꺼져 있던 동안 따라잡기(오버나잇) ----------
  // 앱이 꺼져 있거나 폰 화면이 꺼져 멈춘 사이의 실제 1분봉(3일 넘으면 15분봉)과 마크 가격 봉으로
  // 지정가 체결·조건부·TP/SL·강제청산을 그 시각 순서대로 맞추고, 그 사이 펀딩비도 실제 값으로 계산한다.
  let catching = false;
  async function catchUp() {
    if (catching || mode !== 'live') return;
    const A = SL, from = A.seenT || 0, now = Date.now();
    if (!from || now - from < 90e3) { A.seenT = now; return; }
    if (!Engine.list(A).length && !A.orders.length) { A.seenT = now; A.lastFundT = Math.max(A.lastFundT || 0, now); return; }
    catching = true;
    const bar = $('catchBar');
    bar.classList.remove('hide');
    const say = (pc) => { bar.textContent = '꺼져 있던 ' + durTxt(now - from) + ' 동안의 실제 시세로 주문·청산·펀딩을 맞추는 중… ' + pc + '%'; };
    say(0);
    const fills0 = A.fills.length, hist0 = A.posHist.length;
    let fundTot = 0, liq = false, err = null;
    try {
      const tf = now - from <= 3 * 86400e3 ? '1m' : '15m', ms = Feed.TF_MS[tf], RR = Rot.cfg(P);
      const fund = await Feed.fundingHist(from, now).catch(() => []);
      let fi = 0;
      const doFunding = (upto, mark) => {
        while (fi < fund.length && fund[fi].t <= upto) {
          const f = fund[fi++];
          if (f.t > (A.lastFundT || 0) && f.t > from && Engine.list(A).length && mark > 0) fundTot += Engine.applyFunding(A, f.rate, mark, f.t);
          A.lastFundT = Math.max(A.lastFundT || 0, f.t);
        }
      };
      let t = Math.floor(from / ms) * ms;
      while (t < now) {
        const [cs, mcs] = await Promise.all([Feed.range(tf, t), Feed.markRange(tf, t).catch(() => [])]);
        if (!cs.length) break;
        const mm = new Map(mcs.map((c) => [c.time, c]));
        for (const c of cs) {
          const m = mm.get(c.time) || c;
          doFunding(c.time, m.open);
          const lp = Replay.pathOf(c), mp = Replay.pathOf(m);
          for (let i = 0; i < 4; i++) {
            const ts = c.time + Math.round(Replay.OFF[i] / 60e3 * ms);
            const mk = Object.assign(fakeBook(lp[i]), { last: lp[i], mark: mp[i], t: ts });
            Rot.pre(A, ts);
            if (A.orders.length || Engine.list(A).some((p) => p.tp || p.sl)) Engine.onTrade(A, lp[i], mk);
            const r = Engine.onMark(A, mp[i], mk);
            if (r && r.liq) liq = true;
            if (RR.autoStop && Engine.list(A).length) Rot.post(A, RR, mp[i], mk);
          }
          A.seenT = c.time + ms;
        }
        t = cs[cs.length - 1].time + ms;
        say(Math.min(99, Math.round((t - from) / Math.max(1, now - from) * 100)));
        if (!Engine.list(A).length && !A.orders.length) break;
        await sleep(120);
      }
      doFunding(now, M.mark || M.last || 0);
    } catch (e) { err = e; }
    A.seenT = Date.now();
    catching = false;
    bar.classList.add('hide');
    afterChange(); drawModeBtns();
    const added = Math.max(0, A.fills.length - fills0);
    if (err) toast('따라잡기 일부 실패', '시세 기록을 받지 못했어요(' + err.message + '). 받은 데까지만 맞췄어요.', 'bad');
    if (!added && !fundTot && !liq) { toast('꺼져 있던 ' + durTxt(now - from) + ' 동안', '체결·청산 없음. 포지션 그대로예요.', 'ok'); return; }
    const rows = A.fills.slice(0, Math.min(added, 50)).map((f) => '<div class="row"><span>' + dtm(f.t) + ' ' + esc(f.act || '') + ' ' + (f.ps ? sideName(f.ps) + ' ' : '') + (f.side === 'buy' ? '매수' : '매도') + ' ' + fq(f.qty) + ' @ ' + fp(f.px) + '</span><b class="' + cls(f.pnl) + '">' + (f.pnl ? fs(f.pnl) : '') + '</b></div>').join('');
    openModal('꺼져 있던 동안 일어난 일', '<p>' + kst(from) + ' ~ ' + kst(now) + ' (' + durTxt(now - from) + ')</p>' +
      (liq ? '<p class="down"><b>강제청산(반대매매)이 있었어요.</b> 포지션 기록에서 확인하세요.</p>' : '') +
      (added ? rows : '<p>체결 없음</p>') + (fundTot ? '<div class="row"><span>펀딩비 합계</span><b class="' + cls(-fundTot) + '">' + fs(-fundTot, 4) + ' USDT</b></div>' : '') +
      '<p class="note">1분 안에서 가격이 움직인 순서는 알 수 없어, 양봉은 시가→저가→고가→종가, 음봉은 시가→고가→저가→종가로 봤어요. 청산은 마크 가격 봉으로 계산했어요.</p><button class="go" id="cuOk">확인</button>');
    $('cuOk').onclick = closeModal;
    hist0;
  }

  // ---------- 과거 차트 재생 연습(실시간 계좌와 따로) ----------
  const FUND_MS = 8 * 3600e3;
  let RF = { next: 0, rates: new Map() }, curMin = null;
  function replayTick(q) {
    const px = q.px, ts = q.ts;
    const bk = fakeBook(px);
    M.asks = bk.asks; M.bids = bk.bids; dirtyBook = true;
    setLast(px); M.mark = q.mark; M.index = q.mark;
    M.trades.unshift({ px, qty: q.qty, ts, side: px >= M.prevLast ? 'buy' : 'sell' }); if (M.trades.length > 60) M.trades.length = 60; dirtyTrades = true;
    const mnt = Math.floor(ts / 60e3) * 60e3;
    if (!curMin || curMin.time !== mnt) curMin = { time: mnt, open: px, high: px, low: px, close: px, volume: 0 };
    curMin.high = Math.max(curMin.high, px); curMin.low = Math.min(curMin.low, px); curMin.close = px; curMin.volume += q.qty;
    if (hasChart) Chart.tick(px, q.qty, ts, true);
    // 펀딩 시각(UTC 0·8·16시)을 지나면 그때 펀딩비
    while (RF.next && ts >= RF.next) {
      const rate = RF.rates.has(RF.next) ? RF.rates.get(RF.next) : 0.0001;
      if (PS().length && (S.lastFundT || 0) < RF.next) {
        const amt = Engine.applyFunding(S, rate, q.mark, RF.next);
        toast('펀딩비 ' + (amt > 0 ? '냄' : '받음'), fu(Math.abs(amt), 4) + ' USDT (' + (rate * 100).toFixed(4) + '%' + (RF.rates.has(RF.next) ? '' : ', 기록 없어 0.01%로 계산') + ')', amt > 0 ? 'warn' : 'ok');
        afterChange();
      }
      S.lastFundT = RF.next; RF.next += FUND_MS;
    }
    M.fund = { rate: RF.rates.has(RF.next) ? RF.rates.get(RF.next) : 0.0001, next: RF.next };
    const before = S.fills.length;
    const mk = Object.assign(bk, { last: px, mark: q.mark, t: ts });
    Rot.pre(S, ts);
    if (S.orders.length || PS().some((p) => p.tp || p.sl)) Engine.onTrade(S, px, mk);
    const r = Engine.onMark(S, q.mark, mk);
    if (S.fills.length !== before) {
      announceFills(before);
      if (r && r.liq) { toast('강제청산(반대매매)되었습니다', '증거금이 0원이 되었어요.', 'bad'); Replay.play(false); }
      afterChange();
    }
    rotPost(q.mark);
    dirtyAcct = true; dirtyHead = true;
  }
  async function histN(tf, end, pages) {
    let out = [];
    let e = end;
    for (let i = 0; i < pages; i++) {
      const b = await Feed.history(tf, e, true);
      if (!b.length) break;
      out = b.concat(out); e = b[0].time;
    }
    return out;
  }
  let rpLoadSeq = 0;
  async function loadReplayChart() {
    if (!hasChart) return;
    const my = ++rpLoadSeq;
    const tf = P.tf, tfMs = Feed.TF_MS[tf], t = Replay.t;
    const b0 = Math.floor(t / tfMs) * tfMs, m0 = Math.floor(t / 60e3) * 60e3;
    $('legend').textContent = '과거 차트 불러오는 중…';
    try {
      const bars = await histN(tf, b0, 3);
      if (b0 < m0) await Replay.fetchM1(b0, m0);
      if (my !== rpLoadSeq) return;
      const parts = Replay.m1Cached(b0, Math.floor(Replay.t / 60e3) * 60e3);
      if (curMin && curMin.time >= b0) parts.push(curMin);
      if (parts.length) bars.push({ time: b0, open: parts[0].open, high: Math.max(...parts.map((x) => x.high)), low: Math.min(...parts.map((x) => x.low)), close: parts[parts.length - 1].close, volume: parts.reduce((a, x) => a + x.volume, 0) });
      Chart.setBars(bars, tfMs, (oldest) => Feed.history(tf, oldest, true));
      Chart.setMA(P.ma); drawLines(); Chart.setFills(S.fills);
      legend(Chart.lastBar(), Chart.maAt(Chart.barsCount - 1));
    } catch (e) { $('legend').textContent = '과거 차트를 받지 못했어요(' + e.message + ')'; }
  }
  function rpClock(t) {
    $('rpClock').textContent = kst(t) + ':' + p2(new Date(t).getSeconds());
    $('rpPlay').textContent = Replay.playing ? '⏸ 멈춤' : '▶ 재생';
    $('rpPlay').classList.toggle('on', Replay.playing);
    $('rpMsg').textContent = Replay.ended ? '지금 시각까지 왔어요' : Replay.waiting ? '과거 시세 받는 중…' : '';
    dirtyHead = true;
  }
  async function enterReplay(startMs, fresh, bal) {
    if (catching) { toast('잠깐만요', '꺼져 있던 동안을 맞추는 중이에요', 'warn'); return; }
    saveNow();
    startMs = Math.floor(startMs / 60e3) * 60e3;
    if (fresh || !SR) {
      const keep = { lev: SL.lev, mode: SL.mode, feeM: SL.feeM, feeT: SL.feeT, fillRule: SL.fillRule, tiers: SL.tiers };
      SR = Object.assign(Engine.create(bal || 10000, SL.posMode), keep);
      SR.lastFundT = startMs;
      RS = { startMs, t: startMs };
    }
    mode = 'replay'; S = SR;
    Feed.stop();
    document.body.classList.add('replaying');
    $('rbar').classList.remove('hide');
    $('hDot').className = 'dot replay'; $('hDot').title = '과거 재생 중';
    $('hSrc').textContent = '과거 재생'; $('fSrc').textContent = 'OKX 과거 1분봉';
    M.asks = []; M.bids = []; M.trades = []; M.last = 0; M.prevLast = 0; M.mark = 0; M.index = 0; M.tick = null; M.fund = null; curMin = null;
    posKey = ''; lotsOpen.clear(); afterChange(); drawModeBtns(); setOC(P.oc);
    RF = { next: Math.ceil((startMs + 1) / FUND_MS) * FUND_MS, rates: new Map() };
    Feed.fundingHist(startMs, Math.min(Date.now(), startMs + 400 * 86400e3)).then((list) => { for (const f of list) RF.rates.set(f.t, f.rate); }).catch(() => {});
    $('rpSpeed').value = String(P.rpSpeed || 60);
    await Replay.start(startMs, {
      onTick: replayTick,
      onClock: (t) => { rpClock(t); if (RS) RS.t = t; },
      onEnd: () => toast('재생 끝', '지금 시각까지 왔어요. 실시간으로 돌아가려면 나가기를 누르세요.', ''),
      onError: (e) => toast('과거 시세를 못 받았어요', e.message + ' · 잠시 뒤 다시 시도합니다', 'warn'),
    }, { speed: P.rpSpeed || 60 });
    Replay.stepTo(startMs); // 시작 시각의 첫 가격을 바로 보여 줌(멈춘 채로도 주문할 수 있게)
    await loadReplayChart();
    toast('과거 재생 시작', kst(startMs) + '부터 · ▶ 재생을 누르세요', 'ok');
  }
  function exitReplay() {
    if (mode !== 'replay') return;
    if (Replay.on) RS = Object.assign({}, RS, { t: Replay.t });
    Replay.stop();
    mode = 'live'; S = SL;
    document.body.classList.remove('replaying');
    $('rbar').classList.add('hide');
    posKey = ''; lotsOpen.clear(); curMin = null;
    saveNow(); afterChange(); drawModeBtns(); setOC(P.oc);
    startFeed();
    catchUp();
  }
  function replayModal() {
    if (mode === 'replay') { exitReplay(); return; }
    const now = Date.now();
    const def = new Date(now - 7 * 86400e3);
    const dIso = def.getFullYear() + '-' + p2(def.getMonth() + 1) + '-' + p2(def.getDate());
    openModal('과거 차트 재생 연습', '<p>고른 시각부터 실제 OKX 1분봉으로 차트·호가·체결을 다시 흘려보내며 연습합니다. <b>실시간 계좌와 따로인 재생 계좌</b>를 씁니다. 재생 중 실시간 계좌는 멈춰 있다가, 나오면 그동안의 시세로 맞춥니다.</p>' +
      (RS && SR ? '<button class="go" id="rpCont">이어서 하기 · ' + kst(RS.t) + ' (재생 계좌 포지션 ' + Engine.list(SR).length + '개 · 지갑 ' + fu(SR.cash) + ' USDT)</button><p class="note">또는 새로 시작:</p>' : '') +
      '<div class="seg"><button data-ago="1">1일 전</button><button data-ago="7">1주 전</button><button data-ago="30">1달 전</button><button data-ago="90">3달 전</button><button data-ago="365">1년 전</button><button data-ago="rand">무작위(최근 2년)</button></div>' +
      '<label class="sel">날짜 <input type="date" id="rpD" value="' + dIso + '" min="2020-03-01" max="' + new Date(now).toISOString().slice(0, 10) + '"></label>' +
      '<label class="sel">시각(한국) <input type="time" id="rpT" value="09:00"></label>' +
      '<label class="sel">재생 계좌 시작 금액(USDT) <input id="rpBal" inputmode="decimal" value="10000"></label>' +
      '<button class="go" id="rpGo">새로 시작</button>');
    document.querySelectorAll('[data-ago]').forEach((b) => b.onclick = () => {
      let t;
      if (b.dataset.ago === 'rand') t = now - (2 * 3600e3 + Math.random() * (730 * 86400e3 - 2 * 3600e3)); else t = now - (+b.dataset.ago) * 86400e3;
      const d = new Date(t);
      $('rpD').value = d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
      $('rpT').value = p2(d.getHours()) + ':' + p2(d.getMinutes());
    });
    if ($('rpCont')) $('rpCont').onclick = () => { closeModal(); enterReplay(RS.t, false); };
    $('rpGo').onclick = () => {
      const t = new Date($('rpD').value + 'T' + ($('rpT').value || '09:00')).getTime();
      const bal = parse($('rpBal').value);
      if (!(t > Date.UTC(2020, 1, 29)) || t > Date.now() - 3600e3) { toast('시각 확인', '2020년 3월 ~ 1시간 전 사이로 골라 주세요', 'warn'); return; }
      if (!(bal >= 10 && bal <= 1e8)) { toast('금액 확인', '10 ~ 1억 USDT 사이로 넣어 주세요', 'warn'); return; }
      closeModal(); enterReplay(t, true, bal);
    };
  }
  $('btnReplay').onclick = replayModal;
  $('rpExit').onclick = exitReplay;
  $('rpPlay').onclick = () => { Replay.play(); rpClock(Replay.t); };
  $('rpSpeed').onchange = () => { P.rpSpeed = +$('rpSpeed').value; Replay.setSpeed(P.rpSpeed); save(); };
  $('rpStep').onclick = () => {
    const ms = Feed.TF_MS[P.tf], to = (Math.floor(Replay.t / ms) + 1) * ms - 1;
    Replay.stepTo(to); rpClock(Replay.t);
    if (Replay.t < to) toast('다음 봉까지 시세를 받는 중', '한 번 더 누르면 이어서 갑니다', '');
  };

  // ---------- 시간봉·보기 ----------
  function setTf(tf) {
    P.tf = tf; save();
    document.querySelectorAll('[data-tf]').forEach((b) => b.classList.toggle('on', b.dataset.tf === tf));
    if (mode === 'replay') { loadReplayChart(); return; }
    Feed.setTf(tf);
    loadChart();
  }
  document.querySelectorAll('[data-tf]').forEach((b) => b.onclick = () => setTf(b.dataset.tf));
  $('tgMA').checked = P.ma; $('tgLines').checked = P.lines; $('tgClick').checked = P.clickPx;
  $('tgMA').onchange = () => { P.ma = $('tgMA').checked; save(); if (hasChart) Chart.setMA(P.ma); };
  $('tgLines').onchange = () => { P.lines = $('tgLines').checked; save(); drawLines(); };
  $('tgClick').onchange = () => { P.clickPx = $('tgClick').checked; save(); };

  function startFeed() {
    if (mode !== 'live') return;
    const name = P.src === 'okx' ? 'OKX' : '바이낸스';
    $('hSrc').textContent = name; $('fSrc').textContent = name + ' 공개 데이터';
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
  catchUp(); // 꺼져 있던 동안 따라잡기
  // 순환매 탭(옛 '순환매 연습' 앱 기능, v0.5.0)
  function showRotTab() { const b = document.querySelector('[data-bt2="rot"]'); if (b) { b.click(); b.scrollIntoView({ block: 'nearest', inline: 'center' }); } document.querySelector('.bottom').scrollIntoView({ block: 'start' }); }
  RotUI.init({
    S: () => S, SR: () => SR, P: () => P, M, mode: () => mode, nowT, mkt, save, toast, openModal, closeModal, afterChange, announceFills, enterReplay,
    catching: () => catching, modalOpen: () => !$('modal').classList.contains('hide'), showRotTab,
    getPx: () => (P.kind === 'limit' && !bbo ? parse($('inPx').value) : NaN),
    setQty: (q) => { if (P.oc === 'close') setOC('open'); $('inQty').value = fromBTC(q); $('pct').value = 0; pctUI(0); updateOrderInfo(); },
    setPx: (px) => { if (P.kind !== 'limit') setKind('limit'); bbo = false; syncBbo(); $('inPx').value = px.toFixed(1); updateOrderInfo(); },
  });
  if (location.hash === '#rot') { // 옛 '순환매 연습' 주소에서 넘어온 경우
    history.replaceState(null, '', location.pathname + location.search);
    setTimeout(showRotTab, 300);
  }
  if (window.updButton) $('upd').innerHTML = 'v' + APP_VERSION + ' ' + window.updButton(APP_VERSION);
  $('upd').insertAdjacentHTML('beforeend', '<a href="../trade-review/" class="btn block" style="margin-top:8px;display:block;text-align:center;text-decoration:none">📊 매매 복기 열기(내 기록 분석)</a>');
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  window.addEventListener('resize', () => { dirtyBook = true; });
  // 화면을 다시 열면 놓친 사이 가격을 따라잡도록 시세를 새로 연결
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || mode !== 'live') return;
    if (Feed.status === 'off' || Feed.status === 'reconnecting') startFeed();
    catchUp();
  });
  // 폰 화면이 꺼져 멈췄다 돌아온 경우 등: 마지막으로 처리한 시세가 90초 넘게 지났으면 따라잡기
  setInterval(() => { if (mode === 'live' && !catching && SL.seenT && Date.now() - SL.seenT > 90e3 && (Engine.list(SL).length || SL.orders.length)) catchUp(); }, 5000);
  window.__sim = { get S() { return S; }, get SL() { return SL; }, get SR() { return SR; }, get mode() { return mode; }, M, Engine, Replay, catchUp };
})();
