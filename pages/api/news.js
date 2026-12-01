const UA = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/json,application/xml;q=0.9,*/*;q=0.8',
  Referer: 'https://news.naver.com/',
};

const NAVER_MAINNEWS_API = 'https://m.stock.naver.com/api/news/list?category=mainnews&pageSize=40';
const NAVER_ECON_SECTIONS = [
  { url: 'https://news.naver.com/breakingnews/section/101/258', hint: 'kr', section: '증권' },
  { url: 'https://news.naver.com/breakingnews/section/101/259', hint: 'economy', section: '금융' },
  { url: 'https://news.naver.com/breakingnews/section/101/262', hint: 'us', section: '글로벌경제' },
  { url: 'https://news.naver.com/breakingnews/section/101/263', hint: 'economy', section: '경제일반' },
];

const GOOGLE_RSS_FEEDS = [
  { query: '원달러 환율 OR 외환시장 OR 달러인덱스 when:3d', hint: 'fx' },
  { query: '뉴욕증시 OR 나스닥 OR 엔비디아 OR 필라델피아 반도체 when:3d', hint: 'us' },
  { query: '연준 FOMC OR 미국 CPI OR 기준금리 OR 국제유가 when:3d', hint: 'macro' },
];

const CATEGORIES = [
  {
    id: 'us',
    label: '미장',
    keywords: [
      /미국|뉴욕증시|나스닥|NASDAQ|S&P\s*500|다우|월가|NYSE|미장|ADR|엔비디아|NVDA|테슬라|애플|마이크로소프트|브로드컴|마벨|마이크론|빅테크|필라델피아|반도체지수/i,
    ],
    fallbackQuery: '뉴욕증시 나스닥',
  },
  {
    id: 'kr',
    label: '국장',
    keywords: [
      /코스피|코스닥|KOSPI|KOSDAQ|국내\s*증시|국장|삼성전자|SK하이닉스|현대차|기아|삼성SDI|코스피200|코스닥150|증권주|외국인.*순매수|기관.*순매수|장초반|개장/i,
    ],
    fallbackQuery: '코스피 코스닥',
  },
  {
    id: 'macro',
    label: '거시환경',
    keywords: [
      /연준|Fed\b|FOMC|기준금리|금리\s*(?:인상|인하|동결)|한은|한국은행|CPI|PCE|GDP|PPI|인플레|물가|고용|실업률|비농업|VIX|국제유가|WTI|금값|국채|경기침체|거시|양적/i,
    ],
    fallbackQuery: '연준 기준금리 물가',
  },
  {
    id: 'economy',
    label: '경제',
    keywords: [
      /경제|수출|수입|무역|관세|대출|가계|부동산|세금|재정|소비|내수|산업|취업|은행|금융|채권|소매판매|투자|기업/i,
    ],
    fallbackQuery: '한국 경제 금융',
  },
  {
    id: 'fx',
    label: '환율',
    keywords: [
      /환율|원[·\/]?달러|원달러|원[·\/]?엔|엔화|위안화|유로화|외환|달러\s*인덱스|달러\s*강세|달러\s*약세|달러화|환전/i,
    ],
    fallbackQuery: '원달러 환율',
  },
];

const HEADLINE_ORDER = CATEGORIES.map((c) => c.id);

function decodeHtml(str) {
  return String(str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x27;|&#0?39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms)),
  ]);
}

function formatRelMinutes(minutesAgo) {
  if (!Number.isFinite(minutesAgo) || minutesAgo < 0) return '';
  if (minutesAgo < 60) return `${Math.max(1, Math.round(minutesAgo))}분 전`;
  const hours = Math.floor(minutesAgo / 60);
  if (hours < 24) return `${hours}시간 전`;
  return `${Math.floor(hours / 24)}일 전`;
}

function parseNaverDtMinutes(dt) {
  // e.g. "20261201092500" (KST)
  const s = String(dt || '').trim();
  if (!/^\d{12,14}$/.test(s)) return 9999;
  const iso = `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T${s.slice(8, 10)}:${s.slice(10, 12)}:00+09:00`;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return 9999;
  return Math.max(0, (Date.now() - ts) / 60000);
}

function parseMinutesFromTimeText(timeText) {
  const t = String(timeText || '').trim();
  if (/방금/.test(t)) return 1;
  const minM = t.match(/(\d+)\s*분\s*전/);
  if (minM) return parseInt(minM[1], 10);
  const hM = t.match(/(\d+)\s*시간\s*전/);
  if (hM) return parseInt(hM[1], 10) * 60;
  const dM = t.match(/(\d+)\s*일\s*전/);
  if (dM) return parseInt(dM[1], 10) * 1440;
  return 720;
}

async function fetchNaverStockMainNews() {
  try {
    const r = await withTimeout(fetch(NAVER_MAINNEWS_API, { headers: { ...UA, Accept: 'application/json' } }), 5000);
    if (!r.ok) return [];
    const rows = await r.json();
    if (!Array.isArray(rows)) return [];
    return rows
      .filter((row) => row?.tit && row?.oid && row?.aid)
      .map((row, idx) => {
        const minutesAgo = parseNaverDtMinutes(row.dt);
        return {
          title: decodeHtml(row.tit),
          url: `https://n.news.naver.com/mnews/article/${row.oid}/${row.aid}`,
          source: row.ohnm || '네이버 증권',
          time: formatRelMinutes(minutesAgo) || '방금',
          minutesAgo,
          rank: idx + 1,
          hint: null,
        };
      });
  } catch {
    return [];
  }
}

function parseNaverSectionHtml(html, hint, sectionLabel) {
  const items = [];
  const blockRe = /<div class="sa_text">([\s\S]*?)<\/div>\s*<\/div>/g;
  let m;
  while ((m = blockRe.exec(html)) !== null && items.length < 25) {
    const block = m[1];
    const linkM = block.match(/<a href="(https:\/\/n\.news\.naver\.com\/mnews\/article\/[^"]+)"[^>]*class="sa_text_title[^"]*"[^>]*>[\s\S]*?<strong class="sa_text_strong">([\s\S]*?)<\/strong>/);
    if (!linkM) continue;
    const pressM = block.match(/<div class="sa_text_press">([^<]+)<\/div>/);
    const timeM = block.match(/<div class="sa_text_datetime[^"]*">([\s\S]*?)<\/div>/);
    const timeText = timeM ? decodeHtml(timeM[1]) : '';
    const minutesAgo = parseMinutesFromTimeText(timeText);
    items.push({
      title: decodeHtml(linkM[2]),
      url: linkM[1],
      source: pressM ? decodeHtml(pressM[1]) : `네이버 ${sectionLabel}`,
      time: timeText || sectionLabel,
      minutesAgo,
      rank: items.length + 1,
      hint,
    });
  }
  return items;
}

async function fetchNaverSection(cfg) {
  try {
    const r = await withTimeout(fetch(cfg.url, { headers: UA }), 5000);
    if (!r.ok) return [];
    const html = await r.text();
    return parseNaverSectionHtml(html, cfg.hint, cfg.section);
  } catch {
    return [];
  }
}

function parseGoogleRss(xml, hint) {
  const items = [];
  const itemRe = /<item>([\s\S]*?)<\/item>/g;
  let m;
  while ((m = itemRe.exec(xml)) !== null && items.length < 10) {
    const chunk = m[1];
    const titleRaw = (chunk.match(/<title>([\s\S]*?)<\/title>/) || [])[1];
    const linkRaw = (chunk.match(/<link>([\s\S]*?)<\/link>/) || [])[1];
    const pubRaw = (chunk.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1];
    const srcRaw = (chunk.match(/<source[^>]*>([\s\S]*?)<\/source>/) || [])[1];
    if (!titleRaw || !linkRaw) continue;
    let title = decodeHtml(titleRaw);
    const source = srcRaw ? decodeHtml(srcRaw) : 'Google 뉴스';
    if (source && title.endsWith(` - ${source}`)) {
      title = title.slice(0, -(` - ${source}`.length)).trim();
    }
    const pubTs = pubRaw ? Date.parse(pubRaw) : NaN;
    const minutesAgo = Number.isFinite(pubTs) ? Math.max(0, (Date.now() - pubTs) / 60000) : 720;
    items.push({
      title,
      url: linkRaw.trim(),
      source,
      time: formatRelMinutes(minutesAgo) || '최신',
      minutesAgo,
      rank: items.length + 1,
      hint,
    });
  }
  return items;
}

async function fetchGoogleRssFeed(cfg) {
  try {
    const u = `https://news.google.com/rss/search?q=${encodeURIComponent(cfg.query)}&hl=ko&gl=KR&ceid=KR:ko`;
    const r = await withTimeout(fetch(u, { headers: UA }), 5000);
    if (!r.ok) return [];
    const xml = await r.text();
    return parseGoogleRss(xml, cfg.hint);
  } catch {
    return [];
  }
}

function dedupeArticles(items) {
  const seenUrl = new Set();
  const seenTitle = new Set();
  const out = [];
  for (const item of items) {
    if (!item?.title || !item?.url) continue;
    const normTitle = item.title.replace(/\s+/g, '').slice(0, 26);
    if (seenUrl.has(item.url) || seenTitle.has(normTitle)) continue;
    seenUrl.add(item.url);
    seenTitle.add(normTitle);
    out.push(item);
  }
  return out;
}

function scoreArticleForCategory(item, cfg) {
  let score = 0;
  for (const re of cfg.keywords) {
    const matches = item.title.match(new RegExp(re.source, 'gi'));
    if (matches) score += matches.length * 3;
  }
  if (item.hint === cfg.id) score += 2;
  // Prefer FX-explicit articles strictly for fx
  if (cfg.id === 'fx' && !cfg.keywords.some((re) => re.test(item.title)) && item.hint !== 'fx') {
    return 0;
  }
  return score;
}

function pickCategoryArticles(allItems, configs) {
  const fresh = allItems.filter((item) => item.minutesAgo <= 48 * 60);
  const pool = fresh.length >= 15 ? fresh : allItems;

  const used = new Set();
  const categories = {};

  configs.forEach((cfg) => {
    const scored = [];
    for (const item of pool) {
      if (used.has(item.url)) continue;
      const score = scoreArticleForCategory(item, cfg);
      if (score > 0) scored.push({ item, score });
    }
    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.item.minutesAgo - b.item.minutesAgo;
    });

    const picked = [];
    for (const { item } of scored) {
      if (picked.length >= 4) break;
      if (used.has(item.url)) continue;
      picked.push(item);
      used.add(item.url);
    }

    if (picked.length < 4) {
      const hintMatches = pool.filter((it) => !used.has(it.url) && it.hint === cfg.id);
      for (const item of hintMatches) {
        if (picked.length >= 4) break;
        picked.push(item);
        used.add(item.url);
      }
    }

    if (picked.length < 4 && cfg.id !== 'fx') {
      for (const item of pool) {
        if (picked.length >= 4) break;
        if (used.has(item.url)) continue;
        picked.push(item);
        used.add(item.url);
      }
    }

    categories[cfg.id] = {
      label: cfg.label,
      items: picked.map((item) => ({
        ...item,
        category: cfg.id,
        categoryLabel: cfg.label,
      })),
    };
  });

  return categories;
}

function naverNewsSearchUrl(query) {
  return `https://search.naver.com/search.naver?where=news&query=${encodeURIComponent(query)}`;
}

function getMoverForCategory(cat, market = {}) {
  if (cat === 'economy') {
    // Keep economy distinct from macro (VIX/WTI) and markets (US/KR)
    return null;
  }

  if (cat === 'fx') {
    const price = Number(market.usdkrw);
    const chg = market.usdkrwChg;
    if (Number.isFinite(price) || chg != null) {
      return {
        label: Number.isFinite(price)
          ? `원/달러 ${price.toLocaleString('ko-KR', { maximumFractionDigits: 1 })}원`
          : '원/달러',
        chg: chg ?? null,
      };
    }
    return null;
  }

  const maps = {
    us: [
      { label: '필라델피아 반도체', chg: market.soxChg, min: 1 },
      { label: '엔비디아', chg: market.nvdaChg, min: 1 },
      { label: '나스닥100', chg: market.nasdaqChg, min: 0 },
      { label: 'S&P500', chg: market.sp500Chg, min: 0 },
    ],
    kr: [
      { label: '삼성전자', chg: market.samsungChg, min: 1 },
      { label: 'SK하이닉스', chg: market.hynixChg, min: 1 },
      { label: '코스피', chg: market.kospiChg, min: 0 },
      { label: '코스닥', chg: market.kosdaqChg, min: 0 },
    ],
    macro: [
      { label: 'VIX', chg: market.vixChg, min: 2 },
      { label: 'WTI 유가', chg: market.wtiChg, min: 1 },
      { label: 'VIX', chg: market.vixChg, min: 0 },
      { label: 'WTI 유가', chg: market.wtiChg, min: 0 },
    ],
  };

  const list = (maps[cat] ?? []).filter((c) => c.chg != null && Number.isFinite(c.chg));
  if (!list.length) return null;
  const above = list.filter((c) => Math.abs(c.chg) >= c.min);
  const target = above.length ? above : list;
  target.sort((a, b) => Math.abs(b.chg) - Math.abs(a.chg));
  return { label: target[0].label, chg: target[0].chg };
}

function buildCategoryHeadline(cat, article, market, fallbackQuery) {
  const mover = getMoverForCategory(cat, market);
  const title = article?.title ?? `${fallbackQuery ?? '주요 경제'} 최신 뉴스`;
  const url = article?.url ?? naverNewsSearchUrl(fallbackQuery ?? title);
  return {
    headline: title,
    url,
    source: article?.source ?? null,
    mover,
  };
}

function buildHeadlines(categories, market, configs) {
  const headlines = {};
  HEADLINE_ORDER.forEach((id) => {
    const block = categories[id];
    const cfg = configs.find((c) => c.id === id);
    const top = block?.items?.[0] ?? null;
    const built = buildCategoryHeadline(id, top, market, cfg?.fallbackQuery ?? block?.label);
    headlines[id] = {
      label: block?.label ?? id,
      ...built,
      publishedAgo: top?.time ?? null,
      rank: top?.rank ?? null,
    };
  });
  return headlines;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=30');

  const market = req.method === 'POST' ? (req.body?.market ?? {}) : {};

  try {
    const [stockMain, ...restFeeds] = await Promise.all([
      fetchNaverStockMainNews(),
      ...NAVER_ECON_SECTIONS.map(fetchNaverSection),
      ...GOOGLE_RSS_FEEDS.map(fetchGoogleRssFeed),
    ]);

    const combined = dedupeArticles([...stockMain, ...restFeeds.flat()]);
    const categories = pickCategoryArticles(combined, CATEGORIES);
    const headlines = buildHeadlines(categories, market, CATEGORIES);

    res.status(200).json({
      headlines,
      categories,
      source: 'naver-stock+econ+rss',
      rankedCount: combined.length,
      updatedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error('News API Error:', error);
    res.status(200).json({ headlines: {}, categories: {}, error: error.message });
  }
}

export const config = { api: { bodyParser: { sizeLimit: '32kb' } } };
