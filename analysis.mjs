import { readFile } from 'node:fs/promises';

const page = new URL('./analysis.html', import.meta.url);
const corpFile = new URL('./CORPCODE.xml', import.meta.url);
const filings = new Map();
let corpCodes;

const examples = new Map([
  ['005930', [310, 290, 32, 44, 115, 400, 380]],
  ['000660', [72, 66, 15, 19, 32, 98, 88]],
  ['005380', [169, 164, 11, 17, 150, 110, 104]],
  ['247540', [4.1, 5.0, -0.2, 0.15, 2.6, 1.9, 2.0]],
  ['068760', [0.5, 0.46, 0.041, 0.065, 0.32, 0.46, 0.42]],
]);

const demoProfiles = new Map([
  ['005930', ['전자·반도체', [['완제품', 52], ['반도체', 35], ['디스플레이', 9], ['기타', 4]], 1400, 2.1]],
  ['000660', ['메모리 반도체', [['DRAM', 72], ['NAND', 23], ['기타', 5]], 1200, 0.7]],
  ['005380', ['자동차', [['차량', 74], ['금융', 19], ['기타', 7]], 9200, 4.1]],
  ['247540', ['배터리 소재', [['양극재', 92], ['기타', 8]], 0, 0]],
  ['068760', ['제약', [['전문의약품', 78], ['기타 제품', 22]], 250, 0.5]],
]);

const unavailable = message => ({ source: 'unavailable', message });

function demoFinancials(code) {
  const values = examples.get(code);
  if (!values) return unavailable('이 종목에는 예시 재무 데이터가 없습니다.');
  const [revenue, previousRevenue, operatingProfit, operatingCash, liabilities, equity, previousEquity] =
    values.map(value => Math.round(value * 1e12));
  const [industry, mix, dps, reportedYield] = demoProfiles.get(code);
  return {
    profile: { industry, market: ['247540', '068760'].includes(code) ? '코스닥' : '코스피' },
    mix, dividends: { annualDps: dps, previousDps: Math.round(dps * 0.9), reportedYield },
    previousOperatingProfit: Math.round(operatingProfit * 0.92),
    previousNetIncome: Math.round(operatingProfit * 0.68),
    source: 'demo', period: '예시 연간 실적', currency: 'KRW',
    revenue, previousRevenue, operatingProfit, operatingCash, liabilities, equity, previousEquity,
    netIncome: Math.round(operatingProfit * 0.75),
  };
}

async function getCorpCodes() {
  if (corpCodes) return corpCodes;
  const xml = await readFile(corpFile, 'utf8');
  const codes = new Map();
  for (const [, entry] of xml.matchAll(/<list>([\s\S]*?)<\/list>/g)) {
    const corp = entry.match(/<corp_code>\s*(\d{8})\s*<\/corp_code>/)?.[1];
    const stock = entry.match(/<stock_code>\s*([0-9A-Z]{6})\s*<\/stock_code>/)?.[1];
    if (corp && stock) codes.set(stock, corp);
  }
  if (!codes.size) throw new Error('Invalid corporate code file');
  corpCodes = codes;
  return corpCodes;
}

function amount(value) {
  const cleaned = String(value ?? '').replaceAll(',', '').trim();
  const n = Number(cleaned);
  return cleaned && Number.isFinite(n) ? n : null;
}

function findAccount(rows, statements, ids, names) {
  const group = rows.filter(row => statements.includes(row.sj_div));
  for (const id of ids) {
    const row = group.find(account => account.account_id === id);
    if (row && amount(row.thstrm_amount) !== null) return row;
  }
  return group.find(row => names.includes(row.account_nm?.replace(/\s+/g, ''))
    && amount(row.thstrm_amount) !== null);
}

function normalize(rows, year, scope) {
  const field = (statements, ids, names) => findAccount(rows, statements, ids, names);
  const revenue = field(['IS', 'CIS'], ['ifrs-full_Revenue'], ['매출액', '영업수익', '수익(매출액)']);
  const operatingProfit = field(['IS', 'CIS'], ['dart_OperatingIncomeLoss'], ['영업이익', '영업이익(손실)']);
  const netIncome = field(['IS', 'CIS'], ['ifrs-full_ProfitLoss'], ['당기순이익', '당기순이익(손실)', '당기순손익']);
  const cash = field(['CF'], ['ifrs-full_CashFlowsFromUsedInOperatingActivities'], ['영업활동현금흐름', '영업활동으로인한현금흐름']);
  const liabilities = field(['BS'], ['ifrs-full_Liabilities'], ['부채총계']);
  const equity = field(['BS'], ['ifrs-full_Equity'], ['자본총계']);
  const receipt = rows.find(row => /^\d{14}$/.test(row.rcept_no ?? ''))?.rcept_no;
  const currencies = new Set([revenue, operatingProfit, netIncome, cash, liabilities, equity]
    .map(row => row?.currency).filter(Boolean));
  return {
    source: 'dart', year, period: year + ' 사업보고서 · ' + (scope === 'CFS' ? '연결' : '별도'),
    currency: currencies.size === 1 ? [...currencies][0] : null,
    filingUrl: receipt ? 'https://dart.fss.or.kr/dsaf001/main.do?rcpNo=' + receipt : null,
    revenue: amount(revenue?.thstrm_amount),
    previousRevenue: amount(revenue?.frmtrm_amount),
    operatingProfit: amount(operatingProfit?.thstrm_amount),
    operatingCash: amount(cash?.thstrm_amount),
    netIncome: amount(netIncome?.thstrm_amount),
    previousOperatingProfit: amount(operatingProfit?.frmtrm_amount),
    previousNetIncome: amount(netIncome?.frmtrm_amount),
    liabilities: amount(liabilities?.thstrm_amount),
    equity: amount(equity?.thstrm_amount),
    previousEquity: amount(equity?.frmtrm_amount),
  };
}

async function dartJson(endpoint, params) {
  const url = new URL(endpoint, 'https://opendart.fss.or.kr/api/');
  url.search = new URLSearchParams(params);
  const response = await fetch(url, { signal: AbortSignal.timeout(4500) });
  if (!response.ok) throw new Error('OpenDART HTTP error');
  return response.json();
}

function website(value) {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.includes('://') ? value : 'https://' + value);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

async function readProfile(params) {
  const company = await dartJson('company.json', params);
  if (company.status !== '000') return null;
  return {
    name: company.corp_name,
    englishName: company.corp_name_eng,
    ceo: company.ceo_nm,
    established: company.est_dt,
    market: { Y: '코스피', K: '코스닥', N: '코넥스', E: '기타' }[company.corp_cls],
    industryCode: company.induty_code,
    website: website(company.hm_url),
  };
}

async function readDividends(params) {
  const data = await dartJson('alotMatter.json', params);
  if (data.status !== '000' || !Array.isArray(data.list)) return null;

  const commonStock = data.list.filter(row => String(row.stock_knd ?? '').replace(/\s+/g, '') === '보통주');
  const cash = commonStock.find(row => String(row.se ?? '').replace(/\s+/g, '').includes('주당현금배당금'));
  const yieldRow = commonStock.find(row => String(row.se ?? '').replace(/\s+/g, '').includes('현금배당수익률'));
  const receipt = [cash, yieldRow].find(row => /^\d{14}$/.test(row?.rcept_no ?? ''))?.rcept_no;
  return {
    annualDps: amount(cash?.thstrm), previousDps: amount(cash?.frmtrm),
    reportedYield: amount(String(yieldRow?.thstrm ?? '').replace(/%$/, '')),
    filingUrl: receipt ? 'https://dart.fss.or.kr/dsaf001/main.do?rcpNo=' + receipt : null,
  };
}

async function readShares(params) {
  const data = await dartJson('stockTotqySttus.json', params);
  if (data.status !== '000' || !Array.isArray(data.list)) return null;
  const row = data.list.find(item => String(item.se ?? '').trim() === '보통주');
  return row ? { issuedCommon: amount(row.istc_totqy), date: row.stlm_dt } : null;
}

async function fetchFinancials(code) {
  const key = process.env.DART_API_KEY;
  if (!key) return unavailable('OpenDART 인증키를 설정하면 공시 재무가 표시됩니다.');

  let codes;
  try {
    codes = await getCorpCodes();
  } catch {
    return unavailable('CORPCODE.xml을 읽을 수 없습니다.');
  }
  const corp = codes.get(code);
  if (!corp) return unavailable('이 종목의 OpenDART 공시 고유번호를 찾을 수 없습니다.');

  const identity = { crtfc_key: key, corp_code: corp };
  const profilePromise = readProfile(identity).catch(() => null);
  const latestYear = new Date(Date.now() + 9 * 3600000).getUTCFullYear() - 1;
  for (const year of [latestYear, latestYear - 1]) {
    const annual = { ...identity, bsns_year: String(year), reprt_code: '11011' };
    for (const scope of ['CFS', 'OFS']) {
      const { status, list } = await dartJson('fnlttSinglAcntAll.json', { ...annual, fs_div: scope });
      if (status === '013') continue;
      if (status !== '000' || !Array.isArray(list)) throw new Error('OpenDART response error');
      if (!list.length) continue;
      const [profile, dividends, shares] = await Promise.all([
        profilePromise, readDividends(annual).catch(() => null), readShares(annual).catch(() => null),
      ]);
      return { ...normalize(list, year, scope), profile, dividends, shares };
    }
  }
  return { ...unavailable('최근 두 사업연도의 연간 재무제표를 찾을 수 없습니다.'), profile: await profilePromise };
}

function loadFinancials(code) {
  const cached = filings.get(code);
  if (cached?.expiresAt > Date.now()) return cached.result;
  const result = fetchFinancials(code)
    .then(data => {
      if (data.source === 'unavailable') filings.delete(code);
      return data;
    })
    .catch(() => {
      filings.delete(code);
      return unavailable('공시 재무를 불러오지 못했습니다. 잠시 후 다시 시도하세요.');
    });
  filings.set(code, { result, expiresAt: Date.now() + 6 * 3600000 });
  return result;
}

export async function handleAnalysisRequest(req, res, { demo = false } = {}) {
  const { pathname, searchParams } = new URL(req.url, 'http://localhost');
  if (req.method !== 'GET') return false;

  if (pathname === '/analysis') {
    try {
      const html = await readFile(page, 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html.replace('data-mode="live"', demo ? 'data-mode="demo"' : 'data-mode="live"'));
    } catch {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('analysis.html을 읽을 수 없습니다.');
    }
    return true;
  }

  if (pathname === '/api/analysis/financials') {
    const code = searchParams.get('code') ?? '';
    const valid = /^[0-9A-Z]{6}$/.test(code);
    const data = valid
      ? (demo ? demoFinancials(code) : await loadFinancials(code))
      : unavailable('종목 코드를 확인하세요.');
    res.writeHead(valid ? 200 : 400, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(data));
    return true;
  }

  return false;
}
