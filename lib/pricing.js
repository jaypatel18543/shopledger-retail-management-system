const tax = require('./tax');
const coupons = require('./coupons');
const cents = n => Math.round((Number(n)+Number.EPSILON)*100);
const money = n => n/100;
exports.round2 = n => money(cents(n));
exports.subtotal = items => money(items.reduce((s,i) => s+cents(i.price)*i.qty,0));
exports.discount = coupons.calculateDiscount;
exports.computeTotals = function(items, code) {
  const gross = items.map(i => cents(i.price)*i.qty);
  const sub = gross.reduce((a,b)=>a+b,0);
  const disc = cents(coupons.calculateDiscount(money(sub),code));
  return exports.computeWithDiscount(items, money(disc));
};
// Allocate integer paise using cumulative rounding: line discounts sum exactly to the cart discount.
exports.computeWithDiscount = function(items, storedDiscount) {
  const gross = items.map(i => cents(i.price)*i.qty);
  const sub = gross.reduce((a,b)=>a+b,0);
  const disc = Math.max(0,Math.min(sub,cents(storedDiscount)));
  let cumulative=0, allocated=0, totalTax=0;
  const lines=items.map((it,i)=>{
    cumulative+=gross[i];
    const next=sub?Math.round(cumulative*disc/sub):0;
    const d=next-allocated;
    allocated=next;
    const taxable=gross[i]-d;
    const rate=tax.getRateForItem(it);
    const lineTax=Math.round(taxable*rate);
    totalTax+=lineTax;
    return {id:it.id,name:it.name,hsn:it.hsn||'',gstPercent:rate*100,gross:money(gross[i]),discount:money(d),taxable:money(taxable),tax:money(lineTax),net:money(taxable+lineTax)};
  });
  const amount=money(totalTax);
  return {subtotal:money(sub),discount:money(disc),taxable:money(sub-disc),tax:amount,...tax.splitCgstSgst(amount),total:money(sub-disc+totalTax),lines};
};
