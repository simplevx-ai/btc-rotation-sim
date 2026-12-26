// 화면 연결: 시세 → 차트·호가·엔진, 주문 패널, 계좌, 아래 표, 설정
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const KEY = 'btcsim-v1';
  const INST = Engine.INST, KEYS = Engine.KEYS;
  const iOf = Engine.instOf;

  // ---------- 저장 ----------
  // S = 지금 보고 있는 계좌(실시간이면 SL, 과거 재생이면 SR), P = 화면 설정, RS = 재생 위치
  let S, SL, SR = null, RS = null, P;
  const defP = { src: 'okx', tf: '15m', inst: 'BTC', unit: 'COIN', grpBy: {}, kind: 'limit', oc: 'open', ma: true, lines: true, clickPx: true, color: 'okx', confirm: false, sound: true, grp: '0.1', lastFunding: 0, rpSpeed: 60 };
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (raw && raw.S && (raw.S.v === 1 || raw.S.v === 2)) {
      SL = Engine.migrate(raw.S); P = Object.assign({}, defP, raw.P);
      if (raw.R && raw.R.v) SR = Engine.migrate(raw.R);
      if (raw.RS && raw.RS.t) RS = raw.RS;
    }
  } catch (e) { /* 새로 시작 */ }
  if (!SL) { SL = Engine.create(10000, 'hedge'); P = Object.assign({}, defP); }
  if (SL.fundT.BTC == null) SL.fundT.BTC = SL.lastFundT != null ? SL.lastFundT : (P.lastFunding || 0);
  // v0.6.0: 종목 여러 개 — 화면 설정 옮기기(수량 단위 'BTC' → 'COIN', 호가 묶기는 종목마다)
  if (!INST[P.inst]) P.inst = 'BTC';
  if (P.unit === 'BTC') P.unit = 'COIN';
  if (!P.grpBy || typeof P.grpBy !== 'object') P.grpBy = {};
  if (P.grpBy.BTC == null && P.grp) P.grpBy.BTC = P.grp;
  S = SL;
  let mode = 'live'; // 'live' | 'replay'
  const nowT = () => (mode === 'replay' ? Replay.t : Date.now());
  const PS = () => Engine.list(S); // 모든 종목 포지션들(롱·숏)
  const PSI = () => Engine.list(S, P.inst); // 보고 있는 종목 포지션들
  const SP = () => INST[P.inst];
  // 포지션·미체결 주문이 있는 종목(재생·따라잡기에서 함께 받을 종목)
  const activeInsts = (A) => KEYS.filter((k) => Engine.list(A, k).length || A.orders.some((o) => iOf(o) === k));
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

  // ---------- 숫자 모양(가격·수량 소수 자리는 종목마다: k 없으면 보고 있는 종목) ----------
  const dOf = (k) => (INST[k || P.inst] || INST.BTC).dec;
  const qOf = (k) => (INST[k || P.inst] || INST.BTC).qdec;
  const fp = (x, k) => (x == null || !isFinite(x)) ? '-' : x.toLocaleString('en-US', { minimumFractionDigits: dOf(k), maximumFractionDigits: dOf(k) });
  const fu = (x, d = 2) => (x == null || !isFinite(x)) ? '-' : x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  const fq = (x, k) => (x == null || !isFinite(x)) ? '-' : x.toFixed(qOf(k));
  const pxIn = (x, k) => (x > 0 ? Engine.roundPx(x, k || P.inst, 0).toFixed(dOf(k)) : ''); // 입력 칸에 넣을 가격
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
  // M = 보고 있는 종목(호가·체결·차트까지), X = 네 종목 모두의 최근가·최우선 호가·마크·펀딩
  const M = { last: 0, prevLast: 0, mark: 0, index: 0, asks: [], bids: [], tick: null, fund: null, trades: [] };
  const blankX = () => { const o = {}; for (const k of KEYS) o[k] = { last: 0, bid: 0, ask: 0, mark: 0, fund: null, tick: null }; return o; };
  let X = blankX();
  const lastFor = (k) => (k === P.inst && M.last ? M.last : X[k].last || X[k].mark || 0);
  const markFor = (k) => (k === P.inst && (M.mark || M.last) ? (M.mark || M.last) : X[k].mark || (S.mk && S.mk[k]) || X[k].last || 0);
  // 그 종목 시장(엔진에 넘김). 보고 있는 종목은 실제 호가창, 다른 종목은 최우선 호가(없으면 최근가) 한 줄
  function mkt(k) {
    k = k || P.inst;
    if (k === P.inst) return { inst: k, asks: M.asks, bids: M.bids, last: M.last, mark: M.mark || M.last, t: nowT() };
    const x = X[k], last = x.last || x.mark;
    return { inst: k, asks: [[x.ask || last, 1e9]], bids: [[x.bid || last, 1e9]], last, mark: x.mark || last, t: nowT() };
  }
  // 종목별 마크 가격(계좌 계산용): 계좌에 저장된 마지막 마크 + 보고 있는 종목 지금 마크
  const MK = () => { const o = Object.assign({}, S.mk); const m = M.mark || M.last; if (m > 0) o[P.inst] = m; return o; };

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
  function mcWarn() {
    const mr = Engine.marginRatio(S, MK());
    if (mr != null && mr < 1) {
      if (!mcWarned) { mcWarned = true; toast('유지증거금률 100% 아래예요', '실제 거래소라면 지금 강제청산돼요. 이 앱은 증거금이 0원이 될 때만 청산해요.', 'warn'); }
    } else mcWarned = false;
  }
  // 체결 알림에 붙일 지금 강제청산가
  function liqTxt(f) {
    const k = iOf(f);
    const p = f.act === '강제청산' ? null : Engine.posOf(S, k)[f.ps];
    const lp = p && Engine.liqPrice(S, p, MK());
    return p ? ' · 강제청산가 ' + (lp ? fp(lp, k) : '없음') : '';
  }
  // 주문 전 강제청산가 미리 보기(체결되면 이 가격에서 0원)
  function liqPrev(side, q, px) {
    const v = Engine.previewLiq(S, side, q, px, P.inst, MK());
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
      const k = iOf(f);
      toast((f.act || '체결') + ' · ' + k + ' ' + (L ? '매수' : '매도'), fq(f.qty, k) + ' ' + k + ' @ ' + fp(f.px, k) + (f.pnl ? ' · 손익 ' + fs(f.pnl) : '') + (f.maker ? ' · 메이커' : ' · 테이커') + liqTxt(f), f.act === '강제청산' ? 'bad' : 'ok');
      beep(L);
    }
    seenFills = S.fills[0].t + ':' + S.fills.length;
    void seenFills;
  }

  // ---------- 차트 ----------
  const COLORS = { okx: { up: '#25a750', down: '#ca3f64' }, kr: { up: '#f6465d', down: '#3b82f6' } };
  document.body.className = P.color === 'kr' ? 'c-kr' : 'c-okx';
  if (!window.LightweightCharts) {
    $('chart').innerHTML = '<div class="empty">차트 프로그램을 받지 못했어요. 인터넷 연결을 확인해 주세요.<br><button type="button" class="reset" onclick="location.reload()" style="margin-top:12px;min-height:44px;padding:0 18px;border:1px solid #555;border-radius:10px;background:#222;color:#fff;font-size:15px">다시 불러오기</button></div>';
  }
  const hasChart = !!window.LightweightCharts;
  if (hasChart) Chart.init($('chart'), { colors: COLORS[P.color] || COLORS.okx });

  let loadSeq = 0;
  async function loadChart() {
    const my = ++loadSeq;
    if (!hasChart) return;
    $('legend').textContent = '차트 불러오는 중…';
    try {
      const k = P.inst;
      const bars = await Feed.history(P.tf, 0, false, k);
      if (my !== loadSeq || k !== P.inst) return;
      if (!bars.length) throw new Error('봉 자료가 비어 있어요');
      Chart.setBars(bars, Feed.TF_MS[P.tf], (oldest) => Feed.history(P.tf, oldest, false, k));
      Chart.setMA(P.ma);
      drawLines(); Chart.setFills(fillsI());
      legend(Chart.lastBar(), Chart.maAt(Chart.barsCount - 1));
    } catch (e) {
      if (my !== loadSeq) return; // 그 사이 다른 차트로 바뀌었으면 옛 실패는 무시
      $('legend').textContent = '차트를 받지 못했어요(' + e.message + '). 잠시 뒤 다시 시도합니다.';
      setTimeout(() => { if (my === loadSeq) loadChart(); }, 5000);
    }
  }
  function legend(b, mas) {
    if (!b) return;
    const ch = b.close - b.open, pc = ch / b.open * 100;
    let h = '<b>' + P.inst + 'USDT · ' + tfName(P.tf) + '</b>시 <span class="' + cls(ch) + '">' + fp(b.open) + '</span> 고 <span class="' + cls(ch) + '">' + fp(b.high) + '</span> 저 <span class="' + cls(ch) + '">' + fp(b.low) + '</span> 종 <span class="' + cls(ch) + '">' + fp(b.close) + '</span> <span class="' + cls(ch) + '">' + fs(ch, dOf()) + ' (' + fs(pc) + '%)</span> 량 ' + big(b.volume);
    if (P.ma && mas) h += '  ' + mas.filter(Boolean).map((m) => '<span style="color:' + m.c + '">MA' + m.n + ' ' + fp(m.v) + '</span>').join(' ');
    $('legend').innerHTML = h;
  }
  const tfName = (t) => ({ '1m': '1분', '3m': '3분', '5m': '5분', '15m': '15분', '30m': '30분', '1h': '1시간', '4h': '4시간', '1d': '일봉' }[t]);
  if (hasChart) {
    let hoverOn = false;
    Chart.onHover((b, mas) => { hoverOn = true; legend(b, mas); });
    Chart.onClickPrice((px) => {
      if (!P.clickPx || P.oc === 'close' && P.kind === 'market') return;
      if (P.kind === 'limit') { bbo = false; syncBbo(); $('inPx').value = pxIn(px); toast('가격 넣음', fp(px) + ' USDT', ''); }
      else if (P.kind === 'trigger') { $('inTrig').value = pxIn(px); toast('조건 가격 넣음', fp(px) + ' USDT', ''); }
      updateOrderInfo();
    });
    void hoverOn;
  }

  function drawLines() {
    if (!hasChart) return;
    if (!P.lines) { Chart.setLines([]); return; }
    const c = COLORS[P.color] || COLORS.okx;
    const ls = [];
    const many = PSI().length > 1, mks = MK();
    const lqDone = new Set();
    for (const p of PSI()) { // 차트에는 보고 있는 종목 것만
      const nm = many ? sideName(p.side) + ' ' : '';
      ls.push({ price: p.entry, color: p.side === 'long' ? c.up : c.down, title: sideName(p.side) + ' ' + fq(p.qty), style: 0 });
      const lq = Engine.liqPrice(S, p, mks);
      if (lq && !lqDone.has(fp(lq))) { lqDone.add(fp(lq)); ls.push({ price: lq, color: '#f0a33a', title: (p.mode === 'cross' ? '' : nm) + '강제청산가' }); }
      const rb = Engine.roundBreakEven(S, p); if (rb && p.adds + p.reduces > 1) ls.push({ price: rb, color: '#9aa4b2', title: nm + '본전(판)' });
      if (p.lots.length > 1) for (const l of p.lots) ls.push({ price: l.px, color: '#7d8596', title: sideName(p.side) + ' ' + l.n + '차', style: 1, axis: false });
      if (p.tp) ls.push({ price: p.tp, color: c.up, title: nm + 'TP' });
      if (p.sl) ls.push({ price: p.sl, color: c.down, title: nm + 'SL' });
    }
    for (const o of S.orders) {
      if (iOf(o) !== P.inst) continue;
      const px = o.kind === 'limit' ? o.px : o.trigPx;
      ls.push({ price: px, color: o.side === 'buy' ? c.up : c.down, title: (o.kind === 'limit' ? '지정 ' : '조건 ') + ordName(o) + ' ' + fq(o.qty - o.filled), style: 2 });
    }
    Chart.setLines(ls);
  }

  // ---------- 시세 받기 ----------
  Feed.on('status', (s) => { if (mode !== 'live') return; $('hDot').className = 'dot ' + s; $('hDot').title = { live: '실시간 연결됨', reconnecting: '다시 연결 중', connecting: '연결 중', off: '끊김' }[s] || s; });
  // 네 종목 시세(최근가·최우선 호가). 보고 있지 않은 종목은 이 시세로 지정가·조건부·TP/SL을 계산한다.
  Feed.on('ticker', (d) => {
    if (mode !== 'live') return;
    const x = X[d.inst]; if (!x) return;
    x.tick = d; x.last = d.last; if (d.bid > 0) x.bid = d.bid; if (d.ask > 0) x.ask = d.ask;
    if (d.inst === P.inst) { M.tick = d; if (!M.last) setLast(d.last); return; }
    otherTick(d.inst, d.last);
    if (!$('instPick').classList.contains('hide')) pickNums();
  });
  function otherTick(k, px) {
    if (catching || !(px > 0)) return;
    if (!S.orders.some((o) => iOf(o) === k) && !Engine.list(S, k).some((p) => p.tp || p.sl)) return;
    Rot.pre(S, nowT());
    const before = S.fills.length, m = mkt(k);
    Engine.crossBook(S, m);
    Engine.onTrade(S, px, m);
    if (S.fills.length !== before) { announceFills(before); afterChange(); }
  }
  Feed.on('index', (d) => { if (mode !== 'live' || d.inst !== P.inst) return; M.index = d.index; });
  Feed.on('funding', (d) => { if (mode !== 'live' || !X[d.inst]) return; X[d.inst].fund = d; if (d.inst === P.inst) M.fund = d; });
  Feed.on('book', (d) => {
    if (mode !== 'live' || d.inst !== P.inst) return; M.asks = d.asks; M.bids = d.bids; dirtyBook = true;
    // 호가가 걸어 둔 지정가에 닿으면 체결(체결이 드물어도 지정가 매도·매수가 걸려 있지 않게)
    if (catching || !S.orders.length) return;
    Rot.pre(S, nowT());
    const before = S.fills.length;
    if (Engine.crossBook(S, mkt()).length) { announceFills(before); afterChange(); updateOrderInfo(); }
  });
  Feed.on('candle', (b) => { if (mode !== 'live' || b.inst !== P.inst) return; if (b.tf === P.tf && hasChart) Chart.update(b); });
  Feed.on('trade', (d) => {
    if (mode !== 'live' || d.inst !== P.inst) return;
    setLast(d.px); X[P.inst].last = d.px;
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
  // 마크 가격(네 종목 모두): 교차 강제청산은 모든 종목 손익을 합쳐서 본다
  Feed.on('mark', (d) => {
    if (mode !== 'live') return;
    const x = X[d.inst]; if (!x) return;
    x.mark = d.mark;
    if (d.inst === P.inst) M.mark = d.mark;
    if (catching) return;
    const before = S.fills.length;
    const r = Engine.onMark(S, d.mark, mkt(d.inst));
    if (S.fills.length !== before) {
      announceFills(before);
      if (r && r.liq) toast('강제청산(반대매매)되었습니다', '증거금이 0원이 되었어요. 포지션 기록에서 확인하세요.', 'bad');
      afterChange();
    }
    rotPost(d.inst, d.mark);
    mcWarn();
    dirtyAcct = true;
  });
  function setLast(px) {
    const first = !M.last;
    M.prevLast = M.last || px; M.last = px; dirtyHead = true;
    if (first) { // 첫 가격이 오면 비어 있는 가격 칸 채우기
      if (P.kind === 'limit' && !bbo && !$('inPx').value) $('inPx').value = pxIn(px);
      if (P.kind === 'trigger' && !$('inTrig').value) $('inTrig').value = pxIn(px);
    }
  }

  // 순환매 판 손절(⚙ 순환매 규칙): 자동이면 시장가 전량 정리, 꺼져 있으면 판마다 한 번만 경고
  const stopWarned = new Set();
  function rotPost(k, mark) {
    if (!Engine.list(S, k).length) return;
    const R = Rot.cfg(P);
    if (!(R.stopPct > 0)) return;
    const before = S.fills.length;
    for (const x of Rot.post(S, R, mark, mkt(k))) {
      if (x.done) toast('판 손절(자동)', k + ' ' + sideName(x.side) + ' 이번 판 손실이 넣은 돈의 ' + R.stopPct + '%에 닿아 시장가로 전량 정리했어요', 'bad');
      else if (!x.done && x.msg) toast('판 손절 못 함', x.msg, 'bad');
      else {
        const pp = Engine.posOf(S, k)[x.side], id = pp && pp.id;
        if (id && !stopWarned.has(id)) { stopWarned.add(id); toast('판 손절 기준에 닿았어요', k + ' ' + sideName(x.side) + ' 이번 판 ' + fs(x.rp) + ' USDT · 규칙대로라면 지금 정리(자동 정리는 꺼져 있어요)', 'warn'); }
      }
    }
    if (S.fills.length !== before) { announceFills(before); afterChange(); }
  }
  function afterChange() {
    Rot.pre(S, nowT()); save(); drawLines(); if (hasChart) Chart.setFills(fillsI()); dirtyAcct = true; dirtyTable = true; posKey = '';
    if (mode === 'replay' && Replay.on) Replay.setInsts(P.inst, activeInsts(S)); // 포지션·주문이 있는 종목은 재생에서도 함께 받기
  }
  const fillsI = () => S.fills.filter((f) => iOf(f) === P.inst); // 차트 표시는 보고 있는 종목 체결만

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
  setInterval(() => { drawAcct(); drawTable(); drawHead(true); countdown(); fundingTick(); if (!$('instPick').classList.contains('hide')) pickNums(); }, 400);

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
    else if (t && t.open24h) { const ch = M.last - t.open24h; $('hChg').textContent = fs(ch, dOf()) + ' (' + fs(ch / t.open24h * 100) + '%)'; $('hChg').className = cls(ch); }
    if (t && mode === 'live') { $('hHigh').textContent = fp(t.high24h); $('hLow').textContent = fp(t.low24h); $('hVol').textContent = big(t.vol24h); $('hTurn').textContent = big(t.turnover24h); }
    $('hMark').textContent = fp(M.mark); $('midMark').textContent = '마크 ' + fp(M.mark);
    $('hIdx').textContent = fp(M.index);
    if (M.fund) {
      $('hFund').textContent = (M.fund.rate * 100).toFixed(4) + '%';
      $('hFund').className = cls(M.fund.rate);
      const left = Math.max(0, M.fund.next - nowT());
      $('hFundT').textContent = hms(left);
    }
    document.title = fp(M.last) + (mode === 'replay' ? ' 재생' : '') + ' ' + P.inst + 'USDT · 코인 선물 모의투자';
  }
  const hms = (ms) => { const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':' + String(x).padStart(2, '0'); };
  function countdown() {
    const ms = Feed.TF_MS[P.tf];
    const left = ms - (nowT() % ms);
    $('cdown').textContent = P.tf === '1d' ? '' : '봉 마감 ' + (left >= 3600e3 ? hms(left) : hms(left).slice(3));
  }
  // 펀딩 시각이 지나면 그때 펀딩비를 계산(앱이 켜져 있을 때만, 종목마다 그 종목 펀딩비로)
  function fundingTick() {
    if (mode !== 'live' || catching) return;
    for (const k of KEYS) {
      const f = X[k].fund;
      if (!f || !f.next) continue;
      if (Date.now() >= f.next && (S.fundT[k] || 0) < f.next) {
        S.fundT[k] = f.next; save();
        const mk = markFor(k);
        if (Engine.list(S, k).length && mk) {
          const amt = Engine.applyFunding(S, f.rate, mk, f.next, k);
          toast(k + ' 펀딩비 ' + (amt > 0 ? '냄' : '받음'), fu(Math.abs(amt), 4) + ' USDT (' + (f.rate * 100).toFixed(4) + '%)', amt > 0 ? 'warn' : 'ok');
          afterChange();
        }
      }
    }
  }

  // ---------- 호가창 ----------
  // 호가 묶기: 묶는 단위가 그 종목 가격 단위(틱)면 그대로
  const grpOf = () => { const g = +P.grpBy[P.inst]; return SP().grp.includes(g) ? g : SP().grp[0]; };
  const gKey = (px, g, isAsk) => +((isAsk ? Math.ceil(px / g - 1e-9) : Math.floor(px / g + 1e-9)) * g).toFixed(dOf());
  function group(levels, g, isAsk) {
    if (g <= SP().tick * 1.0001) return levels.map((l) => [l[0], l[1]]);
    const m = new Map();
    for (const [px, q] of levels) { const k = gKey(px, g, isAsk); m.set(k, (m.get(k) || 0) + q); }
    return [...m.entries()].sort((a, b) => isAsk ? a[0] - b[0] : b[0] - a[0]);
  }
  // 호가는 넉넉히 그리고(위아래로 밀어서 봄), 매도 쪽은 아래(가운데 가격 쪽)부터 보이게 CSS(column-reverse)로 쌓음
  // (줄 수는 drawBook 안에서 40으로 — 그리기 반복이 먼저 돌 수 있어 바깥 상수로 두지 않음)
  function drawBook() {
    const g = grpOf(), n = 40;
    const asks = group(M.asks, g, true).slice(0, n), bids = group(M.bids, g, false).slice(0, n);
    let cum = 0; const ac = asks.map((l) => (cum += l[1]));
    let cb = 0; const bc = bids.map((l) => (cb += l[1]));
    const max = Math.max(ac[ac.length - 1] || 0, bc[bc.length - 1] || 0) || 1;
    const mine = new Set(S.orders.filter((o) => o.kind === 'limit' && iOf(o) === P.inst).map((o) => g <= SP().tick * 1.0001 ? o.px : gKey(o.px, g, o.side === 'sell')));
    const row = (l, c) => '<div class="lv3' + (mine.has(l[0]) ? ' mine' : '') + '" data-px="' + l[0] + '"><i style="width:' + (c / max * 100).toFixed(1) + '%"></i><span>' + fp(l[0]) + '</span><span>' + fq(l[1]) + '</span><span>' + fq(c) + '</span></div>';
    $('asks').innerHTML = asks.map((l, i) => row(l, ac[i])).join(''); // 가까운 가격부터(화면에서는 아래부터 쌓임)
    $('bids').innerHTML = bids.map((l, i) => row(l, bc[i])).join('');
    const tb = cb, ta = cum, tot = tb + ta || 1;
    $('rB').textContent = 'B ' + (tb / tot * 100).toFixed(1) + '%'; $('rS').textContent = (ta / tot * 100).toFixed(1) + '% S';
    $('rBar').style.width = (tb / tot * 100).toFixed(1) + '%';
  }
  $('grp').onchange = () => { P.grpBy[P.inst] = +$('grp').value; save(); drawBook(); };
  document.querySelector('.bookp').addEventListener('click', (e) => {
    const r = e.target.closest('.lv3[data-px]');
    if (!r || !$('tradesView').classList.contains('hide') && false) return;
    if (!r) return;
    if (P.kind === 'market') setKind('limit');
    bbo = false; syncBbo();
    if (P.kind === 'trigger') $('inTrig').value = pxIn(+r.dataset.px); else $('inPx').value = pxIn(+r.dataset.px);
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
    if (k === 'limit' && !$('inPx').value && M.last) $('inPx').value = pxIn(M.last);
    if (k === 'trigger' && !$('inTrig').value && M.last) $('inTrig').value = pxIn(M.last);
    updateOrderInfo();
  }
  document.querySelectorAll('[data-oc]').forEach((b) => b.onclick = () => setOC(b.dataset.oc));
  document.querySelectorAll('[data-k]').forEach((b) => b.onclick = () => setKind(b.dataset.k));
  function syncBbo() { $('bbo').classList.toggle('on', bbo); $('inPx').disabled = bbo; if (bbo) $('inPx').value = ''; $('inPx').placeholder = bbo ? '최우선 호가' : ''; }
  $('bbo').onclick = () => { bbo = !bbo; syncBbo(); updateOrderInfo(); };
  $('inPx').addEventListener('input', updateOrderInfo);
  $('inQty').addEventListener('input', () => { $('pct').value = 0; pctUI(0); updateOrderInfo(); });
  $('chkTpsl').onchange = () => { $('tpslBox').classList.toggle('hide', !$('chkTpsl').checked); };
  // 수량 단위: 코인(BTC·ETH·SOL·XRP) · USDT · 계약(OKX 1계약 = 종목마다 다름)
  const UNITS = ['COIN', 'USDT', '계약'];
  const unitName = () => (P.unit === 'COIN' ? P.inst : P.unit);
  $('unitBtn').onclick = () => {
    const q = qtyBTC('buy');
    P.unit = UNITS[(UNITS.indexOf(P.unit) + 1) % UNITS.length]; save();
    $('unitBtn').textContent = unitName();
    if (q > 0) $('inQty').value = fromBTC(q);
    updateOrderInfo();
  };
  const refPx = (side) => {
    if (P.kind === 'limit') return bbo ? (side === 'buy' ? (M.bids[0] || [])[0] : (M.asks[0] || [])[0]) : parse($('inPx').value);
    if (P.kind === 'trigger') return parse($('inTrig').value);
    return side === 'buy' ? ((M.asks[0] || [])[0] || M.last) : ((M.bids[0] || [])[0] || M.last);
  };
  // 입력 칸 수량 → 코인 수(이름은 옛 그대로)
  function qtyBTC(side) {
    const v = parse($('inQty').value);
    if (!(v > 0)) return 0;
    if (P.unit === 'COIN') return v;
    if (P.unit === '계약') return v * SP().ct;
    const px = refPx(side) || M.last;
    return px > 0 ? v / px : 0;
  }
  function fromBTC(q) {
    if (P.unit === 'COIN') return Engine.floorQ(q, P.inst).toFixed(qOf());
    if (P.unit === '계약') return (Engine.floorQ(q, P.inst) / SP().ct).toFixed(2);
    return (q * (refPx('buy') || M.last)).toFixed(2);
  }
  function setPct(p) {
    $('pct').value = p; pctUI(p);
    let q;
    if (P.oc === 'close') { const ps = PSI(); q = ps.length ? Math.max(...ps.map((x) => x.qty)) * p / 100 : 0; }
    else {
      const px = refPx('buy') || M.last, lev = Engine.levOf(S, P.inst);
      q = px > 0 ? Engine.available(S, Engine.marksWith(S, P.inst, M.mark || px)) * lev / (px * (1 + lev * S.feeT)) * p / 100 : 0;
    }
    $('inQty').value = q > 0 ? fromBTC(Engine.floorQ(q, P.inst)) : '';
    updateOrderInfo();
  }
  $('pct').addEventListener('input', () => setPct(+$('pct').value));
  document.querySelectorAll('.pticks i').forEach((i) => i.onclick = () => setPct(+i.dataset.p));

  function updateOrderInfo() {
    const mk = MK(), k = P.inst;
    $('avail').textContent = fu(Engine.available(S, mk)) + ' USDT';
    if (!M.last) return;
    if (P.oc === 'close') {
      const B = Engine.posOf(S, k), L = B.long, Sh = B.short;
      $('maxBuy').textContent = Sh ? '최대 ' + fq(Sh.qty) : '숏 포지션 없음';
      $('maxSell').textContent = L ? '최대 ' + fq(L.qty) : '롱 포지션 없음';
      $('btnBuy').disabled = !Sh; $('btnSell').disabled = !L;
      $('qHint').textContent = L || Sh ? (L ? '롱 ' + fq(L.qty) : '') + (L && Sh ? ' · ' : '') + (Sh ? '숏 ' + fq(Sh.qty) : '') + ' ' + k + ' · 감소 전용' : '정리할 ' + k + ' 포지션이 없습니다';
      return;
    }
    $('btnBuy').disabled = false; $('btnSell').disabled = false;
    const pb = refPx('buy') || M.last, ps = refPx('sell') || M.last;
    $('maxBuy').textContent = '최대 ' + fq(Engine.maxQty(S, 'buy', pb, mk, undefined, false, k));
    $('maxSell').textContent = '최대 ' + fq(Engine.maxQty(S, 'sell', ps, mk, undefined, false, k));
    const q = qtyBTC('buy');
    if (q > 0) $('qHint').innerHTML = '≈ ' + fq(q) + ' ' + k + ' · 명목 ' + fu(q * pb) + ' USDT · 증거금 ' + fu(q * pb / Engine.levOf(S, k)) + ' USDT' +
      '<br><span class="lqh" title="증거금이 0원이 되어 반대매매되는 가격">강제청산가 롱 ' + liqPrev('buy', q, pb) + ' · 숏 ' + liqPrev('sell', q, ps) + '</span>';
    else $('qHint').textContent = '';
  }

  function submit(side) {
    if (catching) { toast('잠깐만요', '꺼져 있던 동안의 시세로 맞추는 중이에요', 'warn'); return; }
    if (!M.last) { toast('아직 시세가 없어요', '연결될 때까지 잠깐 기다려 주세요', 'warn'); return; }
    const close = P.oc === 'close';
    const k = P.inst;
    let qty = Engine.floorQ(qtyBTC(side), k);
    const tgt = close ? Engine.posOf(S, k)[side === 'buy' ? 'short' : 'long'] : null;
    if (tgt && qty > tgt.qty) qty = tgt.qty;
    if (!(qty > 0)) { toast('수량을 넣어 주세요', '', 'warn'); return; }
    const o = { inst: k, kind: P.kind, side, qty, reduceOnly: close };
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
      if (P.inst !== k) { toast('종목이 바뀌었어요', '다시 주문해 주세요', 'warn'); return; }
      const r = Engine.place(S, o, mkt(k));
      if (!r.ok) { toast('주문 안 됨', r.msg, 'bad'); return; }
      if (S.fills.length === before) {
        const wait = P.kind === 'limit' ? (side === 'buy' ? ' · 가격이 ' + fp(o.px) + (S.fillRule === 'touch' ? ' 이하로' : ' 아래로') + ' 내려오면 체결' : ' · 가격이 ' + fp(o.px) + (S.fillRule === 'touch' ? ' 이상으로' : ' 위로') + ' 올라가면 체결') : '';
        toast('주문 접수', (P.kind === 'limit' ? '지정가 ' + fp(o.px) : '조건 ' + fp(o.trigPx)) + ' · ' + (side === 'buy' ? '매수 ' : '매도 ') + fq(qty) + ' ' + k + wait, '');
      }
      announceFills(before);
      $('inQty').value = ''; $('pct').value = 0; pctUI(0);
      afterChange(); updateOrderInfo();
    };
    if (P.confirm) {
      openModal('주문 확인 · ' + k + 'USDT', '<div class="row"><span>종류</span><b>' + ({ limit: '지정가', market: '시장가', trigger: '조건부' }[P.kind]) + (close ? ' · 감소 전용' : '') + '</b></div>' +
        '<div class="row"><span>방향</span><b class="' + (side === 'buy' ? 'up' : 'down') + '">' + ordName({ side, reduceOnly: close }) + '</b></div>' +
        (o.px ? '<div class="row"><span>가격</span><b>' + fp(o.px) + '</b></div>' : '') + (o.trigPx ? '<div class="row"><span>조건 가격</span><b>' + fp(o.trigPx) + '</b></div>' : '') +
        '<div class="row"><span>수량</span><b>' + fq(qty) + ' ' + k + '</b></div><div class="row"><span>레버리지</span><b>' + Engine.levOf(S, k) + 'x ' + (Engine.modeOf(S, k) === 'cross' ? '교차' : '격리') + '</b></div>' +
        (close ? '' : '<div class="row"><span>예상 강제청산가</span><b style="color:var(--warn)">' + liqPrev(side, qty, o.px || o.trigPx || refPx(side) || M.last) + '</b></div>') +
        '<button class="go" id="mGo">주문하기</button>');
      $('mGo').onclick = () => { closeModal(); go(); };
    } else go();
  }
  $('btnBuy').onclick = () => submit('buy');
  $('btnSell').onclick = () => submit('sell');

  // ---------- 레버리지·교차/격리 ----------
  function levModal(focusMode) {
    const k = P.inst, ps = PSI();
    let lev = Engine.levOf(S, k), mode = ps.length ? ps[0].mode : Engine.modeOf(S, k);
    const tierMax = ps.length ? Math.min(...ps.map((p) => Engine.tierFor(S, p.qty, k).maxLev)) : SP().maxLev;
    openModal((focusMode ? '증거금 방식' : '레버리지 조정') + ' · ' + k + 'USDT',
      '<div class="seg"><button data-m="cross">교차</button><button data-m="isolated">격리</button></div>' +
      '<p>교차: 지갑 전체가 담보(모든 종목 교차 포지션 손익을 합쳐 계좌가 0원이 되면 함께 청산). 격리: 이 포지션에 넣은 증거금만 잃음. 레버리지·방식은 종목마다 따로 저장돼요.</p>' +
      '<div class="levv" id="lvV"></div><input type="range" id="lvR" min="1" max="' + Math.floor(tierMax) + '" step="1">' +
      '<div class="levs"><span>1x</span><span>25x</span><span>50x</span><span>75x</span><span>' + Math.floor(tierMax) + 'x</span></div>' +
      '<p class="note" id="lvN"></p><button class="go" id="lvGo">확인</button>');
    const draw = () => {
      $('lvV').textContent = lev + '.00x'; $('lvR').value = lev;
      document.querySelectorAll('[data-m]').forEach((b) => b.classList.toggle('on', b.dataset.m === mode));
      const mk = M.mark || M.last, av = Engine.available(S, MK());
      $('lvN').textContent = mk ? '지금 가격으로 최대 ' + fq(av * lev / mk) + ' ' + k + ' (명목 ' + fu(av * lev) + ' USDT) 열 수 있어요.' + (lev >= 50 ? ' 높은 레버리지는 조금만 움직여도 청산됩니다.' : '') : '';
    };
    document.querySelectorAll('[data-m]').forEach((b) => b.onclick = () => { mode = b.dataset.m; draw(); });
    $('lvR').oninput = () => { lev = +$('lvR').value; draw(); };
    draw();
    $('lvGo').onclick = () => {
      const r = Engine.setLeverage(S, lev, mode, MK(), k);
      if (!r.ok) { toast('바꿀 수 없어요', r.msg, 'bad'); return; }
      closeModal(); afterChange(); drawModeBtns(); updateOrderInfo();
    };
  }
  function drawModeBtns() {
    const lev = Engine.levOf(S, P.inst), mode = PSI().length ? PSI()[0].mode : Engine.modeOf(S, P.inst);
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
  $('hLev').onclick = (e) => { e.stopPropagation(); $('instPick').classList.add('hide'); levModal(false); };

  // ---------- 종목 고르기(OKX처럼 종목 이름을 누르면 목록이 열림) ----------
  function drawInstHead() {
    const k = P.inst, sp = SP();
    $('hCoin').textContent = sp.sym; $('hCoin').className = 'coin c-' + k;
    $('hInst').textContent = k + 'USDT';
    $('hVolL').textContent = '24시간 거래량(' + k + ')';
    $('bhQ').textContent = '수량(' + k + ')'; $('bhS').textContent = '합계(' + k + ')'; $('bhT').textContent = '수량(' + k + ')';
    $('grp').innerHTML = sp.grp.map((g) => '<option value="' + g + '">' + g + '</option>').join('');
    $('grp').value = String(grpOf());
    $('unitBtn').textContent = unitName();
    if (hasChart) Chart.setPrecision(sp.dec, sp.tick);
  }
  const pickLast = (k) => (k === P.inst && M.last ? M.last : X[k].last);
  function pickNums() {
    for (const k of KEYS) {
      const last = pickLast(k), t = k === P.inst && M.tick ? M.tick : X[k].tick;
      const ch = mode === 'live' && t && t.open24h && last ? (last / t.open24h - 1) * 100 : null;
      const a = document.querySelector('[data-ipl="' + k + '"]'), b = document.querySelector('[data-ipc="' + k + '"]');
      if (a) a.textContent = last ? fp(last, k) : '-';
      if (b) { b.textContent = ch == null ? '-' : fs(ch) + '%'; b.className = 'n ' + (ch == null ? '' : cls(ch)); }
    }
  }
  function instPick() {
    const box = $('instPick');
    if (!box.classList.contains('hide')) { box.classList.add('hide'); return; }
    box.innerHTML = '<div class="iph"><span>종목(USDT 무기한)</span><span>최근가</span><span>24시간</span></div>' + KEYS.map((k) => {
      const sp = INST[k], n = Engine.list(S, k).length, o = S.orders.filter((x) => iOf(x) === k).length;
      const tag = n || o ? ' · <em>' + [n ? '포지션 ' + n : '', o ? '주문 ' + o : ''].filter(Boolean).join(' ') + '</em>' : '';
      return '<button class="ipr' + (k === P.inst ? ' on' : '') + '" data-inst="' + k + '"><span class="coin c-' + k + '">' + sp.sym + '</span><span class="ipn"><b>' + k + 'USDT</b><small>' + sp.name + tag + '</small></span>' +
        '<span class="n" data-ipl="' + k + '">-</span><span class="n" data-ipc="' + k + '">-</span></button>';
    }).join('') + '<p class="ipnote">USDT 지갑 하나로 네 종목을 함께 씁니다. 교차 포지션은 모든 종목 손익을 합쳐 계좌가 0원이 될 때만 강제청산돼요.</p>';
    pickNums();
    box.classList.remove('hide');
    const r = $('instBtn').getBoundingClientRect(), w = box.offsetWidth;
    box.style.top = Math.round(r.bottom + 4) + 'px';
    box.style.left = Math.round(Math.max(8, Math.min(r.left, innerWidth - w - 8))) + 'px';
  }
  $('instBtn').onclick = instPick;
  $('instPick').addEventListener('click', (e) => { const b = e.target.closest('[data-inst]'); if (!b) return; $('instPick').classList.add('hide'); switchInst(b.dataset.inst); });
  document.addEventListener('click', (e) => { if (!$('instPick').classList.contains('hide') && !e.target.closest('#instPick, #instBtn')) $('instPick').classList.add('hide'); });
  function switchInst(k) {
    if (!INST[k] || k === P.inst) return;
    if (mode === 'replay' && Replay.t < Feed.earliest(k)) { toast(k + ' 자료는 ' + kst(Feed.earliest(k)).slice(0, 10) + '부터 있어요', '재생 시각이 그보다 앞이라 바꿀 수 없어요', 'warn'); return; }
    P.inst = k; save();
    M.asks = []; M.bids = []; M.trades = []; M.last = 0; M.prevLast = 0; M.index = 0; curMin = null;
    M.mark = X[k].mark || 0; M.tick = X[k].tick || null; M.fund = X[k].fund || null;
    for (const id of ['inPx', 'inTrig', 'inTp', 'inSl', 'inQty']) $(id).value = '';
    $('pct').value = 0; pctUI(0);
    drawInstHead(); drawModeBtns();
    posKey = ''; dirtyHead = dirtyBook = dirtyTrades = dirtyAcct = dirtyTable = true; RotUI.invalidate();
    if (mode === 'replay') { Replay.setInsts(k, activeInsts(S)); if (X[k].last) setLast(X[k].last); loadReplayChart(); }
    else { startFeed(); if (X[k].last) setLast(X[k].last); }
    drawLines(); updateOrderInfo();
    toast(k + 'USDT 무기한', INST[k].name + ' 선물로 바꿨어요', '');
  }

  // ---------- 계좌 ----------
  function drawAcct() {
    if (!(M.mark || M.last) && !PS().length) return;
    const mk = MK();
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
      const keep = { lev: S.lev, mode: S.mode, feeM: S.feeM, feeT: S.feeT, fillRule: S.fillRule, tiers: S.tiers, set: S.set };
      S = Object.assign(Engine.create(a, S.posMode), keep);
      if (mode === 'replay') { SR = S; for (const k of KEYS) SR.fundT[k] = Replay.t; } else { SL = S; SL.seenT = Date.now(); for (const k of KEYS) SL.fundT[k] = Date.now(); }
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
  const instTd = (k) => td('종목', '<b class="itag">' + k + 'USDT</b>');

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
        '<table class="t"><thead><tr><th>종목</th><th>시간</th><th>종류</th><th>방향</th><th>가격 / 조건</th><th>수량(코인)</th><th>체결</th><th>옵션</th><th></th></tr></thead><tbody>' +
        S.orders.map((o) => { const k = iOf(o); return '<tr>' + instTd(k) + td('시간', dtm(o.t)) + td('종류', o.kind === 'limit' ? '지정가' : '조건부 → 시장가') + td('방향', ordTxt(o)) +
          td('가격', o.kind === 'limit' ? fp(o.px, k) : (o.dirUp ? '≥ ' : '≤ ') + fp(o.trigPx, k) + ' <span class="tag">' + (o.trigBy === 'mark' ? '마크' : '최종가') + '</span>', 'n') +
          td('수량', fq(o.qty, k) + ' ' + k, 'n') + td('체결', fq(o.filled, k), 'n') + td('옵션', (o.reduceOnly && S.posMode === 'net' ? '감소 전용 ' : '') + (o.tp ? 'TP ' + fp(o.tp, k) + ' ' : '') + (o.sl ? 'SL ' + fp(o.sl, k) : '') || '-') +
          '<td class="full"><span class="act"><button data-cx="' + o.id + '">취소</button></span></td></tr>'; }).join('') + '</tbody></table>';
    } else if (btab === 'ohist') {
      v.innerHTML = !S.orderHist.length ? '<div class="empty">주문 기록이 없습니다</div>' :
        '<table class="t"><thead><tr><th>종목</th><th>시간</th><th>종류</th><th>방향</th><th>주문 가격</th><th>평균 체결가</th><th>수량</th><th>체결</th><th>상태</th></tr></thead><tbody>' +
        S.orderHist.slice(0, 100).map((o) => { const k = iOf(o); return '<tr>' + instTd(k) + td('시간', dtm(o.doneAt || o.t)) + td('종류', (o.tag ? o.tag : o.kind === 'limit' ? '지정가' : o.kind === 'market' ? '시장가' : '조건부') + (o.reduceOnly && o.posSide === 'net' ? ' <span class="tag">감소</span>' : '')) + td('방향', ordTxt(o)) +
          td('주문 가격', o.px ? fp(o.px, k) : o.trigPx ? '조건 ' + fp(o.trigPx, k) : '시장가', 'n') + td('평균 체결가', o.filled ? fp(o.avg, k) : '-', 'n') + td('수량', fq(o.qty, k) + ' ' + k, 'n') + td('체결', fq(o.filled, k), 'n') +
          td('상태', { filled: '체결', canceled: '취소', partial: '일부 체결 후 취소' }[o.status] + (o.why ? ' <span class="mut">(' + esc(o.why) + ')</span>' : '')) + '</tr>'; }).join('') + '</tbody></table>';
    } else if (btab === 'fills') {
      v.innerHTML = !S.fills.length ? '<div class="empty">체결 내역이 없습니다</div>' :
        '<table class="t"><thead><tr><th>종목</th><th>시간</th><th>구분</th><th>방향</th><th>체결가</th><th>수량</th><th>수수료</th><th>실현 손익</th><th>역할</th></tr></thead><tbody>' +
        S.fills.slice(0, 150).map((f) => { const k = iOf(f); return '<tr>' + instTd(k) + td('시간', dtm(f.t)) + td('구분', esc(f.act || '')) + td('방향', sideTxt(f.side) + (f.ps ? ' <span class="tag">' + sideName(f.ps) + '</span>' : '')) + td('체결가', fp(f.px, k), 'n') + td('수량', fq(f.qty, k) + ' ' + k, 'n') +
          td('수수료', fu(-f.fee, 4), 'n') + td('실현 손익', f.pnl ? '<span class="' + cls(f.pnl) + '">' + fs(f.pnl) + '</span>' : '-', 'n') + td('역할', f.maker ? '메이커' : '테이커') + '</tr>'; }).join('') + '</tbody></table>';
    } else if (btab === 'phist') {
      v.innerHTML = !S.posHist.length ? '<div class="empty">끝난 포지션이 없습니다</div>' :
        '<table class="t"><thead><tr><th>종목</th><th>종료</th><th>방향</th><th>방식</th><th>최대 수량</th><th>평균 진입</th><th>평균 정리</th><th>추매·정리</th><th>실현</th><th>수수료·펀딩</th><th>순손익</th><th>판 중 최저</th><th>끝난 이유</th></tr></thead><tbody>' +
        S.posHist.slice(0, 100).map((h) => { const k = iOf(h); return '<tr>' + instTd(k) + td('종료', dtm(h.closedAt)) + td('방향', sideTxt(h.side)) + td('방식', (h.mode === 'cross' ? '교차 ' : '격리 ') + h.lev + 'x') + td('최대 수량', fq(h.maxQty, k) + ' ' + k, 'n') +
          td('평균 진입', fp(h.openAvg, k), 'n') + td('평균 정리', fp(h.closeAvg, k), 'n') + td('추매·정리', h.adds + '번 · ' + h.reduces + '번') + td('실현', fs(h.realized), 'n ' + cls(h.realized)) +
          td('수수료·펀딩', fu(-(h.fees + h.funding)), 'n') + td('순손익', '<b class="' + cls(h.net) + '">' + fs(h.net) + '</b>', 'n') + td('판 중 최저', fs(h.minPnl), 'n ' + cls(h.minPnl)) + td('이유', esc(h.how || '')) + '</tr>'; }).join('') + '</tbody></table>';
    } else if (btab === 'bills') {
      v.innerHTML = !S.bills.length ? '<div class="empty">자산 변동이 없습니다</div>' :
        '<table class="t"><thead><tr><th>시간</th><th>종목</th><th>종류</th><th>금액(USDT)</th><th>지갑 잔고</th><th>메모</th></tr></thead><tbody>' +
        S.bills.slice(0, 200).map((b) => '<tr>' + td('시간', dtm(b.t)) + td('종목', b.insts ? b.insts.join('·') : /손익|수수료|펀딩|청산|증거금/.test(b.type) ? iOf(b) + 'USDT' : '-') + td('종류', esc(b.type)) + td('금액', '<span class="' + cls(b.amt) + '">' + fs(b.amt, 4) + '</span>', 'n') + td('잔고', fu(b.bal), 'n') + td('메모', esc(b.note || '-')) + '</tr>').join('') + '</tbody></table>';
    }
  }

  // 포지션 표: 모양이 바뀔 때만 새로 만들고, 숫자는 그 자리에서만 바꾼다(입력 칸이 지워지지 않게)
  // 양방향이면 롱 줄·숏 줄이 따로 나온다.
  const lotsOpen = new Set();
  const pkey = (p) => iOf(p) + ':' + p.side; // 줄 이름: 종목:방향
  function drawPos(v) {
    const ps = PS(), mks = MK();
    const key = ps.map((p) => [p.id, p.qty, p.entry, p.tp, p.sl, p.lots.length, p.mode, p.lev, lotsOpen.has(pkey(p))].join('|')).join('/') || 'none';
    if (key !== posKey) {
      posKey = key;
      if (!ps.length) { v.innerHTML = '<div class="empty">포지션이 없습니다<br><span class="mut">' + (S.posMode === 'hedge' ? '양방향 모드: 롱과 숏을 동시에 가질 수 있어요. ' : '') + '오른쪽 주문 칸에서 매수/롱 또는 매도/숏을 눌러 시작하세요</span></div>'; return; }
      const keepPx = {}, keepQ = {};
      v.querySelectorAll('[data-qpx]').forEach((e) => { keepPx[e.dataset.qpx] = e.value; });
      v.querySelectorAll('[data-qq]').forEach((e) => { keepQ[e.dataset.qq] = e.value; });
      v.innerHTML = '<table class="t"><thead><tr><th>종목</th><th>수량</th><th>마크 가격</th><th>진입가</th><th>예상 강제청산가</th><th>손익분기</th><th>본전(이번 판)</th><th>평가손익(ROE)</th><th>유지증거금률</th><th>증거금</th><th>빠른 정리</th><th>TP / SL</th><th></th></tr></thead><tbody>' +
        ps.map((p) => {
          const d = p.side, k = iOf(p), pk = pkey(p), sideC = d === 'long' ? 'var(--up)' : 'var(--down)';
          return '<tr data-ps="' + pk + '">' + td('종목', '<span class="side" style="background:' + sideC + '"></span><b>' + k + 'USDT 무기한</b> ' + sideTxt(d) + ' <span class="tag">' + p.lev + 'x ' + (p.mode === 'cross' ? '교차' : '격리') + '</span>' + (k !== P.inst ? ' <button class="ilink" data-goi="' + k + '">차트 보기</button>' : ''), 'full') +
            td('수량', fq(p.qty, k) + ' ' + k, 'n') + td('마크 가격', '<span data-f="mark"></span>', 'n') + td('진입가', fp(p.entry, k), 'n') + td('예상 강제청산가', '<span data-f="liq" style="color:var(--warn)"></span>', 'n') +
            td('손익분기', '<span data-f="be"></span>', 'n') + td('본전(이번 판)', '<span data-f="rbe"></span>', 'n') + td('평가손익', '<span data-f="upl"></span>', 'n') + td('유지증거금률', '<span data-f="mr"></span>', 'n') +
            td('증거금', '<span data-f="im"></span>' + (p.mode === 'isolated' ? ' <span class="act"><button data-mg="1">±</button></span>' : ''), 'n') +
            '<td class="full" data-l="빠른 정리"><span class="act"><input class="qi" data-qpx="' + pk + '" placeholder="가격" inputmode="decimal"><input class="qi" data-qq="' + pk + '" placeholder="수량(' + k + ')" inputmode="decimal"><button data-qc="limit">지정가</button><button data-qc="market">시장가</button><button data-qc="all">전량</button></span></td>' +
            td('TP / SL', '<span class="act"><button data-tpsl="1">' + (p.tp || p.sl ? (p.tp ? fp(p.tp, k) : '-') + ' / ' + (p.sl ? fp(p.sl, k) : '-') : '+ 추가') + '</button></span>') +
            '<td class="full"><span class="act"><button data-rev="1" title="' + (S.posMode === 'hedge' ? '이 포지션을 정리하고 같은 수량으로 반대 포지션을 엽니다' : '반대로 두 배 주문') + '">반전</button><button data-lots="1">차수 ' + p.lots.length + (lotsOpen.has(pk) ? ' ▴' : ' ▾') + '</button><button data-last="1" title="마지막에 넣은 차수만큼 시장가로 정리">마지막 차수 정리</button><button data-half="1" title="절반을 시장가로 정리(부분 손절) — 교차면 강제청산가도 멀어집니다">절반 정리</button></span></td></tr>' +
            (lotsOpen.has(pk) ? p.lots.slice().reverse().map((l) => '<tr class="lots" data-ps="' + pk + '"><td colspan="13" class="full">' + k + ' ' + sideName(d) + ' ' + l.n + '차 · ' + fq(l.qty, k) + ' ' + k + ' @ ' + fp(l.px, k) + ' · ' + dtm(l.t) + ' · 지금 정리하면 차수 손익 <span data-lot="' + l.px + '|' + l.qty + '"></span></td></tr>').join('') +
              '<tr class="lots" data-ps="' + pk + '"><td colspan="13" class="full">' + k + ' ' + sideName(d) + ' 이번 판: 추매 ' + (p.adds - 1) + '번 · 정리 ' + p.reduces + '번 · 실현 ' + fs(p.realized) + ' · 수수료 ' + fu(p.fees) + ' · 펀딩 ' + fs(-p.funding, 4) + ' · 판 손익 <span data-f="round"></span></td></tr>' : '');
        }).join('') + '</tbody></table>';
      v.querySelectorAll('[data-qpx]').forEach((e) => { const k = e.dataset.qpx.split(':')[0]; e.value = keepPx[e.dataset.qpx] || pxIn(lastFor(k), k); });
      v.querySelectorAll('[data-qq]').forEach((e) => { e.value = keepQ[e.dataset.qq] || ''; });
    }
    if (!ps.length) return;
    for (const p of ps) {
      const k = iOf(p), mk = markFor(k);
      if (!mk) continue;
      const rows = v.querySelectorAll('tr[data-ps="' + pkey(p) + '"]');
      const set = (f, h) => rows.forEach((r) => { const e = r.querySelector('[data-f="' + f + '"]'); if (e) e.innerHTML = h; });
      const up = Engine.upnl(p, mk);
      const roe = up / (p.qty * p.entry / p.lev) * 100;
      set('mark', fp(mk, k)); set('liq', fp(Engine.liqPrice(S, p, mks), k)); set('be', fp(Engine.breakEven(S, p), k)); set('rbe', fp(Engine.roundBreakEven(S, p), k));
      set('upl', '<span class="' + cls(up) + '">' + fs(up) + ' USDT<br>(' + fs(roe) + '%)</span>');
      const mr = Engine.marginRatio(S, mks, p); set('mr', mr == null ? '-' : pctTxt(mr));
      set('im', fu(p.mode === 'isolated' ? p.margin : p.qty * mk / p.lev));
      const rp = Engine.roundPnl(S, mk, p); set('round', '<b class="' + cls(rp) + '">' + fs(rp) + '</b>');
      rows.forEach((r) => r.querySelectorAll('[data-lot]').forEach((e) => { const [px, q] = e.dataset.lot.split('|').map(Number); const x = (p.side === 'long' ? 1 : -1) * (mk - px) * q; e.innerHTML = '<span class="' + cls(x) + '">' + fs(x) + '</span>'; }));
    }
  }

  // 포지션 정리 주문(양방향이면 그 포지션만 겨눈다)
  const closeOrd = (p, extra) => Object.assign({ inst: iOf(p), side: p.side === 'long' ? 'sell' : 'buy', posSide: S.posMode === 'hedge' ? p.side : undefined, reduceOnly: true }, extra);

  $('bview').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const before = S.fills.length;
    if (b.dataset.cx) { Engine.cancel(S, b.dataset.cx, nowT()); toast('주문 취소', '', ''); afterChange(); return; }
    if (b.dataset.goi) { switchInst(b.dataset.goi); return; }
    const row = b.closest('tr[data-ps]');
    const [k, ps] = row ? row.dataset.ps.split(':') : [];
    const p = row ? Engine.posOf(S, k)[ps] : null;
    if (!p) return;
    const needPx = b.dataset.qc || b.dataset.rev || b.dataset.last || b.dataset.half;
    if (needPx && !lastFor(k)) { toast('아직 ' + k + ' 시세가 없어요', '잠깐 뒤 다시 눌러 주세요', 'warn'); return; }
    const m = mkt(k);
    let r = null;
    if (b.dataset.qc) {
      const qc = b.dataset.qc;
      let q = qc === 'all' ? p.qty : parse(row.querySelector('[data-qq]').value);
      if (!(q > 0)) q = p.qty;
      q = Math.min(q, p.qty);
      if (b.dataset.qc === 'limit') r = Engine.place(S, closeOrd(p, { kind: 'limit', qty: q, px: parse(row.querySelector('[data-qpx]').value) }), m);
      else r = Engine.place(S, closeOrd(p, { kind: 'market', qty: q, tag: b.dataset.qc === 'all' ? '전량 정리' : '' }), m);
    } else if (b.dataset.rev) {
      const q = p.qty, opp = p.side === 'long' ? 'sell' : 'buy';
      if (S.posMode === 'hedge') {
        r = Engine.place(S, closeOrd(p, { kind: 'market', qty: q, tag: '반전' }), m);
        if (r.ok) r = Engine.place(S, { inst: k, kind: 'market', side: opp, qty: q, tag: '반전' }, m);
      } else r = Engine.place(S, { inst: k, kind: 'market', side: opp, qty: Engine.floorQ(q * 2, k), tag: '반전' }, m);
    } else if (b.dataset.last) {
      const l = p.lots[p.lots.length - 1];
      r = Engine.place(S, closeOrd(p, { kind: 'market', qty: l.qty, tag: l.n + '차 정리' }), m);
    } else if (b.dataset.half) {
      const q = Engine.floorQ(p.qty / 2, k);
      if (!(q >= Engine.stepOf(k))) { toast('수량이 너무 작아요', '절반이 최소 수량 ' + Engine.stepOf(k) + ' ' + k + '보다 작습니다', 'warn'); return; }
      r = Engine.place(S, closeOrd(p, { kind: 'market', qty: q, tag: '부분 손절(절반)' }), m);
    } else if (b.dataset.lots) { const pk = pkey(p); if (lotsOpen.has(pk)) lotsOpen.delete(pk); else lotsOpen.add(pk); posKey = ''; drawTable(); return; }
    else if (b.dataset.tpsl) { tpslModal(k, p.side); return; }
    else if (b.dataset.mg) { marginModal(k, p.side); return; }
    if (r) {
      if (!r.ok) toast('안 됨', r.msg, 'bad');
      else if (S.fills.length === before) toast('주문 접수', '', '');
      announceFills(before); afterChange();
    }
  });

  function tpslModal(k, side) {
    const p = Engine.posOf(S, k)[side]; if (!p) return;
    openModal(k + ' ' + sideName(side) + ' 포지션 TP / SL', '<p>최종 체결가가 닿으면 시장가로 이 포지션을 전량 정리합니다. 비우면 없앱니다.</p>' +
      '<label class="sel">익절(TP) 가격 <input id="tpI" inputmode="decimal" value="' + (p.tp || '') + '"></label>' +
      '<label class="sel">손절(SL) 가격 <input id="slI" inputmode="decimal" value="' + (p.sl || '') + '"></label>' +
      '<p class="note">진입가 ' + fp(p.entry, k) + ' · 예상 강제청산가 ' + fp(Engine.liqPrice(S, p, MK()), k) + '</p><button class="go" id="tsGo">저장</button>');
    $('tsGo').onclick = () => {
      const tp = parse($('tpI').value), sl = parse($('slI').value), L = p.side === 'long', ref = lastFor(k) || p.entry;
      if (tp > 0 && (L ? tp <= ref : tp >= ref)) { toast('익절 가격 확인', '지금 가격보다 ' + (L ? '높아야' : '낮아야') + ' 해요', 'warn'); return; }
      if (sl > 0 && (L ? sl >= ref : sl <= ref)) { toast('손절 가격 확인', '지금 가격보다 ' + (L ? '낮아야' : '높아야') + ' 해요', 'warn'); return; }
      p.tp = tp > 0 ? tp : null; p.sl = sl > 0 ? sl : null; if (p.sl) p.slEver = true;
      closeModal(); afterChange();
    };
  }
  function marginModal(k, side) {
    const p = Engine.posOf(S, k)[side]; if (!p) return;
    openModal(k + ' ' + sideName(side) + ' 격리 증거금 조정', '<div class="row"><span>지금 증거금</span><b>' + fu(p.margin) + '</b></div><div class="row"><span>가능 잔고</span><b>' + fu(Engine.available(S, MK())) + '</b></div>' +
      '<label class="sel">금액(USDT, 빼려면 -) <input id="mgA" inputmode="decimal"></label><button class="go" id="mgGo">확인</button>');
    $('mgGo').onclick = () => { const r = Engine.addMargin(S, side, parse($('mgA').value), MK(), nowT(), k); if (!r.ok) { toast('안 됨', r.msg, 'bad'); return; } closeModal(); afterChange(); };
  }

  // ---------- USDT 충전·빼기 ----------
  function depositModal() {
    const mk = MK();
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
    for (const p of ps) { // 모든 종목
      const k = iOf(p);
      if (!lastFor(k)) { toast('아직 ' + k + ' 시세가 없어요', k + ' 포지션은 정리하지 못했어요', 'warn'); continue; }
      const r = Engine.place(S, closeOrd(p, { kind: 'market', qty: p.qty, tag: '전량 정리' }), mkt(k));
      if (!r.ok) toast('안 됨', k + ' · ' + r.msg, 'bad');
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
      '<label class="sel">시세 출처 <select id="sSrc"><option value="okx">OKX (USDT 무기한 · BTC·ETH·SOL·XRP)</option><option value="binance">바이낸스 (USDT 무기한)</option></select></label>' +
      '<label class="sel">색 <select id="sCol"><option value="okx">OKX식 (상승 초록·하락 빨강)</option><option value="kr">한국식 (상승 빨강·하락 파랑)</option></select></label>' +
      '<label class="sel">지정가 체결 기준 <select id="sFill"><option value="through">가격을 뚫어야 체결(보수적)</option><option value="touch">가격에 닿으면 체결</option></select></label>' +
      '<label class="sel">메이커 수수료(%) <input id="sFm" inputmode="decimal" value="' + (S.feeM * 100) + '"></label>' +
      '<label class="sel">테이커 수수료(%) <input id="sFt" inputmode="decimal" value="' + (S.feeT * 100) + '"></label>' +
      '<label class="sel">주문 전 확인 창 <select id="sCf"><option value="0">끔</option><option value="1">켬</option></select></label>' +
      '<label class="sel">체결 소리 <select id="sSnd"><option value="1">켬</option><option value="0">끔</option></select></label>' +
      '<p class="note">수수료 기본값은 OKX·바이낸스 일반 등급(메이커 0.02%, 테이커 0.05%). 유지증거금률은 OKX 공개 단계표(네 종목 모두 1단계 0.4%, 최대 100배)를 씁니다. 가격·수량 단위도 OKX 계약 정보 그대로예요(2026-12-18 확인). 펀딩비는 앱이 켜져 있을 때 펀딩 시각에 계산합니다. 지정가는 대기 순서를 알 수 없어 위 기준으로 체결로 봅니다.</p>' +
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

  // ---------- 가상 호가(재생·따라잡기용): 체결가 둘레에 그 종목 가격 단위(틱) 간격, 층마다 약 20만 USDT어치 ----------
  function fakeBook(px, k) {
    const sp = INST[k || P.inst], a = [], b = [], q = Math.max(sp.step, Engine.floorQ(2e5 / px, k || P.inst));
    const r = (x) => +x.toFixed(sp.dec);
    for (let i = 0; i < 20; i++) { a.push([r(px + sp.tick * (i + 1)), q]); b.push([r(px - sp.tick * i), q]); }
    return { asks: a, bids: b };
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const kst = (t) => { const d = new Date(t); return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes()); };
  const durTxt = (ms) => { const m = Math.round(ms / 60e3), h = Math.floor(m / 60), d = Math.floor(h / 24); return d ? d + '일 ' + (h % 24) + '시간' : h ? h + '시간 ' + (m % 60) + '분' : m + '분'; };

  // ---------- 꺼져 있던 동안 따라잡기(오버나잇) ----------
  // 앱이 꺼져 있거나 폰 화면이 꺼져 멈춘 사이의 실제 1분봉(3일 넘으면 15분봉)과 마크 가격 봉으로
  // 지정가 체결·조건부·TP/SL·강제청산을 그 시각 순서대로 맞추고, 그 사이 펀딩비도 실제 값으로 계산한다.
  //  종목 여러 개: 포지션이나 미체결 주문이 있는 종목만 받는다(아무것도 없는 종목은 맞출 것이 없어서).
  //  종목마다 받은 봉을 시각 순서대로 섞어 넣는다(교차 강제청산을 모든 종목 같은 시각 가격으로 보려고).
  let catching = false;
  async function catchUp() {
    if (catching || mode !== 'live') return;
    const A = SL, from = A.seenT || 0;
    let now = Date.now();
    if (!from || now - from < 90e3) { A.seenT = now; return; }
    const ins = activeInsts(A);
    if (!ins.length) { A.seenT = now; for (const k of KEYS) A.fundT[k] = Math.max(A.fundT[k] || 0, now); return; }
    catching = true;
    const bar = $('catchBar');
    bar.classList.remove('hide');
    const say = (pc) => { bar.textContent = '꺼져 있던 ' + durTxt(now - from) + ' 동안의 실제 시세로 ' + ins.join('·') + ' 주문·청산·펀딩을 맞추는 중… ' + pc + '%'; };
    say(0);
    const fills0 = A.fills.length;
    let fundTot = 0, liq = false, err = null;
    // 인터넷이 끊긴 순간(폰을 막 켠 때 등)에 바로 포기하면 그동안의 체결·청산이 영영 빠지므로, 다시 연결될 때까지 기다렸다 받는다
    let fails = 0, waited = false;
    const again = async (fn, max) => {
      for (;;) {
        try { const r = await fn(); fails = 0; return r; } catch (e) {
          if (A !== SL || (navigator.onLine !== false && Feed.status === 'live' && ++fails > max)) { fails = 0; throw e; }
          waited = true;
          bar.textContent = '꺼져 있던 동안의 시세를 받지 못해 기다리는 중… 인터넷이 연결되면 이어서 맞춰요';
          await sleep(3000);
        }
      }
    };
    try {
      const tf = now - from <= 3 * 86400e3 ? '1m' : '15m', ms = Feed.TF_MS[tf], RR = Rot.cfg(P);
      const fund = {}, fi = {};
      const getFund = async () => { for (const k of ins) { fund[k] = await again(() => Feed.fundingHist(from, now, k), 1).catch(() => []); fi[k] = 0; } }; // 두 번 반영은 아래 fundT가 막음
      await getFund();
      const doFunding = (k, upto, mark) => {
        const L = fund[k];
        while (fi[k] < L.length && L[fi[k]].t <= upto) {
          const f = L[fi[k]++];
          if (f.t > (A.fundT[k] || 0) && f.t > from && Engine.list(A, k).length && mark > 0) fundTot += Engine.applyFunding(A, f.rate, mark, f.t, k);
          A.fundT[k] = Math.max(A.fundT[k] || 0, f.t);
        }
      };
      let t = Math.floor(from / ms) * ms;
      while (t < now) {
        const live = ins.filter((k) => Engine.list(A, k).length || A.orders.some((o) => iOf(o) === k));
        if (!live.length) break;
        const got = [];
        for (const k of live) { // 차례로(OKX 공개 API 요청 한도 때문)
          const [cs, mcs] = await again(() => Promise.all([Feed.range(tf, t, k), Feed.markRange(tf, t, k).catch(() => [])]), 4);
          got.push({ k, cs, mm: new Map(mcs.map((c) => [c.time, c])) });
          if (live.length > 1) await sleep(250);
        }
        if (waited) { waited = false; now = Date.now(); await getFund(); } // 기다린 시간까지 맞춤
        const ends = got.filter((g) => g.cs.length).map((g) => g.cs[g.cs.length - 1].time);
        if (!ends.length) break;
        const end = Math.min(...ends); // 모든 종목이 받은 데까지만
        const ticks = [];
        for (const g of got) for (const c of g.cs) {
          if (c.time > end) continue;
          const m = g.mm.get(c.time) || c, lp = Replay.pathOf(c), mp = Replay.pathOf(m);
          for (let i = 0; i < 4; i++) ticks.push({ k: g.k, ts: c.time + Math.round(Replay.OFF[i] / 60e3 * ms), px: lp[i], mark: mp[i], i, c, m });
        }
        ticks.sort((a, b) => a.ts - b.ts);
        for (const q of ticks) {
          if (q.i === 0) doFunding(q.k, q.c.time, q.m.open);
          const mk = Object.assign(fakeBook(q.px, q.k), { inst: q.k, last: q.px, mark: q.mark, t: q.ts });
          Rot.pre(A, q.ts);
          if (A.orders.some((o) => iOf(o) === q.k) || Engine.list(A, q.k).some((p) => p.tp || p.sl)) Engine.onTrade(A, q.px, mk);
          const r = Engine.onMark(A, q.mark, mk);
          if (r && r.liq) liq = true;
          if (RR.autoStop && Engine.list(A, q.k).length) Rot.post(A, RR, q.mark, mk);
        }
        A.seenT = end + ms;
        t = end + ms;
        say(Math.min(99, Math.round((t - from) / Math.max(1, now - from) * 100)));
        await sleep(120);
      }
      for (const k of ins) doFunding(k, now, markFor(k) || (A.mk && A.mk[k]) || 0);
    } catch (e) { err = e; }
    A.seenT = Date.now();
    catching = false;
    bar.classList.add('hide');
    if (A !== SL) return; // 기다리는 동안 계좌를 새로 시작함
    afterChange(); drawModeBtns();
    const added = Math.max(0, A.fills.length - fills0);
    if (err) toast('따라잡기 일부 실패', '시세 기록을 받지 못했어요(' + err.message + '). 받은 데까지만 맞췄어요.', 'bad');
    if (!added && !fundTot && !liq) { toast('꺼져 있던 ' + durTxt(now - from) + ' 동안', '체결·청산 없음. 포지션 그대로예요.', 'ok'); return; }
    const rows = A.fills.slice(0, Math.min(added, 50)).map((f) => { const k = iOf(f); return '<div class="row"><span>' + dtm(f.t) + ' ' + k + ' ' + esc(f.act || '') + ' ' + (f.ps ? sideName(f.ps) + ' ' : '') + (f.side === 'buy' ? '매수' : '매도') + ' ' + fq(f.qty, k) + ' @ ' + fp(f.px, k) + '</span><b class="' + cls(f.pnl) + '">' + (f.pnl ? fs(f.pnl) : '') + '</b></div>'; }).join('');
    openModal('꺼져 있던 동안 일어난 일', '<p>' + kst(from) + ' ~ ' + kst(now) + ' (' + durTxt(now - from) + ')</p>' +
      (liq ? '<p class="down"><b>강제청산(반대매매)이 있었어요.</b> 포지션 기록에서 확인하세요.</p>' : '') +
      (added ? rows : '<p>체결 없음</p>') + (fundTot ? '<div class="row"><span>펀딩비 합계</span><b class="' + cls(-fundTot) + '">' + fs(-fundTot, 4) + ' USDT</b></div>' : '') +
      '<p class="note">1분 안에서 가격이 움직인 순서는 알 수 없어, 양봉은 시가→저가→고가→종가, 음봉은 시가→고가→저가→종가로 봤어요. 청산은 마크 가격 봉으로 계산했어요.</p><button class="go" id="cuOk">확인</button>');
    $('cuOk').onclick = closeModal;
  }

  // ---------- 과거 차트 재생 연습(실시간 계좌와 따로) ----------
  const FUND_MS = 8 * 3600e3;
  // 재생 펀딩: 종목마다 다음 펀딩 시각과 실제 펀딩비 기록
  let RF = { next: {}, rates: {}, from: 0 }, curMin = null;
  function rfFor(k, ts) {
    if (!RF.rates[k]) {
      RF.rates[k] = new Map();
      const a = Math.min(RF.from || ts, ts);
      Feed.fundingHist(a, Math.min(Date.now(), a + 400 * 86400e3), k).then((list) => { for (const f of list) RF.rates[k].set(f.t, f.rate); }).catch(() => {});
    }
    if (!RF.next[k]) RF.next[k] = Math.ceil((ts + 1) / FUND_MS) * FUND_MS;
  }
  function replayTick(q) {
    const k = q.inst || P.inst, px = q.px, ts = q.ts, main = k === P.inst, x = X[k];
    x.last = px; x.mark = q.mark; x.bid = px; x.ask = px;
    const bk = fakeBook(px, k);
    if (main) {
      M.asks = bk.asks; M.bids = bk.bids; dirtyBook = true;
      setLast(px); M.mark = q.mark; M.index = q.mark;
      M.trades.unshift({ px, qty: q.qty, ts, side: px >= M.prevLast ? 'buy' : 'sell' }); if (M.trades.length > 60) M.trades.length = 60; dirtyTrades = true;
      const mnt = Math.floor(ts / 60e3) * 60e3;
      if (!curMin || curMin.time !== mnt) curMin = { time: mnt, open: px, high: px, low: px, close: px, volume: 0 };
      curMin.high = Math.max(curMin.high, px); curMin.low = Math.min(curMin.low, px); curMin.close = px; curMin.volume += q.qty;
      if (hasChart) Chart.tick(px, q.qty, ts, true);
    }
    if (q.peek) { dirtyHead = true; return; } // 중간에 더한 종목의 지난 가격: 보여 주기만(엔진에는 안 넣음)
    // 펀딩 시각(UTC 0·8·16시)을 지나면 그때 그 종목 펀딩비
    rfFor(k, ts);
    while (RF.next[k] && ts >= RF.next[k]) {
      const at = RF.next[k], R = RF.rates[k], rate = R.has(at) ? R.get(at) : 0.0001;
      if (Engine.list(S, k).length && (S.fundT[k] || 0) < at) {
        const amt = Engine.applyFunding(S, rate, q.mark, at, k);
        toast(k + ' 펀딩비 ' + (amt > 0 ? '냄' : '받음'), fu(Math.abs(amt), 4) + ' USDT (' + (rate * 100).toFixed(4) + '%' + (R.has(at) ? '' : ', 기록 없어 0.01%로 계산') + ')', amt > 0 ? 'warn' : 'ok');
        afterChange();
      }
      S.fundT[k] = Math.max(S.fundT[k] || 0, at); RF.next[k] += FUND_MS;
    }
    x.fund = { rate: RF.rates[k].has(RF.next[k]) ? RF.rates[k].get(RF.next[k]) : 0.0001, next: RF.next[k] };
    if (main) M.fund = x.fund;
    const before = S.fills.length;
    const mk = Object.assign(bk, { inst: k, last: px, mark: q.mark, t: ts });
    Rot.pre(S, ts);
    if (S.orders.some((o) => iOf(o) === k) || Engine.list(S, k).some((p) => p.tp || p.sl)) Engine.onTrade(S, px, mk);
    const r = Engine.onMark(S, q.mark, mk);
    if (S.fills.length !== before) {
      announceFills(before);
      if (r && r.liq) { toast('강제청산(반대매매)되었습니다', '증거금이 0원이 되었어요.', 'bad'); Replay.play(false); }
      afterChange();
    }
    rotPost(k, q.mark);
    dirtyAcct = true; dirtyHead = true;
  }
  async function histN(tf, end, pages) {
    let out = [];
    let e = end;
    for (let i = 0; i < pages; i++) {
      const b = await Feed.history(tf, e, true, P.inst);
      if (!b.length) break;
      out = b.concat(out); e = b[0].time;
    }
    return out;
  }
  let rpLoadSeq = 0;
  async function loadReplayChart() {
    if (!hasChart) return;
    const my = ++rpLoadSeq;
    const tf = P.tf, tfMs = Feed.TF_MS[tf], t = Replay.t, k = P.inst;
    const b0 = Math.floor(t / tfMs) * tfMs, m0 = Math.floor(t / 60e3) * 60e3;
    $('legend').textContent = '과거 차트 불러오는 중…';
    try {
      const bars = await histN(tf, b0, 3);
      if (b0 < m0) await Replay.fetchM1(b0, m0, k);
      if (my !== rpLoadSeq || k !== P.inst) return;
      const parts = Replay.m1Cached(b0, Math.floor(Replay.t / 60e3) * 60e3, k);
      if (curMin && curMin.time >= b0) parts.push(curMin);
      if (!bars.length && !parts.length) throw new Error('봉 자료가 비어 있어요');
      if (parts.length) bars.push({ time: b0, open: parts[0].open, high: Math.max(...parts.map((x) => x.high)), low: Math.min(...parts.map((x) => x.low)), close: parts[parts.length - 1].close, volume: parts.reduce((a, x) => a + x.volume, 0) });
      Chart.setBars(bars, tfMs, (oldest) => Feed.history(tf, oldest, true, k));
      Chart.setMA(P.ma); drawLines(); Chart.setFills(fillsI());
      legend(Chart.lastBar(), Chart.maAt(Chart.barsCount - 1));
    } catch (e) {
      if (my !== rpLoadSeq) return;
      $('legend').textContent = '과거 차트를 받지 못했어요(' + e.message + '). 잠시 뒤 다시 시도합니다.';
      setTimeout(() => { if (my === rpLoadSeq) loadReplayChart(); }, 5000);
    }
  }
  function rpClock(t) {
    $('rpClock').textContent = kst(t) + ':' + p2(new Date(t).getSeconds());
    $('rpPlay').textContent = Replay.playing ? '⏸ 멈춤' : '▶ 재생';
    $('rpPlay').classList.toggle('on', Replay.playing);
    $('rpMsg').textContent = Replay.ended ? '지금 시각까지 왔어요' : Replay.waiting ? '과거 시세 받는 중…' : '';
    const src = Replay.srcOf(P.inst);
    if (src && $('fSrc').textContent !== src + ' 과거 1분봉') $('fSrc').textContent = src + ' 과거 1분봉';
    dirtyHead = true;
  }
  let rpEnter = 0;
  async function enterReplay(startMs, fresh, bal) {
    if (catching) { toast('잠깐만요', '꺼져 있던 동안을 맞추는 중이에요', 'warn'); return; }
    if (startMs < Feed.earliest(P.inst)) { toast('그 때는 ' + P.inst + ' 자료가 없어요', kst(Feed.earliest(P.inst)).slice(0, 10) + '부터 골라 주세요', 'warn'); return; }
    saveNow();
    startMs = Math.floor(startMs / 60e3) * 60e3;
    if (fresh || !SR) {
      const keep = { lev: SL.lev, mode: SL.mode, feeM: SL.feeM, feeT: SL.feeT, fillRule: SL.fillRule, tiers: SL.tiers, set: Object.assign({}, SL.set) };
      SR = Object.assign(Engine.create(bal || 10000, SL.posMode), keep);
      for (const k of KEYS) SR.fundT[k] = startMs;
      RS = { startMs, t: startMs };
    }
    mode = 'replay'; S = SR;
    const my = ++rpEnter; loadSeq++; // 아직 받는 중인 실시간 차트가 뒤늦게 재생 차트를 덮지 않게
    Feed.stop();
    document.body.classList.add('replaying');
    $('rbar').classList.remove('hide');
    $('hDot').className = 'dot replay'; $('hDot').title = '과거 재생 중';
    $('hSrc').textContent = '과거 재생'; $('fSrc').textContent = '과거 1분봉';
    M.asks = []; M.bids = []; M.trades = []; M.last = 0; M.prevLast = 0; M.mark = 0; M.index = 0; M.tick = null; M.fund = null; curMin = null;
    X = blankX();
    posKey = ''; lotsOpen.clear(); afterChange(); drawModeBtns(); setOC(P.oc);
    RF = { next: {}, rates: {}, from: startMs };
    rfFor(P.inst, startMs);
    $('rpSpeed').value = String(P.rpSpeed || 60);
    await Replay.start(startMs, {
      onTick: replayTick,
      onClock: (t) => { rpClock(t); if (RS) RS.t = t; },
      onEnd: () => toast('재생 끝', '지금 시각까지 왔어요. 실시간으로 돌아가려면 나가기를 누르세요.', ''),
      onError: (e) => toast('과거 시세를 못 받았어요', e.message + ' · 잠시 뒤 다시 시도합니다', 'warn'),
    }, { speed: P.rpSpeed || 60, main: P.inst, insts: activeInsts(SR) });
    if (my !== rpEnter) return; // 받는 동안 나갔음
    Replay.stepTo(startMs); // 시작 시각의 첫 가격을 바로 보여 줌(멈춘 채로도 주문할 수 있게)
    await loadReplayChart();
    if (my !== rpEnter) return;
    toast('과거 재생 시작', kst(startMs) + '부터 · ▶ 재생을 누르세요', 'ok');
  }
  function exitReplay() {
    if (mode !== 'replay') return;
    if (Replay.on) RS = Object.assign({}, RS, { t: Replay.t });
    Replay.stop();
    rpEnter++; rpLoadSeq++;
    mode = 'live'; S = SL; X = blankX();
    document.body.classList.remove('replaying');
    $('rbar').classList.add('hide');
    posKey = ''; lotsOpen.clear(); curMin = null;
    saveNow(); afterChange(); drawModeBtns(); setOC(P.oc);
    startFeed();
    catchUp();
  }
  function replayModal() {
    if (mode === 'replay') { exitReplay(); return; }
    const now = Date.now(), k = P.inst, first = Feed.earliest(k);
    const def = new Date(now - 7 * 86400e3);
    const dIso = (d) => d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
    const srcs = Feed.sources(k).map((x) => x.name + ' ' + kst(x.from).slice(0, 7) + '~').join(' · ');
    openModal('과거 차트 재생 연습', '<p>고른 시각부터 실제 1분봉으로 차트·호가·체결을 다시 흘려보내며 연습합니다(보고 있는 종목과 포지션·주문이 있는 종목). <b>실시간 계좌와 따로인 재생 계좌</b>를 씁니다. 재생 중 실시간 계좌는 멈춰 있다가, 나오면 그동안의 시세로 맞춥니다.</p>' +
      '<p class="rp-src">' + k + ' 과거 1분봉(10년): ' + srcs + '<br>더 좋은 곳(위 순서 앞쪽)이 있는 때는 그곳을 써요. 선물이 없던 때는 현물 가격으로 연습하고, 펀딩비 기록이 없는 때는 0.01%로 계산해요.</p>' +
      (RS && SR ? '<button class="go" id="rpCont">이어서 하기 · ' + kst(RS.t) + ' (재생 계좌 포지션 ' + Engine.list(SR).length + '개 · 지갑 ' + fu(SR.cash) + ' USDT)</button><p class="note">또는 새로 시작:</p>' : '') +
      '<div class="seg"><button data-ago="1">1일 전</button><button data-ago="7">1주 전</button><button data-ago="30">1달 전</button><button data-ago="365">1년 전</button><button data-ago="1095">3년 전</button><button data-ago="1825">5년 전</button><button data-ago="rand">무작위(10년)</button></div>' +
      '<label class="sel">날짜 <input type="date" id="rpD" value="' + dIso(def) + '" min="' + dIso(new Date(first)) + '" max="' + dIso(new Date(now)) + '"></label>' +
      '<label class="sel">시각(한국) <input type="time" id="rpT" value="09:00"></label>' +
      '<label class="sel">재생 계좌 시작 금액(USDT) <input id="rpBal" inputmode="decimal" value="10000"></label>' +
      '<button class="go" id="rpGo">새로 시작</button>' +
      (k === 'BTC' ? '<button class="go alt" id="rpSpkBtn">⚡ 급등락 순간에서 시작 (비트코인 10년)</button><div id="rpSpk"></div>' : '<p class="note">⚡ 급등락 순간 목록은 비트코인만 있어요. 종목을 BTC로 바꾸면 보여요.</p>'));
    const okBal = () => { const bal = parse($('rpBal').value); if (!(bal >= 10 && bal <= 1e8)) { toast('금액 확인', '10 ~ 1억 USDT 사이로 넣어 주세요', 'warn'); return 0; } return bal; };
    document.querySelectorAll('[data-ago]').forEach((b) => b.onclick = () => {
      let t;
      if (b.dataset.ago === 'rand') t = first + 2 * 3600e3 + Math.random() * (now - 4 * 3600e3 - first); else t = Math.max(first, now - (+b.dataset.ago) * 86400e3);
      const d = new Date(t);
      $('rpD').value = dIso(d);
      $('rpT').value = p2(d.getHours()) + ':' + p2(d.getMinutes());
    });
    if ($('rpCont')) $('rpCont').onclick = () => { closeModal(); enterReplay(RS.t, false); };
    $('rpGo').onclick = () => {
      const t = new Date($('rpD').value + 'T' + ($('rpT').value || '09:00')).getTime();
      if (!(t >= first) || t > Date.now() - 3600e3) { toast('시각 확인', kst(first).slice(0, 10) + ' ~ 1시간 전 사이로 골라 주세요', 'warn'); return; }
      const bal = okBal(); if (!bal) return;
      closeModal(); enterReplay(t, true, bal);
    };
    if ($('rpSpkBtn')) $('rpSpkBtn').onclick = () => {
      $('rpSpkBtn').classList.add('hide');
      Spikes.open($('rpSpk'), {
        url: 'data/spikes-btc.json?v=' + APP_VERSION, what: '비트코인',
        onPick: async (t, r, text) => {
          const bal = okBal(); if (!bal) return;
          t = Math.max(t, first);
          if (t > Date.now() - 3600e3) { toast('너무 최근이에요', '1시간 전보다 앞 순간을 골라 주세요', 'warn'); return; }
          closeModal();
          await enterReplay(t, true, bal);
          if (mode === 'replay') toast('⚡ 급등락 연습', text + ' · ' + kst(t) + '부터 시작해요', 'ok');
        },
      });
    };
  }
  $('btnReplay').onclick = replayModal;
  $('rpExit').onclick = exitReplay;
  $('rpPlay').onclick = () => { Replay.play(); rpClock(Replay.t); };
  $('rpSpeed').onchange = () => { P.rpSpeed = +$('rpSpeed').value; Replay.setSpeed(P.rpSpeed); save(); };
  $('rpStep').onclick = () => {
    // 봉 끝(경계 1ms 전)에 멈춰 있으면 다음 봉으로(전에는 같은 경계를 다시 골라 한 번 누른 뒤 멈춰 있었음)
    const ms = Feed.TF_MS[P.tf], to = (Math.floor((Replay.t + 1) / ms) + 1) * ms - 1;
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
    $('hSrc').textContent = name; $('fSrc').textContent = name;
    const k = P.inst;
    M.asks = []; M.bids = []; M.trades = []; M.last = 0; M.prevLast = 0; M.mark = X[k].mark || 0; M.fund = X[k].fund || null; M.tick = X[k].tick || null;
    Feed.start(P.src, P.tf, k);
    loadChart();
    if (P.src === 'okx') Feed.tiers(k).then((t) => { if (t && SL.tiers) { SL.tiers[k] = t; save(); } });
  }

  // ---------- 시작 ----------
  $('feeLine').textContent = '수수료 메이커 ' + (S.feeM * 100) + '% · 테이커 ' + (S.feeT * 100) + '%';
  document.querySelectorAll('[data-tf]').forEach((b) => b.classList.toggle('on', b.dataset.tf === P.tf));
  drawInstHead();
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
    setPx: (px) => { if (P.kind !== 'limit') setKind('limit'); bbo = false; syncBbo(); $('inPx').value = pxIn(px); updateOrderInfo(); },
    inst: () => P.inst, MK,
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
  window.__sim = { get S() { return S; }, get SL() { return SL; }, get SR() { return SR; }, get mode() { return mode; }, get X() { return X; }, P: () => P, M, Engine, Replay, catchUp, switchInst };
})();
