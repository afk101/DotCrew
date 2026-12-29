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
