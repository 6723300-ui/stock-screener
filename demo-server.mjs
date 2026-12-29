import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { handleAnalysisRequest } from './analysis.mjs';

const symbols = [
  ['005930', '삼성전자', 78000, 'KOSPI'],
  ['000660', 'SK하이닉스', 245000, 'KOSPI'],
  ['005380', '현대차', 220000, 'KOSPI'],
  ['247540', '에코프로비엠', 120000, 'KOSDAQ'],
  ['068760', '셀트리온제약', 65000, 'KOSDAQ'],
];

let asOf;
let days = [];
let stocks = [];

function refreshDemoCalendar() {
  const day = new Date(Date.now() + 9 * 60 * 60 * 1000);
  const today = day.toISOString().slice(0,10).replaceAll('-','');
  if (today === asOf) return;

  const historyDays = 365;
  days = Array.from({ length: historyDays }, (_, index) => {
    const date = new Date(day);
    date.setUTCDate(date.getUTCDate() - (historyDays - 1 - index));
    return date.toISOString().slice(0,10).replaceAll('-','');
  });

  asOf = today;
  stocks = symbols.map(makeDemoStock);
}
function sample(seed, point) {
  let value = Math.imul(seed + 1,0x9e3779b1) ^ Math.imul(point + 1, 0x85ebca6b);
  value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
  return ((value ^ (value >>> 15)) >>> 0) / 4294967296;
}

function drift(seed, point,span) {
  const segment = Math.floor(point / span);
  const ratio = point / span - segment;
  return sample(seed, segment) * (1 - ratio) + sample(seed, segment + 1) * ratio - 0.5;
}

function makeDemoStock([code, name, base, market]) {
  const seed = Number.parseInt(code, 36);
  const dailyHistory = days.map(date => {
    const isoDate = date.slice(0,4) + '-' + date.slice(4,6) + '-' + date.slice(6);
    const day = Date.parse(isoDate + 'T00:00:00Z') / 86_400_000;
    const close = Math.round(base * (1 + 0.27 * drift(seed,day,27)
      + 0.15 * drift(seed + 1, day, 7) + 0.05 * (sample(seed + 2, day) - 0.5)));
    const open = Math.round(close * (0.968 + 0.064 * sample(seed + 3, day)));
    const high = Math.max(open,close) + Math.round(base * (0.001 + 0.013 * sample(seed + 4, day)));
    const low = Math.min(open,close) - Math.round(base * (0.001 + 0.013 * sample(seed + 5, day)));
    const volume = Math.round((120_000 + 600_000 * sample(seed + 6, day)) * (1 + 18 * Math.abs(close - open) / base));

    return { date, open, high, low, close, volume };
  });

  const last = dailyHistory.at(-1);
  const changePct = (last.close / dailyHistory.at(-2).close - 1) * 100;
  return {
    dailyHistory,
    row: {
      code, name, market, asOf, close: last.close, changePct,
      volume: last.volume, turnover: last.close * last.volume,
    },
  };
}

function getDemoStock(code) {
  const known = stocks.find(({ row }) => row.code === code);
  if(known) return known;

  const seed = [...code].reduce(
    (sum, character) => (sum * 31 + character.charCodeAt(0)) % 997,
    0,
  );
  return makeDemoStock([code, '예시 종목', 20_000 + seed * 135, '']);
}

const indices = ['코스피', '코스닥', '코스피200', 'S&P 500', '나스닥'].map((name, i) => {
  const close = [2530, 820, 340, 5900, 19400][i];
  const change = i % 2 ? -8 : 13;
  return {
    name, close, change, changePct: change / (close - change) * 100,
    history: [close - 23, close - 12, close - 16, close - change, close],
  };
});

const html = (await readFile(new URL('./index.html', import.meta.url), 'utf8'))
.replace('<body>','<body data-market-demo="true">')
  .replace('<h1>Ajh 주식 스크리너</h1>', '<h1>Ajh 주식 스크리너 · 예시 데이터</h1>')
  .replaceAll('실시간 체결', '예시 체결')
  .replaceAll('>30거래일</option>', '>30일</option>')
  .replaceAll('>60거래일</option>', '>60일</option>')
  .replace("bars.length + '거래일'","bars.length + '일'");

function json(res, body, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

const server = createServer(async (req, res) => {
  if (await handleAnalysisRequest(req, res, { demo: true })) return;
  const url = new URL(req.url, 'http://localhost');
  const { pathname } = url;

  if (req.method !== 'GET') return json(res, { error: 'GET만 지원합니다.' }, 405);
  refreshDemoCalendar();
  if (pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(html);
  }
  if (pathname === '/health') return json(res, { ok: true });
  if (pathname === '/api/market-summary') {
    const markets = ['KOSPI', 'KOSDAQ'].map(market => {
      const rows = stocks.map(stock => stock.row).filter(row => row.market === market);
      return { market, up: rows.filter(row => row.changePct > 0).length,
        flat: rows.filter(row => row.changePct === 0).length,
        down: rows.filter(row => row.changePct < 0).length };
    });
    return json(res, { asOf, markets });
  }
  if (pathname === '/api/market-indices') return json(res, { asOf, indices });
  if (pathname === '/api/sector-trends') {
    const trends = ['반도체', '배터리', '자동차', '바이오', '인터넷']
      .map((name, index) => ({ name, changePct: [1.3, -0.8, 0.9, -0.4, 0.2][index] }));
    return json(res, { asOf, trends });
  }
  if (pathname === '/api/stock-news') {
    res.writeHead(200, { 'Content-Type': 'application/rss+xml; charset=utf-8' });
    return res.end('<rss version="2.0"><channel><title>공개 데모</title></channel></rss>');
  }
  if (pathname === '/api/stocks') {
    const q = (url.searchParams.get('q') ?? '').trim().toUpperCase();
    const market = url.searchParams.get('market');
    const rows = stocks.map(stock => stock.row).filter(row =>
      (!market || row.market === market) && (row.name.includes(q) || row.code.includes(q)));
    return json(res, { total: rows.length, rows });
  }

  const match = pathname.match(/^\/api\/stocks\/([A-Z0-9]{6})(?:\/(history|quote|intraday|community|live))?$/);
  const stock = match && getDemoStock(match[1]);
  if (!stock) return json(res, { error: '예시 종목을 찾을 수 없습니다.' }, 404);

  const { row, dailyHistory } = stock;
  const baseClose = row.close;
  const date = asOf.slice(0, 4) + '-' + asOf.slice(4, 6) + '-' + asOf.slice(6);
  const dayStart = Date.parse(date + 'T00:00:00+09:00');
  const tickMs = 3_000;
  const time = Math.floor(Date.now() / tickMs) * tickMs;
  const seed = Number.parseInt(row.code, 36) ^ Number(asOf);

  function priceAt(timestamp) {
    const tick = (timestamp - dayStart) / tickMs;
    return Math.round(baseClose * (1 + 0.018 * drift(seed, tick, 1_200)
      + 0.007 * drift(seed + 1, tick, 180)
      + 0.0014 * (sample(seed + 2, tick) - 0.5)));
  }

  switch (match[2]) {
    case 'quote':
      return json(res, { price: priceAt(time), time });

    case 'community':
      return json(res, { best: [], worst: [] });

    case 'intraday': {
      const bars = [];

      for (let start = dayStart; start <= time; start += 60_000) {
        const open = priceAt(start);
        let high = open;
        let low = open;
        let price = open;

        for (let tick = start + tickMs; tick < start + 60_000 && tick <= time; tick += tickMs) {
          price = priceAt(tick);
          high = Math.max(high, price);
          low = Math.min(low, price);
        }

        bars.push({ time: start, open, high, low, price });
      }

      return json(res, { bars });
    }

    case 'live': {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
      });
      res.write('event: status\ndata: "공개 데모 · 예시 체결"\n\n');

      function sendTrade(timestamp) {
        res.write('event: trade\ndata: ' + JSON.stringify({
          price: priceAt(timestamp),
          timestamp: new Date(timestamp).toISOString(),
        }) + '\n\n');
      }

      for (let tick = Math.max(dayStart, time - 29 * tickMs); tick <= time; tick += tickMs) {
        sendTrade(tick);
      }

      let lastSent = time;
      const timer = setInterval(() => {
        const latest = Math.floor(Date.now() / tickMs) * tickMs;
        if (latest >= dayStart + 86_400_000) {
          res.end();
          return;
        }
        if (latest <= lastSent) return;

        sendTrade(latest);
        lastSent = latest;
      }, tickMs);

      res.once('close', () => clearInterval(timer));
      return;
    }
    case 'history': {
      function predict(bars, horizon) {
        const firstClose = bars[0].close;
        const lastClose = bars.at(-1).close;
        const dailyFactor = (lastClose / firstClose) ** (1 / (bars.length - 1));
        const predictedClose = Math.round(lastClose * dailyFactor ** horizon);
        const changePct = (predictedClose / lastClose - 1) * 100;

        return { horizon, predictedClose, changePct: Number(changePct.toFixed(2)) };
      }

      const history = dailyHistory.slice(-5);
      const forecasts = [1, 5].map(horizon => predict(history,horizon));

      const recentForecasts = dailyHistory.slice(-5).map((bar, index) => {
        const targetIndex = dailyHistory.length - 5 + index;
        const pastBars = dailyHistory.slice(targetIndex - 5, targetIndex);
        const previousClose = pastBars.at(-1).close;

        return {
          date: bar.date,
          horizon: 1,
          predictedChangePct: predict(pastBars, 1).changePct,
          actualChangePct: (bar.close / previousClose - 1) * 100,
        };
      }).reverse();

      return json(res, {
        code: row.code, name: row.name, baseClose, dailyHistory, history, forecasts, recentForecasts,
      });
    }
    default:
      return json(res, row);
  }
});

const port = Number(process.env.PORT || process.env.DEMO_LOCAL_PORT || 3001);
const host = process.env.PORT ? '0.0.0.0' : '127.0.0.1';
server.listen(port, host, () => console.log(`Demo listening on ${host}:${port}`));
