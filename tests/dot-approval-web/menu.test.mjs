import {test} from "node:test";
import assert from "node:assert/strict";
import {syncMenu} from "../../scripts/dot-approval-web/menu.js";
import {linkKey, nativeHost, statusKey} from "../../scripts/dot-approval-web/config.js";

test("只发送检查结果，不发送网页内容，解除后停止通信", async () => {
    const sent = [];
    const local = {autoAnswer:false};
    const current = {kind:"login", checked:12, title:"私有消息"};
    globalThis.chrome = {
        storage:{
            local:{
                get:async key => typeof key === "string" ? local : {...key,...local},
                set:async data => Object.assign(local, data),
                remove:async key => delete local[key]
            },
            session:{get:async () => ({[statusKey]:current})}
        },
        runtime:{sendNativeMessage:async (host, report) => {
            assert.equal(host, nativeHost);
            sent.push(report);
            return sent.length === 1 ? {name:"开发", profile:"工作"} : {removed:"true"};
        }}
    };
    await syncMenu();
    assert.equal(sent.length, 0);
    await syncMenu("A");
    assert.deepEqual(sent[0], {token:"A", kind:"login", checked:12, autoAllow:true, autoAnswer:false});
    assert.equal(local[linkKey].name, "开发");
    Object.assign(current, {kind:"ready",approvals:2,questions:1,attention:true});
    await syncMenu();
    assert.deepEqual(sent[1], {token:"A",kind:"ready",checked:12,autoAllow:true,autoAnswer:false,
        approvals:2,questions:1,attention:true});
    await syncMenu();
    assert.equal(sent.length, 2);
    assert.equal(local[linkKey], undefined);
    assert.equal(local.autoAnswer, false);
});
