import { createServer } from 'vite';

async function main() {
  const server = await createServer({ server: { port: Number(process.env.PORT ?? 3000) } });
  const close = () => server.close().catch(error => {
    console.error('[cossack dev] shutdown failed:', error);
    process.exitCode = 1;
  });
  // Open connections and timers keep the process alive after Ctrl-C, so exit here.
  let shutdown;
  const stop = () => shutdown ??= (() => {
    setTimeout(() => process.exit(process.exitCode ?? 0), 5000).unref();
    return close().then(() => process.exit(process.exitCode ?? 0));
  })();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try { await server.listen(); }
  catch (error) { await close(); throw error; }
  console.log(`\n  Cossack (Node) dev server → http://localhost:${server.httpServer.address().port}\n`);
}

main().catch(error => {
  console.error('[cossack dev] failed to start:', error);
  process.exitCode = 1;
});
