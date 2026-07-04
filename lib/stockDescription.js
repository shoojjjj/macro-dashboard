const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' };

function decodeEucKr(buf) {
  try {
    return new TextDecoder('euc-kr').decode(buf);
  } catch {
    return Buffer.from(buf).toString('utf8');
  }
}

function stripHtml(text) {
  return String(text || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

/** 네이버 종목정보 > 기업개요 (한글) */
export async function fetchNaverCoinfoKrDescription(code) {
  try {
    const r = await fetch(`https://finance.naver.com/item/coinfo.naver?code=${code}`, { headers: UA });
    if (!r.ok) return null;
    const html = decodeEucKr(Buffer.from(await r.arrayBuffer()));
    const block = html.match(/class="summary_info"[\s\S]*?<\/div>\s*<div class="btn_area_top">/);
    if (!block) return null;
    const parts = [...block[0].matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)]
      .map((m) => stripHtml(m[1]))
      .filter((t) => t && !t.includes('출처'));
    if (!parts.length) return null;
    return parts.join(' ').slice(0, 480);
  } catch {
    return null;
  }
}

/** 한국어 위키백과 1문단 요약 */
export async function fetchKoWikipediaSummary(query) {
  if (!query?.trim()) return null;
  try {
    const searchUrl = `https://ko.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query.trim())}&format=json&origin=*&srlimit=1`;
    const search = await (await fetch(searchUrl, { headers: UA })).json();
    const title = search?.query?.search?.[0]?.title;
    if (!title) return null;
    const sumUrl = `https://ko.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`;
    const sum = await (await fetch(sumUrl, { headers: UA })).json();
    const text = sum?.extract?.trim();
    return text ? text.slice(0, 480) : null;
  } catch {
    return null;
  }
}

async function translateChunk(text) {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=ko&dt=t&q=${encodeURIComponent(text)}`;
  const r = await fetch(url, { headers: UA });
  if (!r.ok) return null;
  const data = await r.json();
  const out = (data?.[0] ?? []).map((row) => row?.[0]).join('');
  return out?.trim() || null;
}

/** Yahoo 영문 기업개요 → 한글 */
export async function translateEnToKo(text) {
  const src = String(text || '').trim();
  if (!src) return null;
  const slice = src.slice(0, 900);
  const chunks = [];
  let buf = '';
  for (const sentence of slice.split(/(?<=[.!?])\s+/)) {
    if ((buf + sentence).length > 420) {
      if (buf) chunks.push(buf);
      buf = sentence;
    } else {
      buf = buf ? `${buf} ${sentence}` : sentence;
    }
  }
  if (buf) chunks.push(buf);
  if (!chunks.length) chunks.push(slice.slice(0, 420));

  const parts = [];
  for (const chunk of chunks.slice(0, 2)) {
    const ko = await translateChunk(chunk);
    if (ko) parts.push(ko);
  }
  return parts.length ? parts.join(' ').slice(0, 520) : null;
}

export async function finalizeStockContextDescription(ctx, resolved) {
  if (!ctx) return null;

  if (!ctx.description && resolved?.market === 'kr' && resolved.code) {
    ctx.description = await fetchNaverCoinfoKrDescription(resolved.code);
    if (ctx.description) ctx.descriptionLang = 'ko';
  }

  if (!ctx.description && resolved?.market === 'kr') {
    const wikiQuery = resolved.label || ctx.companyName;
    ctx.description = await fetchKoWikipediaSummary(wikiQuery);
    if (ctx.description) ctx.descriptionLang = 'ko';
  }

  if (ctx.description && ctx.descriptionLang === 'en') {
    const ko = await translateEnToKo(ctx.description);
    if (ko) {
      ctx.description = ko;
      ctx.descriptionLang = 'ko';
    }
  }

  if (!ctx.description && ctx.industry) {
    ctx.description = `${ctx.companyName || resolved?.label} — ${ctx.industry} 관련 기업입니다.`;
    ctx.descriptionLang = 'ko';
  }

  return ctx;
}
