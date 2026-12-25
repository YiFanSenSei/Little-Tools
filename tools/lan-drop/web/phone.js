import { exchange } from './share.js';
const key = location.hash.slice(1);
history.replaceState(null, '', '/');
const note = text => (document.querySelector('#status').textContent = text);
const root = document.querySelector('#exchange');
const ended = () => {
  root.replaceChildren();
  note('链接缺失、已过期或网络断开。请重新扫码。');
};
async function request(op, body) {
  const res = await fetch('/transfer/' + op, {
    method: 'POST',
    headers: { 'X-Session': key },
    body,
    redirect: 'error',
    cache: 'no-store',
  });
  if (!res.ok) throw Object.assign(Error((await res.json()).error || '传输失败'), { status: res.status });
  return res;
}
if (/^[\w-]{32}$/.test(key)) exchange({ request, note, root, ended });
else ended();
