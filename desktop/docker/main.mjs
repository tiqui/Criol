// Ponto de entrada do contêiner: lê as variáveis de ambiente e liga o servidor do Criol.
import { createCriolServer, optionsFromEnv } from './server.mjs';

const options = optionsFromEnv();
const app = await createCriolServer(options);
const port = await app.listen();
const info = await app.describe();
console.log(`Criol na porta ${port}.`);
console.log(`Contas em ${options.dataDir}: ${info.accounts}.`);
console.log(`Pasta de músicas: ${info.music}.`);

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => void app.close().then(() => process.exit(0)));
