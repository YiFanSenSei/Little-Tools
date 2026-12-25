import { sampleMonitor } from './metrics.mjs';
import { problem } from '../../../shared/local.mjs';
export function initialize() {
  const service = sampleMonitor();
  return {
    async call(op) {
      if (op === 'sample') return service.read();
      throw problem('未知请求。');
    },
    close: service.close,
  };
}
