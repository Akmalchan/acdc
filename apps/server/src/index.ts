import { config } from 'dotenv';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { createApp, clientFromEnv } from './app';

// Resolve from this file so `npm start` works from either the root or workspace.
config({ path: fileURLToPath(new URL('../../../.env', import.meta.url)) });

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number(process.env.PORT ?? 8787);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be an integer from 1 to 65535');
  const client = clientFromEnv();
  const app = createApp({ client });
  app.listen(port, () => {
    console.log(JSON.stringify({
      message: 'AC/DC server listening', port, mode: client.mode,
      ...(client.mode === 'mock' ? { notice: 'Offline mock plans; token counts and costs are simulated.' } : {}),
    }));
  });
}

export { createApp } from './app';
