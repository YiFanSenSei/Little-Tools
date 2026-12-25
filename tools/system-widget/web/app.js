export async function mount({ $, app, api, native, bytes, note }) {
  const names = { cpu: 'CPU', ram: '内存', gpu: 'GPU', down: '下载速度', up: '上传速度' };
  const series = Object.fromEntries(Object.keys(names).map(id => [id, []]));
  app.innerHTML = `<div class="between"><h2>系统用量</h2><div class="row"><select id="rate" aria-label="采样间隔"><option value="2000">2 秒</option><option value="5000">5 秒</option><option value="10000">10 秒</option></select>
    <label id="pin"><input type="checkbox" id="top" checked>置顶</label></div></div>
    <div class="metric-grid">${Object.entries(names)
      .map(
        ([id, label]) =>
          `<div class="tile"><small>${label}</small><strong id="${id}">采样中</strong><canvas id="graph-${id}" width="360" height="74"></canvas></div>`
      )
      .join('')}
      <div class="tile"><small>物理内存</small><strong id="ram-used">—</strong><small id="all"></small></div></div>
    <small>显示最近 45 次采样。GPU 取最忙的引擎，网速为非回环网卡合计，含虚拟网卡。无计数器时显示“暂无”。</small>`;
  $('#pin').hidden = !native;
  $('#top').onchange = async e => {
    e.target.checked = await native.action('top', e.target.checked);
  };
  function paint(id, value) {
    const data = series[id];
    data.push(value);
    if (data.length > 45) data.shift();
    const canvas = $('#graph-' + id),
      ctx = canvas.getContext('2d');
    const { width: w, height: h } = canvas,
      net = id === 'up' || id === 'down';
    const max = net ? Math.max(1024, ...data) : 100;
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = net ? '#498bb5' : '#17816d';
    ctx.lineWidth = 4;
    ctx.beginPath();
    let fresh = true;
    data.forEach((v, i) => {
      if (v == null) {
        fresh = true;
        return;
      }
      const x = (w * (45 - data.length + i)) / 44,
        y = h - 4 - (v / max) * (h - 8);
      if (fresh) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
      fresh = false;
    });
    ctx.stroke();
    $('#' + id).textContent = value === null ? '暂无' : net ? bytes(value) + '/s' : value + '%';
  }
  let timer, pending = false;
  async function sample() {
    clearTimeout(timer);
    if (document.hidden || pending) return;
    pending = true;
    try {
      const data = await api('sample');
      for (const id of Object.keys(names)) paint(id, data[id]);
      $('#ram-used').textContent = bytes(data.used);
      $('#all').textContent = '共 ' + bytes(data.total);
      note('');
    } catch {
      note('无法连接服务，正在重试。', true);
    }
    pending = false;
    if (!document.hidden) timer = setTimeout(sample, Number($('#rate').value));
  }
  document.addEventListener('visibilitychange', sample);
  $('#rate').onchange = sample;
  await sample();
}
