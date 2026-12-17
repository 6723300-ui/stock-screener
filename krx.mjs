const marketEndpoints = {
    KOSPI: 'stk_bydd_trd',
    KOSDAQ: 'ksq_bydd_trd',
    KONEX: 'knx_bydd_trd',
};

const dailyCache = new Map();

export function fetchKospiDaily(date, market) {
    const cacheKey = market + ':' + date;
    const savedRequest = dailyCache.get(cacheKey);
    if (savedRequest) return savedRequest;

    const request = requestKrxDaily(date,market)
        .then(rows => {
            if(rows.length === 0) dailyCache.delete(cacheKey);
            return rows;
        })
        .catch(error => {
            dailyCache.delete(cacheKey);
            throw error;
        });

    dailyCache.set(cacheKey,request);
    return request;
    }

    async function requestKrxDaily(date, market) {
    const key = process.env.KRX_AUTH_KEY;
    if (!key) {
        throw new Error('KRX_AUTH_KEY가 설정되지 않았습니다.');
        }

        const endpoint = marketEndpoints[market];
        const url = new URL('https://data-dbg.krx.co.kr/svc/apis/sto/' + endpoint);
        url.searchParams.set('basDd', date);

        const response = await fetch(url, {
            headers: { AUTH_KEY: key},
            signal: AbortSignal.timeout(15000),
        });

        if (!response.ok) {
            throw new Error(market + ' 조회 실패 (HTTP ' + response.status + ')');
        }

        const data = await response.json();
        return data.OutBlock_1.map(row => ({
            code: row.ISU_CD,
            name: row.ISU_NM,
            market,
            close: Number.parseInt(String(row.TDD_CLSPRC).replaceAll(',',''),10),
            changePct: Number.parseFloat(String(row.FLUC_RT).replaceAll(',','')),
            turnover: Number.parseInt(String(row.ACC_TRDVAL).replaceAll(',',''),10),
            asOf: date,
        }));
}

export async function fetchStockHistory(code, market, dates) {
    const history = [];

    for (const date of dates) {
        const stocks = await fetchKospiDaily(date, market);
        const stock = stocks.find(item => item.code === code);

        if (stock && stock.close !== null && Number.isFinite(stock.close)) {
            history.push({date: stock.asOf, close: stock.close});
        }
    }

    return history;
}
