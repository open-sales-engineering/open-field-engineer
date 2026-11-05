import { createServer } from 'node:http';
import { createApplication } from './app.js';
import { readConfig } from './config.js';

try {
  const application = await createApplication(readConfig());
  const server = createServer(application.app);
  server.headersTimeout = 15_000;
  server.requestTimeout = 30_000;
  server.on('error', () => { console.error('[OFE_SERVER] Could not bind the configured server address.'); process.exitCode = 1; });
  server.listen(application.config.OFE_PORT, application.config.OFE_HOST, () => {
    console.info(`Open Field Engineer server listening on port ${application.config.OFE_PORT}.`);
  });
  let stopping = false;
  async function stop() {
    if (stopping) return;
    stopping = true;
    server.close();
    server.closeIdleConnections();
    try{await application.close();}
    catch{console.error('[OFE_SERVER_DRAIN] Server shutdown could not drain cleanly. Inspect interrupted work before restarting; no automatic replay is authorized.');process.exitCode=1;}
    finally{server.closeAllConnections();}
  }
  process.once('SIGINT', () => { void stop(); });
  process.once('SIGTERM', () => { void stop(); });
} catch {
  console.error('[OFE_SERVER] Startup failed. Check server configuration, database migrations, runtime role and bootstrap credentials.');
  process.exitCode = 1;
}
