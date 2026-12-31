const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
function ensureStructure(db){
  if(!db||typeof db!=='object')throw Error('Invalid store');
  for(const key of ['products','orders','customers','settlements','auditLog']){
    db[key] ||= [];
    if(!Array.isArray(db[key]))throw Error('Invalid store collection: '+key);
  }
  db.nextOrderId=Math.max(1001,Number(db.nextOrderId)||0,...db.orders.map(o=>Number(o.id)+1));
  db.nextSettlementId=Math.max(501,Number(db.nextSettlementId)||0,...db.settlements.map(o=>Number(o.id)+1));
  return db;
}
exports.create=function(file){
  file=path.resolve(file);
  return {
    read(){return ensureStructure(JSON.parse(fs.readFileSync(file,'utf8')))},
    write(db){
      const temporary=file+'.'+crypto.randomUUID()+'.tmp';
      let fd;
      try{
        fd=fs.openSync(temporary,'wx',0o600);
        fs.writeFileSync(fd,JSON.stringify(ensureStructure(db),null,2));
        fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;
        fs.renameSync(temporary,file);
      } finally{
        if(fd!==undefined)fs.closeSync(fd);
        if(fs.existsSync(temporary))fs.unlinkSync(temporary);
      }
    }
  };
};
