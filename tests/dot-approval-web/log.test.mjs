import {test} from "node:test";
import assert from "node:assert/strict";
import {logKey, logLimit} from "../../scripts/dot-approval-web/config.js";
import {record} from "../../scripts/dot-approval-web/log.js";

test("按本机日期清理，保留最新记录，不记录任意消息或令牌", async () => {
    const storage = {[logKey]: {day:"yesterday", lines:["旧记录"]}};
    const alarms = {};
    globalThis.chrome = {
        storage:{local:{
            get:async () => structuredClone(storage),
            set:async value => Object.assign(storage, value),
            remove:async key => delete storage[key]
        }},
        alarms:{
            get:async name => alarms[name],
            create:async (name, {when}) => { alarms[name] = {scheduledTime:when}; }
        }
    };
    await record();
    assert.equal(storage[logKey], undefined);
    await Promise.all([record("denied"),record("connected"),record("token=secret")]);
    const {day,lines} = storage[logKey];
    assert.equal(day, new Date().toDateString());
    assert.equal(lines.length, 2);
    assert.match(lines[0], /已连接菜单栏/);
    assert.match(lines[1], /未允许/);
    assert.equal(alarms[logKey].scheduledTime, new Date().setHours(24,0,0,0));
    for (let i=0;i<logLimit;i++) await record(i%2 ? "ready" : "pending");
    assert.equal(storage[logKey].lines.length, logLimit);
    assert.ok(storage[logKey].lines.every(line => /主对话可读|有待处理的卡片/.test(line)));
    storage[logKey].day = "yesterday";
    await record("login");
    assert.equal(storage[logKey].lines.length, 1);
    assert.match(storage[logKey].lines[0], /需要登录/);
    chrome.storage.local.set = async () => { throw Error("unavailable"); };
    await record("syncFailed");
});
