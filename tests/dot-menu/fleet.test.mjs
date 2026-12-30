import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";

test("首页和客户端页全开时隐藏补开按钮，退出一个后可以批量补开", () => {
    const desktop = {settings:{bindings:{a:"main", b:"work", c:"work", d:"paused"}},
        profiles:{main:"/main",work:"/work",paused:"/paused"},running:["main","work"],starting:[]};
    const targets = ["a","b","c","d"].map(repo => ({repo,enabled:repo!=="d"}));
    const listeners = {}, sent = [];
    const view = {live:{desktop,browser:{targets}},window:{},escapeText:String,icon:()=>"",
        document:{addEventListener:(key,fn)=>{listeners[key]=fn;}},
        send:(channel,request)=>sent.push({channel,...request})};
    runInNewContext(readFileSync(new URL("../../scripts/dot-menu/fleet.js",import.meta.url),"utf8"),view);
    for (const page of ["","clients"]) {
        runInNewContext("fleetPage="+JSON.stringify(page),view);
        desktop.running=["main","work"];
        assert.match(view.fleetHeader(), /客户端 2\/2/);
        assert.doesNotMatch(view.fleetHeader(), /data-fleet="start"/);
        desktop.running.pop();
        assert.match(view.fleetHeader(), /客户端 1\/2/);
        assert.match(view.fleetHeader(), /data-fleet="start"[^>]*>补开 1 个/);
        desktop.starting=["work"];
        assert.match(view.fleetHeader(), /disabled[^>]*>启动中/);
        desktop.starting=[];
    }
    for (const id of ["","a"]) listeners.click({target:{closest:()=>({dataset:{fleet:"start",id}})}});
    assert.deepEqual(sent,[{channel:"desktop",action:"start"},{channel:"desktop",action:"start",repo:"a"}]);
});

test("只统计开启派单且正式关联的网页，客户端全开时仍能补开、单独重试", () => {
    const targets=[{repo:"a"},{repo:"b",enabled:true},{repo:"c",enabled:false},{repo:"d"}];
    const desktop={settings:{bindings:{a:"main",b:"main",d:"main"}},profiles:{main:"/main"},running:["main"],starting:[]};
    const links=["a","b","c","web:extra"].map(repo=>({repo,token:repo,profile:repo}));
    const ready={kind:"ready",checked:101,monitoring:true,room:"room"};
    const browser={targets,links,draft:{repo:"d"},checks:{},chromeStarted:100,
        reports:{a:ready,b:{...ready,checked:99}}};
    const listeners={},sent=[];
    const view={live:{desktop,browser},window:{},escapeText:String,icon:()=>"",profileOf:()=>({installed:true}),
        document:{addEventListener:(key,fn)=>{listeners[key]=fn;}},
        send:(channel,request)=>sent.push({channel,...request})};
    runInNewContext(readFileSync(new URL("../../scripts/dot-menu/fleet.js",import.meta.url),"utf8"),view);
    assert.match(view.fleetHeader(),/客户端 1\/1.*网页检查 1\/2.*一键补开/);
    browser.reports.b={...ready,monitoring:false};
    assert.match(view.fleetHeader(),/网页检查 1\/2/);
    browser.reports.b=ready;
    assert.doesNotMatch(view.fleetHeader(),/data-fleet="start"/);
    browser.extensionVersion="0.5.1";
    assert.match(view.fleetHeader(),/网页检查 0\/2.*一键补开/);
    ready.version=browser.extensionVersion;
    assert.doesNotMatch(view.fleetHeader(),/data-fleet="start"/);
    browser.chromeStarted=0;
    assert.match(view.fleetHeader(),/网页检查 0\/2.*一键补开/);
    browser.chromeStarted=100;
    browser.checks.a={outcome:"checking",since:102};
    assert.match(view.fleetHeader(),/disabled[^>]*>检查中/);
    browser.checks.a.outcome="unknown";
    assert.equal(view.webHealth(links[0]).label,"未收到插件回应");
    browser.reports.a={...ready,checked:103};
    assert.equal(view.webHealth(links[0]).ready,true);
    browser.reports.b={...ready,kind:"login"};
    assert.match(view.webHealth(links[1]).label,/需要登录/);
    listeners.click({target:{closest:()=>({dataset:{fleet:"checkWeb",id:"b"}})}});
    assert.deepEqual(sent,[{channel:"desktop",action:"checkWeb",repo:"b"}]);
    desktop.settings.bindings={};
    assert.match(view.fleetHeader(),/客户端待绑定.*网页检查 1\/2.*一键补开/);
    targets.forEach(t=>{t.enabled=false;});
    assert.doesNotMatch(view.fleetHeader(),/网页检查|data-fleet="start"/);
});

test("设置摘要按启用、可更新和菜单显示分别计数，未核实数据不显示为零单", () => {
    const targets=[{repo:"one"},{repo:"two",enabled:false}];
    const live={accounts:targets.map(t=>({...t,items:[]})),display:{limit:3},
        browser:{targets,links:[],reports:{}},desktop:{settings:{serial:true},running:["main"]}};
    const view={live,document:{addEventListener(){}},window:{},profileOf:()=>({installed:true})};
    for(const file of ["tickets.js","attention.js","fleet.js"]){
        runInNewContext(readFileSync(new URL("../../scripts/dot-menu/"+file,import.meta.url),"utf8"),view);
    }
    const summary=view.settingsSummary();
    assert.equal(summary.accounts,"1 个账号参与派单");
    assert.equal(summary.display,"显示 2 个账号");
    assert.equal(summary.clients,"1 个运行中");
    assert.equal(summary.energy,"逐个启动");
    assert.equal(summary.rules,"0 个账号可更新");
    assert.equal(summary.stats,"今天 0 单");
    live.browser.links=[targets[0]];
    live.browser.reports.one={kind:"ready",room:"example",questions:1,approvals:0};
    live.display.limit=1;
    live.accounts[0].pending=1;
    const changed=view.settingsSummary();
    assert.equal(changed.stats,"数据待核实");
    assert.equal(changed.rules,"1 个账号可更新");
    assert.equal(changed.inbox,"1 项待处理");
    assert.equal(changed.display,"显示 1 个账号");
});
