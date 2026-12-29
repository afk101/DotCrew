import {readFileSync} from "node:fs";
import {threadMessages, threadQueue} from "./thread.mjs";

async function main(args) {
    const [thread, task, file] = args;
    if (thread === "--queue") {
        if (args.length !== 2 || !task) throw new Error("用法：node receipt.mjs --queue <原会话 ID>");
        console.log(JSON.stringify(await threadQueue(task), null, 2));
        return;
    }
    if (!task || args.length > 3) throw new Error("用法：node receipt.mjs <原会话 ID> <消息 ID> [回执文件]");
    const text = file ? readFileSync(file, "utf8") : undefined;
    const result = await threadMessages(thread, task, text);
    console.log(file ? result : JSON.stringify(result));
}

try {
    await main(process.argv.slice(2));
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
