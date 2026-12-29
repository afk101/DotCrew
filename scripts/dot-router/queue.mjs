import {DatabaseSync} from "node:sqlite";
import {databaseTimeoutMs, defaultCapacity} from "./config.mjs";

// 只负责本机排队。调用方按优先级传入可用的 Dot，暂停接单不影响已分配的任务。
export class DispatchQueue {
    constructor(path) {
        this.db = new DatabaseSync(path, {timeout: databaseTimeoutMs});
        this.db.exec(`CREATE TABLE IF NOT EXISTS jobs (
            seq INTEGER PRIMARY KEY,
            id TEXT UNIQUE NOT NULL,
            home TEXT NOT NULL,
            thread TEXT NOT NULL,
            body TEXT NOT NULL,
            dot TEXT,
            state TEXT NOT NULL DEFAULT 'waiting',
            receipt TEXT,
            exit_status TEXT
        )`);
    }

    enqueue({id, home, thread, body}) {
        this.db.prepare(`INSERT INTO jobs (id, home, thread, body)
            VALUES (?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`).run(id, home, thread, body);
        const saved = this.get(id);
        if (saved.home !== home || saved.thread !== thread || saved.body !== body) {
            throw new Error("派单 ID 已用于不同的任务或回执地址");
        }
        return saved;
    }

    get(id) {
        return this.db.prepare("SELECT * FROM jobs WHERE id = ?").get(id);
    }

    reserveNext(routes) {
        // 同一个写事务内检查容量和占位。网络请求留给事务提交后的调用方。
        this.db.exec("BEGIN IMMEDIATE");
        try {
            const count = this.db.prepare(`SELECT count(*) AS used FROM jobs
                WHERE dot = ? AND state IN ('reserved', 'running')`);
            const route = routes.find(({dot, capacity = defaultCapacity}) => count.get(dot).used < capacity);
            const job = route && this.db.prepare(`UPDATE jobs SET dot = ?, state = 'reserved'
                WHERE seq = (SELECT min(seq) FROM jobs WHERE state = 'waiting')
                RETURNING *`).get(route.dot);
            this.db.exec("COMMIT");
            return job;
        } catch (error) {
            this.db.exec("ROLLBACK");
            throw error;
        }
    }

    cancelWaiting(id) {
        return this.db.prepare(`UPDATE jobs SET state = 'cancelled'
            WHERE id = ? AND state = 'waiting'`).run(id).changes === 1;
    }

    claim(id, dot) {
        return this.db.prepare(`UPDATE jobs SET state = 'running'
            WHERE id = ? AND dot = ? AND state = 'reserved'`).run(id, dot).changes === 1;
    }

    // 执行结果可能先于退出确认到达，也可能由通知方稍后补交。
    recordReceipt(id, dot, receipt) {
        return this.db.prepare(`UPDATE jobs SET receipt = ?
            WHERE id = ? AND dot = ? AND state IN ('running', 'ended') AND receipt IS NULL`
        ).run(receipt, id, dot).changes === 1;
    }

    confirmExit(id, dot, status) {
        if (status !== "completed" && status !== "interrupted") return false;
        return this.db.prepare(`UPDATE jobs SET state = 'ended', exit_status = ?
            WHERE id = ? AND dot = ? AND state IN ('reserved', 'running')`
        ).run(status, id, dot).changes === 1;
    }

    close() {
        this.db.close();
    }
}
