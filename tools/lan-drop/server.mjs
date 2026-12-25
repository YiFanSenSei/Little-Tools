import { serve } from '../../shared/server.mjs';
import { initialize } from './lib/main.mjs';
await serve(import.meta.url, initialize);
