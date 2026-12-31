const fs=require('node:fs'),path=require('node:path'),{handle}=require('../lib/api');
const p=path.join(__dirname,'..','data','seed.json');
const original=JSON.parse(fs.readFileSync(process.argv[2]||p,'utf8'));
const db={products:original.products.map((v,i)=>({...v,stock:[30,45,22,16,8,1,24,40,12,0,5,17][i],reserved:[2,0,0,3,1,0,0,0,0,0,2,0][i]})),
customers:[{id:1,name:'Sample Retail A',type:'Retail',creditLimit:5000,openingBalance:550},{id:2,name:'Sample Retail B',type:'Retail',creditLimit:4000,openingBalance:120},{id:3,name:'Sample Wholesale C',type:'Wholesale',creditLimit:15000,openingBalance:2200},{id:4,name:'Sample Wholesale D',type:'Wholesale',creditLimit:25000,openingBalance:900}].map(c=>({...c,phone:'Not provided',gstin:'',totalBilled:0,totalSettled:0})),orders:[],settlements:[],auditLog:[],nextOrderId:1001,nextSettlementId:501};
const storage={read:()=>db,write:()=>{}};
const post=(route,body)=>{const r=handle('POST',new URL(route,'https://sample.invalid'),body,storage);if(r.status>=400)throw Error(JSON.stringify(r.data));return r.data};
for(const [items,customerId,paymentMode,coupon,status] of [
  [[{id:1,qty:2},{id:2,qty:3}],1,'khata','SAVE10','completed'],
  [[{id:8,qty:4},{id:4,qty:1}],2,'upi','WELCOME','completed'],
  [[{id:5,qty:2},{id:3,qty:3}],3,'khata','WHOLESALE15','pending'],
  [[{id:7,qty:2},{id:9,qty:1}],null,'cash','FLAT50','completed'],
  [[{id:12,qty:3},{id:2,qty:1}],4,'khata','SAVE10','completed']
])post('/api/orders',{items,customerId,paymentMode,coupon,status});
post('/api/customers/1/settle',{amount:300,mode:'cash',note:'Sample payment'});
post('/api/customers/3/settle',{amount:1000,mode:'upi',note:'Sample payment'});
// Fixed chronological dates keep seed data deterministic.
db.orders.forEach((o,i)=>o.date=['20/12/2026','22/12/2026','24/12/2026','27/12/2026','30/12/2026'][i]);
db.settlements.forEach((s,i)=>s.date=['30/12/2026','29/12/2026'][i]);
db.auditLog=[];
fs.writeFileSync(p,JSON.stringify(db,null,2)+'\n');
