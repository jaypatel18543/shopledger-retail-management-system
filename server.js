'use strict';
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {handle}=require('./lib/api'),{create}=require('./lib/store');
const MAX_BODY=64*1024;
const fixedFiles={'/':['index.html','text/html'],'/index.html':['index.html','text/html'],'/css/style.css':['css/style.css','text/css'],'/js/app.js':['js/app.js','application/javascript'],'/js/invoice-print.js':['js/invoice-print.js','application/javascript']};
const digest=v=>crypto.createHash('sha256').update(v).digest();
function buildServer({storage,password,username='operator',demo=false}){
  if(!storage)throw Error('Storage required');
  if(!demo&&(typeof password!=='string'||password.length<16))throw Error('Set SHOPLEDGER_PASSWORD to a unique password of 16+ characters');
  const expected=demo?null:digest('Basic '+Buffer.from(username+':'+password).toString('base64'));
  const failures=new Map();
  const server=http.createServer(async(req,res)=>{
    const headers={
      'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer',
      'Cache-Control':'no-store','Permissions-Policy':'camera=(), microphone=(), geolocation=()',
      'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
      'Cross-Origin-Resource-Policy':'same-origin'
    };
    const send=(status,data,type='application/json',extra={})=>{
      if(res.writableEnded)return;
      res.writeHead(status,{...headers,'Content-Type':type+'; charset=utf-8',...extra});
      res.end(type==='application/json'?JSON.stringify(data):data);
    };
    try{
      if(!demo){
        const addr=req.socket.remoteAddress||'unknown',now=Date.now();
        for(const [key,value] of failures)if(value.until<=now)failures.delete(key);
        const entry=failures.get(addr);
        if(entry&&entry.count>=30)return send(429,{error:'Too many authentication attempts. Try again in one minute.'},'application/json',{'Retry-After':'60'});
        const actual=digest(req.headers.authorization||'');
        if(!crypto.timingSafeEqual(expected,actual)){
          if(failures.size<10000||entry)failures.set(addr,{count:(entry?.count||0)+1,until:entry?.until||now+60000});
          return send(401,{error:'Authentication required'},'application/json',{'WWW-Authenticate':'Basic realm="ShopLedger", charset="UTF-8"'});
        }
        failures.delete(addr);
      }
      const url=new URL(req.url,'http://localhost');
      if(req.method==='GET'&&Object.hasOwn(fixedFiles,url.pathname)){
        const [file,type]=fixedFiles[url.pathname];
        return send(200,fs.readFileSync(path.join(__dirname,'public',file)),type);
      }
      if(req.method==='GET'&&url.pathname==='/api/admin/export'&&demo)return send(403,{error:'Export unavailable in demo mode'});
      let body={};
      if(req.method==='POST'){
        if(req.headers['x-shopledger-request']!=='1'||req.headers['sec-fetch-site']==='cross-site')return send(403,{error:'Invalid request origin'});
        if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||''))return send(415,{error:'JSON required'});
        if(Number(req.headers['content-length']||0)>MAX_BODY)return send(413,{error:'Payload too large'});
        const parts=[];let size=0;
        for await(const part of req){size+=part.length;if(size>MAX_BODY){send(413,{error:'Payload too large'});return;}parts.push(part)}
        try{body=JSON.parse(Buffer.concat(parts).toString('utf8')||'{}')}catch{return send(400,{error:'Malformed JSON'})}
      }
      const result=handle(req.method,url,body,storage);
      return send(result.status,result.data,result.type);
    }catch(e){console.error('ShopLedger request failed:',e.name);send(500,{error:'Internal server error'});}
  });
  server.requestTimeout=15000; server.headersTimeout=10000; server.keepAliveTimeout=5000;
  return server;
}
exports.buildServer=buildServer;
if(require.main===module){
  const demo=process.argv.includes('--demo');
  const dataFile=process.env.SHOPLEDGER_DATA||path.join(__dirname,'data','runtime.json');
  if(!demo&&!process.env.SHOPLEDGER_DATA)throw Error('Set SHOPLEDGER_DATA to a private, writable database file');
  if(demo&&!fs.existsSync(dataFile))fs.copyFileSync(path.join(__dirname,'data','seed.json'),dataFile,fs.constants.COPYFILE_EXCL);
  const storage=create(dataFile);storage.read();
  const host=demo?'127.0.0.1':process.env.HOST||'127.0.0.1';
  const port=Number(process.env.PORT||3000);
  buildServer({storage,password:process.env.SHOPLEDGER_PASSWORD,username:process.env.SHOPLEDGER_USER||'operator',demo}).listen(port,host,()=>console.log('ShopLedger listening on http://'+host+':'+port+(demo?' (local demo)':'')));
}
