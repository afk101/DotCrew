import {mkdirSync, unlinkSync} from "node:fs";
import {dirname} from "node:path";
import {cacheFile, githubHost} from "./config.mjs";

// 一个登录账号在每个仓库只保留一份成功快照。旧版 Node 没有 SQLite 时仍能全量查询。
function openDatabase(DatabaseSync) {
    mkdirSync(dirname(cacheFile), {recursive:true, mode:0o700});
    const db = new DatabaseSync(cacheFile);
    try {
        db.exec(`PRAGMA busy_timeout=1500;
            CREATE TABLE IF NOT EXISTS snapshots (
              host TEXT, login TEXT, repo TEXT, synced INTEGER, reconciled INTEGER, data TEXT,
              PRIMARY KEY(host, login, repo)
            )`);
        return db;
    } catch (error) {
        db.close();
        throw error;
    }
}

function connect() {
    const DatabaseSync = process.getBuiltinModule?.("node:sqlite")?.DatabaseSync;
    if (!DatabaseSync) return;
    try {
        return openDatabase(DatabaseSync);
    } catch (error) {
        // 仅重建 SQLite 明确判定为损坏或非数据库的缓存。锁竞争、权限问题不能删库。
        if (![11,26].includes(error.errcode)) throw error;
        unlinkSync(cacheFile);
        return openDatabase(DatabaseSync);
    }
}

// 连接只在本地读写期间打开，不跨 GitHub 请求持锁。
function useDatabase(action) {
    let db;
    try {
        db = connect();
        if (db) return action(db);
    } catch (error) {
        console.error("派单缓存不可用", error.code ?? error.name);
    } finally {
        db?.close();
    }
}

export function readCache(login, repo) {
    return useDatabase(db => {
        const row = db.prepare("SELECT * FROM snapshots WHERE host=? AND login=? AND repo=?")
            .get(githubHost,login,repo);
        if (!row) return;
        const {controls, jobs, stops} = JSON.parse(row.data);
        if (![controls,jobs,stops].every(Array.isArray)) return;
        return {synced:row.synced, reconciled:row.reconciled,
            controls:new Map(controls), jobs:new Map(jobs), stops:new Map(stops)};
    });
}

export function saveCache(login, repo, history, synced, reconciled) {
    // 整份与进度一起原子替换。并发的旧查询不能覆盖后来启动的查询。
    const {controls,jobs,stops} = history;
    useDatabase(db => db.prepare(`
        INSERT INTO snapshots VALUES(?,?,?,?,?,?)
        ON CONFLICT(host,login,repo) DO UPDATE SET
          synced=excluded.synced, reconciled=excluded.reconciled, data=excluded.data
        WHERE excluded.synced > snapshots.synced`).run(githubHost,login,repo,synced,reconciled,
            JSON.stringify({controls:[...controls], jobs:[...jobs], stops:[...stops]})));
}
