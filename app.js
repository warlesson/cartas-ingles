// ---------- Banco de dados (IndexedDB via Dexie) ----------
const db = new Dexie('cartas-ingles');
db.version(1).stores({ cards: '++id, due' });
// carta: { id, en, pt, audio(Blob|null), due(ms), interval(dias), ease, reps, lapses }

const $ = s => document.querySelector(s);
const DAY = 86400000;
let queue = [], current = null, recBlob = null;

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 1800);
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

// ---------- Estudar ----------
async function loadQueue() {
  queue = await db.cards.where('due').belowOrEqual(Date.now()).toArray();
  queue.sort((a, b) => a.due - b.due);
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
  $('#back').textContent = current.pt;
  $('#back').hidden = true;
  $('#play').hidden = false;
}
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
  $('#back').hidden = false; $('#flip').hidden = true; $('#grades').hidden = false;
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
const newCard = (en, pt, audio = null) => ({ en, pt, audio, due: Date.now(), interval: 0, ease: 2.5, reps: 0, lapses: 0 });

$('#save').onclick = async () => {
  const en = $('#f-en').value.trim(), pt = $('#f-pt').value.trim();
  if (!en || !pt) return toast('Preencha inglês e português');
  const file = $('#f-audio').files[0];
  await db.cards.add(newCard(en, pt, file || recBlob));
  $('#f-en').value = $('#f-pt').value = ''; $('#f-audio').value = '';
  recBlob = null; $('#rec-info').textContent = '';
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

async function bulkImport(text) {
  const cards = text.split('\n').map(l => l.split(/[;\t]/)).filter(p => p.length >= 2 && p[0].trim())
    .map(p => newCard(p[0].trim(), p.slice(1).join(';').trim()));
  await db.cards.bulkAdd(cards);
  toast(`${cards.length} cartas importadas`);
}
$('#bulk-save').onclick = async () => { await bulkImport($('#bulk').value); $('#bulk').value = ''; };
$('#csv-btn').onclick = () => $('#csv-file').click();
$('#csv-file').onchange = async e => { if (e.target.files[0]) await bulkImport(await e.target.files[0].text()); e.target.value = ''; };

// ---------- Backup ----------
const toB64 = b => new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); });
$('#export').onclick = async () => {
  const all = await db.cards.toArray();
  for (const c of all) if (c.audio) c.audio = await toB64(c.audio);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(all)], { type: 'application/json' }));
  a.download = `cartas-backup-${new Date().toISOString().slice(0, 10)}.json`; a.click();
};
$('#import-btn').onclick = () => $('#import-file').click();
$('#import-file').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const all = JSON.parse(await f.text());
    for (const c of all) { delete c.id; if (c.audio) c.audio = await (await fetch(c.audio)).blob(); }
    await db.cards.bulkAdd(all); toast(`${all.length} cartas restauradas`);
  } catch { toast('Arquivo inválido'); }
  e.target.value = '';
};

// ---------- Lista ----------
async function renderList() {
  const q = $('#search').value.toLowerCase();
  const all = (await db.cards.toArray()).filter(c => (c.en + c.pt).toLowerCase().includes(q));
  $('#list').innerHTML = '';
  for (const c of all) {
    const li = document.createElement('li');
    const d = document.createElement('div');
    d.textContent = c.en;
    const s = document.createElement('small');
    s.textContent = c.pt + (c.audio ? ' 🔊' : '');
    d.append(s);
    const b = document.createElement('button'); b.textContent = 'Apagar';
    b.onclick = async () => { if (confirm('Apagar esta carta?')) { await db.cards.delete(c.id); renderList(); } };
    li.append(d, b); $('#list').append(li);
  }
  if (!all.length) $('#list').innerHTML = '<li class="muted">Nenhuma carta.</li>';
}
$('#search').oninput = renderList;

// ---------- Abas ----------
document.querySelector('nav').onclick = e => {
  const t = e.target.dataset.tab; if (!t) return;
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b === e.target));
  ['study', 'add', 'manage'].forEach(id => $('#' + id).hidden = id !== t);
  if (t === 'study') loadQueue();
  if (t === 'manage') renderList();
};

// ---------- Início ----------
if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
loadQueue();
