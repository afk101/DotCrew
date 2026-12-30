import {createHash} from "node:crypto";
import {copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, symlinkSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {homedir} from "node:os";
import {fileURLToPath} from "node:url";
import {dotLandingPage, nativeHost} from "../dot-approval-web/config.js";
import {configDir, configFile} from "../../.agents/skills/call-dot-subagent/scripts/config.mjs";

const bundle = realpathSync(process.argv[2]);
const chrome = join(homedir(), "Library/Application Support/Google/Chrome");
const hosts = join(chrome, "NativeMessagingHosts");
const source = realpathSync(fileURLToPath(new URL("../dot-approval-web", import.meta.url)));
const registration = join(bundle,"Contents/Resources/extension.json");
const installed = existsSync(registration) && JSON.parse(readFileSync(registration,"utf8")).directory;
const directory = realpathSync(process.env.DOTCREW_EXTENSION_DIR || installed || source);
const manifest = JSON.parse(readFileSync(join(source,"manifest.json"),"utf8"));

// 旧安装可能从另一份仓库加载插件。保留原目录与扩展 ID，先备份有差异的文件，最后写清单。
function syncExtension() {
    if (directory === source) return;
    const current = JSON.parse(readFileSync(join(directory,"manifest.json"),"utf8"));
    if (current.name !== manifest.name || current.background?.service_worker !== manifest.background.service_worker) {
        throw Error("原目录不是 Dot 网页审批提醒，请核对 DOTCREW_EXTENSION_DIR。");
    }
    const files = readdirSync(source).filter(name => /\.(js|html|css|svg)$/.test(name)).concat("manifest.json");
    const changed = files.filter(name => !existsSync(join(directory,name)) ||
        !readFileSync(join(source,name)).equals(readFileSync(join(directory,name))));
    if (!changed.length) return;
    const backups = join(homedir(),"Library/Application Support/call-dot-subagent/backups");
    mkdirSync(backups,{recursive:true});
    const backup = mkdtempSync(join(backups,"dot-approval-web-"));
    for (const name of changed) {
        if (existsSync(join(directory,name))) copyFileSync(join(directory,name),join(backup,name));
    }
    console.log("原插件文件已备份到",backup);
    for (const name of changed) copyFileSync(join(source,name),join(directory,name));
}
syncExtension();
// Chrome 用未打包插件的绝对目录生成扩展 ID，沿用现有路径，升级不会丢失设置。
const id = createHash("sha256").update(directory).digest("hex").slice(0,32)
    .replace(/./g, c => String.fromCharCode(97 + parseInt(c,16)));
const origin = "chrome-extension://" + id + "/";
const previous = join(homedir(),"Library/Application Support/call-dot-subagent/web/links.json");
const links = join(configDir,"links.json");
if (existsSync(previous) && !existsSync(links)) {
    // 已安装的 Chrome 启动器仍从原路径读关联。保留入口，两边共用同一份配置。
    mkdirSync(configDir, {recursive:true});
    writeFileSync(links, readFileSync(previous), {flag:"wx",mode:0o600});
    const temporary = previous + "." + process.pid;
    symlinkSync(links, temporary);
    renameSync(temporary, previous);
}
mkdirSync(hosts, {recursive:true});
writeFileSync(registration, JSON.stringify({
    directory, origin, id, dotLandingPage, configFile, version:manifest.version
}));
writeFileSync(join(hosts,nativeHost + ".json"), JSON.stringify({
    name:nativeHost, description:"Dot 网页审批状态", type:"stdio",
    path:join(bundle,"Contents/MacOS/DotLink"), allowed_origins:[origin]
}));
