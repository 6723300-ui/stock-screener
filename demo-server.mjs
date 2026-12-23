import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const asOf = '20260130';
const symbols = [
  ['005930', '삼성전자', 78000, 'KOSPI'],
  ['000660', 'SK하이닉스', 245000, 'KOSPI'],
  ['005380', '현대차', 220000, 'KOSPI'],
  ['247540', '에코프로비엠', 120000, 'KOSDAQ'],
  ['068760', '셀트리온제약', 65000, 'KOSDAQ'],
];

const days = [];
const day = new Date('2026-01-30T00:00:00Z');
while (days.length < 60) {
  if (day.getUTCDay() % 6 !== 0) {
    days.unshift(day.toISOString().slice(0, 10).replaceAll('-', ''));
  }
  day.setUTCDate(day.getUTCDate() - 1);
}

const stocks = symbols.map(([code, name, base, market], seed) => {
  const dailyHistory = days.map((date, index) => {
    const close = Math.round(base * (0.85 + index / 400 + Math.sin(index / 4 + seed) * 0.06));
    const open = Math.round(close * (1 + Math.sin(index + seed) * 0.012));
    return {
      date, open, close,
      high: Math.max(open, close) + Math.round(base * 0.008),
      low: Math.min(open, close) - Math.round(base * 0.008),
      volume: 180000 + index * 4200 + seed * 90000,
    };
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
});

const indices = ['코스피', '코스닥', '코스피200', 'S&P 500', '나스닥'].map((name, i) => {
  const close = [2530, 820, 340, 5900, 19400][i];
  const change = i % 2 ? -8 : 13;
  return {
    name, close, change, changePct: change / (close - change) * 100,
    history: [close - 23, close - 12, close - 16, close - change, close],
  };
});

const html = (await readFile(new URL('./index.html', import.meta.url), 'utf8'))
  .replace('<h1>Ajh 주식 스크리너</h1>', '<h1>Ajh 주식 스크리너 · 예시 데이터</h1>')
  .replaceAll('실시간 체결', '예시 체결');

function json(res, body, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const { pathname } = url;

  if (req.method !== 'GET') return json(res, { error: 'GET만 지원합니다.' }, 405);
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
  const stock = match && stocks.find(({ row }) => row.code === match[1]);
  if (!stock) return json(res, { error: '예시 종목을 찾을 수 없습니다.' }, 404);

  const { row, dailyHistory } = stock;
  const baseClose = row.close;
  const time = Date.parse('2026-01-30T10:00:00+09:00');

  switch (match[2]) {
    case 'quote':
      return json(res, { price: baseClose, time });
    case 'community':
      return json(res, { best: [], worst: [] });
    case 'intraday': {
      const bars = Array.from({ length: 60 }, (_, i) => {
        const price = Math.round(baseClose * (1 + Math.sin(i / 6) * 0.012));
        const open = price - (i % 3 - 1) * 20;
        return {
          time: time - (59 - i) * 60_000, price, open,
          high: Math.max(price, open) + 30, low: Math.min(price, open) - 30,
        };
      });
      return json(res, { bars });
    }
    case 'live':
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
      res.write('event: status\ndata: "공개 데모 · 예시 체결"\n\n');
      res.write('event: trade\ndata: ' + JSON.stringify({
        price: baseClose, timestamp: new Date(time).toISOString(),
      }) + '\n\n');
      const heartbeat = setInterval(() => res.write(': keepalive\n\n'), 25_000);
      res.once('close', () => clearInterval(heartbeat));
      return;
    case 'history': {
      const forecasts = [1, 5].map(horizon => ({
        horizon, predictedClose: Math.round(baseClose * (1 + horizon * 0.004)),
        changePct: horizon * 0.4,
      }));
      const recentForecasts = dailyHistory.slice(-5).reverse().map((bar, i) => ({
        date: bar.date, horizon: 1, predictedChangePct: 0.4,
        actualChangePct: (bar.close / dailyHistory.at(-i - 2).close - 1) * 100,
      }));
      return json(res, {
        code: row.code, name: row.name, baseClose, dailyHistory,
        history: dailyHistory.slice(-5), forecasts, recentForecasts,
      });
    }
    default:
      return json(res, row);
  }
});

const port = Number(process.env.PORT || process.env.DEMO_LOCAL_PORT || 3001);
const host = process.env.PORT ? '0.0.0.0' : '127.0.0.1';
server.listen(port, host, () => console.log(`Demo listening on ${host}:${port}`));
