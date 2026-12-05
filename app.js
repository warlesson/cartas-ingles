// ---------- Banco de dados (IndexedDB via Dexie) ----------
const db = new Dexie('cartas-ingles');
db.version(1).stores({ cards: '++id, due' });
db.version(2).stores({ cards: '++id, due, deckId', decks: '++id, name' }).upgrade(async tx => {
  // cartas antigas vão para o baralho "Geral"
  const id = await tx.table('decks').add({ name: 'Geral' });
  await tx.table('cards').toCollection().modify(c => { c.deckId = id; });
});
// baralho: { id, name }
// carta: { id, deckId, en, pt, audio(Blob|null), due(ms), interval(dias), ease, reps, lapses }

const $ = s => document.querySelector(s);
const DAY = 86400000;
let queue = [], current = null, recBlob = null, studyDeck = null, addDeck = null;

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 1800);
}
const el = (tag, text, cls) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; };

// ---------- Baralhos ----------
async function ensureDefaultDeck() {
  if (await db.decks.count() === 0) await db.decks.add({ name: 'Geral' });
}
const getDecks = async () => (await db.decks.toArray()).sort((a, b) => a.name.localeCompare(b.name));
async function deckByName(name) {
  const n = name.trim();
  const found = (await db.decks.toArray()).find(d => d.name.toLowerCase() === n.toLowerCase());
  return found ? found.id : db.decks.add({ name: n });
}
function fillSelect(sel, decks, value, withAll) {
  sel.innerHTML = '';
  if (withAll) sel.append(new Option('Todos os baralhos', ''));
  decks.forEach(d => sel.append(new Option(d.name, d.id)));
  if (value !== undefined && value !== null) sel.value = value;
}

// ---------- Repetição espaçada (SM-2 simplificado) ----------
// g: 0=Errei 1=Difícil 2=Bom 3=Fácil
function schedule(c, g) {
  if (g === 0) {
    c.reps = 0; c.lapses++; c.interval = 0;
    c.ease = Math.max(1.3, c.ease - 0.2);
    c.due = Date.now() + 10 * 60000; // volta em 10 min
  } else {
    if (c.reps === 0) c.interval = g === 3 ? 4 : 1;
    else if (c.reps === 1) c.interval = g === 1 ? 3 : g === 2 ? 6 : 8;
    else {
      const mult = g === 1 ? 1.2 : g === 2 ? c.ease : c.ease * 1.3;
      c.interval = Math.max(c.interval + 1, Math.round(c.interval * mult));
    }
    if (g === 1) c.ease = Math.max(1.3, c.ease - 0.15);
    if (g === 3) c.ease += 0.15;
    c.reps++;
    c.due = Date.now() + c.interval * DAY;
  }
  return c;
}

// ---------- Estudar: lista de baralhos ----------
async function renderHome() {
  $('#home').hidden = false; $('#session').hidden = true;
  const decks = await getDecks(), now = Date.now(), ul = $('#decks');
  ul.innerHTML = '';
  for (const d of decks) {
    const all = await db.cards.where('deckId').equals(d.id).toArray();
    const due = all.filter(c => c.due <= now).length;
    const li = el('li', undefined, 'deck');
    const info = el('div'); info.append(el('strong', d.name), el('small', `${due} para revisar, ${all.length} no total`));
    const b = el('button', 'Estudar', due ? '' : 'ghost'); b.onclick = () => startStudy(d.id);
    li.append(info, b); ul.append(li);
  }
}
$('#study-all').onclick = () => startStudy(null);

// ---------- Estudar: sessão ----------
async function startStudy(deckId) {
  studyDeck = deckId;
  $('#home').hidden = true; $('#session').hidden = false;
  let cards = await db.cards.where('due').belowOrEqual(Date.now()).toArray();
  if (deckId !== null) cards = cards.filter(c => c.deckId === deckId);
  queue = cards.sort((a, b) => a.due - b.due);
  next();
}
function next() {
  current = queue.shift() || null;
  $('#count').textContent = current ? `${queue.length + 1} para revisar` : '';
  $('#card').hidden = !current;
  $('#flip').hidden = !current;
  $('#grades').hidden = true;
  $('#empty').hidden = !!current;
  if (!current) return;
  $('#front').textContent = current.en;
  $('#back-text').textContent = current.pt;
  $('#back-text').hidden = true;
}
$('#back').onclick = renderHome;
function play(card) {
  if (card.audio) {
    const url = URL.createObjectURL(card.audio);
    const a = new Audio(url); a.onended = () => URL.revokeObjectURL(url); a.play();
  } else if ('speechSynthesis' in window) {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(card.en);
    u.lang = 'en-US'; u.rate = 0.9; speechSynthesis.speak(u);
  }
}
$('#flip').onclick = () => {
  $('#back-text').hidden = false; $('#flip').hidden = true; $('#grades').hidden = false;
  play(current); // o toque do usuário libera o áudio no iOS
};
$('#play').onclick = () => current && play(current);
$('#grades').onclick = async e => {
  const g = e.target.dataset.g; if (g === undefined || !current) return;
  const c = schedule(current, +g);
  await db.cards.put(c);
  if (+g === 0) queue.push(c); // errou: reaparece na sessão
  next();
};

// ---------- Adicionar ----------
async function refreshAddDecks() {
  const decks = await getDecks();
  if (addDeck === null || !decks.some(d => d.id === addDeck)) addDeck = decks[0].id;
  fillSelect($('#f-deck'), decks, addDeck);
}
$('#f-deck').onchange = e => addDeck = +e.target.value;
$('#new-deck-btn').onclick = () => { $('#new-deck').hidden = !$('#new-deck').hidden; $('#new-deck-name').focus(); };
$('#new-deck-save').onclick = async () => {
  const name = $('#new-deck-name').value.trim();
  if (!name) return toast('Digite o nome do baralho');
  addDeck = await deckByName(name);
  $('#new-deck-name').value = ''; $('#new-deck').hidden = true;
  await refreshAddDecks(); toast('Baralho pronto');
};

const newCard = (deckId, en, pt, audio = null) => ({ deckId, en, pt, audio, due: Date.now(), interval: 0, ease: 2.5, reps: 0, lapses: 0 });

$('#save').onclick = async () => {
  const en = $('#f-en').value.trim(), pt = $('#f-pt').value.trim();
  if (!en || !pt) return toast('Preencha inglês e português');
  const file = $('#f-audio').files[0];
  await db.cards.add(newCard(addDeck, en, pt, file || recBlob));
  $('#f-en').value = $('#f-pt').value = ''; $('#f-audio').value = '';
  recBlob = null; $('#rec-info').textContent = ''; $('#rec').textContent = '🎙 Gravar';
  toast('Carta salva');
};

// gravação de áudio (MediaRecorder; iOS 14.3+)
let recorder, chunks = [];
$('#rec').onclick = async () => {
  if (recorder && recorder.state === 'recording') { recorder.stop(); return; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    recorder = new MediaRecorder(stream); chunks = [];
    recorder.ondataavailable = e => chunks.push(e.data);
    recorder.onstop = () => {
      recBlob = new Blob(chunks, { type: recorder.mimeType });
      stream.getTracks().forEach(t => t.stop());
      $('#rec').textContent = '🎙 Gravar de novo'; $('#rec-info').textContent = 'Áudio gravado';
    };
    recorder.start(); $('#rec').textContent = '⏹ Parar';
  } catch { toast('Sem permissão para o microfone'); }
};

// importação em massa: inglês;português;baralho(opcional)
async function bulkImport(text) {
  const cards = [];
  for (const line of text.split('\n')) {
    const p = line.split(/[;\t]/).map(s => s.trim());
    if (p.length < 2 || !p[0] || !p[1]) continue;
    const deckId = p[2] ? await deckByName(p[2]) : addDeck;
    cards.push(newCard(deckId, p[0], p[1]));
  }
  await db.cards.bulkAdd(cards);
  await refreshAddDecks();
  toast(`${cards.length} cartas importadas`);
}
$('#bulk-save').onclick = async () => { await bulkImport($('#bulk').value); $('#bulk').value = ''; };
$('#csv-btn').onclick = () => $('#csv-file').click();
$('#csv-file').onchange = async e => { if (e.target.files[0]) await bulkImport(await e.target.files[0].text()); e.target.value = ''; };

// ---------- Backup ----------
const toB64 = b => new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); });
$('#export').onclick = async () => {
  const decks = await db.decks.toArray(), cards = await db.cards.toArray();
  for (const c of cards) if (c.audio) c.audio = await toB64(c.audio);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify({ versao: 2, decks, cards })], { type: 'application/json' }));
  a.download = `cartas-backup-${new Date().toISOString().slice(0, 10)}.json`; a.click();
};
$('#import-btn').onclick = () => $('#import-file').click();
$('#import-file').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    // backup antigo (só lista de cartas) vai para "Geral"
    const decks = Array.isArray(data) ? [{ id: 0, name: 'Geral' }] : data.decks;
    const cards = Array.isArray(data) ? data : data.cards;
    const map = {};
    for (const d of decks) map[d.id] = await deckByName(d.name);
    for (const c of cards) {
      delete c.id; c.deckId = map[c.deckId] ?? map[decks[0].id];
      if (c.audio) c.audio = await (await fetch(c.audio)).blob();
    }
    await db.cards.bulkAdd(cards); toast(`${cards.length} cartas restauradas`);
  } catch { toast('Arquivo inválido'); }
  e.target.value = '';
};

// ---------- Aba Cartas: baralhos e lista ----------
async function renderManage() {
  const decks = await getDecks();
  const ul = $('#deck-admin'); ul.innerHTML = '';
  for (const d of decks) {
    const n = await db.cards.where('deckId').equals(d.id).count();
    const li = el('li'); const info = el('div'); info.append(el('strong', d.name), el('small', `${n} cartas`));
    const box = el('div', undefined, 'actions');
    const ren = el('button', 'Renomear');
    ren.onclick = async () => {
      const name = (prompt('Novo nome do baralho:', d.name) || '').trim();
      if (name) { await db.decks.update(d.id, { name }); renderManage(); }
    };
    const del = el('button', 'Apagar', 'danger');
    del.onclick = async () => {
      if (decks.length === 1) return toast('Mantenha pelo menos um baralho');
      if (!confirm(`Apagar "${d.name}" e suas ${n} cartas?`)) return;
      await db.cards.where('deckId').equals(d.id).delete(); await db.decks.delete(d.id); renderManage();
    };
    box.append(ren, del); li.append(info, box); ul.append(li);
  }
  const keep = $('#filter-deck').value;
  fillSelect($('#filter-deck'), decks, keep, true);
  renderList(decks);
}
async function renderList(decks) {
  decks = decks || await getDecks();
  const q = $('#search').value.toLowerCase(), fd = $('#filter-deck').value;
  let all = await db.cards.toArray();
  all = all.filter(c => (!fd || c.deckId === +fd) && (c.en + c.pt).toLowerCase().includes(q));
  $('#list').innerHTML = '';
  for (const c of all) {
    const li = el('li'); const d = el('div', c.en);
    d.append(el('small', c.pt + (c.audio ? ' 🔊' : '')));
    const box = el('div', undefined, 'actions');
    const mv = el('select', undefined, 'mini'); fillSelect(mv, decks, c.deckId);
    mv.onchange = async () => { await db.cards.update(c.id, { deckId: +mv.value }); toast('Carta movida'); };
    const b = el('button', 'Apagar', 'danger');
    b.onclick = async () => { if (confirm('Apagar esta carta?')) { await db.cards.delete(c.id); renderManage(); } };
    box.append(mv, b); li.append(d, box); $('#list').append(li);
  }
  if (!all.length) $('#list').append(el('li', 'Nenhuma carta.', 'muted'));
}
$('#search').oninput = () => renderList();
$('#filter-deck').onchange = () => renderList();

// ---------- Abas ----------
document.querySelector('nav').onclick = async e => {
  const t = e.target.dataset.tab; if (!t) return;
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b === e.target));
  ['study', 'add', 'manage'].forEach(id => $('#' + id).hidden = id !== t);
  if (t === 'study') renderHome();
  if (t === 'add') refreshAddDecks();
  if (t === 'manage') renderManage();
};

// ---------- Início ----------
(async () => {
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
  await ensureDefaultDeck();
  renderHome();
})();
