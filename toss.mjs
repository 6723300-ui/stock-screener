let savedToken;
let renewAt = 0;
let tokenRequest;

export function getTossAccessToken() {
  if(savedToken && Date.now() < renewAt) {
    return Promise.resolve(savedToken);
  }

  tokenRequest ??= issueTossAccessToken().finally(() => {
    tokenRequest = undefined;
  });
  return tokenRequest;
}
async function issueTossAccessToken () {

  const clientId = process.env.TOSS_CLIENT_ID;
  const clientSecret = process.env.TOSS_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    throw new Error('.env에 TOSS_CLIENT_ID와 TOSS_CLIENT_SECRET을 입력하세요.');
  }

  const response = await fetch('https://openapi.tossinvest.com/oauth2/token', {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: clientId,
      client_secret: clientSecret,
    }),
    signal: AbortSignal.timeout(10000),
  });

  if (!response.ok) {
    throw new Error('토스 토큰 발급 실패 (HTTP ' + response.status + ')');
  }

  const data = await response.json();

  if (!data.access_token) {
    throw new Error('토스 응답에 access_token이 없습니다.');
  }
  savedToken = data.access_token;
  renewAt = Date.now() + Math.max(0, (data.expires_in - 30) * 1000);
  return savedToken;
}

export async function fetchTossTodayMinutes(code) {
  const token = await getTossAccessToken();
  const now = new Date();
  const koreaOffset = 9 * 60 * 60 * 1000;
  const day = new Date(now.getTime() + koreaOffset).toISOString().slice(0,10);
  const dayStart = Date.parse(day + 'T00:00:00+09:00');
  const bars = new Map();
  let before;

  while (true) {
    const url = new URL('https://openapi.tossinvest.com/api/v1/candles');
    url.search = new URLSearchParams({ symbol: code, interval: '1m', count: '200' });
    if (before) url.searchParams.set('before', before);
    
    const response = await fetch(url, {
      headers: { Authorization: 'Bearer ' + token},
      signal: AbortSignal.timeout(10000),
  });
  if(!response.ok) {
    throw new Error('토스 분봉 조회 실패 (HTTP ' + response.status + ')');
  }

  const { result } = await response.json();
  if (!Array.isArray(result?.candles)) {
    throw new Error('토스 분봉 응답 형식이 올바르지 않습니다.');
  }

  let reachePreviousDay = false;
  for (const candle of result.candles) {
    const time = Date.parse(candle.timestamp);
    const price = Number(candle.closePrice);
    if(!Number.isFinite(time)) continue;

    if (time < dayStart) {
      reachePreviousDay = true;
    } else if (time <= now.getTime() && Number.isFinite(price) && price > 0 && !bars.has(time)) {
        bars.set(time, {
          time,
          price,
          open: Number(candle.openPrice),
          high: Number(candle.highPrice),
          low: Number(candle.lowPrice),
        })
    }
  }

  const nextBefore = result.nextBefore;
  const nextTime = Date.parse(nextBefore);
  if (reachePreviousDay || result.candles.length === 0 || 
      !Number.isFinite(nextTime) || nextTime <= dayStart ||
      (before && nextTime >= Date.parse(before))) break;
      
  before = nextBefore;
  }

  return [...bars.values()].sort((a,b) => a.time - b.time);
}

export async function fetchTossDailyHistory(code) {
  const token = await getTossAccessToken();
  const url = new URL('https://openapi.tossinvest.com/api/v1/candles');
  url.search = new URLSearchParams({
    symbol: code,
    interval: '1d',
    count: '62',
    adjusted: 'false',
  });

  const response = await fetch(url, {
    headers: { Authorization: 'Bearer ' + token },
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    throw new Error('토스 일봉 조회 실패(HTTP ' + response.status + ')');
  }

  const { result } = await response.json();
  if (!Array.isArray(result?.candles)) {
    throw new Error('토스 일봉 응답 형식이 올바르지 않습니다.');
  }

  const koreaOffset = 9 * 60 * 60 * 1000;
  const toDate = time => new Date(time + koreaOffset)
        .toISOString().slice(0,10).replaceAll('-','');
  const today = toDate(Date.now());
  const history = new Map();

  for (const candle of result.candles) {
    const time = Date.parse(candle.timestamp);
    const close = Number(candle.closePrice);
    if (!Number.isFinite(time) || !Number.isFinite(close) || close <= 0) continue;

    const date = toDate(time);
    if (date < today) {
      history.set(date, {
        date,
        open: Number(candle.openPrice),
        high: Number(candle.highPrice),
        low: Number(candle.lowPrice),
        close,
        volume: candle.volume == null ? null : Number(candle.volume),
      });
    }
  }

  return [...history.values()]
      .sort((a,b) => a.date.localeCompare(b.date))
      .slice(-60);
}

export async function fetchTossLatesPrice(code) {
  const token = await getTossAccessToken();
  const url = new URL('https://openapi.tossinvest.com/api/v1/prices');
  url.searchParams.set('symbols', code);

  const response = await fetch(url, {
    headers: { Authorization: 'Bearer ' + token },
    signal: AbortSignal.timeout(6000),
  });
  if (!response.ok) {
    throw new Error('토스 현재가 조회 실패 (HTTP ' + response.status + ')');
  }

  const { result } = await response.json();
  const quote = Array.isArray(result)
      ? result.find(item => item.symbol === code)
      : undefined;
      
  const price = Number(quote?.lastPrice);
  const time = Date.parse(quote?.timestamp);

  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(time)) {
    throw new Error('토스 응답에 유효한 현재가가 없습니다.');
  }

  return { price, time };
}