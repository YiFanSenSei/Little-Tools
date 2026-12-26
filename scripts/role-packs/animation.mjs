// Render the production sprite timeline into a GIF on CI without Electron or a display.
import gifenc from 'gifenc';
import { PNG } from 'pngjs';
import { drawCel } from '../../tools/desktop-assistant/overlay/src/components/portrait-motion.mjs';

const { GIFEncoder, quantize, applyPalette } = gifenc;
export const decode = bytes => PNG.sync.read(bytes);
export function gif(width, height, transparent = true) {
  const encoder = GIFEncoder();
  return {
    frame(data, delay) {
      if (data.length !== width * height * 4) throw Error('Unexpected frame dimensions');
      const palette = quantize(data, transparent ? 255 : 256, { format: 'rgb565' });
      const indices = applyPalette(data, palette, 'rgb565');
      const transparentIndex = transparent ? palette.push([0, 0, 0]) - 1 : 0;
      if (transparent) {
        for (let i = 0; i < indices.length; i++) if (data[i * 4 + 3] < 115) indices[i] = transparentIndex;
      }
      encoder.writeFrame(indices, width, height, {
        delay,
        palette,
        transparent,
        transparentIndex,
        dispose: transparent ? 2 : 1,
      });
    },
    finish() {
      encoder.finish();
      return Buffer.from(encoder.bytes());
    },
  };
}

// Area sampling for a smaller output canvas. Alpha is premultiplied while filtering.
export function render(image, width, height, rect = [0, 0, image.width, image.height, 0, 0, width, height]) {
  const pixels = new Uint8Array(width * height * 4);
  const [sx, sy, sw, sh, dx, dy, dw, dh] = rect;
  const scaleX = sw / dw,
    scaleY = sh / dh;
  const area = scaleX * scaleY;
  for (let y = Math.max(0, dy); y < Math.min(height, dy + dh); y++) {
    const top = sy + (y - dy) * scaleY,
      bottom = top + scaleY;
    for (let x = Math.max(0, dx); x < Math.min(width, dx + dw); x++) {
      const left = sx + (x - dx) * scaleX,
        right = left + scaleX;
      let r = 0,
        g = 0,
        b = 0,
        a = 0;
      for (let row = Math.floor(top); row < Math.min(sy + sh, bottom); row++) {
        const wy = Math.min(bottom, row + 1) - Math.max(row, top);
        for (let col = Math.floor(left); col < Math.min(sx + sw, right); col++) {
          const index = 4 * (row * image.width + col);
          const w = wy * (Math.min(right, col + 1) - Math.max(col, left)) * image.data[index + 3];
          a += w;
          r += image.data[index] * w;
          g += image.data[index + 1] * w;
          b += image.data[index + 2] * w;
        }
      }
      if (a > 0) {
        const i = 4 * (y * width + x);
        pixels[i] = Math.round(r / a);
        pixels[i + 1] = Math.round(g / a);
        pixels[i + 2] = Math.round(b / a);
        pixels[i + 3] = Math.round(a / area);
      }
    }
  }
  return pixels;
}

export function sprite(id, sheets, size) {
  const cache = new Map();
  const ctx = {
    canvas: { width: size, height: size },
    clearRect() {},
    drawImage(image, ...rect) {
      this.pixels = render(image, size, size, rect);
    },
  };
  return frame => {
    if (!cache.has(frame)) {
      drawCel(ctx, sheets[Math.floor(frame / 12)], id, frame);
      cache.set(frame, ctx.pixels);
    }
    return cache.get(frame);
  };
}
