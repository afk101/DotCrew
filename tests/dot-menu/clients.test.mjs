import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {runInNewContext} from "node:vm";
import {clientAccount} from "../../scripts/dot-menu/client-account.mjs";

test("只向选中的 CODEX_HOME 登录，核对回调和账号，不传出授权链接和原始凭据", async t => {
    const home=mkdtempSync(join(tmpdir(),"dot-login-"));
    const path=process.env.PATH;
    t.after(()=>{process.env.PATH=path;rmSync(home,{recursive:true,force:true});});
    process.env.PATH=home;
    const unexpected=()=>assert.fail("检查账号时不应打开浏览器");
    assert.deepEqual(await clientAccount(home,false,1000,unexpected),{});
    const stub=join(home,"codex");
    writeFileSync(stub,`#!${process.execPath}
const fs=require("node:fs");
const send=m=>console.log(JSON.stringify(m));
const home=process.env.CODEX_HOME;
if(home!==${JSON.stringify(home)}||process.argv.slice(2).join(" ")!=="app-server --stdio")process.exit(1);
require("node:readline").createInterface({input:process.stdin}).on("line",line=>{
    const {method,params,id}=JSON.parse(line);
    const mode=fs.readFileSync("mode","utf8");
    if(method==="initialize")send({id,result:{codexHome:mode==="wrong"?"/":home}});
    if(method==="account/login/start"&&params.type==="chatgpt"){
        send({id,result:{loginId:"selected",authUrl:"https://example.invalid/authorize"}});
        send({method:"account/login/completed",params:{loginId:"other",success:false}});
        if(mode!=="wait")send({method:"account/login/completed",params:{loginId:"selected",success:mode!=="failed"}});
    }
    if(method==="account/read"&&params.refreshToken===false){
        const account=mode==="empty"?null:{type:mode,email:"test@example.com",extra:"private"};
        send({id,result:{account}});
    }
});
`,{mode:0o755});
    const opened=[];
    function run(mode,login=false) {
        writeFileSync(join(home,"mode"),mode);
        return clientAccount(home,login,mode==="wait"?500:2500,url=>opened.push(url));
    }
    assert.deepEqual(await run("empty"),{});
    assert.deepEqual(await run("apiKey"),{identity:"API Key"});
    assert.match((await run("wrong",true)).error,/目录不一致/);
    assert.deepEqual(opened,[]);
    assert.deepEqual(await run("chatgpt",true),{identity:"test@example.com"});
    assert.deepEqual(opened,["https://example.invalid/authorize"]);
    assert.match((await run("failed",true)).error,/登录未完成/);
    assert.match((await run("empty",true)).error,/未能确认/);
    assert.match((await run("wait",true)).error,/超时/);
});

test("新建和登录都不自动绑定，稍后可继续，确认时带原配置和当前账号", () => {
    const desktop={profiles:{default:"/default"},accounts:{},settings:{bindings:{a:"default"}}};
    const requests=[],listeners={};
    const view={live:{desktop,browser:{targets:[{repo:"a",name:"已有"},{repo:"b",name:"空闲"}]}},
        document:{addEventListener:(key,fn)=>{listeners[key]=fn;}},render:()=>{},
        send:(channel,request)=>requests.push(request)};
    const evaluate=js=>runInNewContext(js,view);
    evaluate(readFileSync(new URL("../../scripts/dot-menu/clients.js",import.meta.url),"utf8"));
    const action=(a,v="")=>view.clientAction(a,v);
    const sheet=()=>evaluate("clientSheet");
    function complete(issue) {
        desktop.completed=requests.at(-1).id;
        desktop.issue=issue;
        view.finishClientOperation();
    }
    action("new");
    sheet().name="studio";
    sheet().source="default";
    listeners.submit({target:{matches:()=>true},preventDefault(){}});
    assert.deepEqual({...requests[0]},{action:"create",value:"studio",source:"default",id:"1"});
    desktop.profiles.studio="/studio";
    desktop.accounts.studio={};
    complete();
    assert.equal(sheet().view,"login");
    action("dismiss");
    action("signin","studio");
    action("login");
    complete("未完成");
    assert.equal(sheet().issue,"未完成");
    action("login");
    desktop.accounts.studio={identity:"test@example.com"};
    complete();
    assert.equal(sheet().view,"target");
    assert.equal(sheet().repo,"");
    action("choose","b");
    action("dismiss");
    assert.ok(requests.every(r=>!r.repo));
    action("use","studio");
    action("choose","a");
    assert.equal(sheet().view,"bind");
    assert.equal(sheet().previous,"default");
    action("confirm");
    action("confirm");
    assert.deepEqual(requests.map(r=>r.action),["create","login","login","bind"]);
    assert.deepEqual({...requests.at(-1)},{action:"bind",id:"4",repo:"a",value:"studio",previous:"default",identity:"test@example.com"});
    assert.equal(sheet().view,"bind");
    desktop.settings.bindings.a="studio";
    complete();
    assert.equal(sheet().view,"done");
    action("dismiss");
    action("replace","a");
    action("use","default");
    assert.equal(sheet().view,"login");
    action("dismiss");
    assert.equal(desktop.settings.bindings.a,"studio");
});

test("未绑定配置二次确认后才能删除，接入目录仅移除，按来源显示实际共享项", () => {
    const desktop={homePrefix:".codex-",profiles:{default:"/default",work:"/work",at:"/homes/at",old:"/old"},
        accounts:{at:{},old:{identity:"example"}},settings:{bindings:{a:"work"}},managedHomes:["at","work"],
        shareable:{default:["config.toml","AGENTS.md","rules","plugins"],old:[]},running:[],starting:[]};
    const sent=[],listeners={},help={},location={};
    const view={live:{desktop,browser:{targets:[{repo:"a",name:"使用中"}]}},
        icon:()=>"",guideBadge:()=>"",escapeText:String,$:id=>id==="home-sharing"?help:id==="home-location"?location:{},
        document:{addEventListener:(key,fn)=>{listeners[key]=fn;},querySelector:()=>({})},
        send:(channel,request)=>sent.push(request)};
    runInNewContext(readFileSync(new URL("../../scripts/dot-menu/clients.js",import.meta.url),"utf8"),view);
    for(const name of ["default","work"])assert.doesNotMatch(view.libraryRow(name),/data-client="remove"/);
    assert.match(view.libraryRow("at"),/>删除</);
    assert.match(view.libraryRow("old"),/>移除</);
    view.clientAction("new","");
    assert.match(view.addHomeForm(),/id="home-location">~\/\.codex-<\/code>/);
    listeners.input({target:{dataset:{homeField:"name"},value:"  studio-3  "}});
    assert.equal(location.textContent,"~/.codex-studio-3");
    assert.match(view.addHomeForm(),/id="home-location">~\/\.codex-studio-3<\/code>/);
    const changeSource=value=>listeners.change({target:{dataset:{homeField:"source"},value}});
    changeSource("default");
    const info=help.innerHTML;
    for(const entry of desktop.shareable.default)assert.ok(info.includes(entry));
    assert.doesNotMatch(info,/instructions\.md|auth\.json/);
    changeSource("old");
    assert.match(help.innerHTML,/没有可共享/);
    changeSource("");
    assert.match(help.innerHTML,/独立配置/);
    view.clientAction("dismiss");
    view.clientAction("remove","at");
    assert.match(view.removeHomeView(),/移到废纸篓/);
    view.clientAction("dismiss");
    assert.deepEqual(sent,[]);
    view.clientAction("remove","at");
    view.clientAction("confirmRemove");
    view.clientAction("confirmRemove");
    assert.equal(sent.length,1);
    assert.deepEqual({...sent[0]},{id:"1",action:"trash",value:"at",path:"/homes/at"});
    desktop.completed="1";
    view.finishClientOperation();
    assert.equal(runInNewContext("clientSheet",view),null);
    view.clientAction("remove","old");
    assert.match(view.removeHomeView(),/原目录/);
    view.clientAction("confirmRemove");
    assert.deepEqual({...sent[1]},{id:"2",action:"forget",value:"old",path:"/old"});
});
