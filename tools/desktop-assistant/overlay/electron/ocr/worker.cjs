'use strict'
// A single, disposable child owns both sessions. The parent sends only a
// validated local PNG path and receives text and boxes. No network or logs.
let engine
process.on('disconnect', () => process.exit(0))
process.on('message', async (job) => {
  try {
    engine ??= require('./engine.cjs')
    const result = await engine.recognize(job.file, job.language, job.mode, job.region)
    process.send?.({ result })
  } catch (e) {
    const error = ['LIMIT', 'FORMAT', 'SIZE', 'MODEL', 'REGION'].includes(e?.message) ? e.message : 'ENGINE'
    process.send?.({ error })
  }
})
