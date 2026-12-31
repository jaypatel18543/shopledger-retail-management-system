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
