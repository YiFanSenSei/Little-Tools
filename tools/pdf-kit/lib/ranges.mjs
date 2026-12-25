export function pageOrder(input, count) {
  if (!Number.isInteger(count) || count < 1 || count > 3000) throw Error('单份文档需为 1 到 3000 页。');
  const parts = input.trim() ? input.replace(/[，、]/g, ',').split(',') : ['1-' + count];
  const order = [];
  for (const s of parts) {
    const match = s.trim().match(/^(\d{1,4})(?:\s*-\s*(\d{1,4}))?$/);
    if (!match) throw Error('请使用页码或范围，例如 1-3,5,9-7。');
    const a = Number(match[1]),
      b = Number(match[2] ?? a);
    if (Math.min(a, b) < 1 || Math.max(a, b) > count)
      throw Error('页码超出范围，本文档共有 ' + count + ' 页。');
    for (let i = a; ; i += a <= b ? 1 : -1) {
      order.push(i - 1);
      if (order.length > 3000) throw Error('一次最多输出 3000 页。');
      if (i === b) break;
    }
  }
  return order;
}
