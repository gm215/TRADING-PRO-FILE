const assert = require('assert'); const fs = require('fs');
// Run: node tests/sup-acct.test.js  (pulls the supplier account helpers out of index.html)
const src = fs.readFileSync(__dirname + '/../index.html', 'utf8').match(/\/\* sup-acct:start \*\/([\s\S]*?)\/\* sup-acct:end \*\//)[1];
const { supSpread, supLedger } = new Function(src + '; return { supSpread: supSpread, supLedger: supLedger };')();
const rates = { USD: 1, AED: 3.6725, QAR: 3.64 };
// 1 a payment on account fills the oldest shipment first, the rest goes to the next
let sp = supSpread([{ id: 'b', date: '2026-12-10', cur: 'AED', bal: 80000 }, { id: 'a', date: '2026-11-01', cur: 'AED', bal: 60000 }], 100000, 'AED', rates);
assert.deepStrictEqual(sp.pays, [{ id: 'a', amt: 60000 }, { id: 'b', amt: 40000 }]); assert.strictEqual(sp.left, 0);
// 2 exact full payment clears every balance without rounding leftovers, across currencies
sp = supSpread([{ id: 'a', date: '1', cur: 'QAR', bal: 1000 }, { id: 'b', date: '2', cur: 'AED', bal: 500 }], Math.round((1000 / 3.64 * 3.6725 + 500) * 100) / 100, 'AED', rates);
assert.deepStrictEqual(sp.pays, [{ id: 'a', amt: 1000 }, { id: 'b', amt: 500 }]);
// 3 partial payment in AED on a QAR shipment is converted
sp = supSpread([{ id: 'a', date: '1', cur: 'QAR', bal: 1000 }], 100, 'AED', rates);
assert.strictEqual(sp.pays[0].amt, Math.round(100 / 3.6725 * 3.64 * 100) / 100);
// 4 statement: purchases and payments by date, one row per grouped payment, running balance
const L = supLedger([
  { date: '2026-11-01', label: 'Al', due: 60000, cur: 'AED', pays: [{ grp: 'g1', date: '2026-12-15', amt: 60000 }] },
  { date: '2026-12-10', label: 'Cu', due: 80000, cur: 'AED', pays: [{ grp: 'g1', date: '2026-12-15', amt: 40000 }, { date: '2026-12-20', amt: 5000, note: 'cash' }] }
], 'AED', rates);
assert.deepStrictEqual(L.map(e => [e.date, e.kind, e.amt, e.bal]), [['2026-11-01', 'buy', 60000, 60000], ['2026-12-10', 'buy', 80000, 140000], ['2026-12-15', 'pay', 100000, 40000], ['2026-12-20', 'pay', 5000, 35000]]);
// 5 a payment made in dirham on a riyal account keeps what was paid and the rate on the grouped row
const Q = supLedger([{ date: '1', label: 'Al', due: 1000, cur: 'QAR', pays: [{ grp: 'g', date: '2', amt: 600, paid: 605.34, pcur: 'AED', fx: 1.0089 }] }, { date: '1', label: 'Cu', due: 1000, cur: 'QAR', pays: [{ grp: 'g', date: '2', amt: 391.18, paid: 394.66, pcur: 'AED', fx: 1.0089 }] }], 'QAR', rates);
const qp = Q.filter(e => e.kind === 'pay')[0];
assert.strictEqual(qp.amt, 991.18); assert.strictEqual(qp.paid, 1000); assert.strictEqual(qp.pcur, 'AED'); assert.strictEqual(qp.fx, 1.0089); assert.strictEqual(Q[Q.length - 1].bal, 1008.82);
console.log('all ok');
