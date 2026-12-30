import { createServer } from './app.ts';
import { loadConfig } from './config.ts';

const config = loadConfig(process.env);
const { server, close } = await createServer(config);

server.listen(config.port, () => console.log(`EZPoll is listening on port ${config.port}`));

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void close().then(() => process.exit(0)));
}
