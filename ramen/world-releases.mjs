// 공개된 세계 합계만 보관. 회원 전용 발표분은 스캐너의 라면 전체 실적 입력을 사용한다.
// 2025~2026 월 실적의 이관 근거: https://www.yminvestment.kr/k-ramen-dashboard/
// 원본 커밋 5228f13aa8ae891590bd8875fbc9e1339d3368ba · 금액 백만 USD, 원화 1원, 순중량 kg.
const publishedHistory=[
  {m:"2025.01",total:107.465043,kg:26906799.22,krw:157141163896,status:"published",period:"full",asOf:"2025-01-31"},
  {m:"2025.02",total:121.129032,kg:30275624.11,krw:175101482031,status:"published",period:"full",asOf:"2025-02-28"},
  {m:"2025.03",total:115.221568,kg:28221476.61,krw:166988497708,status:"published",period:"full",asOf:"2025-03-31"},
  {m:"2025.04",total:134.679235,kg:32588318.60,krw:195505196030,status:"published",period:"full",asOf:"2025-04-30"},
  {m:"2025.05",total:126.800362,kg:30771350.55,krw:178560260286,status:"published",period:"full",asOf:"2025-05-31"},
  {m:"2025.06",total:126.332098,kg:29557476.41,krw:172970308845,status:"published",period:"full",asOf:"2025-06-30"},
  {m:"2025.07",total:131.169561,kg:32672879.76,krw:179885325970,status:"published",period:"full",asOf:"2025-07-31"},
  {m:"2025.08",total:114.992928,kg:28340604.68,krw:159551737474,status:"published",period:"full",asOf:"2025-08-31"},
  {m:"2025.09",total:147.207178,kg:36544364.70,krw:204622381131,status:"published",period:"full",asOf:"2025-09-30"},
  {m:"2025.10",total:130.226014,kg:32660120.21,krw:184114271523,status:"published",period:"full",asOf:"2025-10-31"},
  {m:"2025.11",total:125.974591,kg:31915545.43,krw:182481965454,status:"published",period:"full",asOf:"2025-11-30"},
  {m:"2025.12",total:139.657524,kg:33857984.26,krw:205464206384,status:"published",period:"full",asOf:"2025-12-31"},
  {m:"2026.01",total:129.673674,kg:31427064.94,krw:188846979532,status:"published",period:"full",asOf:"2026-01-31"},
  {m:"2026.02",total:140.139688,kg:33652737.04,krw:203000027570,status:"published",period:"full",asOf:"2026-02-28"},
  {m:"2026.03",total:164.678235,kg:39753242.76,krw:242143431485,status:"published",period:"full",asOf:"2026-03-31"},
  {m:"2026.04",total:182.078146,kg:43521444.50,krw:271990835573,status:"published",period:"full",asOf:"2026-04-30"},
  {m:"2026.05",total:153.481600,kg:36029119.20,krw:227155733259,status:"published",period:"full",asOf:"2026-05-31"},
  {m:"2026.06",total:165.219720,kg:39233133.72,krw:251066180365,status:"published",period:"full",asOf:"2026-06-30"},
  {m:"2026.07",total:151.043045,kg:36306780.84,krw:228959621583,status:"final",period:"full",asOf:"2026-07-31",releaseDate:"2026-08-15"},
  {m:"2026.08",total:156.592894,kg:37310448.44,krw:223220734369,status:"final",period:"full",asOf:"2026-08-31",releaseDate:"2026-09-15"},
  {m:"2026.09",total:169.267805,kg:40107586.26,krw:230895880565,status:"final",period:"full",asOf:"2026-09-30",releaseDate:"2026-10-15"},
  {m:"2026.10",total:172.932986,kg:41266540.08,krw:232757398512,status:"final",period:"full",asOf:"2026-10-31",releaseDate:"2026-11-15"},
  {m:"2026.11",total:166.415268,kg:39491185.90,krw:222620103862,status:"final",period:"full",asOf:"2026-11-30",releaseDate:"2026-12-15"},
  {m:"2026.12",total:162.184746,kg:37369510.02,krw:216016160089,status:"provisional",period:"full",asOf:"2026-12-31",releaseDate:"2027-01-01"}
].map(r=>({...r,source:"한국무역통계진흥원 TRASS · 품목 시계열",sourceUrl:"https://www.bandtrass.or.kr/customs/total.do?command=CUS001View&viewCode=CUS00401",verifiedOn:"2027-01-01",hs:"1902301010",scope:"수출 · 전 세계 · 당월",units:"USD 1 · KRW 1 · 순중량 0.01 kg"}));

// 추가 공개 발표분은 자체 집계 마감일, 공표일, 출처를 갖는다. 같은 달의 다른 구간은 보존한다.
export const WORLD_RELEASES=[...publishedHistory];
