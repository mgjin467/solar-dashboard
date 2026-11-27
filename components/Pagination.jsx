'use client';
import React,{Children,cloneElement,isValidElement,useState} from 'react';
import {pageBatch,pageWindow} from '../lib/pagination.mjs';
export function MoreRows({total,limit,onChange,step=10,unit='개',label=''}){
 const {shown,remaining,next,more,canCollapse,showPager}=pageWindow(total,limit,step);
 if(!showPager)return null;
 return <div className="unifiedPager noPrint"><span aria-live="polite">{label&&`${label} · `}{shown.toLocaleString('ko-KR')} / {total.toLocaleString('ko-KR')}{unit} 표시</span><div className="unifiedPagerActions">{canCollapse&&<button type="button" onClick={()=>onChange(step)}><i className="pagerChevron up" aria-hidden="true"/>접기</button>}{remaining>0&&<button type="button" className="pagerPrimary" onClick={()=>onChange(next)}><i className="pagerChevron" aria-hidden="true"/>{more}{unit} 더 보기 <small>({remaining}{unit} 남음)</small></button>}</div></div>;
}
// Keep rows in DOM for the existing PDF report; only hide the tail on screen.
export function PagedTable({children,scrollClass='tableScroll',step=10,groupSize=1,label=''}){
 const batch=pageBatch(step,groupSize);
 const [limit,setLimit]=useState(batch);
 const table=Children.only(children);
 let total=0;
 const content=Children.map(table.props.children,part=>{
  if(!isValidElement(part)||part.type!=='tbody')return part;
  const rows=Children.toArray(part.props.children);total=rows.length;
  return cloneElement(part,{},rows.map((row,index)=>index>=limit&&isValidElement(row)?cloneElement(row,{className:[row.props.className,'pagedRowHidden'].filter(Boolean).join(' ')}):row));
 });
 return <><div className={scrollClass}>{cloneElement(table,{},content)}</div><MoreRows total={total} limit={limit} onChange={setLimit} step={batch} label={label}/></>;
}
