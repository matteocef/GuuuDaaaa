// Regole del burraco (2 o 4 giocatori). Nessun DOM qui dentro: solo stato -> nuovo stato.
(function (G) {
'use strict';
// carta = numero 0..107. Due mazzi da 54: 52 carte + 2 jolly
const face = c => c % 54;
const isJ = c => face(c) >= 52;
const suit = c => isJ(c) ? 4 : Math.floor(face(c) / 13); // 0 picche 1 cuori 2 quadri 3 fiori
const rank = c => isJ(c) ? 0 : face(c) % 13 + 1;
const isWild = c => isJ(c) || rank(c) === 2;
const value = c => { const r = rank(c); return r === 0 ? 30 : r === 2 ? 20 : r === 1 ? 15 : r >= 8 ? 10 : 5; };
const sum = a => a.reduce((t, c) => t + value(c), 0);
const clone = o => JSON.parse(JSON.stringify(o));

// Mette in ordine le carte di un gioco. null = combinazione non valida.
function arrange(cards) {
  const n = cards.length;
  if (n < 3) return null;
  const J = cards.filter(isJ), T = cards.filter(c => rank(c) === 2), N = cards.filter(c => !isWild(c));
  if (J.length > 1 || !N.length) return null;
  // combinazione di carte uguali
  if (N.every(c => rank(c) === rank(N[0])) && N.length >= 2 && J.length + T.length <= 1) {
    const w = J[0] ?? T[0] ?? null;
    return { type: 'set', order: w === null ? N : [...N, w], wild: w, run: N.length };
  }
  // scala
  const s = suit(N[0]);
  if (N.some(c => suit(c) !== s)) return null;
  const wilds = J.length ? [J[0]] : [null, ...T];
  const A = N.filter(c => rank(c) === 1), R = N.filter(c => rank(c) !== 1);
  if (A.length > 2) return null;
  const aces = A.length === 0 ? [[]] : A.length === 1 ? [[1], [14]] : [[1, 14]];
  let best = null;
  for (const w of wilds) {
    const nat2 = T.filter(c => c !== w);
    if (nat2.length > 1 || nat2.some(c => suit(c) !== s)) continue;
    for (const ap of aces) {
      const P = [...R.map(c => [rank(c), c]), ...nat2.map(c => [2, c]), ...A.map((c, i) => [ap[i], c])].sort((a, b) => a[0] - b[0]);
      let ok = true, holes = 0, at = -1, run = 1, big = 1;
      for (let i = 1; i < P.length; i++) {
        const d = P[i][0] - P[i - 1][0];
        if (d === 0) { ok = false; break; }
        if (d > 1) { holes += d - 1; at = i; run = 1; } else run++;
        big = Math.max(big, run);
      }
      if (!ok) continue;
      let order = P.map(p => p[1]);
      if (w === null) { if (holes) continue; }
      else if (holes === 1) order.splice(at, 0, w);
      else if (holes === 0) {
        if (P[0][0] > 1) order.unshift(w);
        else if (P[P.length - 1][0] < 14) order.push(w);
        else continue;
      } else continue;
      const r = { type: 'seq', order, wild: w, run: big };
      if (!best || (best.wild !== null && w === null) || ((best.wild === null) === (w === null) && big > best.run)) best = r;
    }
  }
  return best;
}
// 0 = non è burraco, 200 pulito, 150 semipulito, 100 sporco
function burraco(cards) {
  if (cards.length < 7) return 0;
  const a = arrange(cards);
  if (!a) return 0;
  return a.wild === null ? 200 : a.run >= 7 ? 150 : 100;
}

const team = i => i % 2;
const hasBurraco = (st, t) => st.melds[t].some(m => m.cards.length >= 7);

function shuffle(a, rnd) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
const crypt = () => { const u = new Uint32Array(1); G.crypto.getRandomValues(u); return u[0] / 4294967296; };

function deal(st, rnd = crypt) {
  st = clone(st);
  const n = st.players.length, d = shuffle([...Array(108).keys()], rnd);
  st.hands = Array.from({ length: n }, () => d.splice(0, 11));
  st.poz = [d.splice(0, 11), d.splice(0, 11)];
  st.pile = d.splice(0, 1);
  st.stock = d;
  st.melds = [[], []];
  st.pozTaken = [false, false];
  st.handNo = (st.handNo || 0) + 1;
  st.starter = st.starter === undefined ? Math.floor(rnd() * n) : (st.starter + 1) % n;
  st.turn = st.starter;
  st.drawn = false; st.only = null; st.mid = 1; st.result = null;
  st.phase = 'play'; st.tn = (st.tn || 0) + 1;
  st.last = { t: 'deal' };
  return st;
}
const REFILL = 1000;
function newMatch(st, rnd = crypt) {
  st = clone(st);
  st.match = Math.floor(rnd() * 1e9).toString(36);
  st.scores = [0, 0]; st.handNo = 0; st.winner = null;
  st.players.forEach(p => { if (!(p.coins >= st.opts.stake)) p.coins = REFILL; });
  return deal(st, rnd);
}

// si può scartare questa carta?
function whyNotDiscard(st, i, c) {
  const h = st.hands[i], t = team(i);
  if (st.only !== null && c === st.only && h.length > 1) return 'Hai preso una sola carta dagli scarti: non puoi riscartare quella';
  if (h.length === 1 && st.pozTaken[t]) {
    if (!hasBurraco(st, t)) return 'Per chiudere serve almeno un burraco';
    if (isWild(c)) return 'Non puoi chiudere scartando un jolly o una pinella';
  }
  return null;
}
const canDiscardSome = (st, i) => st.hands[i].some(c => !whyNotDiscard(st, i, c));

function takePozzetto(st, i) {
  const t = team(i);
  st.hands[i] = st.poz[t]; st.poz[t] = []; st.pozTaken[t] = true;
}

function finish(st, closer) {
  const ct = closer === null ? -1 : team(closer);
  const T = [0, 1].map(t => {
    const r = { cards: 0, b: [0, 0, 0], bonus: 0, close: t === ct ? 100 : 0, poz: st.pozTaken[t] ? 0 : -100, hand: 0, total: 0 };
    for (const m of st.melds[t]) {
      r.cards += sum(m.cards);
      const b = burraco(m.cards);
      if (b) { r.bonus += b; r.b[b === 200 ? 0 : b === 150 ? 1 : 2]++; }
    }
    st.hands.forEach((h, i) => { if (team(i) === t) r.hand -= sum(h); });
    r.total = r.cards + r.bonus + r.close + r.poz + r.hand;
    return r;
  });
  st.result = { closer, teams: T };
  st.scores = st.scores.map((s, t) => s + T[t].total);
  const [a, b] = st.scores;
  // traguardo: 0 = una mano, -3 = tre mani, altrimenti punti da raggiungere. In parità si gioca un'altra mano
  const g = st.opts.target, arrivati = g > 0 ? Math.max(a, b) >= g : st.handNo >= (-g || 1);
  if (a !== b && arrivati) {
    st.phase = 'matchEnd'; st.winner = a > b ? 0 : 1;
    st.players.forEach((p, i) => { p.coins = Math.max(0, p.coins + (team(i) === st.winner ? 1 : -1) * st.opts.stake); });
  } else st.phase = 'handEnd';
}

// mosse: {t:'stock'} {t:'pile'} {t:'meld',cards,to?} {t:'discard',card}
function apply(st0, i, m) {
  if (st0.phase !== 'play') throw Error('La mano è finita');
  if (st0.turn !== i) throw Error('Non è il tuo turno');
  const st = clone(st0), h = st.hands[i], t = team(i);
  if (m.t === 'stock' || m.t === 'pile') {
    if (st.drawn) throw Error('Hai già pescato');
    st.drawn = true; st.only = null;
    if (m.t === 'stock') {
      const c = st.stock.pop(); h.push(c);
      st.last = { t: 'stock', by: i, got: [c] };
    } else {
      if (!st.pile.length) throw Error('Non ci sono scarti da prendere');
      if (st.pile.length === 1) st.only = st.pile[0];
      h.push(...st.pile);
      st.last = { t: 'pile', by: i, got: st.pile };
      st.pile = [];
    }
    return st;
  }
  if (!st.drawn) throw Error('Prima pesca dal mazzo o prendi gli scarti');
  if (m.t === 'meld') {
    if (!m.cards.length || new Set(m.cards).size !== m.cards.length || m.cards.some(c => !h.includes(c))) throw Error('Carte non valide');
    let g = null;
    if (m.to) { g = st.melds[t].find(x => x.id === m.to); if (!g) throw Error('Gioco non trovato'); }
    if (!g && m.cards.length < 3) throw Error('Servono almeno 3 carte');
    const a = arrange([...(g ? g.cards : []), ...m.cards]);
    if (!a) throw Error(g ? 'Queste carte non si attaccano qui' : 'Non è una combinazione valida');
    const before = g ? burraco(g.cards) : 0;
    if (g) g.cards = a.order; else { g = { id: st.mid++, cards: a.order }; st.melds[t].push(g); }
    st.hands[i] = h.filter(c => !m.cards.includes(c));
    const after = burraco(g.cards);
    st.last = { t: 'meld', by: i, meld: g.id, n: m.cards.length, cards: m.cards };
    if (after && !before) st.last.burraco = after;
    if (!st.hands[i].length) {
      if (st.pozTaken[t]) throw Error('Tieni almeno una carta da scartare per chiudere');
      takePozzetto(st, i); st.only = null; st.last.poz = true; st.tn = (st.tn || 0) + 1;
    } else if (!canDiscardSome(st, i)) {
      throw Error(hasBurraco(st, t) ? 'Così non potresti più scartare' : 'Senza burraco devi tenere almeno due carte');
    }
    return st;
  }
  if (m.t === 'discard') {
    if (!h.includes(m.card)) throw Error('Carta non valida');
    const why = whyNotDiscard(st, i, m.card);
    if (why) throw Error(why);
    st.hands[i] = h.filter(c => c !== m.card);
    st.pile.push(m.card);
    st.last = { t: 'discard', by: i, card: m.card };
    st.drawn = false; st.only = null; st.players[i].miss = 0;
    if (!st.hands[i].length) {
      if (st.pozTaken[t]) { st.last.close = true; finish(st, i); return st; }
      takePozzetto(st, i); st.last.poz = true;
    }
    if (st.stock.length <= 2) { finish(st, null); return st; }
    st.turn = (i + 1) % st.players.length; st.tn = (st.tn || 0) + 1;
    return st;
  }
  throw Error('Mossa sconosciuta');
}
const legal = (st, i, m) => { try { return apply(st, i, m); } catch { return null; } };

// ---- computer: gioca una mossa per volta ----
function groups(h) { // giochi puliti possibili in mano, dal più lungo
  const out = [];
  for (let s = 0; s < 4; s++) {
    const at = {};
    h.forEach(c => { if (!isJ(c) && suit(c) === s) { at[rank(c)] ??= c; if (rank(c) === 1) at[14] ??= c; } });
    let r = [];
    for (let p = 1; p <= 15; p++) {
      if (at[p] !== undefined && !r.includes(at[p])) r.push(at[p]);
      else { if (r.length >= 3) out.push(r); r = []; }
    }
  }
  for (let r = 1; r <= 13; r++) if (r !== 2) { const g = h.filter(c => rank(c) === r); if (g.length >= 3) out.push(g); }
  return out.filter(g => arrange(g)).sort((a, b) => b.length - a.length);
}
function wildGroups(h) { // con una matta
  const w = h.filter(isWild).sort((a, b) => value(a) - value(b))[0], out = [];
  if (w === undefined) return out;
  const N = h.filter(c => !isWild(c));
  for (let i = 0; i < N.length; i++) for (let j = i + 1; j < N.length; j++) if (arrange([N[i], N[j], w])) out.push([N[i], N[j], w]);
  return out;
}
function keep(st, i, c) { // quanto conviene tenerla
  if (isWild(c)) return 100;
  const h = st.hands[i].filter(x => x !== c && !isWild(x)), t = team(i);
  let k = 0;
  for (const x of h) {
    if (rank(x) === rank(c)) k += 6;
    if (suit(x) === suit(c)) { const d = Math.abs(rank(x) - rank(c)); if (d === 1) k += 6; else if (d === 2) k += 3; }
  }
  for (const m of st.melds[1 - t]) if (arrange([...m.cards, c])) k += 5;
  if (st.pile.some(x => rank(x) === rank(c))) k -= 1;
  return k - value(c) / 10;
}
function bot(st, i) {
  const t = team(i), h = st.hands[i];
  if (!st.drawn) {
    const p = st.pile;
    if (p.length) {
      // vale la pena solo se subito dopo si riesce a calare qualcosa
      const st2 = legal(st, i, { t: 'pile' }), use = st2 && bot(st2, i).t === 'meld'
        && (p.some(isWild) || p.some(c => !isWild(c) && st.melds[t].some(m => arrange([...m.cards, c])))
        || groups([...h, ...p]).some(g => g.some(c => p.includes(c))));
      if (use && (p.length < 9 || !st.pozTaken[t])) return { t: 'pile' };
    }
    return { t: 'stock' };
  }
  const tries = [];
  for (const c of h) if (!isWild(c)) for (const m of st.melds[t]) if (arrange([...m.cards, c])) tries.push({ t: 'meld', cards: [c], to: m.id });
  tries.sort((a, b) => st.melds[t].find(m => m.id === b.to).cards.length - st.melds[t].find(m => m.id === a.to).cards.length);
  for (const g of groups(h)) tries.push({ t: 'meld', cards: g });
  const w = h.filter(isWild);
  if (w.length) {
    for (const m of st.melds[t]) if (m.cards.length === 6 || (h.length <= 3 && m.cards.length < 6)) for (const c of w) tries.push({ t: 'meld', cards: [c], to: m.id });
    if (!st.pozTaken[t] && h.length <= 7 || st.stock.length < 14) for (const g of wildGroups(h)) tries.push({ t: 'meld', cards: g });
  }
  for (const m of tries) if (legal(st, i, m)) return m;
  const d = h.filter(c => !whyNotDiscard(st, i, c)).sort((a, b) => keep(st, i, a) - keep(st, i, b));
  return { t: 'discard', card: d[0] };
}

// tempo scaduto: pesca se serve e scarta. Alla seconda volta di fila il posto passa al computer
function timeout(st, i, card) {
  const miss = (st.players[i].miss || 0) + 1;
  if (!st.drawn) st = apply(st, i, { t: 'stock' });
  const ok = st.hands[i].filter(c => !whyNotDiscard(st, i, c)).sort((a, b) => keep(st, i, a) - keep(st, i, b));
  st = apply(st, i, { t: 'discard', card: ok.includes(card) ? card : ok[0] });
  st.last.late = true;
  st.players[i].miss = miss;
  if (miss >= 2) { st.players[i].auto = true; st.players[i].miss = 0; }
  return st;
}

G.Burraco = { timeout, face, isJ, suit, rank, isWild, value, sum, arrange, burraco, team, hasBurraco, deal, newMatch, apply, legal, bot, whyNotDiscard, REFILL };
})(typeof globalThis !== 'undefined' ? globalThis : window);
