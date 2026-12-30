import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";

function menu(accounts, browser, document = {addEventListener() {}}) {
    const context = {
        live: {accounts,browser},
        document, window: {},
        profileOf: link => link.profile
    };
    for (const file of ["tickets.js", "attention.js"]) {
        runInNewContext(readFileSync(new URL("../../scripts/dot-menu/"+file, import.meta.url), "utf8"), context);
    }
    return context;
}

const now=new Date(2026,11,26,12);
const minutesAgo=n=>new Date(+now-60000*n).toISOString();
const sample=(status,url,session="codex://threads/abc")=>({url,task:url,created:minutesAgo(30),status,session});

test("确认后从待接单数量和筛选中移除，旧单能找回，恢复提醒后重新计入", () => {
    const dot={name:"Dot",repo:"team/dot",capacity:6,tracked:2,pending:0,running:0,queued:0,waiting:2,
        items:[sample("waiting","one")],olderItems:[sample("waiting","two")],acknowledged:["one","two"]};
    const view=menu([dot]);
    Object.assign(view,{strategyIcons:{},manualMode:()=>false,ghostConfig:{forms:["默认"]},
        matchMedia:()=>({addEventListener(){}}),guidePage:"editor",renderGuide(){},deferUpdate:()=>false});
    const read=file=>readFileSync(new URL("../../scripts/dot-menu/"+file,import.meta.url),"utf8");
    runInNewContext(read("usage.js"),view);
    runInNewContext(read("index.html").split("<script>")[1].split("</script>")[0],view);
    view.window.setLive({accounts:[dot],display:{}});
    const list=status=>{
        view.selectFilter(status);
        return [...view.timeline(dot).matchAll(/data-ticket="([^"]+)"/g)].map(m=>m[1]);
    };
    assert.doesNotMatch(view.account(0,0),/待接单/);
    assert.deepEqual(list("waiting"),[]);
    assert.deepEqual(list("acknowledged"),["one","two"]);
    assert.deepEqual(list("all"),["one"]);
    assert.doesNotMatch(view.sessionsPage(),/待接单/);
    assert.match(view.sessionsPage(),/已确认/);
    assert.doesNotMatch(view.usageTip(0),/待接单 2/);

    dot.acknowledged=["one"];
    dot.overdue=["two"];
    assert.match(view.account(0,0),/待接单 1/);
    assert.match(view.usageTip(0),/待接单 1/);
    assert.deepEqual(list("waiting"),["two"]);
    assert.deepEqual(list("overdue"),["two"]);
    assert.deepEqual(list("acknowledged"),["one"]);
    assert.equal(dot.waiting,2);
    assert.equal(dot.items[0].status,"waiting");
});

test("跨账号汇总保留旧单，隐藏已确认的长任务和过期网页数据", () => {
    const first={items:[],olderItems:[sample("exited","one")]};
    const second={items:[sample("running","two"),sample("waiting","three")],longRuns:["two"],overdue:["three"]};
    const browser={links:[{repo:"b",profile:"Profile 1"}],reports:{b:{kind:"ready",approvals:1,questions:2}}};
    const view=menu([first,second],browser);
    const alerts=()=>view.attentionItems().map(a=>a.kind).join(",");
    assert.equal(alerts(),"exited,web,overdue,slow");
    assert.equal(view.webPending(browser.reports.b),"待审批 1 · 待回答 2");
    first.error=true;
    browser.reports.b.kind="waiting";
    second.mutedRuns=["two"];
    assert.equal(alerts(),"overdue");
    delete browser.reports.b;
    second.overdue=[];
    assert.equal(alerts(),"");
});

test("分组按完整会话链接，对同一 PR 的不同轮次独立计数", () => {
    const first={items:[sample("received","one"),sample("running","two")]};
    const second={items:[sample("exited","three"),sample("received","four","codex://threads/def")]};
    const groups=menu([first,second]).sessionRows();
    assert.equal(groups.size,2);
    assert.equal(groups.get("codex://threads/abc").length,3);
});

test("统计按派单所在本地自然日计算，缺时间、时间倒置、断线和越界记录不混入样本", () => {
    const first={items:[
        {...sample("received","1"),startedAt:minutesAgo(28),receivedAt:minutesAgo(12)},
        {...sample("running","2"),startedAt:minutesAgo(31)},
        {...sample("received","3"),created:minutesAgo(1440)},
        {...sample("received","4"),created:minutesAgo(1440*7)}
    ]};
    const accounts=[first,{error:true,items:[sample("running","5")]}];
    const {statistics}=menu(accounts);
    const week=statistics(accounts,7,now);
    assert.deepEqual([...week.totals],[0,0,0,0,0,1,2]);
    assert.deepEqual([...week.starts],[120000]);
    assert.deepEqual([...week.receipts],[1080000]);
    assert.deepEqual([...statistics(accounts,1,now).totals],[2]);
});

test("右键打开历史派单菜单，仅运行中可标记为已回执，过期或重复操作不显示入口",()=>{
    const job=sample("running","old");
    const dot={items:[],olderItems:[job]};
    let rightClick,shown,prevented=false;
    const anchor={getBoundingClientRect:()=>({right:400,bottom:240})};
    const row={dataset:{ticket:job.url},querySelector:()=>anchor};
    const view=menu([dot],undefined,{
        addEventListener:(type,listener)=>{if(type==="contextmenu")rightClick=listener},
        querySelector:()=>null,
        createElement:()=>({dataset:{},style:{},offsetHeight:210,querySelector:()=>({focus(){}})})
    });
    view.window.getSelection=()=>null;
    Object.assign(view,{selected:0,guidePage:"",innerWidth:432,innerHeight:510,
        icon:()=>"",escapeText:String,sessionLink:()=>"", $:()=>({append:el=>{shown=el.innerHTML}})});
    const open=()=>{
        rightClick({target:{closest:()=>row},preventDefault(){prevented=true}});
        return shown;
    };
    assert.match(open(),/标记为已回执/);
    assert.ok(prevented);
    for(const status of ["received","waiting","queued","unknown","exited"]){
        job.status=status;
        assert.doesNotMatch(open(),/标记为已回执/);
    }
    job.status="running";
    dot.error=true;
    assert.doesNotMatch(open(),/标记为已回执/);
    dot.error=false;
    view.live.updatingTickets=[job.url];
    assert.doesNotMatch(open(),/标记为已回执/);
});

test("收件箱按仓库筛选派单和网页待办，归档单独计数，账号移除后显示全部", () => {
    const accounts=[{repo:"a",name:"甲"},{repo:"b",name:"乙"}];
    const view=menu(accounts);
    view.live.desktop={};
    Object.assign(view,{icon:()=>"",escapeText:String,fleetGhost:()=>"",fleetButton:()=>"",
        alertCard:row=>row.text,showHistory:false,inboxEntries:history=>{
            assert.equal(history,true);
            return [{link:{repo:"b"},text:"归档记录"}];
        }});
    const items=[{dot:accounts[0],text:"第一条"},{link:accounts[1],text:"第二条"},{link:{repo:"web"},text:"独立网页"}];
    const panel=()=>view.attentionPanel(items);
    assert.match(panel(),/aria-label="全部 3"/);
    runInNewContext('inboxRepo="b"',view);
    accounts.reverse();
    assert.match(panel(),/aria-pressed="true" aria-label="乙 1"/);
    assert.match(panel(),/第二条/);
    assert.doesNotMatch(panel(),/第一条|独立网页/);
    view.showHistory=true;
    assert.match(panel(),/aria-label="全部 1"/);
    assert.match(panel(),/归档记录/);
    assert.doesNotMatch(panel(),/第二条/);
    accounts.shift();
    assert.match(panel(),/aria-pressed="true" aria-label="全部 1"/);
});
