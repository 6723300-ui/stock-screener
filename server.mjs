import {createServer} from "node:http";
import { fetchKospiDaily, fetchStockHistory } from './krx.mjs';
import { readFile } from 'node:fs/promises';
import { error, timeStamp } from "node:console";
import { getTossAccessToken, fetchTossTodayMinutes, fetchTossDailyHistory, fetchTossLatesPrice } from './toss.mjs';

async function findRecentTradeingDates(count) {
    const koreaDay = new Date(Date.now() + 9 * 60 * 60 * 1000);
    koreaDay.setUTCHours(0,0,0,0);

    const dates = [];

    for (let i = 0; i < Math.max(21, count * 2) && dates.length < count; i++) {
        koreaDay.setUTCDate(koreaDay.getUTCDate() -1);

        const weekday = koreaDay.getUTCDay();
        if (weekday === 0 || weekday === 6) continue;

        const date = koreaDay.toISOString().slice(0,10).replaceAll('-','');
        const rows = await fetchKospiDaily(date, 'KOSPI');

        if (rows.length > 0) dates.unshift(date);
    }
    if (dates.length < count) {
        throw new Error('최근 KRX 거래일 데이터를 충분히 찾지 못했습니다.');
    }

    return dates;
}

let tradingDates = [];
let stocks = [];
let krxLoading;

let krxLoadedDay;

function ensureKrxData() {
    const koreaDay = new Date(Date.now() + 9 * 60 * 60 * 1000)
        .toISOString().slice(0,10);

    if (krxLoadedDay === koreaDay && stocks.length > 0) {
        return Promise.resolve();
    }

    krxLoading ??= loadKrxData()
        .then(() => {
            krxLoadedDay = koreaDay;
        })
        .finally(() => {
            krxLoading = undefined;
        });

    return krxLoading;
}

async function loadKrxData() {
    const dates = await findRecentTradeingDates(1);
    const markets = ['KOSPI', 'KOSDAQ', 'KONEX'];
    const marketLists = await Promise.all(
        markets.map(market => fetchKospiDaily(dates.at(-1), market))
    );
    tradingDates = dates;
    stocks = marketLists.flat();
}

const stockDetails = {
    '005930': {
        currentPrice: 80000,
        baseclose: 84000,
        forecasts: [
            { horizon: 1, targetDate: '2026-11-26',predictClose: 84900 },
            { horizon: 5, targetDate: '2026-12-02',predictClose: 86100 },
        ],
    },
};

let portfoliosSnapshot;
let portfolioRequest;
let portfoliosRetryAt = 0;

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method === 'GET' && url.pathname === '/api/portfolio') {
    res.setHeader('Cache-Control', 'no-store');

    if(!['127.0.0.1:3000','localhost:3000'].includes(req.headers.host)) {
        res.statusCode =403;
        return res.end(JSON.stringify({error: '로컬 주소에서만 조회할 수 있습니다.'}));
    }

    function sendFailure(error) {
        if (Date.now() < portfoliosRetryAt) {
            if(portfoliosSnapshot) {
                return res.end(JSON.stringify({ ...portfoliosSnapshot, stale: true }));
            }

            res.statusCode = 429;
            res.setHeader('Retry-After', String(Math.ceil((portfoliosRetryAt - Date.now()) / 1000)));
            return res.end(JSON.stringify({ error: '조회 요청이 많습니다. 잠시 후 다시 눌러 주세요.'}));
        }

        console.error('포트폴리오 조회 실패', error.message);
        res.statusCode = 502;
        return res.end(JSON.stringify({ error: '토스증권 계좌를 불러오지 못했습니다.' }));
    }

    if(Date.now() < portfoliosRetryAt) return sendFailure();
    if(portfoliosSnapshot && Date.now() - portfoliosSnapshot.fetchedAt < 20_000) {
        return res.end(JSON.stringify(portfoliosSnapshot));
    }

    portfolioRequest ??= (async () => {
        const token = await getTossAccessToken();

        async function readToss(path, extraHeaders = {}) {
            const response = await fetch('https://openapi.tossinvest.com' + path, {
                headers: { Authorization: 'Bearer ' + token, ...extraHeaders },
                signal: AbortSignal.timeout(8000),
            });

            if (response.status === 429) portfoliosRetryAt = Date.now() + 60_000;
            if (!response.ok) throw new Error(`토스증권 HTTP ${response.status}`);

            const { result } = await response.json();
            return result;
        }

        const accounts = await readToss('/api/v1/accounts');
        const brokerageAccounts = accounts.filter(account => account.accountType === 'BROKERAGE');
        const portfolios = [];

        for (const [index, account] of brokerageAccounts.entries()) {
            const holdings = await readToss('/api/v1/holdings', {
                'X-Tossinvest-Account': String(account.accountSeq),
            });

            portfolios.push({
                name: `종합매매 계좌 ${index + 1}`,
                marketValue: holdings.marketValue.amount,
                profitLoss: holdings.profitLoss.amount,
                items: holdings.items.map(item => ({
                    symbol: item.symbol,
                    name: item.name,
                    quantity: item.quantity,
                    currency: item.currency,
                    marketValue: item.marketValue.amount,
                })),
            });
        }

        portfoliosSnapshot = { portfolios, fetchedAt: Date.now() };
        return portfoliosSnapshot;
    })().finally(() => {
    portfolioRequest = undefined;
    });

    try {
        return res.end(JSON.stringify(await portfolioRequest));
    } catch (error) {
        return sendFailure(error);
    }
}



  if(req.method === 'GET' && url.pathname === '/api/sector-trends') {
    try {
        await ensureKrxData();
        const asOf = tradingDates.at(-1);
        const changes = new Map(stocks.map(stock => [stock.code,stock.changePct]));
        const token = await getTossAccessToken();

        const sectors = [
            ['169', '반도체'],
            ['679', '베터리'],
            ['53', '자동차'],
            ['35', '바이오'],
            ['359', '인터넷'],
        ];

        const results = await Promise.allSettled(sectors.map(async ([id,name]) => {
            const response = await fetch(
                 `https://openapi.tossinvest.com/api/v1/sectors/${id}/stocks?marketCountry=KR`,
                 {
                    headers: { Authorization: 'Bearer ' + token},
                    signal: AbortSignal.timeout(8000),
                 },
            );

            if (!response.ok) throw new Error(`토스 섹터 HTTP ${response.status}`);
            const { result } = await response.json();
            const rates = result.stocks.slice(0,5)
                .map(stock => changes.get(stock.symbol))
                .filter(Number.isFinite);

            return {
                name,
                changePct: rates.length
                    ? rates.reduce((sum,rate) => sum + rate, 0) / rates.length
                    : null,
            };
        }));

        const trends = results.map((result,index) => result.status === 'fulfilled'
            ? result.value
            : { name: sectors[index][1], changePct:null});

        if (results.every(result => result.status === 'fulfilled')) {
            res.setHeader('Cache-Control', 'private, max-age=300');
        }

        return res.end(JSON.stringify({asOf,trends}));
    } catch (error) {
        console.error('섹터 동향 조회 실패', error.message);
        res.statusCode = 502;
        return res.end(JSON.stringify({ error: '섹터 동향을 불러오지 못했습니다.'}));
    }
  } 

  if (req.method === 'GET' && url.pathname === '/api/stock-news') {
    try {
        const response = await fetch('https://www.yna.co.kr/rss/market.xml', {
            signal: AbortSignal.timeout(8000),
        });

        if (!response.ok) throw new Error('연합뉴스 RSS HTTP ${response.status}');

        const feed = await response.text();
        res.setHeader('Content-Type','application/rss+xml; charset=utf-8');
        res.setHeader('Cache-Control', 'private, max-age=300');
        return res.end(feed);
    } catch (error) {
        console.error('주식 뉴스 조회 실패', error.message);
        res.statusCode = 502;
        return res.end(JSON.stringify({error: '주식 뉴스를 불러오지 못했습니다.'}));
    }
  }

  if ( url.pathname === '/api/stocks' || /^\/api\/stocks\/[A-Z0-9]{6}$/.test(url.pathname)) {
    try {
        await ensureKrxData();
    } catch (error) {
        console.error(error.message);
        res.statusCode = 503;
        return res.end(JSON.stringify({
            error: 'KRX 데이터를 가져오지 못했습니다. 잠시 후 다시 조회해 주세요.',
        }));
    }
  }

  if (req.method === 'GET' && url.pathname ===  '/') {
    try {
        const html = await readFile(new URL('./index.html', import.meta.url),'utf8');
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.end(html);
    } catch {
        res.statusCode = 500;
        return res.end(JSON.stringify({ error: 'index.html을 읽을 수 없습니다.'}));
    }
  }

  if (req.method == 'GET' && url.pathname === '/api/market-indices') {
    try {
        const dates = await findRecentTradeingDates(5);
        const asOf = dates.at(-1);

        const requests = new Map();

        async function fetchIndexRows(endpoint,date) {
            const indexUrl = new URL('https://data-dbg.krx.co.kr/svc/apis/idx/' + endpoint);
            indexUrl.searchParams.set('basDd',date);

            const response = await fetch(indexUrl, {
                headers: { AUTH_KEY: process.env.KRX_AUTH_KEY },
                signal: AbortSignal.timeout(8000),
            });
            if (!response.ok) throw new Error(String(response.status));

            const { OutBlock_1: rows } = await response.json();
            return rows;
        }

        const indices = await Promise.all([
            ['코스피', 'kospi_dd_trd'],
            ['코스닥','kosdaq_dd_trd'],
            ['코스피200','kospi_dd_trd'],
        ].map(async ([name, endpoint]) => {
            async function readIndex(date) {
                const key = `${endpoint}:${date}`;
                if (!requests.has(key)) {
                    requests.set(key, fetchIndexRows(endpoint,date));
                }
                const rows = await requests.get(key);

                const row = rows.find(item => 
                    item.IDX_NM?.replace(/\s+/g,'') === name
                );
                if (!row) throw new Error('지수 데이터 없음');

                const number = value => Number.parseFloat(String(value).replaceAll(',',''));
                return {
                    close: number(row.CLSPRC_IDX),
                    change: number(row.CMPPREVDD_IDX),
                    changePct: number(row.FLUC_RT),
                };
            }
            try {
                const latest = await readIndex(asOf);
                const previous = await Promise.allSettled(dates.slice(0,-1).map(readIndex));
                const history = previous
                    .filter(result => result.status === 'fulfilled')
                    .map(result => result.value.close);
                history.push(latest.close);

                return { name,...latest,history:history.filter(Number.isFinite)};
            } catch (error) {
                return { name, error: error.message === '401' ? 'KRX 지수 이용 권한 확인' : '지수 조회 실패'};
            }
        }));

        async function readUsIndex(name, series) {
            try {
                const url = new URL('https://fred.stlouisfed.org/graph/fredgraph.csv');
                url.searchParams.set('id', series);

                const from = new Date();
                from.setUTCDate(from.getUTCDate() - 45);
                url.searchParams.set('cosd', from.toISOString().slice(0,10));

                const response = await fetch(url, {
                    signal: AbortSignal.timeout(8000),
                });
                if (!response.ok) throw new Error('지수 조회 실패');

                const lines = (await response.text()).trim().split(/\r?\n/);
                const rows = lines.slice(1).flatMap(line => {
                    const [date, raw] = line.split(',');
                    const close = Number(raw);
                    return /^\d{4}-\d{2}-\d{2}$/.test(date) && close > 0
                        ? [{date,close}]
                        : [];
                });

                if (rows.length < 2) throw new Error('종가 데이터 부족');

                const latest = rows.at(-1);
                const previous = rows.at(-2);
                const change = latest.close - previous.close;

                return {
                    name,
                    asOf: latest.date,
                    close: latest.close,
                    change,
                    changePct: change / previous.close * 100,
                    history: rows.slice(-20).map(row => row.close),
                };
            } catch {
                return { name, error: '미국 지수 조회 지연', history: []};
            }
        }

        const usIndices = await Promise.all([
            readUsIndex('S&P 500','SP500'),
            readUsIndex('나스닥','NASDAQCOM'),
        ]);

        return res.end(JSON.stringify({
            asOf,
            indices: [...indices, ...usIndices],
        }));
    }catch {
        res.statusCode = 503;
        return res.end(JSON.stringify({error: '지수 기준일을 가져오지 못했습니다.'}));
    }
  }

  if(req.method === 'GET' && url.pathname === '/api/market-summary') {
    try {
        await ensureKrxData();

        const markets = ['KOSPI', 'KOSDAQ','KONEX'].map(market => {
            const summary = { market, up: 0, flat: 0, down: 0 };

            for (const stock of stocks) {
                if (stock.market !== market || !Number.isFinite(stock.changePct)) continue;

                if (stock.changePct > 0) summary.up++;
                else if (stock.changePct < 0) summary.down++;
                else summary.flat++;
            }

            return summary;
        });

        return res.end(JSON.stringify({ asOf: tradingDates.at(-1), markets}));
    }catch {
        res.statusCode = 503;
        return res.end(JSON.stringify({ error: '시장 요약을 불러오지 못했습니다.'}));
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/stocks') {
    const market = url.searchParams.get('market');
    const query = (url.searchParams.get('q') ?? '').trim().toUpperCase();

    const rows = stocks.filter(stock => {
        const matchesMarket = !market || stock.market === market;
        const matchesQuery = stock.name.toUpperCase().includes(query) || stock.code.toUpperCase().includes(query);

        return matchesMarket && matchesQuery;
        })


    res.statusCode = 200;
    return res.end(JSON.stringify({ total: rows.length, rows }));
  }

  const quoteMatch = url.pathname.match(/^\/api\/stocks\/([A-Z0-9]{6})\/quote$/);

  if (req.method === 'GET' && quoteMatch) {
    const code = quoteMatch[1];

    try {
        const quote = await fetchTossLatesPrice(code);
        return res.end(JSON.stringify({code, ...quote}));
    } catch (error) {
        console.error(error.message);
        res.statusCode = 502;
        return res.end(JSON.stringify({error: '최근 체결가를 불러오지 못했습니다.'}));
    }
  }

  const liveMatch = url.pathname.match(/^\/api\/stocks\/([A-Z0-9]{6})\/live$/);

  if (req.method === 'GET' && liveMatch) {
    const code = liveMatch[1];

    res.writeHead (200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
    });

    res.write('retry: 15000\n\n');

    const send = (event, data) => {
        if (!res.destroyed && !res.writableEnded) {
            res.write('event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n');
        }
    };

    let socket;
    let hearbeat;
    res.once('close', () => {
        clearInterval(hearbeat);
        socket?.close();
    });

    send('status', '토스 실시간 시세에 연결 중입니다.');

    try {
        const token = await getTossAccessToken();
        if (res.destroyed) return;

        const topic = 'trade:kr:' + code;
        socket = new WebSocket('wss://openapi-ws.tossinvest.com/ws/v1', {
            headers: { Authorization: 'Bearer ' + token},
        });

            socket.addEventListener('open', () => {
                socket.send(JSON.stringify([{type: 'trade:kr', codes: [code]}]));
                hearbeat = setInterval(() => socket.send('PING'), 60000);
            });

            socket.addEventListener('message', event => {
                const message = JSON.parse(event.data);

                if (message.type === 'subscriptions' && message.subscribed.includes(topic)) {
                    send('status', code + '실시간 구독 성공');
                }
                if (message.type === 'message' && message.topic == topic) {
                    send('trade', {
                        price: message.data.price,
                        timestamp: message.data.timestamp,
                    });
                }
            });

            socket.addEventListener('close', () => res.end());
        } catch(error){
            send('status', error.message);
            res.end();
        }
        return;
  }

  const communityMatch = url.pathname.match(/^\/api\/stocks\/([A-Z0-9]{6})\/community$/);

  if (req.method == 'GET' && communityMatch) {
    const code = communityMatch[1];
    

    try {
        const file = new URL('./community-opinions.json', import.meta.url);
        const data = JSON.parse(await readFile(file, 'utf8'));
        const opinions = data[code] ?? [];
        
        return res.end(JSON.stringify({
            code,
            best: opinions.filter(item => item.direction === 'up').slice(0,2),
            worst: opinions.filter(item => item.direction == 'down').slice(0,2),
        }));
    } catch(error) {
        console.error(error.message);
            res.statusCode = 500;
            return res.end(JSON.stringify({error: '커뮤니티 의견을 읽지 못했습니다.'}));
    }
  }
  const intradayMatch = url.pathname.match(/^\/api\/stocks\/([A-Z0-9]{6})\/intraday$/);

  if (req.method === 'GET' && intradayMatch) {
    const code = intradayMatch[1];

    try {
        const bars = await fetchTossTodayMinutes(code);
        return res.end(JSON.stringify({code, bars}));
    } catch(error) {
        console.error(error.message);
        res.statusCode = 502;
        return res.end(JSON.stringify({error: '오늘 분봉을 불로오지 못했습니다.'}));
    }
  }
  
  const historyMatch = url.pathname.match(/^\/api\/stocks\/([A-Z0-9]{6})\/history$/);

  if (req.method === 'GET' && historyMatch) {
    const code = historyMatch[1];
    const stock = stocks.find(item => item.code == code);

    try {
        const dailyHistory = await fetchTossDailyHistory(code);
        const allHistory = dailyHistory.slice(-10);
        const dates = allHistory.map(bar => bar.date);
        const history = allHistory.slice(-5);
        const last = history.at(-1);

        function predict(bars, horizon) {
            if(bars.length < 2) return null;

            const firstClose = bars[0].close;
            const baseClose = bars.at(-1).close;
            if (firstClose <= 0 || baseClose <= 0) return null;

            const dailyFactor = (baseClose / firstClose) ** (1 / (bars.length - 1));
            const predictedClose = Math.round(baseClose * dailyFactor ** horizon);
            const changePct = (predictedClose / baseClose - 1) * 100;

            return {horizon, predictedClose, changePct: Number(changePct.toFixed(2)) };
        }

        const forecasts = [1,5].map(horizon => predict(history,horizon)).filter(Boolean);
        const recentForecasts = [];
        const barsByDate = new Map(allHistory.map(bar => [bar.date,bar]));

        for (let i = dates.length -1; i >= 5; i--) {
            const pastBars = dates.slice(i -5, i).map(date => barsByDate.get(date));
            const actualBar = barsByDate.get(dates[i]);

            if (!actualBar || pastBars.some (bar => !bar))continue;

            const  pastForcecast = predict(pastBars,1);
            if (!pastForcecast) continue;

            const baseClose = pastBars.at(-1).close;
            const actualChangePct = (actualBar.close / baseClose -1) * 100;

            recentForecasts.push({
                date: actualBar.date,
                horizon: 1,
                predictedChangePct: pastForcecast.changePct,
                actualChangePct: Number(actualChangePct.toFixed(2)),
            });
        }

        return res.end(JSON.stringify({
        code,
        name: stock?.name ?? code,
        history,
        dailyHistory,
        baseClose: last?.close ?? null,
        forecastMethod: 'recent-close-trend',
        forecasts,
        recentForecasts,
    }));

    } catch (error) {
        console.error(error.message);
        res.statusCode = 502;
        return res.end(JSON.stringify({ error: '일봉을 가져오지 못했습니다.'}));
    }
}

  const detailPrefix = '/api/stocks/';

  if (req.method === 'GET' && url.pathname.startsWith(detailPrefix)) {
    const code = url.pathname.slice(detailPrefix.length);
    const stock = stocks.find(item => item.code == code);

    if (stock) {
        const detail = stockDetails[code];

        return res.end(JSON.stringify({
            ...stock,
            curentPrice: detail?.currentPrice ?? null,
            baseclose: detail?.baseclose ?? null,
            forecasts: detail?.forecasts ?? [],
        }));
        }
    }

    res.statusCode = 404;
    res.end(JSON.stringify({ error: '경로를 찾울 수 없습니다.'}));
});

server.listen(3000,'127.0.0.1', () => {
    console.log('http://127.0.0.1:3000');
});