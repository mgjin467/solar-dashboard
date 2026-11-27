import assert from 'node:assert/strict';
import {createInvoiceSmpLookup,invoiceSmpForInterval,invoicePrice} from '../lib/invoiceSmp.mjs';
const lookup=createInvoiceSmpLookup([{month:'2026-05',price:145},{month:'2026-02',price:132},{month:'2026-04',price:''},{month:'2026-01',price:125},{month:'2026-03',price:null}]);
assert.deepEqual(['2025-12','2026-01','2026-02','2026-03','2026-04','2026-05','2026-06'].map(lookup),[null,125,132,132,132,145,145]);
assert.equal(invoicePrice(''),null);assert.equal(invoicePrice('  '),null);assert.equal(invoicePrice(0),0);
assert.equal(invoiceSmpForInterval(lookup,new Date('2026-03-01'),new Date('2026-04-01')),132);
assert.equal(invoiceSmpForInterval(lookup,new Date('2026-04-01'),new Date('2026-06-01')),(132*30+145*31)/61);
assert.equal(invoiceSmpForInterval(lookup,new Date('2025-12-01'),new Date('2026-01-01')),null);
console.log('Invoice SMP carry-forward checks passed');
