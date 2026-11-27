import {NextResponse} from 'next/server';
import {renameProjectMaintenanceFile} from '@/lib/drive';
import {loadProjectMaintenanceLedger,saveProjectMaintenanceEntry} from '@/lib/projectMaintenance';
export const runtime='nodejs';export const dynamic='force-dynamic';export const maxDuration=60;
export async function POST(request){try{const body=await request.json();if(body?.action==='rename'){const ledger=await loadProjectMaintenanceLedger(body.from);if(ledger.error)throw new Error(ledger.error);const result=await renameProjectMaintenanceFile(body.from,body.to);return NextResponse.json({ok:true,...result},{headers:{'Cache-Control':'no-store'}})}const saved=await saveProjectMaintenanceEntry(body||{});return NextResponse.json({ok:true,saved},{headers:{'Cache-Control':'no-store'}})}catch(e){return NextResponse.json({ok:false,message:e?.message||String(e)},{status:400,headers:{'Cache-Control':'no-store'}})}}
