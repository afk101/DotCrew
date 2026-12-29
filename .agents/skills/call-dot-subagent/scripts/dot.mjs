import {api, markReceived, plan, planManual, report, resolve, routingConfig, withdraw} from "./github.mjs";

async function main([command, arg, thread, taskOrStatus]) {
    // 暂停只阻止新单。查询、引导、停止和补发仍能找到原仓库。
    const {dots:configured, strategy, priority} = routingConfig();
    if (!configured.length) {
        if (command === "status") return console.log("[]");
        throw new Error("尚未配置控制仓库，请在菜单栏「DotCrew」中添加派单账号。");
    }
    const all = command === "route" ? configured.filter(route => route.enabled !== false) : configured;
    if (!all.length) throw new Error("所有派单账号均已暂停，请在菜单栏「账号设置」中开启「参与派单」。");
    if (command === "route") {
        const count = Number(arg ?? 1);
        if (!Number.isSafeInteger(count) || count < 1) throw new Error("派单数量必须是正整数");
        if (thread) {
            const {rememberOrigin} = await import("./origin.mjs");
            rememberOrigin(thread);
        }
        if (all.length === 1) return console.log(Array(count).fill(all[0].repo).join("\n"));
        const {login} = await api("user");
        if (strategy === "manual") all.sort((a,b) => priority.indexOf(a.repo) - priority.indexOf(b.repo));
        const {syncAccounts} = await import("./sync.mjs");
        const loads = await syncAccounts(all,login,{routeOnly:true});
        const select = strategy === "manual" ? planManual : plan;
        return console.log(select(loads, count).join("\n"));
    }
    if (command === "status") {
        const {cachedAccounts,syncAccounts} = await import("./sync.mjs");
        const menu = arg === "--menu";
        const results = menu && thread === "--cached" ? cachedAccounts(all) :
            await syncAccounts(all,(await api("user")).login,{menu,force:thread === "--full" || arg === "--full"});
        if (menu) {
            const {addSessionNames} = await import("./insights.mjs");
            addSessionNames(results);
        }
        return console.log(JSON.stringify(results));
    }
    const {login} = await api("user");
    if (command === "diagnose") {
        const {diagnose} = await import("./insights.mjs");
        console.log(JSON.stringify(await diagnose(arg, thread, taskOrStatus, login)));
    } else if (command === "withdraw") {
        console.log(JSON.stringify(await withdraw(arg, thread, taskOrStatus, login)));
    } else if (command === "mark-received") {
        console.log(JSON.stringify(await markReceived(arg, thread, taskOrStatus, login)));
    } else if (command === "resolve" || command === "report") {
        const {route, job} = await resolve(arg, thread, login);
        if (command === "report") await report(route, job, login, taskOrStatus);
        console.log(route.repo);
    } else {
        throw new Error("使用 route [数量]、status [--menu] [--full]、resolve <链接> <会话>、diagnose、withdraw 或 mark-received <链接> <会话> <派单 ID> 或 report <链接> <会话> <状态>");
    }
}

main(process.argv.slice(2)).catch(error => {
    if (["withdraw","mark-received"].includes(process.argv[2])) {
        const message = error.code || error instanceof SyntaxError ? "无法核实原派单，请检查网络和 gh 登录。" : error.message;
        return console.log(JSON.stringify({error: message}));
    }
    console.error(error.message);
    process.exitCode = 1;
});
