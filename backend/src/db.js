import { MongoClient } from 'mongodb';
import { existsSync } from 'node:fs';
import { mkdir, access, writeFile, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const envFile = path.join(projectRoot, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);
export const storageRoot = path.resolve(projectRoot, process.env.HANDWRITING_STORAGE_DIR || 'storage');
export const tables = ['handwriting_profiles', 'handwriting_samples', 'sample_preprocessing',
  'template_imports', 'character_samples', 'sample_metrics', 'generated_documents'];
const keys = { sample_preprocessing: 'sample_id', sample_metrics: 'sample_id' };
export const asset = relative => path.join(storageRoot, relative);

export async function connectStore({ uri = process.env.MONGODB_URI, dbName = process.env.MONGODB_DB || 'handwriting_studio' } = {}) {
  let managed, client;
  const endpoint=path.join(storageRoot,'.mongo-connection.json');
  if (!uri) {
    try {
      const existing=JSON.parse(await readFile(endpoint,'utf8'));
      process.kill(existing.pid,0);
      const candidate=new MongoClient(existing.uri,{serverSelectionTimeoutMS:1500,writeConcern:{w:1,j:true}});
      try { await candidate.connect(); client=candidate; }
      catch { await candidate.close(); }
    } catch { /* No running managed instance. */ }
  }
  if (!uri && !client) {
    await mkdir(path.join(storageRoot, 'mongo'), { recursive: true });
    process.env.MONGOMS_DOWNLOAD_DIR ||= path.join(projectRoot, '.cache', 'mongodb');
    const { MongoMemoryServer } = await import('mongodb-memory-server-core');
    managed = await MongoMemoryServer.create({
      binary: { version: process.env.MONGOMS_VERSION || '7.0.14' },
      instance: { dbPath: path.join(storageRoot, 'mongo'), ip: '127.0.0.1' }
    });
    uri = managed.getUri();
    await writeFile(endpoint,JSON.stringify({pid:process.pid,uri}));
  }
  client ||= new MongoClient(uri,{writeConcern:{w:1,j:true}});
  try { await client.connect(); } catch (e) { await managed?.stop(); throw e; }
  const db = client.db(dbName);
  const col = name => db.collection(name);
  async function next(name) {
    const doc = await col('counters').findOneAndUpdate({ _id: name }, { $inc: { value: 1 } },
      { upsert: true, returnDocument: 'after' });
    return doc.value;
  }
  async function insert(name, data) {
    const id = await next(name);
    const doc = { ...data, _id: id, created_at: data.created_at || new Date().toISOString() };
    await col(name).insertOne(doc);
    return doc;
  }
  async function save(relative, bytes) {
    const filename=asset(relative);
    await mkdir(path.dirname(filename),{recursive:true});
    await writeFile(filename,bytes);
    return relative;
  }
  async function remove(...names) {
    for (const name of names) if (name) await rm(asset(name),{force:true});
  }
  async function close() {
    await client.close();
    if(managed) {
      await managed.stop();
      try {
        const current=JSON.parse(await readFile(endpoint,'utf8'));
        if(current.pid===process.pid) await rm(endpoint,{force:true});
      } catch { /* The endpoint may already have been removed. */ }
    }
  }
  return { db, col, next, insert, save, remove, close };
}
export function expose(doc) {
  if (!doc) return null;
  const { _id, ...rest } = doc;
  return { ...rest, id: _id };
}
export async function migrateSqlite(store, filename = path.join(storageRoot, 'studio.sqlite3')) {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(filename, { readOnly: true });
  const report = {};
  try {
    const existing = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(x => x.name));
    for (const table of tables) {
      if (!existing.has(table)) continue;
      const records = db.prepare('SELECT * FROM ' + table).all();
      let inserted = 0, max = 0;
      for (const row of records) {
        const { [keys[table] || 'id']: id, ...fields } = row;
        max = Math.max(max, id);
        const result = await store.col(table).updateOne({ _id: id }, { $setOnInsert: fields }, { upsert: true });
        inserted += result.upsertedCount;
      }
      if (max) await store.col('counters').updateOne({ _id: table }, { $max: { value: max } }, { upsert: true });
      report[table] = { read: records.length, inserted };
    }
  } finally { db.close(); }
  return report;
}
export async function migrateIfPresent(store) {
  const filename = path.join(storageRoot, 'studio.sqlite3');
  try { await access(filename); } catch { return; }
  const marker = 'sqlite-import:' + filename;
  if (await store.col('migration_history').findOne({ _id: marker })) return;
  const report = await migrateSqlite(store, filename);
  await store.col('migration_history').insertOne({ _id: marker, completed_at: new Date().toISOString() });
  return report;
}
