import path from 'node:path';
import express from 'express';
import { serverConfig } from './config';
import { createApp } from './app';
import { startAttemptSweeper } from './examEngine';

async function startServer() {
  const app = createApp();

  if (serverConfig.nodeEnv !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      configFile: path.resolve(process.cwd(), 'vite.config.ts'),
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const webDist = path.resolve(process.cwd(), 'dist', 'web');
    app.use(express.static(webDist));
    app.use((_req, res) => {
      res.sendFile(path.join(webDist, 'index.html'));
    });
  }

  startAttemptSweeper(5000);

  app.listen(serverConfig.port, serverConfig.host, () => {
    console.log(`Loom Academia listening on http://${serverConfig.host}:${serverConfig.port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Loom Academia server:', err);
  process.exit(1);
});
