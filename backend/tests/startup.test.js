import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import net from 'net';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { startTestReplicaSet } from './helpers/replicaSetHarness.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.resolve(__dirname, '..');

const getFreePort = () =>
  new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });

const runServerExpectFailure = (envOverrides) =>
  new Promise((resolve) => {
    const emptyCwd = fs.mkdtempSync(path.join(os.tmpdir(), 'fadila-empty-cwd-'));
    const child = spawn(process.execPath, [path.join(backendDir, 'server.js')], {
      cwd: emptyCwd,
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        ...envOverrides
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });

    let stderr = '';
    let stdout = '';
    child.stdout.on('data', (d) => {
      stdout += d.toString();
    });
    child.stderr.on('data', (d) => {
      stderr += d.toString();
    });

    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      fs.rmSync(emptyCwd, { recursive: true, force: true });
      resolve({ code: -1, stdout, stderr });
    }, 8000);

    child.on('exit', (code) => {
      clearTimeout(timer);
      fs.rmSync(emptyCwd, { recursive: true, force: true });
      resolve({ code, stdout, stderr });
    });
  });

test('server.js refuses to start when JWT_SECRET is missing or weak in production', async () => {
  const missing = await runServerExpectFailure({
    NODE_ENV: 'development',
    JWT_SECRET: ''
  });
  assert.notEqual(missing.code, 0);
  assert.match(missing.stderr, /JWT_SECRET/i);

  const weakProd = await runServerExpectFailure({
    NODE_ENV: 'production',
    JWT_SECRET: 'short-or-weak-secret'
  });
  assert.notEqual(weakProd.code, 0);
  assert.match(weakProd.stderr, /32 characters/i);
});

test('server.js starts cleanly with valid config, seeds CEO without logging password, and serves /health', async () => {
  const replicaSet = await startTestReplicaSet();
  const port = await getFreePort();
  const emptyCwd = fs.mkdtempSync(path.join(os.tmpdir(), 'fadila-start-cwd-'));
  const secretPass = 'VeryStrong!StartupPass2026';

  const child = spawn(process.execPath, [path.join(backendDir, 'server.js')], {
    cwd: emptyCwd,
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      PORT: String(port),
      NODE_ENV: 'production',
      MONGODB_URI: replicaSet.uri,
      JWT_SECRET: 'startup-test-jwt-secret-key-at-least-32-chars!!',
      DEFAULT_CEO_EMAIL: 'startup-ceo@fadila.test',
      DEFAULT_CEO_PASSWORD: secretPass
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let logs = '';
  child.stdout.on('data', (d) => {
    logs += d.toString();
  });
  child.stderr.on('data', (d) => {
    logs += d.toString();
  });

  try {
    let healthy = false;
    for (let i = 0; i < 30; i++) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/health`);
        if (res.status === 200) {
          const data = await res.json();
          assert.equal(data.status, 'healthy');
          healthy = true;
          break;
        }
      } catch {
        await new Promise((r) => setTimeout(r, 250));
      }
    }

    assert.equal(healthy, true, `server.js did not become healthy. Logs:\n${logs}`);

    const rootRes = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(rootRes.status, 200);
    const rootJson = await rootRes.json();
    assert.equal(rootJson.status, 'Running');

    // Verify plaintext CEO password and JWT_SECRET are never printed to stdout/stderr
    assert.equal(logs.includes(secretPass), false, 'Plaintext CEO password was logged!');
    assert.equal(logs.includes('startup-test-jwt-secret'), false, 'JWT_SECRET was logged!');
    assert.match(logs, /Initial CEO account created for startup-ceo@fadila\.test/);
  } finally {
    child.kill('SIGTERM');
    await new Promise((resolve) => {
      child.once('exit', resolve);
      setTimeout(() => {
        if (child.exitCode === null) child.kill('SIGKILL');
        resolve();
      }, 3000);
    });
    fs.rmSync(emptyCwd, { recursive: true, force: true });
    await replicaSet.stop();
  }
});
