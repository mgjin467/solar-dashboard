import {NextResponse} from 'next/server';
import * as XLSX from 'xlsx';
import {downloadScenarioSettings,saveScenarioSettings} from '@/lib/drive';
export const dynamic='force-dynamic';
export async function GET(){try{const f=await downloadScenarioSettings();if(!f)return NextResponse.json({settings:null});const w=XLSX.read(f.buffer,{type:'buffer'}),rows=XLSX.utils.sheet_to_json(w.Sheets[w.SheetNames[0]],{header:1});return NextResponse.json({settings:JSON.parse(rows.map(r=>r[0]).join(''))})}catch(e){return NextResponse.json({error:e.message},{status:500})}}
export async function POST(req){try{const settings=await req.json(),str=JSON.stringify(settings);if(str.length>500000||!Array.isArray(settings.sites)||!settings.sites.length)throw Error('설정 형식 오류');const w=XLSX.utils.book_new();XLSX.utils.book_append_sheet(w,XLSX.utils.aoa_to_sheet(str.match(/[\s\S]{1,20000}/g).map(s=>[s])), '설정');await saveScenarioSettings(XLSX.write(w,{type:'buffer',bookType:'xlsx'}));return NextResponse.json({ok:true})}catch(e){return NextResponse.json({error:e.message},{status:500})}}
