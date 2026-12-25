import { proxyConfig } from '../lib/network.mjs';
import { getText, fetchTrending } from '../lib/trending.mjs';

try {
  const proxy = await proxyConfig();
  console.log(`网络路径：${proxy?.kind || 'direct'}，已隐藏代理地址和凭据。`);
} catch {
  console.error('代理配置无效，请检查 HTTP/HTTPS 代理协议和地址。');
  process.exitCode = 1;
}

if (!process.exitCode) {
  const started = Date.now();
  try {
    const { repos } = await fetchTrending('weekly', { timeout: 12000, attempts: 1 });
    console.log(`github.com：周榜解析成功，共 ${repos.length} 个项目（${Date.now() - started} ms）。`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }

  const headers = process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {};
  try {
    const json = await getText('https://api.github.com/rate_limit', headers, { timeout: 12000, attempts: 1 });
    const { rate } = JSON.parse(json);
    if (!Number.isInteger(rate?.remaining) || !Number.isInteger(rate.limit)) throw new Error();
    console.log(`api.github.com：${headers.Authorization ? '已配置凭据' : '匿名访问'}，仓库详情额度剩余 ${rate.remaining}/${rate.limit}。`);
    if (!rate.remaining) {
      const reset = new Date(rate.reset * 1000);
      const when = Number.isFinite(reset.getTime()) ? reset.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) + '（北京时间）后' : '稍后';
      console.warn(`限流期间仍可扫描主榜单。请在${when}重试仓库详情。`);
    }
  } catch (error) {
    console.error(error.code ? error.message : 'api.github.com 未返回有效的额度信息。');
    process.exitCode = 1;
  }
}
