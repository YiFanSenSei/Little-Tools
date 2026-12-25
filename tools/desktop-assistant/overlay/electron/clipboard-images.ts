import { clipboard, ClipboardItem, nativeImage, type NativeImage } from 'electron'

export async function readClipboardImage(): Promise<NativeImage> {
  for (const item of await clipboard.read()) {
    const type = ['image/png','image/jpeg','image/webp','image/bmp'].find(name=>item.types.includes(name))
    if (!type) continue
    const data = await item.getType(type)
    if (!('arrayBuffer' in data) || data.size > 96 * 1024 ** 2) throw new Error('剪贴板图片过大，请裁剪后重试。')
    const image = nativeImage.createFromBuffer(Buffer.from(await data.arrayBuffer()))
    if (image.isEmpty()) throw new Error('剪贴板图片暂时无法读取。')
    return image
  }
  return nativeImage.createEmpty()
}

export async function writeClipboardImage(image:NativeImage) {
  const data = new Blob([new Uint8Array(image.toPNG())],{type:'image/png'})
  await clipboard.write([new ClipboardItem({'image/png':data})])
}
