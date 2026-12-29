// Torneo a coppie fisse: calendario, classifiche e tabellone. Solo calcoli: dagli stessi risultati ogni telefono ricava lo stesso torneo.
(function (G) {
'use strict';
const B = G.Burraco;
const TURNI = [[[0, 1], [2, 3]], [[0, 2], [1, 3]], [[0, 3], [1, 2]]]; // in tre turni ognuno incontra gli altri tre
const LETT = 'ABCD';

// numeri casuali sempre uguali a parità di testo
function caso(testo) {
  let h = 2166136261; for (const c of testo) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => { h = (h + 0x6D2B79F5) | 0; let t = Math.imul(h ^ h >>> 15, 1 | h); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
// porta una partita alla fine facendo giocare i computer
function finisci(st, rnd) {
  for (let k = 0; k < 60000 && st.phase !== 'matchEnd'; k++) st = st.phase === 'play' ? B.apply(st, st.turn, B.bot(st, st.turn)) : B.deal(st, rnd);
  return st;
}
const memo = {};
// partita tra soli computer: nessun telefono la gioca, il risultato si calcola
function simula(seme, target) {
  return memo[seme + target] ??= (() => {
    const rnd = caso(seme), st = finisci(B.newMatch({ players: [0, 1, 2, 3].map(i => ({ id: 'r' + i, coins: 0 })), opts: { target, stake: 0, time: 0 } }, rnd), rnd);
    return { s: st.scores, w: st.winner ?? (st.scores[0] >= st.scores[1] ? 0 : 1), h: st.handNo, fin: true };
  })();
}

const meglio = (a, b) => b.v - a.v || b.d - a.d || b.p - a.p || a.ord - b.ord; // vittorie, differenza punti, punti fatti, sorteggio

// T = torneo avviato { seme, opts:{gir,fin,terzo}, coppie:[[{bot}..]..], gironi:[[k..]..] }, R = risultati per partita
function calcola(T, R) {
  const tutte = [], robot = k => T.coppie[k].every(p => p.bot);
  const partita = (id, nome, a, b, finale) => {
    const target = finale ? T.opts.fin : T.opts.gir, m = { id, nome, a, b, finale: !!finale, target, s: null, fin: false, live: false, vince: null, perde: null };
    if (a !== null && b !== null) {
      const r = robot(a) && robot(b) ? simula(T.seme + id, target) : R[id];
      if (r) { m.s = r.s; m.h = r.h; m.fin = !!r.fin; m.live = !r.fin; m.tav = !!r.org; if (r.fin) { m.vince = r.w ? b : a; m.perde = r.w ? a : b; } }
    }
    tutte.push(m); return m;
  };
  const gironi = T.gironi.map((ks, g) => ({ nome: T.gironi.length > 1 ? 'Girone ' + LETT[g] : 'Girone', ks, partite: [], g }));
  TURNI.forEach((tt, r) => gironi.forEach(G => tt.forEach(([x, y], t) => G.partite.push(partita(`g${G.g}-${r}-${t}`, `${G.nome}, turno ${r + 1}`, G.ks[x], G.ks[y])))));
  for (const G of gironi) {
    G.tab = G.ks.map((k, ord) => ({ k, ord, g: 0, v: 0, d: 0, p: 0 }));
    for (const m of G.partite) if (m.fin) {
      const A = G.tab.find(x => x.k === m.a), C = G.tab.find(x => x.k === m.b);
      A.g++; C.g++; (m.vince === m.a ? A : C).v++;
      A.p += m.s[0]; C.p += m.s[1]; A.d += m.s[0] - m.s[1]; C.d += m.s[1] - m.s[0];
    }
    G.tab.sort(meglio); G.finito = G.partite.every(m => m.fin);
  }
  const chiusi = gironi.every(G => G.finito), P = (g, i) => chiusi ? gironi[g].tab[i].k : null, fasi = [];
  let semi;
  const n = gironi.length;
  if (n === 1) semi = [[P(0, 0), P(0, 3)], [P(0, 1), P(0, 2)]];
  else if (n === 2) semi = [[P(0, 0), P(1, 1)], [P(1, 0), P(0, 1)]];
  else if (n === 3) {
    if (!chiusi) semi = [[null, null], [null, null]];
    else {
      const f = gironi.map(G => ({ ...G.tab[0], ord: G.g, gir: G.g })).sort(meglio), s = gironi.map(G => ({ ...G.tab[1], ord: G.g, gir: G.g })).sort(meglio)[0];
      semi = s.gir === f[0].gir ? [[f[0].k, f[2].k], [f[1].k, s.k]] : [[f[0].k, s.k], [f[1].k, f[2].k]]; // la migliore seconda non ritrova subito chi l'ha battuta
    }
  } else {
    const q = [[P(0, 0), P(1, 1)], [P(2, 0), P(3, 1)], [P(1, 0), P(0, 1)], [P(3, 0), P(2, 1)]].map(([a, b], i) => partita('q' + i, 'Quarto di finale', a, b, true));
    fasi.push({ nome: 'Quarti di finale', partite: q });
    semi = [[q[0].vince, q[1].vince], [q[2].vince, q[3].vince]];
  }
  const s = semi.map(([a, b], i) => partita('s' + i, 'Semifinale', a, b, true));
  fasi.push({ nome: 'Semifinali', partite: s });
  const f3 = T.opts.terzo ? partita('f3', 'Finale 3° posto', s[0].perde, s[1].perde, true) : null, f1 = partita('f1', 'Finale', s[0].vince, s[1].vince, true);
  fasi.push({ nome: f3 ? 'Finali' : 'Finale', partite: f3 ? [f1, f3] : [f1] });
  const podio = f1.fin ? [f1.vince, f1.perde, ...(f3 && f3.fin ? [f3.vince] : [])] : null;
  return { gironi, fasi, tutte, chiusi, podio, finito: f1.fin && (!f3 || f3.fin) };
}
// la prossima partita di una coppia; pronta = nessuno dei due deve ancora finirne un'altra
function prossima(C, k) {
  const libera = (x, m) => C.tutte.find(q => !q.fin && (q.a === x || q.b === x)) === m;
  const m = C.tutte.find(q => !q.fin && (q.a === k || q.b === k));
  return m ? { m, pronta: m.a !== null && m.b !== null && libera(m.a, m) && libera(m.b, m) } : null;
}
G.Torneo = { calcola, prossima, simula, finisci, caso, LETT };
})(typeof globalThis !== 'undefined' ? globalThis : window);
