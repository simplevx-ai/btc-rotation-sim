// 차트: TradingView Lightweight Charts(아파치 2.0) 위에 캔들·거래량·이동평균·내 주문선·체결 표시
const Chart = (() => {
  'use strict';
  let LW = window.LightweightCharts;
  const TZ = -new Date().getTimezoneOffset() * 60; // 한국 = +9시간(초). 차트는 UTC로 그려서 시간만 옮겨 보여 준다.
  let chart, candle, vol, maS = [], markers = null;
  let bars = [], tfMs = 60e3, lines = [], onLoadMore = null, loadingMore = false, noMore = false, gen = 0;
  let colors = { up: '#25a750', down: '#ca3f64' };
  const MA = [{ n: 7, c: '#f0b90b' }, { n: 25, c: '#e0478b' }, { n: 99, c: '#8a6cf0' }];
  let showMA = true;
  let dec = 1; // 가격 소수 자리(종목마다: BTC 1, ETH·SOL 2, XRP 4)
  const fmtPx = (p) => p.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });

  const toT = (ms) => Math.floor(ms / 1000) + TZ;

  function init(el, opts) {
    LW = window.LightweightCharts; // 차트 프로그램이 이 파일보다 늦게 도착했을 수 있음
    colors = opts.colors || colors;
    chart = LW.createChart(el, {
      autoSize: true,
      layout: { background: { type: 'solid', color: '#000000' }, textColor: '#8b8b8b', fontSize: 11, attributionLogo: true, panes: { separatorColor: '#1c1c1c', enableResize: true } },
      grid: { vertLines: { color: '#111111' }, horzLines: { color: '#111111' } },
      crosshair: { mode: LW.CrosshairMode.Normal, vertLine: { color: '#5a5a5a', labelBackgroundColor: '#2b2b2b' }, horzLine: { color: '#5a5a5a', labelBackgroundColor: '#2b2b2b' } },
      rightPriceScale: { borderColor: '#1c1c1c', scaleMargins: { top: 0.08, bottom: 0.08 } },
      timeScale: { borderColor: '#1c1c1c', timeVisible: true, secondsVisible: false, rightOffset: 8, barSpacing: 7 },
      localization: { locale: 'ko-KR', priceFormatter: (p) => fmtPx(p) },
    });
    candle = chart.addSeries(LW.CandlestickSeries, {
      upColor: colors.up, downColor: colors.down, borderVisible: false, wickUpColor: colors.up, wickDownColor: colors.down,
      priceFormat: { type: 'price', precision: 1, minMove: 0.1 },
    });
    vol = chart.addSeries(LW.HistogramSeries, { priceFormat: { type: 'volume' }, priceLineVisible: false, lastValueVisible: false }, 1);
    try { chart.panes()[1].setHeight(90); } catch (e) {}
    maS = MA.map((m) => chart.addSeries(LW.LineSeries, { color: m.c, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false }));
    try { markers = LW.createSeriesMarkers(candle, []); } catch (e) { markers = null; }
    resetMenu(el);
    chart.timeScale().subscribeVisibleLogicalRangeChange((r) => {
      if (!r || loadingMore || noMore || !onLoadMore || !bars.length) return;
      if (r.from < 15) more();
    });
    return chart;
  }

  // 차트 처음대로: 봉 간격·오른쪽 여백·가격 자동 맞춤·아래 거래량 칸 높이를 처음 값으로, 마지막 봉으로 이동
  function reset() {
    if (!chart) return;
    const ts = chart.timeScale();
    ts.applyOptions({ rightOffset: 8, barSpacing: 7 });
    try { chart.priceScale('right').applyOptions({ autoScale: true, scaleMargins: { top: 0.08, bottom: 0.08 } }); } catch (e) {}
    try { chart.panes().forEach((p, i) => { if (i > 0) p.setHeight(90); p.priceScale('right').applyOptions({ autoScale: true }); }); } catch (e) {}
    ts.scrollToPosition(8, false); // 오른쪽 여백 8칸, 바로 이동
  }

  // 오른쪽 마우스(폰은 길게 누르기)로 "차트 처음대로" 버튼 띄우기
  function resetMenu(el) {
    const m = document.createElement('div');
    m.className = 'chartmenu hide';
    m.innerHTML = '<button type="button">↺ 차트 처음대로</button>';
    document.body.appendChild(m);
    const hide = () => m.classList.add('hide');
    let shownAt = 0;
    const show = (x, y, touch) => {
      m.classList.remove('hide'); shownAt = Date.now();
      const w = m.offsetWidth, h = m.offsetHeight;
      const top = touch ? y - h - 16 : y; // 폰: 손가락에 가리지 않게 위쪽
      m.style.left = Math.max(6, Math.min(x - (touch ? w / 2 : 0), window.innerWidth - w - 6)) + 'px';
      m.style.top = Math.max(6, Math.min(top < 6 ? y + 16 : top, window.innerHeight - h - 6)) + 'px';
    };
    m.querySelector('button').addEventListener('click', (e) => { e.stopPropagation(); if (Date.now() - shownAt < 400) return; reset(); hide(); });
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); show(e.clientX, e.clientY); });
    let lp = null, sx = 0, sy = 0;
    const stop = () => { clearTimeout(lp); lp = null; };
    el.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) { stop(); return; }
      sx = e.touches[0].clientX; sy = e.touches[0].clientY;
      stop(); lp = setTimeout(() => { lp = null; show(sx, sy, true); }, 650);
    }, { passive: true });
    el.addEventListener('touchmove', (e) => { const p = e.touches[0]; if (p && Math.hypot(p.clientX - sx, p.clientY - sy) > 10) stop(); }, { passive: true });
    el.addEventListener('touchend', stop, { passive: true });
    el.addEventListener('touchcancel', stop, { passive: true });
    document.addEventListener('pointerdown', (e) => { if (!m.contains(e.target)) hide(); }, true);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hide(); });
    window.addEventListener('scroll', hide, { passive: true });
  }

  async function more() {
    loadingMore = true;
    const my = gen;
    try {
      const older = await onLoadMore(bars[0].time);
      if (my !== gen) return; // 받는 동안 종목·시간봉이 바뀌었으면 새 차트에 섞지 않음
      const fresh = (older || []).filter((b) => b.time < bars[0].time);
      if (!fresh.length) { noMore = true; return; }
      const ts = chart.timeScale();
      const r = ts.getVisibleLogicalRange();
      bars = fresh.concat(bars);
      redrawAll();
      if (r) ts.setVisibleLogicalRange({ from: r.from + fresh.length, to: r.to + fresh.length });
    } catch (e) { console.warn('과거 봉 받기 실패', e); }
    finally { setTimeout(() => { loadingMore = false; }, 300); }
  }

  function volBar(b) { return { time: toT(b.time), value: b.volume, color: b.close >= b.open ? colors.up + '80' : colors.down + '80' }; }
  function cBar(b) { return { time: toT(b.time), open: b.open, high: b.high, low: b.low, close: b.close }; }

  function maData(n) {
    const out = []; let sum = 0;
    for (let i = 0; i < bars.length; i++) {
      sum += bars[i].close;
      if (i >= n) sum -= bars[i - n].close;
      if (i >= n - 1) out.push({ time: toT(bars[i].time), value: sum / n });
    }
    return out;
  }
  function redrawAll() {
    candle.setData(bars.map(cBar));
    vol.setData(bars.map(volBar));
    MA.forEach((m, i) => maS[i].setData(showMA ? maData(m.n) : []));
  }

  function setBars(list, tfMsNew, loadMore) {
    bars = list.slice(); tfMs = tfMsNew; onLoadMore = loadMore; noMore = false; gen++;
    redrawAll();
    chart.timeScale().scrollToRealTime();
  }

  // 실시간 봉 하나 반영(같은 시간이면 고치고, 새 시간이면 붙임)
  function update(b) {
    if (!bars.length) return;
    const last = bars[bars.length - 1];
    if (b.time < last.time) return;
    if (b.time === last.time) bars[bars.length - 1] = b; else bars.push(b);
    candle.update(cBar(b));
    vol.update(volBar(b));
    if (showMA) MA.forEach((m, i) => {
      if (bars.length >= m.n) { let s = 0; for (let k = bars.length - m.n; k < bars.length; k++) s += bars[k].close; maS[i].update({ time: toT(b.time), value: s / m.n }); }
    });
  }
  // 체결가로 지금 봉 움직이기(웹소켓 봉보다 촘촘하게)
  function tick(px, qty, ts, force) {
    if (!bars.length) return;
    const last = bars[bars.length - 1];
    const start = Math.floor(ts / tfMs) * tfMs;
    if ((tfMs >= 86400e3 && !force) || start < last.time) return; // 실시간 일봉은 웹소켓 봉만 씀(재생 때는 force)
    if (start === last.time) update({ time: last.time, open: last.open, high: Math.max(last.high, px), low: Math.min(last.low, px), close: px, volume: last.volume + (qty || 0) });
    else if (start > last.time) update({ time: start, open: px, high: px, low: px, close: px, volume: qty || 0 });
  }

  function setLines(list) {
    for (const l of lines) candle.removePriceLine(l);
    lines = list.filter((x) => x.price > 0).map((x) => candle.createPriceLine({
      price: x.price, color: x.color, lineWidth: 1, lineStyle: x.style == null ? LW.LineStyle.Dashed : x.style, axisLabelVisible: x.axis !== false, title: x.title || '',
    }));
  }

  function setFills(fills) {
    if (!markers) return;
    const ms = fills.slice(0, 200).map((f) => ({
      time: toT(Math.floor(f.t / tfMs) * tfMs), position: f.side === 'buy' ? 'belowBar' : 'aboveBar',
      // 12-15: 봉 색과 헷갈리지 않게 매수=노랑, 매도=분홍, 강제청산=주황 네모 + 글자·가격
      color: /강제/.test(f.act || '') ? '#FF8A00' : (f.side === 'buy' ? '#FFD60A' : '#FF4FD8'),
      shape: /강제/.test(f.act || '') ? 'square' : (f.side === 'buy' ? 'arrowUp' : 'arrowDown'), size: 1.6,
      text: (/강제/.test(f.act || '') ? '청산 ' : (f.side === 'buy' ? '매수 ' : '매도 ')) + Number(f.px).toLocaleString('en-US', { maximumFractionDigits: Math.max(2, dec) }),
    })).filter((m) => bars.length && m.time >= toT(bars[0].time)).sort((a, b) => a.time - b.time);
    markers.setMarkers(ms);
  }

  // 종목을 바꿀 때 가격 소수 자리·최소 움직임 맞추기
  function setPrecision(d, tick) {
    dec = d;
    if (!candle) return;
    candle.applyOptions({ priceFormat: { type: 'price', precision: d, minMove: tick } });
    chart.applyOptions({ localization: { locale: 'ko-KR', priceFormatter: (p) => fmtPx(p) } });
  }
  function setColors(c) {
    colors = c;
    candle.applyOptions({ upColor: c.up, downColor: c.down, wickUpColor: c.up, wickDownColor: c.down });
    redrawAll();
  }
  function setMA(v) { showMA = v; MA.forEach((m, i) => maS[i].setData(v ? maData(m.n) : [])); }

  // 십자선 위치의 봉 정보(없으면 마지막 봉)
  function onHover(fn) {
    chart.subscribeCrosshairMove((p) => {
      let b = null;
      if (p && p.time != null) { const t = (p.time - TZ) * 1000; b = bars.find((x) => x.time === t) || null; }
      fn(b || bars[bars.length - 1] || null, b ? maAt(bars.indexOf(b)) : maAt(bars.length - 1));
    });
  }
  function maAt(i) {
    return MA.map((m) => { if (i < m.n - 1 || i < 0) return null; let s = 0; for (let k = i - m.n + 1; k <= i; k++) s += bars[k].close; return { n: m.n, c: m.c, v: s / m.n }; });
  }
  function onClickPrice(fn) {
    chart.subscribeClick((p) => { if (!p || !p.point) return; const px = candle.coordinateToPrice(p.point.y); if (px > 0) fn(px); });
  }
  const lastBar = () => bars[bars.length - 1] || null;

  return { init, reset, setBars, update, tick, setLines, setFills, setColors, setPrecision, setMA, onHover, onClickPrice, lastBar, maAt, get barsCount() { return bars.length; } };
})();
