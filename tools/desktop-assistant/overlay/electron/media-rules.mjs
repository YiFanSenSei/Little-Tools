import { mediaKind } from './tool-routing.mjs'
export const exportTypes = {
  image: ['png', 'jpg', 'webp', 'bmp'],
  audio: ['mp3', 'wav', 'flac', 'ogg', 'm4a'],
  video: ['mp4', 'webm', 'gif', 'mp3', 'wav', 'flac', 'ogg', 'm4a', 'png', 'jpg', 'webp'],
}
export const inputLimit = 180 * 1024 * 1024
export const outputLimit = 240 * 1024 * 1024
export function mediaArgs(name, format, quality = 'normal') {
  const kind = mediaKind(name)
  if (!kind || !exportTypes[kind].includes(format)) throw Error('请检查输入和输出类型。')
  const high = quality === 'high'
  const image = mediaKind('result.' + format) === 'image' && format !== 'gif'
  const steps = {
    mp3: ['-vn', '-c:a', 'libmp3lame', '-b:a', high ? '256k' : '160k'],
    wav: ['-vn', '-c:a', 'pcm_s16le'],
    flac: ['-vn', '-c:a', 'flac'],
    ogg: ['-vn', '-c:a', 'libvorbis', '-q:a', high ? '7' : '4'],
    m4a: ['-vn', '-c:a', 'aac', '-b:a', high ? '256k' : '160k'],
    mp4: [
      '-vf',
      'pad=ceil(iw/2)*2:ceil(ih/2)*2',
      '-pix_fmt',
      'yuv420p',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      high ? '18' : '24',
      '-c:a',
      'aac',
      '-movflags',
      '+faststart',
    ],
    webm: [
      '-c:v',
      'libvpx',
      '-pix_fmt',
      'yuv420p',
      '-deadline',
      'realtime',
      '-cpu-used',
      '5',
      '-b:v',
      high ? '3500k' : '1700k',
      '-crf',
      high ? '10' : '20',
      '-c:a',
      'libopus',
    ],
    gif: ['-t', '12', '-an', '-vf', "fps=12,scale='min(640,iw)':-1:flags=lanczos"],
    png: ['-c:v', 'png'],
    bmp: ['-c:v', 'bmp'],
    jpg: ['-c:v', 'mjpeg', '-q:v', high ? '2' : '5'],
    webp: ['-c:v', 'libwebp', '-quality', high ? '94' : '82'],
  }
  const source = 'input.' + name.split('.').pop().toLowerCase()
  const output = 'output.' + format
  return {
    source,
    output,
    args: [
      '-hide_banner',
      '-loglevel',
      'error',
      '-protocol_whitelist',
      'file,pipe',
      '-i',
      source,
      '-map_metadata',
      '-1',
      '-sn',
      '-dn',
      ...(image ? ['-frames:v', '1', '-an'] : []),
      ...steps[format],
      '-threads',
      '1',
      '-fs',
      String(outputLimit),
      output,
    ],
  }
}
export function detectOutput(data, format) {
  if (!(data instanceof Uint8Array) || data.byteLength < 12 || data.byteLength > outputLimit) return false
  const head = String.fromCharCode(...data.slice(0, 12))
  const starts = value => head.startsWith(value)
  return (
    {
      png: starts('\x89PNG\r\n\x1a\n'),
      jpg: starts('\xff\xd8\xff'),
      webp: starts('RIFF') && head.endsWith('WEBP'),
      bmp: starts('BM'),
      wav: starts('RIFF') && head.endsWith('WAVE'),
      flac: starts('fLaC'),
      mp3: starts('ID3') || (data[0] === 255 && (data[1] & 224) === 224),
      ogg: starts('OggS'),
      gif: starts('GIF8'),
      mp4: head.slice(4, 8) === 'ftyp',
      m4a: head.slice(4, 8) === 'ftyp',
      webm: starts('\x1aE\xdf\xa3'),
    }[format] === true
  )
}
