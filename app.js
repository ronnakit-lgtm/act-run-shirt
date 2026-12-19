/* ระบบรับเสื้อ & BIB — ACT Run for Teacher
 * หน้าเว็บไฟล์เดียว ไม่มี build step ข้อมูลทั้งหมดผ่านฟังก์ชัน rs_* ใน Supabase
 */
(() => {
  'use strict';
  const CFG = window.RS_CONFIG;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const POLL_MS = 5000;

  const S = {
    pin: sessionStorage.getItem('rs_pin') || '',
    station: localStorage.getItem('rs_station') || '',
    role: null, event: null, types: [], sizes: [],
    runners: new Map(),        // id -> runner
    byAccount: new Map(),      // accountKey -> [id]
    since: null, pollTimer: null, lastOk: 0,
    results: [], sel: 0,
    basket: [],                // ids
    view: 'pickup', busy: false,
  };

  // ---------- API ----------
  async function api(fn, args = {}) {
    const res = await fetch(`${CFG.url}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { apikey: CFG.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_pin: S.pin || null, ...args }),
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    if (!res.ok) {
      const err = new Error((data && (data.message || data.hint)) || `เกิดข้อผิดพลาด (${res.status})`);
      err.code = data && data.code;
      throw err;
    }
    return data;
  }

  // ---------- helpers ----------
  const fullName = (r) => `${r.fn} ${r.ln}`.trim();
  const accKey = (r) => (r.acc || r.accph) ? `${r.acc || ''}|${r.accph || ''}` : null;
  const typeName = (c) => (S.types.find((t) => t.code === c) || {}).name || c;
  const typeBadge = (c) => `<span class="type t-${esc(c)}">${esc(c)}</span>`;
  const SHIRT_IMG = { '3K': '3km.png', '5K': '5km.png', '10K': '10km.png', FANCY: 'fancy.png', VIP: 'vip.png' };
  const shirtImg = (c, cls = 'shirt') => SHIRT_IMG[c] ? `<img class="${cls}" src="assets/img/${SHIRT_IMG[c]}" alt="เสื้อ ${esc(c)}" loading="lazy">` : '';
  const fmtTime = (iso) => iso ? new Date(iso).toLocaleString('th-TH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
  const fmtClock = (iso) => iso ? new Date(iso).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) : '';
  const isAdmin = () => S.role === 'admin' || S.role === 'setup';
  const sizeSort = (a, b) => S.sizes.findIndex((s) => s.code === a) - S.sizes.findIndex((s) => s.code === b);
  const typeSort = (a, b) => S.types.findIndex((t) => t.code === a) - S.types.findIndex((t) => t.code === b);
  const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();

  function pickedInfo(r) {
    if (!r.at) return '';
    const who = r.mode === 'proxy' ? `รับแทนโดย ${esc(r.pnn)} ${esc(r.pph)}` : 'มารับเอง';
    return `รับแล้ว ${fmtTime(r.at)} · ${who}${r.st ? ' · ' + esc(r.st) : ''}`;
  }

  function toast(msg, isErr = false, ms = 3200) {
    const t = $('#toast');
    t.textContent = msg; t.className = 'toast' + (isErr ? ' err' : ''); t.hidden = false;
    clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), ms);
  }

  function modal(html, onMount) {
    $('#modalCard').className = 'modal-card';
    $('#modalCard').innerHTML = html;
    $('#modal').hidden = false;
    onMount && onMount($('#modalCard'));
    const f = $('#modalCard [autofocus]') || $('#modalCard button');
    f && f.focus();
  }
  function closeModal() { $('#modal').hidden = true; if (S.view === 'pickup') focusQ(); }
  $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });

  async function sha256(s) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  // ---------- data store ----------
  function indexRunner(r) {
    r._s = norm([r.bib, r.fn, r.ln, r.nn, r.sid, r.ph, r.accph, r.acc, r.room, r.nid4].filter(Boolean).join(' '));
    S.runners.set(r.id, r);
  }
  function rebuildAccounts() {
    S.byAccount.clear();
    for (const r of S.runners.values()) {
      const k = accKey(r); if (!k) continue;
      if (!S.byAccount.has(k)) S.byAccount.set(k, []);
      S.byAccount.get(k).push(r.id);
    }
  }
  function mergeRunners(list) {
    let accChanged = false;
    for (const r of list || []) {
      const old = S.runners.get(r.id);
      if (!old || accKey(old) !== accKey(r)) accChanged = true;
      indexRunner(r);
    }
    if (accChanged) rebuildAccounts();
  }

  // ---------- login ----------
  $('#loginShirts').innerHTML = Object.keys(SHIRT_IMG).map((c) => `<figure>${shirtImg(c)}<figcaption>${typeBadge(c)}</figcaption></figure>`).join('');
  $('#loginStation').value = S.station || 'โต๊ะ 1';

  $('#sizeChartBtn').addEventListener('click', () => modal(`<h2>ตารางไซซ์เสื้อ (นิ้ว)</h2>    <table><thead><tr><th>ไซซ์</th>${S.sizes.map((s) => `<th>${esc(s.code)}</th>`).join('')}</tr></thead><tbody>
      <tr><td>รอบอก</td>${S.sizes.map((s) => `<td>${esc(s.chest)}</td>`).join('')}</tr>
      <tr><td>ความยาว</td>${S.sizes.map((s) => `<td>${esc(s.length)}</td>`).join('')}</tr></tbody></table>
    <div class="actions"><button class="button compact" onclick="document.getElementById('modal').hidden=true" autofocus>ปิด</button></div>`,
    (el) => el.classList.add('wide')));
  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#loginError').textContent = '';
    S.pin = $('#loginPin').value.trim();
    S.station = $('#loginStation').value.trim() || 'โต๊ะ 1';
    const btn = e.submitter; btn.disabled = true; btn.textContent = 'กำลังโหลดข้อมูล…';
    try {
      await startSession();
    } catch (err) {
      $('#loginError').textContent = err.message;
    } finally { btn.disabled = false; btn.textContent = 'เข้าใช้งาน ↗'; }
  });

  async function startSession() {
    const boot = await api('rs_bootstrap');
    sessionStorage.setItem('rs_pin', S.pin);
    localStorage.setItem('rs_station', S.station);
    S.role = boot.role; S.event = boot.event; S.types = boot.types; S.sizes = boot.sizes;
    S.runners.clear(); boot.runners.forEach(indexRunner); rebuildAccounts();
    S.since = boot.server_time; S.lastOk = Date.now();
    $('#view-login').hidden = true;
    $('#tabs').hidden = false; $('#session').hidden = false;
    $('#setupBanner').hidden = S.role !== 'setup';
    $('#stationBtn').textContent = `📍 ${S.station}`;
    document.body.classList.toggle('is-admin', isAdmin());
    $$('.admin-only').forEach((el) => (el.hidden = !isAdmin()));
    fillTypeSize();
    $('#eventName').value = S.event ? S.event.name : '';
    showView('pickup');
    clearInterval(S.pollTimer); S.pollTimer = setInterval(poll, POLL_MS);
    renderSync();
  }

  function logout() {
    sessionStorage.removeItem('rs_pin'); S.pin = ''; clearInterval(S.pollTimer);
    location.reload();
  }
  $('#logoutBtn').addEventListener('click', logout);
  $('#stationBtn').addEventListener('click', () => {
    const v = prompt('ชื่อจุด / โต๊ะ', S.station);
    if (v && v.trim()) { S.station = v.trim(); localStorage.setItem('rs_station', S.station); $('#stationBtn').textContent = `📍 ${S.station}`; }
  });

  // ---------- sync ----------
  async function poll() {
    try {
      const res = await api('rs_changes', { p_since: S.since });
      S.since = res.server_time; S.lastOk = Date.now();
      if (res.runners.length) {
        mergeRunners(res.runners);
        if (S.view === 'pickup') { renderResults(false); renderBasket(); }
      }
      if (S.view === 'stock' && !document.activeElement?.classList.contains('extra')) loadStock(true);
    } catch (err) {
      if (err.code === '28000') { toast('PIN ถูกเปลี่ยน กรุณาเข้าระบบใหม่', true); setTimeout(logout, 1500); }
    }
    renderSync();
  }
  function renderSync() {
    const el = $('#sync'); const ago = Math.round((Date.now() - S.lastOk) / 1000);
    const bad = ago > POLL_MS / 1000 * 3;
    el.className = 'sync ' + (bad ? 'bad' : 'ok');
    el.querySelector('span').textContent = bad ? `ออฟไลน์ ${ago} วิ — ข้อมูลอาจไม่ล่าสุด` : `ออนไลน์ · ${S.runners.size.toLocaleString()} คน`;
  }
  setInterval(() => S.role && renderSync(), 2000);

  // ---------- views ----------
  function showView(v) {
    S.view = v;
    $$('#tabs .tab').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
    ['pickup', 'stock', 'history', 'tools'].forEach((n) => ($(`#view-${n}`).hidden = n !== v));
    if (v === 'pickup') { renderResults(); renderBasket(); setTimeout(() => focusQ(true), 0); }
    if (v === 'stock') loadStock();
    if (v === 'history') loadHistory();
  }
  $('#tabs').addEventListener('click', (e) => { const b = e.target.closest('.tab'); if (b) showView(b.dataset.view); });

  // ---------- search ----------
  const TOUCH = matchMedia('(hover: none) and (pointer: coarse)').matches;
  const focusQ = (sel) => { if (TOUCH) return; $('#q').focus(); if (sel) $('#q').select(); };
  if (matchMedia('(max-width: 640px)').matches) $('#q').placeholder = 'ค้นหา BIB · รหัส · ชื่อ · เบอร์ · ห้อง';
  const ROOM_RE = /^(ป|ม)\.?\s*(\d)\s*\/\s*(\d{1,2})$/;
  let searchSeq = 0;
  async function search(q) {
    const seq = ++searchSeq;
    q = q.trim();
    if (!q) return { list: [], mode: 'empty' };
    const room = q.match(ROOM_RE);
    if (room) {
      const key = `${room[1]}.${room[2]}/${room[3]}`;
      const list = [...S.runners.values()].filter((r) => r.room === key).sort((a, b) => (a.at ? 1 : 0) - (b.at ? 1 : 0) || a.fn.localeCompare(b.fn, 'th'));
      return { list, mode: 'room', room: key };
    }
    const digits = q.replace(/[\s-]/g, '');
    if (/^\d{13}$/.test(digits)) {
      const h = await sha256(digits);
      if (seq !== searchSeq) return null;
      return { list: [...S.runners.values()].filter((r) => r.nidh === h), mode: 'nid' };
    }
    const tokens = norm(q).split(' ');
    const ql = norm(q);
    const out = [];
    for (const r of S.runners.values()) {
      if (tokens.every((t) => r._s.includes(t))) {
        let score = 0;
        if (r.bib.toLowerCase() === ql || r.sid === ql) score = 100;
        else if (r.ph === digits || r.accph === digits) score = 80;
        else if (r.bib.toLowerCase().startsWith(ql)) score = 50;
        else if (norm(r.fn).startsWith(tokens[0]) || norm(r.nn).startsWith(tokens[0])) score = 20;
        out.push([score, r]);
      }
    }
    out.sort((a, b) => b[0] - a[0] || (a[1].at ? 1 : 0) - (b[1].at ? 1 : 0) || a[1].bib.localeCompare(b[1].bib));
    return { list: out.slice(0, 60).map((x) => x[1]), mode: 'text', more: Math.max(0, out.length - 60) };
  }

  let lastSearch = { list: [], mode: 'empty' };
  async function renderResults(resetSel = true) {
    const res = await search($('#q').value);
    if (!res) return;
    lastSearch = res; S.results = res.list;
    if (resetSel) S.sel = 0;
    S.sel = Math.min(S.sel, Math.max(0, S.results.length - 1));
    const box = $('#results');
    if (res.mode === 'empty') {
      const picked = [...S.runners.values()].filter((r) => r.at).length;
      box.innerHTML = `<div class="empty">พิมพ์เพื่อค้นหานักวิ่ง<br><br>
        <span class="muted">รับไปแล้ว ${picked.toLocaleString()} / ${S.runners.size.toLocaleString()} คน</span></div>`;
      return;
    }
    if (!S.results.length) { box.innerHTML = `<div class="empty">ไม่พบ “${esc($('#q').value)}”<br><span class="muted">ลองค้นด้วยชื่อ นามสกุล รหัสนักเรียน หรือเลข BIB</span></div>`; return; }
    let head = '';
    if (res.mode === 'room') {
      const pending = S.results.filter((r) => !r.at && !S.basket.includes(r.id)).length;
      head = `<div class="room-bar"><div><b>ห้อง ${esc(res.room)}</b> · ${S.results.length} คน · ยังไม่รับ ${S.results.filter((r) => !r.at).length}</div>
        <button class="button compact" data-addroom ${pending ? '' : 'disabled'}>+ ใส่ตะกร้าทั้งห้อง (${pending})</button></div>`;
    }
    box.innerHTML = head + S.results.map((r, i) => runnerRow(r, i)).join('') +
      (res.more ? `<div class="muted" style="text-align:center;padding:.6rem">และอีก ${res.more} คน — พิมพ์ให้เจาะจงขึ้น</div>` : '');
  }

  function runnerRow(r, i) {
    const inB = S.basket.includes(r.id);
    const fam = accKey(r) ? (S.byAccount.get(accKey(r)) || []).length : 0;
    const cls = ['runner', i === S.sel ? 'sel' : '', r.at ? 'done' : '', inB ? 'inbasket' : ''].join(' ');
    const meta = [
      r.room ? `ห้อง ${esc(r.room)}` : esc(r.cat || ''),
      r.sid ? `รหัส ${esc(r.sid)}` : '',
      r.nid4 ? `บัตร •••${esc(r.nid4)}` : '',
      r.acc ? `บัญชี ${esc(r.acc)}${fam > 1 ? ` (${fam} คน)` : ''}` : '',
    ].filter(Boolean).map((m) => `<span>${m}</span>`).join('');
    const right = r.at
      ? `<span class="badge-done">✓ รับแล้ว ${fmtClock(r.at)}</span>`
      : `${fam > 1 ? `<button class="mini" data-addfam="${r.id}" title="Shift+Enter">+ ทั้งครอบครัว ${fam}</button>` : ''}${inB ? '<span class="muted">ในตะกร้า</span>' : ''}`;
    return `<div class="${cls}" data-id="${r.id}" data-i="${i}">
      <div class="bib">${shirtImg(r.type, 'shirt-sm')}${esc(r.bib)}</div>
      <div><div class="name">${esc(fullName(r))}${r.nn ? ` <span class="muted">(${esc(r.nn)})</span>` : ''}</div>
        <div class="meta">${typeBadge(r.type)}${meta}</div>
        ${r.at ? `<div class="meta">${pickedInfo(r)}</div>` : ''}</div>
      <div class="right">${right}<span class="size">${esc(r.size)}</span></div>
    </div>`;
  }

  $('#q').addEventListener('input', () => renderResults());
  $('#q').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); moveSel(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); moveSel(-1); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      const r = S.results[S.sel]; if (!r) return;
      if (e.shiftKey) addFamily(r.id); else if (r.at) showRunner(r.id); else addToBasket([r.id], true);
    } else if (e.key === 'Escape') { $('#q').value = ''; renderResults(); }
  });
  function moveSel(d) {
    if (!S.results.length) return;
    S.sel = (S.sel + d + S.results.length) % S.results.length;
    $$('#results .runner').forEach((el) => el.classList.toggle('sel', +el.dataset.i === S.sel));
    const el = $(`#results .runner[data-i="${S.sel}"]`); el && el.scrollIntoView({ block: 'nearest' });
  }
  $('#results').addEventListener('click', (e) => {
    if (e.target.closest('[data-addroom]')) {
      addToBasket(S.results.filter((r) => !r.at).map((r) => r.id), false); return;
    }
    const fam = e.target.closest('[data-addfam]');
    if (fam) { addFamily(+fam.dataset.addfam); return; }
    const row = e.target.closest('.runner'); if (!row) return;
    const r = S.runners.get(+row.dataset.id);
    if (r.at) showRunner(r.id); else addToBasket([r.id], true);
  });

  // ---------- basket ----------
  function addToBasket(ids, clearSearch) {
    let n = 0;
    for (const id of ids) {
      const r = S.runners.get(id);
      if (r && !r.at && !S.basket.includes(id)) { S.basket.push(id); n++; }
    }
    if (clearSearch && lastSearch.mode !== 'room') $('#q').value = '';
    renderResults(); renderBasket();
    focusQ();
    if (n > 1) toast(`เพิ่ม ${n} คนลงตะกร้า`);
  }
  function addFamily(id) {
    const r = S.runners.get(id); const k = accKey(r);
    addToBasket(k ? S.byAccount.get(k) : [id], true);
  }
  function removeFromBasket(id) { S.basket = S.basket.filter((x) => x !== id); renderBasket(); renderResults(false); }
  $('#clearBasket').addEventListener('click', () => { S.basket = []; renderBasket(); renderResults(false); focusQ(); });

  function pickSummary(ids) {
    const m = new Map();
    ids.map((id) => S.runners.get(id)).forEach((r) => { const k = `${r.type}|${r.size}`; m.set(k, (m.get(k) || 0) + 1); });
    return [...m.entries()].sort((a, b) => { const [ta, sa] = a[0].split('|'); const [tb, sb] = b[0].split('|'); return typeSort(ta, tb) || sizeSort(sa, sb); })
      .map(([k, n]) => { const [t, s] = k.split('|'); return `<span class="pick">${shirtImg(t, 'shirt-xs')}${typeBadge(t)} <b>${esc(s)}</b> × ${n}</span>`; }).join('');
  }

  function renderBasket() {
    // คนที่ถูกเครื่องอื่นรับไปแล้วระหว่างรอ — เอาออกพร้อมแจ้ง
    const gone = S.basket.filter((id) => S.runners.get(id)?.at);
    if (gone.length) {
      S.basket = S.basket.filter((id) => !gone.includes(id));
      toast(`${gone.map((id) => S.runners.get(id).bib).join(', ')} ถูกรับไปแล้วจากจุดอื่น — เอาออกจากตะกร้าแล้ว`, true, 5000);
    }
    $('#basketCount').textContent = S.basket.length;
    const sizeOpts = (cur) => S.sizes.map((s) => `<option ${s.code === cur ? 'selected' : ''}>${esc(s.code)}</option>`).join('');
    $('#basket').innerHTML = S.basket.length ? S.basket.map((id) => {
      const r = S.runners.get(id);
      return `<div class="bitem" data-id="${id}">
        <div class="bib">${shirtImg(r.type, 'shirt-md')}${esc(r.bib)}</div>
        <div><div class="name">${esc(fullName(r))}</div>
          <div class="meta muted" style="font-size:.78rem;display:flex;gap:.4rem;align-items:center;margin-top:.2rem">${typeBadge(r.type)} ${esc(r.room || r.cat || '')}
          <select data-size="${id}" title="เปลี่ยนไซซ์">${sizeOpts(r.size)}</select></div></div>
        <span class="size">${esc(r.size)}</span>
        <button class="x" data-rm="${id}" title="เอาออก">×</button>
      </div>`;
    }).join('') : '<div class="empty" style="padding:1.4rem">ค้นหาแล้วกด Enter เพื่อใส่ตะกร้า<br><span class="muted">รับทีละคนหรือหลายคนพร้อมกันได้</span></div>';
    $('#pickList').innerHTML = S.basket.length ? `<span class="muted" style="width:100%;font-size:.8rem">หยิบของ:</span>${pickSummary(S.basket)}` : '';

    // แนะนำคนในครอบครัวเดียวกันที่ยังไม่อยู่ในตะกร้า
    const extra = new Set();
    S.basket.forEach((id) => { const k = accKey(S.runners.get(id)); (S.byAccount.get(k) || []).forEach((x) => { const r = S.runners.get(x); if (!r.at && !S.basket.includes(x)) extra.add(x); }); });
    $('#familyHint').innerHTML = extra.size ? `<div class="family"><span>บัญชีเดียวกันอีก ${extra.size} คน: ${[...extra].map((x) => esc(S.runners.get(x).fn)).join(', ')}</span>
      <button class="button compact" data-addextra>+ เพิ่ม</button></div>` : '';
    $('#familyHint').querySelector('[data-addextra]')?.addEventListener('click', () => addToBasket([...extra], false));

    const has = S.basket.length > 0;
    $('.basket-pane').classList.toggle('has-items', has); if (!has) $('.basket-pane').classList.remove('open');
    $('#selfBtn').disabled = !has; $('#proxyBtn').disabled = !has;
    $('#selfBtn').innerHTML = `<kbd>F1</kbd> มารับเอง${S.basket.length > 1 ? ` (${S.basket.length})` : ''}`;
    if (!has) $('#proxyForm').hidden = true;
  }

  $('#basketHead').addEventListener('click', (e) => { if (e.target.closest('button')) return; $('.basket-pane').classList.toggle('open'); });
  $('#basket').addEventListener('click', (e) => { const b = e.target.closest('[data-rm]'); if (b) removeFromBasket(+b.dataset.rm); });
  $('#basket').addEventListener('change', async (e) => {
    const sel = e.target.closest('[data-size]'); if (!sel) return;
    await changeSize(+sel.dataset.size, sel.value);
    renderBasket();
  });

  async function changeSize(id, size) {
    const r = S.runners.get(id);
    try {
      const res = await api('rs_change_size', { p_id: id, p_size: size, p_station: S.station });
      mergeRunners([res.runner]);
      if (res.on_hand !== null && res.on_hand <= 0) toast(`เปลี่ยนเป็น ${size} แล้ว แต่สต็อก ${r.type}-${size} ในมือเหลือ ${res.on_hand} — เช็กของจริงอีกครั้ง`, true, 6000);
      else toast(`BIB ${r.bib}: เปลี่ยนไซซ์ ${r.size} → ${size}${res.on_hand !== null ? ` (ในมือเหลือ ${res.on_hand})` : ''}`);
    } catch (err) { toast(err.message, true); }
  }

  // ---------- confirm pickup ----------
  $('#selfBtn').addEventListener('click', () => confirmPickup('self'));
  $('#proxyBtn').addEventListener('click', openProxy);
  function openProxy() {
    if (!S.basket.length) return;
    $('#proxyForm').hidden = false; $('.basket-pane').classList.add('open'); $('#proxyNick').focus();
  }
  $('#proxyNick').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#proxyPhone').focus(); } });
  $('#proxyForm').addEventListener('submit', (e) => { e.preventDefault(); confirmPickup('proxy'); });

  async function confirmPickup(mode) {
    if (!S.basket.length || S.busy) return;
    let nick = null, phone = null, copy = null;
    if (mode === 'proxy') {
      nick = $('#proxyNick').value.trim(); phone = $('#proxyPhone').value.replace(/\D/g, '');
      copy = $('#proxyCopy').checked;
      if (!nick) { toast('กรอกชื่อเล่นคนมารับ', true); $('#proxyNick').focus(); return; }
      if (!/^0\d{8,9}$/.test(phone)) { toast('เบอร์มือถือไม่ถูกต้อง (ต้องขึ้นต้นด้วย 0 และมี 9–10 หลัก)', true); $('#proxyPhone').focus(); return; }
    }
    S.busy = true; $('#selfBtn').disabled = true; $('#proxyBtn').disabled = true;
    const ids = [...S.basket];
    const summary = pickSummary(ids);
    try {
      const res = await api('rs_pickup', { p_ids: ids, p_mode: mode, p_proxy_nickname: nick, p_proxy_phone: phone, p_id_copy: copy, p_station: S.station });
      if (!res.ok) {
        mergeRunners(res.conflicts);
        modal(`<h2>⚠️ มีคนรับไปแล้ว — ยังไม่ได้บันทึก</h2>
          <p class="muted">คนเหล่านี้ถูกรับไปก่อนแล้ว ระบบเอาออกจากตะกร้าให้ ตรวจสอบกับผู้มารับ แล้วกดยืนยันใหม่</p>
          ${res.conflicts.map((r) => `<div class="card"><b>${esc(r.bib)} · ${esc(r.fn)} ${esc(r.ln)}</b><div class="muted">${pickedInfo(r)}</div></div>`).join('')}
          <div class="actions"><button class="button" onclick="document.getElementById('modal').hidden=true">เข้าใจแล้ว</button></div>`);
        renderBasket(); renderResults(false);
        return;
      }
      mergeRunners(res.runners);
      S.basket = [];
      $('#proxyNick').value = ''; $('#proxyPhone').value = ''; $('#proxyCopy').checked = false; $('#proxyForm').hidden = true;
      showSuccess(res.count, mode === 'proxy' ? `รับแทนโดย ${nick} · ${phone}` : 'มารับเอง', summary);
      $('#q').value = '';
      renderBasket(); renderResults();
    } catch (err) {
      toast(err.message, true, 5000);
    } finally {
      S.busy = false; renderBasket();
    }
  }

  function showSuccess(n, sub, summary) {
    const el = $('#success');
    el.innerHTML = `<div><div class="big">✓ รับแล้ว ${n} คน</div><div class="sub">${esc(sub)}</div><div class="picklist">${summary}</div>
      <div class="sub" style="font-size:.85rem">กดปุ่มใดก็ได้เพื่อทำต่อ</div></div>`;
    el.hidden = false;
    clearTimeout(showSuccess._t);
    showSuccess._t = setTimeout(hideSuccess, 2200);
  }
  function hideSuccess() { $('#success').hidden = true; if (S.view === 'pickup') focusQ(); }
  $('#success').addEventListener('click', hideSuccess);

  // ---------- runner detail (already picked / size change / undo) ----------
  function showRunner(id) {
    const r = S.runners.get(id);
    const sizeOpts = S.sizes.map((s) => `<option ${s.code === r.size ? 'selected' : ''}>${esc(s.code)}</option>`).join('');
    modal(`<div class="detail-head">${shirtImg(r.type, 'shirt-lg')}<div><h2>BIB ${esc(r.bib)}</h2>${typeBadge(r.type)} <span class="size">${esc(r.size)}</span></div></div>
      <dl class="kv">
        <dt>ชื่อ</dt><dd>${esc(fullName(r))}${r.nn ? ` (${esc(r.nn)})` : ''}</dd>
        <dt>ประเภท</dt><dd>${esc(typeName(r.type))} · ${esc(r.cat || '')}</dd>
        <dt>ไซซ์</dt><dd><span class="size">${esc(r.size)}</span>${r.osize ? ` <span class="muted">(เดิม ${esc(r.osize)})</span>` : ''}</dd>
        ${r.room ? `<dt>ห้อง</dt><dd>${esc(r.room)}</dd>` : ''}
        ${r.sid ? `<dt>รหัสนักเรียน</dt><dd>${esc(r.sid)}</dd>` : ''}
        ${r.nid4 ? `<dt>เลขบัตร</dt><dd>•••••••••${esc(r.nid4)}</dd>` : ''}
        ${r.acc ? `<dt>บัญชีผู้สมัคร</dt><dd>${esc(r.acc)} ${esc(r.accph || '')}</dd>` : ''}
        <dt>สถานะ</dt><dd>${r.at ? `<span class="badge-done">✓ ${pickedInfo(r)}</span>${r.mode === 'proxy' ? `<br><span class="muted">สำเนาบัตร: ${r.pcopy ? 'ได้รับแล้ว' : 'ไม่ได้รับ'}</span>` : ''}` : 'ยังไม่รับ'}</dd>
      </dl>
      <div class="inline-form"><span class="muted">เปลี่ยนไซซ์ (เช่น มาขอเปลี่ยนตัว):</span><select id="mSize">${sizeOpts}</select><button class="button outline compact" id="mSizeBtn">บันทึกไซซ์</button></div>
      <div class="actions">
        ${r.at ? `<button class="button outline compact danger-btn" id="mUndo">ยกเลิกการรับ</button>` : `<button class="button compact" id="mAdd">ใส่ตะกร้า</button>`}
        <button class="button outline compact" id="mClose" autofocus>ปิด</button>
      </div>`, (el) => {
      $('#mClose', el).onclick = closeModal;
      $('#mSizeBtn', el).onclick = async () => { await changeSize(id, $('#mSize', el).value); closeModal(); renderResults(false); renderBasket(); };
      $('#mAdd', el) && ($('#mAdd', el).onclick = () => { closeModal(); addToBasket([id], true); });
      $('#mUndo', el) && ($('#mUndo', el).onclick = () => undoPickup(id));
    });
  }

  async function undoPickup(id) {
    const r = S.runners.get(id);
    if (!confirm(`ยกเลิกการรับเสื้อของ BIB ${r.bib} ${fullName(r)}?\n(ใช้เมื่อกดผิด หรือยังไม่ได้ให้ของจริง)`)) return;
    try {
      const res = await api('rs_undo_pickup', { p_id: id, p_station: S.station });
      mergeRunners([res]); closeModal(); toast(`ยกเลิกการรับของ BIB ${r.bib} แล้ว`);
      renderResults(false); if (S.view === 'history') loadHistory();
    } catch (err) { toast(err.message, true, 5000); }
  }

  // ---------- global keys ----------
  document.addEventListener('keydown', (e) => {
    if (!$('#success').hidden) { hideSuccess(); if (e.key !== 'F1' && e.key !== 'F2') { e.preventDefault(); return; } }
    if (!$('#modal').hidden) { if (e.key === 'Escape') closeModal(); return; }
    if (S.view !== 'pickup' || !S.role) return;
    if (e.key === 'F1') { e.preventDefault(); confirmPickup('self'); }
    else if (e.key === 'F2') { e.preventDefault(); openProxy(); }
    else if (e.key === 'F3' || (e.key === '/' && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName))) { e.preventDefault(); focusQ(); $('#q').select(); }
    else if (e.key === 'Escape' && document.activeElement !== $('#q')) { $('#proxyForm').hidden = true; focusQ(); }
  });

  // ---------- stock ----------
  function fillTypeSize() {
    $('#delType').innerHTML = S.types.map((t) => `<option value="${esc(t.code)}">${esc(t.name)}</option>`).join('');
    $('#delSize').innerHTML = S.sizes.map((s) => `<option>${esc(s.code)}</option>`).join('');
  }

  async function loadStock(silent) {
    try {
      const [rows, dels] = await Promise.all([api('rs_stock'), silent ? Promise.resolve(null) : api('rs_deliveries_list')]);
      renderStock(rows);
      if (dels) renderDeliveries(dels);
    } catch (err) { if (!silent) toast(err.message, true); }
  }

  function renderStock(rows) {
    const total = S.runners.size;
    const picked = [...S.runners.values()].filter((r) => r.at).length;
    const today = new Date().toDateString();
    const pickedToday = [...S.runners.values()].filter((r) => r.at && new Date(r.at).toDateString() === today).length;
    const recv = rows.reduce((a, r) => a + r.received, 0), need = rows.reduce((a, r) => a + r.need, 0);
    const shorts = rows.filter((r) => r.short > 0);
    const pct = total ? Math.round(picked / total * 100) : 0;
    $('#kpis').innerHTML = `
      <div class="kpi"><div class="l">รับแล้ว</div><div class="v">${picked.toLocaleString()} <span class="muted" style="font-size:1rem">/ ${total.toLocaleString()}</span></div><div class="bar"><i style="width:${pct}%"></i></div></div>
      <div class="kpi"><div class="l">ยังไม่มารับ</div><div class="v">${(total - picked).toLocaleString()}</div></div>
      <div class="kpi"><div class="l">รับวันนี้</div><div class="v">${pickedToday.toLocaleString()}</div></div>
      <div class="kpi"><div class="l">โรงงานส่งแล้ว / ต้องผลิต</div><div class="v">${recv.toLocaleString()} <span class="muted" style="font-size:1rem">/ ${need.toLocaleString()}</span></div></div>
      <div class="kpi"><div class="l">ไซซ์ที่ของไม่พอ</div><div class="v" style="color:${shorts.length ? 'var(--orange)' : 'var(--lime)'}">${shorts.length}</div></div>`;
    $('#shortages').innerHTML = shorts.length ? `<div class="alert"><b>⚠️ ของไม่พอ:</b> ${shorts.map((r) => `${esc(r.type)}-${esc(r.size)} ขาด <b>${r.short}</b>`).join(' · ')}
      <div class="muted">ยังมีคนรอรับมากกว่าเสื้อที่อยู่ในมือ — ตามโรงงานหรือย้ายไปไซซ์ใกล้เคียง</div></div>` : '';
    const byType = new Map();
    rows.forEach((r) => { if (!byType.has(r.type)) byType.set(r.type, []); byType.get(r.type).push(r); });
    const sum = (arr, k) => arr.reduce((a, r) => a + r[k], 0);
    $('#stockTables').innerHTML = [...byType.entries()].map(([t, list]) => `
      <div class="stock-type"><h3>${shirtImg(t, 'shirt-md')}${typeBadge(t)} ${esc(typeName(t))}</h3>
      <table><thead><tr><th>ไซซ์</th><th>สั่งจากใบสมัคร</th><th>เผื่อ</th><th>ต้องผลิต</th><th>โรงงานส่งแล้ว</th><th>แจกแล้ว</th><th>ในมือ</th><th>ยังไม่มารับ</th><th>ขาด</th></tr></thead>
      <tbody>${list.map((r) => `<tr class="${r.short > 0 ? 'short' : ''}"><td><b>${esc(r.size)}</b></td><td>${r.ordered}</td>
        <td>${isAdmin() ? `<input class="extra" type="number" min="0" value="${r.extra}" data-t="${esc(r.type)}" data-s="${esc(r.size)}">` : r.extra}</td>
        <td>${r.need}</td><td>${r.received}</td><td>${r.given}</td><td><b>${r.on_hand}</b></td><td>${r.waiting}</td><td class="s">${r.short || '–'}</td></tr>`).join('')}
        <tr class="total"><td>รวม</td><td>${sum(list, 'ordered')}</td><td>${sum(list, 'extra')}</td><td>${sum(list, 'need')}</td><td>${sum(list, 'received')}</td><td>${sum(list, 'given')}</td><td>${sum(list, 'on_hand')}</td><td>${sum(list, 'waiting')}</td><td class="s">${sum(list, 'short') || '–'}</td></tr>
      </tbody></table></div>`).join('') || '<div class="empty">ยังไม่มีข้อมูล</div>';
  }

  $('#stockTables').addEventListener('change', async (e) => {
    const inp = e.target.closest('input.extra'); if (!inp) return;
    try { await api('rs_set_extra', { p_type: inp.dataset.t, p_size: inp.dataset.s, p_extra: +inp.value || 0 }); toast('บันทึกจำนวนเผื่อแล้ว'); loadStock(true); }
    catch (err) { toast(err.message, true); }
  });

  function renderDeliveries(list) {
    $('#deliveries').innerHTML = list.length ? `<div class="stock-type"><table><thead><tr><th>เวลา</th><th>ประเภท</th><th>ไซซ์</th><th>จำนวน</th><th>หมายเหตุ</th><th>จุด</th></tr></thead><tbody>
      ${list.map((d) => `<tr><td>${fmtTime(d.created_at)}</td><td>${typeBadge(d.shirt_type)}</td><td>${esc(d.size)}</td><td><b>${d.qty > 0 ? '+' : ''}${d.qty}</b></td><td>${esc(d.note || '')}</td><td>${esc(d.station || '')}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">ยังไม่มีการบันทึกของเข้า</div>';
  }

  $('#deliveryForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const qty = parseInt($('#delQty').value, 10);
    if (!qty) return toast('ใส่จำนวน', true);
    const t = $('#delType').value, s = $('#delSize').value;
    if (!confirm(`บันทึกของเข้า ${t} ไซซ์ ${s} จำนวน ${qty} ตัว?`)) return;
    try {
      await api('rs_add_delivery', { p_type: t, p_size: s, p_qty: qty, p_note: $('#delNote').value.trim() || null, p_station: S.station });
      $('#delQty').value = ''; $('#delNote').value = ''; toast('บันทึกของเข้าแล้ว'); loadStock();
    } catch (err) { toast(err.message, true); }
  });

  // ---------- history ----------
  let historyCache = [];
  const ACT = { pickup: 'รับเสื้อ', undo: 'ยกเลิกรับ', size_change: 'เปลี่ยนไซซ์', delivery: 'ของเข้า', import: 'นำเข้ารายชื่อ' };
  async function loadHistory() {
    try { historyCache = await api('rs_log_recent', { p_limit: 500 }); renderHistory(); }
    catch (err) { toast(err.message, true); }
  }
  function renderHistory() {
    const f = norm($('#historyFilter').value);
    const list = historyCache.filter((h) => !f || norm(JSON.stringify(h)).includes(f));
    $('#historyList').innerHTML = list.length ? list.map((h) => {
      const d = h.detail || {};
      let txt = '';
      if (h.action === 'pickup') txt = `<b>${esc(d.bib)}</b> ${esc(h.name || '')} · ${esc(d.type)}-${esc(d.size)} · ${d.mode === 'proxy' ? `รับแทน: ${esc(d.proxy)} ${esc(d.phone)}` : 'มารับเอง'}${d.group_size > 1 ? ` · กลุ่ม ${d.group_size} คน` : ''}`;
      else if (h.action === 'undo') txt = `<b>${esc(d.bib)}</b> ${esc(h.name || '')} · ยกเลิกรายการรับเมื่อ ${fmtTime(d.was_at)}`;
      else if (h.action === 'size_change') txt = `<b>${esc(d.bib)}</b> ${esc(h.name || '')} · ${esc(d.type)} ${esc(d.from)} → <b>${esc(d.to)}</b>`;
      else if (h.action === 'delivery') txt = `${esc(d.type)}-${esc(d.size)} <b>${d.qty > 0 ? '+' : ''}${d.qty}</b> ${esc(d.note || '')}`;
      else if (h.action === 'import') txt = `${d.ok} / ${d.rows} แถว${d.errors ? ` · ผิดพลาด ${d.errors}` : ''}${d.replace ? ' · ล้างของเดิม' : ''}`;
      const canUndo = h.action === 'pickup' && h.current_at && h.runner_id && S.runners.get(h.runner_id)?.at;
      return `<div class="hrow"><span class="muted">${fmtTime(h.at)}</span><span class="act act-${esc(h.action)}">${esc(ACT[h.action] || h.action)}</span>
        <span>${txt} <span class="muted">${esc(h.station || '')}</span></span>
        <span>${canUndo ? `<button class="mini" data-undo="${h.runner_id}">ยกเลิก</button>` : ''}</span></div>`;
    }).join('') : '<div class="empty">ยังไม่มีประวัติ</div>';
  }
  $('#historyFilter').addEventListener('input', renderHistory);
  $('#historyList').addEventListener('click', (e) => { const b = e.target.closest('[data-undo]'); if (b) undoPickup(+b.dataset.undo); });

  // ---------- tools: pack list ----------
  $('#packBtn').addEventListener('click', () => {
    const by = $('#packBy').value; const f = norm($('#packFilter').value);
    const pending = [...S.runners.values()].filter((r) => !r.at && (!f || r._s.includes(f) || norm(r.type) === f || norm(r.room).startsWith(f)));
    const groups = new Map();
    pending.forEach((r) => {
      const k = by === 'room' ? (r.room || 'ไม่ระบุห้อง (บุคคลทั่วไป)') : by === 'type' ? r.type : (r.acc || 'ไม่ระบุบัญชี');
      if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r);
    });
    if (!groups.size) return toast('ไม่มีรายชื่อที่ยังไม่รับตามเงื่อนไขนี้', true);
    const keys = [...groups.keys()].sort((a, b) => by === 'type' ? typeSort(a, b) : a.localeCompare(b, 'th', { numeric: true }));
    $('#view-print').innerHTML = keys.map((k) => {
      const list = groups.get(k).sort((a, b) => typeSort(a.type, b.type) || sizeSort(a.size, b.size) || a.bib.localeCompare(b.bib));
      return `<div class="pack"><h2>${esc(S.event?.name || '')} — ${by === 'type' ? esc(typeName(k)) : esc(k)} (${list.length} คน)</h2>
        <p>สรุปหยิบ: ${pickSummary(list.map((r) => r.id)).replace(/<[^>]+>/g, ' ')}</p>
        <table><thead><tr><th>✓</th><th>BIB</th><th>ชื่อ - นามสกุล</th><th>ประเภท</th><th>ไซซ์</th><th>ห้อง/รุ่น</th></tr></thead><tbody>
        ${list.map((r) => `<tr><td class="box">☐</td><td><b>${esc(r.bib)}</b></td><td>${esc(fullName(r))}</td><td>${esc(r.type)}</td><td><b>${esc(r.size)}</b></td><td>${esc(r.room || r.cat || '')}</td></tr>`).join('')}
        </tbody></table></div>`;
    }).join('');
    document.body.classList.add('printing');
    window.print();
    setTimeout(() => document.body.classList.remove('printing'), 500);
  });

  // ---------- tools: CSV ----------
  const COLS = ['bib', 'first_name', 'last_name', 'nickname', 'student_id', 'national_id', 'phone', 'account_name', 'account_phone', 'class_room', 'category', 'shirt_type', 'size'];
  const ALIAS = { 'bib': 'bib', 'เลข bib': 'bib', 'ชื่อ': 'first_name', 'นามสกุล': 'last_name', 'ชื่อเล่น': 'nickname', 'รหัสนักเรียน': 'student_id',
    'เลขบัตรประชาชน': 'national_id', 'เบอร์โทร': 'phone', 'เบอร์มือถือ': 'phone', 'ชื่อบัญชีผู้สมัคร': 'account_name', 'บัญชีผู้สมัคร': 'account_name',
    'เบอร์บัญชี': 'account_phone', 'ห้อง': 'class_room', 'ห้องเรียน': 'class_room', 'รุ่น': 'category', 'ประเภท': 'shirt_type', 'ประเภทเสื้อ': 'shirt_type', 'ไซซ์': 'size', 'ไซซ์เสื้อ': 'size' };

  function download(name, text) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + text], { type: 'text/csv;charset=utf-8' }));
    a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  const csvCell = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  function parseCSV(text) {
    text = text.replace(/^\ufeff/, '');
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
      else if (c === '"') q = true;
      else if (c === ',') { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += c;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows.filter((r) => r.some((c) => c.trim()));
  }

  $('#templateBtn').addEventListener('click', () => download('แม่แบบรายชื่อนักวิ่ง.csv',
    COLS.join(',') + '\n50001,สมชาย,ใจดี,ชาย,,1234567890123,0812345678,คุณสมศรี ใจดี,0898765432,,ทั่วไป,5K,L\n30001,ด.ช.ภูมิ,ใจดี,ภูมิ,21345,,,คุณสมศรี ใจดี,0898765432,ป.2/1,ป.1-3,3K,120\n'));

  $('#importBtn').addEventListener('click', async () => {
    const file = $('#importFile').files[0]; if (!file) return toast('เลือกไฟล์ CSV ก่อน', true);
    const rows = parseCSV(await file.text());
    if (rows.length < 2) return toast('ไฟล์ไม่มีข้อมูล', true);
    const header = rows[0].map((h) => { const k = norm(h); return COLS.includes(k) ? k : ALIAS[k] || null; });
    const missing = ['bib', 'first_name', 'shirt_type', 'size'].filter((c) => !header.includes(c));
    if (missing.length) return toast('ไฟล์ขาดคอลัมน์: ' + missing.join(', '), true, 6000);
    const data = rows.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i]]).filter(([h]) => h)));
    const replace = $('#importReplace').checked;
    if (!confirm(`นำเข้า ${data.length} แถว${replace ? ' และล้างรายชื่อเดิมทั้งหมดก่อน' : ' (BIB เดิมจะถูกอัปเดต)'}?`)) return;
    const out = $('#importResult'); out.textContent = 'กำลังนำเข้า…';
    let ok = 0; const errs = [];
    try {
      for (let i = 0; i < data.length; i += 500) {
        const res = await api('rs_import', { p_rows: data.slice(i, i + 500), p_replace: replace && i === 0 });
        ok += res.ok; res.errors.forEach((e) => errs.push(`แถว ${e.row + i + 1}: ${e.error}`));
        out.textContent = `นำเข้าแล้ว ${ok} / ${data.length}…`;
      }
      out.textContent = `เสร็จ: สำเร็จ ${ok} แถว${errs.length ? `\nผิดพลาด ${errs.length} แถว:\n` + errs.slice(0, 50).join('\n') : ''}`;
      const boot = await api('rs_bootstrap'); S.runners.clear(); boot.runners.forEach(indexRunner); rebuildAccounts(); S.since = boot.server_time;
      toast(`นำเข้าสำเร็จ ${ok} แถว`);
    } catch (err) { out.textContent = 'ผิดพลาด: ' + err.message; }
  });

  $('#exportBtn').addEventListener('click', () => {
    const head = ['BIB', 'ชื่อ', 'นามสกุล', 'ชื่อเล่น', 'ประเภท', 'ไซซ์', 'ไซซ์เดิม', 'ห้อง', 'รุ่น', 'รหัสนักเรียน', 'เลขบัตร4ตัวท้าย', 'เบอร์', 'บัญชีผู้สมัคร', 'เบอร์บัญชี', 'สถานะ', 'เวลารับ', 'วิธีรับ', 'ชื่อเล่นคนรับแทน', 'เบอร์คนรับแทน', 'สำเนาบัตร', 'จุดรับ'];
    const lines = [...S.runners.values()].sort((a, b) => a.bib.localeCompare(b.bib)).map((r) => [r.bib, r.fn, r.ln, r.nn, r.type, r.size, r.osize, r.room, r.cat, r.sid, r.nid4, r.ph, r.acc, r.accph,
      r.at ? 'รับแล้ว' : 'ยังไม่รับ', r.at ? new Date(r.at).toLocaleString('th-TH') : '', r.mode === 'proxy' ? 'รับแทน' : r.mode === 'self' ? 'มารับเอง' : '', r.pnn, r.pph, r.pcopy ? 'ได้รับ' : '', r.st].map(csvCell).join(','));
    download(`รายชื่อรับเสื้อ_${new Date().toISOString().slice(0, 10)}.csv`, head.join(',') + '\n' + lines.join('\n'));
  });

  // ---------- tools: PIN & event ----------
  $('#pinForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const a = $('#newAdminPin').value.trim(), s = $('#newStaffPin').value.trim();
    if (!a && !s) return toast('ใส่ PIN อย่างน้อยหนึ่งช่อง', true);
    if (S.role === 'setup' && !a) return toast('ครั้งแรกต้องตั้ง PIN แอดมินด้วย', true);
    try {
      await api('rs_set_pins', { p_admin_pin: a || null, p_staff_pin: s || null });
      toast('บันทึก PIN แล้ว — กรุณาเข้าระบบใหม่');
      setTimeout(logout, 1500);
    } catch (err) { toast(err.message, true); }
  });
  $('#eventForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api('rs_rename_event', { p_name: $('#eventName').value.trim() }); toast('เปลี่ยนชื่องานแล้ว'); }
    catch (err) { toast(err.message, true); }
  });
  $('#newEventBtn').addEventListener('click', async () => {
    const name = prompt('ชื่องานใหม่ เช่น ACT Run for Teacher 2028');
    if (!name) return;
    if (!confirm(`เริ่มงาน "${name}"?\nรายชื่อและสต็อกปีปัจจุบันจะถูกเก็บไว้ แต่หน้าเว็บจะเริ่มจากศูนย์`)) return;
    try { await api('rs_new_event', { p_name: name }); toast('เริ่มงานใหม่แล้ว'); setTimeout(() => location.reload(), 1000); }
    catch (err) { toast(err.message, true); }
  });

  // ---------- auto login ----------
  if (S.station) {
    startSession().catch(() => { sessionStorage.removeItem('rs_pin'); S.pin = ''; });
  }
})();
