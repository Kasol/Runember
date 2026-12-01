import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test, { type TestContext } from 'node:test';
import { startDaemon, stopDaemon } from '../../cli/src/launcher.js';
import { loadConfig } from '../src/config.js';

async function fixture(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'runember-launcher-'));
  mkdirSync(join(directory, 'web'));
  writeFileSync(join(directory, 'web', 'index.html'), '<title>Fixture</title>');
  const reserve = net.createServer();
  await new Promise<void>(resolve => reserve.listen(0, '127.0.0.1', resolve));
  const port = (reserve.address() as net.AddressInfo).port;
  await new Promise<void>((resolve, reject) => reserve.close(error => error ? reject(error) : resolve()));
  const cfg = loadConfig({ configPath: join(directory, 'config.json'), dataDir: join(directory, 'state'), logDir: join(directory, 'logs'), port });
  cfg.server.host = '127.0.0.1';
  const prior = process.env.AGENTDESK_APP_DIR;
  process.env.AGENTDESK_APP_DIR = directory;
  t.after(() => {
    // Only the daemon recorded in this disposable test directory is ours.
    try { process.kill(JSON.parse(readFileSync(join(cfg.dataDir, 'daemon.lock'), 'utf8')).pid); } catch {}
    if (prior === undefined) delete process.env.AGENTDESK_APP_DIR;
    else process.env.AGENTDESK_APP_DIR = prior;
  });
  return { directory, cfg };
}

test('reopening while the daemon is starting waits for the same process instead of launching a duplicate', { timeout: 10_000 }, async t => {
  const { directory, cfg } = await fixture(t);
  const launches = join(directory, 'launches');
  const lockPath = join(cfg.dataDir, 'daemon.lock');
  writeFileSync(join(directory, 'daemon.mjs'), `
    import { mkdirSync, writeFileSync, appendFileSync, unlinkSync } from 'node:fs';
    import http from 'node:http';
    import { randomUUID } from 'node:crypto';
    mkdirSync(${JSON.stringify(cfg.dataDir)}, {recursive:true});
    appendFileSync(${JSON.stringify(launches)}, 'launch\\n');
    const instanceId=randomUUID();
    writeFileSync(${JSON.stringify(lockPath)}, JSON.stringify({pid:process.pid,instanceId,key:instanceId}));
    process.on('exit',()=>{try{unlinkSync(${JSON.stringify(lockPath)})}catch{}});
    const server=http.createServer((req,res)=>{
      if(req.url==='/api/shutdown'){res.writeHead(202);res.end();server.close(()=>process.exit(0));server.closeAllConnections();return;}
      res.setHeader('content-type','application/json');res.end(JSON.stringify({instanceId}));
    });
    setTimeout(()=>server.listen(${cfg.server.port},'127.0.0.1'),1000);
  `);
  const first = startDaemon(cfg, false);
  // Observe the lock while the daemon is deliberately not listening yet.
  for (let i = 0; i < 100 && !existsSync(lockPath); i++) await delay(20);
  assert.ok(existsSync(lockPath));
  await Promise.all([first, startDaemon(cfg, false)]);
  assert.equal(readFileSync(launches, 'utf8'), 'launch\n');
  await stopDaemon(cfg, '');
  for (let i = 0; i < 100 && existsSync(lockPath); i++) await delay(20);
  assert.equal(existsSync(lockPath), false);
});

test('an explicit daemon exit is reported instead of waiting indefinitely', { timeout: 10_000 }, async t => {
  const { directory, cfg } = await fixture(t);
  writeFileSync(join(directory, 'daemon.mjs'), 'process.exit(7);');
  await assert.rejects(startDaemon(cfg, false), /后台进程已退出（退出码 7）/);
});
