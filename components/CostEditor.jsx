'use client';
import {useState} from 'react';
import {MoreRows} from './Pagination';
import {canReference,normalizeCostNumber,validCostNumber} from '../lib/scenario.mjs';
const fmt=v=>Math.round(Number(v)||0).toLocaleString('ko-KR');
const pctFmt=v=>Number(v).toLocaleString('ko-KR',{maximumFractionDigits:8});
function groupsFor(lines){
 const groups=new Map();
 for(const r of lines){const parts=r.number.split('.');for(let i=1;i<parts.length;i++){const prefix=parts.slice(0,i).join('.');if(!groups.has(prefix))groups.set(prefix,[]);groups.get(prefix).push(r.id);}}
 return [...groups].filter(([,ids])=>ids.length>1);
}
function compactRefs(refs,lines,groups){
 const left=new Set(refs),labels=[];
 for(const [prefix,ids] of groups.slice().sort((a,b)=>a[0].split('.').length-b[0].split('.').length))if(ids.every(id=>left.has(id))){labels.push(prefix+' 하위');ids.forEach(id=>left.delete(id));}
 for(const r of lines)if(left.has(r.id))labels.push(r.number);
 return labels;
}
export default function CostEditor({p,result,update}){
 const [openRef,setOpenRef]=useState(null),[error,setError]=useState(''),[limit,setLimit]=useState(10);
 const lines=result.lines,groups=groupsFor(lines);
 const patch=(id,change)=>{setError('');update({costs:{...p.costs,[id]:{...p.costs?.[id],...change}}});};
 function editNumber(r,e){const number=normalizeCostNumber(e.currentTarget.value);if(!validCostNumber(number,lines,r.id)){setError(`${r.label}: 번호는 1, 1.1, 3.3.1 형식으로 중복 없이 입력하세요.`);e.currentTarget.value=r.number;return;}e.currentTarget.value=number;if(number!==r.number)patch(r.id,{number});else setError('');}
 function setRefs(r,refs){const unique=[...new Set(refs)];if(unique.some(id=>!canReference(lines,r.id,id))){setError('자기 자신 또는 순환참조가 발생하는 항목은 선택할 수 없습니다.');return;}patch(r.id,{refs:unique});}
 function setMode(r,mode){if(mode===r.mode)return;patch(r.id,{mode,value:mode==='rate'?(r.base?r.amount/r.base*100:0):r.amount});}
 return <div className="scenario costEditor"><details className="costEditorDetail"><summary className="costEditorSummary"><span>총 사업비 · 세부 원가</span><strong>{fmt(result.total*result.vat)}원 <small>{p.vat?'VAT 포함':'VAT 별도'}</small></strong></summary>
 <div className="costEditorBody">
 <div className="costTotals"><div><span>공급가액</span><b>{fmt(result.total)}원</b></div><div><span>부가세 (10%)</span><b>{fmt(result.total*.1)}원</b></div><div className="costTotalFinal"><span>총 공사비 (VAT 포함)</span><b>{fmt(result.total*1.1)}원</b></div></div>
 <p className="costHelp">번호는 직접 편집할 수 있습니다. 비율 방식은 선택한 참조 항목의 공급가액 합계 × 비율로 계산합니다. 설정은 사업장별로 브라우저에 저장되며, 상단 Drive 설정 저장으로 동기화할 수 있습니다.</p>
 {error&&<p className="costError" role="alert">{error}</p>}
 <table className="costEditTable"><colgroup><col className="costColNo"/><col className="costColLabel"/><col className="costColRefs"/><col className="costColMode"/><col className="costColInput"/><col className="costColAmount"/></colgroup><thead><tr><th>번호</th><th>비용 항목</th><th>참조번호</th><th>입력방식</th><th>입력값 (원 / %)</th><th>공급가액 (원)</th></tr></thead><tbody>{lines.slice(0,limit).map(r=>{const isRate=r.mode==='rate',allowed=lines.filter(x=>canReference(lines,r.id,x.id)),short=compactRefs(r.refs,lines,groups),full=lines.filter(x=>r.refs.includes(x.id)).map(x=>x.number+' '+x.label).join(', ');return <tr key={r.id}>
 <td className="costNo"><input aria-label={r.label+' 번호'} key={r.number} defaultValue={r.number} onBlur={e=>editNumber(r,e)} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();if(e.key==='Escape'){e.currentTarget.value=r.number;e.currentTarget.blur();}}} maxLength={24} inputMode="text"/></td>
 <td className="costName"><b>{r.label}</b></td>
 <td className="costRefs"><span className="costMobileLabel">참조번호</span><button type="button" className="costRefButton" aria-expanded={openRef===r.id} aria-label={r.label+' 참조번호 선택'} title={full||'참조 항목 없음'} onClick={()=>setOpenRef(openRef===r.id?null:r.id)}><span>{short.length?short.slice(0,2).join(' + ')+(short.length>2?' 외 '+(short.length-2)+'개':''):'선택 안 함'}</span><span aria-hidden="true">▾</span></button>
 {openRef===r.id&&<div className="costRefPanel"><div className="costRefHeading"><b>참조 항목 선택 ({r.refs.length})</b><button type="button" onClick={()=>setOpenRef(null)}>완료</button></div><div className="costRefOptions">{groups.map(([prefix,ids])=>{const choices=ids.filter(id=>allowed.some(x=>x.id===id));if(choices.length!==ids.length)return null;const checked=ids.every(id=>r.refs.includes(id));return <label className="costRefGroup" key={'g'+prefix}><input type="checkbox" checked={checked} onChange={()=>setRefs(r,checked?r.refs.filter(id=>!ids.includes(id)):[...r.refs,...ids])}/><span><b>{prefix} 하위 전체</b><small>{ids.length}개 항목</small></span></label>})}{lines.filter(x=>x.id!==r.id).map(x=><label key={x.id} className={!allowed.some(a=>a.id===x.id)?'costRefDisabled':''}><input type="checkbox" checked={r.refs.includes(x.id)} disabled={!allowed.some(a=>a.id===x.id)} onChange={e=>setRefs(r,e.target.checked?[...r.refs,x.id]:r.refs.filter(id=>id!==x.id))}/><span><b>{x.number}</b> {x.label}<small>{fmt(x.amount)}원</small></span></label>)}</div><div className="costRefFooter"><button type="button" onClick={()=>setRefs(r,[])}>선택 해제</button><span>합계 {fmt(r.base)}원</span></div></div>}
 {isRate&&<small className={r.refs.length?'costBase':'costMissing'}>{r.refs.length?'기준 '+fmt(r.base)+'원':'참조번호를 선택하세요'}</small>}</td>
 <td className="costMode"><span className="costMobileLabel">입력방식</span><select aria-label={r.label+' 입력방식'} value={r.mode} onChange={e=>setMode(r,e.target.value)}><option value="manual">직접</option><option value="rate">비율</option></select></td>
 <td className="costInput"><span className="costMobileLabel">{isRate?'비율':'직접 금액'}</span><div className="costValue"><input aria-label={r.label+(isRate?' 비율':' 금액')} type="number" inputMode="decimal" step="any" min="0" value={r.input} onChange={e=>{const v=Number(e.target.value);if(Number.isFinite(v)&&v>=0)patch(r.id,{value:v});}}/><span>{isRate?'%':'원'}</span></div></td>
 <td className="costAmount"><span className="costMobileLabel">공급가액</span><b>{fmt(r.amount)}<span className="costMobileLabel costWon">원</span></b>{isRate&&r.refs.length>0&&<small>{pctFmt(r.input)}% 적용</small>}</td>
 </tr>})}</tbody><tfoot><tr><th colSpan="5">총 공급가액</th><td>{fmt(result.total)}원</td></tr></tfoot></table><MoreRows total={lines.length} limit={limit} onChange={v=>{setOpenRef(null);setLimit(v)}}/>
 <p className="costHelp">번호를 바꿔도 이미 선택한 참조 항목은 유지됩니다. 하위 전체 선택은 현재 하위 항목을 한 번에 선택하는 기능이며, 같은 항목은 중복 합산하지 않습니다.</p>
 </div></details></div>;
}
