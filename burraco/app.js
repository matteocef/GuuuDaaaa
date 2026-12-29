'use strict';
{
// le varianti grafiche (es. /bl/) definiscono window.TEMA prima di caricare questo file
// colori del tavolo: ognuno sceglie il suo, resta su quel dispositivo
const COLORI = { verde: ['Verde', '#3aa531', '#1c4a73'], blu: ['Blu', '#2468b3', '#123a68'], magenta: ['Magenta', '#c91783', '#56093a'], viola: ['Viola', '#6d35c4', '#2c1259'], rosso: ['Rosso', '#b92b2b', '#5c1212'], notte: ['Notte', '#2b303e', '#14171f'] };
let colore = 'verde';
const usaColore = c => {
  colore = COLORI[c] ? c : 'verde'; document.documentElement.dataset.colore = colore;
  document.querySelector('meta[name=theme-color]').content = COLORI[colore][2]; LS.set('colore', colore);
};
const TEMA = {
  piede: () => `<div class="box colori"><div class="f">Colore del tavolo<div class="tinte">${Object.entries(COLORI).map(([k, c]) => `<button data-a="colore:${k}" class="${k === colore ? 'on' : ''}" aria-pressed="${k === colore}"><i style="background:${c[1]}"></i>${c[0]}</button>`).join('')}</div></div></div>`,
  azioni: { colore(c) { usaColore(c); draw(); } }, nome: 'Burraco tra amici', salva: 'burraco-', colori: ['#e5118f', '#2b7de0', '#f08a00', '#7a3fd0'], ...window.TEMA };
const B = Burraco, $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const LS = { get(k, d) { try { return JSON.parse(localStorage.getItem(TEMA.salva + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem(TEMA.salva + k, JSON.stringify(v)); } catch {} } };
if (!window.TEMA) usaColore(LS.get('colore', 'verde'));
const rid = n => [...crypto.getRandomValues(new Uint8Array(n))].map(x => ABC[x % ABC.length]).join('');
const ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
let me = LS.get('io', null);
if (!me || !me.id) { me = { id: rid(12), name: '', coins: B.REFILL }; LS.set('io', me); }
const saveMe = () => LS.set('io', me);

let D = null; // demo in corso
let code = '', S = null, solo = false, sel = new Set(), sort = LS.get('ordine', 'seme'), pick = null, err = '', errT, waited = 0, people = {};
let seenAt = Date.now(), hideResult = false;
const seat = () => S ? S.players.findIndex(p => p && p.id === me.id) : -1;
const isHost = () => S && S.host === me.id;
const auto = p => p && (p.bot || p.auto);

// ---------- collegamento: tre server MQTT pubblici in parallelo (basta che ne funzioni uno, l'ultimo passa dalla porta 443), dati cifrati con il codice stanza ----------
const BROKERS = window.BROKERS || ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt', 'wss://mqtt.eclipseprojects.io:443/mqtt'];
let net = [], key = null, base = '';
const online = () => solo || net.some(c => c.connected);
const sha = async s => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
async function enc(o) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const d = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(o))));
  const u = new Uint8Array(12 + d.length); u.set(iv); u.set(d, 12);
  let s = ''; for (const b of u) s += String.fromCharCode(b); return btoa(s);
}
async function dec(t, k) {
  const u = Uint8Array.from(atob(t), c => c.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.slice(0, 12) }, k, u.slice(12))));
}
async function send(t, o, retain) {
  if (solo || !key) return;
  const b = base, N = net, p = await enc(o);
  N.forEach(c => c.connected && b === base && c.publish(b + t, p, { qos: 1, retain: !!retain }));
}
async function connect() {
  net.forEach(c => c.end(true)); net = []; people = {};
  const C = code;
  const k = await crypto.subtle.importKey('raw', await sha('burraco-chiave:' + C), 'AES-GCM', false, ['encrypt', 'decrypt']);
  const h = [...await sha('burraco-stanza:' + C)].slice(0, 12).map(x => x.toString(16).padStart(2, '0')).join('');
  if (C !== code) return;
  key = k; base = `burraco-amici-v1/${h}/`; waited = Date.now();
  net = BROKERS.map(u => {
    const c = mqtt.connect(u, { clientId: 'bur_' + Math.random().toString(16).slice(2, 14), keepalive: 25, reconnectPeriod: 2500, connectTimeout: 8000, clean: true });
    c.on('connect', () => { c.got = false; if (inT()) { subT(c); curaT(c, C); } else c.subscribe(base + '#', { qos: 1 }); hello(); draw();
      // prima ascolto l'ultima versione salvata sul server, poi semmai mando la mia
      setTimeout(() => { if (S && !c.got && C === code) send(topS(), S, true); }, S && S.v === 1 ? 0 : 1800); });
    c.on('close', netState); c.on('error', netState);
    c.on('message', async (t, m, pk) => {
      if (C !== code || !m.length) return;
      let d; try { d = await dec(m.toString(), k); } catch { return; }
      if (C !== code) return;
      const x = t.slice(base.length);
      if (inT()) {
        if (x === 't') { c.vT = true; riceviT(d); } else if (x.startsWith('p/')) personaT(d, pk?.retain); else if (x.startsWith('r/')) { if (d.fin) c.vR?.add(d.id); accettaR(d); }
        else if (guarda && x === 'm/' + guarda.id && newer(d, guarda.S)) guarda.S = d;
        if (mid && x === topS()) { c.got = true; receive(d); } else if (mid && x === topE()) bubble(d);
      } else if (x === 's') { c.got = true; receive(d); } else if (x === 'e') bubble(d); else if (x.startsWith('p/')) person(d);
    });
    return c;
  });
}
const netState = () => { $('off').hidden = !code || online(); };
const hello = left => inT() ? ciaoT(left) : me.name && send('p/' + me.id, { id: me.id, name: me.name, coins: me.coins, ts: Date.now(), left: !!left }, true);

// Lo stato intero viaggia a ogni mossa: vince la versione più alta, a parità decide chi ha scritto.
const newer = (a, b) => !b || a.v > b.v || (a.v === b.v && a.w > b.w);
function receive(d) {
  if (!d || !d.v || !Array.isArray(d.players)) return;
  if (newer(d, S)) take(d);
  else if (newer(S, d)) { clearTimeout(receive.t); receive.t = setTimeout(() => S && send(topS(), S, true), 300 + Math.random() * 900); }
}
// ---------- tempo ----------
// uguale per tutti: 60 secondi (nei tornei il massimo è 40). Si cambia solo dal menu speciale: 7 tocchi sul logo o sul codice stanza
const TEMPO = 60, TEMPI = [30, 60, 90, 120, 180, 0];
const tempoScelto = () => { const t = LS.get('tempo-fisso', TEMPO); return TEMPI.includes(t) ? t : TEMPO; };
const dire = t => t ? `${t} secondi` : 'senza limite';
let tocchi = 0, toccoT = 0;
document.addEventListener('click', e => {
  if (D || !e.target.closest('.hero, .big')) { tocchi = 0; return; }
  const ora = Date.now(); tocchi = ora - toccoT < 900 ? tocchi + 1 : 1; toccoT = ora;
  if (tocchi === 7) { tocchi = 0; modal = 'speciale'; drawModal(); }
});
let turnKey = '', turnAt = 0, grace = 0, buzzed = '';
const keyOf = s => s.phase === 'play' ? [s.match, s.handNo, s.tn].join(':') : '';
function clockStart(n) {
  const k = keyOf(n); if (k === turnKey) return;
  turnKey = k; turnAt = Date.now();
  const o = LS.get('tempo', null); // ricaricare la pagina non regala tempo
  if (k && o && o.k === k && o.at <= turnAt) turnAt = o.at; else LS.set('tempo', { k, at: turnAt });
}
const timed = () => S && S.phase === 'play' && S.opts.time > 0 && !auto(S.players[S.turn]) && seat() >= 0;
function tick() {
  const on = timed(), c = $('clock'); c.hidden = !on; if (!on) return;
  const T = S.opts.time * 1000, i = seat(), mine = S.turn === i, l = T - (Date.now() - turnAt), s = Math.max(0, Math.ceil(l / 1000));
  c.firstElementChild.firstElementChild.style.transform = `scaleX(${Math.min(1, Math.max(0, l / T))})`;
  c.lastElementChild.textContent = s; c.className = s <= 10 ? 'low' : '';
  if (mine && s <= 10 && s > 0 && buzzed !== turnKey) { buzzed = turnKey; if (navigator.vibrate) navigator.vibrate([80, 60, 80]); }
  if (D || !online() || document.hidden || Date.now() < grace) return;
  // scarta il telefono di chi è in ritardo; se è spento ci pensano gli altri, uno dopo l'altro
  const hum = S.players.map((p, k) => k === S.turn || auto(p) ? -1 : k).filter(k => k >= 0);
  if (l > (mine ? 0 : -4000 - hum.indexOf(i) * 3000)) return;
  const pickd = mine && sel.size === 1 ? [...sel][0] : null;
  if (mine) sel.clear();
  commit(B.timeout(S, S.turn, pickd));
}
setInterval(tick, 250);
let hidAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hidAt = Date.now(); return; }
  if (solo && hidAt) turnAt += Date.now() - hidAt; // da soli il tempo si ferma quando esci
  grace = solo ? 0 : Date.now() + 3000;
});

function commit(n) {
  n.v = (S ? S.v : 0) + 1; n.w = me.id;
  take(n); send(topS(), n, true);
}
function take(n) {
  const old = S; S = n; seenAt = Date.now(); clockStart(n);
  if (!solo) LS.set('stanza', { code, S, mid, at: Date.now() });
  if (inT() && mid) daTavolo(n, old);
  if (n.phase !== 'handEnd' && n.phase !== 'matchEnd') hideResult = false;
  if (old && old.phase === 'lobby' && n.phase === 'play' && modal === 'chat') modal = ''; // si comincia: via la chat, ecco il tavolo
  const i = seat();
  if (i >= 0) {
    const c = n.players[i].coins;
    if (!D && !inT() && n.phase !== 'lobby' && c !== me.coins) { me.coins = c; saveMe(); }
    const h = n.hands?.[i] || []; sel.forEach(x => h.includes(x) || sel.delete(x));
  }
  if (n.last?.burraco && (!old || old.v < n.v)) fanfare(n.last.burraco, n.last.by);
  if (old && old.phase === 'play' && old.turn !== i && n.turn === i && n.phase === 'play' && navigator.vibrate) navigator.vibrate(60);
  if (inT()) {
    if (rientro && i >= 0) { rientro = false; if (n.phase === 'play' && n.players[i].auto) setTimeout(() => S === n && A.back(), 0); } // chi arriva al tavolo gioca lui, non il computer
    if (fuori && n.phase === 'play' && n.turn === i && (!old || old.turn !== i)) fuori = false; // tocca a te: si torna al tavolo
  }
  if (isHost() && n.phase === 'lobby') setTimeout(seatPeople, 0);
  err = ''; draw(); schedule();
}
function person(d) {
  if (!d || !d.id) return;
  const o = people[d.id]; if (o && o.ts >= d.ts) return;
  people[d.id] = d; seatPeople();
}
// chi ha creato la stanza fa sedere chi arriva
function seatPeople() {
  if (!isHost() || S.phase !== 'lobby') return;
  const n = JSON.parse(JSON.stringify(S)); let ch = false;
  for (const d of Object.values(people).sort((a, b) => a.ts - b.ts)) {
    const i = n.players.findIndex(p => p && p.id === d.id);
    if (d.left) { if (i >= 0 && d.id !== me.id) { n.players[i] = null; ch = true; } continue; }
    if (d.id === me.id || (n.out || []).includes(d.id)) continue;
    const name = String(d.name || 'Ospite').slice(0, 14), coins = Math.max(0, Number(d.coins) || 0);
    if (i >= 0) { if (n.players[i].name !== name) { n.players[i].name = name; ch = true; } continue; }
    const f = n.players.indexOf(null);
    if (f >= 0) { n.players[f] = { id: d.id, name, coins }; ch = true; }
  }
  const nuovi = n.players.some(p => p && !p.bot && !S.players.some(q => q && q.id === p.id));
  if (ch) commit(n);
  // chi arriva dopo legge anche i messaggi già scritti
  if (nuovi && chatLog.length) setTimeout(() => send('e', { log: chatLog }), 900);
}

// ---------- computer ----------
let botT;
// pausa prima della prossima mossa: il tempo di vedere cosa è appena successo
const passo = l => !l ? 1500 : l.burraco || l.poz ? 2400 : l.t === 'pile' ? 1700 : l.t === 'meld' ? 1500 : l.t === 'stock' ? 1200 : 1500;
function schedule() {
  clearTimeout(botT);
  if (D) return;
  if (!S || S.phase !== 'play' || !auto(S.players[S.turn])) return;
  let hum = S.players.map((p, i) => auto(p) ? -1 : i).filter(i => i >= 0);
  if (!hum.length) hum = S.players.map((p, i) => p.bot ? -1 : i).filter(i => i >= 0);
  const r = hum.indexOf(seat());
  if (r < 0) return;
  const v = S.v;
  botT = setTimeout(() => { if (S && S.v === v) commit(B.apply(S, S.turn, B.bot(S, S.turn))); }, passo(S.last) + r * 5000);
}

// ---------- torneo: calcoli in torneo.js, qui schermate e collegamento ----------
// T = iscrizioni e sorteggio (li scrive solo chi organizza), R = risultati (li manda chi è a quel tavolo), ioT = chi è collegato
let T = null, R = {}, mid = '', fuori = false, ioT = {}, visto = {}, mia = { coppia: -1, ts: 0 }, contoId = '', contoDa = 0, manoDa = 0, fineDa = 0, ultimoCiao = 0, rientro = false, creaT, festa = '';
const inT = () => code.length === 7; // i tornei hanno un codice di 7 lettere che comincia per T
const topS = () => inT() ? 'm/' + mid : 's', topE = () => inT() ? 'e/' + mid : 'e';
const FORMULE = [[0, '1 mano'], [-3, '3 mani'], [505, '505'], [1005, '1005'], [2005, '2005']];
const formula = t => t > 0 ? `ai ${t} punti` : t < 0 ? `in ${-t} mani` : 'a mano singola';
const ROBOT = ['Pina', 'Gino', 'Carla', 'Tina', 'Nando', 'Rosa', 'Ugo', 'Ada', 'Elio', 'Ines', 'Lello', 'Nella', 'Otello', 'Piera', 'Renzo', 'Silvia', 'Bruno', 'Wanda', 'Tullio', 'Mirella', 'Franco', 'Lidia', 'Sergio', 'Marisa', 'Dino', 'Olga', 'Pippo', 'Vera', 'Remo', 'Iole', 'Berto', 'Gilda'];
const salvaT = () => inT() && LS.set('torneo', { code, T, R, mia });
const capoT = () => T && T.host === me.id;
const calc = () => Torneo.calcola(T, R);
const miaCoppia = () => T?.coppie ? T.coppie.findIndex(c => c.some(p => p.id === me.id)) : -1;
const nomeC = k => k === null ? 'da decidere' : T.coppie[k].map(p => p.name).join(' e ');
const nomeR = k => k === null ? '<em>da decidere</em>' : T.coppie[k].map(p => (p.bot ? ROBO : '') + esc(p.name)).join(' e ');

function subT(c) {
  c.subscribe([base + 't', base + 'p/+', base + 'r/+', ...(mid ? [base + 'm/' + mid, base + 'e/' + mid] : [])], { qos: 1 });
}
// appena collegato ascolto, poi rimetto sul server quello che gli manca
function curaT(c, C) {
  c.vT = false; c.vR = new Set();
  setTimeout(() => {
    if (C !== code || !T) return;
    if (!c.vT) send('t', T, true);
    for (const r of Object.values(R)) if (r.fin && !c.vR.has(r.id)) send('r/' + r.id, r, true);
  }, 2600);
}
function ciaoT(left) {
  ultimoCiao = Date.now(); const k = miaCoppia(); if (!me.name || (mia.coppia < 0 && k < 0 && !left)) return;
  const d = { id: me.id, name: me.name, coppia: mia.coppia, ts: mia.ts, vivo: Date.now(), left: !!left };
  personaT(d, false); send('p/' + me.id, d, true);
}
function personaT(d, vecchio) {
  if (!d || typeof d.id !== 'string' || !d.vivo) return;
  visto[d.id] = d.left ? 1 : vecchio ? Math.min(d.vivo, Date.now()) : Date.now();
  const o = ioT[d.id]; if (o && o.vivo >= d.vivo) return;
  ioT[d.id] = d; draw();
}
function riceviT(d) {
  if (!d || !d.v || !d.opts) return;
  if (newer(d, T)) { T = d; salvaT(); if (T.phase === 'via' && mid && !calc().tutte.some(m => m.id === mid)) tavoloVia(); draw(); }
}
function commitT(f) { const n = JSON.parse(JSON.stringify(T)); f(n); n.v++; n.w = me.id; T = n; salvaT(); send('t', T, true); draw(); }
const peso = r => r.org ? 2 : r.fin ? 1 : 0;
function accettaR(r) {
  if (!r || typeof r.id !== 'string' || !Array.isArray(r.s) || !r.s.every(Number.isFinite)) return;
  const o = R[r.id]; if (o && (peso(o) > peso(r) || (peso(o) === peso(r) && o.v >= r.v))) return;
  R[r.id] = r; salvaT(); draw();
}
function mandaR(r) { accettaR(r); send('r/' + r.id, r, true); }

// posti: vale chi è arrivato prima, uguale per tutti anche se chi organizza ha il telefono spento
function iscritti() {
  const L = Array.from({ length: T.n }, () => []);
  Object.values(ioT).filter(p => !p.left && p.coppia >= 0 && p.coppia < T.n && !(T.out || []).includes(p.id + p.ts)).sort((a, b) => a.ts - b.ts || (a.id < b.id ? -1 : 1))
    .forEach(p => L[p.coppia].length < 2 && L[p.coppia].push({ id: p.id, name: String(p.name || 'Ospite').slice(0, 14), ts: p.ts }));
  return L;
}
function entraT(c, nuovo) {
  const o = LS.get('torneo', null), q = LS.get('stanza', null); // prima di tavoloVia, che svuota il tavolo salvato
  tavoloVia(); code = c; S = null; solo = false; T = null; R = {}; ioT = {}; visto = {}; mia = { coppia: -1, ts: 0 }; festa = ''; pick = null;
  history.replaceState(null, '', '#' + c);
  if (nuovo) { T = nuovo; salvaT(); } else if (o && o.code === c) { T = o.T; R = o.R || {}; mia = o.mia || mia; }
  if (T && q && q.code === c && q.mid && q.S && !R[q.mid]?.fin) { mid = q.mid; rientro = true; take(q.S); }
  if (mia.coppia >= 0) ioT[me.id] = { id: me.id, name: me.name, coppia: mia.coppia, ts: mia.ts, vivo: 1 };
  connect(); draw(); scrollTo(0, 0);
}
function tavoloVia() {
  mid = ''; S = null; fuori = false; contoId = ''; manoDa = fineDa = 0; rientro = false; sel.clear(); hideResult = false; chatLog = []; modal = ''; clearTimeout(creaT); clearTimeout(botT); LS.set('stanza', null);
}
function siediti(id) {
  const C = calc(), m = C.tutte.find(x => x.id === id), k = miaCoppia(); if (!m || m.fin || (m.a !== k && m.b !== k)) return;
  tavoloVia(); mid = id; rientro = true;
  net.forEach(c => c.connected && c.subscribe([base + 'm/' + id, base + 'e/' + id], { qos: 1 }));
  const vivi = giocatoriDi(m).filter(p => !p.bot && !p.auto), r = Math.max(0, vivi.findIndex(p => p.id === me.id));
  const crea = () => { if (mid !== id || S) return; if (!online()) { creaT = setTimeout(crea, 2000); return; } commit(nuovaT(m)); };
  creaT = setTimeout(crea, 1800 + r * 3500); draw();
}
const presente = id => id === me.id || !visto[id] || Date.now() - visto[id] < 100000;
const giocatoriDi = m => [0, 1].flatMap(i => [m.a, m.b].map(k => T.coppie[k][i])).map(p => ({ id: p.id, name: p.name, coins: 0, ...(p.bot ? { bot: true } : presente(p.id) ? {} : { auto: true }) }));
const nuovaT = m => B.newMatch({ v: 0, host: me.id, opts: { target: m.target, stake: 0, time: T.opts.time }, players: giocatoriDi(m) });
// dal tavolo parte un riassunto a ogni mano: serve al tabellone di tutti
function daTavolo(n, old) {
  if (n.phase === 'play' && old && old.phase === 'play' && old.handNo === n.handNo) return;
  const fin = n.phase === 'matchEnd';
  if (fin || n.w === me.id) mandaR({ id: mid, s: n.scores, h: n.handNo, w: n.winner ?? null, fin, v: n.v });
}
function battitoT() {
  if (!inT() || !T) return;
  const ora = Date.now(); if (ora - ultimoCiao > 30000) ciaoT();
  if (T.phase !== 'via' || document.hidden) return;
  if (mid) {
    if (R[mid]?.org && S && S.phase !== 'matchEnd') { tavoloVia(); return draw(); }
    if (S?.phase === 'handEnd') {
      manoDa ||= ora; const h = S.players.filter(p => !auto(p)), r = Math.max(0, h.findIndex(p => p.id === me.id));
      if (ora - manoDa > 15000 + r * 3000 && online()) commit(B.deal(S));
    } else manoDa = 0;
    if (S?.phase === 'matchEnd') { fineDa ||= ora; if (ora - fineDa > 30000) { tavoloVia(); draw(); } }
    return;
  }
  const k = miaCoppia(); if (k < 0) return;
  const q = Torneo.prossima(calc(), k); if (!q || !q.pronta) { contoId = ''; return; }
  if (contoId !== q.m.id) { contoId = q.m.id; contoDa = ora; if (navigator.vibrate) navigator.vibrate([120, 80, 120]); }
  const l = Math.ceil(15 - (ora - contoDa) / 1000); const e = $('conto'); if (e) e.textContent = l > 0 ? `Si parte tra ${l}` : 'Si parte!';
  if (l <= 0) siediti(q.m.id);
}
setInterval(battitoT, 500);
document.addEventListener('visibilitychange', () => { if (!document.hidden && inT()) { contoDa = Math.max(contoDa, Date.now() - 9000); ciaoT(); } });

// chi organizza può sbloccare un tavolo: i computer finiscono la partita da dov'era
async function risolvi(id) {
  const m = calc().tutte.find(x => x.id === id); if (!m || m.fin || m.a === null || m.b === null) return;
  const C = code; guarda = { id, S: mid === id ? S : null };
  net.forEach(c => c.connected && c.subscribe(base + 'm/' + id, { qos: 1 }));
  await new Promise(r => setTimeout(r, 2000)); if (C !== code) return;
  const st = Torneo.finisci(guarda.S ? JSON.parse(JSON.stringify(guarda.S)) : nuovaT(m), () => crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296);
  guarda = null; st.v = (st.v || 0) + 500; st.w = me.id;
  send('m/' + id, st, true); if (mid === id) take(st);
  mandaR({ id, s: st.scores, h: st.handNo, w: st.winner ?? (st.scores[0] >= st.scores[1] ? 0 : 1), fin: true, v: st.v });
}
let guarda = null;

const AT = {
  torneo() { if (readName()) entraT('T' + rid(6), { v: 1, w: me.id, host: me.id, phase: 'iscr', n: 4, out: [], opts: { gir: 0, fin: 505, terzo: true, time: tempoScelto() } }); },
  tn(x) { commitT(n => n.n = +x); }, tgir(x) { commitT(n => n.opts.gir = +x); }, tfin(x) { commitT(n => n.opts.fin = +x); }, tterzo(x) { commitT(n => n.opts.terzo = !!+x); },
  posto(k) { if (!readName()) return; mia = { coppia: +k, ts: Date.now() }; salvaT(); ciaoT(); draw(); },
  alzati() { mia = { coppia: -1, ts: 0 }; salvaT(); ciaoT(true); draw(); },
  togliT(x) { commitT(n => n.out = [...(n.out || []), x]); },
  viaT() {
    let r = 0; const c = iscritti().map((l, k) => [0, 1].map(i => l[i] ? { id: l[i].id, name: l[i].name } : { id: `robot${k}${i}`, name: ROBOT[r++ % ROBOT.length], bot: true }));
    const g = c.map((_, k) => k), u = new Uint32Array(g.length); crypto.getRandomValues(u); g.sort((a, b) => u[a] - u[b]);
    commitT(n => { n.coppie = c; n.gironi = Array.from({ length: c.length / 4 }, (_, i) => g.slice(i * 4, i * 4 + 4)); n.seme = code + rid(4); n.phase = 'via'; });
    scrollTo(0, 0);
  },
  vaiT(id) { siediti(id); }, tabellone() { modal = ''; if (S && S.phase === 'matchEnd') tavoloVia(); else fuori = true; draw(); scrollTo(0, 0); }, rientra() { fuori = false; draw(); },
  partita(id) { if (capoT()) { modal = 'partita:' + id; drawModal(); } },
  risolviT(id) { modal = ''; drawModal(); risolvi(id); },
  tavolino(x) { const [id, w] = x.split('/'); modal = ''; mandaR({ id, s: [0, 0], h: 0, w: +w, fin: true, org: true, v: Date.now() }); drawModal(); },
  sonoT(x) { const [k, i] = x.split('/'); const p = T.coppie[+k][+i]; if (!me.vero) me.vero = me.id; me.id = p.id; me.name = p.name; saveMe(); mia = { coppia: +k, ts: Date.now() }; salvaT(); ciaoT(); draw(); },
  chiediEsci() { modal = 'esci'; drawModal(); }
};

const rigaP = m => {
  const cl = (k, x) => `<span class="${m.fin ? (m.vince === k ? 'vin' : 'per') : ''}">${nomeR(k)}</span><b>${m.s ? m.tav ? (x === (m.vince === m.a ? 0 : 1) ? 'V' : '') : m.s[x] : ''}</b>`;
  const mio = [m.a, m.b].includes(miaCoppia()) && miaCoppia() >= 0, st = m.fin ? m.tav ? 'a tavolino' : 'finita' : m.live ? `in corso, mano ${m.h}` : m.a !== null && m.b !== null ? 'da giocare' : '';
  const T2 = capoT() && !m.fin && m.a !== null && m.b !== null ? 'button' : 'div';
  return `<${T2} class="pt ${mio ? 'mia' : ''} ${m.live ? 'live' : ''}" ${T2 === 'button' ? `data-a="partita:${m.id}"` : ''}>${cl(m.a, 0)}${cl(m.b, 1)}<small>${st}</small></${T2}>`;
};
function mioStato(C) {
  const k = miaCoppia(); if (k < 0) return '';
  if (mid && fuori) return `<div class="gold"><h2>La tua partita è in corso</h2><button class="btn mag wide" data-a="rientra">Torna al tavolo</button></div>`;
  const q = Torneo.prossima(C, k), pos = C.podio ? C.podio.indexOf(k) : -1;
  if (q) {
    const av2 = q.m.a === k ? q.m.b : q.m.a;
    return q.pronta ? `<div class="gold"><p class="note">${esc(q.m.nome)}, ${formula(q.m.target)}</p><h2>Tocca a voi!</h2><p class="note">Contro ${nomeR(av2)}</p><button class="btn mag wide" data-a="vaiT:${q.m.id}">Vai al tavolo</button><p class="note" id="conto">Si parte tra poco</p></div>`
      : `<div class="gold"><h2>In attesa</h2><p class="note">${esc(q.m.nome)}${av2 !== null ? ' contro ' + nomeR(av2) : ''}. Si parte appena finiscono gli altri tavoli: tieni aperta la pagina.</p></div>`;
  }
  if (pos === 0) return '';
  if (pos > 0) return `<div class="gold"><h2>${pos === 1 ? 'Secondi!' : 'Terzi!'}</h2><p class="note">Bel torneo, ${nomeR(k)}.</p></div>`;
  const elim = C.chiusi && !C.finito ? 'Il vostro torneo finisce qui, ma potete seguire gli altri.' : C.chiusi ? 'Grazie per aver giocato!' : 'Partite del girone finite: ora si aspettano gli altri tavoli.';
  return `<div class="gold"><h2>${C.chiusi ? 'Alla prossima' : 'In attesa'}</h2><p class="note">${elim}</p></div>`;
}
function paginaT() {
  const testa = `<div class="gold"><p class="note">Torneo</p><div class="big">${code}</div><div class="row"><button class="btn mag" data-a="share">Invita</button><button class="btn blue" data-a="copy">Copia link</button></div><p class="note" id="toast" role="status"></p></div>`;
  const esci = `${TEMA.piede()}<button class="btn blue wide" data-a="chiediEsci">Esci dal torneo</button>`;
  if (!T) return hero() + `<div class="gold"><p class="note">Torneo</p><div class="big">${code}</div><p class="note">${Date.now() - waited > 9000 && online() ? 'Non trovo questo torneo. Controlla il codice o chiedi a chi l’ha creato di riaprire il link.' : 'Cerco il torneo…'}</p><button class="btn blue wide" data-a="leave">Torna all’inizio</button></div>`;
  if (mid && !S) return testa + `<div class="gold"><h2>Preparo il tavolo…</h2><p class="note">Un attimo e si danno le carte.</p></div>`;
  if (T.phase === 'iscr') {
    const H = capoT(), L = iscritti(), o = T.opts, io = L.findIndex(l => l.some(p => p.id === me.id)), pieni = L.flat().length;
    const slot = (k, i) => { const p = L[k][i];
      return p ? `<div class="seat">${av(p, k)}<span>${esc(p.name)}<small>${p.id === me.id ? 'tu' : p.id === T.host ? 'organizza' : ''}</small></span>${p.id === me.id ? '<button class="ics" data-a="alzati" aria-label="Lascia il posto">×</button>' : H ? `<button class="ics" data-a="togliT:${esc(p.id + p.ts)}" aria-label="Togli ${esc(p.name)}">×</button>` : ''}</div>`
        : `<button class="seat free" data-a="posto:${k}">${io === k ? 'Aspetta il compagno' : 'Siediti'}</button>`; };
    return testa + `${me.name ? '' : `<div class="gold">${nameBox()}</div>`}
      <div class="box"><p class="note">${io >= 0 ? 'Sei iscritto. Il compagno deve sedersi accanto a te, nella stessa coppia.' : mia.coppia >= 0 ? 'Quel posto è già preso: scegline un altro.' : 'Scegli un posto: chi si siede accanto a te è il tuo compagno per tutto il torneo.'}</p>
      <div class="iscr">${L.map((_, k) => `<div class="team"><span>Coppia ${k + 1}</span>${slot(k, 0)}${slot(k, 1)}</div>`).join('')}</div></div>
      <div class="box"><div class="f">Coppie${seg('tn', [[4, '4'], [8, '8'], [12, '12'], [16, '16']], T.n, !H)}</div>
      <div class="f">Partite del girone${seg('tgir', FORMULE, o.gir, !H)}</div><div class="f">Partite finali${seg('tfin', FORMULE, o.fin, !H)}</div>
      <div class="f">Finale per il 3° posto${seg('tterzo', [[1, 'Sì'], [0, 'No']], o.terzo ? 1 : 0, !H)}</div><div class="fisso"><span>Tempo per turno</span><b>${dire(o.time)}</b></div>
      <p class="note">${T.n === 4 ? 'Girone unico: tre partite a testa, poi semifinali secche (1ª contro 4ª, 2ª contro 3ª) e finale.' : `${T.n / 4} gironi da 4, tre partite a testa. Poi ${T.n === 16 ? 'quarti, semifinali' : 'semifinali'} e finale con ${T.n === 12 ? 'le tre prime e la migliore seconda' : 'le prime due di ogni girone'}.`}</p></div>
      ${H ? `<button class="btn wide" data-a="viaT">Sorteggia e inizia</button><p class="note">${T.n * 2 - pieni ? `${T.n * 2 - pieni === 1 ? 'Il posto vuoto va' : `I ${T.n * 2 - pieni} posti vuoti vanno`} al computer.` : 'Siete tutti!'}</p>` : '<p class="note">Appena ci siete tutti, chi organizza dà il via.</p>'}${esci}`;
  }
  const C = calc(), k = miaCoppia();
  const tab = G => `<div class="box"><h3>${G.nome}</h3><table class="tab"><thead><tr><th>Coppia</th><th>Vinte</th><th>Diff.</th></tr></thead><tbody>${G.tab.map((r, i) => `<tr class="${r.k === k ? 'mia' : ''} ${G.finito && (C.gironi.length === 1 || i < (C.gironi.length === 3 ? 1 : 2)) ? 'passa' : ''}"><td>${i + 1}. ${nomeR(r.k)}</td><td>${r.v}<small>/${r.g}</small></td><td>${r.d > 0 ? '+' : ''}${r.d}</td></tr>`).join('')}</tbody></table>
    ${[0, 1, 2].map(r => `<p class="turno">Turno ${r + 1}</p>${G.partite.slice(r * 2, r * 2 + 2).map(rigaP).join('')}`).join('')}</div>`;
  const pod = C.podio ? `<div class="gold podio"><p class="note">Campioni del torneo</p><h2>${nomeR(C.podio[0])}</h2><p class="note">2° ${nomeR(C.podio[1])}${C.podio[2] !== undefined ? `<br>3° ${nomeR(C.podio[2])}` : ''}</p></div>` : '';
  const altri = k < 0 ? `<details class="box"><summary>Giocavi da un altro telefono o browser?</summary><p class="note">Riprendi il tuo posto:</p><div class="seats">${T.coppie.flatMap((c, x) => c.map((p, i) => p.bot ? '' : `<button class="btn blue" style="font-size:16px" data-a="sonoT:${x}/${i}">${esc(p.name)}</button>`)).join('')}</div></details>` : '';
  const finali = `<div class="fase">${C.fasi.map(f => `<div class="box"><h3>${f.nome}</h3>${f.partite.map(m => (f.nome === 'Finali' ? `<p class="turno">${m.nome}</p>` : '') + rigaP(m)).join('')}</div>`).join('')}</div>`, gironi = `<div class="fase">${C.gironi.map(tab).join('')}</div>`;
  return pod + mioStato(C) + `${C.chiusi ? finali + gironi : gironi + finali}
    ${capoT() && !C.finito ? '<p class="note">Organizzi tu: tocca una partita per sbloccarla se un tavolo si ferma.</p>' : ''}${altri}${testa}${esci}`;
}
function festeggia() {
  if (!inT() || T?.phase !== 'via') return; const C = calc(); if (!C.podio || festa === code || (mid && !fuori)) return; festa = code;
  const e = $('burr'); e.hidden = false; e.innerHTML = `<span>Campioni!<small>${nomeR(C.podio[0])}</small></span>`; clearTimeout(fT); fT = setTimeout(() => e.hidden = true, 2400);
}

// ---------- azioni ----------
function fail(m) { err = m; draw(); clearTimeout(errT); errT = setTimeout(() => { err = ''; draw(); }, 3200); }
function move(m) {
  try { const n = B.apply(S, seat(), m); sel.clear(); commit(n); } catch (e) { fail(e.message); }
}
const BOTS = ['Pina', 'Gino', 'Carla'];
const addBot = (n, i) => { n.players[i] = { id: 'bot' + i + rid(4), name: BOTS.find(b => !n.players.some(p => p && p.name === b)), coins: B.REFILL, bot: true }; };
const lobby = N => ({ v: 0, phase: 'lobby', host: me.id, opts: { target: 1005, stake: 100, time: tempoScelto() }, players: [{ id: me.id, name: me.name, coins: me.coins }, ...Array(N - 1).fill(null)] });
function readName() {
  const e = $('nameIn'); if (e) me.name = e.value.trim().slice(0, 14);
  if (!me.name) { if (e) { e.focus(); e.placeholder = 'Prima scrivi il tuo nome'; } return false; }
  saveMe(); return true;
}
const codiceOk = c => /^T?[A-HJKMNP-Z2-9]{6}$/.test(c), vai = c => c.length === 7 ? entraT(c) : enter(c);
function enter(c, st) {
  mid = ''; fuori = false; T = null;
  code = c; S = null; solo = false; sel.clear(); hideResult = false;
  history.replaceState(null, '', '#' + c);
  const o = LS.get('stanza', null);
  if (st) commit(st); else if (o && o.code === c && o.S) take(o.S);
  connect(); draw(); scrollTo(0, 0); $('menu').scrollTop = 0;
}
function exit(tell) {
  demoStop();
  if (tell && !solo) { if (S && S.phase === 'play' && seat() >= 0) edit(n => n.players[seat()].auto = true); hello(true); }
  const old = net; net = []; setTimeout(() => old.forEach(c => c.end()), 400);
  if (inT()) { LS.set('torneo', null); tavoloVia(); T = null; R = {}; mia = { coppia: -1, ts: 0 }; if (me.vero) { me.id = me.vero; delete me.vero; saveMe(); } }
  code = ''; S = null; solo = false; key = null; pick = null; clearTimeout(botT); $('modal').innerHTML = ''; modal = '';
  chatLog = []; LS.set('stanza', null); history.replaceState(null, '', location.pathname); netState(); draw();
}
// window.TRASLOCO c'è solo sul vecchio indirizzo: gli inviti portano già a quello nuovo
const linkOf = () => (window.TRASLOCO ? TRASLOCO.a : location.origin + location.pathname) + '#' + code;
const avviso = () => { if (!window.TRASLOCO) return '';
  const q = TRASLOCO.quando, giu = Date.now() >= q, oggi = new Date(q).toDateString() === new Date().toDateString(), ora = new Date(q).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  return `<p class="avviso" style="margin:0"><b>Il burraco cambia casa.</b> ${giu ? 'Questo link è spento' : `Questo link si spegne ${oggi ? 'oggi' : 'il ' + new Date(q).toLocaleDateString('it-IT', { day: 'numeric', month: 'long' })} alle ${ora}`}: da ora usa quello nuovo. Nome e monete restano i tuoi.<br><a href="${TRASLOCO.a}${code ? '#' + code : ''}">Vai al nuovo link</a></p>`; };
async function share() {
  const text = inT() ? `Torneo di burraco! Iscriviti con il tuo compagno, codice ${code}:` : `Giochiamo a burraco? Entra nella stanza ${code}:`;
  try { if (navigator.share) { await navigator.share({ title: TEMA.nome, text, url: linkOf() }); return; } } catch (e) { if (e.name === 'AbortError') return; }
  copy();
}
async function copy() { try { await navigator.clipboard.writeText(linkOf()); toast('Link copiato'); } catch { toast(linkOf()); } }
function toast(t) { const e = $('toast'); if (e) e.textContent = t; }

let modal = '';
const edit = f => { const n = JSON.parse(JSON.stringify(S)); f(n); commit(n); };
const A = {
  create() { if (readName()) enter(rid(6), lobby(2)); },
  join() { const c = $('codeIn').value.trim().toUpperCase(); if (!readName()) return; if (!codiceOk(c)) { $('codeIn').focus(); return toast('Il codice ha 6 caratteri, 7 per i tornei'); } vai(c); },
  come() { if (readName()) { hello(); draw(); } },
  solo(n) { if (!readName()) return; solo = true; code = ''; S = null; const st = lobby(+n); st.opts = { target: 505, stake: 50, time: tempoScelto() }; for (let i = 1; i < +n; i++) addBot(st, i); commit(B.newMatch(st)); },
  n(x) { const N = +x; if (N === S.players.length) return; edit(n => { if (N === 4) n.players.push(null, null); else { const p = n.players.filter(Boolean).filter(p => !p.bot).sort((a, b) => (b.id === n.host) - (a.id === n.host)).slice(0, 2); n.players = [p[0] || null, p[1] || null]; } }); },
  target(x) { edit(n => n.opts.target = +x); }, stake(x) { edit(n => n.opts.stake = +x); }, tempo(x) { LS.set('tempo-fisso', +x); if (isHost() && S.phase === 'lobby') edit(n => { n.opts.time = +x; }); drawModal(); },
  seat(x) {
    const i = +x; if (!isHost()) return;
    if (pick === null) { if (S.players[i]) { pick = i; draw(); } else edit(n => addBot(n, i)); return; }
    const j = pick; pick = null; if (i === j) return draw();
    edit(n => { [n.players[i], n.players[j]] = [n.players[j], n.players[i]]; });
  },
  kick() { const j = pick; pick = null; edit(n => { const p = n.players[j]; if (!p.bot) n.out = [...(n.out || []), p.id]; n.players[j] = null; }); },
  start() { pick = null; commit(B.newMatch(S)); },
  share, copy, leave() { exit(true); },
  stock() { if (S.turn === seat()) move({ t: 'stock' }); },
  pile() {
    if (S.turn !== seat()) return;
    if (!S.drawn) return move({ t: 'pile' });
    if (sel.size === 1) A.discard(); else fail('Scegli una carta da scartare');
  },
  discard() { if (sel.size === 1) move({ t: 'discard', card: [...sel][0] }); },
  meld() { move({ t: 'meld', cards: [...sel] }); },
  to(id) { if (sel.size && S.turn === seat() && S.phase === 'play') move({ t: 'meld', cards: [...sel], to: +id }); else A.look(id); },
  look(id) { modal = 'look:' + id; drawModal(); },
  card(x) { const c = +x; sel.has(c) ? sel.delete(c) : sel.add(c); err = ''; draw(); },
  sort() { sort = sort === 'seme' ? 'numero' : 'seme'; LS.set('ordine', sort); draw(); },
  next() { commit(B.deal(S)); },
  again() { commit(B.newMatch(S)); },
  toLobby() { edit(n => { n.phase = 'lobby'; n.host = me.id; delete n.starter; n.players = n.players.map(p => p && { ...p, auto: false }); }); },
  see() { hideResult = !hideResult; draw(); },
  menu() { modal = 'menu'; drawModal(); }, chat() { modal = 'chat'; drawModal(); }, rules() { modal = 'rules'; drawModal(); }, close() { modal = ''; drawModal(); },
  say(i) { modal = ''; drawModal(); const d = { id: me.id, m: PHR[+i], n: rid(5) }; bubble(d); send(topE(), d); },
  write() { const e = $('chatIn'), m = e.value.trim().slice(0, 120); if (!m) return e.focus(); e.value = ''; const d = { id: me.id, m, n: rid(5) }; bubble(d); send(topE(), d); },
  sub() { edit(n => n.players[n.turn].auto = true); },
  back() { edit(n => n.players[seat()].auto = false); },
  ...AT, ...TEMA.azioni,
  demo() { demoStart(); }, dPausa() { D.pausa = !D.pausa; D.salta = false; demoDraw(); }, dAvanti() { D.pausa = false; D.salta = true; demoDraw(); }, dEsci() { exit(false); },
  iam(x) { if (!readName()) return; edit(n => { const p = n.players[+x]; if (n.host === p.id) n.host = me.id; n.players[+x] = { id: me.id, name: me.name, coins: p.coins }; }); }
};
document.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (b && !b.disabled) { const [a, x] = b.dataset.a.split(':'); A[a](x); } });

// ---------- demo: una partita finta che si gioca da sola, con le vere regole ----------
const dWait = async ms => {
  const d = D; let t = 0;
  do { await new Promise(r => setTimeout(r, d.salta ? 0 : 50)); if (D !== d) throw 'stop'; if (d.pausa) turnAt += 50; else t += 50; } while (t < ms && !d.salta);
};
// mostra il dito su un pulsante e lo preme davvero
async function dTap(act) {
  const [n, x] = act.split(':'), el = document.querySelector(`[data-a="${act}"]`), dot = $('dito');
  if (!el) throw Error('demo: manca ' + act);
  if (S && S.phase === 'lobby') { el.scrollIntoView({ block: 'center' }); }
  const q = el.getBoundingClientRect(), max = innerHeight - $('demoBox').offsetHeight - 30;
  Object.assign(dot.style, { opacity: 1, left: q.left + Math.min(q.width / 2, 40 + q.width / 4) + 'px', top: Math.min(q.top + Math.min(q.height / 2, 60), max) + 'px' });
  await dWait(520); dot.classList.add('giu'); await dWait(160); A[n](x); await dWait(180); dot.classList.remove('giu'); await dWait(260);
}
const dHide = () => { $('dito').style.opacity = 0; };
const dc = (s, r, d = 0) => d * 54 + s * 13 + r - 1; // 0 picche 1 cuori 2 quadri 3 fiori
const NOMI = ['', 'Giulia', 'Paolo', 'Anna'];
function dScena(o) {
  const n = JSON.parse(JSON.stringify(S)), M = o.melds || [[], []];
  const used = new Set([...o.hands.flat(), ...(o.pile || []), ...(o.top || []), ...M.flat(2)]);
  const rest = [...Array(108).keys()].filter(c => !used.has(c)); let k = 7; // sempre uguale, per far vedere sempre la stessa partita
  for (let i = rest.length - 1; i > 0; i--) { k = (k * 1103 + 377) % 9973; const j = k % (i + 1); [rest[i], rest[j]] = [rest[j], rest[i]]; }
  let id = 1;
  n.melds = M.map(t => t.map(c => ({ id: id++, cards: B.arrange(c).order }))); n.mid = id;
  n.hands = o.hands.map((h, i) => [...h, ...rest.splice(0, Math.max(0, o.len[i] - h.length))]);
  n.pozTaken = o.poz || [false, false]; n.poz = n.pozTaken.map(p => p ? [] : rest.splice(0, 11));
  n.pile = o.pile || []; n.stock = [...rest, ...(o.top || [])]; if (o.stock) n.stock = n.stock.slice(-o.stock);
  Object.assign(n, { phase: 'play', turn: 0, drawn: !!o.drawn, only: null, last: { t: 'deal' }, result: null, scores: o.scores || [0, 0], match: 'demo', handNo: 1, tn: (n.tn || 0) + 1 });
  sel.clear(); modal = ''; commit(n);
}
const dMove = m => commit(B.apply(S, S.turn, m));
const run = (s, a, b, d = 0) => Array.from({ length: b - a + 1 }, (_, i) => dc(s, a + i, d));
const dMeld = c => S.melds[0].find(m => m.cards.includes(c)).id;
const PASSI = [
  ['La stanza', 'Crei una stanza e mandi il link. Gli amici lo aprono e si siedono, senza registrarsi.', async () => {
    code = 'NEGR2N'; const l = lobby(4); l.players[0].name = me.name || 'Marta'; l.players[0].coins = 1000; l.opts.time = TEMPO; commit(l); scrollTo(0, 0); await dWait(1500);
    for (const i of [1, 2, 3]) { edit(n => { n.players[i] = { id: 'demo' + i, name: NOMI[i], coins: 1000 }; }); await dWait(700); }
  }],
  ['Le regole del tavolo', 'Scegli quanti siete, i punti e la puntata. Il tempo per turno è uguale per tutti.', async () => { await dTap('target:505'); await dTap('stake:50'); await dTap('start'); dHide();
    dScena({ len: [11, 11, 11, 11], hands: [[dc(1, 4), dc(1, 5), dc(1, 6), dc(0, 9), dc(2, 9), dc(3, 13), dc(0, 12), dc(0, 13), dc(2, 3), dc(3, 5), dc(2, 11)], [dc(0, 13, 1), dc(2, 13)], [], []], pile: [dc(2, 6)], top: [dc(1, 7)] }); }],
  ['Pesca e cala', 'Peschi dal mazzo, scegli le carte e cali. Il gioco controlla che la combinazione sia valida.', async () => {
    await dTap('stock'); for (const r of [4, 5, 6, 7]) await dTap('card:' + dc(1, r)); await dTap('meld'); }],
  ['Lo scarto', 'Per finire il turno scarti una carta.', async () => { await dTap('card:' + dc(3, 13)); await dTap('discard'); dHide(); }],
  ['Gli avversari', 'Giulia prende tutti gli scarti e cala tre re. Ogni mossa si vede subito su tutti i telefoni.', async () => {
    dMove({ t: 'pile' }); await dWait(1500); dMove({ t: 'meld', cards: [dc(0, 13, 1), dc(2, 13), dc(3, 13)] }); await dWait(1500); dMove({ t: 'discard', card: dc(2, 6) }); }],
  ['La chat', 'Durante la partita ci si scrive, a mano o con le frasi pronte.', async () => {
    bubble({ id: 'demo2', m: 'Bella mossa!', n: rid(5) }); await dWait(1600); await dTap('chat'); await dWait(900); await dTap('say:1'); dHide(); await dWait(600); }],
  ['Il tempo', 'Paolo si è distratto: se il tempo scade, il gioco pesca e scarta per lui.', async () => {
    turnAt = Date.now() - S.opts.time * 1000 + 5000; await dWait(5000); commit(B.timeout(S, S.turn)); }],
  ['Se qualcuno sparisce', 'Alla seconda volta, o se esce, gioca il computer. Quando torna, riprende il suo posto.', async () => {
    edit(n => { n.players[2].auto = true; }); await dWait(2600); edit(n => { n.players[2].auto = false; }); }],
  ['Burraco!', 'Qualche giro dopo: con sette carte è burraco. Pulito, semipulito e sporco hanno colori diversi.', async () => {
    dScena({ drawn: true, scores: [380, 295], len: [4, 6, 5, 8], hands: [[dc(1, 9), dc(0, 11), dc(0, 12), dc(0, 13)], [], [], []], pile: [dc(3, 4), dc(2, 10), dc(0, 5)], stock: 38,
      melds: [[run(1, 3, 8), [dc(0, 8), dc(2, 8), dc(3, 8)]], [[...run(3, 9, 13), dc(3, 8, 1), 52], [dc(0, 6), dc(2, 6), dc(1, 6, 1)]]] });
    await dWait(1500); await dTap('card:' + dc(1, 9)); await dTap('to:' + dMeld(dc(1, 5))); dHide(); await dWait(1700); }],
  ['Guardare meglio', 'Tocchi un gioco, tuo o loro, e lo vedi in grande con i suoi punti.', async () => { await dTap('to:' + dMeld(dc(1, 5))); dHide(); await dWait(2600); modal = ''; drawModal(); }],
  ['Il pozzetto', 'Finite le carte, prendi il pozzetto da undici e continui a giocare.', async () => {
    for (const r of [11, 12, 13]) await dTap('card:' + dc(0, r)); await dTap('meld'); dHide(); await dWait(900); }],
  ...(TEMA.azioni.stile ? [['Due stili', 'La grafica cambia con un tocco, anche a partita iniziata.', async () => {
    const s = +window.stile; A.stile(3 - s); await dWait(3000); A.stile(s); }]] : []),
  ['La chiusura', 'Pozzetto preso e almeno un burraco: attacchi, scarti l’ultima carta e chiudi.', async () => {
    dScena({ drawn: true, scores: [380, 295], len: [2, 4, 3, 5], hands: [[dc(1, 10), dc(3, 5)], [], [], []], pile: [dc(3, 4)], stock: 16, poz: [true, true],
      melds: [[run(1, 3, 9), [dc(0, 8), dc(2, 8), dc(3, 8)], run(0, 11, 13)], [[...run(3, 9, 13), dc(3, 8, 1), 52], [dc(0, 6), dc(2, 6), dc(1, 6, 1)]]] });
    await dWait(1000); await dTap('card:' + dc(1, 10)); await dTap('to:' + dMeld(dc(1, 5))); await dTap('card:' + dc(3, 5)); await dTap('discard'); dHide(); }],
  ['I punti', 'Il conto è automatico: carte, burrachi, chiusura e monete vinte. E si può chiedere la rivincita.', async () => { await dWait(1500); }]
];
function demoDraw() {
  const e = $('demo'); if (!e || !D) return;
  const p = PASSI[D.i], h = D.fine
    ? '<p><b>Fine della demo</b><br>Ora tocca a voi.</p><div class="dr"><button class="btn blue" data-a="demo">Rivedi</button><button class="btn mag" data-a="dEsci">Gioca</button></div>'
    : `<p><b>${p[0]}</b><br>${p[1]}</p><div class="dr"><small>${D.i + 1} di ${PASSI.length}</small><button class="btn blue" data-a="dEsci">Esci</button><button class="btn blue" data-a="dPausa">${D.pausa ? 'Riprendi' : 'Pausa'}</button><button class="btn" data-a="dAvanti">Avanti</button></div>`;
  $('demoBox').innerHTML = h;
}
async function demoStart() {
  demoStop(); exit(false); solo = true; people = {}; chatLog = [];
  const d = D = { i: 0, pausa: false, salta: false, fine: false };
  document.documentElement.classList.add('conDemo');
  const e = document.createElement('div'); e.id = 'demo'; e.innerHTML = '<div id="dito"></div><div id="demoBox" class="gold" role="status"></div>'; document.body.append(e);
  try {
    for (; d.i < PASSI.length; d.i++) { d.salta = false; demoDraw(); await dWait(800); await PASSI[d.i][2](); await dWait(1800); }
    d.i--; d.fine = true; d.pausa = false; demoDraw();
  } catch (x) { if (x !== 'stop') { console.error(x); if (D === d) exit(false); } }
}
function demoStop() { D = null; $('demo')?.remove(); document.documentElement.classList.remove('conDemo'); }

// ---------- disegno ----------
const RK = ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'], SN = ['picche', 'cuori', 'quadri', 'fiori', ''];
const BN = { 200: 'pulito', 150: 'semipulito', 100: 'sporco' };
const nameC = c => B.isJ(c) ? 'Jolly' : `${RK[B.rank(c)]} di ${SN[B.suit(c)]}`;
const sv = (s, k) => `<svg class="${k}" viewBox="0 0 32 32" aria-hidden="true"><use href="#s${s}"/></svg>`;
function card(c, cls = '', act = '') {
  const s = B.suit(c), j = B.isJ(c), T = act ? 'button' : 'div';
  return `<${T} class="c ${j ? 'j' : s === 1 || s === 2 ? 'r' : ''} ${cls}" ${act ? `data-a="${act}" aria-pressed="${sel.has(c)}"` : ''} aria-label="${nameC(c)}">${j ? sv(4, 'k') : `<b>${RK[B.rank(c)]}</b>${sv(s, 's')}`}${sv(s, 'p')}</${T}>`;
}
const ROBO = '<svg class="robo" viewBox="0 0 24 24" role="img" aria-label="Computer:"><path d="M12 1.500a1.800 1.800 0 0 1 1 3.300V7h4.500A3.500 3.500 0 0 1 21 10.500v7a3.500 3.500 0 0 1-3.500 3.500h-11A3.500 3.500 0 0 1 3 17.500v-7A3.500 3.500 0 0 1 6.500 7H11V4.800a1.800 1.800 0 0 1 1-3.300zM8.500 11a1.900 1.900 0 1 0 0 3.800 1.900 1.900 0 0 0 0-3.800zm7 0a1.900 1.900 0 1 0 0 3.800 1.900 1.900 0 0 0 0-3.800zM8.500 17v1.500h7V17zM0 12h2v5H0zM22 12h2v5h-2z"/></svg>';
const COL = TEMA.colori;
const av = (p, i) => `<span class="av" style="background:${COL[i % 4]}">${esc((p.name || '?')[0].toUpperCase())}</span>`;
const seg = (a, opts, cur, dis) => `<div class="seg">${opts.map(([v, t]) => `<button data-a="${a}:${v}" class="${v === cur ? 'on' : ''}" ${dis ? 'disabled' : ''}>${t}</button>`).join('')}</div>`;
const hero = () => TEMA.testata ? TEMA.testata() : `<div class="hero">${[39, 13, 0, 26, 52].map((c, i) => { const k = [12, 12, 0, 6, 52][i], x = k === 52 ? 52 : [3, 1, 0, 2][i] * 13 + k; return card(x).replace('class="c', `style="transform:rotate(${(i - 2) * 15}deg)" class="c`); }).join('')}<div class="rib"><h1>Burraco</h1></div></div>`;
const nameBox = () => `<label>Il tuo nome<input id="nameIn" maxlength="14" autocomplete="off" value="${esc(me.name)}" placeholder="Come ti chiami?"></label>`;

let lastMenu = '';
function drawMenu() {
  let h;
  $('menuIn').className = inT() && T?.phase === 'via' ? 'largo' : '';
  if (inT()) h = paginaT();
  else if (!code) {
    h = hero() + `<div class="gold">${nameBox()}<div class="coin T" style="font-size:22px;justify-content:center">${me.coins.toLocaleString('it-IT')}</div>
      <button class="btn mag wide" data-a="create">Crea una stanza</button><button class="btn blue wide" data-a="torneo">Organizza un torneo</button>
      <div class="row"><input id="codeIn" maxlength="7" autocomplete="off" autocapitalize="characters" placeholder="Codice" aria-label="Codice stanza"><button class="btn" data-a="join">Entra</button></div><p class="note" id="toast" role="status"></p></div>
      ${TEMA.demo ? '<button class="btn wide" data-a="demo">Guarda la demo</button>' : ''}<div class="box"><p class="note">Prova da solo contro il computer</p><div class="row"><button class="btn blue" data-a="solo:2">In 2</button><button class="btn blue" data-a="solo:4">In 4 a coppie</button></div></div>
      <p class="note">Le monete sono finte: servono solo a tenere il conto tra voi.</p>${TEMA.piede()}`;
  } else if (!S) {
    h = hero() + `<div class="gold"><p class="note">Stanza</p><div class="big">${code}</div>${me.name ? `<p class="note">${Date.now() - waited > 9000 && online() ? 'Non trovo questa stanza. Controlla il codice o chiedi a chi l’ha creata di riaprire il link.' : 'Cerco la stanza…'}</p>` : nameBox() + '<button class="btn mag wide" data-a="come">Entra</button>'}<button class="btn blue wide" data-a="leave">Torna all’inizio</button></div>`;
  } else {
    const H = isHost(), N = S.players.length, i = seat(), o = S.opts, full = S.players.every(Boolean);
    const st = k => { const p = S.players[k];
      return p ? `<button class="seat ${pick === k ? 'sel' : ''}" data-a="seat:${k}" ${H ? '' : 'disabled'}>${av(p, k)}<span>${p.bot ? ROBO : ''}${esc(p.name)}<small>${p.id === me.id ? 'tu' : p.bot ? 'computer' : `<i class="coin" style="font-style:normal">${p.coins}</i>`}</small></span></button>`
        : `<button class="seat free" data-a="seat:${k}" ${H ? '' : 'disabled'}>${H ? pick !== null ? 'Sposta qui' : '+ Computer' : 'Posto libero'}</button>`; };
    const tm = t => `<div class="team"><span>${N === 4 ? 'Coppia ' + (t ? 'B' : 'A') : t ? 'Sfidante' : 'Giocatore'}</span>${[...Array(N / 2)].map((_, k) => st(t + 2 * k)).join('')}</div>`;
    h = (i < 0 ? me.name ? `<div class="box"><p class="note">${full ? 'Il tavolo è pieno.' : 'Aspetto che chi ha creato la stanza ti faccia sedere. Deve avere la pagina aperta.'}</p></div>` : `<div class="gold"><h2 style="text-align:center;font-size:28px">Siediti al tavolo</h2>${nameBox()}<button class="btn mag wide" data-a="come">Entra</button></div>` : '') + `<div class="gold"><p class="note">Codice stanza</p><div class="big">${code}</div><div class="row"><button class="btn mag" data-a="share">Invita</button><button class="btn blue" data-a="copy">Copia link</button></div><p class="note" id="toast" role="status">Manda il link: chi lo apre si siede da solo.</p></div>
      <div class="box"><div class="seats">${tm(0)}${tm(1)}</div>
      ${pick !== null && S.players[pick] ? `<p class="note">Tocca un altro posto per scambiarli${S.players[pick].id !== me.id ? ', oppure' : ''}</p>${S.players[pick].id !== me.id ? `<button class="btn blue wide" data-a="kick">Togli ${esc(S.players[pick].name)}</button>` : ''}` : H && N === 4 ? '<p class="note">Tocca due posti per cambiare le coppie.</p>' : ''}</div>
      ${i >= 0 && !D ? `<div class="box attesa"><div class="f">Chat mentre aspettate</div>${chatLog.length ? `<div class="log">${chatLog.slice(-4).map(x => `<p><b>${esc(x.who)}</b> ${esc(x.m)}</p>`).join('')}</div>` : ''}<button class="btn blue wide" data-a="chat">${chatLog.length ? 'Rispondi' : 'Scrivi un messaggio'}</button></div>` : ''}
      <div class="box"><div class="f">Giocatori${seg('n', [[2, '2'], [4, '4 a coppie']], N, !H)}</div><div class="f">Si arriva a${seg('target', FORMULE, o.target, !H)}</div>
      <div class="fisso"><span>Tempo per turno</span><b>${dire(o.time)}</b></div>
      <div class="f">Puntata a testa${seg('stake', [[0, 'Niente'], [50, '50'], [100, '100'], [250, '250']], o.stake, !H)}</div></div>
      ${i < 0 ? '' : H ? `<button class="btn wide" data-a="start" ${full ? '' : 'disabled'}>${full ? 'Inizia la partita' : 'Mancano giocatori'}</button>` : '<p class="note">Appena siete tutti, chi ha creato la stanza dà il via.</p>'}
      ${TEMA.piede()}<button class="btn blue wide" data-a="leave">Esci dalla stanza</button>`;
  }
  h = avviso() + h;
  if (h === lastMenu) return;
  const old = $('nameIn')?.value, oc = $('codeIn')?.value;
  $('menuIn').innerHTML = lastMenu = h;
  if (old && $('nameIn')) $('nameIn').value = old; if (oc && $('codeIn')) $('codeIn').value = oc;
  if (inT()) battitoT();
}

function describe(i) {
  const l = S.last, p = S.players, t = S.turn, my = t === i;
  if (err) return err;
  let a = '';
  if (l && l.by !== undefined && l.by !== i) {
    const n = p[l.by].name;
    a = l.t === 'stock' ? `${n} pesca dal mazzo.` : l.t === 'pile' ? `${n} prende gli scarti (${l.got.length}).` : l.t === 'meld' ? `${n} cala ${l.n === 1 ? 'una carta' : l.n + ' carte'}.` : `${n} scarta ${nameC(l.card)}.`;
    if (l.late) a = `Tempo scaduto per ${n}: scarta ${nameC(l.card)}.`;
    if (l.poz) a = `${n} va al pozzetto!`;
  } else if (l && l.late) a = `Tempo scaduto: hai scartato ${nameC(l.card)}.`;
  else if (l && l.poz) a = 'Hai preso il pozzetto!';
  if (S.phase !== 'play') return 'Mano finita';
  if (p[i].auto) return 'Il computer sta giocando al posto tuo';
  return a + ' ' + (my ? S.drawn ? sel.size ? 'Cala, attacca a un gioco o scarta.' : 'Tocca le carte da calare o quella da scartare.' : 'Tocca a te: pesca o prendi gli scarti.' : `Tocca a ${p[t].name}.`);
}
let vistoV = 0, prevHand = [], got = new Set();
function drawTable() {
  const i = seat(), N = S.players.length, t = B.team(i), my = S.turn === i && S.phase === 'play' && !S.players[i].auto, L = S.last || {};
  // avversari in ordine di gioco
  $('top').innerHTML = `<button class="icon" data-a="menu" aria-label="Menu"><svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h16"/></svg></button>` +
    [...Array(N - 1)].map((_, k) => { const j = (i + k + 1) % N, p = S.players[j];
      return `<div class="pl ${auto(p) ? 'conrobo' : ''} ${S.turn === j && S.phase === 'play' ? 'on' : ''}" id="pl${j}">${N === 2 ? av(p, j) : ''}<span>${auto(p) ? ROBO : ''}${esc(p.name)}<small>${p.auto ? 'computer' : N === 4 ? (B.team(j) === t ? 'con te' : 'contro') : ''}</small></span><div class="c back"><i>${S.hands[j].length}</i></div></div>`; }).join('');
  const dr = my && !S.drawn;
  $('stock').innerHTML = `<i>${S.stock.length}</i>`; $('stock').className = 'c back' + (dr ? ' glow' : '');
  const pw = innerHeight <= 660 ? 41 : 49, PW = $('pile').clientWidth - 12, P = S.pile;
  $('pile').className = dr && P.length ? 'glow' : ''; 
  $('pile').style.setProperty('--ov', (P.length > 1 ? Math.min(-pw * .42, (PW - pw) / (P.length - 1) - pw) : 0) + 'px');
  $('pile').innerHTML = P.length ? P.map((c, k) => card(c, k === P.length - 1 && L.t === 'discard' && S.v !== vistoV ? 'ult' : '')).join('') + (P.length > 1 ? `<small>${P.length}</small>` : '') : '<em>Nessuno scarto</em>';
  vistoV = S.v;
  $('msg').textContent = describe(i); $('msg').className = err ? 'err' : '';
  // comandi
  const slow = S.phase === 'play' && !solo && !S.opts.time && S.turn !== i && !auto(S.players[S.turn]) && Date.now() - seenAt > 60000;
  $('bar').innerHTML = (S.players[i].auto ? '<button class="btn mag" data-a="back">Torno a giocare io</button>'
    : S.phase !== 'play' ? '<button class="btn mag" data-a="see">Mostra i punti</button>'
    : `<button class="icon ordine" data-a="sort" aria-label="Carte in ordine di ${sort}. Tocca per ordinarle per ${sort === 'seme' ? 'numero' : 'seme'}"><i class="${sort === 'seme' ? 'on' : ''}">${[0, 1, 2, 3].map(k => sv(k, k === 1 || k === 2 ? 'ro' : '')).join('')}</i><i class="${sort === 'seme' ? '' : 'on'}"><b>7</b><b>8</b><b>9</b></i></button>` + (slow ? `<button class="btn blue" data-a="sub" style="font-size:16px">Fai giocare il computer per ${esc(S.players[S.turn].name)}</button>`
    : `<button class="btn" data-a="meld" ${my && S.drawn && sel.size >= 3 && B.arrange([...sel]) ? '' : 'disabled'}>Cala</button><button class="btn mag" data-a="discard" ${my && S.drawn && sel.size === 1 ? '' : 'disabled'}>Scarta</button>`))
    + (solo && !D ? '' : `<button class="icon" data-a="chat" aria-label="Messaggi"><svg viewBox="0 0 24 24"><path d="M4 5h16v11H11l-5 4v-4H4z"/></svg></button>`);
  // mano
  got = new Set(L.by === i && L.got ? L.got : []);
  const r14 = c => B.rank(c) === 1 ? 14 : B.rank(c), wl = c => B.isJ(c) ? 2 : B.rank(c) === 2 ? 1 : 0;
  const so = [0, 1, 3, 2];
  const h = [...S.hands[i]].sort((a, b) => wl(a) - wl(b) || (sort === 'seme' ? so[B.suit(a)] - so[B.suit(b)] || r14(a) - r14(b) : r14(a) - r14(b) || B.suit(a) - B.suit(b)) || a - b);
  const big = innerWidth >= 700, cw = innerHeight <= 660 ? 46 : big ? 62 : 52, per = big ? 18 : 11, W = Math.min(innerWidth, 820) - 16, rows = Math.max(1, Math.ceil(h.length / per)), q = Math.ceil(h.length / rows);
  let out = '';
  for (let r = 0; r < rows; r++) { const x = h.slice(r * q, r * q + q); out += `<div class="hr" style="--ov:${x.length > 1 ? Math.min(3, (W - cw) / (x.length - 1) - cw) : 0}px">${x.map(c => card(c, (sel.has(c) ? 'sel ' : '') + (got.has(c) ? 'got' : ''), 'card:' + c)).join('')}</div>`; }
  $('hand').innerHTML = out;
  tick0(); // da qui in poi le altezze sono definitive
  // lo spazio va a chi ha i giochi più lunghi
  const need = tt => Math.max(110, ...S.melds[tt].map(m => Math.min(m.cards.length, 10) * 21 + (m.cards.length > 6 ? 22 : 34)));
  const na = need(1 - t), nb = need(t) * 1.08, nr = Math.min(1.5, Math.max(.67, na / nb));
  $('theirs').style.flexGrow = nr; $('mine').style.flexGrow = 1;
  const zone = (id, tt, lab) => {
    const z = $(id), ms = S.melds[tt], box = z.lastElementChild, sc = box.scrollLeft;
    z.firstElementChild.innerHTML = `<span>${lab}</span><b>${S.scores[tt]}</b><span class="pz">${S.pozTaken[tt] ? 'Pozzetto preso' : 'Pozzetto da prendere'}</span>`;
    const W = box.clientWidth - 2, H = box.clientHeight - 6, CAP = 21; // CAP: targhetta e cornice del burraco
    // una colonna sola finché i numeri si leggono; solo i burrachi lunghissimi si dividono in due colonne strette
    const L2 = ms.map(m => { const n = m.cards.length, hh = H - (n > 6 ? CAP : 0); return { m, n, hh, cols: n > 6 && hh / n < 10.5 ? 2 : 1 }; });
    // se le colonne non ci stanno, i giochi corti si impilano a due o a tre invece di uscire dallo schermo
    const lunghi = L2.filter(x => x.n > 4), corti = L2.filter(x => x.n <= 4), PAUSA = 5;
    const extra = lunghi.reduce((s, x) => s + (x.n > 6 ? 6 : 0), 0), spazio = lunghi.reduce((s, x) => s + (x.cols === 2 ? 1.5 : 1), 0);
    let pila = 1, w = 0;
    for (; pila <= 3; pila++) {
      const c = Math.ceil(corti.length / pila);
      w = (W - extra - PAUSA * (lunghi.length + c - 1)) / Math.max(1, spazio + c);
      if (w >= 37 || pila === 3) break;
    }
    w = Math.max(26, Math.min(innerWidth > 700 ? 58 : 48, w, H / 1.8));
    const ch = w * 1.42;
    if (pila > 1) corti.forEach(x => { x.hh = (H - PAUSA * (pila - 1)) / pila; });
    const gioco = ({ m, n, hh, cols }) => {
      const b = B.burraco(m.cards), o = B.arrange(m.cards).type === 'seq' ? [...m.cards].reverse() : m.cards;
      const q = Math.ceil(n / cols), full = (hh - ch) / Math.max(1, q - 1);
      // finché c'è posto l'ultima carta è intera, poi si accorcia lei e non le altre
      const st = Math.min(w * .44, full >= 17 ? full : hh / q), last = Math.min(ch, hh - st * (q - 1));
      const col = x => `<span class="col">${x.map((c, k) => card(c, k === x.length - 1 ? 'end' + (last < w ? ' cut' : '') : '')).join('')}</span>`;
      const ok = my && tt === t && S.drawn && sel.size && B.arrange([...m.cards, ...sel]);
      const cls = `m ${b ? 'bur b' + b : ''} ${L.t === 'meld' && L.meld === m.id && B.team(L.by) === tt ? 'new' : ''} ${ok ? 'ok' : ''}`;
      return `<button class="${cls}" style="--w:${cols === 2 ? w * .75 : w}px;--st:${st}px;--last:${last}px" data-a="${tt === t ? 'to' : 'look'}:${m.id}" aria-label="${b ? 'Burraco ' + BN[b] + ': ' : ''}${m.cards.map(nameC).join(', ')}">${b ? `<span class="cap">${b}</span>` : ''}<span class="cols">${cols === 1 ? col(o) : col(o.slice(0, q)) + col(o.slice(q))}</span></button>`;
    };
    if (pila === 1) box.innerHTML = L2.map(gioco).join('');
    else {
      let h = lunghi.map(gioco).join('');
      for (let q = 0; q < corti.length; q += pila) h += `<div class="pila">${corti.slice(q, q + pila).map(gioco).join('')}</div>`;
      box.innerHTML = h;
    }
    box.scrollLeft = sc;
  };
  zone('theirs', 1 - t, N === 2 ? esc(S.players[1 - i].name) : 'Loro'); zone('mine', t, N === 2 ? 'Tu' : 'Noi');
  document.title = my ? 'Tocca a te! Burraco' : TEMA.nome;
}
const PHR = TEMA.frasi || ['Bella mossa!', 'Che fortuna…', 'Eh vabbè', 'Muoviti!', 'Un attimo', 'Mi serviva quella!', 'Buon Natale!', 'Bella partita'];
function drawModal() {
  let h = '';
  if (S && !inT() && S.phase !== 'lobby' && seat() < 0) {
    h = `<div class="gold"><h2>Partita in corso</h2>${nameBox()}<p class="note">Se eri già al tavolo da un altro browser, riprendi il tuo posto:</p>${S.players.map((p, k) => p.bot ? '' : `<button class="btn blue" data-a="iam:${k}">Sono ${esc(p.name)}</button>`).join('')}<button class="btn wide" data-a="leave">Torna all’inizio</button></div>`;
  } else if (modal === 'menu') h = `<div class="gold"><h2>Menu</h2>${inT() ? `<p class="note" id="toast" role="status">Torneo ${code}</p><button class="btn blue" data-a="tabellone">Guarda il tabellone</button>` : solo ? '' : `<p class="note" id="toast" role="status">Stanza ${code}</p><button class="btn blue" data-a="copy">Copia link della stanza</button>`}<button class="btn blue" data-a="rules">Regole e punti</button>${TEMA.piede()}${inT() ? '<button class="btn mag" data-a="chiediEsci">Esci dal torneo</button>' : '<button class="btn mag" data-a="leave">Esci dalla partita</button>'}<button class="btn" data-a="close">Torna al tavolo</button></div>`;
  else if (modal === 'esci') h = `<div class="gold"><h2>Esci dal torneo?</h2><p class="note">${T?.phase === 'via' && miaCoppia() >= 0 ? 'Al tuo posto giocherà il computer. Per tornare basta riaprire il link.' : 'Puoi tornare quando vuoi riaprendo il link.'}</p><button class="btn mag" data-a="leave">Esci</button><button class="btn" data-a="close">Resta</button></div>`;
  else if (modal.startsWith('partita:') && T?.phase === 'via') {
    const m = calc().tutte.find(x => x.id === modal.slice(8));
    if (m && !m.fin && m.a !== null && m.b !== null) h = `<div class="gold"><h2>${m.nome}</h2><p class="note">${nomeR(m.a)} contro ${nomeR(m.b)}</p><p class="note">Da usare solo se il tavolo è fermo. Il risultato vale per tutti e non si può annullare.</p><button class="btn blue" data-a="risolviT:${m.id}">Fai finire ai computer</button><button class="btn mag" style="font-size:16px" data-a="tavolino:${m.id}/0">Vincono ${nomeR(m.a)}</button><button class="btn mag" style="font-size:16px" data-a="tavolino:${m.id}/1">Vincono ${nomeR(m.b)}</button><button class="btn" data-a="close">Annulla</button></div>`;
  }
  else if (modal === 'speciale') { const t = tempoScelto();
    h = `<div class="gold giornale"><p class="data"><span>Edizione speciale</span><span>Copia unica</span></p><h2>Il tempo è tutto</h2><p class="occ">Quanto dura un turno, per chi sa dove toccare</p>
      <div class="tempi">${TEMPI.map(x => `<button data-a="tempo:${x}" class="${x === t ? 'on' : ''}" aria-pressed="${x === t}"><b>${x || 'Senza'}</b><small>${x ? 'secondi' : 'limite'}</small></button>`).join('')}</div>
      <p>${isHost() && S.phase === 'lobby' ? 'Cambia subito in questa stanza, per tutti, e in quelle che creerai da qui.' : 'Vale per le partite che crei da questo dispositivo.'} Il tempo normale è ${TEMPO} secondi.</p>
      <div class="row">${t === TEMPO ? '' : `<button class="btn blue" data-a="tempo:${TEMPO}">Rimetti ${TEMPO}</button>`}<button class="btn mag" data-a="close">Chiudi</button></div></div>`; }
  else if (modal === 'chat') h = `<div class="gold"><h2>Chat</h2>${chatLog.length ? `<div class="log">${chatLog.map(x => `<p><b>${esc(x.who)}</b> ${esc(x.m)}</p>`).join('')}</div>` : ''}<div class="row"><input id="chatIn" maxlength="120" autocomplete="off" enterkeyhint="send" placeholder="Scrivi…" aria-label="Messaggio"><button class="btn mag" style="flex:none" data-a="write">Invia</button></div><div class="seats">${PHR.map((p, k) => `<button class="btn blue" style="font-size:16px;padding:0 6px" data-a="say:${k}">${p}</button>`).join('')}</div><button class="btn" data-a="close">Chiudi</button></div>`;
  else if (modal.startsWith('look:') && S?.melds) {
    const m = S.melds.flat().find(x => x.id === +modal.slice(5));
    if (m) { const r = B.arrange(m.cards), b = B.burraco(m.cards), o = r.type === 'seq' ? [...m.cards].reverse() : m.cards, c0 = m.cards.find(c => !B.isWild(c));
      h = `<div class="gold"><h2>${b ? 'Burraco ' + BN[b] : r.type === 'seq' ? 'Scala di ' + SN[B.suit(c0)] : 'Gioco di ' + RK[B.rank(c0)]}</h2><div class="look">${o.map(c => card(c)).join('')}</div><p class="note">${m.cards.length} carte, ${B.sum(m.cards)} punti${b ? ` + ${b} di burraco` : `. Ne ${7 - m.cards.length === 1 ? 'manca 1' : 'mancano ' + (7 - m.cards.length)} al burraco`}</p><button class="btn" data-a="close">Torna al tavolo</button></div>`; }
  }
  else if (modal === 'rules') h = `<div class="gold"><h2>Regole</h2><div class="rules"><p>Al tuo turno peschi una carta dal mazzo oppure prendi tutti gli scarti, cali quello che vuoi e scarti una carta.</p><p><b>Giochi:</b> almeno 3 carte uguali, oppure in scala dello stesso seme. Una sola matta (jolly o pinella, cioè il 2) per gioco. Il 2 nel suo posto naturale non conta come matta.</p><p><b>Attaccare:</b> scegli le carte e tocca il gioco che si illumina. Se metti la carta vera al posto della matta, la matta si sposta da sola in fondo alla scala.</p><p><b>Vedere meglio:</b> tocca un gioco sul tavolo, tuo o loro, per ingrandirlo.</p><p><b>Pozzetto:</b> lo prende il primo della coppia che finisce le carte. Se le finisci calando, continui subito a giocare.</p><p><b>Chiudere:</b> servono pozzetto preso, almeno un burraco e uno scarto finale che non sia una matta. La mano finisce anche quando nel mazzo restano 2 carte.</p><p><b>Tempo:</b> ${S?.opts.time ? `hai ${S.opts.time} secondi a turno, e ripartono se prendi il pozzetto calando. Se scadono,` : 'se c’è un limite e scade,'} il gioco pesca e scarta per te (la carta scelta, se ne hai toccata una). Se scade due volte di fila gioca il computer finché non tocchi “Torno a giocare io”.</p><p><b>Burraco (7 o più carte):</b> pulito 200, semipulito 150 (con matta ma 7 carte vere di fila), sporco 100.</p><p><b>Carte:</b> jolly 30, pinella 20, asso 15, dal K all’8 10, dal 7 al 3 5.</p><p><b>Torneo:</b> coppie fisse, gironi da 4 con tre partite a testa, poi partite secche. In classifica contano le vittorie, poi la differenza punti, poi i punti fatti. Se i punti sono pari si gioca un’altra mano.</p><p><b>Altro:</b> chiusura +100, pozzetto non preso −100, le carte rimaste in mano si sottraggono.</p></div><button class="btn" data-a="close">Ho capito</button></div>`;
  else if (S && (S.phase === 'handEnd' || S.phase === 'matchEnd') && !hideResult && !fuori) {
    const t = B.team(seat()), r = S.result.teams, a = r[t], b = r[1 - t], end = S.phase === 'matchEnd', win = S.winner === t, bl = x => x.b.map((n, k) => n ? `${n} ${['pulit', 'semipulit', 'sporc'][k]}${n > 1 ? 'i' : 'o'}` : '').filter(Boolean).join(', ');
    const row = (n, x, y, c = '') => `<tr class="${c}"><td>${n}</td><td>${x}</td><td>${y}</td></tr>`, P = S.players;
    const who = S.result.closer === null ? 'Mazzo finito: nessuno ha chiuso' : `Ha chiuso ${esc(P[S.result.closer].name)}`;
    h = `<div class="gold"><h2>${end ? win ? P.length === 2 ? 'Hai vinto!' : 'Avete vinto!' : P.length === 2 ? 'Hai perso' : 'Avete perso' : S.opts.target < 0 ? `Mano ${S.handNo} di ${Math.max(S.handNo, -S.opts.target)}` : 'Fine mano'}</h2><p class="note">${who}</p>
      ${end && S.opts.stake ? `<div class="coin T" style="font-size:26px;justify-content:center">${win ? '+' : '−'}${S.opts.stake}</div><p class="note">Ora hai ${P[seat()].coins} monete</p>` : ''}
      <table><thead><tr><th></th><th>${P.length === 2 ? 'Tu' : 'Noi'}</th><th>${P.length === 2 ? esc(P[1 - seat()].name) : 'Loro'}</th></tr></thead><tbody>${row('Carte calate', a.cards, b.cards)}${row('Burrachi', a.bonus, b.bonus)}${row('Chiusura', a.close, b.close)}${row('Pozzetto', a.poz, b.poz)}${row('Carte in mano', a.hand, b.hand)}${row('Questa mano', a.total, b.total)}${row('Totale', S.scores[t], S.scores[1 - t], 'tot')}</tbody></table>
      ${bl(a) || bl(b) ? `<p class="note">Burrachi: ${P.length === 2 ? 'tu' : 'noi'} ${bl(a) || 'nessuno'}, ${P.length === 2 ? esc(P[1 - seat()].name) : 'loro'} ${bl(b) || 'nessuno'}</p>` : ''}
      ${inT() ? end ? '<button class="btn mag" data-a="tabellone">Vai al tabellone</button>' : '<button class="btn mag" data-a="next">Prossima mano</button><p class="note">Riparte da sola tra pochi secondi.</p>' : end ? `<button class="btn mag" data-a="again">Rivincita</button>${solo ? '<button class="btn blue" data-a="leave">Torna all’inizio</button>' : '<button class="btn blue" data-a="toLobby">Cambia tavolo o puntata</button>'}` : '<button class="btn mag" data-a="next">Prossima mano</button>'}<button class="btn" data-a="see">Guarda il tavolo</button></div>`;
  }
  const M = $('modal'); if (M.dataset.h === h) return; M.dataset.h = h;
  const old = $('nameIn')?.value, oc = $('chatIn'), ov = oc?.value, of = oc && document.activeElement === oc; M.innerHTML = h ? `<div class="ov" role="dialog" aria-modal="true">${h}</div>` : '';
  if (old && $('nameIn')) $('nameIn').value = old;
  const ci = $('chatIn'), lg = M.querySelector('.log'); if (ci && oc) { ci.value = ov; if (of) ci.focus(); } if (lg) lg.scrollTop = 1e6;
}
// chi scrive PESCA in maiuscolo in chat fa piovere pesche su tutti gli schermi
let peT;
const PESCA = '<svg viewBox="0 0 40 40"><path d="M20 10C10 5 3 13 3 22c0 9 8 16 17 16s17-7 17-16c0-9-7-17-17-12z" fill="#ff9a5c"/><path d="M20 10c10-5 17 3 17 12 0 9-8 16-17 16 7-7 7-20 0-28z" fill="#ff6f6f"/><path d="M20 10c-4 9-4 19 0 27" fill="none" stroke="#d9534f" stroke-width="1.600" stroke-linecap="round"/><path d="M20 10c1-6 7-9 14-8-1 6-7 10-14 8z" fill="#4caf3f"/><path d="M20 11c0-3-.5-6-2-8" fill="none" stroke="#7a4a21" stroke-width="2" stroke-linecap="round"/><ellipse cx="11" cy="19" rx="3" ry="5" fill="#ffd0a0" opacity=".7" transform="rotate(20 11 19)"/></svg>';
function pesche() {
  $('pesche')?.remove(); clearTimeout(peT);
  const e = document.createElement('div'), r = (a, b) => a + Math.random() * (b - a); e.id = 'pesche'; e.setAttribute('aria-hidden', 'true');
  const n = innerWidth > 700 ? 90 : 56;
  e.innerHTML = Array.from({ length: n }, (_, i) => `<i style="left:${((i + Math.random()) / n * 700 % 100).toFixed(1)}%;width:${r(34, 84).toFixed(0)}px;--g:${r(-260, 260).toFixed(0)}deg;--y:${r(5, 90).toFixed(0)}vh;animation-delay:${r(0, 2.4).toFixed(2)}s;animation-duration:${r(2.2, 3.8).toFixed(2)}s">${PESCA}</i>`).join('');
  document.body.append(e); peT = setTimeout(() => e.remove(), 6400);
}
let bSeen = new Set(), chatLog = [];
document.addEventListener('keydown', e => { if (e.key !== 'Enter') return; if (e.target.id === 'chatIn') A.write(); if (e.target.id === 'codeIn') A.join(); });
function bubble(d) {
  if (!S || !d) return;
  if (Array.isArray(d.log)) {
    const l = d.log.slice(-30).filter(x => x && typeof x.m === 'string' && typeof x.who === 'string' && !bSeen.has(x.n));
    l.forEach(x => bSeen.add(x.n));
    if (l.length) { chatLog = [...l.map(x => ({ who: x.who.slice(0, 14), m: x.m.slice(0, 120), n: x.n })), ...chatLog].slice(-30); draw(); }
    return;
  }
  if (bSeen.has(d.n)) return; bSeen.add(d.n);
  const m = typeof d.m === 'string' ? d.m.slice(0, 120) : PHR[d.i]; if (!m) return;
  const j = S.players.findIndex(p => p && p.id === d.id); if (j < 0) return;
  if (/(^|[^A-ZÀ-Ú])PESCA([^A-ZÀ-Ú]|$)/.test(m)) pesche();
  chatLog = [...chatLog, { who: S.players[j].name, m, n: d.n }].slice(-30); if (S.phase === 'lobby') { draw(); return; } if (modal === 'chat') { drawModal(); return; }
  const e = document.createElement('div'); e.className = 'say'; e.textContent = m;
  const at = j === seat() ? $('msg') : $('pl' + j); if (!at) return;
  // resta visibile anche quando il tavolo si ridisegna
  const q = at.getBoundingClientRect(); Object.assign(e.style, { position: 'fixed', top: (j === seat() ? q.top - 44 : q.bottom + 6) + 'px', left: Math.min(q.left + 10, innerWidth - 170) + 'px' });
  document.body.append(e); e.style.left = Math.max(8, Math.min(q.left + 10, innerWidth - e.offsetWidth - 8)) + 'px'; if (j === seat()) e.style.top = q.top - e.offsetHeight - 6 + 'px'; setTimeout(() => e.remove(), 3500);
}
let fT;
function fanfare(b, by) {
  const e = $('burr'); e.hidden = false;
  e.innerHTML = `<span>Burraco!<small>${esc(S.players[by].name)}: ${b === 200 ? 'pulito' : b === 150 ? 'semipulito' : 'sporco'}, +${b}</small></span>`;
  clearTimeout(fT); fT = setTimeout(() => e.hidden = true, 1900);
}
function draw() {
  const tab = S && S.phase !== 'lobby' && seat() >= 0 && !fuori;
  $('table').hidden = !tab; $('menu').hidden = !!tab;
  if (tab) drawTable(); else { drawMenu(); document.title = TEMA.nome; }
  drawModal(); netState(); tick0(); festeggia();
}
// aggiorna solo la barra, senza far scattare il tempo mentre si disegna
function tick0() { $('clock').hidden = !timed(); }
addEventListener('resize', () => draw());
document.fonts?.ready.then(() => draw());
setInterval(() => { if (!code) return; netState(); if ((!S && !(inT() && T)) || (S?.phase === 'play' && Date.now() - seenAt > 60000)) draw(); }, 3000);
const wake = async () => { try { await navigator.wakeLock.request('screen'); } catch {} };
document.addEventListener('visibilitychange', () => { if (!document.hidden) { net.forEach(c => c.connected || c.reconnect()); if (code) wake(); } });
document.addEventListener('click', wake, { once: true });
function route() {
  const c = location.hash.slice(1).toUpperCase();
  if (codiceOk(c) && c !== code) vai(c);
}
addEventListener('hashchange', route);
route(); draw();
window.__b = () => S; // utile per i controlli
}
