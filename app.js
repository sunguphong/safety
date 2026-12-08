// 안전보건 입찰 평가 — 설계도(설계도.PNG) 기준 자동 계산 + 서버 공동 편집
//  환산          = 20 × (D-Safe점수 / 100)
//  소계          = 환산 + 안전Hurdle(가감점)
//  가격점수      = 80 × 최저 입찰액 / 해당업체 입찰액
//  안전보건점수  = 20 × (D-Safe점수 / 100) + 안전Hurdle점수
//  종합평가결과  = 가격점수 + 안전보건점수 → 높은 순으로 입찰순위
//  D-Safe 미입력 업체: 업체수준 상=최고점 / 중=평균점 / 하=최하점 (미참여 업체 점수는 제외)
//
// 공동 편집: 수정하면 0.6초 뒤 서버(/api/data)에 자동 저장되고,
// 다른 접속자의 변경은 2.5초 주기 폴링으로 자동 반영됩니다.
// 서버가 없으면(GitHub Pages 등) 브라우저 저장 모드로 동작합니다 — 데이터는 이 브라우저(localStorage)에만 저장됩니다.

// 예시 데이터 목록 — 새 예시를 추가하려면 같은 형식의 json 파일을 만들고 여기에 한 줄 추가하면 됩니다.
const SAMPLES = [
  { label: '예시 데이터', file: 'sample.json' },
  { label: '동점 예시', file: 'sample-tie.json' },   // 종합평가결과 동점 → 가격점수로 순위 결정
];

// 파일을 못 읽는 경우(file:// 등)를 대비한 기본값 (가상의 예시 업체)
const FALLBACK_ROWS = [
  { code: '900001', name: '가나건설(주)',     level: '',  dsafe: '79.6', hurdle: '1',  bid: '18500000' },
  { code: '900002', name: '(주)다라산업',     level: '',  dsafe: '77.6', hurdle: '0',  bid: '17900000' },
  { code: '900003', name: '(주)마바테크',     level: '',  dsafe: '75.9', hurdle: '-1', bid: '' },
  { code: '900004', name: '사아엔지니어링',   level: '하', dsafe: '',    hurdle: '-1', bid: '18700000' },
  { code: '900005', name: '자차플랜트(주)',   level: '중', dsafe: '',    hurdle: '0',  bid: '18200000' },
  { code: '900006', name: '(주)카타이엔에스', level: '상', dsafe: '',    hurdle: '1',  bid: '18000000' },
];

// ---------- 화면 테마 ----------
// 선택한 테마는 이 브라우저에만 기억됩니다 (공동 편집 모드에서도 사람마다 따로).
const LS_THEME = 'safety.theme';
const themeSelect = document.getElementById('theme-select');

function applyTheme(name) {
  if (name) document.documentElement.dataset.theme = name;
  else delete document.documentElement.dataset.theme;
}

try { themeSelect.value = localStorage.getItem(LS_THEME) || ''; } catch (e) { /* 저장소 사용 불가 */ }
if (![...themeSelect.options].some(o => o.value === themeSelect.value)) themeSelect.value = '';
applyTheme(themeSelect.value);
themeSelect.addEventListener('change', () => {
  applyTheme(themeSelect.value);
  try { localStorage.setItem(LS_THEME, themeSelect.value); } catch (e) { /* 저장소 사용 불가 */ }
});

// ---------- 브라우저 저장 (서버가 없을 때) ----------

const LS_DATA = 'safety.data';
const LS_SCEN = 'safety.scenarios';

function lsGet(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    return v ?? fallback;
  } catch (e) { return fallback; }
}

function lsSet(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (e) { return false; }
}

async function fetchSampleRows(file) {
  try {
    const res = await fetch(file);
    if (!res.ok) return null;
    const d = await res.json();
    return Array.isArray(d.rows) && d.rows.length ? d.rows : null;
  } catch (e) { return null; }
}

async function loadSample(sample, save) {
  const rows = (await fetchSampleRows(sample.file)) || FALLBACK_ROWS;
  renderRows(rows);
  if (save) scheduleSave();
}

const tbody = document.getElementById('eval-body');
const statusEl = document.getElementById('sync-status');

let online = false;        // 서버 연결 여부 (서버가 없으면 false → 브라우저 저장 모드)
let serverVersion = 0;     // 마지막으로 반영한 서버 데이터 버전
let saveTimer = null;
let lastEditAt = 0;

function setStatus(text, kind) {
  if (!statusEl) return;
  statusEl.textContent = text;
  statusEl.className = 'sync-status' + (kind ? ' ' + kind : '');
}

function onEdited() {
  recalc();
  scheduleSave();
}

const escAttr = v => String(v ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

function createRow(data = {}) {
  const tr = document.createElement('tr');
  tr.innerHTML = `
    <td class="strike"><input class="code-input" value="${escAttr(data.code)}" placeholder="코드"></td>
    <td class="strike"><input class="name-input" value="${escAttr(data.name)}" placeholder="업체명"></td>
    <td>
      <select class="level-input">
        <option value=""></option>
        <option value="상">상</option>
        <option value="중">중</option>
        <option value="하">하</option>
      </select>
    </td>
    <td class="strike"><input class="dsafe-input" type="number" step="0.1" min="0" max="100" value="${escAttr(data.dsafe)}" placeholder="-"></td>
    <td class="calc conv-cell"></td>
    <td><input class="hurdle-input" type="number" step="1" value="${escAttr(data.hurdle)}" placeholder="0"></td>
    <td class="calc subtotal-cell"></td>
    <td class="bid-cell"><input class="bid-input" value="${parseBid(data.bid) !== null ? parseBid(data.bid).toLocaleString() : ''}" placeholder="미참여"></td>
    <td class="calc price-cell"></td>
    <td class="calc safety-cell"></td>
    <td class="calc total-cell"></td>
    <td class="calc rank-cell"></td>
    <td class="calc autodsafe-cell"></td>
    <td class="note-cell"><span class="best-tag" hidden>★최적입찰선정업체</span><span class="lowest-tag" hidden>최저가 업체</span><span class="tie-tag" hidden>종평 동점</span><input class="note-input" value="${escAttr(data.note)}"></td>
    <td><button class="del-btn" title="행 삭제">✕</button></td>
  `;
  tr.querySelector('.level-input').value = data.level || '';
  tr.querySelector('.del-btn').addEventListener('click', () => { tr.remove(); onEdited(); });
  tr.querySelectorAll('input, select').forEach(el => el.addEventListener('input', onEdited));
  // 입찰금액: 포커스 해제 시 천단위 콤마 정리
  const bidInput = tr.querySelector('.bid-input');
  bidInput.addEventListener('blur', () => {
    const n = parseBid(bidInput.value);
    bidInput.value = n !== null ? n.toLocaleString() : '';
    recalc();
  });
  return tr;
}

function renderRows(rows) {
  tbody.innerHTML = '';
  rows.forEach(d => tbody.appendChild(createRow(d)));
  recalc();
}

function getRowsData() {
  return [...tbody.querySelectorAll('tr')].map(tr => {
    const bid = parseBid(tr.querySelector('.bid-input').value);
    return {
      code: tr.querySelector('.code-input').value,
      name: tr.querySelector('.name-input').value,
      level: tr.querySelector('.level-input').value,
      dsafe: tr.querySelector('.dsafe-input').value,
      hurdle: tr.querySelector('.hurdle-input').value,
      bid: bid !== null ? String(bid) : '',
      note: tr.querySelector('.note-input').value,
    };
  });
}

function parseBid(text) {
  const n = parseFloat(String(text).replace(/[^\d.]/g, ''));
  return isFinite(n) && n > 0 ? n : null;
}

function parseNum(text) {
  const n = parseFloat(text);
  return isFinite(n) ? n : null;
}

const fmt1 = n => (Math.round(n * 10) / 10).toFixed(1);

function recalc() {
  const rows = [...tbody.querySelectorAll('tr')].map(tr => {
    const dsafe = parseNum(tr.querySelector('.dsafe-input').value);
    return {
      tr,
      level: tr.querySelector('.level-input').value,
      dsafeInput: dsafe,
      hurdle: parseNum(tr.querySelector('.hurdle-input').value) || 0,
      bid: parseBid(tr.querySelector('.bid-input').value),
    };
  });

  // 자동 계산 풀: 직접 입력된 D-Safe점수 중 미참여(입찰금액 없음) 업체는 제외
  const pool = rows.filter(r => r.dsafeInput !== null && r.bid !== null).map(r => r.dsafeInput);

  rows.forEach(r => {
    r.auto = false;
    if (r.dsafeInput !== null) {
      r.dsafe = r.dsafeInput;
    } else if (r.level && pool.length > 0) {
      r.auto = true;
      if (r.level === '상') r.dsafe = Math.max(...pool);
      else if (r.level === '하') r.dsafe = Math.min(...pool);
      else r.dsafe = pool.reduce((a, b) => a + b, 0) / pool.length;
      r.dsafe = Math.round(r.dsafe * 10) / 10;   // 자동 계산 점수는 소수 첫째 자리 반올림 후 이후 계산에 사용
    } else {
      r.dsafe = null;
    }
  });

  const participants = rows.filter(r => r.bid !== null);
  const lowestBid = participants.length ? Math.min(...participants.map(r => r.bid)) : null;

  rows.forEach(r => {
    if (r.dsafe !== null) {
      r.conv = 20 * (r.dsafe / 100);            // 환산
      r.safety = r.conv + r.hurdle;             // 소계 = 안전보건점수
    } else {
      r.conv = r.safety = null;
    }
    if (r.bid !== null && lowestBid !== null) {
      r.price = 80 * lowestBid / r.bid;         // 가격점수
      r.total = r.safety !== null ? r.price + r.safety : null;
    } else {
      r.price = r.total = null;
    }
  });

  // 순위: 참여업체만, 종합평가결과 내림차순 → 동점(화면 표시 기준 소수 첫째 자리)이면 가격점수 높은 순
  const round1 = n => Math.round(n * 10) / 10;
  const ranked = participants.filter(r => r.total !== null)
    .slice().sort((a, b) => (round1(b.total) - round1(a.total)) || (b.price - a.price));
  ranked.forEach((r, i) => { r.rank = i + 1; });

  // 종합평가결과 동점(소수 첫째 자리 기준) 업체 표시
  const totalCount = new Map();
  ranked.forEach(r => totalCount.set(round1(r.total), (totalCount.get(round1(r.total)) || 0) + 1));
  ranked.forEach(r => { r.tie = totalCount.get(round1(r.total)) > 1; });

  rows.forEach(r => {
    const tr = r.tr;
    const absent = r.bid === null;
    tr.classList.toggle('absent', absent);

    const set = (sel, val, red) => {
      const td = tr.querySelector(sel);
      td.textContent = absent ? '' : (val !== null && val !== undefined ? val : '');
      td.classList.toggle('auto-calc', !absent && !!red);
    };

    set('.conv-cell',     r.conv   !== null ? fmt1(r.conv)   : '', r.auto);
    set('.subtotal-cell', r.safety !== null ? fmt1(r.safety) : '', r.auto);
    set('.price-cell',    r.price  !== null ? fmt1(r.price)  : '');
    set('.safety-cell',   r.safety !== null ? fmt1(r.safety) : '', r.auto);
    set('.total-cell',    r.total  !== null ? fmt1(r.total)  : '');
    set('.rank-cell',     r.rank ?? '');
    set('.autodsafe-cell', r.auto ? fmt1(r.dsafe) : '', r.auto);

    const bidTd = tr.querySelector('.bid-cell');
    const isLowest = !absent && r.bid === lowestBid && participants.length > 1;
    bidTd.classList.toggle('lowest-bid', isLowest);
    tr.querySelector('.lowest-tag').hidden = !isLowest;
    tr.querySelector('.best-tag').hidden = r.rank !== 1;   // 입찰순위 1위
    tr.querySelector('.tie-tag').hidden = !r.tie;
    bidTd.classList.toggle('absent-label', absent);
    tr.querySelector('.bid-input').placeholder = '미참여';

    tr.querySelector('.rank-cell').classList.toggle('rank-1', r.rank === 1);
    tr.querySelector('.total-cell').classList.toggle('top-total', r.rank === 1);
  });
}

// ---------- 서버 동기화 ----------

function scheduleSave() {
  lastEditAt = Date.now();
  setStatus('저장 중...', 'saving');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 600);
}

async function saveNow() {
  if (!online) {
    if (lsSet(LS_DATA, { rows: getRowsData() })) {
      setStatus('이 브라우저에 저장됨 ' + new Date().toLocaleTimeString('ko-KR'), 'saved');
    } else {
      setStatus('저장 실패 — 브라우저 저장소를 사용할 수 없습니다', 'error');
    }
    return;
  }
  try {
    const res = await fetch('/api/data', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rows: getRowsData() }),
    });
    if (!res.ok) throw new Error(res.status);
    const d = await res.json();
    serverVersion = d.version;
    setStatus('저장됨 ' + new Date().toLocaleTimeString('ko-KR'), 'saved');
  } catch (e) {
    setStatus('저장 실패 — 서버 연결을 확인하세요', 'error');
  }
}

async function poll() {
  if (!online) return;
  // 입력 중이거나 표 안에 커서가 있으면 덮어쓰지 않음 (내 편집이 곧 저장됨)
  const editing = Date.now() - lastEditAt < 1500 ||
    (document.activeElement && tbody.contains(document.activeElement));
  try {
    const res = await fetch('/api/data');
    if (!res.ok) throw new Error(res.status);
    const d = await res.json();
    if (d.version !== serverVersion && Array.isArray(d.rows)) {
      if (editing) return; // 다음 폴링 때 반영
      serverVersion = d.version;
      renderRows(d.rows);
      setStatus('다른 사용자의 변경 반영됨 ' + new Date().toLocaleTimeString('ko-KR'), 'saved');
    }
  } catch (e) {
    setStatus('서버 연결 끊김 — 재연결 시도 중...', 'error');
  }
}

// ---------- 접속 정보 ----------

async function pollClients() {
  const myIpEl = document.getElementById('my-ip');
  const listEl = document.getElementById('client-list');
  const countEl = document.getElementById('client-count');
  if (!online) {
    document.querySelector('.conn-info').style.display = 'none';  // 서버 없이는 접속자 정보가 없음
    return;
  }
  try {
    const res = await fetch('/api/clients');
    if (!res.ok) throw new Error(res.status);
    const d = await res.json();
    myIpEl.textContent = d.you;
    countEl.textContent = d.clients.length;
    listEl.textContent = d.clients.length
      ? d.clients.map(ip => ip === d.you ? ip + ' (나)' : ip).join(', ')
      : '-';
  } catch (e) { /* 다음 주기에 재시도 */ }
}

// ---------- 접속 비밀번호 (브라우저 저장 모드 전용) ----------
// 서버 모드는 server.js 가 로그인을 처리합니다.
// 정적 사이트(GitHub Pages)는 코드가 공개되므로 우회 가능한 간이 잠금입니다.
// 비밀번호를 바꾸려면: node -e "console.log(require('crypto').createHash('sha256').update('새비밀번호').digest('hex'))"
// 로 나온 값을 아래에 넣으세요.
const PASSWORD_SHA256 = '0ffe1abd1a08215353c233d6e009613e95eec4253832a761af28ff37ac5a150c';
const SS_UNLOCK = 'safety.unlocked';

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function requirePassword() {
  try { if (sessionStorage.getItem(SS_UNLOCK) === PASSWORD_SHA256) return Promise.resolve(); } catch (e) { /* 저장소 사용 불가 */ }
  if (!window.crypto || !crypto.subtle) return Promise.resolve();  // https 가 아니면 해시 계산 불가

  const gate = document.getElementById('login-gate');
  const form = gate.querySelector('form');
  const input = gate.querySelector('input');
  const msg = gate.querySelector('.msg');
  gate.hidden = false;
  input.focus();

  return new Promise(resolve => {
    form.addEventListener('submit', async ev => {
      ev.preventDefault();
      if (await sha256Hex(input.value) === PASSWORD_SHA256) {
        try { sessionStorage.setItem(SS_UNLOCK, PASSWORD_SHA256); } catch (e) { /* 저장소 사용 불가 */ }
        gate.hidden = true;
        resolve();
      } else {
        msg.textContent = '비밀번호가 올바르지 않습니다.';
        input.select();
      }
    });
  });
}

async function init() {
  await loadShared();
  try {
    const res = await fetch('/api/data');
    if (!res.ok) throw new Error(res.status);
    const d = await res.json();
    online = true;
    if (Array.isArray(d.rows) && d.rows.length) {
      serverVersion = d.version;
      renderRows(d.rows);
    } else {
      await loadSample(SAMPLES[0], false);
      saveNow();
    }
    setStatus('공유 모드 — 연결됨', 'saved');
    await refreshScenarios();
    setInterval(poll, 2500);
    setInterval(refreshScenarios, 4000);
    pollClients();
    setInterval(pollClients, 3000);
  } catch (e) {
    // GitHub Pages / file:// 등 서버가 없는 경우: 브라우저 저장 모드
    online = false;
    await requirePassword();
    const saved = lsGet(LS_DATA, null);
    if (saved && Array.isArray(saved.rows)) renderRows(saved.rows);
    else await loadSample(SAMPLES[0], false);
    setStatus('브라우저 저장 모드 — 이 브라우저에만 저장됩니다', 'saved');
    await refreshScenarios();
    pollClients();
  }
  document.body.classList.remove('locked');
}

document.getElementById('add-row-btn').addEventListener('click', () => {
  tbody.appendChild(createRow());
  onEdited();
});

// ---------- 저장된 시뮬레이션 ----------

const sampleBox = document.getElementById('sample-buttons');

// 기본 예시 버튼
function makeSampleBtn(s) {
  const b = document.createElement('button');
  b.className = 'btn btn-ghost';
  b.textContent = s.label + ' 불러오기';
  b.addEventListener('click', () => {
    if (!confirm(`${whoseData()} "${s.label}" 데이터로 바뀝니다. 계속할까요?`)) return;
    loadSample(s, true);
  });
  return b;
}

function whoseData() {
  return online ? '모든 사용자의 데이터가' : '현재 데이터가';
}

// 저장된 시뮬레이션 버튼 (불러오기 + 삭제)
function makeSavedBtn(item) {
  const wrap = document.createElement('span');
  wrap.className = 'saved-item';

  const b = document.createElement('button');
  b.className = 'btn btn-saved';
  b.textContent = item.name + ' 불러오기';
  b.title = '저장 시각: ' + new Date(item.savedAt).toLocaleString('ko-KR');
  b.addEventListener('click', async () => {
    if (!confirm(`${whoseData()} "${item.name}" 으로 바뀝니다. 계속할까요?`)) return;
    try {
      let d;
      if (online) {
        const res = await fetch('/api/scenarios/' + item.id);
        if (!res.ok) throw new Error(res.status);
        d = await res.json();
      } else {
        d = lsGet(LS_SCEN, []).find(it => it.id === item.id);
        if (!d) throw new Error('not found');
      }
      renderRows(d.rows);
      scheduleSave();
      setStatus(`"${item.name}" 불러옴`, 'saved');
    } catch (e) {
      setStatus('불러오기 실패', 'error');
    }
  });

  const x = document.createElement('button');
  x.className = 'saved-del';
  x.textContent = '✕';
  x.title = '이 저장본 삭제';
  x.addEventListener('click', async () => {
    if (!confirm(`저장본 "${item.name}" 을 삭제할까요?`)) return;
    try {
      if (online) {
        const res = await fetch('/api/scenarios/' + item.id, { method: 'DELETE' });
        if (!res.ok) throw new Error(res.status);
      } else {
        lsSet(LS_SCEN, lsGet(LS_SCEN, []).filter(it => it.id !== item.id));
      }
      await refreshScenarios();
      setStatus(`"${item.name}" 삭제됨`, 'saved');
    } catch (e) {
      setStatus('삭제 실패', 'error');
    }
  });

  wrap.appendChild(b);
  wrap.appendChild(x);
  return wrap;
}

let savedSignature = '';
let renderSeq = 0;

// 버튼 목록을 한 번에 다시 그림 (지우기와 그리기 사이에 await 이 없어야 중복이 안 생김)
let scenarioItems = [];   // 저장 창에서 덮어쓸 대상 목록으로 사용

// 공유 저장본: 사이트에 함께 올라가는 shared-scenarios.json — 어느 PC·브라우저에서 접속해도 보입니다 (읽기 전용).
const SHARED_FILE = 'shared-scenarios.json';
let sharedItems = [];

async function loadShared() {
  try {
    const res = await fetch(SHARED_FILE, { cache: 'no-cache' });
    if (!res.ok) return;
    sharedItems = parseImportData(await res.json(), SHARED_FILE);
  } catch (e) { sharedItems = []; }
}

function makeSharedBtn(item) {
  const b = document.createElement('button');
  b.className = 'btn btn-shared';
  b.textContent = '📌 ' + item.name + ' 불러오기';
  b.title = '공유 저장본 — 모든 PC에서 보입니다';
  b.addEventListener('click', () => {
    if (!confirm(`${whoseData()} 공유 저장본 "${item.name}" 으로 바뀝니다. 계속할까요?`)) return;
    renderRows(item.rows);
    scheduleSave();
    setStatus(`"${item.name}" 불러옴`, 'saved');
  });
  return b;
}

function renderScenarioButtons(items) {
  scenarioItems = items;
  sampleBox.innerHTML = '';
  SAMPLES.forEach(s => sampleBox.appendChild(makeSampleBtn(s)));
  sharedItems.forEach(it => sampleBox.appendChild(makeSharedBtn(it)));
  items.forEach(it => sampleBox.appendChild(makeSavedBtn(it)));
}

// 저장 직후 갱신과 주기적 갱신이 모두 이 함수를 사용합니다.
// 내용이 바뀌었을 때만 다시 그리고, 늦게 도착한 응답은 버립니다.
async function refreshScenarios() {
  if (!online) {
    savedSignature = '';
    renderScenarioButtons(lsGet(LS_SCEN, []));
    return;
  }
  const seq = ++renderSeq;
  try {
    const res = await fetch('/api/scenarios');
    if (!res.ok) throw new Error(res.status);
    const d = await res.json();
    if (seq !== renderSeq) return;            // 더 최신 요청이 진행 중이면 무시
    const items = d.items || [];
    const sig = JSON.stringify(items.map(i => i.id + i.savedAt));
    if (sig === savedSignature) return;       // 변경 없으면 그대로 둠
    savedSignature = sig;
    renderScenarioButtons(items);
  } catch (e) { /* 다음 주기에 재시도 */ }
}

function defaultScenarioName() {
  const n = new Date();
  return `시뮬레이션 (${n.getMonth() + 1}/${n.getDate()})`;
}

// ----- 저장 창: 새 이름으로 저장하거나 기존 저장본을 골라 덮어쓰기 -----
const saveModal = document.getElementById('save-modal');
const saveList = document.getElementById('save-list');
const saveNewName = document.getElementById('save-new-name');
const saveNewRadio = document.getElementById('save-new-radio');

function openSaveModal() {
  saveList.innerHTML = '';
  if (!scenarioItems.length) {
    saveList.innerHTML = '<p class="save-empty">아직 저장된 시뮬레이션이 없습니다.</p>';
  }
  scenarioItems
    .slice()
    .sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)))   // 최근 저장 순
    .forEach(it => {
      const label = document.createElement('label');
      label.className = 'save-opt';
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = 'save-target';
      radio.value = it.name;
      const nm = document.createElement('span');
      nm.className = 'save-name';
      nm.textContent = it.name;
      const time = document.createElement('span');
      time.className = 'save-time';
      time.textContent = it.savedAt ? new Date(it.savedAt).toLocaleString('ko-KR') : '';
      label.append(radio, nm, time);
      saveList.appendChild(label);
    });
  saveNewRadio.checked = true;
  saveNewName.value = defaultScenarioName();
  saveModal.hidden = false;
  saveNewName.focus();
  saveNewName.select();
}

function closeSaveModal() { saveModal.hidden = true; }

async function confirmSaveModal() {
  const picked = saveModal.querySelector('input[name="save-target"]:checked');
  let name;
  if (!picked || picked === saveNewRadio) {
    name = saveNewName.value.trim();
    if (!name) { alert('저장할 이름을 입력하세요.'); saveNewName.focus(); return; }
    if (scenarioItems.some(it => it.name === name) &&
        !confirm(`"${name}" 이(가) 이미 있습니다. 덮어쓸까요?`)) return;
  } else {
    name = picked.value;
    if (!confirm(`저장본 "${name}" 을(를) 현재 표 내용으로 덮어쓸까요?`)) return;
  }
  closeSaveModal();
  await writeScenario(name);
}

saveNewName.addEventListener('focus', () => { saveNewRadio.checked = true; });
saveNewName.addEventListener('keydown', e => { if (e.key === 'Enter') confirmSaveModal(); });
document.getElementById('save-confirm').addEventListener('click', confirmSaveModal);
saveModal.querySelectorAll('[data-save-cancel]').forEach(b => b.addEventListener('click', closeSaveModal));
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !saveModal.hidden) closeSaveModal(); });

function saveScenario() {
  openSaveModal();
}

// 저장본 하나를 기록합니다. 같은 이름이 있으면 덮어쓰고, 없으면 새로 만듭니다 (서버도 같은 규칙).
// 실패하면 예외를 던집니다.
async function storeScenario(name, rows) {
  if (!online) {
    const items = lsGet(LS_SCEN, []);
    const savedAt = new Date().toISOString();
    const existing = items.find(it => it.name === name);
    if (existing) {
      existing.rows = rows;
      existing.savedAt = savedAt;
    } else {
      const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      items.push({ id, name, savedAt, rows });
    }
    if (!lsSet(LS_SCEN, items)) throw new Error('브라우저 저장소를 사용할 수 없습니다');
    return;
  }
  const res = await fetch('/api/scenarios', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, rows }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error === 'too many' ? '저장본이 너무 많습니다 (최대 100개)' : (err.error || res.status));
  }
}

async function writeScenario(name) {
  try {
    await storeScenario(name, getRowsData());
    await refreshScenarios();
    setStatus(`"${name}" 저장됨`, 'saved');
  } catch (e) {
    setStatus('시뮬레이션 저장 실패 — ' + e.message, 'error');
  }
}

document.getElementById('save-scenario-btn').addEventListener('click', saveScenario);

// ---------- 저장본 내보내기 / 파일에서 불러오기 ----------
// 내보낸 파일(.json)을 다른 PC·브라우저에서 "파일에서 불러오기"로 저장본 목록에 등록할 수 있습니다.

const EXPORT_TYPE = 'safety-scenarios';
const exportModal = document.getElementById('export-modal');
const exportList = document.getElementById('export-list');
const exportAll = document.getElementById('export-all');
const importFile = document.getElementById('import-file');

async function fetchScenarioRows(item) {
  if (!online) {
    const d = lsGet(LS_SCEN, []).find(it => it.id === item.id);
    if (!d) throw new Error('저장본을 찾을 수 없습니다');
    return d.rows;
  }
  const res = await fetch('/api/scenarios/' + item.id);
  if (!res.ok) throw new Error(res.status);
  return (await res.json()).rows;
}

function openExportModal() {
  exportList.innerHTML = '';
  if (!scenarioItems.length) {
    exportList.innerHTML = '<p class="save-empty">내보낼 저장본이 없습니다. 먼저 "현재 상태 저장"으로 저장하세요.</p>';
  }
  scenarioItems
    .slice()
    .sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)))
    .forEach(it => {
      const label = document.createElement('label');
      label.className = 'save-opt';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = it.id;
      cb.addEventListener('change', syncExportAll);
      const nm = document.createElement('span');
      nm.className = 'save-name';
      nm.textContent = it.name;
      const time = document.createElement('span');
      time.className = 'save-time';
      time.textContent = it.savedAt ? new Date(it.savedAt).toLocaleString('ko-KR') : '';
      label.append(cb, nm, time);
      exportList.appendChild(label);
    });
  exportAll.checked = false;
  exportAll.disabled = !scenarioItems.length;
  exportModal.hidden = false;
}

function exportChecks() { return [...exportList.querySelectorAll('input[type=checkbox]')]; }

function syncExportAll() {
  const cbs = exportChecks();
  exportAll.checked = cbs.length > 0 && cbs.every(c => c.checked);
}

exportAll.addEventListener('change', () => exportChecks().forEach(c => { c.checked = exportAll.checked; }));

function closeExportModal() { exportModal.hidden = true; }

function safeFileName(s) {
  return String(s).replace(/[\\/:*?"<>|]+/g, '_').trim().slice(0, 60) || '저장본';
}

function downloadJson(data, fileName) {
  const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function confirmExport() {
  const ids = exportChecks().filter(c => c.checked).map(c => c.value);
  if (!ids.length) { alert('내보낼 저장본을 선택하세요.'); return; }
  const picked = scenarioItems.filter(it => ids.includes(it.id));
  try {
    const items = [];
    for (const it of picked) {
      items.push({ name: it.name, savedAt: it.savedAt, rows: await fetchScenarioRows(it) });
    }
    const n = new Date();
    const ymd = `${n.getFullYear()}${String(n.getMonth() + 1).padStart(2, '0')}${String(n.getDate()).padStart(2, '0')}`;
    const fileName = items.length === 1
      ? `안전보건평가_${safeFileName(items[0].name)}.json`
      : `안전보건평가_저장본${items.length}개_${ymd}.json`;
    downloadJson({ type: EXPORT_TYPE, version: 1, exportedAt: n.toISOString(), items }, fileName);
    closeExportModal();
    setStatus(`저장본 ${items.length}개 내보냄`, 'saved');
  } catch (e) {
    setStatus('내보내기 실패 — ' + e.message, 'error');
  }
}

// 파일 내용 → [{ name, rows }]. 내보낸 파일과 예시 데이터 형식({ label, rows }) 모두 받습니다.
function parseImportData(d, fileName) {
  const base = String(fileName || '불러온 데이터').replace(/\.json$/i, '');
  if (d && d.type === EXPORT_TYPE && Array.isArray(d.items)) {
    return d.items
      .filter(it => it && Array.isArray(it.rows))
      .map((it, i) => ({ name: String(it.name || `${base} ${i + 1}`).trim().slice(0, 60), rows: it.rows }));
  }
  if (d && Array.isArray(d.rows)) return [{ name: String(d.name || d.label || base).trim().slice(0, 60), rows: d.rows }];
  if (Array.isArray(d)) return [{ name: base.slice(0, 60), rows: d }];
  return [];
}

// 이름 충돌 시 "이름 (2)" 처럼 비어 있는 이름을 찾습니다.
function uniqueName(name, taken) {
  if (!taken.has(name)) return name;
  for (let i = 2; ; i++) {
    const cand = `${name.slice(0, 54)} (${i})`;
    if (!taken.has(cand)) return cand;
  }
}

async function importScenarios(file) {
  let list;
  try {
    list = parseImportData(JSON.parse(await file.text()), file.name);
  } catch (e) {
    alert('파일을 읽지 못했습니다. 이 평가표에서 내보낸 .json 파일인지 확인하세요.');
    return;
  }
  if (!list.length) { alert('불러올 저장본이 파일에 없습니다.'); return; }

  const taken = new Set(scenarioItems.map(it => it.name));
  const dups = list.filter(it => taken.has(it.name)).map(it => it.name);
  let overwrite = false;
  if (dups.length) {
    overwrite = confirm(
      `같은 이름의 저장본이 ${dups.length}개 있습니다: ${dups.slice(0, 5).join(', ')}${dups.length > 5 ? ' …' : ''}\n\n` +
      '[확인] 기존 저장본을 덮어씁니다.\n[취소] 이름 뒤에 번호를 붙여 따로 저장합니다.');
  } else if (!confirm(`저장본 ${list.length}개(${list.slice(0, 3).map(it => it.name).join(', ')}${list.length > 3 ? ' …' : ''})를 목록에 등록할까요?`)) {
    return;
  }

  let ok = 0;
  const failed = [];
  for (const it of list) {
    const name = overwrite ? it.name : uniqueName(it.name, taken);
    taken.add(name);
    try {
      await storeScenario(name, it.rows);
      ok++;
    } catch (e) {
      failed.push(`${name} (${e.message})`);
    }
  }
  await refreshScenarios();
  if (failed.length) {
    setStatus(`저장본 ${ok}개 등록, ${failed.length}개 실패`, 'error');
    alert('등록하지 못한 저장본:\n' + failed.join('\n'));
  } else {
    setStatus(`파일에서 저장본 ${ok}개 등록됨 — 목록의 "불러오기" 버튼으로 표에 반영하세요`, 'saved');
  }
}

document.getElementById('export-btn').addEventListener('click', openExportModal);
document.getElementById('export-confirm').addEventListener('click', confirmExport);
exportModal.querySelectorAll('[data-export-cancel]').forEach(b => b.addEventListener('click', closeExportModal));
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !exportModal.hidden) closeExportModal(); });
document.getElementById('import-btn').addEventListener('click', () => importFile.click());
importFile.addEventListener('change', async () => {
  const f = importFile.files[0];
  importFile.value = '';
  if (f) await importScenarios(f);
});


// ---------- 이미지에서 불러오기 (OCR) ----------
// Tesseract.js 로 브라우저 안에서 글자를 인식합니다 (이미지는 외부로 전송되지 않음).
// 인식 엔진과 한글 학습 데이터는 처음 사용할 때 CDN 에서 한 번 내려받습니다.

const TESSERACT_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';

// OCR 원문 → 평가표 행 목록. 한 줄을 한 업체로 보고, 값의 모양으로 칸을 추정합니다.
//  입찰금액: 콤마가 들어간 큰 수(1,234,567) 또는 7자리 이상 수
//  참여업체: 4~6자리 정수            D-Safe점수: 입찰금액 앞의 20~100 사이 소수(79.6)
//  업체수준: 상/중/하 한 글자          안전Hurdle: 입찰금액 앞쪽의 한 자리 정수(-1, 0, 1 …)
//  업체명  : 나머지 한글/영문 글자
function parseOcrText(text) {
  const rows = [];
  for (let line of String(text).split(/\r?\n/)) {
    line = line
      .replace(/[|｜¦\[\]{}_]/g, ' ')
      .replace(/[—–−]/g, '-')
      .replace(/★?\s*최적입찰선정업체|최저가\s*업체|종평\s*동점/g, ' ')                         // 비고 열의 자동 표시는 업체명이 아님
      .replace(/(\d)\s*([,.])\s+(?=\d{3}(?!\d))/g, '$1$2')   // "18, 500, 000" → "18,500,000"
      .replace(/\s+/g, ' ')
      .trim();
    if (!line) continue;
    if (/업체명|D-?\s?Safe|참여업체|입찰금액|입찰순위|계산\s?기준/i.test(line)) continue;  // 머리글

    const tokens = line.split(' ');
    const r = { code: '', name: '', level: '', dsafe: '', hurdle: '', bid: '' };
    const kinds = tokens.map(() => '');

    // 1) 입찰금액 (가장 큰 값)
    let bidIdx = -1, bidVal = 0;
    tokens.forEach((t, i) => {
      const s = t.replace(/원$/, '');
      if (/^\d{1,3}([,.]\d{3}){2,}$/.test(s) || /^\d{7,}$/.test(s)) {
        const v = Number(s.replace(/\D/g, ''));
        if (v > bidVal) { bidVal = v; bidIdx = i; }
      }
    });
    if (bidIdx >= 0) { r.bid = String(bidVal); kinds[bidIdx] = 'bid'; }
    const beforeBid = i => bidIdx < 0 || i < bidIdx;

    tokens.forEach((t, i) => {
      if (kinds[i]) return;
      if (!r.code && /^\d{4,6}$/.test(t)) { r.code = t; kinds[i] = 'code'; return; }
      if (!r.dsafe && beforeBid(i) && /^\d{2,3}[.,]\d{1,2}$/.test(t)) {
        const v = parseFloat(t.replace(',', '.'));
        if (v >= 20 && v <= 100) { r.dsafe = String(v); kinds[i] = 'dsafe'; return; }
      }
      if (!r.level && /^[상중하]$/.test(t)) { r.level = t; kinds[i] = 'level'; return; }
    });

    // 안전Hurdle: 입찰금액 앞의 마지막 한 자리 정수 (입찰금액이 없으면 첫 번째)
    const hIdx = tokens.map((t, i) => i)
      .filter(i => !kinds[i] && beforeBid(i) && /^[+-]?\d$/.test(tokens[i]));
    if (hIdx.length) {
      const i = bidIdx >= 0 ? hIdx[hIdx.length - 1] : hIdx[0];
      r.hurdle = String(Number(tokens[i]));
      kinds[i] = 'hurdle';
    }

    // 업체명: 남은 토큰 중 글자가 들어간 것
    const nameTokens = tokens.filter((t, i) =>
      !kinds[i] && /[가-힣A-Za-z㈜]/.test(t) && t !== '미참여' && t !== '-');
    let name = nameTokens.join(' ').replace(/㈜/g, '(주)').trim();
    // "가 나 건 설" 처럼 한 글자씩 띄어 인식된 경우 붙임
    if (nameTokens.length > 1 && nameTokens.every(t => t.length <= 2)) name = name.replace(/\s+/g, '');
    r.name = name;

    const filled = ['code', 'name', 'dsafe', 'bid', 'level'].filter(k => r[k]).length;
    if (filled >= 2 || (r.name && (r.bid || r.dsafe || r.code))) rows.push(r);
  }
  return rows;
}

let tesseractWorker = null;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error('인식 엔진을 내려받지 못했습니다 (인터넷 연결 확인)'));
    document.head.appendChild(s);
  });
}

async function getOcrWorker(onProgress) {
  if (tesseractWorker) return tesseractWorker;
  if (!window.Tesseract) await loadScript(TESSERACT_URL);
  tesseractWorker = await Tesseract.createWorker('kor+eng', 1, {
    logger: m => onProgress && onProgress(m),
  });
  await tesseractWorker.setParameters({
    tessedit_pageseg_mode: '6',          // 표처럼 한 덩어리의 줄 단위 텍스트
    preserve_interword_spaces: '1',
  });
  return tesseractWorker;
}

// 작은 캡처 이미지는 확대·흑백 처리하면 인식률이 좋아집니다.
function prepareImage(img) {
  const scale = Math.min(3, Math.max(1, 2000 / img.naturalWidth));
  const c = document.createElement('canvas');
  c.width = Math.round(img.naturalWidth * scale);
  c.height = Math.round(img.naturalHeight * scale);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, c.width, c.height);
  const d = ctx.getImageData(0, 0, c.width, c.height);
  const p = d.data;
  for (let i = 0; i < p.length; i += 4) {
    const g = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2];
    p[i] = p[i + 1] = p[i + 2] = g;
  }
  ctx.putImageData(d, 0, 0);
  return c;
}

const ocrModal = document.getElementById('ocr-modal');
const ocrBody = document.getElementById('ocr-body');
const ocrFile = document.getElementById('ocr-file');
const ocrPreview = document.getElementById('ocr-preview');
const ocrProgress = document.getElementById('ocr-progress');
const ocrRaw = document.getElementById('ocr-raw');
let ocrBusy = false;
let ocrObjectUrl = null;

function setOcrProgress(text, isError) {
  ocrProgress.textContent = text;
  ocrProgress.classList.toggle('error', !!isError);
}

function ocrEmptyRow() {
  const tr = document.createElement('tr');
  tr.className = 'ocr-empty';
  tr.innerHTML = '<td colspan="7" class="empty">인식된 업체가 없습니다. 이미지가 선명한지 확인하거나 "+ 행 추가"로 직접 입력하세요.</td>';
  return tr;
}

function createOcrRow(d = {}) {
  ocrBody.querySelector('.ocr-empty')?.remove();
  const tr = document.createElement('tr');
  tr.innerHTML = `
    <td><input class="code-input" placeholder="코드"></td>
    <td><input class="name-input" placeholder="업체명"></td>
    <td><select class="level-input"><option value=""></option><option>상</option><option>중</option><option>하</option></select></td>
    <td><input class="dsafe-input" type="number" step="0.1" min="0" max="100" placeholder="-"></td>
    <td><input class="hurdle-input" type="number" step="1" placeholder="0"></td>
    <td><input class="bid-input" placeholder="미참여"></td>
    <td><button type="button" class="del-btn" title="이 행 제외">✕</button></td>`;
  tr.querySelector('.code-input').value = d.code || '';
  tr.querySelector('.name-input').value = d.name || '';
  tr.querySelector('.level-input').value = d.level || '';
  tr.querySelector('.dsafe-input').value = d.dsafe || '';
  tr.querySelector('.hurdle-input').value = d.hurdle || '';
  const bid = parseBid(d.bid);
  tr.querySelector('.bid-input').value = bid !== null ? bid.toLocaleString() : '';
  tr.querySelector('.del-btn').addEventListener('click', () => {
    tr.remove();
    if (!ocrBody.children.length) ocrBody.appendChild(ocrEmptyRow());
  });
  ocrBody.appendChild(tr);
}

function getOcrRows() {
  return [...ocrBody.querySelectorAll('tr:not(.ocr-empty)')].map(tr => {
    const bid = parseBid(tr.querySelector('.bid-input').value);
    return {
      code: tr.querySelector('.code-input').value.trim(),
      name: tr.querySelector('.name-input').value.trim(),
      level: tr.querySelector('.level-input').value,
      dsafe: tr.querySelector('.dsafe-input').value,
      hurdle: tr.querySelector('.hurdle-input').value,
      bid: bid !== null ? String(bid) : '',
    };
  }).filter(r => r.code || r.name || r.dsafe || r.bid);
}

function closeOcrModal() {
  ocrModal.hidden = true;
  ocrFile.value = '';
}

async function runOcr(file) {
  if (!file || !/^image\//.test(file.type)) {
    alert('이미지 파일(png, jpg 등)을 선택하세요.');
    return;
  }
  if (ocrBusy) return;
  ocrBusy = true;
  ocrModal.hidden = false;
  ocrBody.innerHTML = '';
  ocrRaw.textContent = '';
  if (ocrObjectUrl) URL.revokeObjectURL(ocrObjectUrl);
  ocrObjectUrl = URL.createObjectURL(file);
  ocrPreview.src = ocrObjectUrl;
  setOcrProgress('이미지 준비 중...');
  try {
    await ocrPreview.decode();
    const canvas = prepareImage(ocrPreview);
    const worker = await getOcrWorker(m => {
      if (m.status === 'recognizing text') setOcrProgress(`글자 인식 중... ${Math.round(m.progress * 100)}%`);
      else if (/load|initializ/i.test(m.status)) setOcrProgress('인식 엔진 준비 중... (처음 한 번은 시간이 걸립니다)');
    });
    setOcrProgress('글자 인식 중...');
    const { data } = await worker.recognize(canvas);
    ocrRaw.textContent = data.text;
    const rows = parseOcrText(data.text);
    rows.forEach(createOcrRow);
    if (!rows.length) ocrBody.appendChild(ocrEmptyRow());
    setOcrProgress(rows.length
      ? `${rows.length}개 업체를 찾았습니다. 값을 확인·수정한 뒤 등록하세요.`
      : '업체 데이터를 찾지 못했습니다.', !rows.length);
  } catch (e) {
    ocrBody.appendChild(ocrEmptyRow());
    setOcrProgress('인식 실패 — ' + (e && e.message ? e.message : e), true);
  } finally {
    ocrBusy = false;
  }
}

function applyOcrRows(replace) {
  const rows = getOcrRows();
  if (!rows.length) { alert('등록할 업체가 없습니다.'); return; }
  if (replace) {
    if (!confirm(`${whoseData()} 이미지에서 읽은 ${rows.length}개 업체로 바뀝니다. 계속할까요?`)) return;
    renderRows(rows);
  } else {
    rows.forEach(d => tbody.appendChild(createRow(d)));
    recalc();
  }
  scheduleSave();
  closeOcrModal();
  setStatus(`이미지에서 ${rows.length}개 업체 ${replace ? '불러옴' : '추가됨'}`, 'saved');
}

document.getElementById('ocr-btn').addEventListener('click', () => ocrFile.click());
document.getElementById('ocr-pick').addEventListener('click', () => ocrFile.click());
ocrFile.addEventListener('change', () => { if (ocrFile.files[0]) runOcr(ocrFile.files[0]); });
document.getElementById('ocr-add-row').addEventListener('click', () => createOcrRow());
document.getElementById('ocr-append').addEventListener('click', () => applyOcrRows(false));
document.getElementById('ocr-replace').addEventListener('click', () => applyOcrRows(true));
ocrModal.querySelectorAll('[data-ocr-cancel]').forEach(b => b.addEventListener('click', closeOcrModal));
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !ocrModal.hidden) closeOcrModal(); });

// 캡처한 이미지를 Ctrl+V 로 붙여넣거나, 이미지 파일을 화면에 끌어다 놓아도 됩니다.
function imageFromList(items) {
  for (const it of items || []) {
    const f = it.kind === 'file' ? it.getAsFile() : it;
    if (f && /^image\//.test(f.type)) return f;
  }
  return null;
}

document.addEventListener('paste', e => {
  if (document.body.classList.contains('locked')) return;
  const f = imageFromList(e.clipboardData && e.clipboardData.items);
  if (f) { e.preventDefault(); runOcr(f); }
});
document.addEventListener('dragover', e => {
  if ([...(e.dataTransfer?.types || [])].includes('Files')) e.preventDefault();
});
document.addEventListener('drop', e => {
  if (document.body.classList.contains('locked')) return;
  const f = imageFromList(e.dataTransfer && e.dataTransfer.files);
  if (f) { e.preventDefault(); runOcr(f); }
});

init();
