import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdirSync,mkdtempSync,readFileSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {DatabaseSync} from "node:sqlite";
import {reconcileMs} from "../../.agents/skills/call-dot-subagent/scripts/config.mjs";

const script = fileURLToPath(new URL("../../.agents/skills/call-dot-subagent/scripts/dot.mjs",import.meta.url));
const dot = {name:"Dot", repo:"team/control"};
const spare = {name:"Spare",repo:"team/spare"};
const pr = {number:5,node_id:"pr",title:"[call-dot] abc",state:"open",head:{ref:"call-dot/abc",repo:{full_name:dot.repo}}};
const base = "https://github.com/team/control/pull/5#issuecomment-";
const comment = id => ({id,node_id:"c"+id,user:{login:"me"},html_url:base+id,issue_url:"/issues/5",
    created_at:"2026-12-26T00:00:00Z",body:"/call-dot-subagent\n派单 ID：job"+id+"\n标题：检查"+id+"\n原 Codex 会话：codex://threads/abc\n私有正文"});

function fixture(t) {
    const home=mkdtempSync(join(tmpdir(),"dot-increment-"));
    t.after(()=>rmSync(home,{recursive:true,force:true}));
    const dir=join(home,".config/call-dot-subagent");
    mkdirSync(dir,{recursive:true});
    const config=join(dir,"dots.json");
    writeFileSync(config,JSON.stringify([dot]));
    const state={login:"me",pr,all:[comment(2),comment(1)],changes:[],issues:[],marks:{c2:"EYES",c1:"ROCKET"}};
    writeFileSync(join(home,"gh"),`#!${process.execPath}
import fs from "node:fs";
const f=process.env.HOME+"/", d=JSON.parse(fs.readFileSync(f+"remote"));
const [cmd,path,,method,,field]=process.argv.slice(2);
const subset=path.startsWith("repos/team/spare/");
let out, label=path;
if(cmd==="config") out=d.login;
else if(d.offline || (d.fail && path.includes(d.fail)))process.exit(1);
else if(path==="user")out={login:d.login};
else if(path==="graphql"){
 const ids=JSON.parse(field.match(/ids:(\\[.*?\\])/)[1]);
 label="nodes "+ids.join(",");
 out={data:{nodes:ids.map(id=>{
 if(id===d.missing)return null;
 if(id==="pr")return {id,state:d.pr.state.toUpperCase(),title:d.pr.title,headRefName:d.pr.head.ref,headRepository:{nameWithOwner:d.pr.head.repo.full_name}};
 const content=d.marks[id];
 return {id,reactionGroups:content?[{content,viewerHasReacted:true}]:[],reactions:{nodes:content?[{content,user:{login:"me"},createdAt:"time-"+content}]:[]}};
 })}};
 if(d.partial)out.errors=[{message:"partial"}];
}else if(method!=="GET")throw Error("只允许读取");
else if(subset)out=[];
else if(path.includes("/pulls?"))out=d.pr.state==="open"?[d.pr]:[];
else if(path.endsWith("/pulls/5"))out=d.pr;
else if(path.includes("/issues?"))out=d.issues;
else if(path.includes("/comments?")) {
 const q=new URLSearchParams(path.split("?")[1]);
 const start=(Number(q.get("page"))-1)*100;
 out=(q.has("since")?d.changes:d.all).slice(start,start+100);
}else throw Error(path);
fs.appendFileSync(f+"calls",label+"\\n");
console.log(typeof out==="string"?out:JSON.stringify(out));
`,{mode:0o755});
    const file=join(dir,"cache/dispatches.sqlite");
    const sql=(statement)=>{
        const db=new DatabaseSync(file);
        try {return db.prepare(statement).get()} finally {db.close()}
    };
    const run=(...args)=>{
        writeFileSync(join(home,"remote"),JSON.stringify(state));
        writeFileSync(join(home,"calls"),"");
        const result=execFileSync(process.execPath,[script,...args],{stdio:"pipe",encoding:"utf8",env:{HOME:home,PATH:home}});
        return args[0]==="route"?result.trim():JSON.parse(result)[0];
    };
    return {state,run,sql,file,home,menu:(...args)=>run("status","--menu",...args),
        enableSpare:()=>writeFileSync(config,JSON.stringify([dot,spare])),
        calls:()=>readFileSync(join(home,"calls"),"utf8")};
}

test("增量重查旧单表情，处理新单、编辑、停止和翻页，完整结果与全量校准一致", t=>{
    const {state,menu,calls,sql}=fixture(t);
    assert.equal(menu().running,1);
    assert.doesNotMatch(sql("SELECT data FROM snapshots").data,/私有正文/);
    state.marks.c1="EYES";
    const next=menu();
    assert.equal(next.running,0);
    assert.equal(next.items[1].receivedAt,"time-EYES");
    assert.equal(next.items[1].startedAt,undefined);
    assert.match(calls(),/since=/);
    assert.match(calls(),/nodes c1,pr/);
    assert.doesNotMatch(calls(),/c2|pulls\?/);
    const edited={...comment(2),body:comment(2).body.replace("检查2","新标题")};
    const stop={...comment(4),body:"/stop-dot-subagent\n任务："+base+"3\nthreadId：abc"};
    state.changes=[...Array(99).fill(edited),comment(3),stop];
    state.all=[stop,comment(3),edited,comment(1)];
    const changed=menu();
    assert.match(calls(),/page=2/);
    assert.equal(changed.items[0].stopURL,base+"4");
    assert.equal(changed.items[1].title,"新标题");
    assert.equal(changed.waiting,1);
    assert.deepEqual(menu("--full"),changed);
    assert.match(calls(),/pulls\?/);
    state.changes=[{...stop,body:"已编辑"},{...edited,body:"非派单"}];
    const after=menu();
    assert.equal(after.items[0].stopURL,undefined);
    assert.equal(after.tracked,2);
});

test("关闭 PR 清除历史，重新开放补齐旧单，满 6 小时或缓存损坏重新全量", t=>{
    const {state,menu,calls,sql,file}=fixture(t);
    menu();
    state.pr={...pr,state:"closed"};
    state.issues=[{...state.pr,pull_request:{}}];
    assert.equal(menu().tracked,0);
    state.pr=pr;
    state.issues=[{...pr,pull_request:{}}];
    assert.equal(menu().tracked,2);
    assert.match(calls(),/issues\/5\/comments/);
    state.issues=[];
    sql("UPDATE snapshots SET reconciled=reconciled-"+reconcileMs);
    state.all=[comment(1)];
    assert.equal(menu().tracked,1);
    assert.match(calls(),/pulls\?/);
    writeFileSync(file,"broken");
    assert.equal(menu().tracked,1);
    assert.match(calls(),/pulls\?/);
});

test("断线或表情缺失不推进进度，缓存隔离账号，选仓必须实时核对",t=>{
    const {state,menu,run,calls,sql,enableSpare}=fixture(t);
    menu();
    const stamp=()=>sql("SELECT synced FROM snapshots WHERE login='me'").synced;
    const initial=stamp();
    state.offline=true;
    assert.equal(menu("--cached").cachedAt,initial);
    assert.equal(calls().trim(),"get");
    state.login="other";
    assert.equal(menu("--cached").items.length,0);
    state.login="me";
    enableSpare();
    assert.throws(()=>run("route","1"));
    state.offline=false;
    state.fail="control/issues/comments";
    assert.equal(menu().error,true);
    assert.throws(()=>run("route","1"));
    assert.equal(stamp(),initial);
    delete state.fail;
    state.missing="c1";
    assert.equal(menu().pending,1);
    assert.throws(()=>run("route","1"),/核实/);
    assert.equal(stamp(),initial);
    delete state.missing;
    state.marks.c1="EYES";
    assert.equal(run("route","1"),spare.repo);
    assert.match(calls(),/nodes c1,pr/);
    assert.ok(stamp()>initial);
    assert.equal(menu("--cached").items[1].receivedAt,"time-EYES");
    state.login="other";
    assert.equal(menu().tracked,0);
    assert.match(calls(),/pulls\?/);
});

test("普通 Issue 上的同名评论不触发 PR 读取，部分 GraphQL 错误不能写入缓存",t=>{
    const {state,menu,calls,sql}=fixture(t);
    menu();
    state.changes=[{...comment(7),issue_url:"/issues/7",html_url:"https://github.com/team/control/issues/7#issuecomment-7"}];
    assert.equal(menu().tracked,2);
    assert.doesNotMatch(calls(),/pulls\/7/);
    const before=sql("SELECT synced FROM snapshots").synced;
    state.partial=true;
    assert.equal(menu().error,true);
    assert.equal(sql("SELECT synced FROM snapshots").synced,before);
});

test("菜单栏和技能并发写同一仓库，先启动的慢请求不能覆盖新结果", t=>{
    const {home,menu,sql}=fixture(t);
    menu();
    const scriptURL=new URL("../../.agents/skills/call-dot-subagent/scripts/cache.mjs",import.meta.url);
    execFileSync(process.execPath,["--input-type=module","-e",`
        import {readCache,saveCache} from "${scriptURL}";
        const data=readCache("me","team/control");
        saveCache("me","team/control",data,data.synced+1,data.reconciled);
        data.jobs.clear();
        saveCache("me","team/control",data,data.synced,data.reconciled);
    `],{env:{HOME:home}});
    assert.equal(sql("SELECT count(*) AS n FROM snapshots").n,1);
    assert.equal(menu("--cached").tracked,2);
});
