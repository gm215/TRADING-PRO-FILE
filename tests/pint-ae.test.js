const assert = require('assert'); const fs = require('fs');
// Run: node tests/pint-ae.test.js  (pulls the pure builder out of index.html)
const src = fs.readFileSync(__dirname + '/../index.html', 'utf8').match(/\/\* pint-ae:start[^*]*\*\/([\s\S]*?)\/\* pint-ae:end \*\//)[1];
const { pintAeXml } = new Function(src + '; return { pintAeXml: pintAeXml };')();
const base = { no: 'TT-101', uuid: '3f2b8c1e-7a4d-4e2b-9c61-5d0f8a9b2e47', date: '2027-07-02', due: '2027-08-01', supplyDate: '2027-07-01', cur: 'AED', rate: 1, note: 'Reverse charge applies', rcmCode: 'X', ded: 0,
  seller: { tin: '1005357205', trn: '100535720500003', name: 'Technotouch & Co', street: 'Al Qusais', emi: 'DXB', licNo: '123', licAuth: 'DET Dubai', email: 'a@b.c', iban: 'AE07033', accName: 'TT' },
  buyer: { tin: '1000000001', trn: '100000000100003', name: 'Buyer <LLC>', street: 'Ind 13', emi: 'SHJ' },
  lines: [{ name: 'Aluminium scrap', qty: 12.345, price: 6500, hs: '7602' }, { name: 'Copper', qty: 1.2, price: 30000, hs: '7404' }] };
function run(over, name) {
  const d = Object.assign({}, base, over), r = pintAeXml(d); return r;
}
// 1 reverse charge AED: no VAT
let r = run({ cat: 'AE', pct: 5 }, 'ae');
assert.strictEqual(r.vat, 0); assert.strictEqual(r.total, 80242.5 + 36000);
assert(r.xml.includes('<cbc:NatureCode>X</cbc:NatureCode>')); assert(r.xml.includes('Buyer &lt;LLC&gt;'));
// 2 standard 5% with 2% quality deduction
r = run({ cat: 'S', pct: 5, ded: 2, note: '' }, 's');
const lines = 116242.5, allow = Math.round(lines * 2) / 100, taxable = Math.round((lines - allow) * 100) / 100, vat = Math.round(taxable * 5) / 100;
assert.strictEqual(r.vat, vat); assert.strictEqual(r.total, Math.round((taxable + vat) * 100) / 100);
assert(r.xml.includes('<cbc:Percent>5.00</cbc:Percent>')); assert(!r.xml.includes('NatureCode'));
// 3 USD standard
r = run({ cat: 'S', pct: 5, cur: 'USD', rate: 3.6725, lines: [{ name: 'Al', qty: 10, price: 2600.5, hs: '7602' }] }, 'usd');
assert(r.xml.includes('<cbc:TaxCurrencyCode>AED</cbc:TaxCurrencyCode>') && r.xml.includes('<cbc:CalculationRate>3.6725</cbc:CalculationRate>'));
assert(r.xml.includes('<cbc:TaxAmount currencyID="AED">' + (Math.round(1300.25 * 3.6725 * 100) / 100).toFixed(2)));
// 4 non-ton price: qty 1 fallback keeps amounts
r = run({ cat: 'Z', pct: 0, lines: [{ name: 'Lot', qty: 1, price: 1234.56, hs: '7602' }] }, 'z');
assert(r.xml.includes('<cbc:LineExtensionAmount currencyID="AED">1234.56'));
// 5 reverse charge without the provider's goods code: no empty NatureCode
r = run({ cat: 'AE', pct: 5, rcmCode: '' }, 'ae-nocode'); assert(!r.xml.includes('NatureCode'));
console.log('all ok');
