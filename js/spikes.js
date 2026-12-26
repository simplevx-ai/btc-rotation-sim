// 급등락 순간 고르기: 10년 1분봉으로 미리 계산해 둔 급등락 목록(data/spikes-*.json)에서 골라 그 직전부터 재생한다.
// 목록에는 시각·방향·움직임%·별·뒤 결과만 있다(시세 원본은 없음). 코인 선물 모의투자·나스닥 선물 연습이 같은 파일을 쓴다.
//  열: [시각(UTC초), 방향(1 급등·-1 급락), 구간(분), 움직임%, 별(2~5), 15분 뒤%, 1시간 뒤%, 4시간 뒤%, 하루 뒤%, 1시간 뒤 이어감(1)·되돌림(0)]
const Spikes = (() => {
  'use strict';
  const cache = {};
  function load(url) {
    if (!cache[url]) cache[url] = fetch(url).then((r) => { if (!r.ok) throw new Error('서버 응답 ' + r.status); return r.json(); }).catch((e) => { delete cache[url]; throw e; });
    return cache[url];
  }
  const p2 = (n) => String(n).padStart(2, '0');
  const kst = (sec) => { const d = new Date(sec * 1000 + 9 * 3600e3); return d.getUTCFullYear() + '-' + p2(d.getUTCMonth() + 1) + '-' + p2(d.getUTCDate()) + ' ' + p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes()); };
  const yearOf = (sec) => new Date(sec * 1000 + 9 * 3600e3).getUTCFullYear();
  const stars = (n) => '<span class="sk-st">' + '★'.repeat(n) + '<i>' + '★'.repeat(5 - n) + '</i></span>';
  const pct = (x) => (x == null ? '-' : '<span class="' + (x > 0 ? 'up' : x < 0 ? 'down' : '') + '">' + (x > 0 ? '+' : '') + x.toFixed(2) + '%</span>');
  const win = (w) => (w >= 60 ? w / 60 + '시간' : w + '분');

  // box: 그릴 자리. opts = { url, what(예 '비트코인'), onPick(startMs, row, text) }
  async function open(box, opts) {
    box.innerHTML = '<p class="note">급등락 목록 불러오는 중…</p>';
    let J;
    try { J = await load(opts.url); } catch (e) { box.innerHTML = '<p class="note">목록을 못 불러왔어요(' + (e instanceof SyntaxError ? '받은 자료가 깨졌어요' : e.message) + ')</p><button class="go alt">다시 불러오기</button>'; box.querySelector('button').onclick = () => open(box, opts); return; }
    const rows = J.rows || [];
    const years = [...new Set(rows.map((r) => yearOf(r[0])))].sort();
    const v = open.v || (open.v = { y: '', d: '0', s: '3', o: 'new', l: '30', a: false });
    box.innerHTML = '<p class="note">' + (opts.what || '') + ' 10년 1분봉에서 찾은 급등락 ' + rows.length.toLocaleString() + '개(★2 이상, ' + (J.about || '') + ' · ' + (J.made || '') + ' 계산). 누르면 <b>그 움직임이 시작되기 조금 전부터</b> 재생 계좌를 새로 시작해요.</p>' +
      '<div class="sk-f">' +
      '<label class="sel">연도 <select id="skY"><option value="">전체</option>' + years.map((y) => '<option>' + y + '</option>').join('') + '</select></label>' +
      '<label class="sel">방향 <select id="skD"><option value="0">전체</option><option value="1">급등 ▲</option><option value="-1">급락 ▼</option></select></label>' +
      '<label class="sel">크기 <select id="skS"><option value="2">★2 이상</option><option value="3">★3 이상</option><option value="4">★4 이상</option><option value="5">★5만</option></select></label>' +
      '<label class="sel">순서 <select id="skO"><option value="new">최근 것부터</option><option value="old">오래된 것부터</option><option value="big">큰 것부터</option></select></label>' +
      '<label class="sel">시작 <select id="skL"><option value="10">움직임 10분 전부터</option><option value="30">30분 전부터</option><option value="60">1시간 전부터</option><option value="240">4시간 전부터</option></select></label>' +
      '<label class="chk"><input type="checkbox" id="skA"> 뒤에 어떻게 됐는지 보기(복기용 · 연습 전엔 끄기)</label>' +
      '</div><p class="note" id="skN"></p><div class="sk-list" id="skList"></div>';
    const $ = (id) => box.querySelector('#' + id);
    $('skY').value = v.y; $('skD').value = v.d; $('skS').value = v.s; $('skO').value = v.o; $('skL').value = v.l; $('skA').checked = v.a;
    let shown = 0, list = [];
    function rowHtml(r, i) {
      const up = r[1] > 0;
      let h = '<button class="sk-row" data-i="' + i + '"><span class="sk-t">' + kst(r[0]) + '</span>' +
        '<span class="sk-m ' + (up ? 'up' : 'down') + '">' + (up ? '▲' : '▼') + ' ' + win(r[2]) + ' ' + (r[3] > 0 ? '+' : '') + r[3].toFixed(2) + '%</span>' + stars(r[4]);
      if (v.a) h += '<span class="sk-a">15분 뒤 ' + pct(r[5]) + ' · 1시간 뒤 ' + pct(r[6]) + (r[9] == null ? '' : r[9] ? ' (이어감)' : ' (되돌림)') + ' · 4시간 뒤 ' + pct(r[7]) + ' · 하루 뒤 ' + pct(r[8]) + '</span>';
      return h + '</button>';
    }
    function more() {
      const add = list.slice(shown, shown + 150);
      const el = $('skList');
      const old = el.querySelector('.sk-more'); if (old) old.remove();
      el.insertAdjacentHTML('beforeend', add.map((i) => rowHtml(rows[i], i)).join(''));
      shown += add.length;
      if (shown < list.length) el.insertAdjacentHTML('beforeend', '<button class="sk-more">더 보기 (' + (list.length - shown).toLocaleString() + '개 남음)</button>');
    }
    function draw() {
      v.y = $('skY').value; v.d = $('skD').value; v.s = $('skS').value; v.o = $('skO').value; v.l = $('skL').value; v.a = $('skA').checked;
      const y = +v.y || 0, d = +v.d, s = +v.s;
      list = [];
      rows.forEach((r, i) => { if ((!y || yearOf(r[0]) === y) && (!d || r[1] === d) && r[4] >= s) list.push(i); });
      if (v.o === 'new') list.sort((a, b) => rows[b][0] - rows[a][0]);
      else if (v.o === 'old') list.sort((a, b) => rows[a][0] - rows[b][0]);
      else list.sort((a, b) => Math.abs(rows[b][3]) - Math.abs(rows[a][3]));
      $('skN').textContent = list.length.toLocaleString() + '개' + (list.length ? '' : ' — 조건을 바꿔 보세요');
      $('skList').innerHTML = ''; shown = 0;
      more();
    }
    for (const id of ['skY', 'skD', 'skS', 'skO', 'skA']) $(id).onchange = draw;
    $('skL').onchange = () => { v.l = $('skL').value; };
    $('skList').onclick = (e) => {
      if (e.target.closest('.sk-more')) { more(); return; }
      const b = e.target.closest('.sk-row'); if (!b) return;
      const r = rows[+b.dataset.i], lead = +v.l;
      const startMs = (r[0] - r[2] * 60 - lead * 60) * 1000; // 움직임이 시작된 시각(감지 시각 - 구간)보다 lead분 전
      const text = kst(r[0]) + ' ' + (r[1] > 0 ? '급등' : '급락') + ' ' + win(r[2]) + ' ' + (r[3] > 0 ? '+' : '') + r[3].toFixed(2) + '%';
      opts.onPick(startMs, r, text);
    };
    draw();
  }
  return { open, load };
})();
