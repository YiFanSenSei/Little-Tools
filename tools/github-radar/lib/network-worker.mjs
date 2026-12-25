import { fetchText, networkError } from './network.mjs';

let input = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) input += chunk;
try {
  const { url, headers, timeout } = JSON.parse(input);
  const text = await fetchText(url, headers, timeout);
  process.stdout.write(JSON.stringify({ text }));
} catch (error) {
  const { status, code, retryAt } = networkError(error, 'GitHub');
  process.stdout.write(JSON.stringify({ error: { status, code, retryAt } }));
}
