import test from "node:test";
import assert from "node:assert/strict";
import {linkKey} from "../../scripts/dot-approval-web/config.js";

async function commandPage(action, value, linked=true) {
    const calls=[];
    globalThis.location={search:"?request-id",hash:"#ensure"};
    globalThis.window={close:()=>calls.push("close")};
    globalThis.document={querySelector:()=>({})};
    globalThis.chrome={
        storage:{local:{get:async()=>({[linkKey]:{token:"A"}})}},
        runtime:{
            getManifest:()=>({version:"0.4.2"}),
            sendNativeMessage:async (_,request)=>{
                assert.equal(request.token,"A");
                assert.equal(request.command,"request-id");
                calls.push(request.result??"claim");
                if(!linked)throw Error("unlinked");
                return {action,value};
            },
            sendMessage:async message=>{calls.push(message.logEvent??"worker");return "checked";},
            reload:()=>calls.push("reload")
        }
    };
    await import(`../../scripts/dot-approval-web/command.js?${action}-${value}-${linked}`);
    return calls;
}

test("旧版命令页先确认领取再重载，不依赖旧后台支持新命令",async()=>{
    assert.deepEqual(await commandPage("ensure","0.5.1"),["claim","reloading","reload","close"]);
    assert.deepEqual(await commandPage("ensure","0.4.2"),["claim","worker","checked","close"]);
    assert.deepEqual(await commandPage("ensure",""),["claim","worker","checked","close"]);
    assert.deepEqual(await commandPage("rules","0.5.1"),["claim","worker","checked","close"]);
    assert.deepEqual(await commandPage("ensure","0.5.1",false),["claim","commandFailed","close"]);
});
