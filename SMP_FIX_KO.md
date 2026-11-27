# 실제 계산서 SMP 라인 수정
- 기존 중복 라인 2개를 '실제 계산서 SMP' 1개로 통합.
- 발전월에 유효한 계산서 단가가 있으면 해당 값, 없으면 가장 최근의 이전 발전월 단가를 사용. 최초 계산서 이전은 null.
- 시간·일·월은 해당 월 단가, 분기·계절·연도는 조회 범위의 발전량 가중평균. 발전량 가중평균 산정 불가 시 알려진 단가의 기간 가중평균.
- 단가가 빈 셀인 경우 0원으로 오인하지 않음.
- 실제 수익 계산은 기존대로 해당 월 계산서 단가 우선, 없으면 KPX 시장 SMP. 발전량 보정 설정 유지.
- 기존 v3 프로젝트에 같은 경로로 파일을 덮어쓰기. package.json 등 배포 설정 변경 없음.
- 검증: node tests/invoice-smp.test.mjs, node tests/finance.test.mjs, node --check lib/dashboard.js, node --check lib/sales.js. 전체 Next.js 빌드 및 실제 Drive/Vercel 테스트 미실시.
