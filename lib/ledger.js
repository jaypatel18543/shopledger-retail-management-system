const dates = require('./dates');
const {round2} = require('./pricing');
const number = n => Number(n ?? 0);
const balance = c => round2(number(c.openingBalance)+number(c.totalBilled)-number(c.totalSettled));
exports.findCustomer = (db,id) => (db.customers||[]).find(c=>String(c.id)===String(id)) || null;
exports.listCustomers = db => (db.customers||[]).map(c=>({...c, type:c.type||'Retail',gstin:c.gstin||'', creditLimit:number(c.creditLimit??5000),openingBalance:number(c.openingBalance),totalBilled:number(c.totalBilled),totalSettled:number(c.totalSettled),balance:balance(c)}));
exports.chargeOrderToKhata = function(db,id,amount) {
  const c=exports.findCustomer(db,id);
  if(!c) return {ok:false,error:'Customer account not found'};
  const projected=round2(balance(c)+amount);
  if(projected>number(c.creditLimit??5000)) return {ok:false,error:'Khata credit limit exceeded'};
  c.totalBilled=round2(number(c.totalBilled)+amount);
  c.balance=balance(c);
  return {ok:true,customer:c};
};
exports.reverseOrderDebit = function(db,id,amount) {
  const c=exports.findCustomer(db,id);
  if(!c) return;
  c.totalBilled=round2(number(c.totalBilled)-amount);
  c.balance=balance(c);
};
exports.recordSettlement = function(db,id,amount,mode,note) {
  const c=exports.findCustomer(db,id);
  if(!c) return {ok:false,error:'Customer not found'};
  if(typeof amount==='string' && /^\d+(?:\.\d{1,2})?$/.test(amount)) amount=Number(amount);
  if(!Number.isFinite(amount)||amount<=0||amount>1e9||Math.abs(amount*100-Math.round(amount*100))>1e-5) return {ok:false,error:'Enter a valid positive amount (maximum two decimal places)'};
  if(amount>balance(c)) return {ok:false,error:'Settlement exceeds the outstanding balance'};
  if(!['cash','upi','neft'].includes(mode)) return {ok:false,error:'Invalid payment channel'};
  c.totalSettled=round2(number(c.totalSettled)+amount);
  c.balance=balance(c);
  const entry={id:db.nextSettlementId++,customerId:c.id,customerName:c.name,date:dates.today(),amount,mode,note:note||'Khata settlement'};
  (db.settlements ||= []).unshift(entry);
  return {ok:true,settlement:entry,customer:c};
};
