import test from "node:test";
import assert from "node:assert/strict";
import {execFile, execFileSync} from "node:child_process";
import {cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {promisify} from "node:util";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";

const script = fileURLToPath(new URL("../../.agents/skills/call-dot-subagent/scripts/receipt.mjs", import.meta.url));

function fixture(t, status) {
    const home = mkdtempSync(join(tmpdir(),"dot-receipt-"));
    t.after(() => rmSync(home,{force:true,recursive:true}));
    const task = "ticket-1";
    const file = join(home,"receipt.txt");
    mkdirSync(join(home,".codex"));
    const dir = join(home,".config","call-dot-subagent");
    mkdirSync(join(dir,"steer"),{recursive:true});
    let executable = script;
    if (status) {
        const hostId="remote-ssh-codex-managed:fixture";
        const desktop = join(home,".codex",".codex-global-state.sqlite");
        const hosts = JSON.stringify([{hostId,hostname:"127.0.0.1"}]);
        execFileSync("/usr/bin/sqlite3",[desktop,`CREATE TABLE settings(key,value);
            INSERT INTO settings VALUES('codex-managed-remote-connections','${hosts}');`]);
        writeFileSync(join(dir,"dots.json"),JSON.stringify({strategy:"roundRobin",priority:["org/test"],
            dots:[{name:"Dot",repo:"org/test"}],receiptMode:"steer",receiptHostId:hostId}));
        writeFileSync(join(home,"pgrep"),'#!/bin/sh\nexit "${OFFLINE:-0}"\n',{mode:0o755});
        execFileSync(process.execPath,[join(dirname(script),"dot.mjs"),"route","1",
            "codex://threads/original?hostId="+encodeURIComponent(hostId)],{env:{HOME:home,PATH:home}});
        // 保留生产路由和锁，只在临时副本中用下方模拟服务替换 WebSocket 传输。
        cpSync(dirname(script),join(home,"scripts"),{recursive:true});
        executable = join(home,"scripts","receipt.mjs");
    }
    const storage = join(home,".codex","queue.json");
    const text = "任务：https://github.com/test/repo/pull/5#issuecomment-99\n已停止";
    writeFileSync(file,text);
    // 用独立进程模拟 App Server，匹配项在第二页才出现。
    writeFileSync(join(home,"codex"),`#!${process.execPath}
import fs from "node:fs";
import {createInterface} from "node:readline";
const file=process.env.CODEX_HOME+"/queue.json";
let entry=fs.existsSync(file)?JSON.parse(fs.readFileSync(file)):null;
const direct=process.argv[1].endsWith("ssh-rpc.mjs");
let status=${JSON.stringify(status)};
for await (const line of createInterface({input:process.stdin})) {
    const {method,id,params}=JSON.parse(line);
    if (!id) continue;
    if (params.threadId && params.threadId!=="original") {
        console.log(JSON.stringify({id,error:{code:404,message:"找不到原会话"}}));
        continue;
    }
    let result={};
    if (method==="initialize") {
        result={codexHome:process.env.CODEX_HOME};
    } else if (method==="thread/read") {
        result={thread:{status:{type:direct?status:"notLoaded"}}};
    } else if (method==="thread/resume") {
        if (!direct || status!=="notLoaded") throw new Error("不应恢复");
        status="idle";
        result={thread:{id:params.threadId}};
    } else if (method==="thread/turns/list") {
        result={data:[{id:"final",status:process.env.COMPLETED?"completed":"inProgress"}]};
    } else if (method==="turn/steer" || method==="turn/start") {
        fs.appendFileSync(file+".writes",JSON.stringify({method,params})+"\\n");
        if (process.env.REJECT) {
            console.log(JSON.stringify({id,error:{code:-32600,message:"回合已结束"}}));
            continue;
        }
        if (process.env.DISCONNECT) process.exit(0);
        entry={...params,read:true};
        fs.writeFileSync(file,JSON.stringify(entry));
        result=method==="turn/steer"?{turnId:"final"}:{turn:{id:"final"}};
    } else if (method==="thread/queue/add") {
        if (entry) throw new Error("重复入队");
        // 放大多个进程同时完成查重、尚未入队的时间窗口。
        await new Promise(resolve => setTimeout(resolve, 150));
        fs.appendFileSync(file+".writes",params.clientUserMessageId+"\\n");
        fs.writeFileSync(file,JSON.stringify(params));
    } else if (method==="thread/queue/list") {
        result=params.cursor?{data:entry&&!entry.read?[entry]:[]}:
            {data:[{id:"first",clientUserMessageId:"other",input:[]}],nextCursor:"next"};
    } else if (method==="thread/items/list") {
        if (process.env.QUEUE_ONLY) throw new Error("列队列时不应查询历史");
        const item={type:"userMessage",clientId:entry?.clientUserMessageId,content:entry?.input};
        result=params.cursor?{data:entry?.read?[{turnId:"final",item}]:[]}:
            {data:[{item:{type:"agentMessage",text:"已停止"}}],nextCursor:"next"};
    }
    console.log(JSON.stringify({id,result}));
}
`,{mode:0o755});
    if (status) cpSync(join(home,"codex"),join(home,"scripts","ssh-rpc.mjs"));
    return {task,file,storage,text,executable,options:{encoding:"utf8",env:{PATH:home,HOME:home}}};
}

test("直送只引导正在运行的回合，空闲时直接启动，历史可查且不入队", t => {
    for (const status of ["active","idle","notLoaded"]) {
        const {task,file,storage,text,options,executable:script}=fixture(t,status);
        if (status==="notLoaded") options.env.COMPLETED="1";
        const run=(...args)=>execFileSync(process.execPath,[script,"original",task,...args],options).trim();
        assert.equal(run(file),"delivered");
        assert.equal(run(file),"delivered");
        const params={threadId:"original",clientUserMessageId:task,input:[{type:"text",text}]};
        if (status==="active") params.expectedTurnId="final";
        assert.deepEqual(JSON.parse(readFileSync(storage+".writes","utf8")),{
            method:status==="active"?"turn/steer":"turn/start",params
        });
        assert.deepEqual(JSON.parse(run()),{threadId:"original",pending:[],
            history:[{turnId:"final",type:"userMessage",clientId:task,text}]});
    }
});

test("未加载且上轮未完成、回合已结束或连接中断均不入队，结果不明时禁止重发", t => {
    const send=({task,file,options,executable},env={})=>execFileSync(process.execPath,[executable,"original",task,file],
        {...options,stdio:"pipe",env:{...options.env,...env}});
    assert.throws(()=>send(fixture(t,"notLoaded")),/未加载/);
    const ctx=fixture(t,"active");
    assert.throws(()=>send(ctx,{OFFLINE:"1"}),/本机 SSH 未连接/);
    assert.throws(()=>send(ctx,{REJECT:"1"}),/回合已结束/);
    assert.throws(()=>send(ctx,{DISCONNECT:"1"}),/服务已退出/);
    assert.throws(()=>send(ctx),/待核实/);
    const writes=readFileSync(ctx.storage+".writes","utf8").trim().split("\n");
    assert.deepEqual(writes.map(line=>JSON.parse(line).method),["turn/steer","turn/steer"]);
});

test("Steer 下普通本地会话仍排队，切回 Queue 后 SSH 即使断开也能排队", t => {
    for (const local of [true,false]) {
        const {executable,task,file,options}=fixture(t,"active");
        const args=local?["dot.mjs","route","1","codex://threads/original?hostId=local"]:
            ["settings.mjs","receipt","queue"];
        execFileSync(process.execPath,[join(dirname(script),args[0]),...args.slice(1)],options);
        options.env.OFFLINE="1";
        assert.equal(execFileSync(process.execPath,[executable,"original",task,file],options).trim(),"queued");
    }
});

test("同一单的并发发送只入队一次，其他进程读到待消费消息", async t => {
    const {task,file,storage,options} = fixture(t);
    const send = () => promisify(execFile)(process.execPath,[script,"original",task,file],options);
    const results = await Promise.all(Array.from({length:6},send));
    assert.equal(readFileSync(storage+".writes","utf8"),task+"\n");
    assert.deepEqual(results.map(r => r.stdout.trim()).sort(),[...Array(5).fill("already_queued"),"queued"]);
});

test("回执先读完队列与历史，重启后按消息 ID 和原文去重", t => {
    const {task,file,storage,text,options} = fixture(t);
    const run = (...args) => execFileSync(process.execPath,[script,...args],{...options,stdio:"pipe"}).trim();
    const send = () => run("original",task,file);
    assert.throws(()=>run("wrong",task,file),/找不到原会话/);
    assert.deepEqual(JSON.parse(run("original",task)),{threadId:"original",pending:[],history:[]});
    assert.equal(send(),"queued");
    assert.equal(send(),"already_queued");
    const entry = JSON.parse(readFileSync(storage));
    assert.equal(entry.clientUserMessageId,task);
    assert.equal(entry.input[0].text,text);
    writeFileSync(storage,JSON.stringify({...entry,read:true}));
    assert.equal(send(),"delivered");
    assert.equal(JSON.parse(run("original",task)).history[0].text,text);
    writeFileSync(file,"同一 ID 的另一份正文");
    assert.throws(send,/回执不一致/);
});

test("只列队列时按原顺序读取所有页，不查询历史或重复入队", t => {
    const {task,file,storage,text,options} = fixture(t);
    execFileSync(process.execPath,[script,"original",task,file],options);
    const list = (...args) => execFileSync(process.execPath,[script,"--queue",...args],{
        ...options,env:{...options.env,QUEUE_ONLY:"1"},stdio:"pipe"
    });
    assert.deepEqual(JSON.parse(list("original")),[
        {queueId:"first",clientId:"other",text:""},
        {clientId:task,text}
    ]);
    assert.throws(()=>list("wrong"),/找不到原会话/);
    assert.throws(()=>list("original",file),/用法/);
    assert.equal(readFileSync(storage+".writes","utf8"),task+"\n");
});

test("执行端设置了其他 CODEX_HOME 时，发送、查队列和回读仍指向官方客户端", t => {
    const {task,file,options} = fixture(t);
    const reader = fileURLToPath(new URL("../../scripts/dot-router/read-thread.mjs", import.meta.url));
    const other = {...options,env:{...options.env,CODEX_HOME:options.env.HOME}};
    const run = (...args) => execFileSync(process.execPath,args,other).trim();
    assert.equal(run(script,"original",task,file),"queued");
    const sendAgain = execFileSync(process.execPath,[script,"original",task,file],options);
    assert.equal(sendAgain.trim(),"already_queued");
    const list = JSON.parse(run(script,"--queue","original"));
    const {pending} = JSON.parse(run(reader,"--thread","original","--client-id",task));
    assert.equal(pending.length,1);
    assert.deepEqual(list.filter(entry => entry.clientId === task),pending);
});

test("诊断只返回计数与原单匹配结果，不泄露正文、混认其他单或重复回执", async () => {
    const {receiptEvidence} = await import("../../.agents/skills/call-dot-subagent/scripts/insights.mjs");
    const url="https://github.com/test/repo/pull/5#issuecomment-99";
    const hit={text:"任务："+url+"\n私有正文"};
    const read=(pending,history=[])=>receiptEvidence(url,{pending,history});
    assert.deepEqual(read([hit]),{pending:1,history:0,linked:true});
    assert.deepEqual(read([],[hit]),{pending:0,history:1,linked:true});
    assert.equal(read([{text:url+"0"}]).linked,false);
    assert.equal(read([hit],[hit]).linked,false);
    assert.equal(read([]).linked,false);
});
