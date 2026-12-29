import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";

const scripts = fileURLToPath(new URL("../../.agents/skills/call-dot-subagent/scripts/", import.meta.url));
const first = "sample-org/control";
const second = "test/second";

test("菜单栏保存与派单共用配置，暂停不丢失关联，错误不覆盖原配置", t => {
    const home = mkdtempSync(join(tmpdir(),"dot-settings-"));
    t.after(()=>rmSync(home,{force:true,recursive:true}));
    const gh = join(home,"gh");
    writeFileSync(gh,`#!${process.execPath}
import fs from "node:fs";
const [,path,,method]=process.argv.slice(2);
if(method!=="GET") process.exit(1);
const data=["${first}","${second}","test/readonly","test/archive"].map((full_name,i)=>
    ({full_name,permissions:{push:i!==2},archived:i===3}));
if(path.endsWith("empty/branches/main")) process.exit(1);
const row=path.startsWith("user/repos?")?data:path==="user"?{login:fs.readFileSync(process.env.HOME+"/login","utf8")}:
 path.includes("?")?[]:data.find(r=>path==="repos/"+r.full_name)||
 {full_name:path.slice(6),permissions:{push:true}};
console.log(JSON.stringify(row));
`,{mode:0o755});
    const run = (cmd,...args) => execFileSync(process.execPath,[join(scripts,cmd+".mjs"),...args],{
        encoding:"utf8",stdio:"pipe",env:{HOME:home,PATH:home}
    }).trim();
    const settings = (...args)=>JSON.parse(run("settings",...args));
    const plan = ()=>run("dot","route","2").split("\n");
    const config = ()=>readFileSync(join(home,".config/call-dot-subagent/dots.json"),"utf8");
    const login = join(home,"login");
    writeFileSync(login,"alice");
    assert.deepEqual(settings("identity"),{login:"alice"});
    writeFileSync(login,"");
    assert.throws(()=>settings("identity"));
    writeFileSync(login,"test");
    assert.deepEqual(settings("identity"),{login:"test"});
    assert.throws(plan,/添加派单账号/);
    assert.deepEqual(JSON.parse(run("dot","status")),[]);
    assert.deepEqual(settings("list").repos,[first,second]);
    assert.ok(settings("add",first,"我的 Dot","false").saved);
    assert.deepEqual(JSON.parse(config()),{strategy:"roundRobin",priority:[first],dots:[{name:"我的 Dot",repo:first,enabled:false}]});
    assert.throws(plan,/参与派单/);
    assert.ok(settings("edit",first,"主账号","true").saved);
    assert.deepEqual(settings("list").repos,[second]);
    assert.deepEqual(settings("check",second),{login:"test",activity:false});
    assert.ok(settings("add",second,"第二个 Dot","false").saved);
    assert.deepEqual(plan(),[first,first]);
    assert.deepEqual(settings("list").repos,[]);
    assert.ok(settings("edit",second,"开发 Dot","true").saved);
    assert.deepEqual(plan(),[first,second]);
    const priority=[second,first];
    const setMode=(mode,order=priority)=>settings("strategy",mode,JSON.stringify(order));
    assert.ok(setMode("manual").saved);
    assert.deepEqual(plan(),[second,second]);
    const manual=config();
    for(const order of [[first],[second,second],["other/repo",first],null]){
        assert.throws(()=>setMode("manual",order));
    }
    assert.throws(()=>setMode("other"));
    assert.equal(config(),manual);
    assert.ok(setMode("roundRobin").saved);
    assert.deepEqual(plan(),[first,second]);
    assert.deepEqual(JSON.parse(config()).priority,priority);
    assert.ok(setMode("manual").saved);
    assert.ok(settings("add","team/new","新增 Dot","false").saved);
    assert.deepEqual(JSON.parse(config()).priority,[...priority,"team/new"]);
    assert.deepEqual(plan(),[second,second]);
    assert.ok(settings("edit",first,"主账号","false").saved);
    assert.deepEqual(plan(),[second,second]);
    assert.ok(settings("edit",first,"主账号","true").saved);
    const before=config();
    for(const repo of [first,second,"test/readonly","test/archive","test/empty","bad"]){
        assert.throws(()=>settings("add",repo,"其他 Dot","false"));
    }
    assert.throws(()=>settings("edit",second,"主账号","true"));
    assert.equal(config(),before);
    rmSync(gh);
    assert.ok(settings("edit",second,"开发 Dot","false").saved);
    assert.deepEqual(plan(),[first,first]);
    assert.deepEqual(JSON.parse(config()),{strategy:"manual",priority:[...priority,"team/new"],dots:[
        {name:"主账号",repo:first,enabled:true},{name:"开发 Dot",repo:second,enabled:false},
        {name:"新增 Dot",repo:"team/new",enabled:false}
    ]});
    assert.throws(()=>settings("edit",second,"开发 Dot","true"));
    assert.equal(JSON.parse(config()).dots[1].enabled,false);
    assert.ok(settings("edit",first,"改名","false").saved);
    assert.throws(plan,/参与派单/);
    assert.equal(JSON.parse(config()).dots[0].name,"改名");
    assert.ok(setMode("roundRobin",[...priority,"team/new"]).saved);
});

test("未配置时不依赖 gh，不能向内置仓库派单", t => {
    const home=mkdtempSync(join(tmpdir(),"dot-empty-"));
    t.after(()=>rmSync(home,{force:true,recursive:true}));
    const run = cmd => execFileSync(process.execPath,[join(scripts,"dot.mjs"),cmd],{
        encoding:"utf8",stdio:"pipe",env:{HOME:home,PATH:home}
    });
    assert.throws(()=>run("route"),/添加派单账号/);
    assert.deepEqual(JSON.parse(run("status")),[]);
});

test("回执和提醒共用账号配置，离线时能改分钟数和恢复 Queue，失败不会改动原配置", t => {
    const home=mkdtempSync(join(tmpdir(),"dot-preferences-"));
    t.after(()=>rmSync(home,{force:true,recursive:true}));
    const file=join(home,".config/call-dot-subagent/dots.json");
    const run=(...args)=>JSON.parse(execFileSync(process.execPath,[join(scripts,"settings.mjs"),...args],{
        encoding:"utf8",stdio:"pipe",env:{HOME:home,PATH:home}
    }));
    const read=()=>JSON.parse(readFileSync(file));
    assert.equal(run("sshCheck").stage,"login");
    assert.ok(run("timeout","17").saved);
    assert.equal(read().acceptanceMinutes,17);
    const origin={...read(),receiptMode:"steer",receiptHostId:"existing",extra:true};
    writeFileSync(file,JSON.stringify(origin));
    for (const invalid of ["0","-1","1.5","abc",""]) assert.throws(()=>run("timeout",invalid));
    assert.throws(()=>run("receipt","other"));
    assert.deepEqual(read(),origin);
    assert.ok(run("receipt","queue").saved);
    assert.throws(()=>run("receipt","steer"));
    assert.deepEqual(read(),{...origin,receiptMode:"queue"});
    assert.ok(run("timeout","10").saved);
    assert.deepEqual(read(),{...origin,receiptMode:"queue",acceptanceMinutes:10});
});
