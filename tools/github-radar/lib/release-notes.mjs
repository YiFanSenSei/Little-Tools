import { plain } from './trending.mjs';
export const clean = raw =>
  plain(String(raw || '').slice(0, 750))
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

export function summarizeRelease(body) {
  return [
    ...new Set(
      String(body || '')
        .slice(0, 9000)
        .split(/\r?\n/)
        .map(line =>
          clean(line)
            .replace(/^\s*[-*+#>\s]+/, '')
            .slice(0, 190)
        )
        .filter(
          line =>
            line.length >= 8 &&
            !/^(?:https?:|full changelog|new contributors|what.s changed|release notes|compare:)/i.test(line)
        )
    ),
  ].slice(0, 4);
}
