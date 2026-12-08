import fs from 'fs';
import os from 'os';
import path from 'path';
import net from 'net';
import { spawn } from 'child_process';
import mongoose from 'mongoose';

const findMongodBinary = () => {
  if (process.env.MONGOD_PATH && fs.existsSync(process.env.MONGOD_PATH)) {
    return process.env.MONGOD_PATH;
  }

  const windowsRoots = ['C:\\Program Files\\MongoDB\\Server', 'C:\\mongodb'];
  for (const root of windowsRoots) {
    if (fs.existsSync(root)) {
      const entries = fs.readdirSync(root, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory()) {
          const candidate = path.join(root, entry.name, 'bin', 'mongod.exe');
          if (fs.existsSync(candidate)) return candidate;
        }
      }
      const direct = path.join(root, 'bin', 'mongod.exe');
      if (fs.existsSync(direct)) return direct;
    }
  }

  return 'mongod';
};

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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const startTestReplicaSet = async () => {
  if (process.env.TEST_MONGO_URI) {
    return {
      uri: process.env.TEST_MONGO_URI,
      stop: async () => {}
    };
  }

  const mongodBin = findMongodBinary();
  const port = await getFreePort();
  const dbPath = fs.mkdtempSync(path.join(os.tmpdir(), 'fadila-rs-test-'));

  const child = spawn(
    mongodBin,
    [
      '--replSet',
      'rs0',
      '--port',
      String(port),
      '--dbpath',
      dbPath,
      '--bind_ip',
      '127.0.0.1',
      '--oplogSize',
      '50'
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  let startupOutput = '';
  child.stdout.on('data', (d) => {
    startupOutput += d.toString();
  });
  child.stderr.on('data', (d) => {
    startupOutput += d.toString();
  });

  // Wait for mongod socket to accept connections
  const directUri = `mongodb://127.0.0.1:${port}/admin`;
  let connected = false;
  for (let i = 0; i < 40; i++) {
    if (child.exitCode !== null) {
      throw new Error(`mongod exited early (${child.exitCode}): ${startupOutput}`);
    }
    try {
      const conn = await mongoose.createConnection(directUri, {
        directConnection: true,
        serverSelectionTimeoutMS: 1000
      }).asPromise();

      const admin = conn.db.admin();
      try {
        await admin.command({
          replSetInitiate: {
            _id: 'rs0',
            members: [{ _id: 0, host: `127.0.0.1:${port}` }]
          }
        });
      } catch (err) {
        if (!String(err.message).includes('already initialized')) {
          throw err;
        }
      }

      // Wait for primary election
      for (let j = 0; j < 30; j++) {
        const hello = await admin.command({ hello: 1 });
        if (hello.isWritablePrimary) {
          connected = true;
          break;
        }
        await sleep(200);
      }

      await conn.close();
      if (connected) break;
    } catch {
      await sleep(250);
    }
  }

  if (!connected) {
    child.kill('SIGTERM');
    fs.rmSync(dbPath, { recursive: true, force: true });
    throw new Error(`Failed to initialize test MongoDB replica set on port ${port}: ${startupOutput}`);
  }

  const uri = `mongodb://127.0.0.1:${port}/fadila_sales_test?replicaSet=rs0`;

  return {
    uri,
    stop: async () => {
      try {
        if (mongoose.connection.readyState !== 0) {
          await mongoose.disconnect();
        }
      } catch {
        // ignore
      }
      if (child.exitCode === null) {
        child.kill('SIGTERM');
        await new Promise((resolve) => {
          child.once('exit', resolve);
          setTimeout(() => {
            if (child.exitCode === null) child.kill('SIGKILL');
            resolve();
          }, 3000);
        });
      }
      fs.rmSync(dbPath, { recursive: true, force: true });
    }
  };
};
