# Ajh 주식 스크리너

국내 주식의 등락률과 거래대금으로 종목을 선별하고, 최대 3개 종목의 종가 흐름을 같은 기준으로 비교하는 대시보드입니다. 검색 결과에서 종목명을 누르면 위 차트가 바뀝니다.

## 화면

![시장 요약, 일봉 차트, 종목 스크리너와 비교 차트가 표시된 공개 데모](docs/images/screener-comparison.png)

캡처는 예시 시세로 실행한 공개 데모입니다.

## 사용 흐름

1. **종목 스크리너**에서 시장, 등락률 범위, 최소 거래대금을 입력하고 조건을 적용합니다.
2. 결과에서 **비교 추가**를 눌러 최대 3개 종목을 선택합니다.
3. **종목 비교**에서 공통 거래일의 첫 종가를 100으로 맞춘 선과 기간 수익률, 고가·저가, 최근 집계 거래대금을 확인합니다. 최대 20거래일의 변화를 보려면 시작 종가를 포함해 최대 21개의 공통 일봉을 사용합니다.
4. 종목명을 눌러 상단의 일봉·장중 차트, 거래량, 이동평균선과 최근 전망기록을 확인합니다.

관심종목과 차트 표시 설정은 현재 브라우저에 저장됩니다. 예상 종가와 종목 점수는 일봉을 바탕으로 계산한 참고 지표입니다.

## 예시 데이터로 실행

Node.js를 설치한 뒤 저장소를 복제하고 아래 명령을 실행합니다. 이 모드는 외부 API나 계좌에 연결하지 않습니다.

```powershell
git clone https://github.com/6723300-ui/stock-screener.git
cd stock-screener
node demo-server.mjs
```

[예시 대시보드](http://127.0.0.1:3001/)를 엽니다. 예시 종목 5개를 검색하고 차트, 스크리너, 종목 비교를 사용할 수 있습니다.

## 개인 PC에서 시세 조회

개인용 서버는 Node.js 26에서 실행됩니다. 저장소 루트에 아래 항목을 담은 `.env`를 만들고 본인 키를 설정합니다. Git이 이 파일을 무시하도록 설정돼 있습니다.

```dotenv
KRX_AUTH_KEY=
TOSS_CLIENT_ID=
TOSS_CLIENT_SECRET=
```

```powershell
node --env-file=.env --watch server.mjs
```

[개인용 로컬 대시보드](http://127.0.0.1:3000/)를 엽니다. 국내 종목 목록·지수에는 KRX 데이터, 일봉·분봉·체결에는 토스증권 시세, 미국 지수에는 FRED를 사용합니다. 뉴스 카드는 연합뉴스 마켓+ RSS의 제목·발행 시각과 원문 링크를 표시합니다. [KRX Open API](https://openapi.krx.co.kr/) · [토스증권 Open API](https://developers.tossinvest.com/) · [연합뉴스 RSS](https://www.yna.co.kr/rss/index?site=footer_rss)

## 공개 데모 배포

Render에서 GitHub 저장소를 연결하고 Node Web Service를 만듭니다.

| 설정 | 값 |
| --- | --- |
| Build Command | `node --check demo-server.mjs` |
| Start Command | `node demo-server.mjs` |
| Health Check Path | `/health` |
| Environment Variables | 비워 둡니다 |

공개 데모 서버는 `PORT` 환경 변수가 있을 때 외부 요청을 받을 주소에 바인딩합니다. 공개 URL은 Render가 발급합니다. [Render Web Service 문서](https://render.com/docs/web-services)

## 파일 구성

| 파일 | 역할 |
| --- | --- |
| `index.html` | 대시보드, 차트, 관심종목, 스크리너, 종목 비교 |
| `server.mjs` | 개인용 로컬 서버, 시세 API, 실시간 스트림 |
| `demo-server.mjs` | 합성 시세를 사용하는 공개 예시 서버 |
| `krx.mjs`, `toss.mjs` | 개인용 시장 데이터 조회 모듈 |
