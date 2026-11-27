// Graph-only invoice SMP lookup. No future invoice is ever used for a missing month.
export function invoicePrice(value){
  if(value==null||String(value).trim()==='')return null;
  const n=Number(String(value).replace(/,/g,''));
  return Number.isFinite(n)?n:null;
}
export function createInvoiceSmpLookup(rows=[]){
  const entries=rows.map(r=>({month:String(r.month||''),price:invoicePrice(r.price)})).filter(r=>/^\d{4}-(0[1-9]|1[0-2])$/.test(r.month)&&r.price!=null).sort((a,b)=>a.month.localeCompare(b.month));
  return month=>{let lo=0,hi=entries.length;while(lo<hi){const mid=(lo+hi)>>>1;if(entries[mid].month<=month)lo=mid+1;else hi=mid;}return lo?entries[lo-1].price:null;};
}
// When a bucket has no generation with a known invoice price, use the duration-
// weighted monthly prices within its actual selected date interval.
export function invoiceSmpForInterval(lookup,start,end){
  if(!start||!end||start>=end)return null;
  let cur=new Date(start),sum=0,duration=0;
  while(cur<end){const y=cur.getUTCFullYear(),m=cur.getUTCMonth();const next=new Date(Math.min(end.getTime(),Date.UTC(y,m+1,1)));const price=lookup(`${y}-${String(m+1).padStart(2,'0')}`);if(price!=null){const ms=next-cur;sum+=price*ms;duration+=ms;}cur=next;}
  return duration?sum/duration:null;
}
