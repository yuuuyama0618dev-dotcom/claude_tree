import { serve } from '@hono/node-server';
import { app } from './app.ts';

const PORT = Number(process.env.PORT ?? 8787);

serve({ fetch: app.fetch, port: PORT, hostname: '127.0.0.1' }, (info) => {
  console.log(`claude-tree server: http://127.0.0.1:${info.port}/api`);
});
