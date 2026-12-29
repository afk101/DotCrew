import {createHash} from "node:crypto";
import {existsSync, mkdirSync, readFileSync, realpathSync, renameSync, symlinkSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {homedir} from "node:os";
import {fileURLToPath} from "node:url";
import {dotLandingPage, nativeHost} from "../dot-approval-web/config.js";
import {configDir, configFile} from "../../.agents/skills/call-dot-subagent/scripts/config.mjs";

const bundle = realpathSync(process.argv[2]);
const chrome = join(homedir(), "Library/Application Support/Google/Chrome");
const hosts = join(chrome, "NativeMessagingHosts");
const directory = realpathSync(process.env.DOTCREW_EXTENSION_DIR || fileURLToPath(new URL("../dot-approval-web", import.meta.url)));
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
writeFileSync(join(bundle,"Contents/Resources/extension.json"), JSON.stringify({
    directory, origin, id, dotLandingPage, configFile
}));
writeFileSync(join(hosts,nativeHost + ".json"), JSON.stringify({
    name:nativeHost, description:"Dot 网页审批状态", type:"stdio",
    path:join(bundle,"Contents/MacOS/DotLink"), allowed_origins:[origin]
}));
