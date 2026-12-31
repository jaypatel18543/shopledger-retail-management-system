'use strict';
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..'),dist=path.join(root,'dist');
fs.rmSync(dist,{recursive:true,force:true});fs.cpSync(path.join(root,'public'),dist,{recursive:true});
const list=['config.js','lib/api.js','lib/inventory.js','lib/orders.js','lib/ledger.js','lib/pricing.js','lib/tax.js','lib/coupons.js','lib/reports.js','lib/dates.js','lib/invoice.js'];
const modules=list.map(file=>JSON.stringify(file)+':function(require,module,exports){\n'+fs.readFileSync(path.join(root,file),'utf8')+'\n}').join(',\n');
const seed=fs.readFileSync(path.join(root,'data/seed.json'),'utf8');
const adapter=`(()=>{
'use strict';
const modules={${modules}},cache={};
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
const seed=${seed}, key='shopledger-demo-1';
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
})();`;
fs.writeFileSync(path.join(dist,'js/demo.js'),adapter);
const index=path.join(dist,'index.html');fs.writeFileSync(index,fs.readFileSync(index,'utf8').replace('<script src="js/app.js"></script>','<script src="js/demo.js"></script>\n  <script src="js/app.js"></script>'));
console.log('Generated standalone, synthetic-data demo at dist/');
