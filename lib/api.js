// Shared, synchronous domain API. The caller supplies an isolated data snapshot and persistence.
const config=require('../config'), inventory=require('./inventory'), orders=require('./orders'), ledger=require('./ledger'), pricing=require('./pricing'), tax=require('./tax'), coupons=require('./coupons'), reports=require('./reports'), dates=require('./dates'), invoice=require('./invoice');
class ApiError extends Error { constructor(status,message){super(message);this.status=status;} }
const fail=(status,message)=>{throw new ApiError(status,message)};
const record=(v,name='Request body')=>{if(!v||typeof v!=='object'||Array.isArray(v))fail(400,name+' must be an object');return v};
const str=(v,label,max=120,defaultValue='')=>{if(v===undefined||v===null)return defaultValue;if(typeof v!=='string'||v.length>max)fail(400,label+' must be text (max '+max+' characters)');return v.trim()};
const choice=(v,values,label,def)=>{v=str(v,label,40,def);if(!values.includes(v))fail(400,'Invalid '+label);return v};
const id=(v,label='ID')=>{if(typeof v==='string'&&/^\d+$/.test(v))v=Number(v);if(!Number.isSafeInteger(v)||v<=0)fail(400,'Invalid '+label);return v};
const response=(status,data,type='application/json')=>({status,data,type});
function audit(db,action,details){(db.auditLog ||= []).unshift({ts:new Date().toISOString(),action,details});db.auditLog=db.auditLog.slice(0,100)}
function resolveItems(db,raw,emptyAllowed=false){
  if(!Array.isArray(raw)||raw.length>100||(!emptyAllowed&&!raw.length))fail(400,'Choose between 1 and 100 cart lines');
  const grouped=new Map();
  for(const row of raw){
    record(row,'Cart line');
    const productId=id(row.id,'product ID');
    const qty=id(row.qty,'quantity');
    if(qty>100000)fail(400,'Quantity is too large');
    const p=inventory.find(db.products,productId);
    if(!p)fail(400,'Unknown product');
    let prior=grouped.get(productId);
    if(prior){prior.qty+=qty;if(prior.qty>100000)fail(400,'Quantity is too large')}
    else grouped.set(productId,{id:p.id,sku:p.sku,name:p.name,hsn:p.hsn,price:p.price,qty,gstPercent:tax.getSlabPercent(p)});
  }
  return [...grouped.values()];
}
function validateCart(db,body,preview=false){
  const items=resolveItems(db,body.items,preview);
  const stock=inventory.check(db.products,items);
  if(!stock.ok)fail(409,stock.msg);
  const code=coupons.normalizeCode(str(body.coupon,'Coupon',40));
  const couponStatus=coupons.validate(code,pricing.subtotal(items));
  if(!preview&&!couponStatus.valid)fail(400,couponStatus.error);
  const totals=pricing.computeTotals(items,couponStatus.valid?code:'');
  return {items,code,couponStatus,totals};
}
exports.handle=function(method,url,body,storage){
  try {
    const pathname=url.pathname, q=url.searchParams;
    const get=method==='GET', post=method==='POST';
    if(!get&&!post)fail(405,'Method not allowed');
    const db=storage.read();
    if(get&&pathname==='/api/products'){
      let list=db.products.map(p=>({...p,sku:p.sku||'SKU-'+p.id,category:p.category||'General',unit:p.unit||'unit',hsn:p.hsn||'',gstPercent:tax.getSlabPercent(p),reserved:p.reserved||0,sellable:inventory.getSellableStock(p),reorderLevel:p.reorderLevel??10}));
      const search=(q.get('search')||'').trim().toLowerCase(),category=(q.get('category')||'all').toLowerCase();
      if(category!=='all')list=list.filter(p=>p.category.toLowerCase()===category);
      if(search)list=list.filter(p=>[p.name,p.sku,p.hsn].some(v=>String(v).toLowerCase().includes(search)));
      return response(200,list);
    }
    if(get&&pathname==='/api/coupons')return response(200,coupons.listActive());
    if(get&&pathname==='/api/customers')return response(200,{customers:ledger.listCustomers(db),settlements:(db.settlements||[]).slice().sort((a,b)=>b.id-a.id).slice(0,25)});
    if(get&&pathname==='/api/reports/dashboard')return response(200,{shop:config.shop,summary:reports.getDashboardSummary(db),recentAudit:(db.auditLog||[]).slice(0,12)});
    if(get&&pathname==='/api/reports/gst-reconciliation')return response(200,reports.getGstReconciliation(db));
    if(get&&pathname==='/api/admin/export')return response(200,db);
    if(get&&pathname==='/api/orders'){
      const status=choice(q.get('status'),['all','completed','pending','cancelled'],'status','all');
      const from=q.get('from')||'', to=q.get('to')||'';
      if((from&&!dates.normalizeDateKey(from))||(to&&!dates.normalizeDateKey(to)))fail(400,'Invalid date filter');
      if(from&&to&&dates.normalizeDateKey(from)>dates.normalizeDateKey(to))fail(400,'Start date must precede end date');
      return response(200,orders.list(db,{status,search:str(q.get('search'),'Search',200),from,to}));
    }
    if(post&&pathname==='/api/pricing/preview'){
      const {totals,couponStatus}=validateCart(db,record(body),true);
      return response(200,{totals,couponStatus});
    }
    if(post&&pathname==='/api/orders'){
      body=record(body);
      const {items,code,totals}=validateCart(db,body);
      const paymentMode=choice(body.paymentMode,['cash','upi','khata'],'payment mode','cash');
      const status=choice(body.status,['completed','pending'],'order status','completed');
      const customerId=body.customerId===null||body.customerId===undefined||body.customerId===''?null:id(body.customerId,'customer ID');
      let customer=str(body.customer,'Customer name',120)||'Walk-in';
      if(customerId){
        const account=ledger.findCustomer(db,customerId);
        if(!account)fail(400,'Unknown customer account');
        customer=account.name;
      }
      if(paymentMode==='khata'){
        if(!customerId)fail(400,'Select a registered Khata account');
        const result=ledger.chargeOrderToKhata(db,customerId,totals.total);
        if(!result.ok)fail(409,result.error);
      }
      inventory.reserve(db.products,items);
      const order=orders.add(db,{customer,customerId,paymentMode,status,items,coupon:code,...totals,pricingLines:totals.lines});
      audit(db,'ORDER_CREATED','Order #'+order.id+' created');
      storage.write(db);
      return response(201,order);
    }
    let match=/^\/api\/orders\/(\d+)(?:\/(cancel|complete))?$/.exec(pathname);
    if(match){
      const order=orders.get(db,id(match[1]));
      if(!order)fail(404,'Order not found');
      if(get&&!match[2])return response(200,order);
      if(post&&match[2]==='cancel'){
        body=record(body);
        const result=orders.cancel(db,order.id,str(body.reason,'Reason',250)||'Cancelled from order desk');
        if(!result.ok)fail(409,result.error);
        audit(db,'ORDER_CANCELLED','Order #'+order.id+' cancelled');
        storage.write(db);return response(200,result.order);
      }
      if(post&&match[2]==='complete'){
        if(order.status!=='pending')fail(409,'Only pending orders can be completed');
        order.status='completed';order.completedAt=dates.today();
        audit(db,'ORDER_COMPLETED','Order #'+order.id+' completed');
        storage.write(db);return response(200,order);
      }
    }
    match=/^\/api\/customers\/(\d+)\/settle$/.exec(pathname);
    if(post&&match){
      body=record(body);
      const result=ledger.recordSettlement(db,id(match[1]),body.amount,choice(body.mode,['cash','upi','neft'],'payment channel','upi'),str(body.note,'Note',250));
      if(!result.ok)fail(400,result.error);
      audit(db,'KHATA_SETTLEMENT','Customer #'+match[1]+' settlement recorded');
      storage.write(db);return response(201,result);
    }
    match=/^\/orders\/(\d+)\/invoice$/.exec(pathname);
    if(get&&match){
      const order=orders.get(db,id(match[1]));
      if(!order)fail(404,'Order not found');
      return response(200,invoice.render(order),'text/html');
    }
    fail(404,'Not found');
  } catch(e) {
    if(e instanceof ApiError)return response(e.status,{error:e.message});
    throw e;
  }
};
