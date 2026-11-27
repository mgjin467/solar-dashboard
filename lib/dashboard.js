import {createInvoiceSmpLookup,invoiceSmpForInterval} from './invoiceSmp.mjs';
import {loadSales} from './sales';
import { listGenerationExcelFiles, downloadSpreadsheetAsXlsx } from './drive';
import { parseGenerationFile, mergeGenerationRows } from './generation';
import { loadSmpData, getSmp } from './smp';
import { loadRegionBenchmark } from './region';
import { loadRecMarketHistory, loadRecMarket, recDeadlineForMonth, loadRecManualLedger, loadRecIssueDateOverrides, loadRecSupplyRatioOverrides } from './rec';
import { loadRecIssuanceData } from './recSupply';
import links from '@/data/links.json';
import projectFinance from '@/data/kt-project-finance.json';
import {loadLiveProjectRepayment} from './projectFinanceLive';
import {loadProjectMaintenanceLedger} from './projectMaintenance';

function pad(n){return String(n).padStart(2,'0')}
function seasonInfo(date){const y=date.getUTCFullYear(),m=date.getUTCMonth()+1;if(m>=3&&m<=5)return{year:y,code:'spring',name:'봄',startMonth:3};if(m>=6&&m<=8)return{year:y,code:'summer',name:'여름',startMonth:6};if(m>=9&&m<=11)return{year:y,code:'autumn',name:'가을',startMonth:9};if(m===12)return{year:y+1,code:'winter',name:'겨울',startMonth:12};return{year:y,code:'winter',name:'겨울',startMonth:12}}
function keyFor(date,grain){const y=date.getUTCFullYear(),m=date.getUTCMonth()+1,d=date.getUTCDate(),h=date.getUTCHours();if(grain==='hour')return`${y}-${pad(m)}-${pad(d)} ${pad(h)}:00`;if(grain==='day')return`${y}-${pad(m)}-${pad(d)}`;if(grain==='quarter')return`${y}-Q${Math.floor((m-1)/3)+1}`;if(grain==='season'){const s=seasonInfo(date);return`${s.year}-S-${s.code}`}if(grain==='year')return String(y);return`${y}-${pad(m)}`}
function alignedLabel(date,grain,offset){const y=date.getUTCFullYear()+offset,m=date.getUTCMonth()+1,d=date.getUTCDate(),h=date.getUTCHours();if(grain==='hour')return`${y}-${pad(m)}-${pad(d)} ${pad(h)}시`;if(grain==='day')return`${y}-${pad(m)}-${pad(d)}`;if(grain==='quarter')return`${y} Q${Math.floor((m-1)/3)+1}`;if(grain==='season'){const s=seasonInfo(date);return`${s.year+offset} ${s.name}`}if(grain==='year')return String(y);return`${y}-${pad(m)}`}
function alignedKey(date,grain,offset){const x=new Date(date);x.setUTCFullYear(x.getUTCFullYear()+offset);return keyFor(x,grain)}
function inRange(iso,start,end){const day=iso.slice(0,10);return(!start||day>=start)&&(!end||day<=end)}
function monthKeys(start,end){const a=String(start||'').slice(0,7).split('-').map(Number),b=String(end||'').slice(0,7).split('-').map(Number);if(a.length<2||b.length<2||!a[0]||!b[0])return[];const out=[];let y=a[0],m=a[1];while(y<b[0]||(y===b[0]&&m<=b[1])){out.push(`${y}-${pad(m)}`);m++;if(m===13){m=1;y++}if(out.length>120)break}return out}
function shiftYear(isoDate,offset){const [y,m,d]=isoDate.split('-').map(Number);const dt=new Date(Date.UTC(y-offset,m-1,d));if(dt.getUTCMonth()!==m-1)dt.setUTCDate(0);return`${dt.getUTCFullYear()}-${pad(dt.getUTCMonth()+1)}-${pad(dt.getUTCDate())}`}

let generationBundleCache={signature:'',value:null};
const generationFileCache=new Map();
async function loadGeneration({force=false}={}){
  const files=await listGenerationExcelFiles({force});
  const signature=files.map(f=>`${f.id}|${f.modifiedTime||''}|${f.size||''}|${f.mimeType||''}`).sort().join('\n');
  if(!force&&generationBundleCache.value&&generationBundleCache.signature===signature)return generationBundleCache.value;
  const parsed=[],errors=[],activeKeys=new Set();
  for(let i=0;i<files.length;i+=8){
    const result=await Promise.all(files.slice(i,i+8).map(async f=>{
      const cacheKey=`${f.id}|${f.modifiedTime||''}|${f.size||''}|${f.mimeType||''}`;activeKeys.add(cacheKey);
      try{
        if(generationFileCache.has(cacheKey))return{ok:true,file:f,rows:generationFileCache.get(cacheKey)};
        const buffer=await downloadSpreadsheetAsXlsx(f);
        const rows=parseGenerationFile({name:f.name,modifiedTime:f.modifiedTime,buffer});
        generationFileCache.set(cacheKey,rows);
        return{ok:true,file:f,rows};
      }catch(e){return{ok:false,file:f,error:e?.message||String(e)}}
    }));
    for(const r of result){if(r.ok)parsed.push(...r.rows);else errors.push({file:r.file?.name,error:r.error})}
  }
  for(const k of [...generationFileCache.keys()])if(!activeKeys.has(k))generationFileCache.delete(k);
  const value={files,rawRows:parsed,rowsDaily:mergeGenerationRows(parsed,{prefer:'daily'}),rowsHourly:mergeGenerationRows(parsed,{prefer:'hourly'}),errors};
  generationBundleCache={signature,value};
  return value;
}
function parseDateOnly(iso){const m=String(iso||'').match(/^(\d{4})-(\d{2})-(\d{2})$/);if(!m)return null;return new Date(Date.UTC(+m[1],+m[2]-1,+m[3],0,0,0))}
function bucketStart(dt,grain){const y=dt.getUTCFullYear(),m=dt.getUTCMonth(),d=dt.getUTCDate(),h=dt.getUTCHours();if(grain==='year')return new Date(Date.UTC(y,0,1));if(grain==='quarter')return new Date(Date.UTC(y,Math.floor(m/3)*3,1));if(grain==='season'){if(m>=2&&m<=4)return new Date(Date.UTC(y,2,1));if(m>=5&&m<=7)return new Date(Date.UTC(y,5,1));if(m>=8&&m<=10)return new Date(Date.UTC(y,8,1));if(m===11)return new Date(Date.UTC(y,11,1));return new Date(Date.UTC(y-1,11,1))}if(grain==='month')return new Date(Date.UTC(y,m,1));if(grain==='day')return new Date(Date.UTC(y,m,d));return new Date(Date.UTC(y,m,d,h))}
function nextBucket(dt,grain){const x=new Date(dt);if(grain==='year')x.setUTCFullYear(x.getUTCFullYear()+1);else if(grain==='quarter'||grain==='season')x.setUTCMonth(x.getUTCMonth()+3);else if(grain==='month')x.setUTCMonth(x.getUTCMonth()+1);else if(grain==='day')x.setUTCDate(x.getUTCDate()+1);else x.setUTCHours(x.getUTCHours()+1);return x}
function periodBuckets(start,end,grain){const a=parseDateOnly(start),b=parseDateOnly(end);if(!a||!b||a>b)return[];let cur=bucketStart(a,grain);const last=bucketStart(grain==='hour'?new Date(b.getTime()+23*3600*1000):b,grain);const out=[];let guard=0;while(cur<=last&&guard<100000){out.push(new Date(cur));cur=nextBucket(cur,grain);guard++}return out}
function overlapBounds(bucketDt,grain,start,end){const periodStart=parseDateOnly(start),periodEnd=parseDateOnly(end);if(!periodStart||!periodEnd)return null;const inclusiveEnd=new Date(periodEnd.getTime()+24*3600*1000);const b0=bucketStart(bucketDt,grain),b1=nextBucket(b0,grain);const s=Math.max(b0.getTime(),periodStart.getTime()),e=Math.min(b1.getTime(),inclusiveEnd.getTime());return e>s?{start:new Date(s),end:new Date(e),hours:(e-s)/3600000}:null}
function overlapHours(bucketDt,grain,start,end){return overlapBounds(bucketDt,grain,start,end)?.hours||0}
function utcDayKey(dt){return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth()+1)}-${pad(dt.getUTCDate())}`}
function activeDaySet(rows){const sums=new Map();for(const r of(rows||[])){const day=String(r?.ts||'').slice(0,10);if(!/^\d{4}-\d{2}-\d{2}$/.test(day))continue;const k1=Number(r?.inv1Kwh||0),k2=Number(r?.inv2Kwh||0),kt=Number(r?.totalKwh??r?.kwh??(k1+k2));sums.set(day,(sums.get(day)||0)+(Number.isFinite(kt)?kt:0))}return new Set([...sums.entries()].filter(([,v])=>v>0).map(([k])=>k))}
function activeHoursForBucket(bucketDt,grain,start,end,activeDays){const b=overlapBounds(bucketDt,grain,start,end);if(!b||!activeDays?.size)return 0;let cur=new Date(b.start),hours=0,guard=0;while(cur<b.end&&guard<4000){const dayStart=new Date(Date.UTC(cur.getUTCFullYear(),cur.getUTCMonth(),cur.getUTCDate()));const nextDay=new Date(dayStart);nextDay.setUTCDate(nextDay.getUTCDate()+1);const segEnd=new Date(Math.min(nextDay.getTime(),b.end.getTime()));if(activeDays.has(utcDayKey(cur)))hours+=(segEnd-cur)/3600000;cur=segEnd;guard++}return hours}
function activeDaysForBucket(bucketDt,grain,start,end,activeDays){const b=overlapBounds(bucketDt,grain,start,end);if(!b||!activeDays?.size)return 0;const seen=new Set();let cur=new Date(b.start),guard=0;while(cur<b.end&&guard<4000){const day=utcDayKey(cur);if(activeDays.has(day))seen.add(day);const nextDay=new Date(Date.UTC(cur.getUTCFullYear(),cur.getUTCMonth(),cur.getUTCDate()+1));cur=new Date(Math.min(nextDay.getTime(),b.end.getTime()));guard++}return seen.size}
function efficiency(kwh,capacityKw,hours){if(!(capacityKw>0)||!(hours>0))return null;return +(kwh/(capacityKw*hours)*100).toFixed(2)}
function fullLoadHours(kwh,capacityKw){if(!(capacityKw>0))return null;return +(kwh/capacityKw).toFixed(2)}
function avgDailyFullLoadHours(kwh,capacityKw,hours){if(!(capacityKw>0)||!(hours>0))return null;const days=hours/24;if(!(days>0))return null;return +(kwh/capacityKw/days).toFixed(2)}
function benchmarkStats(monthly,bucketDt,grain,start,end,activeDays){const b=overlapBounds(bucketDt,grain,start,end);if(!b||!Array.isArray(monthly)||!activeDays?.size)return{efficiency:null,generationHours:null,avgDailyGenerationHours:null};let cur=new Date(b.start),weighted=0,knownHours=0,eqHours=0,guard=0;while(cur<b.end&&guard<4000){const dayStart=new Date(Date.UTC(cur.getUTCFullYear(),cur.getUTCMonth(),cur.getUTCDate()));const nextDay=new Date(dayStart);nextDay.setUTCDate(nextDay.getUTCDate()+1);const segEnd=new Date(Math.min(nextDay.getTime(),b.end.getTime()));const h=(segEnd-cur)/3600000,cf=Number(monthly[cur.getUTCMonth()]);if(activeDays.has(utcDayKey(cur))&&Number.isFinite(cf)){weighted+=cf*h;knownHours+=h;eqHours+=h*cf/100}cur=segEnd;guard++}return{efficiency:knownHours?+(weighted/knownHours).toFixed(2):null,generationHours:knownHours?+eqHours.toFixed(2):null,avgDailyGenerationHours:knownHours?+(eqHours/(knownHours/24)).toFixed(2):null}}

function aggregate(rows,smpData,benchmark,{grain,start,end,offset=0,cap1=0,cap2=0,invoiceLookup=null}){
  const merged=rows.filter(r=>inRange(r.ts,start,end)),activeDays=activeDaySet(merged),groups=new Map();
  let totalGeneration=0,totalGeneration1=0,totalGeneration2=0,totalRevenue=0,totalRevenue1=0,totalRevenue2=0,knownKwh=0,exactRows=0;
  const totalSmpKeys=new Set(),totalSmpValues=[];
  for(const row of merged){
    const dt=new Date(row.ts),key=keyFor(dt,grain),smpMode=row.precision==='hourly_exact'?'hour':'day',s=getSmp(dt,smpData,'mainland',smpMode).value,sJeju=getSmp(dt,smpData,'jeju',smpMode).value;
    const k1=Number(row.inv1Kwh||0),k2=Number(row.inv2Kwh||0),kt=Number(row.totalKwh??row.kwh??(k1+k2));
    const applied=row.invoiceSmp??s;const r1=applied==null?0:k1*applied,r2=applied==null?0:k2*applied,rt=applied==null?0:kt*applied;
    if(!groups.has(key))groups.set(key,{dt:bucketStart(dt,grain),inv1Kwh:0,inv2Kwh:0,totalKwh:0,revenue1:0,revenue2:0,revenue:0,knownKwh:0,invoiceKwh:0,invoiceRevenue:0,smpNum:0,smpSum:0,smpCount:0,smpKeys:new Set(),jejuSmpSum:0,jejuSmpCount:0,jejuSmpKeys:new Set()});
    const g=groups.get(key);g.inv1Kwh+=k1;g.inv2Kwh+=k2;g.totalKwh+=kt;g.revenue1+=r1;g.revenue2+=r2;g.revenue+=rt;const graphInvoicePrice=invoiceLookup?invoiceLookup(String(row.ts).slice(0,7)):row.invoiceSmp;if(graphInvoicePrice!=null&&kt>0){g.invoiceKwh+=kt;g.invoiceRevenue+=kt*Number(graphInvoicePrice)}
    if(s!=null&&kt>0){
      g.knownKwh+=kt;g.smpNum+=kt*s;knownKwh+=kt;
      const sk=smpMode==='hour'?String(row.ts).slice(0,13):String(row.ts).slice(0,10);
      if(!g.smpKeys.has(sk)){g.smpKeys.add(sk);g.smpSum+=Number(s);g.smpCount++}
      if(!totalSmpKeys.has(sk)){totalSmpKeys.add(sk);totalSmpValues.push(Number(s))}
    }
    if(sJeju!=null&&kt>0){const sk=smpMode==='hour'?String(row.ts).slice(0,13):String(row.ts).slice(0,10);if(!g.jejuSmpKeys.has(sk)){g.jejuSmpKeys.add(sk);g.jejuSmpSum+=Number(sJeju);g.jejuSmpCount++}}
    totalGeneration1+=k1;totalGeneration2+=k2;totalGeneration+=kt;totalRevenue1+=r1;totalRevenue2+=r2;totalRevenue+=rt;if(row.precision==='hourly_exact')exactRows++;
  }
  const series=periodBuckets(start,end,grain).map(dt=>{
    const key=keyFor(dt,grain),g=groups.get(key),activeHours=activeHoursForBucket(dt,grain,start,end,activeDays),activeDayCount=activeDaysForBucket(dt,grain,start,end,activeDays);
    let smp=null;if(g?.smpCount)smp=+(g.smpSum/g.smpCount).toFixed(2);else if(activeHours>0){const mode=grain==='hour'?'hour':grain==='day'?'day':'month',lookup=getSmp(dt,smpData,'mainland',mode).value;if(lookup!=null)smp=+Number(lookup).toFixed(2)}
    let jejuSmp=null;if(g?.jejuSmpCount)jejuSmp=+(g.jejuSmpSum/g.jejuSmpCount).toFixed(2);else if(activeHours>0){const mode=grain==='hour'?'hour':grain==='day'?'day':'month',lookup=getSmp(dt,smpData,'jeju',mode).value;if(lookup!=null)jejuSmp=+Number(lookup).toFixed(2)}
    const k1=Number(g?.inv1Kwh||0),k2=Number(g?.inv2Kwh||0),kt=Number(g?.totalKwh||0);const national=benchmarkStats(benchmark?.nationalMonthly,dt,grain,start,end,activeDays),building=benchmarkStats(benchmark?.buildingMonthly,dt,grain,start,end,activeDays),regions={};for(const name of (benchmark?.regionNames||[])){regions[name]=benchmarkStats(benchmark?.regions?.[name]?.monthly,dt,grain,start,end,activeDays)}const legacy=regions.충북||benchmarkStats(benchmark?.monthly,dt,grain,start,end,activeDays);
    return{axis:alignedLabel(dt,grain,offset),actual:key,alignedActual:alignedKey(dt,grain,offset),activeHours:+activeHours.toFixed(2),activeDays:activeDayCount,inv1Kwh:+k1.toFixed(3),inv2Kwh:+k2.toFixed(3),kwh:+kt.toFixed(3),revenue1:Math.round(g?.revenue1||0),revenue2:Math.round(g?.revenue2||0),revenue:Math.round(g?.revenue||0),efficiency1:efficiency(k1,cap1,activeHours),efficiency2:efficiency(k2,cap2,activeHours),efficiency:efficiency(kt,cap1+cap2,activeHours),generationHours1:fullLoadHours(k1,cap1),generationHours2:fullLoadHours(k2,cap2),generationHours:fullLoadHours(kt,cap1+cap2),avgDailyGenerationHours1:avgDailyFullLoadHours(k1,cap1,activeHours),avgDailyGenerationHours2:avgDailyFullLoadHours(k2,cap2,activeHours),avgDailyGenerationHours:avgDailyFullLoadHours(kt,cap1+cap2,activeHours),regions,regionEfficiency:legacy.efficiency,nationalEfficiency:national.efficiency,buildingEfficiency:building.efficiency,regionGenerationHours:legacy.generationHours,nationalGenerationHours:national.generationHours,buildingGenerationHours:building.generationHours,regionAvgDailyGenerationHours:legacy.avgDailyGenerationHours,nationalAvgDailyGenerationHours:national.avgDailyGenerationHours,buildingAvgDailyGenerationHours:building.avgDailyGenerationHours,invoiceSmpActual:g?.invoiceKwh>0?g.invoiceRevenue/g.invoiceKwh:(invoiceLookup?invoiceSmpForInterval(invoiceLookup,overlapBounds(dt,grain,start,end)?.start,overlapBounds(dt,grain,start,end)?.end):null),smp,jejuSmp};
  });
  const totalHours=activeDays.size*24,days=activeDays.size,averageSmp=totalSmpValues.length?totalSmpValues.reduce((a,b)=>a+b,0)/totalSmpValues.length:null;
  return{series,kpi:{totalGeneration:+totalGeneration.toFixed(1),totalGeneration1:+totalGeneration1.toFixed(1),totalGeneration2:+totalGeneration2.toFixed(1),totalRevenue:Math.round(totalRevenue),totalRevenue1:Math.round(totalRevenue1),totalRevenue2:Math.round(totalRevenue2),weightedSmp:averageSmp==null?null:+averageSmp.toFixed(2),averageSmp:averageSmp==null?null:+averageSmp.toFixed(2),smpSamples:totalSmpValues.length,exactRows,activeDays:days,activeHours:totalHours,efficiency:efficiency(totalGeneration,cap1+cap2,totalHours),efficiency1:efficiency(totalGeneration1,cap1,totalHours),efficiency2:efficiency(totalGeneration2,cap2,totalHours),generationHours:fullLoadHours(totalGeneration,cap1+cap2),generationHours1:fullLoadHours(totalGeneration1,cap1),generationHours2:fullLoadHours(totalGeneration2,cap2),avgDailyGenerationHours:(cap1+cap2)>0&&days>0?+(totalGeneration/(cap1+cap2)/days).toFixed(2):null,avgDailyGenerationHours1:cap1>0&&days>0?+(totalGeneration1/cap1/days).toFixed(2):null,avgDailyGenerationHours2:cap2>0&&days>0?+(totalGeneration2/cap2/days).toFixed(2):null}}
}

function truncRec3(v){
  const n=Number(v);if(!Number.isFinite(n)||n<=0)return 0;
  // REC 소수점 규칙: 소수점 넷째 자리 이하는 절사 → 소수점 셋째 자리까지 보유
  return Math.trunc((n+1e-10)*1000)/1000;
}
function recMonthlySummary(rows,rpsMap,weight=1.5,supplyRatio=0.5,supplyRatioOverrideMap=new Map()){
  const map=new Map();
  for(const r of rows){const ym=String(r.ts||'').slice(0,7);if(!/^20\d{2}-\d{2}$/.test(ym))continue;const kt=Number(r.totalKwh??r.kwh??0);map.set(ym,(map.get(ym)||0)+kt)}
  const months=[...new Set([...map.keys(),...(rpsMap?.keys?.()||[])])].sort();
  let carry=0;
  return months.map(month=>{
    const generationKwh=Number(map.get(month)||0),rps=rpsMap?.get?.(month)||null,manualRatio=supplyRatioOverrideMap?.get?.(month)||null;
    const manualRatioValue=manualRatio&&Number.isFinite(Number(manualRatio.ratio))?Math.max(0,Math.min(1,Number(manualRatio.ratio))):null;
    const rpsSupplyRaw=rps?Number(rps.supplyKwh||0):null;
    const rpsSupplyValid=rpsSupplyRaw!=null&&Number.isFinite(rpsSupplyRaw)&&rpsSupplyRaw>=0&&(generationKwh<=0?rpsSupplyRaw===0:rpsSupplyRaw<=generationKwh*1.02+1);
    const effectiveRatio=manualRatioValue==null?Number(supplyRatio||0):manualRatioValue;
    const supplyKwh=manualRatioValue!=null?generationKwh*manualRatioValue:(rps&&rpsSupplyValid?rpsSupplyRaw:generationKwh*Number(supplyRatio||0));
    const rpsSupplyWarning=rps&&rpsSupplyRaw!=null&&!rpsSupplyValid&&manualRatioValue==null?`RPS 공급전력량 ${rpsSupplyRaw} kWh가 해당월 발전량 ${generationKwh} kWh를 초과하여 누계/오인식 값으로 판단, 발전량×${Math.round(Number(supplyRatio||0)*100)}% 추정치 사용`:null;
    const rawCalcRec=(supplyKwh/1000)*weight;
    const calcRec=truncRec3(rawCalcRec);
    const carryIn=truncRec3(carry);
    const availableRec=truncRec3(calcRec+carryIn);
    const estimatedIssuedRec=Math.floor(availableRec+1e-10);
    const estimatedCarryOut=truncRec3(availableRec-estimatedIssuedRec);
    const actualIssuedRaw=rps?.issuedRec==null?null:Number(rps.issuedRec);
    // 월 발급량은 해당 월 산정 REC + 전월 소수 이월 범위 안에서만 나올 수 있습니다.
    // RPS 원본에 누적 발급량이 들어오거나 컬럼을 잘못 읽어 수백 REC가 한 달에 찍히는 경우를 자동 차단합니다.
    const maxPlausibleIssued=Math.floor(availableRec+1e-10);
    const actualIssuedValid=actualIssuedRaw!=null&&Number.isFinite(actualIssuedRaw)&&actualIssuedRaw>=0&&actualIssuedRaw<=maxPlausibleIssued+1e-6&&(manualRatioValue!=null||!rps||rpsSupplyValid);
    const actualIssued=actualIssuedValid?actualIssuedRaw:null;
    const issuedRec=actualIssued==null?estimatedIssuedRec:actualIssued;
    const actualIssuedWarning=actualIssuedRaw!=null&&!actualIssuedValid?`RPS 발급량 ${actualIssuedRaw} REC가 월별 가능범위 ${maxPlausibleIssued} REC를 초과하여 누계/오인식 값으로 판단, 계산 발급량 ${estimatedIssuedRec} REC 사용`:null;
    // 실제 발급량이 정상 범위이면 우선하고, 이상치이면 월별 산정/이월 계산값을 사용합니다.
    carry=estimatedCarryOut;
    const supplyRatioActual=generationKwh>0?supplyKwh/generationKwh:null;
    return{
      month,kwh:+generationKwh.toFixed(1),mwh:+(generationKwh/1000).toFixed(3),
      supplyKwh:+supplyKwh.toFixed(1),supplyMwh:+(supplyKwh/1000).toFixed(3),
      supplyRatio:supplyRatioActual==null?null:+supplyRatioActual.toFixed(4),weight,
      rawCalcRec:+rawCalcRec.toFixed(6),calcRec:+calcRec.toFixed(3),carryIn:+carryIn.toFixed(3),availableRec:+availableRec.toFixed(3),
      estimatedIssuedRec:+estimatedIssuedRec.toFixed(3),carryOut:+estimatedCarryOut.toFixed(3),
      issuedRec:+issuedRec.toFixed(3),estimatedRec:+issuedRec.toFixed(3),
      actualIssuedRec:actualIssued==null?null:+actualIssued.toFixed(3),actualIssuedRaw:actualIssuedRaw==null?null:+actualIssuedRaw.toFixed(3),actualIssuedValid,actualIssuedWarning,rpsSupplyRaw:rpsSupplyRaw==null?null:+rpsSupplyRaw.toFixed(1),rpsSupplyValid,rpsSupplyWarning,
      source:manualRatioValue!=null?`수기 공급비율 ${Number(manualRatio.ratioPct).toFixed(1)}% + 이월계산`:rps?(rpsSupplyWarning?'RPS 누계/이상치 → 발전량 추정 + 이월계산':(actualIssuedWarning?'RPS 발급량 이상치 → 공급실적 + 이월계산':(actualIssued==null?'RPS 공급실적 + 이월계산':'RPS 발급실적'))):`추정 ${Math.round(Number(supplyRatio||0)*100)}% + 이월계산`,
      supplyRatioOverride:manualRatioValue==null?null:{month,ratio:manualRatioValue,ratioPct:Number(manualRatio.ratioPct),note:manualRatio.note||'',updatedAt:manualRatio.updatedAt||''},
      carrySource:'계산 이월',
      sourceFiles:rps?.files||[],facilityCodes:rps?.facilities||[],rpsStatuses:rps?.statuses||[],
      rpsIssueDate:rps?.issueDate||null,rpsIssueDates:rps?.issueDates||[],
      deadline:recDeadlineForMonth(month)
    };
  })
}


function kstTodayIso(){const d=new Date(Date.now()+9*3600_000);return `${d.getUTCFullYear()}-${pad(d.getUTCMonth()+1)}-${pad(d.getUTCDate())}`}
function addYearsIso(iso,years){const m=String(iso||'').match(/^(\d{4})-(\d{2})-(\d{2})$/);if(!m)return null;const y=+m[1]+years,mo=+m[2],day=+m[3],last=new Date(Date.UTC(y,mo,0)).getUTCDate();return `${y}-${pad(mo)}-${pad(Math.min(day,last))}`}
function addMonthsIso(iso,months){const m=String(iso||'').match(/^(\d{4})-(\d{2})-(\d{2})$/);if(!m)return null;const base=new Date(Date.UTC(+m[1],+m[2]-1,1));base.setUTCMonth(base.getUTCMonth()+months);const y=base.getUTCFullYear(),mo=base.getUTCMonth()+1,day=+m[3],last=new Date(Date.UTC(y,mo,0)).getUTCDate();return `${y}-${pad(mo)}-${pad(Math.min(day,last))}`}
function lotAvailabilityDate(lot){if(lot.issueDate)return lot.issueDate;const [y,m]=String(lot.month||'').split('-').map(Number);return y&&m?new Date(Date.UTC(y,m,0)).toISOString().slice(0,10):'9999-12-31'}
function lifecycleSnapshot(baseLots,transactions,asOfIso=kstTodayIso()){
  const allTxs=[...(transactions||[])].filter(t=>String(t.date||'')<=asOfIso).sort((a,b)=>String(a.date).localeCompare(String(b.date))||String(a.updatedAt||'').localeCompare(String(b.updatedAt||'')));
  const manualIssuedLots=allTxs.filter(t=>t.type==='issued'&&Number(t.qty??t.issuedQty??0)>0).map(t=>({id:`manual_${t.id}`,month:`수기 ${String(t.date||'').slice(0,10)}`,qty:+Number(t.qty??t.issuedQty??0).toFixed(3),defaultIssueDate:t.date,issueDate:t.date,issueDateSource:'수기 발급',expiryDate:addYearsIso(t.date,3),confirmed:true,source:'수기 발급',note:t.note||'',manualIssued:true}));
  const lots=[...(baseLots||[]),...manualIssuedLots].map(x=>({...x,remaining:+Number(x.qty||0).toFixed(3),monetizedAllocated:0,monetizedAmountAllocated:0,monetizedAllocations:[],manualDisposedAllocated:0,autoExpiredAllocated:0,availabilityDate:lotAvailabilityDate(x)}));
  const txs=allTxs.filter(t=>t.type!=='issued');
  const monetizedTxs=txs.filter(t=>t.type==='monetized');
  const disposedTxs=txs.filter(t=>t.type==='disposed');
  const transactionMonetizedQty=monetizedTxs.reduce((a,t)=>a+Math.max(0,Number(t.qty??t.monetizedQty??0)||0),0);
  const transactionMonetizedAmount=monetizedTxs.reduce((a,t)=>a+Math.max(0,Number(t.amount??t.monetizedAmount??0)||0),0);
  const transactionDisposedQty=disposedTxs.reduce((a,t)=>a+Math.max(0,Number(t.qty??t.disposedQty??0)||0),0);
  let allocatedMonetized=0,allocatedDisposed=0,autoExpired=0,unallocatedMonetized=0,unallocatedDisposed=0;
  const expireBefore=(date,includeSame=false)=>{for(const lot of lots){if(!(lot.remaining>0)||lot.availabilityDate>asOfIso||!lot.expiryDate)continue;const expired=includeSame?lot.expiryDate<=date:lot.expiryDate<date;if(expired){const q=lot.remaining;lot.remaining=0;lot.autoExpiredAllocated=+(lot.autoExpiredAllocated+q).toFixed(3);autoExpired+=q}}};
  const consume=(tx)=>{
    expireBefore(String(tx.date||''),false);
    let need=Math.max(0,Number(tx.qty??tx.monetizedQty??tx.disposedQty??0)||0);
    if(!(need>0))return;
    const type=tx.type==='disposed'?'disposed':'monetized';
    let allocated=0;
    const applyCandidates=(candidates)=>{
      for(const lot of candidates){
        if(need<=1e-9)break;
        const q=Math.min(lot.remaining,need);lot.remaining=+(lot.remaining-q).toFixed(3);need=+(need-q).toFixed(3);allocated+=q;
        if(type==='disposed')lot.manualDisposedAllocated=+(lot.manualDisposedAllocated+q).toFixed(3);
        else{const txQty=Math.max(0,Number(tx.qty??tx.monetizedQty??0)||0),txAmount=Math.max(0,Number(tx.amount??tx.monetizedAmount??0)||0),unitPrice=txQty>0?txAmount/txQty:0,allocAmount=q*unitPrice;lot.monetizedAllocated=+(lot.monetizedAllocated+q).toFixed(3);lot.monetizedAmountAllocated=Math.round(Number(lot.monetizedAmountAllocated||0)+allocAmount);lot.monetizedAllocations.push({txId:tx.id||'',date:String(tx.date||''),qty:+q.toFixed(3),unitPrice:unitPrice>0?+unitPrice.toFixed(2):0,amount:Math.round(allocAmount)})}
      }
    };
    // 1차: 거래일 현재 발급일이 확인된 REC를 발급일 FIFO로 소진합니다.
    applyCandidates(lots.filter(l=>l.remaining>0&&l.availabilityDate<=String(tx.date||'')).sort((a,b)=>String(a.availabilityDate||'9999-12-31').localeCompare(String(b.availabilityDate||'9999-12-31'))||String(a.month||'').localeCompare(String(b.month||''))||String(a.id||'').localeCompare(String(b.id||''))));
    // 과거 실제 발급현황에는 발전월별 발급량만 있고 정확한 발급일이 없는 경우가 있습니다.
    // 입력된 수익화 거래량이 1차 후보보다 큰 경우에 한해, 실제 발급실적(RPS/첨부 발급현황)으로 확인된 다음 월 lot을
    // 발전월 FIFO로 보충 배정하여 '입력 거래량'과 원천 lot 합계가 어긋나지 않게 합니다. 발급예정 lot은 사용하지 않습니다.
    if(need>1e-9&&type==='monetized')applyCandidates(lots.filter(l=>l.remaining>0&&l.availabilityDate>String(tx.date||'')&&['actual','rps'].includes(String(l.issueStatusCode||''))).sort((a,b)=>String(a.month||'9999-99').localeCompare(String(b.month||'9999-99'))||String(a.id||'').localeCompare(String(b.id||''))));
    if(type==='disposed'){allocatedDisposed+=allocated;unallocatedDisposed+=Math.max(0,need)}else{allocatedMonetized+=allocated;unallocatedMonetized+=Math.max(0,need)}
  };  for(const tx of txs)consume(tx);
  expireBefore(asOfIso,false);
  const sixMonthDate=addMonthsIso(asOfIso,6);
  const availableLots=lots.filter(l=>l.availabilityDate<=asOfIso);
  const totalIssued=availableLots.reduce((a,l)=>a+Number(l.qty||0),0);
  const manualIssued=availableLots.filter(l=>l.manualIssued).reduce((a,l)=>a+Number(l.qty||0),0);
  const validRemaining=availableLots.reduce((a,l)=>a+Number(l.remaining||0),0);
  const expiryScheduled=availableLots.filter(l=>l.remaining>0&&l.expiryDate&&l.expiryDate>=asOfIso).reduce((a,l)=>a+l.remaining,0);
  const expiringSoon=availableLots.filter(l=>l.remaining>0&&l.expiryDate&&l.expiryDate>=asOfIso&&l.expiryDate<sixMonthDate).reduce((a,l)=>a+l.remaining,0);
  const unknownExpiry=availableLots.filter(l=>l.remaining>0&&!l.expiryDate).reduce((a,l)=>a+l.remaining,0);
  const unconfirmed=availableLots.filter(l=>l.remaining>0&&!l.confirmed).reduce((a,l)=>a+l.remaining,0);
  return{
    asOf:asOfIso,totalIssued:+totalIssued.toFixed(3),manualIssued:+manualIssued.toFixed(3),
    cumulativeMonetized:+transactionMonetizedQty.toFixed(3),allocatedMonetized:+allocatedMonetized.toFixed(3),cumulativeMonetizedAmount:Math.round(transactionMonetizedAmount),
    manualDisposed:+transactionDisposedQty.toFixed(3),allocatedManualDisposed:+allocatedDisposed.toFixed(3),autoExpired:+autoExpired.toFixed(3),totalDisposed:+(transactionDisposedQty+autoExpired).toFixed(3),
    remainingRec:+validRemaining.toFixed(3),expiryScheduled:+expiryScheduled.toFixed(3),expiringSoon:+expiringSoon.toFixed(3),unknownExpiry:+unknownExpiry.toFixed(3),unconfirmed:+unconfirmed.toFixed(3),
    unallocatedMonetized:+unallocatedMonetized.toFixed(3),unallocatedDisposed:+unallocatedDisposed.toFixed(3),lots:availableLots.map(l=>({...l,remaining:+Number(l.remaining||0).toFixed(3)}))
  };
}
function expiryStatus(lot,today=kstTodayIso()){
  if(Number(lot?.autoExpiredAllocated)>0)return{code:'expired',label:'만료·자동폐기'};
  if(!(Number(lot?.remaining)>0))return{code:'used',label:'소진'};
  if(!lot?.expiryDate)return{code:'unknown',label:'발급일 미확인'};
  if(lot.expiryDate<today)return{code:'expired',label:'만료'};
  if(lot.expiryDate<addMonthsIso(today,6))return{code:'soon',label:'6개월 이내 만료'};
  return{code:'safe',label:'유효'};
}


function summaryPeriod(summaryKey){
  const m=String(summaryKey||'').match(/^(20\d{2})(-season)?$/),y=m?Number(m[1]):new Date().getFullYear(),season=Boolean(m?.[2]);
  if(season)return{key:`${y}-season`,year:y,season:true,label:`${y}(계절)`,start:`${y}-03-01`,end:`${y+1}-02-${new Date(Date.UTC(y+1,2,0)).getUTCDate()}`};
  return{key:String(y),year:y,season:false,label:String(y),start:`${y}-01-01`,end:`${y}-12-31`};
}
function isoMin(...vals){return vals.filter(Boolean).sort()[0]||''}function isoMax(...vals){return vals.filter(Boolean).sort().at(-1)||''}
function daysBetweenInclusive(start,end){const a=parseDateOnly(start),b=parseDateOnly(end);return a&&b?Math.max(0,Math.round((b-a)/86400000)+1):0}
function safeAvg(vals){const a=vals.filter(v=>Number.isFinite(Number(v))).map(Number);return a.length?a.reduce((x,y)=>x+y,0)/a.length:null}
function summaryMetricFromMonthly(rows,{capacity=0,days=0}={}){const generation=Math.round(rows.reduce((a,r)=>a+Number(r.generation||0),0)),revenue=Math.round(rows.reduce((a,r)=>a+Number(r.revenue||0),0)),generationHours=rows.reduce((a,r)=>a+Number(r.generationHours||0),0),recQty=rows.reduce((a,r)=>a+Number(r.recQty||0),0),recRevenue=Math.round(rows.reduce((a,r)=>a+Number(r.recRevenue||0),0));return{generation,revenue,generationHours:+generationHours.toFixed(2),efficiency:capacity>0&&days>0?+(generation/(capacity*days*24)*100).toFixed(2):null,avgDailyGenerationHours:days>0?+(generationHours/days).toFixed(2):null,recQty:+recQty.toFixed(2),recRevenue}}
function averageMetricSets(sets){const active=(sets||[]).filter(x=>Number(x?.generation||0)>0),keys=['generation','revenue','generationHours','efficiency','avgDailyGenerationHours','recQty','recRevenue'],o={};for(const k of keys){const v=safeAvg(active.map(x=>x?.[k]));o[k]=v==null?null:(['generation','revenue','recRevenue'].includes(k)?Math.round(v):+v.toFixed(2))}return o}
function addMetricShares(rows,total){const keys=['generation','revenue','generationHours','efficiency','avgDailyGenerationHours','recQty','recRevenue'];return(rows||[]).map(r=>{const share={};for(const k of keys){const base=Number(total?.[k]);const val=Number(r?.[k]);share[k]=Number.isFinite(base)&&Number.isFinite(val)&&base!==0?+(val/base*100).toFixed(2):null}return{...r,share}})}
function buildAnnualSummary({summaryKey,rows,smpData,benchmark,cap1,cap2,baseMonthlyRows,recSupplyRatio,recWeight}){
  const spec=summaryPeriod(summaryKey),capacity=cap1+cap2,monthlyAgg=aggregate(rows,smpData,benchmark,{grain:'month',start:spec.start,end:spec.end,cap1,cap2}),groupGrain=spec.season?'season':'quarter',groupAgg=aggregate(rows,smpData,benchmark,{grain:groupGrain,start:spec.start,end:spec.end,cap1,cap2}),days=monthlyAgg.kpi.activeDays||0;
  const recMap=new Map((baseMonthlyRows||[]).map(r=>[r.month,r]));
  const groupLabelFor=(actual)=>{const x=String(actual||'');if(groupGrain==='quarter'){const m=x.match(/^(\d{4})-Q([1-4])$/);return m?`${m[1]}년 ${m[2]}분기`:x}const m=x.match(/^(\d{4})-S-(spring|summer|autumn|winter)$/);if(m){const names={spring:'봄',summer:'여름',autumn:'가을',winter:'겨울'};return `${m[1]}년 ${names[m[2]]}`}return x};
  const currentMonthly=monthlyAgg.series.map(r=>{const rr=recMap.get(String(r.actual).slice(0,7));return{period:r.actual,label:String(r.actual).slice(0,7),monthCount:Number(r.activeDays||0)>0?1:0,activeDays:Number(r.activeDays||0),generation:Number(r.kwh||0),revenue:Number(r.revenue||0),generationHours:Number(r.generationHours||0),efficiency:r.efficiency,avgDailyGenerationHours:r.avgDailyGenerationHours,recQty:Number(rr?.issuedRec||0),recRevenue:Number(rr?.estimatedRevenue||0)}});
  const currentWhole={...summaryMetricFromMonthly(currentMonthly,{capacity,days}),efficiency:monthlyAgg.kpi.efficiency,avgDailyGenerationHours:monthlyAgg.kpi.avgDailyGenerationHours,generationHours:monthlyAgg.kpi.generationHours,generation:Math.round(monthlyAgg.kpi.totalGeneration),revenue:Math.round(monthlyAgg.kpi.totalRevenue)};
  const groupCurrent=groupAgg.series.map(g=>{const prefix=String(g.actual||'');const months=currentMonthly.filter(r=>{const [y,m]=r.period.split('-').map(Number);if(groupGrain==='quarter')return `${y}-Q${Math.floor((m-1)/3)+1}`===prefix;const ss=seasonInfo(new Date(Date.UTC(y,m-1,1)));return `${ss.year}-S-${ss.code}`===prefix});return{period:prefix,label:groupLabelFor(prefix),monthCount:months.filter(x=>x.generation>0).length,activeDays:Number(g.activeDays||0),generation:Math.round(g.kwh||0),revenue:Math.round(g.revenue||0),generationHours:g.generationHours,efficiency:g.efficiency,avgDailyGenerationHours:g.avgDailyGenerationHours,recQty:months.reduce((a,r)=>a+r.recQty,0),recRevenue:months.reduce((a,r)=>a+r.recRevenue,0)}});
  const entities={current:{name:'현재 발전소',whole:currentWhole,monthlyAverage:averageMetricSets(currentMonthly),groupAverage:averageMetricSets(groupCurrent),months:addMetricShares(currentMonthly,currentWhole),groups:addMetricShares(groupCurrent,currentWhole)}};
  const benchmarkEntities=[['national','전국',benchmark?.nationalMonthly],...(benchmark?.regionNames||[]).map(n=>[n,n,benchmark?.regions?.[n]?.monthly])];
  for(const [key,name,profile] of benchmarkEntities){const bm=[];for(const r of monthlyAgg.series){const dt=parseDateOnly(`${String(r.actual).slice(0,7)}-01`),activeDaysCount=Number(r.activeDays||0),cf=Number(profile?.[dt?.getUTCMonth?.()]),known=activeDaysCount>0&&Number.isFinite(cf),genHours=known?activeDaysCount*24*cf/100:null,gen=capacity>0&&genHours!=null?Math.round(genHours*capacity):0,smp=key==='제주'?r.jejuSmp:r.smp,revenue=smp==null?0:Math.round(gen*Number(smp)),rec=gen*Number(recSupplyRatio||0)*Number(recWeight||1.5)/1000,rr=recMap.get(String(r.actual).slice(0,7)),recPrice=rr?.price;bm.push({period:r.actual,label:String(r.actual).slice(0,7),monthCount:known?1:0,activeDays:activeDaysCount,generation:gen,revenue,generationHours:genHours,efficiency:known?+cf.toFixed(2):null,avgDailyGenerationHours:known?+(24*cf/100).toFixed(2):null,recQty:rec,recRevenue:recPrice==null?0:rec*Number(recPrice)})}const whole=summaryMetricFromMonthly(bm,{capacity,days:bm.reduce((a,r)=>a+Number(r.activeDays||0),0)}),groups=[];for(const g of groupAgg.series){const months=bm.filter(r=>{const [y,m]=r.period.split('-').map(Number);if(groupGrain==='quarter')return `${y}-Q${Math.floor((m-1)/3)+1}`===g.actual;const ss=seasonInfo(new Date(Date.UTC(y,m-1,1)));return `${ss.year}-S-${ss.code}`===g.actual});const gg=summaryMetricFromMonthly(months,{capacity,days:months.reduce((a,r)=>a+Number(r.activeDays||0),0)});groups.push({...gg,period:g.actual,label:groupLabelFor(g.actual),monthCount:months.filter(x=>x.generation>0).length,activeDays:months.reduce((a,r)=>a+Number(r.activeDays||0),0)})}entities[key]={name,whole,monthlyAverage:averageMetricSets(bm),groupAverage:averageMetricSets(groups),months:addMetricShares(bm,whole),groups:addMetricShares(groups,whole)}}
  return{...spec,groupLabel:spec.season?'계절평균':'분기평균',sourceYear:benchmark?.year||null,zeroGenerationRule:'발전량 0인 날은 평균·이용률·일평균 계산의 분모에서 제외',entities};
}

function financeNpv(rate,flows){const r=Number(rate);return(flows||[]).reduce((a,cf,i)=>a+Number(cf||0)/Math.pow(1+r,i),0)}
function financeIrr(flows){
  const a=(flows||[]).map(Number);if(a.length<2||!a.some(v=>v<0)||!a.some(v=>v>0))return null;
  const f=r=>financeNpv(r,a);let lo=-0.9999,hi=1,flo=f(lo),fhi=f(hi),guard=0;
  while(flo*fhi>0&&hi<100&&guard<30){hi*=2;fhi=f(hi);guard++}
  if(!Number.isFinite(flo)||!Number.isFinite(fhi)||flo*fhi>0)return null;
  for(let i=0;i<160;i++){const mid=(lo+hi)/2,fm=f(mid);if(Math.abs(fm)<1e-7)return mid;if(flo*fm<=0){hi=mid;fhi=fm}else{lo=mid;flo=fm}}
  return(lo+hi)/2;
}
function financePayback(flows){let cum=Number(flows?.[0]||0);for(let i=1;i<(flows||[]).length;i++){const cf=Number(flows[i]||0),prev=cum;cum+=cf;if(cum>=0&&cf>0)return(i-1)+(-prev/cf)}return null}
function projectSensitivity(contract,discountRate=0.05){
  const basePlanYears=(contract?.planYears||projectFinance.planYears||[]),totalPlanGen=basePlanYears.reduce((a,x)=>a+Number(x.generationKwh||0),0),totalPlanRev=basePlanYears.reduce((a,x)=>a+Number(x.revenueWon||0),0),scenarios=[['비관',.90,.80,1.15],['약비관',.95,.90,1.07],['현재',1,1,1],['약낙관',1.05,1.10,.93],['낙관',1.10,1.20,.85]],smp=Number(contract?.planSmpWonPerKwh||0),rec=Math.max(0,totalPlanGen>0?totalPlanRev/totalPlanGen-smp:Number(contract?.planRecWonPerKwh||0)),baseUnit=smp+rec||1,baseCapex=Number(contract?.constructionCostExVat||0),baseRevenues=basePlanYears.map(x=>Number(x.revenueWon||0));
  return scenarios.map(([label,smpMult,recMult,capexMult])=>{const revenueFactor=(smp*smpMult+rec*recMult)/baseUnit,flows=[-baseCapex*capexMult,...baseRevenues.map(v=>v*revenueFactor)],irr=financeIrr(flows),npv=financeNpv(discountRate,flows),payback=financePayback(flows);return{label,smpPct:smpMult*100,recPct:recMult*100,capexPct:capexMult*100,projectIrrPct:irr==null?null:+(irr*100).toFixed(2),npvWon:Math.round(npv),paybackYears:payback==null?null:+payback.toFixed(2)}})
}
function dayOfYearFromIso(iso){const m=String(iso||'').match(/^(\d{4})-(\d{2})-(\d{2})$/);if(!m)return null;const y=+m[1],dt=new Date(Date.UTC(y,+m[2]-1,+m[3])),jan1=new Date(Date.UTC(y,0,1));return Math.floor((dt-jan1)/86400000)+1}
function projectSensitivityComparison({contract,planYears,forecastParts,discountRate=0.05}){
  const totalPlanGen=(planYears||[]).reduce((a,x)=>a+Number(x.generationKwh||0),0),totalPlanRev=(planYears||[]).reduce((a,x)=>a+Number(x.revenueWon||0),0),scenarios=[['비관',.90,.80,1.15],['약비관',.95,.90,1.07],['현재',1,1,1],['약낙관',1.05,1.10,.93],['낙관',1.10,1.20,.85]],smp=Number(contract?.planSmpWonPerKwh||0),rec=Math.max(0,totalPlanGen>0?totalPlanRev/totalPlanGen-smp:Number(contract?.planRecWonPerKwh||0)),baseUnit=smp+rec||1,baseCapex=Number(contract?.constructionCostExVat||0),baseRevenues=(planYears||[]).map(x=>Number(x.revenueWon||0));
  return scenarios.map(([label,smpMult,recMult,capexMult])=>{const revenueFactor=(smp*smpMult+rec*recMult)/baseUnit,planFlows=[-baseCapex*capexMult,...baseRevenues.map(v=>v*revenueFactor)],forecastFlows=[-baseCapex*capexMult,...forecastParts.map(x=>Number(x.actualFixedWon||0)+Number(x.remainingPlanWon||0)*revenueFactor-Number(x.actualMaintenanceWon||0))],planIrr=financeIrr(planFlows),forecastIrr=financeIrr(forecastFlows),planNpv=financeNpv(discountRate,planFlows),forecastNpv=financeNpv(discountRate,forecastFlows),planPayback=financePayback(planFlows),forecastPayback=financePayback(forecastFlows);return{label,smpPct:smpMult*100,recPct:recMult*100,capexPct:capexMult*100,projectIrrPct:planIrr==null?null:+(planIrr*100).toFixed(2),npvWon:Math.round(planNpv),paybackYears:planPayback==null?null:+planPayback.toFixed(2),forecastIrrPct:forecastIrr==null?null:+(forecastIrr*100).toFixed(2),forecastNpvWon:Math.round(forecastNpv),forecastPaybackYears:forecastPayback==null?null:+forecastPayback.toFixed(2)}})
}

function monthStartIso(iso,offset=0){const m=String(iso||'').match(/^(\d{4})-(\d{2})/);if(!m)return null;return new Date(Date.UTC(+m[1],+m[2]-1+Number(offset||0),1)).toISOString().slice(0,10)}
function addDaysProjectIso(iso,n){const m=String(iso||'').match(/^(\d{4})-(\d{2})-(\d{2})$/);if(!m)return null;return new Date(Date.UTC(+m[1],+m[2]-1,+m[3]+Number(n||0))).toISOString().slice(0,10)}
function projectPeriodForYearNo(financeStart,yearNo){const start=monthStartIso(financeStart,(Number(yearNo)-1)*12),next=monthStartIso(start,12);return{yearNo:Number(yearNo),start,end:addDaysProjectIso(next,-1)}}
function projectYearNoForDate(iso,financeStart){const a=String(financeStart||'').match(/^(\d{4})-(\d{2})/),b=String(iso||'').match(/^(\d{4})-(\d{2})/);if(!a||!b)return null;const diff=(+b[1]*12+(+b[2]-1))-(+a[1]*12+(+a[2]-1));return diff<0?null:Math.floor(diff/12)+1}
function daysInclusiveIso(a,b){const x=parseDateOnly(a),y=parseDateOnly(b);return x&&y?Math.max(0,Math.floor((y-x)/86400000)+1):0}
function projectMonthKey(iso){return String(iso||'').slice(0,7)}
function sumBy(arr,key){return(arr||[]).reduce((a,x)=>a+Number(x?.[key]||0),0)}
function buildProjectAnalysis({rows,smpData,baseMonthlyRows,transactions,recLifecycle,currentRecPrice=null,liveRepayment,maintenanceLedger,discountRate=0.05}){
  const contract=projectFinance.contract||{},planYears=projectFinance.planYears||[],repayment=liveRepayment||projectFinance.actualRepayment||{},financeStart=repayment.financeStart||'2022-02-01',planCount=planYears.length||20,financeEnd=projectPeriodForYearNo(financeStart,planCount).end,maintenance=maintenanceLedger?.items||[];
  const planMapByNo=new Map(planYears.map(x=>[Number(x.yearNo),x])),yearActual=new Map(),recGroupSeed=()=>({recValuationWon:0,recValuationPeriodAvgWon:0,recRealizedWon:0,recRealizedQty:0,recAllocatedRealizedWon:0,recAllocatedRealizedQty:0,recUnrealizedQty:0,recIssuedQty:0,recActualIssuedQty:0,recExpectedIssuedQty:0,recRemainingIssuedQty:0,recRemainingExpectedQty:0,recPriceWeighted:0,recMarketPriceSum:0,recMarketPriceCount:0}),ensureYear=n=>{if(!yearActual.has(n))yearActual.set(n,{yearNo:n,generationKwh:0,smpRevenueWon:0,days:new Set(),...recGroupSeed(),repaymentInclVat:0,principalWon:0,interestWon:0,vatWon:0,maintenanceWon:0});return yearActual.get(n)};
  const monthActual=new Map(),ensureMonth=k=>{if(!monthActual.has(k))monthActual.set(k,{month:k,generationKwh:0,smpRevenueWon:0,days:new Set(),...recGroupSeed(),repaymentInclVat:0,principalWon:0,interestWon:0,vatWon:0,maintenanceWon:0});return monthActual.get(k)};
  for(const r of(rows||[])){
    const ts=String(r?.ts||''),day=ts.slice(0,10),n=projectYearNoForDate(day,financeStart);if(!(n>=1&&n<=planCount))continue;const k1=Number(r?.inv1Kwh||0),k2=Number(r?.inv2Kwh||0),kwh=Number(r?.totalKwh??r?.kwh??(k1+k2));if(!Number.isFinite(kwh))continue;const y=ensureYear(n),m=ensureMonth(projectMonthKey(day));y.generationKwh+=kwh;m.generationKwh+=kwh;if(kwh>0){y.days.add(day);m.days.add(day)}const smp=r.invoiceSmp??getSmp(new Date(r.ts),smpData,'mainland','day').value;if(smp!=null&&kwh>0){const rev=kwh*Number(smp);y.smpRevenueWon+=rev;m.smpRevenueWon+=rev}
  }
  const valuationPrice=Number(currentRecPrice);
  const recMonthMeta=new Map((baseMonthlyRows||[]).map(r=>[String(r.month||'').slice(0,7),r]));
  const lifecycleLotsForProject=Array.isArray(recLifecycle?.lots)?recLifecycle.lots:[];
  const projectRecLots=[];
  const lifecycleMonths=new Set();
  for(const lot of lifecycleLotsForProject){
    const sourceMonth=/^20\d{2}-\d{2}$/.test(String(lot.month||''))?String(lot.month):projectMonthKey(lot.issueDate||lot.availabilityDate||'');
    if(!sourceMonth)continue;
    if(/^20\d{2}-\d{2}$/.test(String(lot.month||'')))lifecycleMonths.add(sourceMonth);
    const meta=recMonthMeta.get(sourceMonth)||{},realizedQty=Math.max(0,Number(lot.monetizedAllocated||0)),realizedWon=Math.max(0,Number(lot.monetizedAmountAllocated||0));
    const actualIssued=Boolean(meta.issuedDone)||meta.actualIssuedRec!=null||Boolean(lot.manualIssued)||realizedQty>0||String(lot.source||'').includes('RPS 발급실적');
    projectRecLots.push({sourceMonth,qty:Math.max(0,Number(lot.qty||0)),remaining:Math.max(0,Number(lot.remaining||0)),realizedQty,realizedWon,actualIssued});
  }
  // 아직 발급일이 오지 않아 lifecycle 스냅샷에 들어오지 않은 발전월은 '발급예정'으로 별도 포함합니다.
  for(const r of(baseMonthlyRows||[])){
    const sourceMonth=String(r.month||'').slice(0,7);if(!/^20\d{2}-\d{2}$/.test(sourceMonth)||lifecycleMonths.has(sourceMonth))continue;
    const qty=Math.max(0,Number(r.issuedRec??r.estimatedRec??0));if(!(qty>0))continue;
    projectRecLots.push({sourceMonth,qty,remaining:qty,realizedQty:0,realizedWon:0,actualIssued:Boolean(r.issuedDone)||r.actualIssuedRec!=null});
  }
  // 각 금융연차/월의 실제 REC 시장단가 평균(월평균값의 산술평균)을 별도로 보존합니다.
  for(const r of(baseMonthlyRows||[])){
    const month=String(r.month||'').slice(0,7),price=Number(r.price);if(!/^20\d{2}-\d{2}$/.test(month)||!(price>0))continue;
    const n=projectYearNoForDate(`${month}-01`,financeStart);if(!(n>=1&&n<=planCount))continue;
    for(const g of[ensureYear(n),ensureMonth(month)]){g.recMarketPriceSum+=price;g.recMarketPriceCount+=1}
  }
  for(const lot of projectRecLots){
    const sourceMonth=lot.sourceMonth,n=projectYearNoForDate(`${sourceMonth}-01`,financeStart);if(!(n>=1&&n<=planCount))continue;
    const currentPrice=Number.isFinite(valuationPrice)&&valuationPrice>0?valuationPrice:0;
    for(const g of[ensureYear(n),ensureMonth(sourceMonth)]){
      g.recIssuedQty+=lot.qty;
      if(lot.actualIssued)g.recActualIssuedQty+=lot.qty;else g.recExpectedIssuedQty+=lot.qty;
      g.recUnrealizedQty+=lot.remaining;
      if(lot.actualIssued)g.recRemainingIssuedQty+=lot.remaining;else g.recRemainingExpectedQty+=lot.remaining;
      g.recAllocatedRealizedQty+=lot.realizedQty;g.recAllocatedRealizedWon+=lot.realizedWon;
      g.recValuationWon+=lot.remaining*currentPrice;
      if(currentPrice>0&&lot.remaining>0)g.recPriceWeighted+=currentPrice*lot.remaining;
    }
  }
  // 기간 평균 시장단가 기준 평가금은 현재가 기준 평가금과 별도로 계산합니다.
  for(const g of yearActual.values()){const avg=g.recMarketPriceCount>0?g.recMarketPriceSum/g.recMarketPriceCount:null;g.recPeriodAvgPrice=avg;g.recValuationPeriodAvgWon=avg==null?0:g.recUnrealizedQty*avg}
  for(const g of monthActual.values()){const avg=g.recMarketPriceCount>0?g.recMarketPriceSum/g.recMarketPriceCount:null;g.recPeriodAvgPrice=avg;g.recValuationPeriodAvgWon=avg==null?0:g.recUnrealizedQty*avg}
  for(const t of(transactions||[])){
    const date=String(t.date||'').slice(0,10),n=projectYearNoForDate(date,financeStart);if(!(n>=1&&n<=planCount))continue;
    if(t.type==='monetized'){const yy=ensureYear(n),mm=ensureMonth(projectMonthKey(date)),amt=Number(t.amount??t.monetizedAmount??0)||0,qty=Number(t.qty??t.monetizedQty??0)||0;yy.recRealizedWon+=amt;mm.recRealizedWon+=amt;yy.recRealizedQty+=qty;mm.recRealizedQty+=qty}
  }
  for(const inv of(repayment.allInvoices||[])){
    if(!inv?.isDue)continue;const date=String(inv.dueDate||'').slice(0,10),n=projectYearNoForDate(date,financeStart);if(!(n>=1&&n<=planCount))continue;const y=ensureYear(n),m=ensureMonth(projectMonthKey(date));for(const g of[y,m]){g.repaymentInclVat+=Number(inv.gross||0);g.principalWon+=Number(inv.actualPrincipalWon||0);g.interestWon+=Number(inv.actualInterestWon||0);g.vatWon+=Number(inv.actualVatWon||0)}
  }
  for(const item of maintenance){const date=String(item.date||'').slice(0,10);if(!date||date>kstTodayIso())continue;const n=projectYearNoForDate(date,financeStart);if(!(n>=1&&n<=planCount))continue;const amount=Number(item.amount||0);ensureYear(n).maintenanceWon+=amount;ensureMonth(projectMonthKey(date)).maintenanceWon+=amount}
  const planAmortByDueMonth=new Map();for(const x of(repayment.amortization||[])){const k=projectMonthKey(x.plannedDueDate||'');if(!k)continue;const a=planAmortByDueMonth.get(k)||{planPrincipalWon:0,planInterestWon:0,planVatWon:0,planGrossWon:0};a.planPrincipalWon+=Number(x.planPrincipalWon||0);a.planInterestWon+=Number(x.planInterestWon||0);a.planVatWon+=Number(x.planVatWon||0);a.planGrossWon+=Number(x.planGrossWon||0);planAmortByDueMonth.set(k,a)};
  const monthly=[];let planCum=-Number(contract.supportVatOneTime||0),actualCum=-Number(contract.supportVatOneTime||0);for(let i=0;i<planCount*12;i++){
    const month=projectMonthKey(monthStartIso(financeStart,i)),yearNo=Math.floor(i/12)+1,plan=planMapByNo.get(yearNo)||{},a=monthActual.get(month)||{},planGen=Number(plan.generationKwh||0)/12,planRev=Number(plan.revenueWon||0)/12,planSmp=planGen*Number(contract.planSmpWonPerKwh||0),planRec=Math.max(0,planRev-planSmp),inst=planAmortByDueMonth.get(month)||{},planPrincipal=Number(inst.planPrincipalWon||0),planInterest=Number(inst.planInterestWon||0),planVat=Number(inst.planVatWon||0),planRepay=Number(inst.planGrossWon||0),planNet=planRev-planRepay;planCum+=planNet;const actualGen=Number(a.generationKwh||0),actualSmp=Math.round(Number(a.smpRevenueWon||0)),actualRecVal=Math.round(Number(a.recValuationWon||0)),actualRecRealAllocated=Math.round(Number(a.recAllocatedRealizedWon||0)),actualRecRealCash=Math.round(Number(a.recRealizedWon||0)),actualValRev=actualSmp+actualRecVal+actualRecRealAllocated,actualCashRev=actualSmp+actualRecRealCash,actualRepay=Math.round(Number(a.repaymentInclVat||0)),actualMaint=Math.round(Number(a.maintenanceWon||0)),hasActual=Boolean(actualGen>0||actualRepay>0||actualMaint>0||actualRecVal!==0||actualRecRealAllocated!==0||actualRecRealCash!==0),actualNet=hasActual?actualCashRev-actualRepay-actualMaint:null,actualValNet=hasActual?actualValRev-actualRepay-actualMaint:null;if(hasActual)actualCum+=actualNet;const recQty=Number(a.recIssuedQty||0);monthly.push({period:month,yearNo,planGenerationKwh:+planGen.toFixed(3),actualGenerationKwh:hasActual?+actualGen.toFixed(3):null,planSmpRevenueWon:Math.round(planSmp),planRecRevenueWon:Math.round(planRec),planRevenueWon:Math.round(planRev),actualSmpRevenueWon:hasActual?actualSmp:null,actualRecValuationWon:hasActual?actualRecVal:null,actualRecValuationCurrentWon:hasActual&&Number.isFinite(valuationPrice)&&valuationPrice>0?actualRecVal:null,actualRecValuationPeriodAvgWon:hasActual&&a.recPeriodAvgPrice!=null?Math.round(Number(a.recValuationPeriodAvgWon||0)):null,actualRecIssuedQty:hasActual?+Number(a.recIssuedQty||0).toFixed(3):null,actualRecActualIssuedQty:hasActual?+Number(a.recActualIssuedQty||0).toFixed(3):null,actualRecExpectedIssuedQty:hasActual?+Number(a.recExpectedIssuedQty||0).toFixed(3):null,actualRecUnrealizedQty:hasActual?+Number(a.recUnrealizedQty||0).toFixed(3):null,actualRecRemainingIssuedQty:hasActual?+Number(a.recRemainingIssuedQty||0).toFixed(3):null,actualRecRemainingExpectedQty:hasActual?+Number(a.recRemainingExpectedQty||0).toFixed(3):null,actualRecMarketAvgWonPerRec:hasActual&&Number(a.recMarketPriceCount||0)>0?Math.round(Number(a.recPeriodAvgPrice||0)):null,actualRecCurrentWonPerRec:hasActual&&Number(a.recUnrealizedQty||0)>0&&Number.isFinite(valuationPrice)&&valuationPrice>0?Math.round(valuationPrice):null,actualRecRealizedWon:hasActual?actualRecRealAllocated:null,actualRecRealizedQty:hasActual?+Number(a.recAllocatedRealizedQty||0).toFixed(3):null,actualRecCashRealizedWon:hasActual?actualRecRealCash:null,actualValuationRevenueWon:hasActual?actualValRev:null,actualCashRevenueWon:hasActual?actualCashRev:null,planPrincipalWon:Math.round(planPrincipal),planInterestWon:Math.round(planInterest),planVatWon:Math.round(planVat),planRepaymentWon:Math.round(planRepay),actualPrincipalWon:hasActual?Math.round(Number(a.principalWon||0)):null,actualInterestWon:hasActual?Math.round(Number(a.interestWon||0)):null,actualVatWon:hasActual?Math.round(Number(a.vatWon||0)):null,actualRepaymentWon:hasActual?actualRepay:null,actualMaintenanceWon:hasActual?actualMaint:null,planTotalExpenseWon:Math.round(planPrincipal+planInterest+planVat),actualTotalExpenseWon:hasActual?Math.round(Number(a.principalWon||0)+Number(a.interestWon||0)+Number(a.vatWon||0)+actualMaint):null,planNetCashflowWon:Math.round(planNet),actualCashflowWon:actualNet,actualValuationCashflowWon:actualValNet,planCumulativeWon:Math.round(planCum),actualCumulativeWon:hasActual?Math.round(actualCum):null,actualSmpAvgWonPerKwh:actualGen>0?+(actualSmp/actualGen).toFixed(2):null,actualRecAvgWonPerRec:Number(a.recUnrealizedQty||0)>0?Math.round(Number(a.recPriceWeighted||0)/Number(a.recUnrealizedQty||0)):null,actualRecRealizedAvgWonPerRec:Number(a.recAllocatedRealizedQty||0)>0?Math.round(actualRecRealAllocated/Number(a.recAllocatedRealizedQty||0)):null,activeDays:a.days?.size||0});
  }
  const yearly=[];planCum=-Number(contract.supportVatOneTime||0);actualCum=-Number(contract.supportVatOneTime||0);for(const plan of planYears){const n=Number(plan.yearNo),period=projectPeriodForYearNo(financeStart,n),a=yearActual.get(n)||{},months=monthly.filter(x=>x.yearNo===n),planSmp=Math.round(Number(plan.generationKwh||0)*Number(contract.planSmpWonPerKwh||0)),planRec=Math.round(Number(plan.revenueWon||0)-planSmp),planPrincipal=Math.round(sumBy(months,'planPrincipalWon')),planInterest=Math.round(sumBy(months,'planInterestWon')),planVat=Math.round(sumBy(months,'planVatWon')),planRepay=Math.round(sumBy(months,'planRepaymentWon')),planNet=Number(plan.revenueWon||0)-planRepay;planCum+=planNet;const activeDays=a.days?.size||0,periodDays=daysInclusiveIso(period.start,period.end),factor=periodDays>0?activeDays/periodDays:0,planCompGen=Math.round(Number(plan.generationKwh||0)*factor),planCompRev=Math.round(Number(plan.revenueWon||0)*factor),actualGen=Number(a.generationKwh||0),smp=Math.round(Number(a.smpRevenueWon||0)),recVal=Math.round(Number(a.recValuationWon||0)),recRealAllocated=Math.round(Number(a.recAllocatedRealizedWon||0)),recRealCash=Math.round(Number(a.recRealizedWon||0)),valRev=smp+recVal+recRealAllocated,cashRev=smp+recRealCash,repay=Math.round(Number(a.repaymentInclVat||0)),maint=Math.round(Number(a.maintenanceWon||0)),hasActual=Boolean(activeDays>0||repay>0||maint>0||recVal!==0||recRealAllocated!==0||recRealCash!==0),cashflow=hasActual?cashRev-repay-maint:null,valCashflow=hasActual?valRev-repay-maint:null;if(hasActual)actualCum+=cashflow;yearly.push({yearNo:n,referenceYear:plan.year,periodStart:period.start,periodEnd:period.end,periodLabel:`${period.start} ~ ${period.end}`,planGenerationKwh:Number(plan.generationKwh||0),actualGenerationKwh:hasActual?+actualGen.toFixed(1):null,generationAchievementPct:planCompGen>0?+(actualGen/planCompGen*100).toFixed(1):null,planComparableGeneration:planCompGen,planSmpRevenueWon:planSmp,planRecRevenueWon:planRec,planRevenueWon:Number(plan.revenueWon||0),planComparableRevenue:planCompRev,actualSmpRevenueWon:hasActual?smp:null,actualRecValuationWon:hasActual?recVal:null,actualRecValuationCurrentWon:hasActual&&Number.isFinite(valuationPrice)&&valuationPrice>0?recVal:null,actualRecValuationPeriodAvgWon:hasActual&&a.recPeriodAvgPrice!=null?Math.round(Number(a.recValuationPeriodAvgWon||0)):null,actualRecIssuedQty:hasActual?+Number(a.recIssuedQty||0).toFixed(3):null,actualRecActualIssuedQty:hasActual?+Number(a.recActualIssuedQty||0).toFixed(3):null,actualRecExpectedIssuedQty:hasActual?+Number(a.recExpectedIssuedQty||0).toFixed(3):null,actualRecUnrealizedQty:hasActual?+Number(a.recUnrealizedQty||0).toFixed(3):null,actualRecRemainingIssuedQty:hasActual?+Number(a.recRemainingIssuedQty||0).toFixed(3):null,actualRecRemainingExpectedQty:hasActual?+Number(a.recRemainingExpectedQty||0).toFixed(3):null,actualRecMarketAvgWonPerRec:hasActual&&Number(a.recMarketPriceCount||0)>0?Math.round(Number(a.recPeriodAvgPrice||0)):null,actualRecCurrentWonPerRec:hasActual&&Number(a.recUnrealizedQty||0)>0&&Number.isFinite(valuationPrice)&&valuationPrice>0?Math.round(valuationPrice):null,actualRecRealizedWon:hasActual?recRealAllocated:null,actualRecRealizedQty:hasActual?+Number(a.recAllocatedRealizedQty||0).toFixed(3):null,actualRecCashRealizedWon:hasActual?recRealCash:null,actualValuationRevenueWon:hasActual?valRev:null,actualCashRevenueWon:hasActual?cashRev:null,revenueAchievementPct:planCompRev>0?+(valRev/planCompRev*100).toFixed(1):null,planPrincipalWon:planPrincipal,planInterestWon:planInterest,planVatWon:planVat,scheduledRepaymentWon:planRepay,actualPrincipalWon:hasActual?Math.round(Number(a.principalWon||0)):null,actualInterestWon:hasActual?Math.round(Number(a.interestWon||0)):null,actualVatWon:hasActual?Math.round(Number(a.vatWon||0)):null,actualRepaymentWon:hasActual?repay:null,actualMaintenanceWon:hasActual?maint:null,planCashflowWon:Math.round(planNet),actualCashflowWon:cashflow,actualValuationCashflowWon:valCashflow,planCumulativeWon:Math.round(planCum),actualCumulativeWon:hasActual?Math.round(actualCum):null,activeDays,actualSmpAvgWonPerKwh:actualGen>0?+(smp/actualGen).toFixed(2):null,actualRecAvgWonPerRec:Number(a.recUnrealizedQty||0)>0?Math.round(Number(a.recPriceWeighted||0)/Number(a.recUnrealizedQty||0)):null,actualRecRealizedAvgWonPerRec:Number(a.recAllocatedRealizedQty||0)>0?Math.round(recRealAllocated/Number(a.recAllocatedRealizedQty||0)):null});}
  let cumSmp=0,cumRecVal=0,cumRecReal=0,cumMaint=0,cumRepay=0,cumPrincipal=0,cumInterest=0,cumVat=0,cumRecIssued=0,cumRecExpected=0,cumRecRemaining=0;
  for(const r of yearly){
    if(r.actualSmpRevenueWon!=null)cumSmp+=Number(r.actualSmpRevenueWon||0);
    if(r.actualRecValuationWon!=null)cumRecVal+=Number(r.actualRecValuationWon||0);
    if(r.actualRecRealizedWon!=null)cumRecReal+=Number(r.actualRecRealizedWon||0);
    if(r.actualMaintenanceWon!=null)cumMaint+=Number(r.actualMaintenanceWon||0);
    if(r.actualRepaymentWon!=null)cumRepay+=Number(r.actualRepaymentWon||0);
    if(r.actualPrincipalWon!=null)cumPrincipal+=Number(r.actualPrincipalWon||0);
    if(r.actualInterestWon!=null)cumInterest+=Number(r.actualInterestWon||0);
    if(r.actualVatWon!=null)cumVat+=Number(r.actualVatWon||0);
    cumRecIssued+=Number(r.actualRecActualIssuedQty||0);cumRecExpected+=Number(r.actualRecExpectedIssuedQty||0);cumRecRemaining+=Number(r.actualRecUnrealizedQty||0);
    Object.assign(r,{cumulativeSmpRevenueWon:Math.round(cumSmp),cumulativeRecValuationWon:Math.round(cumRecVal),cumulativeRecRealizedWon:Math.round(cumRecReal),cumulativeMaintenanceWon:Math.round(cumMaint),cumulativeRepaymentWon:Math.round(cumRepay),cumulativePrincipalWon:Math.round(cumPrincipal),cumulativeInterestWon:Math.round(cumInterest),cumulativeVatWon:Math.round(cumVat),cumulativeRecActualIssuedQty:+cumRecIssued.toFixed(3),cumulativeRecExpectedIssuedQty:+cumRecExpected.toFixed(3),cumulativeRecRemainingQty:+cumRecRemaining.toFixed(3),planTotalExpenseWon:Math.round(Number(r.planPrincipalWon||0)+Number(r.planInterestWon||0)+Number(r.planVatWon||0)),actualTotalExpenseWon:r.actualRepaymentWon==null&&r.actualMaintenanceWon==null?null:Math.round(Number(r.actualPrincipalWon||0)+Number(r.actualInterestWon||0)+Number(r.actualVatWon||0)+Number(r.actualMaintenanceWon||0))});
  }
  const covered=yearly.filter(x=>Number(x.activeDays||0)>0),generationKwh=sumBy(covered,'actualGenerationKwh'),planComparableGeneration=sumBy(covered,'planComparableGeneration'),smpRevenueWon=sumBy(covered,'actualSmpRevenueWon'),recValuationWon=sumBy(yearly,'actualRecValuationWon'),recValuationQty=sumBy(yearly,'actualRecUnrealizedQty'),recActualIssuedQty=sumBy(yearly,'actualRecActualIssuedQty'),recExpectedIssuedQty=sumBy(yearly,'actualRecExpectedIssuedQty'),recRealizedAllocatedWon=sumBy(yearly,'actualRecRealizedWon'),recRealizedWon=sumBy(yearly,'actualRecCashRealizedWon'),planComparableRevenue=sumBy(covered,'planComparableRevenue'),marketRevenueWon=smpRevenueWon+recValuationWon+recRealizedAllocatedWon,realizedRevenueWon=smpRevenueWon+recRealizedWon,alignedRepayment=sumBy(yearly.filter(x=>x.actualGenerationKwh!=null),'actualRepaymentWon'),maintenanceWon=sumBy(yearly,'actualMaintenanceWon');
  const dates=(rows||[]).filter(r=>Number(r?.totalKwh??r?.kwh??0)>0).map(r=>String(r.ts||'').slice(0,10)).filter(Boolean).sort(),dataEnd=dates.at(-1)||kstTodayIso(),currentYearNo=Math.min(planCount,Math.max(1,projectYearNoForDate(dataEnd,financeStart)||1)),currentPeriod=projectPeriodForYearNo(financeStart,currentYearNo),currentElapsedFraction=Math.min(1,Math.max(0,daysInclusiveIso(currentPeriod.start,dataEnd)/Math.max(1,daysInclusiveIso(currentPeriod.start,currentPeriod.end))));
  const forecastParts=planYears.map(plan=>{const n=Number(plan.yearNo),actual=yearly.find(x=>x.yearNo===n),planRevenue=Number(plan.revenueWon||0);if(n<currentYearNo)return{yearNo:n,actualFixedWon:Number(actual?.actualValuationRevenueWon||0),actualMaintenanceWon:Number(actual?.actualMaintenanceWon||0),remainingPlanWon:0};if(n===currentYearNo)return{yearNo:n,actualFixedWon:Number(actual?.actualValuationRevenueWon||0),actualMaintenanceWon:Number(actual?.actualMaintenanceWon||0),remainingPlanWon:Math.max(0,planRevenue*(1-currentElapsedFraction))};return{yearNo:n,actualFixedWon:0,actualMaintenanceWon:0,remainingPlanWon:planRevenue}});
  discountRate=Number(discountRate);if(!Number.isFinite(discountRate)||discountRate<=-0.99||discountRate>5)discountRate=.05;const projectFlows=[-Number(contract.constructionCostExVat||0),...planYears.map(x=>Number(x.revenueWon||0))],projectIrr=financeIrr(projectFlows),projectNpv=financeNpv(discountRate,projectFlows),projectPayback=financePayback(projectFlows),forecastProjectFlows=[-Number(contract.constructionCostExVat||0),...forecastParts.map(x=>Number(x.actualFixedWon||0)+Number(x.remainingPlanWon||0)-Number(x.actualMaintenanceWon||0))],forecastProjectIrr=financeIrr(forecastProjectFlows),forecastProjectNpv=financeNpv(discountRate,forecastProjectFlows),forecastProjectPayback=financePayback(forecastProjectFlows);
  const ownerFlows=[-Number(contract.supportVatOneTime||0),...yearly.map(x=>Number(x.planRevenueWon||0)-Number(x.scheduledRepaymentWon||0))],ownerIrr=financeIrr(ownerFlows),ownerNpv=financeNpv(discountRate,ownerFlows),ownerPayback=financePayback(ownerFlows),forecastOwnerFlows=[-Number(contract.supportVatOneTime||0),...yearly.map(x=>{if(x.yearNo<currentYearNo)return Number(x.actualCashRevenueWon||0)-Number(x.actualRepaymentWon||0)-Number(x.actualMaintenanceWon||0);if(x.yearNo===currentYearNo)return Number(x.actualCashRevenueWon||0)+Number(forecastParts.find(p=>p.yearNo===x.yearNo)?.remainingPlanWon||0)-Number(x.actualRepaymentWon||0)-Math.max(0,Number(x.scheduledRepaymentWon||0)-Number(x.actualRepaymentWon||0))-Number(x.actualMaintenanceWon||0);return Number(x.planRevenueWon||0)-Number(x.scheduledRepaymentWon||0)})],forecastOwnerIrr=financeIrr(forecastOwnerFlows),forecastOwnerNpv=financeNpv(discountRate,forecastOwnerFlows),forecastOwnerPayback=financePayback(forecastOwnerFlows),sensitivity=projectSensitivityComparison({contract,planYears,forecastParts,discountRate});
  const totalPlanGeneration=planYears.reduce((a,x)=>a+Number(x.generationKwh||0),0),totalPlanRevenue=Number(contract.planTotalRevenue20Years||0),planBlendedRevenueWonPerKwh=totalPlanGeneration>0?totalPlanRevenue/totalPlanGeneration:null,planImpliedRecRevenueWonPerKwh=planBlendedRevenueWonPerKwh==null?null:Math.max(0,planBlendedRevenueWonPerKwh-Number(contract.planSmpWonPerKwh||0)),forecastTotalRevenue=forecastParts.reduce((a,x)=>a+Number(x.actualFixedWon||0)+Number(x.remainingPlanWon||0),0),baseCapex=Number(contract.constructionCostExVat||0),projectSimpleRoiPct=baseCapex>0?+((totalPlanRevenue-baseCapex)/baseCapex*100).toFixed(1):null,forecastSimpleRoiPct=baseCapex>0?+((forecastTotalRevenue-maintenanceWon-baseCapex)/baseCapex*100).toFixed(1):null;
  const financing=repayment.financing||{principalWon:Number(contract.repaymentPrincipalSchedule||contract.ktInvestment||0),interestWon:Number(contract.financingInterest||0),supplyTotalWon:Number(contract.installmentSupplyTotal||0),vatWon:Number(contract.installmentRepaymentInclVat||0)-Number(contract.installmentSupplyTotal||0),grossWon:Number(contract.installmentRepaymentInclVat||0),monthlyGrossWon:Number(contract.monthlyInstallmentInclVat||0),totalInterestPctOfPrincipal:Number(contract.repaymentPrincipalSchedule||0)>0?+(Number(contract.financingInterest||0)/Number(contract.repaymentPrincipalSchedule)*100).toFixed(2):null};
  const normalizedRepayment={...projectFinance.actualRepayment,...repayment,paidInclVat:Number(repayment.duePaidInclVat??repayment.paidInclVat??0),completionPct:Number(repayment.completionPct??projectFinance.actualRepayment?.completionPct??0),supportPassThroughInvoiceInclVat:Number(repayment.supportPassThroughInvoiceInclVat??projectFinance.actualRepayment?.supportPassThroughInvoiceInclVat??0),remainingInclVat:Number(repayment.remainingFinancingInclVat??repayment.remainingInclVat??0),remainingInstallments:Number(repayment.remainingScheduledInstallments??repayment.remainingInstallments??0),financing};
  return{source:{...projectFinance.source,repaymentFile:repayment.fileName||projectFinance.source?.repaymentFile,repaymentUrl:repayment.fileUrl||null,repaymentSource:repayment.source||'static',repaymentModifiedTime:repayment.fileModifiedTime||null,repaymentAsOf:repayment.asOf||kstTodayIso(),repaymentExtractedThrough:repayment.recentInvoices?.[0]?.invoiceDate||projectFinance.source?.repaymentExtractedThrough,maintenanceFile:maintenanceLedger?.file?.name||'JCPC_태양광_유지보수비_수기입력.xlsx',maintenanceModifiedTime:maintenanceLedger?.file?.modifiedTime||null,maintenanceError:maintenanceLedger?.error||''},contract,costBreakdown:projectFinance.costBreakdown,planYears,actualRepayment:normalizedRepayment,repaymentSchedule:repayment,maintenance:{items:[...maintenance].sort((a,b)=>String(b.date).localeCompare(String(a.date))),totalWon:Math.round(maintenanceWon),file:maintenanceLedger?.file?.name||maintenanceLedger?.fileName||'JCPC_태양광_유지보수비_수기입력.xlsx',error:maintenanceLedger?.error||''},financeCalendar:{start:financeStart,end:financeEnd,rule:repayment.financeYearRule||`첫 일반 원리금 계산서가 속한 달의 1일부터 12개월씩 금융연차 구분`,firstInvoiceDate:repayment.firstInvoiceDate||null},dataCoverage:{start:dates[0]||null,end:dates.at(-1)||null,activeDays:covered.reduce((a,x)=>a+Number(x.activeDays||0),0),rule:'발전량 0인 날은 평균·계획대비 환산 분모에서 제외'},actual:{generationKwh:+generationKwh.toFixed(1),planComparableGeneration,planComparableRevenue,smpRevenueWon:Math.round(smpRevenueWon),recValuationWon:Math.round(recValuationWon),recValuationQty:+recValuationQty.toFixed(3),recActualIssuedQty:+recActualIssuedQty.toFixed(3),recExpectedIssuedQty:+recExpectedIssuedQty.toFixed(3),recValuationPriceWonPerRec:Number.isFinite(valuationPrice)&&valuationPrice>0?Math.round(valuationPrice):null,recRealizedAllocatedWon:Math.round(recRealizedAllocatedWon),recRealizedWon:Math.round(recRealizedWon),marketRevenueWon:Math.round(marketRevenueWon),realizedRevenueWon:Math.round(realizedRevenueWon),maintenanceWon:Math.round(maintenanceWon),repaymentPaidSameCoverageInclVat:Math.round(alignedRepayment),repaymentPaidAllInclVat:Number(normalizedRepayment.paidInclVat||0),totalExpenseSameCoverageWon:Math.round(alignedRepayment+maintenanceWon),netMarketAfterSameCoverageRepaymentWon:Math.round(marketRevenueWon-alignedRepayment-maintenanceWon),netRealizedAfterSameCoverageRepaymentWon:Math.round(realizedRevenueWon-alignedRepayment-maintenanceWon)},achievement:{generationPct:planComparableGeneration>0?+(generationKwh/planComparableGeneration*100).toFixed(1):null,revenuePct:planComparableRevenue>0?+(marketRevenueWon/planComparableRevenue*100).toFixed(1):null,repaymentPct:Number(normalizedRepayment.completionPct||0)},simplePlanNet20YearsWon:Number(contract.planTotalRevenue20Years||0)-Number(contract.clientTotalRepaymentInclVat||0),investmentMetrics:{discountRatePct:+(discountRate*100).toFixed(3),projectIrrSpreadPct:projectIrr==null?null:+((projectIrr-discountRate)*100).toFixed(2),forecastProjectIrrSpreadPct:forecastProjectIrr==null?null:+((forecastProjectIrr-discountRate)*100).toFixed(2),equityIrrSpreadPct:ownerIrr==null?null:+((ownerIrr-discountRate)*100).toFixed(2),forecastEquityIrrSpreadPct:forecastOwnerIrr==null?null:+((forecastOwnerIrr-discountRate)*100).toFixed(2),planBlendedRevenueWonPerKwh:planBlendedRevenueWonPerKwh==null?null:+planBlendedRevenueWonPerKwh.toFixed(2),planSmpWonPerKwh:Number(contract.planSmpWonPerKwh||0),planImpliedRecRevenueWonPerKwh:planImpliedRecRevenueWonPerKwh==null?null:+planImpliedRecRevenueWonPerKwh.toFixed(2),projectIrrPct:projectIrr==null?null:+(projectIrr*100).toFixed(2),projectNpvWon:Math.round(projectNpv),projectPaybackYears:projectPayback==null?null:+projectPayback.toFixed(2),projectSimpleRoiPct,equityIrrPct:ownerIrr==null?null:+(ownerIrr*100).toFixed(2),equityNpvWon:Math.round(ownerNpv),equityPaybackYears:ownerPayback==null?null:+ownerPayback.toFixed(2),forecastProjectIrrPct:forecastProjectIrr==null?null:+(forecastProjectIrr*100).toFixed(2),forecastProjectNpvWon:Math.round(forecastProjectNpv),forecastProjectPaybackYears:forecastProjectPayback==null?null:+forecastProjectPayback.toFixed(2),forecastProjectSimpleRoiPct:forecastSimpleRoiPct,forecastEquityIrrPct:forecastOwnerIrr==null?null:+(forecastOwnerIrr*100).toFixed(2),forecastEquityNpvWon:Math.round(forecastOwnerNpv),forecastEquityPaybackYears:forecastOwnerPayback==null?null:+forecastOwnerPayback.toFixed(2),forecastRevenue20YearsWon:Math.round(forecastTotalRevenue),forecastThrough:dataEnd,scopeNote:'Project 지표는 공사비 대비 발전사업 자체 수익성입니다. JCPC 지표는 실제 현금기준(SMP 현금수익 + 실제 REC 수익화 현금 - 원리금 - VAT - 유지보수비)으로 계산하며, 미수익화 REC 평가금은 현금흐름 IRR에는 넣지 않습니다. 실적반영 전망은 완료 연차 실제 현금수익, 현재 연차 실제 현금수익+잔여 계획수익, 미래 연차 계획수익을 사용합니다.'},sensitivity,comparison20:yearly,timeline:{monthly,yearly},yearly};
}
export async function buildDashboard({grain='month',start='',end='',forceSmp=false,compareOffsets=[],cap1=0,cap2=0,recWeight=1.5,recSupplyRatio=0.5,summaryKey='',discountRate=0.05,invoiceId='',salesTab='계산서(매출)',purchaseTab='계산서(매입)',correct=false,maintenanceFileName}={}){
  cap1=Number(cap1)||0;cap2=Number(cap2)||0;recWeight=Number(recWeight)||1.5;recSupplyRatio=Number(recSupplyRatio);if(!Number.isFinite(recSupplyRatio)||recSupplyRatio<0)recSupplyRatio=0.5;discountRate=Number(discountRate);if(!Number.isFinite(discountRate)||discountRate<=-0.99||discountRate>5)discountRate=.05;
  const offsets=[0,...compareOffsets.filter(x=>[1,2,3].includes(x))],mainMinStart=offsets.reduce((min,o)=>{const s=shiftYear(start,o);return!min||s<min?s:min},start),mainMaxEnd=end,summarySpec=summaryPeriod(summaryKey||String(new Date().getFullYear())),minStart=isoMin(mainMinStart,summarySpec.start,'2022-01-01'),maxEnd=isoMax(mainMaxEnd,summarySpec.end,kstTodayIso());
  const [{files,rowsDaily,rowsHourly,errors},smpData,benchmark,recHistory,manualLedger,rpsIssuance,issueDateOverrides,supplyRatioOverrides,liveRepayment,maintenanceLedger]=await Promise.all([loadGeneration({force:forceSmp}),loadSmpData({force:forceSmp,start:minStart,end:maxEnd}),loadRegionBenchmark({force:forceSmp}),loadRecMarketHistory({start:minStart,end:isoMin(maxEnd,kstTodayIso())||maxEnd,force:forceSmp}),loadRecManualLedger(),loadRecIssuanceData(),loadRecIssueDateOverrides(),loadRecSupplyRatioOverrides(),loadLiveProjectRepayment({contract:projectFinance.contract,invoiceId,purchaseTab}).catch(()=>null),loadProjectMaintenanceLedger(maintenanceFileName).catch(e=>({items:[],file:null,error:e?.message||String(e)}))]);
  let invoiceRows=[];try{if(invoiceId)invoiceRows=await loadSales(invoiceId,salesTab)}catch(e){errors.push('매출계산서: '+e.message)}
  const invoices=new Map(invoiceRows.map(x=>[x.month,x]));
  const invoiceLookup=createInvoiceSmpLookup(invoiceRows);
  const applyInvoices=source=>{const totals=new Map();for(const r of source){const m=String(r.ts).slice(0,7);totals.set(m,(totals.get(m)||0)+Number(r.totalKwh??r.kwh??(Number(r.inv1Kwh||0)+Number(r.inv2Kwh||0))))}return source.map(r=>{const m=String(r.ts).slice(0,7),inv=invoices.get(m),scale=correct&&inv&&totals.get(m)>0?inv.kwh/totals.get(m):1;return {...r,invoiceSmp:inv?.price,inv1Kwh:Number(r.inv1Kwh||0)*scale,inv2Kwh:Number(r.inv2Kwh||0)*scale,totalKwh:Number(r.totalKwh??r.kwh??(Number(r.inv1Kwh||0)+Number(r.inv2Kwh||0)))*scale}})};
  const rows=applyInvoices(grain==='hour'?rowsHourly:rowsDaily),canonicalRows=applyInvoices(rowsDaily);
  const periods=offsets.map(offset=>{const s=shiftYear(start,offset),e=shiftYear(end,offset);return{offset,start:s,end:e,...aggregate(rows,smpData,benchmark,{grain,start:s,end:e,offset,cap1,cap2,invoiceLookup})}}),primary=periods[0];
  const yearly=periods.map(p=>({label:p.offset?`${p.offset}년 전`:'현재',period:`${p.start} ~ ${p.end}`,kwh:p.kpi.totalGeneration,revenue:p.kpi.totalRevenue,avgSmp:p.kpi.weightedSmp,efficiency:p.kpi.efficiency,generationHours:p.kpi.generationHours,avgDailyGenerationHours:p.kpi.avgDailyGenerationHours}));
  const selectedMwh=primary.kpi.totalGeneration/1000;
  const kstNow=new Date(Date.now()+9*3600_000),nowYm=`${kstNow.getUTCFullYear()}-${pad(kstNow.getUTCMonth()+1)}`;
  let currentMarketRow=(recHistory?.series||[]).find(x=>x?.ok&&x.month===nowYm)||null;
  if(!currentMarketRow){try{const currentMarket=await loadRecMarket({force:forceSmp});if(currentMarket?.ok)currentMarketRow=currentMarket}catch{}}
  const monthlyRaw=recMonthlySummary(canonicalRows,rpsIssuance?.map,recWeight,recSupplyRatio,supplyRatioOverrides?.map),priceMap=new Map((recHistory?.series||[]).filter(x=>x?.ok).map(x=>[x.month,x]));
  const transactions=[...(manualLedger.items||[])].sort((a,b)=>String(a.date).localeCompare(String(b.date))||String(a.updatedAt).localeCompare(String(b.updatedAt)));
  const monthEndIso=ym=>{const [y,m]=String(ym).split('-').map(Number);return new Date(Date.UTC(y,m,0)).toISOString().slice(0,10)};
  const todayIso=kstTodayIso();
  const baseMonthlyRows=monthlyRaw.map(r=>{
    const override=issueDateOverrides?.map?.get?.(r.month)||null;
    // 기본 발급일: 발전월 말일 + 90일. 실제 발급현황에 발급량이 확인되면 그 자체를 발급완료 근거로 봅니다.
    // 실제 발급일이 없는 실적 파일은 기본일이 아직 미래인 경우 '확인일(오늘)'을 임시 적용일로 사용하고,
    // 이후 사용자가 실제 발급일을 수기로 저장하면 그 날짜가 최우선입니다.
    const defaultIssueDate=recDeadlineForMonth(r.month)?.date||null;
    const actualIssuedByData=r.actualIssuedRec!=null&&Number(r.actualIssuedRec)>=0;
    const inferredActualIssueDate=actualIssuedByData&&defaultIssueDate&&defaultIssueDate>todayIso?todayIso:defaultIssueDate;
    const issueDate=override?.issueDate||r.rpsIssueDate||inferredActualIssueDate||defaultIssueDate;
    const manualCompleted=Boolean(override?.issuedDone)||Boolean(override?.issueDate&&override.issueDate<=todayIso);
    const autoCompleted=Boolean(!override&&issueDate&&issueDate<=todayIso);
    const issuedDone=manualCompleted||actualIssuedByData||Boolean(r.rpsIssueDate)||autoCompleted;
    const issueStatusCode=manualCompleted?'manual':(r.rpsIssueDate?'rps':(actualIssuedByData?'actual':(autoCompleted?'auto':'pending')));
    const issueStatus=manualCompleted?'발급완료(수동)':(r.rpsIssueDate?'발급완료(RPS)':(actualIssuedByData?'발급완료(실적)':(autoCompleted?'발급완료(기간기준)':'발급예정')));
    const issueDateSource=override?(manualCompleted?'수동 발급완료':'수기 발급일'):(r.rpsIssueDate?'RPS 실제 발급일':(actualIssuedByData?(defaultIssueDate&&defaultIssueDate>todayIso?'REC 발급현황 확인일':'REC 발급현황 + 기본 적용일'):'기본 계산(월말+90일)'));
    const p=priceMap.get(r.month),price=p?.avg??p?.close??null;
    return{...r,defaultIssueDate,issueDate,issueDateSource,issuedDone,issueStatusCode,issueStatus,expiryDate:issueDate?addYearsIso(issueDate,3):null,price:price==null?null:+Number(price).toFixed(0),priceDate:p?.date||null,estimatedRevenue:price==null?null:Math.round(r.issuedRec*price)};
  });
  const lifecycleLots=baseMonthlyRows.filter(r=>Number(r.issuedRec||0)>0).map(r=>({id:`lot_${r.month}`,month:r.month,qty:+Number(r.issuedRec||0).toFixed(3),defaultIssueDate:r.defaultIssueDate,issueDate:r.issueDate,issueDateSource:r.issueDateSource,issuedDone:r.issuedDone,issueStatusCode:r.issueStatusCode,issueStatus:r.issueStatus,expiryDate:r.expiryDate,confirmed:Boolean(['manual','rps','actual'].includes(r.issueStatusCode)),source:r.source}));
  const lifecycle=lifecycleSnapshot(lifecycleLots,transactions,todayIso);
  const lotStateMap=new Map(lifecycle.lots.map(l=>[l.month,l]));
  const monthlyRows=baseMonthlyRows.map(r=>{
    const snap=lifecycleSnapshot(lifecycleLots,transactions,monthEndIso(r.month));
    const lot=lotStateMap.get(r.month);
    const status=!r.issuedDone?{code:'unknown',label:'미발급'}:expiryStatus(lot||{...r,remaining:r.issuedRec,expiryDate:r.expiryDate},todayIso);
    const pendingQty=!r.issuedDone?Math.max(0,Number(r.issuedRec??r.estimatedRec??0)):0;
    const lifecycleRemaining=lot?.remaining??null;
    const valuationRemainingRec=lifecycleRemaining!=null?Math.max(0,Number(lifecycleRemaining||0)):pendingQty;
    const realizedQty=Math.max(0,Number(lot?.monetizedAllocated||0));
    const realizedWon=Math.max(0,Number(lot?.monetizedAmountAllocated||0));
    return{...r,cumulativeRec:snap.totalIssued,cumulativeMonetized:snap.cumulativeMonetized,cumulativeMonetizedAllocated:snap.allocatedMonetized,cumulativeMonetizedAmount:snap.cumulativeMonetizedAmount,cumulativeDisposed:snap.totalDisposed,remainingRec:snap.remainingRec,lifecycleRemaining,valuationRemainingRec:+valuationRemainingRec.toFixed(3),pendingExpectedRec:+pendingQty.toFixed(3),realizedQty:+realizedQty.toFixed(3),realizedWon:Math.round(realizedWon),realizedUnitPrice:realizedQty>0?Math.round(realizedWon/realizedQty):null,expiryStatus:status.label,expiryStatusCode:status.code};
  });
  const generationMap=new Map(monthlyRows.map(r=>[r.month,r]));
  const buildRecSeries=(periodStart,periodEnd)=>monthKeys(periodStart,periodEnd).map(month=>generationMap.get(month)||{month,kwh:0,mwh:0,supplyKwh:0,supplyMwh:0,supplyRatio:null,weight:recWeight,calcRec:0,issuedRec:0,estimatedRec:0,source:'데이터 없음',deadline:recDeadlineForMonth(month),price:null,priceDate:null,estimatedRevenue:null,cumulativeRec:null,cumulativeMonetized:null,cumulativeMonetizedAmount:null,remainingRec:null});
  const recSeries=buildRecSeries(start,end),recComparisons=periods.slice(1).map(p=>({offset:p.offset,label:`${p.offset}년 전`,start:p.start,end:p.end,series:buildRecSeries(p.start,p.end)}));
  const estimatedRec=recSeries.reduce((a,r)=>a+Number(r.issuedRec??r.estimatedRec??0),0);
  const selectedSupplyKwh=recSeries.reduce((a,r)=>a+Number(r.supplyKwh||0),0);
  const latestMarket=currentMarketRow?{ok:true,source:recHistory?.source||'한국전력거래소 REC 현물시장 OpenAPI(15099762)',...currentMarketRow,fetchedAt:new Date().toISOString()}:(recHistory?.latest?{ok:true,source:recHistory.source,...recHistory.latest,fetchedAt:recHistory.fetchedAt}:{ok:false,source:recHistory?.source,message:recHistory?.message,fetchedAt:recHistory?.fetchedAt}),recPrice=latestMarket?.avg??latestMarket?.close??null,lastMonthly=monthlyRows.at(-1);
  const issuanceWarnings=baseMonthlyRows.filter(r=>r.actualIssuedWarning||r.rpsSupplyWarning).flatMap(r=>[r.rpsSupplyWarning&&{month:r.month,type:'supply',message:r.rpsSupplyWarning,raw:r.rpsSupplyRaw,used:r.supplyKwh},r.actualIssuedWarning&&{month:r.month,type:'issued',message:r.actualIssuedWarning,raw:r.actualIssuedRaw,used:r.issuedRec}].filter(Boolean));
  const pendingExpectedRec=monthlyRows.reduce((a,r)=>a+Number(r.pendingExpectedRec||0),0);
  const valuationRemainingRecTotal=monthlyRows.reduce((a,r)=>a+Number(r.valuationRemainingRec||0),0);
  const rec={weight:recWeight,supplyRatio:recSupplyRatio,issuanceWarnings,selectedMwh:+selectedMwh.toFixed(3),selectedSupplyMwh:+(selectedSupplyKwh/1000).toFixed(3),estimatedRec:+estimatedRec.toFixed(3),carryBalance:+Number(recSeries.at(-1)?.carryOut||0).toFixed(3),estimatedRevenue:recPrice==null?null:Math.round(estimatedRec*recPrice),market:latestMarket,marketHistory:recHistory,series:recSeries,comparisons:recComparisons,recentMonths:monthlyRows,rpsIssuance:{files:rpsIssuance?.files||[],rows:rpsIssuance?.rows||[],rawRows:rpsIssuance?.rawRows||[],errors:rpsIssuance?.errors||[],latestMonth:rpsIssuance?.latestMonth||null,hasActual:(rpsIssuance?.rows||[]).length>0},ledger:{cumulativeRec:lifecycle.totalIssued,manualIssued:lifecycle.manualIssued,cumulativeMonetized:lifecycle.cumulativeMonetized,manualDisposed:lifecycle.manualDisposed,autoExpired:lifecycle.autoExpired,totalDisposed:lifecycle.totalDisposed,remainingRec:lifecycle.remainingRec,pendingExpectedRec:+pendingExpectedRec.toFixed(3),valuationRemainingRecTotal:+valuationRemainingRecTotal.toFixed(3),expiryScheduled:lifecycle.expiryScheduled,expiringSoon:lifecycle.expiringSoon,unknownExpiry:lifecycle.unknownExpiry,unconfirmed:lifecycle.unconfirmed,unallocatedMonetized:lifecycle.unallocatedMonetized,unallocatedDisposed:lifecycle.unallocatedDisposed,cumulativeMonetizedAmount:lifecycle.cumulativeMonetizedAmount,transactions:[...transactions].sort((a,b)=>String(b.date).localeCompare(String(a.date))||String(b.updatedAt).localeCompare(String(a.updatedAt))),lots:[...lifecycle.lots].sort((a,b)=>String(a.expiryDate||'9999').localeCompare(String(b.expiryDate||'9999'))||String(a.month).localeCompare(String(b.month))).map(l=>({...l,status:expiryStatus(l,todayIso)})),issueDateLots:[...lifecycleLots].sort((a,b)=>String(b.month).localeCompare(String(a.month))).map(l=>({...l,status:l.issuedDone?expiryStatus({...l,remaining:l.qty,autoExpiredAllocated:0},todayIso):{code:'unknown',label:'미발급'}})),file:manualLedger.file?.name||'REC_수익화_수기입력.xlsx',fileModifiedTime:manualLedger.file?.modifiedTime||null,error:manualLedger.error||'',issueDateFile:issueDateOverrides.file?.name||'REC_발급일_수기입력.xlsx',issueDateFileModifiedTime:issueDateOverrides.file?.modifiedTime||null,issueDateError:issueDateOverrides.error||'',supplyRatioFile:supplyRatioOverrides.file?.name||'REC_공급비율_수기입력.xlsx',supplyRatioFileModifiedTime:supplyRatioOverrides.file?.modifiedTime||null,supplyRatioError:supplyRatioOverrides.error||'',supplyRatioOverrides:[...(supplyRatioOverrides.items||[])].sort((a,b)=>String(b.month).localeCompare(String(a.month)))},rule:'REC 산정 = RPS 인정 공급전력량(kWh) ÷ 1,000 × 가중치 → 소수점 4째 자리 이하 절사 → 전월 이월분 합산 → 정수 REC 발급, 소수부는 다음 달 이월',validityRule:'기본 발급일은 발전월 말일 + 90일로 계산하고, 그 발급일로부터 3년을 유효기간 만료일로 계산합니다. RPS 실제 발급일 또는 수기 수정값이 있으면 이를 우선합니다. 수익화·직접폐기 수량은 FIFO(먼저 발급된 REC부터)로 차감하며, 만료된 미수익화 잔량은 자동 폐기로 계산합니다. 만료 6개월 이내 잔량은 폐기예정 REC로 별도 표시합니다.',priceRule:'REC 라인은 화면에서 적용단가 또는 기간 시장단가를 선택해 볼 수 있습니다. 평가금액은 수익화·폐기되지 않은 유효 잔여 REC에만 현재가/특정일/직접입력 기준가를 적용하고, 이미 수익화된 수량은 실제 수익화 단가와 실현금액으로 별도 집계합니다.',assumption:`월별 수기 공급비율이 있으면 이를 최우선 적용하고, 그 다음 RPS 발급내역 Excel의 실제 공급전력량/실제 발급량을 사용합니다. 둘 다 없으면 발전보고서 발전량의 ${Math.round(recSupplyRatio*100)}%를 공급전력량으로 추정합니다. 계산 REC는 소수점 셋째 자리까지 보유하고 넷째 자리 이하를 절사하며, 1 REC 미만 소수부는 다음 달 계산에 자동 이월합니다. 실제 RPS 발급실적이 있으면 실제 발급량이 최종 우선입니다.`};
  const annualSummary=buildAnnualSummary({summaryKey:summarySpec.key,rows:canonicalRows,smpData,benchmark,cap1,cap2,baseMonthlyRows,recSupplyRatio,recWeight});
  const projectAnalysis=buildProjectAnalysis({rows:canonicalRows,smpData,baseMonthlyRows,transactions,recLifecycle:lifecycle,currentRecPrice:recPrice,liveRepayment,maintenanceLedger,discountRate});
  const genYears=[...new Set(canonicalRows.map(r=>Number(String(r.ts||'').slice(0,4))).filter(y=>y>=2020&&y<=2100))].sort((a,b)=>b-a),summaryOptions=genYears.flatMap(y=>[{key:String(y),label:String(y)},{key:`${y}-season`,label:`${y}(계절)`}]);
  const maxIso=arr=>arr.filter(Boolean).sort().at(-1)||null,latestGenerationTs=maxIso(canonicalRows.map(r=>r.ts)),latestGenerationFile=maxIso(files.map(f=>f.modifiedTime)),latestSmpFile=maxIso((smpData.meta?.yearStatus||[]).map(x=>x.modifiedTime)),latestSmpKey=maxIso([...(smpData.hourly?.keys?.()||[])]),latestSmpMonth=maxIso([...(smpData.monthly?.keys?.()||[])]),recDateRaw=latestMarket?.date?String(latestMarket.date):'',recDataDate=/^\d{8}$/.test(recDateRaw)?`${recDateRaw.slice(0,4)}-${recDateRaw.slice(4,6)}-${recDateRaw.slice(6,8)}`:(recDateRaw||null);
  const updateMeta={generation:{dataDate:latestGenerationTs?String(latestGenerationTs).slice(0,10):null,fileModifiedAt:latestGenerationFile},smp:{dataDate:latestSmpKey?String(latestSmpKey).slice(0,10):(latestSmpMonth?`${latestSmpMonth}-01`:null),fileModifiedAt:latestSmpFile},rec:{dataDate:recDataDate,cacheUpdatedAt:recHistory?.cache?.updatedAt||recHistory?.cache?.fileModifiedTime||null},region:{period:benchmark?.nationalPeriod||benchmark?.period||benchmark?.year||null,checkedAt:benchmark?.fetchedAt||null}};
  const generationRange={start:isoMin(...canonicalRows.map(r=>String(r.ts||'').slice(0,10)).filter(Boolean)),end:isoMax(...canonicalRows.map(r=>String(r.ts||'').slice(0,10)).filter(Boolean))};
  return{invoiceRows,syncedAt:new Date().toISOString(),updateMeta,generationRange,fileCount:files.length,files:files.sort((a,b)=>String(b.modifiedTime).localeCompare(String(a.modifiedTime))),errors,smpMeta:smpData.meta,capacities:{inv1:cap1,inv2:cap2,total:cap1+cap2},benchmark,annualSummary,projectAnalysis,summaryOptions,kpi:primary.kpi,series:primary.series,comparisons:periods.slice(1).map(p=>({offset:p.offset,label:`${p.offset}년 전`,start:p.start,end:p.end,series:p.series,kpi:p.kpi})),yearly,rec,links};
}
