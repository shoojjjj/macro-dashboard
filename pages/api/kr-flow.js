const UA = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  Accept: 'application/json,text/plain,*/*',
};

const FOREIGN_BROKER_RE = /모간|골드만|메릴린치|UBS|유비에스|CLSA|씨엘|노무라|맥쿼리|씨티|다이와|HSBC|바클레이|도이치|BNP|비엔피|크레디트|제이피|JP|소시에테|SG|스탠다드|BofA|스위스/i;
const FOREIGN_BROKER_NOS = new Set(['33', '35', '36', '41', '42', '43', '44', '45', '54', '58', '61', '63', '64', '66', '71']);

const BROKER_PROFILE_RULES = [
  { re: /메릴린치|BofA/i, origin: '미국', tag: '단타·퀀트', desc: '초단타·알고리즘·단기 차익 비중 높음' },
  { re: /제이피|JP모간/i, origin: '미국', tag: '중장기·주기적', desc: '글로벌 펀드 리밸런싱·연속 매매 경향' },
  { re: /모건스탠리|모간스탠리/i, origin: '미국', tag: '펀드·스윙', desc: '헤지펀드·액티브 펀드·단기 매매 혼재' },
  { re: /골드만/i, origin: '미국', tag: '헤지·퀀트', desc: '글로벌 헤지펀드 프라임·모멘텀 비중' },
  { re: /씨티/i, origin: '미국', tag: '중장기·펀드', desc: '글로벌 패시브·대형 기관 바스켓' },
  { re: /UBS|유비에스/i, origin: '스위스', tag: '유럽기관·롱숏', desc: '유럽 기관·자산운용·헤지펀드 주문' },
  { re: /CLSA|씨엘/i, origin: '홍콩·아시아', tag: '아시아 펀드', desc: '아시아계 액티브 펀드·리서치 기반 스윙' },
  { re: /노무라/i, origin: '일본', tag: '매크로·기관', desc: '일본·아시아 매크로 펀드 및 파생 연계' },
  { re: /다이와/i, origin: '일본', tag: '일본계 기관', desc: '일본계 기관·중장기 펀드' },
  { re: /맥쿼리/i, origin: '호주', tag: '중장기·외인', desc: '중장기 글로벌 펀드·인프라/가치 투자' },
  { re: /HSBC/i, origin: '영국', tag: '유럽·패시브', desc: '유럽계 패시브·장기 자산운용' },
  { re: /바클레이|도이치|BNP|비엔피|SG|소시에테|크레디트/i, origin: '유럽', tag: '파생·퀀트', desc: '유럽계 파생·차익거래·헤지펀드' },
  { re: /키움/i, origin: '국내', tag: '개인 비중 매우 높음', desc: '리테일 점유율 최상위 · 개인 수급 가늠자' },
  { re: /토스|카카오페이/i, origin: '국내', tag: '개인(리테일)', desc: '모바일 개인투자자 중심 창구' },
  { re: /미래에셋|삼성증권|NH투자|엔에이치|KB증권|한국투자|한국증권/i, origin: '국내', tag: '기관·개인 혼재', desc: '대형 종합사 · 기관/연기금·외인·리테일 복합' },
  { re: /신한|하나|대신|메리츠|한화|DB|교보|유안타|신영|IBK|유진|하이|iM/i, origin: '국내', tag: '기관·법인·프랍 혼재', desc: '운용사·법인·자사 프랍/LP 및 리테일 혼재' },
];

function resolveBrokerProfile(name, displayName, isForeign) {
  const target = `${name} ${displayName}`;
  for (const rule of BROKER_PROFILE_RULES) {
    if (rule.re.test(target)) {
      return { origin: rule.origin, tag: rule.tag, desc: rule.desc };
    }
  }
  if (isForeign) {
    return { origin: '외국계', tag: '해외 기관·펀드', desc: '해외 기관투자자 및 외국인 주문 창구' };
  }
  return { origin: '국내', tag: '국내 창구', desc: '국내 개인·기관·법인 주문 혼재' };
}

function withTimeout(promise, ms = 6000) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms)),
  ]);
}

function parseIntSafe(raw) {
  if (raw == null || raw === '') return null;
  const n = parseInt(String(raw).replace(/,/g, ''), 10);
  return Number.isFinite(n) ? n : null;
}

function parseFloatSafe(raw) {
  if (raw == null || raw === '') return null;
  const n = parseFloat(String(raw).replace(/[,%]/g, ''));
  return Number.isFinite(n) ? n : null;
}

function formatBizdate(raw) {
  const s = String(raw || '').trim();
  if (/^\d{8}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  return s;
}

async function fetchJson(url, headers = UA) {
  try {
    const r = await withTimeout(fetch(url, { headers }), 6000);
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  }
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'GET only' });
  }

  const code = String(req.query.code || '').trim();
  if (!/^\d{6}$/.test(code)) {
    return res.status(400).json({ error: '유효한 6자리 국내 종목코드가 필요합니다.' });
  }

  res.setHeader('Cache-Control', 'no-store');

  const stockHeaders = {
    ...UA,
    Referer: `https://stock.naver.com/domestic/stock/${code}/tradingTrend`,
  };

  try {
    const [brokerData, trendRows, basic] = await Promise.all([
      fetchJson(`https://stock.naver.com/api/stockSecurity/items/v2/domestic/${code}/broker-trades`, stockHeaders),
      fetchJson(`https://m.stock.naver.com/api/stock/${code}/trend`, stockHeaders),
      fetchJson(`https://m.stock.naver.com/api/stock/${code}/basic`, stockHeaders),
    ]);

    const fe = brokerData?.foreignEstimate || null;
    const foreignEstimate = fe
      ? {
        bidVolume: parseIntSafe(fe.bidVolume),
        askVolume: parseIntSafe(fe.askVolume),
        netVolume: parseIntSafe(fe.netVolume),
      }
      : null;

    const brokers = (Array.isArray(brokerData?.items) ? brokerData.items : [])
      .map((b) => {
        const brokerNo = String(b.brokerNo ?? '');
        const name = b.brokerName || b.brokerDisplayName || '';
        const displayName = b.brokerDisplayName || b.brokerName || '';
        const bidVolume = parseIntSafe(b.bidVolume) ?? 0;
        const askVolume = parseIntSafe(b.askVolume) ?? 0;
        const netVolume = parseIntSafe(b.netVolume) ?? (bidVolume - askVolume);
        const isForeign = FOREIGN_BROKER_NOS.has(brokerNo) || FOREIGN_BROKER_RE.test(name) || FOREIGN_BROKER_RE.test(displayName);
        const profile = resolveBrokerProfile(name, displayName, isForeign);
        return {
          brokerNo,
          name,
          displayName,
          bidVolume,
          askVolume,
          netVolume,
          isForeign,
          profile,
        };
      })
      .sort((a, b) => Math.abs(b.netVolume) - Math.abs(a.netVolume));

    const dailyTrend = (Array.isArray(trendRows) ? trendRows : [])
      .slice(0, 15)
      .map((row) => ({
        date: formatBizdate(row.bizdate),
        closePrice: parseIntSafe(row.closePrice),
        chgPrice: parseIntSafe(row.compareToPreviousClosePrice),
        priceDir: row.compareToPreviousPrice?.name || null,
        foreignNet: parseIntSafe(row.foreignerPureBuyQuant),
        organNet: parseIntSafe(row.organPureBuyQuant),
        individualNet: parseIntSafe(row.individualPureBuyQuant),
        foreignHoldRatio: parseFloatSafe(row.foreignerHoldRatio),
        volume: parseIntSafe(row.accumulatedTradingVolume),
      }));

    return res.status(200).json({
      code,
      name: basic?.stockName || code,
      price: parseIntSafe(basic?.closePrice),
      chg: parseFloatSafe(basic?.fluctuationsRatio),
      marketStatus: basic?.marketStatus || null,
      tradingDate: brokerData?.tradingDateKst || dailyTrend[0]?.date || null,
      foreignEstimate,
      brokers,
      dailyTrend,
      naverTradingTrendUrl: `https://stock.naver.com/domestic/stock/${code}/tradingTrend`,
      naverMainUrl: `https://finance.naver.com/item/main.naver?code=${code}`,
      updatedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error('KR Flow API Error:', error);
    return res.status(500).json({ error: error.message || '종목 수급 조회 실패' });
  }
}
