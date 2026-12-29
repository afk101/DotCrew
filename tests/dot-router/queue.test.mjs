import assert from "node:assert/strict";
import {once} from "node:events";
import {mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {fileURLToPath} from "node:url";
import {Worker} from "node:worker_threads";
import {DispatchQueue} from "../../scripts/dot-router/queue.mjs";

const routes = [{dot: "A"}, {dot: "B"}];
const task = id => ({id: String(id), home: "/home/primary", thread: "origin", body: `任务 ${id}`});

function database(t) {
    const dir = mkdtempSync(join(tmpdir(), "dot-queue-"));
    t.after(() => rmSync(dir, {recursive: true}));
    return join(dir, "queue.sqlite");
}

test("先派 A 再派 B，重启保留占位，回执与退出顺序互不影响", t => {
    const path = database(t);
    const initial = new DispatchQueue(path);
    for (let id = 1; id <= 14; id++) initial.enqueue(task(id));
    for (let id = 1; id <= 12; id++) {
        const job = initial.reserveNext(routes);
        assert.equal(job.id, String(id));
        assert.equal(job.dot, id <= 6 ? "A" : "B");
    }
    initial.close();

    const queue = new DispatchQueue(path);
    t.after(() => queue.close());
    assert.equal(queue.enqueue(task(7)).dot, "B");
    assert.throws(() => queue.enqueue({...task(7), thread: "different"}), /派单 ID/);
    assert.equal(queue.claim("7", "A"), false);
    assert.equal(queue.claim("7", "B"), true);
    assert.equal(queue.claim("7", "B"), false);
    assert.equal(queue.recordReceipt("7", "B", "阻塞"), true);
    assert.equal(queue.recordReceipt("7", "B", "另一个结果"), false);
    assert.equal(queue.confirmExit("7", "A", "completed"), false);
    assert.equal(queue.confirmExit("7", "B", "unknown"), false);
    assert.equal(queue.reserveNext(routes), undefined);

    assert.equal(queue.confirmExit("7", "B", "completed"), true);
    assert.equal(queue.confirmExit("7", "B", "completed"), false);
    const next = queue.reserveNext(routes);
    assert.equal(next.id, "13");
    assert.equal(next.dot, "B");
    assert.equal(next.home, task(13).home);
    assert.equal(next.thread, task(13).thread);
    assert.equal(queue.reserveNext(routes), undefined);
    assert.equal(queue.confirmExit("1", "A", "interrupted"), true);
    assert.equal(queue.reserveNext(routes).dot, "A");
    assert.equal(queue.recordReceipt("1", "A", "停止"), true);
    assert.equal(queue.get("7").receipt, "阻塞");
});

test("撤回等待中的任务，不动已经占位的任务", t => {
    const queue = new DispatchQueue(":memory:");
    t.after(() => queue.close());
    queue.enqueue(task(1));
    queue.enqueue(task(2));
    assert.equal(queue.reserveNext([]), undefined);
    assert.equal(queue.cancelWaiting("1"), true);
    assert.equal(queue.reserveNext(routes).id, "2");
    assert.equal(queue.cancelWaiting("2"), false);
    assert.equal(queue.reserveNext(routes), undefined);
});

test("多个独立连接争抢最后一个名额，只允许一次占位", async t => {
    const path = database(t);
    const queue = new DispatchQueue(path);
    t.after(() => queue.close());
    for (let id = 1; id <= 10; id++) queue.enqueue(task(id));
    for (let i = 0; i < 5; i++) queue.reserveNext(routes);
    const module = new URL("../../scripts/dot-router/queue.mjs", import.meta.url);
    const workers = Array.from({length: 5}, () => new Worker(`
        const {parentPort, workerData} = require('node:worker_threads');
        const {DispatchQueue} = require(workerData.module);
        const queue = new DispatchQueue(workerData.path);
        parentPort.once("message", () => {
            const job = queue.reserveNext([{dot: "A"}]);
            queue.close();
            parentPort.postMessage(job?.id);
        });
        parentPort.postMessage("ready");
    `, {eval: true, workerData: {path, module: fileURLToPath(module)}}));
    await Promise.all(workers.map(worker => once(worker, "message")));
    const results = workers.map(worker => once(worker, "message"));
    for (const worker of workers) worker.postMessage("go");
    assert.deepEqual((await Promise.all(results)).flat().filter(Boolean), ["6"]);
    assert.equal(queue.reserveNext(routes).dot, "B");
});
