// 순환매 탭 화면(v0.5.0, 옛 '순환매 연습' 앱 기능을 합침): 순환매 도우미 · 지금 장 점검 · 연습 성적 ·
// 순환매 규칙 · 위기 대응 비교 · 순환매 공부 · 옛 순환매 연습 기록(crot-v1, 읽기만).
// 계산은 Rot(js/rotation.js)·Crisis(js/crisis.js)가 이 앱 엔진으로 하고, 여기서는 그리기와 버튼만 맡는다.
const RotUI = (() => {
  'use strict';
  let C = null; // app.js가 넘겨주는 연결 고리
  const E = () => window.Engine;
  const $ = (id) => document.getElementById(id);
  // 가격·수량 소수 자리는 보고 있는 종목(BTC·ETH·SOL·XRP)마다
  const IK = () => (C && C.inst ? C.inst() : 'BTC');
  const SPC = (k) => E().spec(k || IK());
  const fp = (x, k) => (x == null || !isFinite(x)) ? '-' : x.toLocaleString('en-US', { minimumFractionDigits: SPC(k).dec, maximumFractionDigits: SPC(k).dec });
  const fu = (x, d = 2) => (x == null || !isFinite(x)) ? '-' : x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  const fq = (x, k) => (x == null || !isFinite(x)) ? '-' : x.toFixed(SPC(k).qdec);
  const fs = (x, d = 2) => (x == null || !isFinite(x)) ? '-' : (x > 0 ? '+' : '') + fu(x, d);
  const cls = (x) => x > 0 ? 'up' : x < 0 ? 'down' : '';
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const p2 = (n) => String(n).padStart(2, '0');
  const dtm = (t) => { const d = new Date(t); return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes()); };
  const kst = (t) => { const d = new Date(t); return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes()); };
  const isoLocal = (t) => new Date(t - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  const nm = (d) => (d === 'long' ? '롱' : '숏');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const RC = () => Rot.cfg(C.P());
  const OLD_KEY = 'crot-v1', IMP_KEY = 'btcsim-crot-import-v1';

  // ---------- 지금 장 점검용 15분·1시간봉 ----------
  const MK = { c15: [], c1h: [], at: 0, atT: 0, mode: '', inst: '', busy: '', err: '' };
  async function loadMarket() {
    const replay = C.mode() === 'replay', t = C.nowT(), now = Date.now(), k = IK(), id = (replay ? 'replay' : 'live') + k;
    if (MK.busy === id) return; // 다른 종목·모드로 바뀌었으면 옛 요청을 기다리지 않고 새로 받음
    const same = MK.mode === (replay ? 'replay' : 'live') && MK.inst === k;
    if (same && !replay && now - MK.at < 5 * 60e3) return;
    if (same && replay && (Math.abs(t - MK.atT) < 15 * 60e3 || now - MK.at < 3000)) return;
    if (!same && now - MK.at < (MK.err === id ? 5000 : 1500)) return;
    MK.busy = id;
    try {
      const end = replay ? t : undefined;
      const [a, b] = await Promise.all([Feed.history('15m', end, replay, k), Feed.history('1h', end, replay, k)]);
      if (MK.busy !== id) return; // 그 사이 종목이 바뀜
      if (!replay && (!a.length || !b.length)) throw new Error('빈 자료');
      MK.err = '';
      MK.c15 = a.slice(-100); MK.c1h = b.slice(-120); MK.atT = t; MK.mode = replay ? 'replay' : 'live'; MK.inst = k;
    } catch (e) { if (MK.busy !== id) return; MK.err = id; /* 5초 뒤 다시 */ }
    MK.at = Date.now(); MK.busy = '';
  }

  // ---------- 순환매 탭 ----------
  let key = '';
  function draw(v) {
    const s = C.S(), R = RC(), mk = C.M.mark || C.M.last, ik = IK();
    loadMarket();
    const L = E().list(s, ik);
    const k = [C.mode(), ik, s.posMode, E().levOf(s, ik), E().modeOf(s, ik), JSON.stringify(R), s.posHist.length, s.cash.toFixed(2), s.seed, s.deposits || 0,
      s.orders.map((o) => o.id + ':' + o.px + ':' + o.qty).join(','),
      L.map((p) => [p.id, p.qty, p.entry, p.lots.length, p.realized.toFixed(3), p.fees.toFixed(3), p.funding.toFixed(3), p.margin, p.lev].join('|')).join('/'),
      oldCount(), mk ? 1 : 0].join('#');
    if (k !== key || !v.querySelector('.rot')) { key = k; v.innerHTML = build(s, R, mk); }
    live(v, s, R, mk);
  }
  function invalidate() { key = ''; }

  function build(s, R, mk) {
    const rule = '1/' + R.split + ' · 간격 ' + R.step + '% · 정리 +' + R.tp + '% · 추매 ' + R.maxAdds + '번 · 판 손절 ' + (R.stopPct > 0 ? '−' + R.stopPct + '%' + (R.autoStop ? ' 자동' : ' 경고만') : '없음');
    const oc = oldCount();
    return '<div class="rot"><div class="rtools">' +
      '<button data-rt="rules">⚙ 순환매 규칙</button><button data-rt="cmp">위기 대응 비교</button><button data-rt="study">순환매 공부</button>' +
      (oc != null ? '<button data-rt="old">옛 순환매 연습 기록<span class="cnt">' + oc + '판</span></button>' : '') +
      '<span class="rrule">' + esc(rule) + '</span></div>' +
      '<div class="rgrid"><section class="rcard help">' + helpHtml(s, R, mk) + '</section>' +
      '<section class="rcard"><h4>지금 장 점검 <small>' + IK() + 'USDT · ' + (C.mode() === 'replay' ? '재생 시각 기준' : '실시간') + '</small></h4><ul class="wlist" id="rotWarn"></ul><p class="rnote">정해진 기준으로 붙인 참고 표시입니다(예측·추천 아님).</p></section>' +
      '<section class="rcard">' + statHtml(s) + '</section></div></div>';
  }
  const row = (a, b, c) => '<div class="hrow"><span>' + a + '</span><b>' + b + '</b><em>' + c + '</em></div>';
  const modeTxt = (R) => ({ same: '같은 수량', amount: '같은 금액', double: '직전의 2배 수량' }[R.addMode] || '같은 수량');

  function helpHtml(s, R, mk) {
    if (!mk) return '<h4>순환매 도우미</h4><p>시세를 기다리는 중…</p>';
    const ps = E().list(s, IK());
    if (!ps.length) {
      return '<h4>순환매 도우미 <small>' + IK() + 'USDT · 포지션 없음</small></h4>' +
        '<p>1차 진입 수량(1/' + R.split + ' 규칙): <b data-rf="flatq">-</b></p><p data-rf="flatm"></p>' +
        '<p>더 빠지면(숏은 오르면) 마지막 차수보다 ' + R.step + '%마다 ' + modeTxt(R) + ' 추매 → 반등하면 추가분만 정리 → 본전(판)에서 전량 정리를 반복합니다. 규칙은 ⚙ 순환매 규칙에서 바꿔요.</p>' +
        '<div class="hbtns"><button class="pri" data-rq="split">이 수량 주문 칸에 넣기</button></div>';
    }
    return ps.map((p) => posHelp(s, p, R, mk)).join('');
  }

  function posHelp(s, p, R, mk) {
    const pl = Rot.plan(s, p, R, mk), d = p.side, a = pl.after;
    const dn = d === 'long' ? '−' : '+', up = d === 'long' ? '+' : '−';
    const ik = IK(), beOrd = s.orders.find((o) => o.dyn === 'be' && E().instOf(o) === ik && (o.posSide === d || o.posSide === 'net'));
    let h = '<div class="hblk"><h4>순환매 도우미 <span class="' + (d === 'long' ? 'up' : 'down') + '">' + ik + ' ' + nm(d) + ' ' + fq(p.qty) + ' ' + ik + '</span><small>1차 + 추매 ' + pl.adds + '번 · ' + p.lev + 'x ' + (p.mode === 'cross' ? '교차' : '격리') + '</small></h4>';
    h += row('다음 추매', fp(pl.nextPx), fq(pl.nextQty) + ' ' + ik + ' · 마지막 차수(' + pl.last.n + '차 ' + fp(pl.last.px) + ')에서 ' + dn + R.step + '% · 남은 추매 ' + Math.max(0, pl.addsLeft) + '번' +
      ' <span class="gone" data-rf="passed-' + d + '"></span>' + (pl.addsLeft <= 0 ? ' <span class="gone">· 추매 한도</span>' : '') + (!pl.canAdd ? ' <span class="gone">· 증거금 모자람(최대 ' + fq(pl.maxQ) + ')</span>' : ''));
    if (a) h += row('추매하면', '평단 ' + fp(a.entry), '본전(판) ' + fp(a.rbe) + ' · 강제청산가 ' + fp(a.liq) + ' · 이 포지션 증거금 ' + fu(a.im) + ' USDT');
    if (pl.sellLast) h += row(pl.last.n + '차 추가분 정리', fp(pl.sellLast), fq(pl.last.qty) + ' ' + ik + ' · 그 차수 가격 ' + up + R.tp + '%');
    h += row('전량 정리 목표', '본전(판) ' + fp(pl.rbe), '이번 판 실현·수수료·펀딩·나올 때 수수료까지 합쳐 0 · 지금 판 손익 <span data-rf="rp-' + d + '"></span>' + (beOrd ? ' · <b>본전 주문 걸림 ' + fp(beOrd.px) + '</b>' : ''));
    h += row('강제청산가', fp(pl.liq), '증거금이 0원이 되는 가격(이 앱 기준)');
    h += '<div class="hbtns"><button data-ra="add" data-s="' + d + '"' + (pl.addsLeft <= 0 ? ' disabled' : '') + '>추매 지정가 걸기</button>' +
      (pl.sellLast ? '<button data-ra="sell" data-s="' + d + '">추가분 정리 지정가</button>' : '') +
      '<button data-ra="be" data-s="' + d + '">' + (beOrd ? '본전 주문 다시 걸기' : '본전에 전량 정리 걸기') + '</button>' +
      '<button data-ra="half" data-s="' + d + '">부분 손절(절반, 시장가)</button></div>' +
      '<div class="hfill">주문 칸에 넣기: <button data-rq="split" data-s="' + d + '">1/' + R.split + ' 수량</button><button data-rq="base" data-s="' + d + '">1차 물량</button><button data-rq="dbl" data-s="' + d + '">마지막 차수 ×2</button>' +
      '<button data-rp="next" data-s="' + d + '">다음 추매 가격</button><button data-rp="-1">−' + R.step + '% 가격</button><button data-rp="1">+' + R.step + '% 가격</button></div></div>';
    return h;
  }

  function live(v, s, R, mk) {
    if (!mk) return;
    const set = (k, h) => { const e = v.querySelector('[data-rf="' + k + '"]'); if (e && e.innerHTML !== h) e.innerHTML = h; };
    const ik = IK(), ps = E().list(s, ik);
    if (!ps.length) {
      const f = Rot.flatQty(s, R, mk, mk, ik);
      set('flatq', fq(f.qty) + ' ' + ik);
      set('flatm', '가능 잔고(모든 종목 합)의 1/' + R.split + ' = 증거금 ' + fu(f.margin) + ' USDT × ' + f.lev + '배');
    }
    const inv = E().invested(s);
    for (const p of ps) {
      const last = p.lots[p.lots.length - 1], dd = p.side === 'long' ? 1 : -1;
      const nx = last ? E().roundPx(last.px * (1 - dd * R.step / 100), ik, 0) : 0;
      set('passed-' + p.side, nx && (dd > 0 ? mk <= nx : mk >= nx) ? '· 이미 지남(지금 걸면 바로 체결)' : '');
      const rp = E().roundPnl(s, mk, p);
      set('rp-' + p.side, '<span class="' + cls(rp) + '">' + fs(rp) + ' USDT (' + fs(rp / inv * 100) + '%)</span>');
    }
    const ok = MK.mode === (C.mode() === 'replay' ? 'replay' : 'live');
    const ok2 = ok && MK.inst === ik;
    const w = Rot.warnings(s, R, mk, ok2 ? MK.c15 : [], ok2 ? MK.c1h : [], C.nowT(), ik);
    const el = v.querySelector('#rotWarn');
    if (el) {
      const h = w.length ? w.map((x) => '<li class="' + x.lv + '">' + esc(x.m) + '</li>').join('') : '<li class="info">' + (!ok2 && MK.err === (C.mode() === 'replay' ? 'replay' : 'live') + ik ? '분석 자료를 받지 못했어요. 인터넷이 연결되면 저절로 다시 받아요.' : MK.busy || !ok2 ? '분석 자료를 불러오는 중…' : '특별한 경고 없음') + '</li>';
      if (el.innerHTML !== h) el.innerHTML = h;
    }
  }

  function statHtml(s) {
    const inv = E().invested(s);
    const st = Rot.stats(Rot.histItems(s.posHist), inv);
    return '<h4>연습 성적 <small>' + (C.mode() === 'replay' ? '재생 계좌' : '실시간 계좌') + ' · 끝난 포지션 ' + st.n + '개</small></h4>' +
      (st.n ? '<div class="sgrid"><div><span>이긴 판</span><b>' + st.winPct.toFixed(0) + '%</b></div><div><span>합계(USDT)</span><b class="' + cls(st.tot) + '">' + fs(st.tot) + '</b></div><div><span>평균 추매</span><b>' + st.avgAdds.toFixed(1) + '번</b></div>' +
        '<div><span>최고 판</span><b class="' + cls(st.best) + '">' + fs(st.best, 1) + '%</b></div><div><span>판 중 최대 손실</span><b class="' + cls(st.worst) + '">' + fs(st.worst, 1) + '%</b></div><div><span>손절·청산</span><b>' + st.stops + '번</b></div></div>' +
        '<p class="rnote">%는 넣은 돈(' + fu(inv, 0) + ' USDT) 대비 · 판마다 자세한 내용은 포지션 기록 탭</p>' +
        (st.worst < -10 ? '<p class="warnline">한 판에 넣은 돈의 10% 넘게 잃었던 적이 있습니다. 분할 수(1/N)·추매 한도·판 손절을 다시 정해 보세요.</p>' : '')
        : '<p>아직 끝난 판이 없습니다.</p>');
  }

  // ---------- 버튼 ----------
  function onClick(e) {
    const b = e.target.closest('[data-ra],[data-rq],[data-rp],[data-rt]');
    if (!b || !b.closest('.rot')) return;
    const s = C.S(), R = RC(), d = b.dataset.s, mk = C.M.mark || C.M.last, ik = IK();
    if (b.dataset.rt) { ({ rules: openRules, cmp: openCompare, study: openStudy, old: () => openOld() })[b.dataset.rt](); return; }
    if (!(mk > 0)) { C.toast('아직 시세가 없어요', '연결될 때까지 잠깐 기다려 주세요', 'warn'); return; }
    const p = d ? E().posOf(s, ik)[d] : null;
    if (b.dataset.rq) {
      let q = 0;
      if (b.dataset.rq === 'split') q = Rot.flatQty(s, R, C.getPx() || mk, mk, ik).qty;
      else if (p && b.dataset.rq === 'base') q = p.lots[0].qty;
      else if (p && b.dataset.rq === 'dbl') q = E().floorQ(p.lots[p.lots.length - 1].qty * 2, ik);
      if (!(q > 0)) { C.toast('수량을 못 정했어요', '가능 잔고를 확인하세요', 'warn'); return; }
      C.setQty(q); C.toast('주문 칸에 수량 넣음', fq(q) + ' ' + ik, ''); return;
    }
    if (b.dataset.rp) {
      let px;
      if (b.dataset.rp === 'next') { if (!p) return; px = Rot.plan(s, p, R, mk).nextPx; }
      else px = (C.getPx() || mk) * (1 + (+b.dataset.rp) * R.step / 100);
      C.setPx(E().roundPx(px, ik, 0)); C.toast('주문 칸에 가격 넣음', fp(px) + ' USDT (지정가)', ''); return;
    }
    if (C.catching()) { C.toast('잠깐만요', '꺼져 있던 동안의 시세로 맞추는 중이에요', 'warn'); return; }
    const kind = b.dataset.ra, before = s.fills.length;
    let r;
    if (kind === 'half') {
      if (!p) return;
      const q = E().floorQ(p.qty / 2, ik);
      if (!(q >= E().stepOf(ik))) { C.toast('수량이 너무 작아요', '절반이 최소 수량 ' + E().stepOf(ik) + ' ' + ik + '보다 작습니다', 'warn'); return; }
      r = E().place(s, { inst: ik, kind: 'market', side: d === 'long' ? 'sell' : 'buy', posSide: s.posMode === 'hedge' ? d : undefined, qty: q, reduceOnly: true, tag: '부분 손절(절반)' }, C.mkt());
    } else r = Rot.placeHelper(s, d, kind, R, C.mkt());
    if (!r.ok) { C.toast('안 됨', r.msg, 'bad'); return; }
    const filled = s.fills.length !== before, o = r.order || {};
    if (kind === 'half') C.toast('절반 정리', '남은 수량·손실을 확인하세요' + (p.mode === 'cross' ? '(교차라 강제청산가도 멀어져요)' : '(격리는 강제청산가가 그대로예요)'), 'ok');
    else if (!filled && kind === 'add') C.toast('추매 지정가 걸었어요', fq(o.qty) + ' ' + ik + ' @ ' + fp(o.px) + ' · 판이 끝나면 자동 취소', '');
    else if (!filled && kind === 'sell') C.toast('추가분 정리 지정가', fq(o.qty) + ' ' + ik + ' @ ' + fp(o.px), '');
    else if (!filled && kind === 'be') C.toast('본전 전량 정리 걸었어요', '@ ' + fp(o.px) + ' · 추매·정리·펀딩 뒤에도 본전을 따라가요', '');
    C.announceFills(before); C.afterChange(); key = '';
  }

  // ---------- 순환매 규칙 ----------
  function openRules() {
    const r = RC();
    const f = (k, label, help) => '<label class="sel"><span>' + label + '<br><small class="mut">' + help + '</small></span><input data-rk="' + k + '" inputmode="decimal" value="' + r[k] + '"></label>';
    C.openModal('순환매 규칙', '<p>순환매 도우미·지금 장 점검·위기 대응 비교(순환매·물타기)가 이 값으로 계산합니다. 레버리지·수수료는 주문 칸과 ⚙ 설정 값을 그대로 씁니다.</p>' +
      f('split', '분할 수(1/N)', '1차 진입 = 가능 잔고의 1/N을 증거금으로') +
      f('step', '추매 간격(%)', '마지막 차수보다 이만큼 빠지면(숏은 오르면) 다음 추매') +
      f('tp', '추가분 정리 목표(%)', '추매한 차수 가격보다 이만큼 반등하면 그 분만 정리') +
      '<label class="sel"><span>추매 수량 방식<br><small class="mut">같은 수량이 기본(같은 비중 권장)</small></span><select data-rk="addMode"><option value="same">같은 수량</option><option value="amount">같은 금액</option><option value="double">직전의 2배(위험)</option></select></label>' +
      f('maxAdds', '추매 한도(번)', '넘으면 빨간 경고·추매 버튼 막음') +
      f('stopPct', '판 손절(넣은 돈의 %)', '이번 판 손실(실현·수수료·펀딩·평가)이 이만큼이면 판 손절. 0이면 없음') +
      '<label class="sel"><span>판 손절 자동 정리<br><small class="mut">켜면 기준에 닿을 때 시장가 전량 정리</small></span><select data-rk="autoStop"><option value="0">끔(경고만)</option><option value="1">켬(자동 정리)</option></select></label>' +
      '<button class="go" id="rkGo">저장</button>');
    document.querySelector('[data-rk="addMode"]').value = r.addMode;
    document.querySelector('[data-rk="autoStop"]').value = r.autoStop ? '1' : '0';
    $('rkGo').onclick = () => {
      const g = (k) => parseFloat(String(document.querySelector('[data-rk="' + k + '"]').value).replace(/,/g, ''));
      const n = { split: Math.round(g('split')), step: g('step'), tp: g('tp'), maxAdds: Math.round(g('maxAdds')), stopPct: g('stopPct') };
      if (!(n.split >= 1 && n.split <= 200)) return C.toast('분할 수 확인', '1 ~ 200 사이로 넣어 주세요', 'warn');
      if (!(n.step >= 0.05 && n.step <= 50) || !(n.tp >= 0.05 && n.tp <= 50)) return C.toast('간격·정리 목표 확인', '0.05 ~ 50% 사이로 넣어 주세요', 'warn');
      if (!(n.maxAdds >= 0 && n.maxAdds <= 50)) return C.toast('추매 한도 확인', '0 ~ 50번 사이로 넣어 주세요', 'warn');
      if (!(n.stopPct >= 0 && n.stopPct <= 100)) return C.toast('판 손절 확인', '0 ~ 100% 사이로 넣어 주세요', 'warn');
      const P = C.P();
      P.rot = Object.assign({}, n, { addMode: document.querySelector('[data-rk="addMode"]').value, autoStop: document.querySelector('[data-rk="autoStop"]').value === '1' });
      C.save(); C.closeModal(); key = ''; C.toast('순환매 규칙 저장', '', 'ok');
    };
  }

  // ---------- 순환매 공부 ----------
  function openStudy() { C.openModal('순환매 공부', Study.html(), true); }

  // ---------- 위기 대응 비교 ----------
  const CS = { h4: null, h4At: 0, h4Inst: '', last: null, batch: null, busy: false, msg: '' };
  function cmpP() {
    const c = C.P().cmp || {}, s = C.S(), R = RC();
    const n = (v, d) => (isFinite(v) && v > 0 ? v : d);
    return {
      inst: IK(), side: c.side === 'short' ? 'short' : 'long', seed: n(c.seed, 10000), marginPct: n(c.marginPct, 10), lev: n(c.lev, 20), trig: n(c.trig, 50),
      hedgeRel: n(c.hedgeRel, 2), marginAdds: c.marginAdds >= 0 ? c.marginAdds : 2, feeT: s.feeT, feeM: s.feeM, step: R.step, tp: R.tp, maxAdds: R.maxAdds,
    };
  }
  function setCmp(k, v) { const P = C.P(); P.cmp = Object.assign({}, P.cmp, { [k]: v }); C.save(); }
  function openCompare() { C.openModal('위기 대응 비교', '<div id="cmpRoot"></div>', true); drawCmp(); }
  function say(m) { CS.msg = m; const el = $('cmpMsg'); if (el) el.textContent = m; }

  function drawCmp() {
    const root = $('cmpRoot'); if (!root) return;
    const P = cmpP(), c = C.P().cmp || {}, dis = CS.busy ? ' disabled' : '';
    const f = (k, label, val, help) => '<label class="sel"><span>' + label + '<br><small class="mut">' + help + '</small></span><input data-ck="' + k + '" inputmode="decimal" value="' + val + '"></label>';
    root.innerHTML = '<p><b>' + P.inst + 'USDT</b>(보고 있는 종목)에서 과거에 실제로 있었던 <b>급락(롱이 물리는 장면)</b>이나 <b>급등(숏이 물리는 장면)</b>을 골라, 고점(저점) 근처에서 들어갔다고 치고 7가지 대응을 <b>같은 시각·같은 가격·같은 크기</b>로 자동 실행합니다. 어느 방법이 손실을 덜 냈는지, 가장 크게 밀렸을 때 얼마나 위험했는지 비교합니다.</p>' +
      '<p class="note">이 앱 엔진으로 계산: 격리 증거금 · 수수료(테이커 ' + +(P.feeT * 100).toFixed(4) + '%) · 펀딩비 8시간마다(기록 없으면 0.01%) · 강제청산은 증거금 0원일 때만 · 1분봉을 4번 나눠 계산 · 진입 뒤 약 24시간까지(중간에 본전이면 정리). 한 장면으로 결론 내지 말고 \'장면 5개 평균\'으로 확인하세요.</p>' +
      '<div class="seg"><button data-cs="long" class="' + (P.side === 'long' ? 'on' : '') + '">롱 (급락 장면)</button><button data-cs="short" class="' + (P.side === 'short' ? 'on' : '') + '">숏 (급등 장면)</button></div>' +
      f('seed', '시작 금액(USDT)', P.seed, '비교용 계좌(실제 계좌와 따로)') +
      f('marginPct', '진입 증거금(시작 금액의 %)', P.marginPct, fu(P.seed * P.marginPct / 100, 0) + ' USDT') +
      f('lev', '레버리지(배)', P.lev, '격리 강제청산가 ≈ 진입가에서 약 ' + (100 / P.lev).toFixed(1) + '%') +
      f('trig', '위기 신호(증거금 대비 손실 %)', P.trig, '가격이 진입가에서 ' + (P.trig / P.lev).toFixed(2) + '% 밀리면 대응 시작') +
      f('hedgeRel', '헤지 풀기(되돌림 %)', P.hedgeRel, '가장 밀린 가격에서 이만큼 되돌아오면 헤지 정리') +
      f('marginAdds', '증거금 추가 횟수', P.marginAdds, '강제청산가 1.5% 앞에서 처음 증거금만큼') +
      '<p class="note">순환매·물타기는 ⚙ 순환매 규칙 값: 추매 간격 ' + P.step + '% · 정리 목표 ' + P.tp + '% · 추매 한도 ' + P.maxAdds + '번</p>' +
      '<div class="btn2"><button class="pri" id="cmpRand"' + dis + '>' + (P.side === 'long' ? '급락' : '급등') + ' 장면 찾아 비교</button><button id="cmpBatch"' + dis + '>장면 5개 평균 비교</button></div>' +
      '<div class="rowin"><input type="datetime-local" id="cmpAt" value="' + isoLocal(c.at || Date.now() - 7 * 86400e3) + '"><button id="cmpPick"' + dis + '>이 시각에 진입했다면</button></div>' +
      '<p class="msg" id="cmpMsg">' + esc(CS.msg) + '</p><div id="cmpOut"></div>';
    root.querySelectorAll('[data-cs]').forEach((b) => b.onclick = () => { setCmp('side', b.dataset.cs); drawCmp(); });
    root.querySelectorAll('[data-ck]').forEach((el) => el.onchange = () => {
      const k = el.dataset.ck, v = parseFloat(String(el.value).replace(/,/g, ''));
      const lim = { seed: [100, 1e8], marginPct: [1, 100], lev: [1, 100], trig: [5, 95], hedgeRel: [0.1, 50], marginAdds: [0, 10] }[k];
      if (!(v >= lim[0] && v <= lim[1])) { C.toast('값 확인', lim[0] + ' ~ ' + lim[1] + ' 사이로 넣어 주세요', 'warn'); el.value = P[k]; return; }
      setCmp(k, k === 'marginAdds' ? Math.round(v) : v); CS.last = null; CS.batch = null; drawCmp();
    });
    $('cmpRand').onclick = () => runOne('rand');
    $('cmpBatch').onclick = () => runBatch(5);
    $('cmpPick').onclick = () => runOne('pick');
    if (CS.last) drawResult(); else if (CS.batch) drawBatch();
  }

  // OKX 과거 봉은 2초에 20번까지라 요청 사이를 띄우고, 실패하면 두 번 더
  let lastReq = 0;
  async function spaced(fn) {
    for (let i = 0; i < 3; i++) {
      const w = lastReq + 150 - Date.now();
      lastReq = Math.max(Date.now(), lastReq + 150);
      if (w > 0) await sleep(w);
      try { return await fn(); } catch (e) { if (i === 2) throw e; await sleep(1200 * (i + 1)); }
    }
  }
  async function h4Bars() {
    const k = IK();
    if (CS.h4 && CS.h4Inst === k && Date.now() - CS.h4At < 3600e3) return CS.h4;
    say('지난 200일 4시간봉에서 급락·급등 장면 찾는 중…');
    let out = [], end = Date.now();
    for (let i = 0; i < 12; i++) {
      const b = await spaced(() => Feed.history('4h', end, true, k));
      if (!b.length) break;
      out = b.filter((x) => x.time < end).concat(out); end = b[0].time;
    }
    CS.h4 = out.length ? out : null; CS.h4At = Date.now(); CS.h4Inst = k;
    return out;
  }
  async function m1Bars(start, n, label, k) {
    const out = [];
    let t = start;
    while (out.length < n && t < Date.now() - 60e3) {
      const b = await spaced(() => Feed.range('1m', t, k));
      if (!b.length) break;
      for (const x of b) if (x.time >= t && out.length < n) out.push(x);
      t = b[b.length - 1].time + 60e3;
      say(label + ' 1분봉 받는 중… ' + Math.min(100, Math.round(out.length / n * 100)) + '%');
    }
    return out;
  }
  async function scenes(P) {
    const h4 = await h4Bars();
    const mv = P.trig / P.lev; // 위기 신호까지 가격 거리(%)
    let list = Crisis.findScenes(h4, P.side, mv * 1.1);
    if (list.length < 3) list = Crisis.findScenes(h4, P.side, mv * 0.8);
    return list;
  }
  async function loadScene(P, t, fromPeak, label) {
    const start = Math.floor((fromPeak ? t - 2 * 3600e3 : t) / 60e3) * 60e3;
    const m1 = await m1Bars(start, 1560, label, P.inst);
    if (m1.length < 400) throw new Error('이 시간대 1분봉 자료가 부족합니다');
    return { m1, e: fromPeak ? Crisis.entryIndex(m1, P.side, 360) : 0 };
  }
  async function fundFor(sc, k) {
    const a = sc.m1[sc.e].time, b = sc.m1[sc.m1.length - 1].time;
    let list = [];
    try { list = await Feed.fundingHist(a, b + 60e3, k); } catch (e) { list = []; }
    const map = new Map(list.map((x) => [x.t, x.rate]));
    let all = 0;
    for (let t = Math.ceil((a + 1) / 28800e3) * 28800e3; t <= b; t += 28800e3) all++;
    return { rate: (t) => (map.has(t) ? map.get(t) : 0.0001), real: Math.min(map.size, all), all };
  }
  async function runOne(mode) {
    if (CS.busy) return;
    const P = cmpP();
    let t = 0;
    if (mode === 'pick') {
      const v = $('cmpAt') && $('cmpAt').value;
      t = v ? new Date(v).getTime() : 0;
      if (!(t > Date.UTC(2020, 2, 1)) || t > Date.now() - 2 * 3600e3) { C.toast('시각 확인', '2020년 3월 ~ 2시간 전 사이로 골라 주세요', 'warn'); return; }
      setCmp('at', t);
    }
    CS.busy = true; CS.last = null; CS.batch = null; CS.msg = ''; drawCmp();
    try {
      let sc;
      if (mode === 'pick') sc = await loadScene(P, t, false, kst(t));
      else {
        const list = await scenes(P);
        if (!list.length) throw new Error('지난 200일에 조건에 맞는 장면이 없습니다. 위기 신호 %를 낮춰 보세요');
        const pick = list[Math.floor(Math.random() * list.length)];
        sc = await loadScene(P, pick.t, true, kst(pick.t) + ' 장면(' + (P.side === 'long' ? '하락 ' : '상승 ') + pick.move.toFixed(1) + '%)');
      }
      say('펀딩비 기록 받는 중…');
      const fr = await fundFor(sc, P.inst);
      P.fundRate = fr.rate;
      const res = Crisis.runAll(sc.m1, sc.e, P).sort((a, b) => b.final - a.final);
      CS.last = { P, sc, res, move: Crisis.sceneMove(sc.m1, sc.e, P.side), fr };
      CS.msg = '';
    } catch (e) { CS.msg = '안 됨: ' + e.message; }
    CS.busy = false; drawCmp();
  }
  async function runBatch(n) {
    if (CS.busy) return;
    const P = cmpP();
    CS.busy = true; CS.last = null; CS.batch = null; CS.msg = ''; drawCmp();
    try {
      const list = await scenes(P);
      if (!list.length) throw new Error('조건에 맞는 장면이 없습니다. 위기 신호 %를 낮춰 보세요');
      const picks = list.slice().sort(() => Math.random() - 0.5).slice(0, n);
      const agg = Crisis.METHODS.map((m) => Object.assign({}, m, { sum: 0, worst: 0, liq: 0, be: 0, best: -1e9, low: 1e9, n: 0 }));
      const done = [];
      for (let i = 0; i < picks.length; i++) {
        const sc = await loadScene(P, picks[i].t, true, '장면 ' + (i + 1) + '/' + picks.length + ' (' + kst(picks[i].t) + ')');
        const fr = await fundFor(sc, P.inst);
        const res = Crisis.runAll(sc.m1, sc.e, Object.assign({}, P, { fundRate: fr.rate }));
        res.forEach((r, k) => {
          const a = agg[k]; a.n += 1; a.sum += r.pct; a.worst = Math.min(a.worst, r.worstPct); a.liq += r.liq ? 1 : 0;
          a.be += r.reason === '본전 탈출' ? 1 : 0; a.best = Math.max(a.best, r.pct); a.low = Math.min(a.low, r.pct);
        });
        done.push({ t: sc.m1[sc.e].time, move: Crisis.sceneMove(sc.m1, sc.e, P.side), top: res.slice().sort((a, b) => b.final - a.final)[0].name });
      }
      agg.forEach((a) => { a.avg = a.sum / Math.max(1, a.n); });
      CS.batch = { P, agg: agg.sort((a, b) => b.avg - a.avg), scenes: done };
      CS.msg = '';
    } catch (e) { CS.msg = '안 됨: ' + e.message; }
    CS.busy = false; drawCmp();
  }

  function lineChart(cv, series, o) {
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
    if (!W || !H) return;
    cv.width = W * dpr; cv.height = H * dpr;
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const all = series.flatMap((s) => s.pts.map((p) => p.v)).concat((o.hlines || []).map((h) => h.v)).filter((x) => isFinite(x));
    if (!all.length) return;
    let lo = Math.min(...all), hi = Math.max(...all); const pad = (hi - lo) * 0.08 || 1; lo -= pad; hi += pad;
    const padR = 64, plotW = W - padR, top = 8, bot = H - 16;
    const X = (t) => (t - o.t0) / ((o.t1 - o.t0) || 1) * plotW, Y = (v) => top + (bot - top) - (v - lo) / (hi - lo) * (bot - top);
    g.font = '10px sans-serif';
    for (let i = 0; i <= 3; i++) { const v = lo + (hi - lo) * i / 3, y = Y(v); g.strokeStyle = '#1f1f1f'; g.lineWidth = 1; g.beginPath(); g.moveTo(0, y); g.lineTo(plotW, y); g.stroke(); g.fillStyle = '#9a9a9a'; g.fillText(o.fmt(v), plotW + 4, y + 3); }
    for (const h of o.hlines || []) { g.strokeStyle = h.color; g.lineWidth = 1; g.setLineDash([5, 4]); g.beginPath(); g.moveTo(0, Y(h.v)); g.lineTo(plotW, Y(h.v)); g.stroke(); g.setLineDash([]); g.fillStyle = h.color; g.fillText(h.label, 4, Y(h.v) - 3); }
    for (const s of series) { g.strokeStyle = s.color; g.lineWidth = s.w || 1.6; g.beginPath(); s.pts.forEach((p, i) => (i ? g.lineTo(X(p.t), Y(p.v)) : g.moveTo(X(p.t), Y(p.v)))); g.stroke(); }
    g.fillStyle = '#9a9a9a';
    [o.t0, (o.t0 + o.t1) / 2, o.t1].forEach((t, i) => g.fillText(dtm(t), Math.max(0, Math.min(plotW - 62, X(t) - (i ? 31 : 0))), H - 3));
  }

  function drawResult() {
    const out = $('cmpOut'); if (!out) return;
    const { P, sc, res, move, fr } = CS.last;
    const m1 = sc.m1, e = sc.e, entry = m1[e];
    const end = Math.max(...res.map((r) => r.exitT));
    const best = res[0], hold = res.find((r) => r.id === 'hold');
    out.innerHTML = '<div class="rcard"><h4>장면 <small>' + P.inst + 'USDT</small></h4><p>' + nm(P.side) + ' 진입 <b>' + kst(entry.time) + '</b> @ <b>' + fp(entry.open, P.inst) + '</b> · 수량 ' + fq(best.q0, P.inst) + ' ' + P.inst + ' · 이후 가장 ' + (P.side === 'long' ? '낮은' : '높은') + ' 곳 <b class="' + cls(move) + '">' + fs(move) + '%</b> · 위기 신호 ' + fp(best.trigP, P.inst) + '</p>' +
      '<canvas class="lc" id="cvP"></canvas><p class="rnote">가격 · 노란 선 진입가 · 주황 선 위기 신호</p>' +
      '<canvas class="lc tall" id="cvE"></canvas><div class="lg">' + res.map((r) => '<span style="color:' + r.color + '">■ ' + esc(r.name.replace(/\(.*\)/, '')) + '</span>').join('') + '</div>' +
      '<p class="rnote">방법별 계좌 손익(시작 금액 대비 USDT) 흐름 · 펀딩비 ' + fr.all + '번 중 실제 기록 ' + fr.real + '번(나머지는 0.01%로 계산)</p>' +
      '<button class="wbtn" id="cmpPractice">이 장면 과거 재생으로 직접 연습하기</button></div>' +
      '<div class="rcard"><h4>결과 (손실 적은 순)</h4><div class="tw"><table class="rt"><tr><th>방법</th><th class="n">최종</th><th class="n">최대 손실</th><th class="n">수수료·펀딩</th><th>끝</th></tr>' +
      res.map((r, i) => '<tr><td>' + (i + 1) + '. <span style="color:' + r.color + '">■</span> ' + esc(r.name) + '</td><td class="n ' + cls(r.pct) + '"><b>' + fs(r.pct) + '%</b></td><td class="n ' + cls(r.worstPct) + '">' + fs(r.worstPct) + '%</td><td class="n">' + fu(-(r.fees + r.funding)) + '</td><td>' + (r.liq ? '강제청산 있음' : esc(r.reason)) + (!r.acts && r.id !== 'hold' ? ' · 행동 없음' : '') + '</td></tr>').join('') +
      '</table></div><p>이 장면에서 손실이 가장 적었던 방법: <b>' + esc(best.name) + '</b>(' + fs(best.pct) + '%). 버티기는 ' + fs(hold.pct) + '%' + (hold.liq ? ', 강제청산' : '') + '. %는 시작 금액 대비, 지난 장면 결과일 뿐 다음 장면을 말해 주지 않습니다.</p></div>' +
      res.map((r) => '<details class="sbox"><summary><span style="color:' + r.color + '">■</span> ' + esc(r.name) + ' — ' + fs(r.pct) + '%</summary><div class="body"><p class="note">' + esc((Crisis.METHODS.find((m) => m.id === r.id) || {}).rule || '') + '</p><ul class="small">' + r.log.map((l) => '<li>' + dtm(l.t) + ' ' + esc(l.m) + '</li>').join('') + '</ul></div></details>').join('');
    const pts = [];
    for (let i = Math.max(0, e - 120); i < m1.length && m1[i].time <= end + 3600e3; i += 3) pts.push({ t: m1[i].time, v: m1[i].close });
    if (pts.length > 1) lineChart($('cvP'), [{ pts, color: '#d9d9d9', w: 1.3 }], { t0: pts[0].t, t1: pts[pts.length - 1].t, fmt: (v) => v.toLocaleString('en-US', { maximumFractionDigits: v < 10 ? 4 : v < 1000 ? 2 : 0 }), hlines: [{ v: entry.open, color: '#f0c419', label: '진입' }, { v: best.trigP, color: '#f0a33a', label: '위기 신호' }] });
    lineChart($('cvE'), res.map((r) => ({ pts: r.curve, color: r.color })), { t0: entry.time, t1: end, fmt: (v) => (v < 0 ? '−' : '') + Math.abs(v).toFixed(0), hlines: [{ v: 0, color: '#9aa4b2', label: '본전' }] });
    $('cmpPractice').onclick = () => practice(entry.time - 3600e3, P.seed);
  }
  function practice(t, bal) {
    const SR = C.SR();
    const has = SR && (E().list(SR).length || SR.posHist.length || SR.orders.length);
    C.openModal('이 장면 직접 연습하기', '<p>' + kst(t) + '(진입 1시간 전)부터 과거 재생을 시작합니다. 재생 계좌를 ' + fu(bal, 0) + ' USDT로 새로 시작해요.</p>' +
      (has ? '<p class="warnline">지금 재생 계좌의 포지션·미체결·기록(끝난 포지션 ' + SR.posHist.length + '개)은 지워집니다. 실시간 계좌는 그대로예요.</p>' : '') +
      '<button class="go" id="cpGo">재생 시작</button><button class="wbtn sub" id="cpBack">비교로 돌아가기</button>');
    $('cpGo').onclick = () => { C.closeModal(); C.enterReplay(t, true, bal); };
    $('cpBack').onclick = openCompare;
  }
  function drawBatch() {
    const out = $('cmpOut'); if (!out) return;
    const { P, agg, scenes: sc } = CS.batch;
    out.innerHTML = '<div class="rcard"><h4>장면 ' + sc.length + '개 평균 (손실 적은 순)</h4>' + (sc.length < 5 ? '<p>조건에 맞는 장면이 ' + sc.length + '개뿐입니다. 위기 신호 %를 낮추거나 레버리지를 올리면 장면이 늘어납니다.</p>' : '') +
      '<div class="tw"><table class="rt"><tr><th>방법</th><th class="n">평균</th><th class="n">최고 ~ 최저</th><th class="n">최대 손실</th><th class="n">강제청산</th><th class="n">본전 탈출</th></tr>' +
      agg.map((a) => '<tr><td><span style="color:' + a.color + '">■</span> ' + esc(a.name) + '</td><td class="n ' + cls(a.avg) + '"><b>' + fs(a.avg) + '%</b></td><td class="n">' + fs(a.best, 1) + ' ~ ' + fs(a.low, 1) + '</td><td class="n ' + cls(a.worst) + '">' + fs(a.worst, 1) + '%</td><td class="n">' + a.liq + '</td><td class="n">' + a.be + '</td></tr>').join('') +
      '</table></div><p>평균 손실이 가장 적었던 방법: <b>' + esc(agg[0].name) + '</b>. 평균이 좋아도 \'최대 손실\'이 크거나 강제청산이 있으면 실전에서 버티기 어렵습니다.</p>' +
      '<p class="rnote">' + (P.side === 'long' ? '롱·급락' : '숏·급등') + ' · 증거금 시작 금액의 ' + P.marginPct + '% · ' + P.lev + '배 · 위기 신호 −' + P.trig + '%</p></div>' +
      '<div class="rcard"><h4>쓴 장면</h4><ul class="wlist">' + sc.map((x) => '<li class="info">' + kst(x.t) + ' · ' + fs(x.move, 1) + '% · 1위 ' + esc(x.top) + '</li>').join('') + '</ul></div>';
  }

  // ---------- 옛 '순환매 연습' 기록(읽기만) ----------
  let OLD = null;
  function loadOld() {
    OLD = [];
    const read = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } };
    const dev = Rot.parseCrot(read(OLD_KEY)); if (dev) OLD.push({ id: 'dev', label: '이 기기', d: dev, key: OLD_KEY });
    const imp = Rot.parseCrot(read(IMP_KEY)); if (imp) OLD.push({ id: 'imp', label: '가져온 백업 파일', d: imp, key: IMP_KEY });
    return OLD;
  }
  function oldCount() { if (!OLD) loadOld(); return OLD.length ? OLD.reduce((a, x) => a + x.d.count, 0) : null; }

  function openOld(sid, acct) {
    loadOld();
    const src = OLD.find((x) => x.id === sid) || OLD[0];
    if (!src) {
      C.openModal('옛 순환매 연습 기록', '<p>이 기기에는 옛 \'순환매 연습\' 앱 기록이 없어요. 다른 기기에서 저장한 백업 파일(순환매연습_백업_….json)이 있으면 불러올 수 있어요.</p>' + impBtn(), true);
      bindImp(); return;
    }
    const A = src.d.accts;
    acct = acct || (A.live && (A.live.rounds.length || A.live.pos) ? 'live' : 'replay');
    const a = A[acct] || { seed: 0, cash: 0, rounds: [], pos: null };
    const st = Rot.stats(Rot.crotItems(a.rounds), a.seed);
    const cnt = (k) => (A[k] ? A[k].rounds.length : 0);
    const term = (x) => String(x || '').replace(/강제 청산/g, '강제청산');
    let h = '<p>옛 \'순환매 연습\' 앱에 저장된 기록입니다. <b>읽기만 하고 지우거나 바꾸지 않아요.</b> 옛 앱은 계산 방식이 조금 달라(강제청산이 유지증거금 기준·펀딩비 없음) 이 앱 기록과 섞지 않고 따로 보여 줍니다.</p>';
    if (OLD.length > 1) h += '<div class="seg">' + OLD.map((x) => '<button data-os="' + x.id + '" class="' + (x === src ? 'on' : '') + '">' + x.label + ' (' + x.d.count + '판)</button>').join('') + '</div>';
    h += '<div class="seg"><button data-oa="live" class="' + (acct === 'live' ? 'on' : '') + '">실시간 계좌 (' + cnt('live') + '판)</button><button data-oa="replay" class="' + (acct === 'replay' ? 'on' : '') + '">과거 재생 계좌 (' + cnt('replay') + '판)</button></div>';
    h += '<div class="rcard"><h4>연습 성적 <small>' + src.label + '</small></h4>' + (st.n ? '<div class="sgrid"><div><span>판 수</span><b>' + st.n + '</b></div><div><span>이긴 판</span><b>' + st.winPct.toFixed(0) + '%</b></div><div><span>합계(USDT)</span><b class="' + cls(st.tot) + '">' + fs(st.tot) + '</b></div>' +
      '<div><span>평균 추매</span><b>' + st.avgAdds.toFixed(1) + '번</b></div><div><span>최고 판</span><b class="' + cls(st.best) + '">' + fs(st.best, 1) + '%</b></div><div><span>판 중 최대 손실</span><b class="' + cls(st.worst) + '">' + fs(st.worst, 1) + '%</b></div></div>' +
      '<p class="rnote">손절·청산으로 끝난 판 ' + st.stops + '개 · 마지막 지갑 ' + fu(a.cash) + ' USDT (시드 ' + fu(a.seed, 0) + ') · %는 시드 대비</p>' +
      (st.worst < -10 ? '<p class="warnline">한 판에 시드의 10% 넘게 잃었던 적이 있습니다. 분할 수(1/N)·추매 한도·판 손절을 다시 정해 보세요.</p>' : '') : '<p>끝난 판이 없습니다.</p>') + '</div>';
    const ins = src.d.insts || {}, ik = Object.keys(ins);
    if (ik.length > 1 || (ik[0] && ik[0] !== 'BTC')) h += '<p class="note">종목: ' + ik.map((k) => k + ' ' + ins[k] + '판').join(' · ') + ' — 옛 앱은 판마다 종목을 적지 않아 체결 가격대로 짐작했어요(옛 설정 종목 ' + esc(src.d.def || 'BTC') + ').</p>';
    if (a.pos) h += '<div class="rcard"><h4>끝나지 않은 판 <small>옛 앱에서 멈춘 그대로</small></h4><p><b class="itag">' + a.pos.inst + 'USDT</b> <span class="' + (a.pos.side === 'long' ? 'up' : 'down') + '">' + nm(a.pos.side) + '</span> ' + fq(a.pos.qty, a.pos.inst) + ' ' + a.pos.inst + ' · 평단 <b>' + fp(a.pos.avg, a.pos.inst) + '</b> · 추매 ' + a.pos.adds + '번 · ' + (a.pos.openedAt ? dtm(a.pos.openedAt) + ' 시작' : '') + ' · 이번 판 실현 ' + fs(a.pos.realized) + ' · 수수료 ' + fu(a.pos.fees) + '</p><p class="rnote">이 앱 계좌로 옮겨지지 않아요(계산 방식이 달라서). 이어서 연습하려면 이 앱에서 새로 진입하세요.</p></div>';
    h += '<h5>판 기록 (최근 것부터, 누르면 체결 내용)</h5>' + (a.rounds.length ? a.rounds.map((r, i) => '<details class="sbox" data-ri="' + i + '"><summary><b class="itag">' + r.inst + '</b> <span class="' + (r.side === 'long' ? 'up' : 'down') + '">' + nm(r.side) + '</span> ' + dtm(r.openedAt) + ' → ' + dtm(r.closedAt) + ' · 추매 ' + Math.max(0, (r.adds || 1) - 1) + '번 · <b class="' + cls(r.net) + '">' + fs(r.net) + ' (' + fs(r.pctSeed, 1) + '%)</b>' + (r.reason ? ' · <span class="down">' + esc(term(r.reason)) + '</span>' : '') + '</summary><div class="body"></div></details>').join('') : '<p>아직 끝난 판이 없습니다.</p>');
    h += '<div class="btn2"><button id="oldExp">옛 기록 백업 파일 저장</button>' + impBtn(true) + '</div>';
    C.openModal('옛 순환매 연습 기록', h, true);
    document.querySelectorAll('[data-os]').forEach((b) => b.onclick = () => openOld(b.dataset.os));
    document.querySelectorAll('[data-oa]').forEach((b) => b.onclick = () => openOld(src.id, b.dataset.oa));
    document.querySelectorAll('details[data-ri]').forEach((el) => el.addEventListener('toggle', () => {
      const body = el.querySelector('.body'); if (!el.open || body.childElementCount) return;
      const r = a.rounds[+el.dataset.ri];
      body.innerHTML = '<p class="note">실현 ' + fs(r.realized) + ' · 수수료 ' + fu(r.fees) + ' · 판 중 최저 ' + fs(r.minPnl) + ' · 최대 차수 ' + (r.maxLots || '-') + '</p><div class="tw"><table class="rt"><tr><th>시각</th><th>내용</th><th class="n">가격</th><th class="n">수량</th><th class="n">손익</th></tr>' +
        (r.fills || []).map((f) => '<tr><td>' + dtm(f.t) + '</td><td>' + esc(term(f.type)) + ' <span class="mut">' + esc(f.kind || '') + '</span></td><td class="n">' + fp(+f.price, r.inst) + '</td><td class="n">' + fq(+f.qty, r.inst) + '</td><td class="n ' + cls(f.pnl) + '">' + (f.pnl ? fs(f.pnl) : '') + '</td></tr>').join('') + '</table></div>';
    }));
    $('oldExp').onclick = () => {
      const txt = localStorage.getItem(src.key) || JSON.stringify(src.d);
      const u = URL.createObjectURL(new Blob([txt], { type: 'application/json' }));
      const l = document.createElement('a'); l.href = u; l.download = '순환매연습_백업_' + new Date().toISOString().slice(0, 10) + '.json'; l.click();
      setTimeout(() => URL.revokeObjectURL(u), 3000);
    };
    bindImp();
  }
  const impBtn = (inRow) => '<label class="' + (inRow ? 'wbtn' : 'wbtn') + '" style="text-align:center;cursor:pointer;margin-top:' + (inRow ? '0' : '8px') + '">다른 기기 백업 불러오기<input type="file" id="oldImp" accept="application/json,.json" hidden></label>';
  function bindImp() {
    const el = $('oldImp'); if (!el) return;
    el.onchange = async () => {
      const f = el.files[0]; if (!f) return;
      let txt = '', d = null;
      try { txt = await f.text(); d = Rot.parseCrot(JSON.parse(txt)); } catch (e) { d = null; }
      if (!d) { C.toast('옛 순환매 연습 백업이 아니에요', '순환매연습_백업_….json 파일을 골라 주세요', 'bad'); return; }
      try { localStorage.setItem(IMP_KEY, txt); } catch (e) { C.toast('저장 공간이 모자라요', '', 'bad'); return; }
      loadOld(); key = ''; C.toast('옛 기록 불러옴', d.count + '판', 'ok'); openOld('imp');
    };
  }

  // 처음 한 번: 이 기기에서 옛 앱 기록을 찾으면 알려 줌
  function noticeOnce(tries) {
    const P = C.P();
    if (P.crotSeen) return;
    loadOld();
    const dev = OLD.find((x) => x.id === 'dev');
    if (!dev || (!dev.d.count && !dev.d.open)) return;
    if (C.modalOpen() || C.catching()) { if ((tries || 0) < 20) setTimeout(() => noticeOnce((tries || 0) + 1), 3000); return; }
    P.crotSeen = true; C.save();
    C.openModal('순환매 연습이 여기로 합쳐졌어요', '<p>옛 \'순환매 연습\' 앱의 기능(순환매 도우미·지금 장 점검·판 손절·위기 대응 비교·순환매 공부)이 이 앱 아래 <b>순환매</b> 탭으로 들어왔어요.</p>' +
      '<p>이 기기에서 옛 앱 기록 <b>' + dev.d.count + '판</b>' + (dev.d.open ? '(끝나지 않은 판 ' + dev.d.open + '개 따로)' : '') + '을 찾았어요. 순환매 탭 › 옛 순환매 연습 기록에서 언제든 볼 수 있어요. 옛 기록은 지우지 않고 읽기만 해요.</p>' +
      '<button class="go" id="onGo">옛 기록 보기</button><button class="wbtn sub" id="onTab">순환매 탭 열기</button>');
    $('onGo').onclick = () => openOld('dev');
    $('onTab').onclick = () => { C.closeModal(); C.showRotTab(); };
  }

  function init(ctx) {
    C = ctx;
    $('bview').addEventListener('click', onClick);
    loadOld();
    setTimeout(() => noticeOnce(0), 2500);
  }

  return { init, draw, invalidate, openCompare, openStudy, openOld, openRules, noticeOnce, _cs: CS };
})();
