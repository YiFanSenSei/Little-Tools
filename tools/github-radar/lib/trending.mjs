import { requestText } from './network.mjs';

const periods = { daily: 'today', weekly: 'this week', monthly: 'this month' };
function decode(text) {
  return text.replace(/&#(x[0-9a-f]+|\d+);/gi, (_, n) => {
    const code = n[0].toLowerCase() === 'x' ? parseInt(n.slice(1), 16) : Number(n);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '\ufffd';
  }).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
}

export const plain = text => decode(text.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

function count(text) {
  const match = plain(text).replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*([km])?/i);
  if (!match) return null;
  const result = Math.round(Number(match[1]) * ({ k: 1000, m: 1000000 }[match[2]?.toLowerCase()] || 1));
  return Number.isSafeInteger(result) ? result : null;
}

export function parseTrending(html, period) {
  const articles = html.match(/<article\b[^>]*\bclass\s*=\s*["'][^"']*\bBox-row\b[^"']*["'][^>]*>[\s\S]*?<\/article>/gi) || [];
  const seen = new Set();
  const repos = [];
  let incomplete = false;
  for (const article of articles) {
    const heading = article.match(/<h[23]\b[^>]*>([\s\S]*?)<\/h[23]>/i)?.[1];
    if (!heading) continue;
    const name = heading.match(/\bhref\s*=\s*["']\/([\w.-]+\/[\w.-]+)\/?["']/i)?.[1];
    if (!name || seen.has(name.toLowerCase())) {
      incomplete = true;
      continue;
    }
    seen.add(name.toLowerCase());
    const stars = count(article.match(/\bhref\s*=\s*["'][^"']*\/stargazers["'][^>]*>([\s\S]*?)<\/a>/i)?.[1] || '');
    const description = plain(article.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i)?.[1] || '');
    // A description may itself contain "10 stars this week". Only inspect the
    // rest of the card for the count, including when GitHub wraps it in spans.
    const summary = plain(article.replace(/<(p|a|h[23])\b[^>]*>[\s\S]*?<\/\1>/gi, ' '));
    const gain = summary.match(/([\d,]+(?:\.\d+)?\s*[km]?)\s+stars?\s+(today|this week|this month)\b/i);
    const gained = count(gain?.[1] || '');
    if (stars === null || gained === null || (period && periods[period] !== gain?.[2].toLowerCase())) incomplete = true;
    repos.push({
      name, url: `https://github.com/${name}`, rank: repos.length + 1, description,
      language: plain(article.match(/itemprop\s*=\s*["']programmingLanguage["'][^>]*>([\s\S]*?)<\//i)?.[1] || '未标注'),
      stars: stars ?? 0, gained: gained ?? 0
    });
  }
  // Protect successful history from a partial response or page layout change.
  if (period && (!repos.length || incomplete)) {
    throw new Error('GitHub Trending 榜单不完整或周期不符，可能是网页改版或访问受限。已保留历史结果。');
  }
  return repos;
}

export async function getText(url, headers = {}, {
  timeout = 15000, attempts = 3, delay = ms => new Promise(resolve => setTimeout(resolve, ms))
} = {}) {
  let error;
  for (let i = 0; i < attempts; i++) {
    try {
      return await requestText(url, { 'User-Agent': 'GitHubRadar/1.2', ...headers }, timeout);
    } catch (e) {
      error = e;
      if (e.status && e.status < 500) break;
      if (i + 1 < attempts) await delay(500 * 2 ** i + Math.floor(Math.random() * 250));
    }
  }
  throw error;
}

export async function fetchTrending(period, options) {
  if (!Object.hasOwn(periods, period)) throw new Error('不支持的榜单周期');
  const source = `https://github.com/trending?since=${period}`;
  const repos = parseTrending(await getText(source, {}, options), period);
  return { repos, source };
}

export async function enrich(repo) {
  const headers = { Accept: 'application/vnd.github+json' };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const text = await getText(`https://api.github.com/repos/${repo.name}`, headers, { timeout: 8000, attempts: 1 });
  let info;
  try { info = JSON.parse(text); } catch { /* Avoid recording untrusted response bodies. */ }
  if (info?.private === true) throw Object.assign(new Error('这个项目不再公开，已跳过详情。'), { status: 404 });
  if (typeof info?.archived !== 'boolean' ||
      (info.description != null && typeof info.description !== 'string') ||
      (info.topics != null && (!Array.isArray(info.topics) || !info.topics.every(topic => typeof topic === 'string')))) {
    throw new Error('GitHub 返回的仓库详情格式无效，已保留榜单信息。');
  }
  return {
    ...repo, description: info.description || repo.description, topics: info.topics || [],
    license: info.license?.spdx_id || '未标注', archived: info.archived, pushedAt: info.pushed_at,
    homepage: /^https?:\/\//.test(info.homepage || '') ? info.homepage : null, enriched: true
  };
}
