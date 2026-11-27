export const DEFAULT_MAINTENANCE_FILE='JCPC_태양광_유지보수비_수기입력.xlsx';
export function maintenanceFileName(value=DEFAULT_MAINTENANCE_FILE){
 const name=String(value??'').trim();
 if(!name||name.length>180||/[\\/:*?"<>|\x00-\x1f\x7f]/.test(name)||!name.toLowerCase().endsWith('.xlsx')||name.slice(0,-5).trim()===''||name.toLowerCase()==='solar-scenarios.xlsx')throw new Error('유효한 XLSX 파일명을 입력하세요. 경로 및 설정 파일명은 사용할 수 없습니다.');
 return name;
}
