import { useEffect, useState } from 'react'
import { freshFocus, weekKeys, type FocusAction } from '../../electron/focus.mjs'
import { reason } from './Workflow'
const api = window.electronAPI
export function Focus() {
  const [clock, set] = useState(freshFocus),
    [now, tick] = useState(Date.now)
  const [message, say] = useState(''),
    [busy, lock] = useState(false)
  const [work, focus] = useState(25),
    [rest, pause] = useState(5)
  async function action(name: FocusAction) {
    lock(true)
    try {
      const data = await api.focusClock(name, { work, rest })
      set(data)
      focus(data.work)
      pause(data.rest)
      tick(Date.now())
      say(name === 'set' ? '时长已更新。' : name === 'clear' ? '统计已清空。' : '')
    } catch (e) {
      say(reason(e))
    } finally {
      lock(false)
    }
  }
  useEffect(() => {
    void action('status')
    return api.onFocusFinished(clock => {
      set(clock)
      tick(Date.now())
      say(clock.phase === 'rest' ? '这一轮完成了，起来走走吧。' : '休息结束，准备好再开始下一轮。')
    })
  }, [])
  const running = clock.state === 'running'
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => tick(Date.now()), 500)
    return () => clearInterval(timer)
  }, [running])
  const week = weekKeys(now),
    today = clock.days[week[6]] || { count: 0, minutes: 0 }
  const total = week.reduce((sum, day) => sum + (clock.days[day]?.minutes || 0), 0)
  const max = Math.max(1, ...week.map(day => clock.days[day]?.minutes || 0))
  const seconds = Math.ceil(Math.max(0, running ? clock.deadline - now : clock.left) / 1000)
  const angle = 360 * (1 - seconds / (60 * clock[clock.phase]))
  const title = clock.phase === 'work' ? '专注' : '休息'
  return (
    <>
      <div className="pair10">
        <section className="station10" style={{ justifyItems: 'center', alignContent: 'center' }}>
          <div
            style={{
              width: 'min(240px,66%)',
              aspectRatio: 1,
              display: 'grid',
              placeItems: 'center',
              borderRadius: '50%',
              padding: 9,
              background:
                'conic-gradient(' +
                (clock.phase === 'work' ? '#f18c76' : '#4dbead') +
                ' ' +
                angle +
                'deg,var(--bg-secondary) 0)',
            }}
          >
            <div
              style={{
                width: '100%',
                height: '100%',
                borderRadius: '50%',
                background: 'var(--bg-card)',
                display: 'grid',
                placeContent: 'center',
                textAlign: 'center',
              }}
            >
              <p>
                {title}
                {running ? '中' : clock.state === 'paused' ? '已暂停' : '时间'}
              </p>
              <strong
                role="timer"
                style={{ fontSize: 'clamp(26px,6cqw,49px)', fontVariantNumeric: 'tabular-nums' }}
              >
                {String(Math.floor(seconds / 60)).padStart(2, '0')}:{String(seconds % 60).padStart(2, '0')}
              </strong>
            </div>
          </div>
          <div className="bar10">
            <button className="go" disabled={busy} onClick={() => void action(running ? 'pause' : 'start')}>
              {running ? '暂停' : clock.state === 'paused' ? '继续' : '开始' + title}
            </button>
            <button disabled={busy} onClick={() => void action('reset')}>
              重置
            </button>
            <button
              disabled={busy}
              onClick={() => {
                if (clock.state === 'ready' || confirm('放弃当前进度并切换阶段？')) void action('skip')
              }}
            >
              切到{clock.phase === 'work' ? '休息' : '专注'}
            </button>
          </div>
        </section>
        <section className="station10">
          <h3>今天 · {today.count} 次专注</h3>
          <div>
            <strong style={{ fontSize: 30 }}>{today.minutes} 分钟</strong>
            <p>近 7 天累计 {total} 分钟</p>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7,1fr)', alignItems: 'end', gap: 6 }}>
            {week.map((day, i) => {
              const n = clock.days[day]?.minutes || 0
              return (
                <div key={day} style={{ textAlign: 'center' }} title={day + ' · ' + n + ' 分钟'}>
                  <small>{n}</small>
                  <div
                    style={{
                      height: 4 + (n / max) * 85,
                      background: n ? 'var(--primary)' : 'var(--border)',
                      borderRadius: 5,
                      margin: '4px auto',
                      width: '70%',
                    }}
                  />
                  <small>{i === 6 ? '今天' : day.slice(-2) + '日'}</small>
                </div>
              )
            })}
          </div>
          <div className="bar10">
            <button
              onClick={() => {
                if (confirm('清空全部专注统计？这不会停止当前计时。')) void action('clear')
              }}
            >
              清空统计
            </button>
          </div>
        </section>
      </div>
      <section className="station10">
        <div className="bar10">
          <label>
            专注{' '}
            <input
              type="number"
              disabled={clock.state !== 'ready'}
              min={1}
              max={180}
              value={work}
              onChange={e => focus(Number(e.target.value))}
            />{' '}
            分钟
          </label>
          <label>
            休息{' '}
            <input
              type="number"
              disabled={clock.state !== 'ready'}
              min={1}
              max={90}
              value={rest}
              onChange={e => pause(Number(e.target.value))}
            />{' '}
            分钟
          </label>
          <button disabled={busy || clock.state !== 'ready'} onClick={() => void action('set')}>
            应用时长
          </button>
        </div>
        <p>
          收起窗口后继续计时，到点由桌宠和系统通知提醒。休眠时间计入本轮，退出后重新打开会结算已到期的一轮。只统计完整的专注时段。
        </p>
      </section>
      {message && (
        <div className="note10" role="status">
          {message}
        </div>
      )}
    </>
  )
}
