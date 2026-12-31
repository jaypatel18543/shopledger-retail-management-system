(()=>{
'use strict';
const modules={"config.js":function(require,module,exports){
module.exports = {
  port: typeof process !== 'undefined' ? (process.env.PORT || 3000) : 3000,


  shop: {
    name: 'ShopLedger Demo Store',
    tagline: 'Retail and wholesale sample catalog',
    address: 'Demo address • Maharashtra',
    phone: 'Not provided',
    gstin: 'DEMO — NOT A GSTIN',
    stateCode: '27 (Maharashtra)'
  },

  tax: {
    // Fallback rate used before HSN slab migration (Jul 2021)
    defaultRate: 0.18,
    // HSN prefix to GST percentage mapping
    hsnSlabs: {
      '1006': 5,   // Rice & grains
      '0713': 5,   // Pulses & dal
      '1104': 5,   // Poha & flattened grains
      '1512': 5,   // Edible sunflower oil
      '1508': 5,   // Groundnut oil
      '1701': 5,   // Cane jaggery
      '0405': 12,  // Ghee & table butter
      '0904': 12,  // Spices & chilli powder
      '0902': 18,  // Packaged tea
      '0901': 18,  // Coffee blends
      '2106': 18   // Syrups & concentrates
    }
  },

  inventory: {
    defaultReorderLevel: 10,
    allowBackorder: false
  },

  // Note: Vikram moved extended coupon validation rules to lib/coupons.js
  // Kept here for backward compatibility with older scripts
  coupons: {
    SAVE10: {
      type: 'percent',
      value: 10,
      minOrder: 500,
      maxDiscount: 150,
      active: true,
      description: '10% off on orders above ₹500 (max ₹150)'
    },
    FLAT50: {
      type: 'flat',
      value: 50,
      minOrder: 300,
      maxDiscount: 50,
      active: true,
      description: 'Flat ₹50 off on orders above ₹300'
    },
    WELCOME: {
      type: 'percent',
      value: 5,
      minOrder: 0,
      maxDiscount: 100,
      active: true,
      description: '5% welcome discount (up to ₹100)'
    },
    WHOLESALE15: {
      type: 'percent',
      value: 15,
      minOrder: 2000,
      maxDiscount: 400,
      active: true,
      description: '15% off bulk orders above ₹2,000 (max ₹400)'
    },
    DIWALI20: {
      type: 'percent',
      value: 20,
      minOrder: 1000,
      maxDiscount: 250,
      active: false,
      description: 'Expired festive promo'
    }
  }
};

},
"lib/api.js":function(require,module,exports){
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

},
"lib/inventory.js":function(require,module,exports){
var config = require('../config');

function find(products, id) {
  for (var i = 0; i < products.length; i++) {
    if (String(products[i].id) === String(id)) return products[i];
  }
  return null;
}

exports.find = find;

// Vikram (2021-06): sellable stock excludes units held for wholesale quotes
function getSellableStock(product) {
  if (!product) return 0;
  var reserved = Number(product.reserved || 0);
  return Math.max(0, Number(product.stock || 0) - reserved);
}

exports.getSellableStock = getSellableStock;

// returns {ok: true} or {ok: false, msg: '...'}
exports.check = function (products, items) {
  var grouped = new Map();
  for (var item of items) {
    if (!Number.isSafeInteger(item.qty) || item.qty < 1) return {ok:false,msg:"Invalid quantity"};
    grouped.set(String(item.id), (grouped.get(String(item.id)) || 0) + item.qty);
  }
  for (var [id, qty] of grouped) {
    var p = find(products, id);
    if (!p) return { ok: false, msg: 'Unknown product ' + id };

    var sellable = getSellableStock(p);
    // Allow the last sellable unit; reserved wholesale units remain protected.
    if (qty > sellable) {
      return {
        ok: false,
        msg: p.name + ' is out of stock (' + sellable + ' sellable available)'
      };
    }
  }
  return { ok: true };
};

// Deducts committed order quantities from physical stock
exports.reserve = function (products, items) {
  for (var i = 0; i < items.length; i++) {
    var p = find(products, items[i].id);
    if (p) {
      p.stock -= Number(items[i].qty);
    }
  }
};

// Restore committed physical units; wholesale holds are unchanged.
exports.release = function (products, items) {
  for (var i = 0; i < items.length; i++) {
    var p = find(products, items[i].id);
    if (!p) continue;
    p.stock = Number(p.stock) + Number(items[i].qty);
  }
};

exports.summarize = function (products) {
  var totalSkus = products.length;
  var outOfStockCount = 0;
  var lowStockCount = 0;
  var totalValuation = 0;

  for (var i = 0; i < products.length; i++) {
    var p = products[i];
    var sellable = getSellableStock(p);
    var reorder = p.reorderLevel ?? config.inventory.defaultReorderLevel;

    totalValuation += Number(p.stock || 0) * Number(p.price || 0);
    if (sellable === 0) {
      outOfStockCount++;
    } else if (sellable <= reorder) {
      lowStockCount++;
    }
  }

  return {
    totalSkus: totalSkus,
    outOfStockCount: outOfStockCount,
    lowStockCount: lowStockCount,
    totalValuation: Math.round(totalValuation * 100) / 100
  };
};

},
"lib/orders.js":function(require,module,exports){
var dates = require('./dates');
var inventory = require('./inventory');
var ledger = require('./ledger');

exports.add = function (db, orderData) {
  var order = {
    id: db.nextOrderId++,
    date: orderData.date || dates.today(),
    customer: orderData.customer || 'Walk-in',
    customerId: orderData.customerId || null,
    paymentMode: orderData.paymentMode || 'cash',
    status: orderData.status || 'completed',
    items: orderData.items || [],
    coupon: orderData.coupon || '',
    subtotal: orderData.subtotal,
    discount: orderData.discount,
    tax: orderData.tax,
    total: orderData.total,
    pricingVersion: 2,
    pricingLines: orderData.pricingLines
  };

  db.orders.push(order);
  return order;
};

exports.get = function (db, id) {
  for (var i = 0; i < db.orders.length; i++) {
    if (String(db.orders[i].id) === String(id)) return db.orders[i];
  }
  return null;
};

// Added Aug 2021 (Rohit): cancel an order and release its inventory
exports.cancel = function (db, id, reason) {
  var order = exports.get(db, id);
  if (!order) return { ok: false, error: 'Order not found' };
  if (order.status === 'cancelled') {
    return { ok: false, error: 'Order #' + order.id + ' is already cancelled' };
  }

  order.status = 'cancelled';
  order.cancelledAt = dates.today();
  order.cancelReason = reason || 'Cancelled by operator';

  // Return items to stock
  inventory.release(db.products, order.items);

  // If billed to customer khata, reverse the debit on their credit account
  if (order.paymentMode === 'khata' && order.customerId) {
    ledger.reverseOrderDebit(db, order.customerId, order.total);
  }

  return { ok: true, order: order };
};

// Lists orders with optional search, status, and date range filters (newest first)
exports.list = function (db, filters) {
  var opts = filters || {};
  var list = db.orders.slice();

  if (opts.status && opts.status !== 'all') {
    list = list.filter(function (o) {
      return (o.status || 'completed') === opts.status;
    });
  }

  if (opts.search) {
    var q = String(opts.search).toLowerCase().trim();
    list = list.filter(function (o) {
      var idMatch = String(o.id).indexOf(q) !== -1;
      var custMatch = String(o.customer || 'Walk-in').toLowerCase().indexOf(q) !== -1;
      var couponMatch = String(o.coupon || '').toLowerCase().indexOf(q) !== -1;
      return idMatch || custMatch || couponMatch;
    });
  }

  if (opts.from) {
    var fromKey = dates.normalizeDateKey(opts.from);
    list = list.filter(function (o) {
      return dates.normalizeDateKey(o.date) >= fromKey;
    });
  }

  if (opts.to) {
    var toKey = dates.normalizeDateKey(opts.to);
    list = list.filter(function (o) {
      return dates.normalizeDateKey(o.date) <= toKey;
    });
  }

  // newest first
  return list.sort(function (a, b) {
    return dates.normalizeDateKey(b.date).localeCompare(dates.normalizeDateKey(a.date)) || b.id - a.id;
  });
};

},
"lib/ledger.js":function(require,module,exports){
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

},
"lib/pricing.js":function(require,module,exports){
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

},
"lib/tax.js":function(require,module,exports){
var config = require('../config');

function round2(n) {
  return Math.round((Number(n) + 1e-9) * 100) / 100;
}

exports.round2 = round2;

// Resolves the GST rate (as a decimal, e.g. 0.05, 0.12, 0.18) for a product or order line item
exports.getRateForItem = function (item) {
  if (!item) return config.tax.defaultRate;

  if (typeof item.gstPercent === 'number' && Number.isFinite(item.gstPercent) && item.gstPercent >= 0 && item.gstPercent <= 100) return item.gstPercent / 100;

  if (typeof item.gstRate === 'number' && Number.isFinite(item.gstRate) && item.gstRate >= 0 && item.gstRate <= 100) {
    return item.gstRate > 1 ? item.gstRate / 100 : item.gstRate;
  }

  if (item.hsn && config.tax.hsnSlabs && Object.hasOwn(config.tax.hsnSlabs, String(item.hsn).slice(0,4))) {
    return config.tax.hsnSlabs[String(item.hsn).slice(0,4)] / 100;
  }

  return config.tax.defaultRate;
};

exports.getSlabPercent = function (item) {
  return Math.round(exports.getRateForItem(item) * 100);
};

// Intra-state Maharashtra supply splits GST equally into CGST + SGST
exports.splitCgstSgst = function (taxAmount) {
  var half = round2(taxAmount / 2);
  var remainder = round2(taxAmount - half);
  return {
    cgst: half,
    sgst: remainder
  };
};

},
"lib/coupons.js":function(require,module,exports){
var config = require('../config');

function round2(n) {
  return Math.round((Number(n) + 1e-9) * 100) / 100;
}

exports.normalizeCode = function (code) {
  if (!code) return '';
  return String(code).trim().toUpperCase();
};

exports.getCoupon = function (code) {
  var clean = exports.normalizeCode(code);
  if (!clean) return null;
  var c = Object.hasOwn(config.coupons, clean) ? config.coupons[clean] : null;
  if (!c || c.active === false) return null;
  return {
    code: clean,
    type: c.type,
    value: c.value,
    minOrder: c.minOrder || 0,
    maxDiscount: c.maxDiscount || null,
    description: c.description || ''
  };
};

exports.validate = function (code, subtotal) {
  var clean = exports.normalizeCode(code);
  if (!clean) return { valid: true, code: '', discount: 0 };

  var c = Object.hasOwn(config.coupons, clean) ? config.coupons[clean] : null;
  if (!c) {
    return { valid: false, error: 'Invalid coupon code: ' + clean };
  }
  if (c.active === false) {
    return { valid: false, error: 'Coupon ' + clean + ' has expired' };
  }
  if (c.minOrder && subtotal < c.minOrder) {
    return {
      valid: false,
      error: 'Coupon ' + clean + ' requires a minimum order subtotal of ₹' + c.minOrder
    };
  }

  var disc = exports.calculateDiscount(subtotal, clean);
  return {
    valid: true,
    code: clean,
    discount: disc,
    coupon: c
  };
};

exports.calculateDiscount = function (subtotal, code) {
  var c = exports.getCoupon(code);
  if (!c || subtotal <= 0) return 0;
  if (c.minOrder && subtotal < c.minOrder) return 0;

  var disc = 0;
  if (c.type === 'percent') {
    disc = (subtotal * c.value) / 100;
    if (c.maxDiscount && disc > c.maxDiscount) {
      disc = c.maxDiscount;
    }
  } else if (c.type === 'flat') {
    disc = Math.min(c.value, subtotal);
  }

  return round2(Math.min(disc, subtotal));
};

exports.listActive = function () {
  var result = [];
  var keys = Object.keys(config.coupons || {});
  for (var i = 0; i < keys.length; i++) {
    var k = keys[i];
    var c = config.coupons[k];
    if (c && c.active !== false) {
      result.push({
        code: k,
        type: c.type,
        value: c.value,
        minOrder: c.minOrder || 0,
        maxDiscount: c.maxDiscount || null,
        description: c.description || ''
      });
    }
  }
  return result;
};

},
"lib/reports.js":function(require,module,exports){
var inventory = require('./inventory');
var ledger = require('./ledger');
var invoice = require('./invoice');

function round2(n) {
  return Math.round((Number(n) + 1e-9) * 100) / 100;
}

exports.getDashboardSummary = function (db) {
  var orders = db.orders || [];
  var activeOrders = orders.filter(function (o) {
    return (o.status || 'completed') !== 'cancelled';
  });

  var grossRevenue = 0;
  var totalTaxCollected = 0;
  var totalDiscountGiven = 0;
  var pendingCount = 0;
  var cancelledCount = 0;

  for (var i = 0; i < orders.length; i++) {
    var o = orders[i];
    if (o.status === 'cancelled') {
      cancelledCount++;
      continue;
    }
    if (o.status === 'pending') { pendingCount++; }
    grossRevenue += Number(o.total || 0);
    totalTaxCollected += Number(o.tax || 0);
    totalDiscountGiven += Number(o.discount || 0);
  }

  var customers = ledger.listCustomers(db);
  var totalKhataReceivable = 0;
  for (var j = 0; j < customers.length; j++) {
    totalKhataReceivable += Math.max(0,Number(customers[j].balance || 0));
  }

  var invSummary = inventory.summarize(db.products || []);
  var recon = exports.getGstReconciliation(db);

  return {
    grossRevenue: round2(grossRevenue),
    totalTaxCollected: round2(totalTaxCollected),
    totalDiscountGiven: round2(totalDiscountGiven),
    totalOrders: orders.length,
    activeOrdersCount: activeOrders.length,
    pendingCount: pendingCount,
    cancelledCount: cancelledCount,
    totalKhataReceivable: round2(totalKhataReceivable),
    inventory: invSummary,
    reconciliationMismatchCount: recon.mismatchCount,
    reconciliationTotalDelta: recon.totalDelta
  };
};

// Compares stored Order Ledger figures (pricing.js) against Accountant Invoice figures (invoice.js)
exports.getGstReconciliation = function (db) {
  var orders = db.orders || [];
  var rows = [];
  var mismatchCount = 0;
  var totalDelta = 0;

  for (var i = 0; i < orders.length; i++) {
    var o = orders[i];
    if (o.status === 'cancelled') continue;

    var inv = invoice.computeInvoiceFigures(o);
    var delta = round2(inv.total - Number(o.total || 0));
    var taxDelta = round2(inv.tax - Number(o.tax || 0));
    var matched = Math.abs(delta) < 0.01 && Math.abs(taxDelta) < 0.01 && Math.abs(round2(inv.subtotal - Number(o.subtotal))) < 0.01 && Math.abs(round2(inv.discount - Number(o.discount))) < 0.01;

    if (!matched) {
      mismatchCount++;
      totalDelta = round2(totalDelta + Math.abs(delta));
    }

    rows.push({
      orderId: o.id,
      date: o.date,
      customer: o.customer || 'Walk-in',
      coupon: o.coupon || '',
      ledgerSubtotal: round2(o.subtotal),
      ledgerDiscount: round2(o.discount),
      ledgerTax: round2(o.tax),
      ledgerTotal: round2(o.total),
      invoiceDiscount: inv.discount,
      invoiceTax: inv.tax,
      invoiceTotal: inv.total,
      delta: delta,
      matched: matched
    });
  }

  return {
    totalChecked: rows.length,
    mismatchCount: mismatchCount,
    totalDelta: totalDelta,
    rows: rows
  };
};

},
"lib/dates.js":function(require,module,exports){
const formatter = new Intl.DateTimeFormat('en-GB', {timeZone:'Asia/Kolkata', day:'2-digit', month:'2-digit', year:'numeric'});
exports.today = () => formatter.format(new Date());
exports.normalizeDateKey = function(value) {
  if (typeof value !== 'string') return '';
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const indian = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  if (!iso && !indian) return '';
  const [year, month, day] = iso ? iso.slice(1) : [indian[3],indian[2],indian[1]];
  const key = year+'-'+month+'-'+day;
  const d = new Date(key+'T00:00:00Z');
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0,10)===key ? key : '';
};
exports.getFiscalYear = function(value) {
  const key=exports.normalizeDateKey(value);
  if(!key) return null;
  const year=Number(key.slice(0,4))-(Number(key.slice(5,7))<4?1:0);
  return 'FY'+String(year).slice(-2)+'-'+String(year+1).slice(-2);
};

},
"lib/invoice.js":function(require,module,exports){
var config = require('../config');

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function round2(n) {
  return Math.round((Number(n) + 1e-9) * 100) / 100;
}

// added for the accountant, 2021-11 (Neha)
const pricing = require('./pricing');
// Historical discounts are preserved; any legacy tax discrepancy is surfaced, not overwritten.
exports.computeInvoiceFigures = function(order) {
  const calc = pricing.computeWithDiscount(order.items || [], Number(order.discount || 0));
  const rows = (order.items || []).map((it,i)=>({
    name:it.name, sku:it.sku || '-', hsn:it.hsn || '-', qty:Number(it.qty),
    price:Number(it.price), gstPercent:calc.lines[i].gstPercent, line:calc.lines[i].gross,
    lineTax:calc.lines[i].tax, discount:calc.lines[i].discount
  }));
  return {...calc, rows};
};

exports.render = function (order) {
  var calc = exports.computeInvoiceFigures(order);
  var rowsHtml = '';

  calc.rows.forEach(function (r, idx) {
    rowsHtml += '<tr>' +
      '<td>' + (idx + 1) + '</td>' +
      '<td><strong>' + esc(r.name) + '</strong><div style="font-size:11px;color:#64748b">SKU: ' + esc(r.sku) + '</div></td>' +
      '<td>' + esc(r.hsn) + '</td>' +
      '<td class="r">' + r.qty + '</td>' +
      '<td class="r">₹' + r.price.toFixed(2) + '</td>' +
      '<td class="r">' + r.gstPercent + '%</td>' +
      '<td class="r">₹' + r.lineTax.toFixed(2) + '</td>' +
      '<td class="r"><strong>₹' + r.line.toFixed(2) + '</strong></td>' +
      '</tr>';
  });

  var ledgerDiff = round2(calc.total - Number(order.total || 0));
  var mismatchBanner = '';
  if (Math.abs(ledgerDiff) >= 0.01 || Math.abs(round2(calc.tax - Number(order.tax))) >= 0.01 || Math.abs(round2(calc.subtotal - Number(order.subtotal))) >= 0.01 || Math.abs(round2(calc.discount - Number(order.discount))) >= 0.01) {
    mismatchBanner = '<div class="warn-box">' +
      '<strong>Accountant Reconciliation Notice:</strong> Invoice computed total (₹' + calc.total.toFixed(2) + ') ' +
      'versus Order Ledger recorded total (₹' + Number(order.total).toFixed(2) + ') (variance ' +
      (ledgerDiff > 0 ? '+₹' : '-₹') + Math.abs(ledgerDiff).toFixed(2) + '). Review historical tax and discount components.' +
      '</div>';
  }

  return '<!doctype html><html><head><meta charset="utf-8">' +
    '<title>Tax Invoice #' + esc(order.id) + ' - ' + esc(config.shop.name) + '</title>' +
    '<style>' +
    'body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;background:#f1f5f9;color:#0f172a;margin:0;padding:32px 16px}' +
    '.sheet{max-width:780px;margin:0 auto;background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:32px;box-shadow:0 4px 12px rgba(15,23,42,0.06)}' +
    '.hdr{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #0f172a;padding-bottom:18px;margin-bottom:20px}' +
    '.shop-title{font-size:22px;font-weight:700;margin:0 0 4px 0;color:#0f172a}' +
    '.meta{font-size:13px;color:#475569;line-height:1.5}' +
    '.badge{display:inline-block;padding:4px 10px;border-radius:4px;font-size:11px;font-weight:700;text-transform:uppercase;background:#e2e8f0;color:#1e293b}' +
    '.info-grid{display:flex;justify-content:space-between;background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;padding:14px 18px;margin-bottom:20px;font-size:13px}' +
    'table{width:100%;border-collapse:collapse;font-size:13px;margin-bottom:20px}' +
    'th{background:#f1f5f9;color:#334155;font-weight:600;text-transform:uppercase;font-size:11px;letter-spacing:0.03em;padding:10px 8px;border-bottom:2px solid #cbd5e1;text-align:left}' +
    'td{padding:10px 8px;border-bottom:1px solid #e2e8f0;vertical-align:top}' +
    '.r{text-align:right}' +
    '.totals-wrap{display:flex;justify-content:flex-end}' +
    '.totals-table{width:320px;font-size:13px}' +
    '.totals-table td{padding:6px 8px;border-bottom:1px solid #f1f5f9}' +
    '.totals-table tr.grand td{font-size:16px;font-weight:700;border-top:2px solid #0f172a;border-bottom:none;padding-top:10px}' +
    '.warn-box{margin-top:20px;padding:12px 16px;background:#fef2f2;border:1px solid #fecaca;border-left:4px solid #dc2626;color:#991b1b;font-size:13px;border-radius:4px}' +
    '.actions{margin-top:24px;padding-top:16px;border-top:1px dashed #cbd5e1;display:flex;justify-content:space-between;align-items:center;font-size:12px;color:#64748b}' +
    '.btn-print{background:#0f172a;color:#fff;border:none;padding:8px 16px;border-radius:5px;cursor:pointer;font-size:13px;font-weight:600}' +
    '@media print{body{background:#fff;padding:0}.sheet{border:none;box-shadow:none;padding:0}.btn-print{display:none}}' +
    '</style></head><body>' +
    '<div class="sheet">' +
    '<div class="hdr">' +
    '<div><h1 class="shop-title">' + esc(config.shop.name) + '</h1>' +
    '<div class="meta">' + esc(config.shop.address) + '<br>Phone: ' + esc(config.shop.phone) + '<br><strong>GSTIN: ' + esc(config.shop.gstin) + '</strong> &middot; State: ' + esc(config.shop.stateCode) + '</div></div>' +
    '<div style="text-align:right"><span class="badge">Tax Invoice</span>' +
    '<h2 style="margin:8px 0 2px 0;font-size:18px">INV-' + esc(order.id) + '</h2>' +
    '<div class="meta">Date: ' + esc(order.date) + '<br>Status: ' + esc((order.status || 'completed').toUpperCase()) + '</div></div>' +
    '</div>' +
    '<div class="info-grid">' +
    '<div><strong>Billed To:</strong><br>' + esc(order.customer || 'Walk-in Customer') + '</div>' +
    '<div><strong>Payment Mode:</strong><br>' + esc((order.paymentMode || 'cash').toUpperCase()) + '</div>' +
    '<div><strong>Promo Applied:</strong><br>' + (order.coupon ? esc(order.coupon) : 'None') + '</div>' +
    '</div>' +
    '<table><thead><tr><th>#</th><th>Item Description</th><th>HSN</th><th class="r">Qty</th><th class="r">Rate</th><th class="r">GST %</th><th class="r">GST Amt</th><th class="r">Line Gross</th></tr></thead>' +
    '<tbody>' + rowsHtml + '</tbody></table>' +
    '<div class="totals-wrap"><table class="totals-table">' +
    '<tr><td>Gross Subtotal</td><td class="r">₹' + calc.subtotal.toFixed(2) + '</td></tr>' +
    '<tr><td>CGST</td><td class="r">₹' + calc.cgst.toFixed(2) + '</td></tr><tr><td>SGST</td><td class="r">₹' + calc.sgst.toFixed(2) + '</td></tr>' +
    (calc.discount ? '<tr><td>Coupon Discount (' + esc(order.coupon) + ')</td><td class="r" style="color:#16a34a">-₹' + calc.discount.toFixed(2) + '</td></tr>' : '') +
    '<tr class="grand"><td>Invoice Total</td><td class="r">₹' + calc.total.toFixed(2) + '</td></tr>' +
    '</table></div>' +
    mismatchBanner +
    '<div class="actions">' +
    '<span>Computer-generated invoice preview • Verify tax details before use</span>' +
    '<button class="btn-print" id="print-invoice">Print Invoice</button>' +
    '</div>' +
    '</div><script src="/js/invoice-print.js"></script></body></html>';
};

}},cache={};
function load(file){
  if(cache[file])return cache[file].exports;
  const module={exports:{}};cache[file]=module;
  const require=rel=>{
    const parts=file.split('/');parts.pop();
    rel.split('/').forEach(p=>{if(p==='..')parts.pop();else if(p!=='.')parts.push(p)});
    let resolved=parts.join('/');if(!resolved.endsWith('.js'))resolved+='.js';
    if(!modules[resolved])throw Error('Unknown module');
    return load(resolved);
  };
  modules[file](require,module,module.exports);return module.exports;
}
const seed={
  "products": [
    {
      "id": 1,
      "sku": "GRN-001",
      "name": "Indrayani Basmati Rice 5kg",
      "category": "Staples & Grains",
      "unit": "bag",
      "hsn": "1006",
      "price": 640,
      "stock": 28,
      "reserved": 2,
      "reorderLevel": 10
    },
    {
      "id": 2,
      "sku": "GRN-002",
      "name": "Unpolished Toor Dal 1kg",
      "category": "Staples & Grains",
      "unit": "pkt",
      "hsn": "0713",
      "price": 165,
      "stock": 41,
      "reserved": 0,
      "reorderLevel": 15
    },
    {
      "id": 3,
      "sku": "GRN-003",
      "name": "Kolhapuri Thick Poha 500g",
      "category": "Staples & Grains",
      "unit": "pkt",
      "hsn": "1104",
      "price": 48,
      "stock": 19,
      "reserved": 0,
      "reorderLevel": 20
    },
    {
      "id": 4,
      "sku": "OIL-001",
      "name": "Cold-Pressed Sunflower Oil 1L",
      "category": "Oils & Spices",
      "unit": "btl",
      "hsn": "1512",
      "price": 190,
      "stock": 15,
      "reserved": 3,
      "reorderLevel": 12
    },
    {
      "id": 5,
      "sku": "OIL-002",
      "name": "Cold-Pressed Groundnut Oil 5L",
      "category": "Oils & Spices",
      "unit": "jar",
      "hsn": "1508",
      "price": 1120,
      "stock": 6,
      "reserved": 1,
      "reorderLevel": 8
    },
    {
      "id": 6,
      "sku": "DRY-001",
      "name": "A2 Gir Cow Ghee 500ml",
      "category": "Dairy & Ghee",
      "unit": "jar",
      "hsn": "0405",
      "price": 450,
      "stock": 1,
      "reserved": 0,
      "reorderLevel": 5
    },
    {
      "id": 7,
      "sku": "DRY-002",
      "name": "Pasteurized Table Butter 500g",
      "category": "Dairy & Ghee",
      "unit": "box",
      "hsn": "0405",
      "price": 260,
      "stock": 22,
      "reserved": 0,
      "reorderLevel": 10
    },
    {
      "id": 8,
      "sku": "BEV-001",
      "name": "Assam CTC Masala Chai 250g",
      "category": "Beverages & Packaged",
      "unit": "pkt",
      "hsn": "0902",
      "price": 140,
      "stock": 36,
      "reserved": 0,
      "reorderLevel": 15
    },
    {
      "id": 9,
      "sku": "BEV-002",
      "name": "Filter Coffee Decoction Blend 500g",
      "category": "Beverages & Packaged",
      "unit": "pkt",
      "hsn": "0901",
      "price": 310,
      "stock": 11,
      "reserved": 0,
      "reorderLevel": 8
    },
    {
      "id": 10,
      "sku": "GRN-004",
      "name": "Organic Kolhapuri Jaggery 1kg",
      "category": "Staples & Grains",
      "unit": "block",
      "hsn": "1701",
      "price": 85,
      "stock": 0,
      "reserved": 0,
      "reorderLevel": 15
    },
    {
      "id": 11,
      "sku": "SPC-001",
      "name": "Byadgi Kashmiri Chilli Powder 500g",
      "category": "Oils & Spices",
      "unit": "pkt",
      "hsn": "0904",
      "price": 220,
      "stock": 5,
      "reserved": 2,
      "reorderLevel": 10
    },
    {
      "id": 12,
      "sku": "BEV-003",
      "name": "Kokum Sherbet Concentrate 750ml",
      "category": "Beverages & Packaged",
      "unit": "btl",
      "hsn": "2106",
      "price": 180,
      "stock": 14,
      "reserved": 0,
      "reorderLevel": 6
    }
  ],
  "customers": [
    {
      "id": 1,
      "name": "Sample Retail A",
      "type": "Retail",
      "creditLimit": 5000,
      "openingBalance": 550,
      "phone": "Not provided",
      "gstin": "",
      "totalBilled": 1706.25,
      "totalSettled": 300,
      "balance": 1956.25
    },
    {
      "id": 2,
      "name": "Sample Retail B",
      "type": "Retail",
      "creditLimit": 4000,
      "openingBalance": 120,
      "phone": "Not provided",
      "gstin": "",
      "totalBilled": 0,
      "totalSettled": 0
    },
    {
      "id": 3,
      "name": "Sample Wholesale C",
      "type": "Wholesale",
      "creditLimit": 15000,
      "openingBalance": 2200,
      "phone": "Not provided",
      "gstin": "",
      "totalBilled": 2127.72,
      "totalSettled": 1000,
      "balance": 3327.72
    },
    {
      "id": 4,
      "name": "Sample Wholesale D",
      "type": "Wholesale",
      "creditLimit": 25000,
      "openingBalance": 900,
      "phone": "Not provided",
      "gstin": "",
      "totalBilled": 729.41,
      "totalSettled": 0,
      "balance": 1629.41
    }
  ],
  "orders": [
    {
      "id": 1001,
      "date": "20/12/2026",
      "customer": "Sample Retail A",
      "customerId": 1,
      "paymentMode": "khata",
      "status": "completed",
      "items": [
        {
          "id": 1,
          "sku": "GRN-001",
          "name": "Indrayani Basmati Rice 5kg",
          "hsn": "1006",
          "price": 640,
          "qty": 2,
          "gstPercent": 5
        },
        {
          "id": 2,
          "sku": "GRN-002",
          "name": "Unpolished Toor Dal 1kg",
          "hsn": "0713",
          "price": 165,
          "qty": 3,
          "gstPercent": 5
        }
      ],
      "coupon": "SAVE10",
      "subtotal": 1775,
      "discount": 150,
      "tax": 81.25,
      "total": 1706.25,
      "pricingVersion": 2,
      "pricingLines": [
        {
          "id": 1,
          "name": "Indrayani Basmati Rice 5kg",
          "hsn": "1006",
          "gstPercent": 5,
          "gross": 1280,
          "discount": 108.17,
          "taxable": 1171.83,
          "tax": 58.59,
          "net": 1230.42
        },
        {
          "id": 2,
          "name": "Unpolished Toor Dal 1kg",
          "hsn": "0713",
          "gstPercent": 5,
          "gross": 495,
          "discount": 41.83,
          "taxable": 453.17,
          "tax": 22.66,
          "net": 475.83
        }
      ]
    },
    {
      "id": 1002,
      "date": "22/12/2026",
      "customer": "Sample Retail B",
      "customerId": 2,
      "paymentMode": "upi",
      "status": "completed",
      "items": [
        {
          "id": 8,
          "sku": "BEV-001",
          "name": "Assam CTC Masala Chai 250g",
          "hsn": "0902",
          "price": 140,
          "qty": 4,
          "gstPercent": 18
        },
        {
          "id": 4,
          "sku": "OIL-001",
          "name": "Cold-Pressed Sunflower Oil 1L",
          "hsn": "1512",
          "price": 190,
          "qty": 1,
          "gstPercent": 5
        }
      ],
      "coupon": "WELCOME",
      "subtotal": 750,
      "discount": 37.5,
      "tax": 104.79,
      "total": 817.29,
      "pricingVersion": 2,
      "pricingLines": [
        {
          "id": 8,
          "name": "Assam CTC Masala Chai 250g",
          "hsn": "0902",
          "gstPercent": 18,
          "gross": 560,
          "discount": 28,
          "taxable": 532,
          "tax": 95.76,
          "net": 627.76
        },
        {
          "id": 4,
          "name": "Cold-Pressed Sunflower Oil 1L",
          "hsn": "1512",
          "gstPercent": 5,
          "gross": 190,
          "discount": 9.5,
          "taxable": 180.5,
          "tax": 9.03,
          "net": 189.53
        }
      ]
    },
    {
      "id": 1003,
      "date": "24/12/2026",
      "customer": "Sample Wholesale C",
      "customerId": 3,
      "paymentMode": "khata",
      "status": "pending",
      "items": [
        {
          "id": 5,
          "sku": "OIL-002",
          "name": "Cold-Pressed Groundnut Oil 5L",
          "hsn": "1508",
          "price": 1120,
          "qty": 2,
          "gstPercent": 5
        },
        {
          "id": 3,
          "sku": "GRN-003",
          "name": "Kolhapuri Thick Poha 500g",
          "hsn": "1104",
          "price": 48,
          "qty": 3,
          "gstPercent": 5
        }
      ],
      "coupon": "WHOLESALE15",
      "subtotal": 2384,
      "discount": 357.6,
      "tax": 101.32,
      "total": 2127.72,
      "pricingVersion": 2,
      "pricingLines": [
        {
          "id": 5,
          "name": "Cold-Pressed Groundnut Oil 5L",
          "hsn": "1508",
          "gstPercent": 5,
          "gross": 2240,
          "discount": 336,
          "taxable": 1904,
          "tax": 95.2,
          "net": 1999.2
        },
        {
          "id": 3,
          "name": "Kolhapuri Thick Poha 500g",
          "hsn": "1104",
          "gstPercent": 5,
          "gross": 144,
          "discount": 21.6,
          "taxable": 122.4,
          "tax": 6.12,
          "net": 128.52
        }
      ]
    },
    {
      "id": 1004,
      "date": "27/12/2026",
      "customer": "Walk-in",
      "customerId": null,
      "paymentMode": "cash",
      "status": "completed",
      "items": [
        {
          "id": 7,
          "sku": "DRY-002",
          "name": "Pasteurized Table Butter 500g",
          "hsn": "0405",
          "price": 260,
          "qty": 2,
          "gstPercent": 12
        },
        {
          "id": 9,
          "sku": "BEV-002",
          "name": "Filter Coffee Decoction Blend 500g",
          "hsn": "0901",
          "price": 310,
          "qty": 1,
          "gstPercent": 18
        }
      ],
      "coupon": "FLAT50",
      "subtotal": 830,
      "discount": 50,
      "tax": 111.08,
      "total": 891.08,
      "pricingVersion": 2,
      "pricingLines": [
        {
          "id": 7,
          "name": "Pasteurized Table Butter 500g",
          "hsn": "0405",
          "gstPercent": 12,
          "gross": 520,
          "discount": 31.33,
          "taxable": 488.67,
          "tax": 58.64,
          "net": 547.31
        },
        {
          "id": 9,
          "name": "Filter Coffee Decoction Blend 500g",
          "hsn": "0901",
          "gstPercent": 18,
          "gross": 310,
          "discount": 18.67,
          "taxable": 291.33,
          "tax": 52.44,
          "net": 343.77
        }
      ]
    },
    {
      "id": 1005,
      "date": "30/12/2026",
      "customer": "Sample Wholesale D",
      "customerId": 4,
      "paymentMode": "khata",
      "status": "completed",
      "items": [
        {
          "id": 12,
          "sku": "BEV-003",
          "name": "Kokum Sherbet Concentrate 750ml",
          "hsn": "2106",
          "price": 180,
          "qty": 3,
          "gstPercent": 18
        },
        {
          "id": 2,
          "sku": "GRN-002",
          "name": "Unpolished Toor Dal 1kg",
          "hsn": "0713",
          "price": 165,
          "qty": 1,
          "gstPercent": 5
        }
      ],
      "coupon": "SAVE10",
      "subtotal": 705,
      "discount": 70.5,
      "tax": 94.91,
      "total": 729.41,
      "pricingVersion": 2,
      "pricingLines": [
        {
          "id": 12,
          "name": "Kokum Sherbet Concentrate 750ml",
          "hsn": "2106",
          "gstPercent": 18,
          "gross": 540,
          "discount": 54,
          "taxable": 486,
          "tax": 87.48,
          "net": 573.48
        },
        {
          "id": 2,
          "name": "Unpolished Toor Dal 1kg",
          "hsn": "0713",
          "gstPercent": 5,
          "gross": 165,
          "discount": 16.5,
          "taxable": 148.5,
          "tax": 7.43,
          "net": 155.93
        }
      ]
    }
  ],
  "settlements": [
    {
      "id": 502,
      "customerId": 3,
      "customerName": "Sample Wholesale C",
      "date": "30/12/2026",
      "amount": 1000,
      "mode": "upi",
      "note": "Sample payment"
    },
    {
      "id": 501,
      "customerId": 1,
      "customerName": "Sample Retail A",
      "date": "29/12/2026",
      "amount": 300,
      "mode": "cash",
      "note": "Sample payment"
    }
  ],
  "auditLog": [],
  "nextOrderId": 1006,
  "nextSettlementId": 503
}
, key='shopledger-demo-1';
let memory=structuredClone(seed);
const storage={
  read(){try{const data=localStorage.getItem(key);if(data)return JSON.parse(data)}catch{}return structuredClone(memory)},
  write(db){memory=structuredClone(db);try{localStorage.setItem(key,JSON.stringify(db))}catch{}}
};
const api=load('lib/api.js');
window.ShopLedgerDemo={
  async request(method,route,body){
    const url=new URL(route,location.origin);
    if(url.pathname==='/api/admin/export')return {status:403,data:{error:'Export unavailable in demo'}};
    try{return api.handle(method,url,body,storage)}catch{return {status:500,data:{error:'Demo data could not be loaded. Reset the demo to recover.'}}}
  }
};
document.getElementById('demo-label').hidden=false;
const reset=document.createElement('button');reset.type='button';reset.className='btn btn-ghost btn-sm';reset.textContent='Reset demo';
reset.addEventListener('click',()=>{if(confirm('Reset all browser-local demo changes?')){try{localStorage.removeItem(key)}catch{}location.reload()}});
document.querySelector('.workspace-heading').append(reset);
document.addEventListener('click',e=>{
  const link=e.target.closest('a[href^="/orders/"][href$="/invoice"]');
  if(!link)return;
  e.preventDefault();
  const result=api.handle('GET',new URL(link.href),{},storage);
  if(result.status!==200)return;
  const html=result.data.replace('/js/invoice-print.js',new URL('js/invoice-print.js',document.baseURI).href);
  const url=URL.createObjectURL(new Blob([html],{type:'text/html'}));
  window.open(url,'_blank','noopener,noreferrer');
  setTimeout(()=>URL.revokeObjectURL(url),60000);
});
})();