import qr from '/qr.mjs';
import { exchange } from '/share.js';
export async function mount({ $, app, api, request, on, inbox, note, esc }) {
  app.innerHTML = `<div class="panel"><h2>临时收发</h2>
    <p class="warning note">仅在自己信任的局域网内使用。连接通过明文 HTTP 进行，知道链接的人都可以收发。请勿发送敏感文件。</p>
    <div class="row" id="options"><label>本机地址<select id="ip"></select></label>
      <label>有效期<select id="minutes"><option value="5">5 分钟</option><option selected value="10">10 分钟</option><option value="20">20 分钟</option><option value="30">30 分钟</option></select></label>
      <button class="primary" id="open">开启临时传输</button><button id="refresh">刷新地址</button></div>
    <div id="live" hidden><div class="row"><img class="qr-image" alt="本机临时传输二维码" id="qr">
      <div class="grow"><h3>手机连接相同网络后扫码</h3><p>也可在手机浏览器中打开下方完整地址。若连接失败，请检查网络隔离和本机防火墙。</p>
      <p id="link" class="lanurl"></p><button id="close" class="danger">立即结束并清理</button></div></div></div>
    <p>默认关闭。仅监听选中的本机网卡，不打开系统防火墙。超时后清理临时文件，请在此之前下载。关掉浏览器标签不会立即停止传输。</p></div>
    <div class="panel" id="waiting" hidden><strong></strong> · 开启传输后仍需点击「发送」
      <button id="discard">清空待发送</button></div>
    <div id="transfer" class="stack"></div>`;
  let stop, waiting = [];
  const display = () => {
    $('#waiting').hidden = !waiting.length;
    $('#waiting strong').textContent = '待发送 ' + waiting.length + ' 项 · ' + waiting.map(f => f.name).join('、');
    const input = $('#transfer-files');
    if (input && waiting.length) {
      const queue = new DataTransfer();
      for (const file of waiting) queue.items.add(file);
      input.files = queue.files;
    }
  };
  on('#discard', () => {
    waiting = [];
    if ($('#transfer-files')) $('#transfer-files').value = '';
    display();
  });
  inbox?.(items => {
    if ($('#send')?.disabled) throw Error('请在当前发送结束后重试。');
    waiting = [...($('#transfer-files')?.files || waiting), ...items];
    display();
    note('文件已放入列表。确认收件设备后再点击发送。');
  }, () => !waiting.length && !$('#transfer-files')?.files.length);
  function clearWaiting() { waiting = []; display(); }
  function show({ addresses, link }) {
    if (stop) clearWaiting();
    stop?.();
    $('#transfer').replaceChildren();
    $('#live').hidden = !link;
    $('#options').hidden = !!link;
    $('#ip').innerHTML =
      addresses.map(ip => `<option>${esc(ip)}</option>`).join('') ||
      '<option value="">没有私有 IPv4 地址</option>';
    $('#open').disabled = addresses.length === 0;
    $('#link').textContent = link || '';
    $('#qr').removeAttribute('src');
    if (!link) return;
    const code = qr(0, 'M');
    code.addData(link);
    code.make();
    $('#qr').src = code.createDataURL(5, 20);
    stop = exchange({
      root: $('#transfer'),
      sent: clearWaiting,
      request: (op, value) => request('/transfer/' + op, value),
      note,
      ended: async () => {
        note('传输已结束或网络已断开。');
        show(await api('status'));
      },
    });
    $('#transfer-files').addEventListener('change', clearWaiting);
    display();
  }
  on('#open', async () => show(await api('open', { ip: $('#ip').value, minutes: $('#minutes').value })));
  on('#close', async () => {
    if (confirm('确认所有文件已保存？临时会话将清空。')) show(await api('close'));
  });
  on('#refresh', async () => show(await api('status')));
  show(await api('status'));
}
