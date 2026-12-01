import { getMergedWatchlistKR, getMergedWatchlistUS } from '../../lib/watchlist';
import {
  todayKstDateStr,
  addDaysKst,
  unixToKst,
  sortEvents,
  dedupeEvents,
  filterEventsInRange,
} from '../../lib/eventTimeline';

const UA = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  Accept: 'application/json,text/plain,*/*',
  'Accept-Language': 'en-US,en;q=0.9',
};
const CACHE_TTL_MS = 30 * 60 * 1000;
const YAHOO_TIMEOUT_MS = 7000;
const YAHOO_POOL = 8;
const EVENT_FETCH_DAYS = 45;
const EVENT_VIEW_OPTIONS = [7, 14, 35];
const EARNINGS_SCAN_US = [
  'NVDA', 'AAPL', 'MSFT', 'GOOGL', 'META', 'AMZN', 'TSLA', 'AMD', 'AVGO', 'INTC',
  'NFLX', 'CRM', 'ORCL', 'QCOM', 'MU', 'LRCX', 'COIN', 'SHOP', 'UBER', 'PYPL',
];
/** 국내 주요 기업 — Yahoo 실적 + 네이버 공시(실적/ADR/IR) */
const EARNINGS_SCAN_KR = [
  { code: '005930', label: '삼성전자', adr: 'SSNLF' },
  { code: '000660', label: 'SK하이닉스' },
  { code: '035420', label: 'NAVER' },
  { code: '035720', label: '카카오' },
  { code: '005380', label: '현대차' },
  { code: '000270', label: '기아' },
  { code: '051910', label: 'LG화학' },
  { code: '006400', label: '삼성SDI' },
  { code: '068270', label: '셀트리온' },
  { code: '207940', label: '삼성바이오' },
  { code: '373220', label: 'LG에너지' },
  { code: '034020', label: '두산에너빌리티' },
  { code: '028260', label: '삼성물산' },
  { code: '012330', label: '현대모비스' },
];

let cache = { at: 0, payload: null };

/** FRED release_id → 한글 라벨 · 기본 KST 시각(미국 8:30 ET ≈ 21:30 KST) */
const FRED_MACRO = [
  { id: 10, title: '미 CPI(소비자물가)', importance: 3, timeKst: '21:30', note: 'BLS · 전월 대비 물가 · 변동성 유의' },
  { id: 50, title: '미 비농업 고용(NFP)', importance: 3, timeKst: '21:30', note: 'BLS · 신규 고용·실업률' },
  { id: 53, title: '미 GDP', importance: 2, timeKst: '21:30', note: 'BEA · 분기 성장률' },
  { id: 54, title: '미 PCE(개인소비)', importance: 3, timeKst: '21:30', note: 'BEA · Fed 선호 인플레 지표' },
  { id: 180, title: '미 신규 실업수당', importance: 2, timeKst: '21:30', note: '주간 고용 지표' },
  { id: 11, title: '미 PPI(생산자물가)', importance: 2, timeKst: '21:30', note: 'BLS · 생산자물가' },
  { id: 21, title: '미 소매판매', importance: 2, timeKst: '21:30', note: 'Census · 소비 동향' },
];

/** 잠정 실적발표 일정 — IR·언론 확정 전 수동 보강 */
const PROVISIONAL_EARNINGS_SCHEDULE = [
  {
    date: '2026-07-07',
    timeKst: '08:00',
    title: '삼성전자 잠정실적',
    category: '기업실적',
    importance: 3,
    note: '2026 2Q 연결 잠정실적 · 7/7~8 IR 공시 예정',
    source: 'manual',
  },
  {
    date: '2026-07-28',
    timeKst: '08:00',
    title: 'SK하이닉스 잠정실적',
    category: '기업실적',
    importance: 3,
    note: '2026 2Q 연결 실적 · 7월 하순 발표 예정',
    source: 'manual',
  },
];

function generateProvisionalEarningsEvents(start, endExclusive) {
  return PROVISIONAL_EARNINGS_SCHEDULE.filter(
    (e) => e.date >= start && e.date < endExclusive,
  );
}

/** Yahoo 장애 시 보강 — 관심종목·빅테크 (분기 실적 추정일) */
const EARNINGS_FALLBACK = [
  { date: '2026-07-22', timeKst: '06:00', label: 'TSLA', sym: 'TSLA' },
  { date: '2026-07-23', timeKst: '06:00', label: 'GOOGL', sym: 'GOOGL' },
  { date: '2026-07-29', timeKst: '06:00', label: 'MSFT', sym: 'MSFT' },
  { date: '2026-07-29', timeKst: '06:00', label: 'META', sym: 'META' },
  { date: '2026-07-29', timeKst: '06:00', label: 'QCOM', sym: 'QCOM' },
  { date: '2026-07-29', timeKst: '15:00', label: '삼성전자', sym: '005930' },
  { date: '2026-07-30', timeKst: '06:00', label: 'AAPL', sym: 'AAPL' },
  { date: '2026-07-30', timeKst: '06:00', label: 'AMZN', sym: 'AMZN' },
  { date: '2026-08-04', timeKst: '06:00', label: 'AMD', sym: 'AMD' },
  { date: '2026-08-05', timeKst: '06:00', label: 'IONQ', sym: 'IONQ' },
  { date: '2026-08-26', timeKst: '06:00', label: 'NVDA', sym: 'NVDA' },
  { date: '2026-08-27', timeKst: '06:00', label: 'MRVL', sym: 'MRVL' },
  { date: '2026-08-12', timeKst: '06:00', label: 'LITE', sym: 'LITE' },
  { date: '2026-08-24', timeKst: '06:00', label: 'SNDK', sym: 'SNDK' },
  { date: '2026-07-29', timeKst: '06:00', label: '두산에너빌리티', sym: '034020' },
];

function generateFallbackEarningsEvents(start, endExclusive) {
  const wlUs = new Set(getMergedWatchlistUS().map((x) => x.sym));
  const wlKr = new Set(getMergedWatchlistKR().map((x) => x.code));
  return EARNINGS_FALLBACK
    .filter((row) => row.date >= start && row.date < endExclusive)
    .filter((row) => {
      if (row.sym.length === 6) return wlKr.has(row.sym) || EARNINGS_SCAN_KR.some((x) => x.code === row.sym);
      return wlUs.has(row.sym) || EARNINGS_SCAN_US.includes(row.sym);
    })
    .map((row) => ({
      date: row.date,
      timeKst: row.timeKst,
      title: `${row.label}(${row.sym}) 실적`,
      category: '기업실적',
      importance: 3,
      note: row.sym.length === 6 ? '분기 실적(추정) · Yahoo 보강' : '장 마감 후(AMC) · Yahoo 보강',
      source: 'fallback',
    }));
}
const FOMC_DECISIONS = [
  { date: '2025-01-29', span: '1/28-29' },
  { date: '2025-03-19', span: '3/18-19', sep: true },
  { date: '2025-05-07', span: '5/6-7' },
  { date: '2025-06-18', span: '6/17-18', sep: true },
  { date: '2025-07-30', span: '7/29-30' },
  { date: '2025-09-17', span: '9/16-17', sep: true },
  { date: '2025-10-29', span: '10/28-29' },
  { date: '2025-12-10', span: '12/9-10', sep: true },
  { date: '2026-01-28', span: '1/27-28' },
  { date: '2026-03-18', span: '3/17-18', sep: true },
  { date: '2026-04-29', span: '4/28-29' },
  { date: '2026-06-17', span: '6/16-17', sep: true },
  { date: '2026-07-29', span: '7/28-29' },
  { date: '2026-09-16', span: '9/15-16', sep: true },
  { date: '2026-10-28', span: '10/27-28' },
  { date: '2026-12-09', span: '12/8-9', sep: true },
  { date: '2027-01-27', span: '1/26-27' },
  { date: '2027-03-17', span: '3/16-17', sep: true },
  { date: '2027-04-28', span: '4/27-28' },
  { date: '2027-06-09', span: '6/8-9', sep: true },
  { date: '2027-07-28', span: '7/27-28' },
  { date: '2027-09-15', span: '9/14-15', sep: true },
  { date: '2027-10-27', span: '10/26-27' },
  { date: '2027-12-08', span: '12/7-8', sep: true },
];

/** 미국 경제지표 발표 시각(ET) → KST (EDT/KST +13h, EST/KST +14h — 3~11월 EDT) */
function usEtReleaseToKst(dateStr, hourEt = 8, minuteEt = 30) {
  const month = Number(dateStr.slice(5, 7));
  const offsetHours = month >= 3 && month <= 10 ? 13 : 14;
  let totalMin = hourEt * 60 + minuteEt + offsetHours * 60;
  let dayShift = 0;
  while (totalMin >= 24 * 60) {
    dayShift += 1;
    totalMin -= 24 * 60;
  }
  const hh = String(Math.floor(totalMin / 60)).padStart(2, '0');
  const mm = String(totalMin % 60).padStart(2, '0');
  return { date: addDaysKst(dateStr, dayShift), timeKst: `${hh}:${mm}` };
}

function generateFomcEvents(start, endExclusive) {
  return FOMC_DECISIONS.map((m) => {
    const kst = usEtReleaseToKst(m.date, 14, 0);
    const kstNote = kst.date !== m.date ? ` · KST ${kst.date.slice(5).replace('-', '/')} ${kst.timeKst}` : '';
    const summary = m.sep
      ? '연준 기준금리 결정 · 점도표(SEP) 및 수정 경제전망 발표'
      : '연준 기준금리 결정 및 성명서 발표';
    return {
      date: m.date,
      timeKst: kst.timeKst,
      title: `FOMC 금리 결정 (${m.span})`,
      category: '매크로',
      importance: 3,
      note: (m.sep ? 'Fed · FOMC 성명 · SEP·점도표' : 'Fed · FOMC 성명') + kstNote,
      forecast: { summary },
      detailUrl: 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm',
      source: 'fed',
    };
  }).filter((e) => e.date >= start && e.date < endExclusive);
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms)),
  ]);
}

async function mapPool(items, limit, fn) {
  const results = new Array(items.length);
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const i = idx;
      idx += 1;
      results[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

async function yahooAuth() {
  const r1 = await fetch('https://fc.yahoo.com', { headers: UA, redirect: 'manual' });
  const cookie = (r1.headers.get('set-cookie') || '').split(';')[0];
  if (!cookie) throw new Error('yahoo cookie missing');
  const r2 = await fetch('https://query1.finance.yahoo.com/v1/test/getcrumb', {
    headers: { ...UA, Cookie: cookie },
  });
  if (!r2.ok) throw new Error(`yahoo crumb ${r2.status}`);
  const crumb = await r2.text();
  if (!crumb || crumb.includes('Invalid')) throw new Error('yahoo crumb invalid');
  return { cookie, crumb };
}

async function yahooAuthWithRetry(maxAttempts = 3) {
  let lastErr;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      return await withTimeout(yahooAuth(), 8000);
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
    }
  }
  throw lastErr || new Error('yahoo auth failed');
}

function collectYahooEarningDates(earn) {
  const rows = [];
  for (const row of earn.earningsDate || []) {
    if (row?.raw) rows.push({ ...unixToKst(row.raw), kind: 'earn' });
    else if (row?.fmt) rows.push({ date: row.fmt, timeKst: null, kind: 'earn' });
  }
  for (const row of earn.earningsCallDate || []) {
    if (row?.raw) rows.push({ ...unixToKst(row.raw), kind: 'call' });
  }
  return rows.filter((r) => r.date);
}

function pickUpcomingEarningsDate(earn, rangeStart, rangeEndExclusive) {
  const rows = collectYahooEarningDates(earn);
  if (!rows.length) return null;

  const inRange = rows
    .filter((r) => r.date >= rangeStart && r.date < rangeEndExclusive)
    .sort((a, b) => {
      const dc = a.date.localeCompare(b.date);
      if (dc !== 0) return dc;
      return a.kind === 'earn' ? -1 : 1;
    });
  if (inRange.length) return inRange[0];

  const earnOnly = rows.filter((r) => r.kind === 'earn').sort((a, b) => a.date.localeCompare(b.date));
  const latestEarn = earnOnly[earnOnly.length - 1];
  if (latestEarn?.date && latestEarn.date < rangeStart) {
    let projected = latestEarn.date;
    while (projected < rangeStart) projected = addDaysKst(projected, 91);
    if (projected < rangeEndExclusive) {
      return { date: projected, timeKst: '08:00', projected: true };
    }
  }
  return null;
}

function formatPctSigned(raw) {
  if (raw == null || !Number.isFinite(raw)) return null;
  return Number((raw * 100).toFixed(1));
}

function buildEarningsForecast({ earn, trend0, yahooSym, market }) {
  const epsAvg = earn?.earningsAverage?.fmt ?? trend0?.earningsEstimate?.avg?.fmt ?? null;
  const epsLow = earn?.earningsLow?.fmt ?? trend0?.earningsEstimate?.low?.fmt ?? null;
  const epsHigh = earn?.earningsHigh?.fmt ?? trend0?.earningsEstimate?.high?.fmt ?? null;
  const epsYearAgo = trend0?.earningsEstimate?.yearAgoEps?.fmt ?? null;
  const epsGrowthPct = formatPctSigned(trend0?.earningsEstimate?.growth?.raw);
  const revAvg = earn?.revenueAverage?.fmt ?? trend0?.revenueEstimate?.avg?.fmt ?? null;
  const revGrowthPct = formatPctSigned(trend0?.revenueEstimate?.growth?.raw);
  const analysts = trend0?.earningsEstimate?.numberOfAnalysts?.raw ?? null;
  const code = yahooSym.replace('.KS', '');
  const detailUrl = market === 'kr'
    ? `https://finance.naver.com/item/main.naver?code=${encodeURIComponent(code)}`
    : `https://finance.yahoo.com/quote/${encodeURIComponent(yahooSym)}/analysis`;

  const parts = [];
  if (epsAvg) {
    const gStr = epsGrowthPct != null ? ` (전년비 ${epsGrowthPct >= 0 ? '+' : ''}${epsGrowthPct}%↑)` : '';
    parts.push(`EPS ${epsAvg}${gStr}`.replace('↑)', epsGrowthPct != null && epsGrowthPct < 0 ? '↓)' : '↑)'));
  }
  if (revAvg) {
    const rStr = revGrowthPct != null ? ` (전년비 ${revGrowthPct >= 0 ? '+' : ''}${revGrowthPct}%${revGrowthPct < 0 ? '↓' : '↑'})` : '';
    parts.push(`매출 ${revAvg}${rStr}`);
  }
  if (epsLow && epsHigh) parts.push(`예상범위 ${epsLow}~${epsHigh}`);
  if (analysts) parts.push(`애널리스트 ${analysts}명`);

  return {
    detailUrl,
    forecast: {
      epsAvg,
      epsRange: epsLow && epsHigh ? `${epsLow}~${epsHigh}` : null,
      epsYearAgo,
      epsGrowthPct,
      revAvg,
      revGrowthPct,
      analysts,
      summary: parts.join(' · ') || null,
    },
  };
}

async function fetchYahooEarnings(yahooSym, label, market, auth, rangeStart, rangeEndExclusive) {
  try {
    const { cookie, crumb } = auth;
    const url = `https://query1.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(yahooSym)}?modules=calendarEvents,earningsTrend&crumb=${encodeURIComponent(crumb)}`;
    const r = await withTimeout(
      fetch(url, { headers: { ...UA, Cookie: cookie } }),
      YAHOO_TIMEOUT_MS,
    );
    if (!r.ok) return null;
    const d = await r.json();
    const res0 = d?.quoteSummary?.result?.[0];
    const earn = res0?.calendarEvents?.earnings;
    if (!earn?.earningsDate?.length) return null;

    const pick = pickUpcomingEarningsDate(earn, rangeStart, rangeEndExclusive);
    if (!pick?.date) return null;

    const trend0 = res0?.earningsTrend?.trend?.[0] ?? null;
    const { detailUrl, forecast } = buildEarningsForecast({ earn, trend0, yahooSym, market });
    const timing = market === 'kr'
      ? (pick.projected ? '분기 실적(추정)' : pick.timeKst ? '실적 발표' : '장 시작 전후(추정)')
      : (pick.timeKst && parseInt(pick.timeKst.split(':')[0], 10) < 12 ? '장 시작 전(BMO)' : '장 마감 후(AMC)');

    const epsShort = forecast.epsAvg
      ? `EPS ${forecast.epsAvg}${forecast.epsGrowthPct != null ? ` (${forecast.epsGrowthPct >= 0 ? '+' : ''}${forecast.epsGrowthPct}%)` : ''}`
      : null;
    const revShort = forecast.revAvg
      ? `매출 ${forecast.revAvg}${forecast.revGrowthPct != null ? ` (${forecast.revGrowthPct >= 0 ? '+' : ''}${forecast.revGrowthPct}%)` : ''}`
      : null;

    return {
      date: pick.date,
      timeKst: pick.timeKst || (market === 'kr' ? '08:00' : null),
      title: `${label}(${yahooSym.replace('.KS', '')}) 실적`,
      symbol: yahooSym,
      label,
      category: '기업실적',
      importance: 3,
      note: [
        timing,
        epsShort,
        revShort,
        earn.isEarningsDateEstimate || pick.projected ? '일정 추정' : null,
      ]
        .filter(Boolean)
        .join(' · '),
      forecast,
      detailUrl,
      source: 'yahoo',
    };
  } catch {
    return null;
  }
}

function isoToKstEvent(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { date: null, timeKst: null };
  return {
    date: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(d),
    timeKst: new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Seoul',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(d),
  };
}

function classifyKrDisclosure(title, label) {
  const short = title.replace(/^.*?\)\s*/, '').trim();
  if (/잠정.?실적|영업\(잠정\)|분기.?실적|연결재무제표기준영업/i.test(title)) {
    return {
      title: `${label} 잠정실적`,
      category: '기업실적',
      importance: 3,
      note: short,
    };
  }
  if (/예탁증권|\(DR\)|ADR|해외증권시장.*상장|Depositary/i.test(title)) {
    return {
      title: `${label} ADR/DR`,
      category: '국내이슈',
      importance: 3,
      note: short,
    };
  }
  if (/기업설명회|\bIR\b/i.test(title)) {
    return {
      title: `${label} IR`,
      category: '국내이슈',
      importance: 2,
      note: short,
    };
  }
  if (/배당락|유상증자|무상증자|전환사채|신주발행/i.test(title)) {
    return {
      title: `${label} ${short.slice(0, 18)}`,
      category: '국내이슈',
      importance: 2,
      note: '공시 · 네이버',
    };
  }
  return null;
}

async function fetchNaverKrDisclosures(code, label, start, endExclusive) {
  try {
    const r = await withTimeout(
      fetch(`https://m.stock.naver.com/api/stock/${code}/disclosure?pageSize=40`, {
        headers: { ...UA, Accept: 'application/json' },
      }),
      6000,
    );
    if (!r.ok) return [];
    const rows = await r.json();
    if (!Array.isArray(rows)) return [];

    return rows
      .map((row) => {
        const meta = classifyKrDisclosure(row.title || '', label);
        if (!meta) return null;
        const kst = isoToKstEvent(row.datetime);
        if (!kst.date || kst.date < start || kst.date >= endExclusive) return null;
        return {
          date: kst.date,
          timeKst: kst.timeKst,
          title: meta.title,
          category: meta.category,
          importance: meta.importance,
          note: meta.note,
          source: 'naver',
        };
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

function mergeKrScanTargets() {
  const wl = getMergedWatchlistKR();
  const byCode = new Map(EARNINGS_SCAN_KR.map((x) => [x.code, { ...x }]));
  for (const item of wl) {
    if (!byCode.has(item.code)) byCode.set(item.code, { code: item.code, label: item.label });
  }
  return [...byCode.values()];
}

async function fetchFredReleaseDates(releaseId, start, endInclusive) {
  const key = process.env.FRED_API_KEY;
  if (!key) return [];
  const rtStart = addDaysKst(start, -120);
  const rtEnd = addDaysKst(endInclusive, 120);
  const url = `https://api.stlouisfed.org/fred/release/dates?release_id=${releaseId}&realtime_start=${rtStart}&realtime_end=${rtEnd}&include_release_dates_with_no_data=true&api_key=${key}&file_type=json`;
  try {
    const r = await withTimeout(fetch(url), 6000);
    if (!r.ok) return [];
    const d = await r.json();
    return (d?.release_dates || []).filter((row) => row.date >= start && row.date <= endInclusive);
  } catch {
    return [];
  }
}

async function fetchFredMacro(start, endExclusive) {
  const key = process.env.FRED_API_KEY;
  if (!key) return [];

  const endInclusive = addDaysKst(endExclusive, -1);
  const metaById = Object.fromEntries(FRED_MACRO.map((m) => [String(m.id), m]));

  const batches = await Promise.all(
    FRED_MACRO.map((m) => fetchFredReleaseDates(m.id, start, endInclusive)),
  );

  return batches.flatMap((dates, i) => {
    const meta = FRED_MACRO[i];
    return dates.map((row) => ({
      date: row.date,
      timeKst: meta.timeKst,
      title: meta.title,
      category: '매크로',
      importance: meta.importance,
      note: meta.note,
      source: 'fred',
    }));
  });
}

function kstDayOfWeek(dateStr) {
  return new Date(`${dateStr}T12:00:00+09:00`).getUTCDay();
}

/** FF는 thisweek만 제공 → 2주 뷰용 반복 매크로(목요일 실업수당 등) 보강 */
function generateRecurringMacro(start, endExclusive) {
  const events = [];
  let d = start;
  while (d < endExclusive) {
    if (kstDayOfWeek(d) === 4) {
      events.push({
        date: d,
        timeKst: '21:30',
        title: '미 신규 실업수당',
        category: '매크로',
        importance: 2,
        note: '주간 · BLS 8:30 ET',
        source: 'recurring',
      });
    }
    d = addDaysKst(d, 1);
  }
  return events;
}

async function fetchForexFactoryMacro(start, endExclusive) {
  try {
    const r = await withTimeout(
      fetch('https://nfs.faireconomy.media/ff_calendar_thisweek.json', {
        headers: { ...UA, Accept: 'application/json' },
      }),
      6000,
    );
    if (!r.ok) return [];
    const rows = await r.json();
    if (!Array.isArray(rows)) return [];

    return rows
      .filter((row) => row.country === 'USD' && (row.impact === 'High' || row.impact === 'Medium'))
      .filter((row) => !/FOMC Member|BOJ|Tokyo Core|Common CPI|Median CPI|Trimmed CPI|Trimmed Mean/i.test(row.title))
      .map((row) => {
        const kst = unixToKst(Math.floor(new Date(row.date).getTime() / 1000));
        if (!kst.date || kst.date < start || kst.date >= endExclusive) return null;
        const importance = row.impact === 'High' ? 3 : 2;
        const title = /^CPI y\/y$/i.test(row.title)
          ? '미 CPI(소비자물가)'
          : /^Core CPI m\/m$/i.test(row.title)
            ? '미 Core CPI'
            : `미 ${row.title}`;
        const bits = [row.forecast ? `예상 ${row.forecast}` : null, row.previous ? `이전 ${row.previous}` : null]
          .filter(Boolean);
        return {
          date: kst.date,
          timeKst: kst.timeKst,
          title,
          category: '매크로',
          importance,
          note: bits.length ? bits.join(' · ') : 'Forex Factory',
          forecast: bits.length
            ? {
              expected: row.forecast || null,
              previous: row.previous || null,
              summary: bits.join(' · '),
            }
            : null,
          detailUrl: `https://news.google.com/search?q=${encodeURIComponent(`${title} 전망`)}&hl=ko&gl=KR&ceid=KR:ko`,
          source: 'ff',
        };
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

function buildEarningsJobs() {
  const krTargets = mergeKrScanTargets();
  const wlUs = getMergedWatchlistUS();
  const labelBySym = Object.fromEntries(wlUs.map((x) => [x.sym, x.label]));
  const usSyms = [...new Set([...EARNINGS_SCAN_US, ...wlUs.map((x) => x.sym)])];

  const jobs = [
    ...usSyms.map((sym) => ({ sym, label: labelBySym[sym] || sym, market: 'us', priority: 1 })),
    ...krTargets.map((x) => ({ sym: `${x.code}.KS`, label: x.label, market: 'kr', priority: 1 })),
    ...krTargets.filter((x) => x.adr).map((x) => ({ sym: x.adr, label: x.label, market: 'us', priority: 0 })),
  ];

  const seen = new Set();
  return jobs.filter((job) => {
    const key = `${job.market}|${job.sym}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort((a, b) => b.priority - a.priority);
}

async function fetchAllEarnings(start, endExclusive) {
  let auth;
  try {
    auth = await yahooAuthWithRetry();
  } catch {
    return [];
  }

  const jobs = buildEarningsJobs();
  const rows = await mapPool(jobs, YAHOO_POOL, (job) =>
    fetchYahooEarnings(job.sym, job.label, job.market, auth, start, endExclusive));

  return rows.filter((e) => e && e.date >= start && e.date < endExclusive);
}

async function fetchAllKrDisclosures(start, endExclusive) {
  const targets = mergeKrScanTargets();
  const batches = await mapPool(targets, 3, (t) =>
    fetchNaverKrDisclosures(t.code, t.label, start, endExclusive));
  return batches.flat();
}

const PREVIEW_KR_NAME = {
  MRVL: '마벨',
  CRDO: '크리도',
  CRM: '세일즈포스',
  AVGO: '브로드컴',
  NVDA: '엔비디아',
  AAPL: '애플',
  MSFT: '마이크로소프트',
  GOOGL: '구글',
  META: '메타',
  AMZN: '아마존',
  TSLA: '테슬라',
  AMD: 'AMD',
  MU: '마이크론',
  QCOM: '퀄컴',
  LRCX: '램리서치',
  NFLX: '넷플릭스',
  ORCL: '오라클',
  INTC: '인텔',
  IONQ: '아이온큐',
  LITE: '루멘텀',
  SNDK: '샌디스크',
};

function decodeXmlText(str) {
  return String(str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x27;|&#0?39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchGooglePreviewRss(query, limit = 2) {
  try {
    const u = `https://news.google.com/rss/search?q=${encodeURIComponent(`${query} when:14d`)}&hl=ko&gl=KR&ceid=KR:ko`;
    const r = await withTimeout(fetch(u, { headers: UA }), 4500);
    if (!r.ok) return [];
    const xml = await r.text();
    const out = [];
    const itemRe = /<item>([\s\S]*?)<\/item>/g;
    let m;
    while ((m = itemRe.exec(xml)) !== null && out.length < limit) {
      const chunk = m[1];
      const titleRaw = (chunk.match(/<title>([\s\S]*?)<\/title>/) || [])[1];
      const linkRaw = (chunk.match(/<link>([\s\S]*?)<\/link>/) || [])[1];
      const srcRaw = (chunk.match(/<source[^>]*>([\s\S]*?)<\/source>/) || [])[1];
      const pubRaw = (chunk.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1];
      if (!titleRaw || !linkRaw) continue;
      let title = decodeXmlText(titleRaw);
      const source = srcRaw ? decodeXmlText(srcRaw) : 'Google 뉴스';
      if (source && title.endsWith(` - ${source}`)) {
        title = title.slice(0, -(` - ${source}`.length)).trim();
      }
      const pubTs = pubRaw ? Date.parse(pubRaw) : NaN;
      const dateStr = Number.isFinite(pubTs)
        ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date(pubTs)).slice(5)
        : null;
      out.push({ title, source, url: linkRaw.trim(), date: dateStr });
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchYahooSymbolNews(sym, limit = 2) {
  try {
    const clean = String(sym || '').replace(/\.KS$/i, '');
    if (!clean || /^\d{6}$/.test(clean)) return [];
    const u = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(clean)}&quotesCount=0&newsCount=6`;
    const r = await withTimeout(fetch(u, { headers: UA }), 4000);
    if (!r.ok) return [];
    const d = await r.json();
    const rows = Array.isArray(d?.news) ? d.news : [];
    const preferred = rows.filter((n) => /earn|preview|estimate|forecast|eps|revenue|outlook|buy|target/i.test(n?.title || ''));
    const picked = (preferred.length ? preferred : rows).slice(0, limit);
    return picked
      .filter((n) => n?.title && n?.link)
      .map((n) => ({
        title: n.title,
        source: n.publisher || 'Yahoo Finance',
        url: n.link,
        date: n.providerPublishTime
          ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' })
            .format(new Date(n.providerPublishTime * 1000))
            .slice(5)
          : null,
      }));
  } catch {
    return [];
  }
}

function buildEventPreviewQuery(ev) {
  if (ev.category === '기업실적') {
    const rawSym = String(ev.symbol || '').replace(/\.KS$/i, '');
    const symMatch = ev.title.match(/\(([^)]+)\)/);
    const sym = rawSym || symMatch?.[1] || '';
    const krName = PREVIEW_KR_NAME[sym] || ev.label || ev.title.replace(/\([^)]*\)/g, '').replace(/\s*실적.*$/, '').trim();
    const query = sym && !/^\d{6}$/.test(sym)
      ? `${krName} ${sym} 실적 전망`
      : `${krName} 실적 전망`;
    return { query, sym };
  }
  const t = ev.title || '';
  if (/FOMC|금리 결정/i.test(t)) return { query: 'FOMC 금리 결정 전망', sym: null };
  if (/Non-Farm|NFP|비농업/i.test(t)) return { query: '미국 비농업 고용 전망', sym: null };
  if (/CPI|소비자물가/i.test(t)) return { query: '미국 소비자물가 CPI 전망', sym: null };
  if (/PCE|개인소비/i.test(t)) return { query: '미국 PCE 물가 전망', sym: null };
  if (/ISM Manufacturing/i.test(t)) return { query: '미국 ISM 제조업 PMI 전망', sym: null };
  if (/ISM Services/i.test(t)) return { query: '미국 ISM 서비스업 PMI 전망', sym: null };
  if (/JOLTS/i.test(t)) return { query: '미국 JOLTS 구인이직 전망', sym: null };
  if (/Unemployment Rate/i.test(t)) return { query: '미국 실업률 고용 전망', sym: null };
  if (/UoM/i.test(t)) return { query: '미국 미시간대 소비자심리지수 전망', sym: null };
  if (/GDP/i.test(t)) return { query: '미국 GDP 성장률 전망', sym: null };
  if (/PPI|생산자물가/i.test(t)) return { query: '미국 PPI 생산자물가 전망', sym: null };
  return null;
}

async function enrichEventsWithPreviews(events, start) {
  const twoWeekEnd = addDaysKst(start, 14);
  const queryPlan = [];
  const seenQuery = new Set();

  for (const ev of events) {
    if (ev.date < start || ev.date >= twoWeekEnd) continue;
    if (ev.importance < 2 && ev.category !== '기업실적') continue;
    if (/신규 실업수당/i.test(ev.title)) continue;
    const spec = buildEventPreviewQuery(ev);
    if (!spec) continue;
    const key = `${spec.sym || ''}|${spec.query}`;
    if (seenQuery.has(key)) continue;
    seenQuery.add(key);
    queryPlan.push({ key, ...spec });
    if (queryPlan.length >= 10) break;
  }

  if (!queryPlan.length) return events;

  const fetched = await mapPool(queryPlan, 5, async (item) => {
    const [krNews, usNews] = await Promise.all([
      fetchGooglePreviewRss(item.query, 2),
      item.sym ? fetchYahooSymbolNews(item.sym, 2) : Promise.resolve([]),
    ]);
    const combined = [];
    const seenUrls = new Set();
    for (const art of [...krNews, ...usNews]) {
      if (!art?.url || seenUrls.has(art.url)) continue;
      seenUrls.add(art.url);
      combined.push(art);
      if (combined.length >= 3) break;
    }
    return [item.key, combined];
  });

  const previewsByKey = new Map(fetched);
  return events.map((ev) => {
    const spec = buildEventPreviewQuery(ev);
    if (!spec) return ev;
    const key = `${spec.sym || ''}|${spec.query}`;
    const previews = previewsByKey.get(key);
    if (!previews?.length) return ev;
    return {
      ...ev,
      previews,
      detailUrl: previews[0].url || ev.detailUrl || null,
    };
  });
}

async function buildEventsPayload() {
  const start = todayKstDateStr();
  const endExclusive = addDaysKst(start, EVENT_FETCH_DAYS);

  const [fred, ff, recurring, fomc, earnings, krDisclosures, provisional, fallbackEarn] = await Promise.all([
    fetchFredMacro(start, endExclusive),
    fetchForexFactoryMacro(start, endExclusive),
    Promise.resolve(generateRecurringMacro(start, endExclusive)),
    Promise.resolve(generateFomcEvents(start, endExclusive)),
    fetchAllEarnings(start, endExclusive),
    fetchAllKrDisclosures(start, endExclusive),
    Promise.resolve(generateProvisionalEarningsEvents(start, endExclusive)),
    Promise.resolve(generateFallbackEarningsEvents(start, endExclusive)),
  ]);

  const mergedEarnings = [...earnings, ...fallbackEarn];

  const rawEvents = sortEvents(
    dedupeEvents(
      filterEventsInRange([...fred, ...ff, ...recurring, ...fomc, ...mergedEarnings, ...krDisclosures, ...provisional], start, endExclusive),
    ),
  );
  const events = await enrichEventsWithPreviews(rawEvents, start);

  return {
    events,
    range: { start, end: addDaysKst(start, EVENT_FETCH_DAYS - 1), days: EVENT_FETCH_DAYS },
    sources: ['FRED', 'Fed FOMC', 'Forex Factory', 'Yahoo Finance', 'Naver 공시', '잠정실적 일정', '실적 일정 보강', '프리뷰 뉴스'],
    fetchedAt: new Date().toISOString(),
  };
}

function parseViewDays(raw) {
  const n = Number(raw);
  if (n === 30) return 35;
  return EVENT_VIEW_OPTIONS.includes(n) ? n : 14;
}

function filterEventsByViewDays(payload, viewDays) {
  const start = payload.range.start;
  const endExclusive = addDaysKst(start, viewDays);
  return {
    ...payload,
    events: payload.events.filter((e) => e.date >= start && e.date < endExclusive),
    viewDays,
    viewRange: { start, end: addDaysKst(start, viewDays - 1), days: viewDays },
  };
}

function cacheHasEarnings(payload) {
  const earnings = (payload?.events || []).filter((e) => e.category === '기업실적');
  return earnings.some((e) => e.source === 'yahoo') || earnings.length >= 5;
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'GET only' });
  }

  const viewDays = parseViewDays(req.query.days);
  const forceRefresh = req.query.refresh === '1';

  if (
    !forceRefresh
    && cache.payload
    && Date.now() - cache.at < CACHE_TTL_MS
    && cacheHasEarnings(cache.payload)
  ) {
    return res.status(200).json({ ...filterEventsByViewDays(cache.payload, viewDays), cached: true });
  }

  try {
    const payload = await buildEventsPayload();
    if (cacheHasEarnings(payload) || !cache.payload || forceRefresh) {
      cache = { at: Date.now(), payload };
    }
    return res.status(200).json({ ...filterEventsByViewDays(payload, viewDays), cached: false });
  } catch (e) {
    return res.status(500).json({ error: e.message || '일정 조회 실패' });
  }
}

export const config = {
  maxDuration: 60,
};
