import {parseArgs} from "node:util";
import {threadMessages} from "../../.agents/skills/call-dot-subagent/scripts/thread.mjs";

async function main() {
    const {values} = parseArgs({options: {thread: {type: "string"}, "client-id": {type: "string"}}});
    if (!values.thread) {
        throw new Error("用法：node scripts/dot-router/read-thread.mjs --thread <ID> [--client-id <消息ID>]");
    }
    console.log(JSON.stringify(await threadMessages(values.thread, values["client-id"]), null, 2));
}

main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
