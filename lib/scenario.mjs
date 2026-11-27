import {DEFAULT_MAINTENANCE_FILE} from './maintenanceName.mjs';
export const definitions=[['1_1','직접재료비',176555792],['1_2','간접재료비',0],['2_1','직접노무비',65731126],['2_2','간접노무비',5,['2_1'],true],['3_1','기계경비',10235000],['3_2','산업안전보건관리비',1.85,['1_1','1_2','2_1'],true],['3_3_1','산재보험료',3.7,['2_1','2_2'],true],['3_3_2','고용보험료',.87,['2_1','2_2'],true],['3_3_3','국민연금보험료',4.5,['2_1'],true],['3_3_4','건강보험료',3.43,['2_1'],true],['3_3_5','노인장기요양보험료',11.52,['3_3_4'],true],['3_4','퇴직금공제부금',0,['2_1']],['3_5','기타경비',5.6,['1_1','1_2','2_1','2_2']],['4','일반관리비',3,['1_1','1_2','2_1','2_2','3_1','3_2','3_3_1','3_3_2','3_3_3','3_3_4','3_3_5','3_4','3_5']],['5','이윤',7.53334,['2_1','2_2','3_1','3_2','3_3_1','3_3_2','3_3_3','3_3_4','3_3_5','3_4','3_5','4']]];
export const defaults={name:'JCPC',capacity:199.64,cap1:99.82,cap2:99.82,siteId:'JCPC',projectBasis:null,equityPct:100,hours:3.6,smp:81.9,rec:79246.499488018075,cut:50,weight:1.5,degradation:.5,years:20,start:'2022-02-01',support:149889000,months:60,delay:2,rate:4.321378709571151,method:'equal',rates:'',discount:5,maintenance:0,vat:false,loanVat:true,dep:14,residual:3,includeResidual:false,costs:{},overrides:{},sheetId:'1VJHgHsekNCbhJdT64UdVFY6C4s8GW0zOqO4_rQsVegU',salesTab:'계산서(매출)',purchaseTab:'계산서(매입)',maintenanceFileName:DEFAULT_MAINTENANCE_FILE,correct:false,source:'JCPC',sourceCapacity:199.64};
const n=x=>Number(x)||0; const sum=a=>a.reduce((s,v)=>s+v,0);
// Stable internal IDs are independent of the editable dotted display numbers.
export const displayCostNumber=id=>String(id).replaceAll('_','.');
export function normalizeCostNumber(value){return String(value??'').trim().replaceAll('_','.');}
export function validCostNumber(value,lines,id){const number=normalizeCostNumber(value);return /^\d+(?:\.\d+)*$/.test(number)&&number.length<=24&&!lines.some(r=>r.id!==id&&r.number===number);}
export function canReference(lines,id,ref){
 const byId=new Map(lines.map(r=>[r.id,r]));
 if(!byId.has(id)||!byId.has(ref)||id===ref)return false;
 const seen=new Set();
 function reaches(key){if(key===id)return true;if(seen.has(key))return false;seen.add(key);return (byId.get(key)?.refs||[]).some(reaches);}
 return !reaches(ref);
}
export function costs(p){
 const lines=definitions.map(([id,label,value,refs,truncate])=>{
  const c=p.costs?.[id]||{};
  return {id,label,number:normalizeCostNumber(c.number??displayCostNumber(id)),refs:[...new Set(Array.isArray(c.refs)?c.refs:refs||[])],mode:c.mode||(refs&&id!=='3_4'?'rate':'manual'),input:c.value??value,truncate};
 });
 const byId=new Map(lines.map(r=>[r.id,r])),done=new Map(),visiting=new Set();
 for(const r of lines){if(!validCostNumber(r.number,lines,r.id))throw Error('원가 번호가 올바르지 않거나 중복됩니다: '+r.number);for(const ref of r.refs)if(!canReference(lines,r.id,ref))throw Error('원가 참조 오류 또는 순환참조: '+r.number+' → '+ref);}
 function resolve(id){
  if(done.has(id))return done.get(id);
  if(visiting.has(id))throw Error('원가 순환참조: '+id);
  const r=byId.get(id);if(!r)throw Error('존재하지 않는 원가 참조: '+id);
  visiting.add(id);
  const base=sum(r.refs.map(ref=>resolve(ref).amount));
  const raw=r.mode==='rate'?base*n(r.input)/100:n(r.input);
  const amount=r.truncate&&r.mode==='rate'?Math.trunc(raw):raw;
  const result={...r,base,amount};done.set(id,result);visiting.delete(id);return result;
 }
 return lines.map(r=>resolve(r.id));
}
export function funding(p){const total=Math.round(sum(costs(p).map(x=>x.amount))),projectBase=p.projectBasis==null||p.projectBasis===''?total:Math.max(0,n(p.projectBasis)),support=Math.max(0,Math.min(total,n(p.support))),net=total-support,pct=Math.min(100,Math.max(0,n(p.equityPct??100))),equity=net*pct/100,loan=net-equity,vat=p.vat?1.1:1,debtFactor=p.vat&&p.loanVat?1.1:1;return{total,projectBase,projectInitial:projectBase*vat,support,net,pct,equity,loan,initial:equity*vat,vat,debtFactor}}
export function normalizeSite(raw={}){const p={...defaults,...raw};const cap=Math.max(0,n(p.capacity));if(raw.cap1==null||raw.cap2==null){p.cap1=cap/2;p.cap2=cap-p.cap1}p.capacity=Math.max(0,n(p.cap1))+Math.max(0,n(p.cap2));p.siteId=raw.siteId||(raw.name==='JCPC'||!raw.name?'JCPC':'scenario-'+raw.name);if(raw.equityPct==null)p.equityPct=100;if(raw.equityPct==null&&raw.rate===4.304)p.rate=defaults.rate;return p}
export function amortize(p){let balance=funding(p).loan,original=balance;if(balance<=0)return [];const months=Math.max(1,Math.min(600,Math.trunc(n(p.months)))),rates=String(p.rates||'').split(',').filter(x=>x.trim()!=='').map(Number),rows=[];for(let i=0;i<months;i++){const rate=Math.max(0,Number.isFinite(rates[Math.floor(i/12)])?rates[Math.floor(i/12)]:n(p.rate))/1200,interest=balance*rate,left=months-i;let principal=p.method==='bullet'?(left===1?balance:0):p.method==='principal'?original/months:rate?balance*rate/(1-(1+rate)**(-left))-interest:balance/left;principal=left===1?balance:Math.min(balance,Math.max(0,principal));balance-=principal;rows.push({month:i+1+n(p.delay),principal,interest,balance})}return rows}
export function indicators(initial,flows,discount){const d=discount/100,pvs=flows.map((v,i)=>v/(1+d)**(i+1)),npv=sum(pvs)-initial;function pay(a){if(initial<=0)return 0;let acc=0;for(let i=0;i<a.length;i++){if(acc+a[i]>=initial&&a[i]>0)return i+(initial-acc)/a[i];acc+=a[i]}return null}let irr=null;const f=r=>sum(flows.map((v,i)=>v/(1+r)**(i+1)))-initial;if(initial>0&&flows.some(v=>v>0)){let lo=-.999,hi=10;if(f(lo)*f(hi)<0){for(let i=0;i<100;i++){const m=(lo+hi)/2;if(f(m)*f(lo)>0)lo=m;else hi=m}irr=(lo+hi)/2*100}}return{npv,irr,roi:initial>0?(sum(flows)-initial)/initial*100:null,pp:pay(flows),dpp:pay(pvs)}}
export function calculate(p,actual=[]){const lines=costs(p),fin=funding(p),{total,vat,debtFactor,initial}=fin,loan=amortize(p),rows=[];let cumulative=0;for(let i=0;i<Math.max(1,Math.min(60,Math.trunc(n(p.years))));i++){const o=p.overrides?.[i+1]||{},a=actual[i],generation=o.generation??n(p.capacity)*n(p.hours)*365*(1-n(p.degradation)/100)**i,smp=o.smp??generation*n(p.smp),rec=o.rec??generation/1000*(1-n(p.cut)/100)*n(p.weight)*n(p.rec),maintenance=(o.maintenance??n(p.maintenance))*vat,principal=sum(loan.filter(r=>Math.ceil(r.month/12)===i+1).map(r=>r.principal))*debtFactor,interest=sum(loan.filter(r=>Math.ceil(r.month/12)===i+1).map(r=>r.interest))*debtFactor,revenue=(smp+rec)*vat,expense=maintenance+principal+interest,cf=revenue-expense,pv=cf/(1+n(p.discount)/100)**(i+1);cumulative+=cf;rows.push({year:i+1,generation,recQty:generation/1000*(1-n(p.cut)/100)*n(p.weight),projectPv:(revenue-maintenance)/(1+n(p.discount)/100)**(i+1),smp:smp*vat,rec:rec*vat,revenue,maintenance,principal,interest,expense,cf,pv,cumulative,dscr:principal+interest>0?(revenue-maintenance)/(principal+interest):null,residual:total*vat*Math.max(n(p.residual)/100,(1-n(p.dep)/100)**(i+1)),actual:a||null})}const flows=rows.map(r=>r.cf),projectFlows=rows.map(r=>r.revenue-r.maintenance);if(p.includeResidual&&rows.length){flows[flows.length-1]+=rows.at(-1).residual;projectFlows[projectFlows.length-1]+=rows.at(-1).residual}return{...fin,remainingLoan:loan.filter(r=>r.month>Math.max(1,Math.min(60,Math.trunc(n(p.years))))*12).reduce((s,r)=>s+r.principal,0),loanPrincipal:fin.loan,loanScheduleInterest:sum(loan.map(r=>r.interest)),lines,total,initial,rows,equity:indicators(initial,flows,n(p.discount)),project:indicators(fin.projectInitial,projectFlows,n(p.discount)),loan}}
