import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {plan, planManual, summarize} from "../../.agents/skills/call-dot-subagent/scripts/github.mjs";

const script = fileURLToPath(new URL("../../.agents/skills/call-dot-subagent/scripts/dot.mjs", import.meta.url));
const routes = [{repo: "example-org/control", name:"主账号"}, {repo: "test/backup", name: "开发 Dot"}];

test("按最近派单轮转，未用过的仓库优先", () => {
    const [a,b] = routes.map(d => d.repo);
    const loads = ids => routes.map((route,i) => summarize(route, ids[i] ? [{id:ids[i]}] : []));
    assert.deepEqual(plan(loads([]), 3), [a,b,a]);
    assert.deepEqual(plan(loads([9,8]), 3), [b,a,b]);
    assert.deepEqual(plan(loads([9]), 1), [b]);
});

test("轮流优先有空位的账号，本批扣完剩余空位后再按最近派单顺序排队", () => {
    const load = (repo,id,running) => ({repo,items:[{id}],capacity:6,running,waiting:0,queued:0,pending:0});
    const a = load("a",1,6), b = load("b",2,4), c = load("c",3,5);
    assert.deepEqual(plan([a,b],4), ["b","b","a","b"]);
    assert.deepEqual(plan([a,b,c],6), ["b","c","b","a","c","b"]);
    assert.deepEqual(plan([{...b,waiting:1},c],4), ["b","c","b","c"]);
    assert.deepEqual(plan([a,{...b,waiting:2,queued:1}],3), ["a","b","a"]);
    assert.throws(()=>plan([a,{...b,pending:1}],1),/核实/);
});

test("按手动优先级扣除在途任务和本批名额，全部满员时轮流排队", () => {
    const load = (repo,running,queued=0) => ({repo,running,waiting:0,queued,pending:0,capacity:6});
    const busy = load("a",6), first = load("b",3,1), last = load("c",5);
    assert.deepEqual(planManual([busy,first,last],7), ["b","b","c","a","b","c","a"]);
    assert.deepEqual(planManual([last,first,busy],3), ["c","b","b"]);
    assert.deepEqual(planManual([load("a",0),last],2), ["a","a"]);
    assert.throws(()=>planManual([{...first,pending:1},last],1),/核实/);
});

test("每个 Dot 独立分配空位，同秒按评论 ID，释放后最早的排队单先转待接单", () => {
    const jobs = Array.from({length:9}, (_,i) => ({
        id:9-i, created:"2026-12-25T11:00:00Z", task:String(i), marks:i<3 ? [] : ["rocket"]
    }));
    // 创建时间优先于 ID，界面仍按原列表顺序显示。
    jobs[0].created = "2026-12-25T10:59:59Z";
    const status = () => summarize(routes[0],jobs.values());
    const allFull = status();
    assert.deepEqual([allFull.running,allFull.waiting,allFull.queued],[6,0,3]);
    jobs[3].marks = ["rocket","eyes"];
    jobs[4].marks = ["rocket","-1"];
    const free = status();
    assert.deepEqual([free.running,free.waiting,free.queued],[4,2,1]);
    assert.deepEqual(free.items.slice(0,3).map(job=>job.status),["waiting","queued","waiting"]);
    const another = summarize(routes[1],jobs.slice(0,1));
    assert.deepEqual([another.running,another.waiting,another.queued],[0,1,0]);
    assert.deepEqual(planManual([free,another],1),[routes[1].repo]);
    jobs[5].marks = ["eyes"];
    assert.equal(status().items[1].status,"waiting");
});

test("先计算全部派单，最近 12 条以外的待接单也占预计空位", () => {
    const jobs = Array.from({length:13}, (_,i)=>({id:13-i,task:String(i),url:"url-"+(13-i),marks:[]}));
    const result = summarize(routes[0],jobs);
    assert.deepEqual([result.running,result.waiting,result.queued],[0,6,7]);
    assert.equal(result.items.filter(job=>job.status==="waiting").length,5);
    assert.equal(result.waitingURLs[0],"url-1");
    assert.equal(result.items.length,12);
    assert.deepEqual(result.olderItems.map(item=>item.url),["url-1"]);
    assert.equal(result.queuedURLs.length,7);
});

test("筛选能找到最近 12 条以前的每个状态，顺序与原列表一致", () => {
    const jobs = Array.from({length: 21}, (_,i)=>({id:21-i,task:String(i),url:"url-"+i,marks:["eyes"]}));
    jobs[12].marks = ["-1"];
    jobs[14].marks = ["rocket"];
    for (const job of jobs.slice(15)) job.marks = [];
    const result = summarize(routes[0], jobs);
    assert.equal(result.items.length, 12);
    assert.deepEqual(result.olderItems.map(job=>job.status),
        ["exited","received","running","queued","waiting","waiting","waiting","waiting","waiting"]);
    assert.deepEqual(result.items.concat(result.olderItems).map(job=>job.id), jobs.map(job=>job.id));
});

test("只读原评论表情，计数覆盖最近 12 单以外的任务，旧单和读取不全不算排队", () => {
    const jobs = Array.from({length:14}, (_, id) => ({id, task:String(id), marks:["eyes"]}));
    jobs[0].marks = [];
    jobs[1].marks = ["rocket"];
    jobs[1].created = "2020-01-01T00:00:00Z";
    jobs[2].marks = ["rocket","-1","eyes"];
    jobs[3].marks = ["rocket","-1"];
    jobs[4].marks = undefined;
    jobs[5] = {id:5,marks:[]};
    jobs[12].marks = ["rocket"];
    jobs[13].marks = [];
    const result = summarize(routes[0],jobs);
    assert.equal(result.items.length,12);
    assert.deepEqual(result.items.slice(0,6).map(t => t.status),
        ["unknown","running","received","exited","unknown","unknown"]);
    assert.equal(result.running,2);
    assert.equal(result.waiting,0);
    assert.equal(result.queued,0);
    assert.equal(result.pending,3);
    assert.equal(result.tracked,13);
});

function githubFixture(t) {
    const home = mkdtempSync(join(tmpdir(), "dot-gh-"));
    t.after(() => rmSync(home,{recursive:true,force:true}));
    const dir = join(home, ".config/call-dot-subagent");
    mkdirSync(dir,{recursive:true});
    writeFileSync(join(dir,"dots.json"),JSON.stringify(routes));
    const gh = join(home,"gh");
    writeFileSync(gh,`#!${process.execPath}
import fs from "node:fs";
const [,path,,method,,field] = process.argv.slice(2);
const [,,owner,project] = ("/"+path).split("/");
const repo = owner+"/"+project;
if(path==="graphql"){
 const nodes=JSON.parse(field.match(/ids:(\\[.*?\\])/)[1]).map(id=>{
  const file=process.env.HOME+"/"+id+".json";
  const marks=fs.existsSync(file)?JSON.parse(fs.readFileSync(file)).marks:[];
  const names={"-1":"THUMBS_DOWN",rocket:"ROCKET",eyes:"EYES"};
  const reactions=field.includes("createdAt")?{nodes:marks.map(m=>({content:names[m.content],createdAt:"time-"+m.id,user:m.user}))}:undefined;
  return {id,reactions,reactionGroups:marks.map(m=>({content:names[m.content],viewerHasReacted:m.user.login==="me"}))};
 });
 console.log(JSON.stringify({data:{nodes}}));process.exit();
}
const id = project==="backup"? 99:101;
const thread="abc";
const base="https://github.com/"+repo+"/pull/5#issuecomment-";
const pr={number:5,title:"[call-dot] abc",state:"open",head:{ref:"call-dot/abc",repo:{full_name:repo}}};
const original={id,node_id:project,user:{login:"me"},body:"/call-dot-subagent\\n派单 ID：task-"+id+"\\n标题：检查窗口\\n原 Codex 会话：codex://threads/abc",issue_url:"/issues/5",html_url:base+id,created_at:new Date().toISOString()};
const file=process.env.HOME+"/"+project+".json";
const db=fs.existsSync(file)?JSON.parse(fs.readFileSync(file)):{marks:[]};
let result;
if(path==="user") result={login:"me"};
else if(method!=="GET"){
 if(method==="DELETE" && path.includes("/reactions/")) db.marks=db.marks.filter(m=>!path.endsWith("/"+m.id));
 else if(path.endsWith("/"+id+"/reactions"))db.marks.push({content:field.slice(8),id:db.marks.length+1,user:{login:"me"}});
 else throw new Error("禁止写状态评论");
 if(db.lost)process.exit(1);
 fs.writeFileSync(file,JSON.stringify(db));if(db.timeout)process.exit(1);
 if(method==="DELETE")process.exit();result={};
}else if(path.includes("/pulls?"))result=[pr];
else if(path.endsWith("/pulls/5"))result=pr;
else if(path.includes("reactions?"))result=db.marks;
else if(path.includes("/issues/comments?"))result=[original,...Array.from({length:db.extra??0},(_,i)=>({
 ...original,id:id-i-1,node_id:project+i,html_url:base+(id-i-1),body:original.body.replace("task-"+id,"prev-"+i)
}))];
else if(path.includes("comments?"))throw new Error("禁止查询状态评论");
else if(path==="repos/"+repo)result={full_name:repo,permissions:{push:true}};
else if(path.endsWith("/branches/main"))result={};
else result=original;
console.log(JSON.stringify(result));
`,{mode:0o755});
    const cli = (...args) => execFileSync(process.execPath,args,{
        encoding:"utf8",env:{HOME:home,PATH:home},stdio:"pipe"
    }).trim();
    const run = (...args) => cli(script,...args);
    const activity = () => JSON.parse(cli(join(script,"../settings.mjs"),"check",routes[1].repo)).activity;
    const url = "https://github.com/test/backup/pull/5#issuecomment-99";
    const db = () => JSON.parse(readFileSync(join(home,"backup.json")));
    return {home,dir,cli,run,activity,url,db};
}

test("手动标记只给本人运行中的原单加 👀，回读确认后释放预计名额", t=>{
    const {home,run,url,db}=githubFixture(t);
    const save=data=>writeFileSync(join(home,"backup.json"),JSON.stringify(data));
    const mark=(task="task-99")=>JSON.parse(run("mark-received",url,"abc",task));
    const state=()=>JSON.parse(run("status","--menu"))[1];
    const rocket={content:"rocket",id:1,user:{login:"me"}};
    for(const marks of [[],[{...rocket,user:{login:"reader"}}],[rocket,{...rocket,id:2,content:"-1"}]]){
        save({marks});
        assert.ok(mark().error);
        assert.deepEqual(db().marks,marks);
    }
    save({marks:[rocket],lost:true});
    assert.match(mark("wrong").error,/不匹配/);
    assert.match(mark().error,/核实/);
    assert.equal(state().running,1);
    save({marks:[rocket],timeout:true});
    assert.equal(mark().received,true);
    assert.equal(mark().received,true);
    assert.deepEqual(db().marks.map(m=>m.content),["rocket","eyes"]);
    const updated=state();
    assert.equal(updated.items[0].status,"received");
    assert.equal(updated.running,0);
});

test("经 CLI 轮转、核对来源、接单、回执和重复登记，全程只调用临时 gh", t => {
    const {home,dir,cli,run,activity,url,db}=githubFixture(t);
    assert.equal(run("route","2"),routes[1].repo+"\n"+routes[0].repo);
    const repos = routes.map(d=>d.repo);
    const change = (mode,order) => cli(join(script,"../settings.mjs"),"strategy",mode,JSON.stringify(order));
    change("manual",repos);
    assert.deepEqual(run("route","7").split("\n"), [...Array(5).fill(repos[0]),repos[1],repos[1]]);
    change("manual",repos.slice().reverse());
    assert.deepEqual(run("route","2").split("\n"), [repos[1],repos[1]]);
    change("roundRobin",repos.slice().reverse());
    assert.deepEqual(run("route","2").split("\n"), [repos[1],repos[0]]);
    // 最近派单更早的仓库已被 6 单占满，本批先占另一个仓库剩下的 5 个空位。
    writeFileSync(join(home,"backup.json"),JSON.stringify({marks:[],extra:5}));
    assert.deepEqual(run("route","7").split("\n"), [...Array(5).fill(repos[0]),repos[1],repos[0]]);
    writeFileSync(join(dir,"dots.json"),JSON.stringify([routes[0],{...routes[1],enabled:false}]));
    assert.equal(run("route","2"),[routes[0].repo,routes[0].repo].join("\n"));
    assert.equal(run("resolve",url,"abc"),routes[1].repo);
    assert.throws(()=>run("resolve",url,"wrong"),/不匹配/);
    assert.throws(()=>run("resolve",url.replace("backup","other"),"abc"),/已配置/);
    const report = status => run("report",url,"abc",status);
    const state = () => JSON.parse(run("status"))[1];
    writeFileSync(join(home,"backup.json"),JSON.stringify({marks:[]}));
    assert.equal(state().items[0].status,"waiting");
    assert.equal(state().items[0].session,"codex://threads/abc");
    assert.equal(activity(),false);
    report("queued");
    assert.deepEqual(db().marks,[]);
    assert.equal(state().waiting,1);
    const foreign = {content:"-1",user:{login:"reader"},id:88};
    writeFileSync(join(home,"backup.json"),JSON.stringify({...db(),marks:[foreign]}));
    assert.equal(state().waiting,1);
    assert.equal(activity(),false);
    report("running");
    assert.equal(activity(),true);
    report("queued");
    assert.equal(state().running,1);
    mkdirSync(join(home,".codex"));
    writeFileSync(join(home,".codex/session_index.jsonl"),'{"id":"abc","thread_name":"原会话"}\n{');
    const menu = () => JSON.parse(run("status","--menu"))[1].items[0];
    assert.equal(menu().sessionName,"原会话");
    assert.equal(menu().startedAt,"time-2");
    assert.equal(menu().exitedAt,undefined);
    assert.equal(state().startedAt,undefined);
    assert.deepEqual(JSON.parse(run("diagnose",url,"abc","task-99")),{github:"running"});
    assert.throws(()=>run("diagnose",url,"abc","wrong"),/不匹配/);

    report("exited");
    assert.deepEqual(db().marks.map(m=>m.content),["-1","rocket","-1"]);
    assert.equal(state().items[0].status,"exited");
    assert.equal(state().running,0);
    report("received");
    report("received");
    report("exited");
    assert.deepEqual(db().marks.map(m=>m.content),["-1","rocket","eyes"]);
    assert.deepEqual(db().marks[0],foreign);
    assert.equal(state().items[0].status,"received");
    assert.equal(menu().receivedAt,"time-4");
    assert.equal(menu().exitedAt,undefined);

    // 未开工取消不能补上火箭。
    const cancelled = `https://github.com/${routes[0].repo}/pull/5#issuecomment-101`;
    run("report",cancelled,"abc","exited");
    assert.equal(JSON.parse(run("status"))[0].items[0].status,"exited");
    run("report",cancelled,"abc","received");
    assert.deepEqual(JSON.parse(readFileSync(join(home,"control.json"))).marks.map(m=>m.content),["eyes"]);
});

test("菜单栏撤回只在原 PR 发一次停止单，回读已有请求，不能把请求当成取消成功", t => {
    const home = mkdtempSync(join(tmpdir(), "dot-withdraw-"));
    t.after(() => rmSync(home, {recursive:true,force:true}));
    const dir = join(home, ".config/call-dot-subagent");
    mkdirSync(dir,{recursive:true});
    writeFileSync(join(dir,"dots.json"),JSON.stringify(routes.slice(0,1)));
    const file = join(home,"db.json");
    const base = "https://github.com/example-org/control/pull/7#issuecomment-";
    const url = base+"12";
    const body = "/stop-dot-subagent\n任务："+url+"\nthreadId：abc";
    const original = {id:12, node_id:"node", user:{login:"me"}, created_at:new Date().toISOString(),
        html_url:url,issue_url:"/issues/7",body:"/call-dot-subagent\n派单 ID：task\n原 Codex 会话：codex://threads/abc"};
    const stop = {...original, id:13, html_url:base+"13",body};
    const db = {original, posts:0, marks:[], comments:[{...stop,user:{login:"other"}},
        {...stop,body:body+"-other"},{...stop,body:body.replace(url,base+"11")}]};
    const save = () => writeFileSync(file,JSON.stringify(db));
    const read = () => JSON.parse(readFileSync(file));
    save();
    writeFileSync(join(home,"gh"),`#!${process.execPath}
import fs from "node:fs";
const file=process.env.HOME+"/db.json", db=JSON.parse(fs.readFileSync(file));
const [,path,,method,,field]=process.argv.slice(2);
const base="repos/example-org/control", target=base+"/issues/7/comments";
const pr={number:7,title:"[call-dot] abc",state:"open",head:{ref:"call-dot/abc",repo:{full_name:"example-org/control"}}};
let result;
if(path==="graphql") result={data:{nodes:[{id:"node",reactionGroups:db.marks.map(content=>({content,viewerHasReacted:true}))}]}};
else if(method==="POST"&&path===target) {
  db.posts++;
  result={...db.original,id:14,html_url:db.original.html_url.slice(0,-2)+"14",body:field.slice(5)};
  if(!db.lost) db.comments.push(result);
  fs.writeFileSync(file,JSON.stringify(db));
  if(db.timeout)process.exit(1);
}
else if(method!=="GET") throw Error(path);
else if(path==="user") result={login:"me"};
else if(path===base+"/pulls/7") result=pr;
else if(path.startsWith(base+"/pulls?")) result=[pr];
else if(path===base+"/issues/comments/12") result=db.original;
else if(path.startsWith(base+"/issues/comments/12/reactions?")) result=db.marks.map(m=>({content:{ROCKET:"rocket",THUMBS_DOWN:"-1",EYES:"eyes"}[m],user:{login:"me"}}));
else if(path.startsWith(target+"?")||path.startsWith(base+"/issues/comments?")) result=[...db.comments,db.original];
else throw Error(path);
console.log(JSON.stringify(result));
`,{mode:0o755});
    const cli = (...args) => JSON.parse(execFileSync(process.execPath,[script,...args],{
        encoding:"utf8",env:{HOME:home,PATH:home},stdio:"pipe"
    }));
    const withdraw = (thread="abc", task="task") => cli("withdraw",url,thread,task);
    assert.ok(withdraw("wrong").error);
    assert.ok(withdraw("abc","different").error);
    for (const mark of ["ROCKET","THUMBS_DOWN","EYES"]) {
        db.marks=[mark];
        save();
        assert.ok(withdraw().error);
        assert.equal(read().posts,0);
    }
    db.marks=[];
    save();
    assert.equal(cli("status")[0].items[0].stopURL,undefined);
    assert.equal(withdraw().stopURL,base+"14");
    assert.equal(read().comments.at(-1).body,body);
    assert.equal(withdraw().stopURL,base+"14");
    assert.equal(read().posts,1);
    const state = cli("status")[0];
    assert.equal(state.items[0].stopURL,base+"14");
    assert.equal(state.items[0].status,"waiting");
    db.timeout=true;
    save();
    assert.equal(withdraw().stopURL,base+"14");
    assert.equal(read().posts,1);
    db.lost=true;
    save();
    assert.match(withdraw().error,/核实/);
    assert.equal(read().posts,1);
});
