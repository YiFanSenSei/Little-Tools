import { createHash } from 'node:crypto'

export function createCollector({ store, readImage, readRevision = () => null, onChange, onError, onSaved = () => {}, confirmOnce = async () => false }) {
  let seen = '', revision = null, suspended = false, busy = false, needsBaseline = false
  let onceUntil = 0, generation = 0
  const fingerprint = png => createHash('sha256').update(png).digest('hex')

  function baseline() {
    // A locked clipboard must never turn the pre-start image into a new capture.
    needsBaseline = true
    const next = readRevision()
    const request = ++generation
    function accept(image) {
      if (request !== generation) return
      seen = image.isEmpty() ? '' : fingerprint(image.toPNG())
      revision = next
      needsBaseline = false
    }
    const image = readImage()
    if (image?.then) return image.then(accept)
    accept(image)
  }

  function save(image, png) {
    const size = image.getSize()
    const scale = Math.min(320 / size.width, 200 / size.height, 1)
    const thumbnail = image.resize({
      width: Math.max(1, Math.round(size.width * scale)),
      height: Math.max(1, Math.round(size.height * scale))
    }).toDataURL()
    return store.add(png, thumbnail, size)
  }

  return {
    baseline,
    cancelOnce() { generation++; onceUntil = 0 },
    async armOnce() {
      generation++
      onceUntil = 0
      if (store.settings.enabled && !store.settings.pausedUntil) return
      const request = generation + 1
      await baseline()
      if (generation === request) onceUntil = Date.now() + 30000
    },
    setSuspended(value) { suspended = value },
    ownCopy(image) { seen = fingerprint(image.toPNG()) },
    async importCurrent() {
      const image = await readImage()
      if (image.isEmpty()) throw new Error('当前剪贴板没有图片，请先截图。')
      const png = image.toPNG()
      seen = fingerprint(png)
      const result = await save(image, png)
      onSaved(result)
      onChange()
      return result
    },
    async poll() {
      const single = !store.settings.enabled || !!store.settings.pausedUntil
      if ((single && (!onceUntil || Date.now() > onceUntil)) || suspended || busy) return
      busy = true
      try {
        if (needsBaseline) return await baseline()
        const next = readRevision()
        if (next !== null && next === revision) return
        const revisionGeneration = generation
        const result = readImage()
        const image = result?.then ? await result : result
        if (revisionGeneration !== generation || suspended || (single && Date.now() > onceUntil) ||
            single !== (!store.settings.enabled || !!store.settings.pausedUntil)) return
        if (image.isEmpty()) {
          seen = ''
          revision = next
          return
        }
        const png = image.toPNG()
        const current = fingerprint(png)
        revision = next
        if (current === seen) return
        seen = current
        if (single) {
          onceUntil = 0
          const request = generation
          if (!await confirmOnce() || generation !== request) return
        }
        let record
        try {
          record = await save(image, png)
        } catch (error) {
          if (single) { onError(error); onChange(); return }
          try {
            await store.configure({ enabled: false })
          } catch {
            // If the disk is full, even the setting may not be writable.
            // Keep monitoring paused in memory for the remainder of this run.
            store.settings.enabled = false
          }
          onError(error)
          onChange()
          return
        }
        onSaved(record)
        onChange()
      } catch (error) {
        onError(error)
      } finally {
        busy = false
      }
    }
  }
}
