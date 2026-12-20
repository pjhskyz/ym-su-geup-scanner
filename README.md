# charchat-data — 캐릭터채팅 원자료 브랜치

YM리서치 스캐너(main 브랜치)의 **캐릭터채팅 대화수 > 티즈 · 탑툰챗 · 비교 · 수익·가치** 탭이 읽는 원자료입니다.
`.github/workflows/charchat-collect.yml`(main)이 30분마다 `charchat_pipeline/teaz_collect.py` 로 공개 API 를 읽어 `teaz/` 에 쌓습니다.
main 에 올리지 않는 이유: 30분마다 main 이 바뀌면 Netlify 가 사이트를 매번 다시 배포합니다. 화면은 이 브랜치 파일을 GitHub(raw)에서 바로 읽습니다.

- `teaz/latest.json` 마지막 스냅샷의 캐릭터별 값과 정보
- `teaz/series.json` 스냅샷마다 서비스별 합계(teaz · toptoon · toptoon_jp · toptoon_na · toptoon_tw)
- `teaz/recent.json` 최근 30시간 캐릭터별 누적값
- `teaz/daily.json` KST 날짜마다 그날 첫 스냅샷의 캐릭터별 누적값
- `teaz/events.json` 새로 생긴 · 목록에서 숨겨진 · 사라진 캐릭터

이 브랜치는 사람이 고치지 않습니다. 코드는 main 에 있습니다.
