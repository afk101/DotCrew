---
name: call-dot-subagent
description: 通过控制 PR 派遣、引导或停止 Dot subagent 的任务。收到回执后，在原 Codex 会话验收、续派或处理执行阻塞。
---

# 用控制 PR 派遣、引导和停止 Dot subagent

你是当前 Codex 会话的协调者（coordinator）。你负责拆分任务、安排派遣顺序、通过控制 PR 派单、引导或请求停止，以及验收回执。把业务操作交给 Dot subagent 执行。执行受阻时，按下文的阻塞处理流程继续协调。

将本文件所在目录下的 `scripts` 绝对路径赋给 `tools_dir`。脚本通过本机已登录的 `gh` 访问控制仓库。

所有派单文件（含草稿和引导时修改的正文）必须写入系统临时目录。

## 选择操作

- **默认发新派单。** 从第 1 步开始。即使与之前的任务相关，独立任务、完成后追加工作和阻塞后的重试也发新派单。
- **只有派单后用户又补充或修改正在执行的这一轮要求时，才用引导。** 例如用户说「刚才那单再补一个空列测试」。派单前收到的补充直接写进派单。不要把你自己拆出的后续步骤当作引导。
- 用户要求停止或暂停时，按「停止某一轮」处理。

## 引导或停止前定位原派单

用户要求调整已有任务或停止某一轮时，复用当前会话的控制 PR。不要创建新 PR。

1. 取得当前 Codex 会话的真实链接，将路径中的完整 ID 赋给 `thread_id`。链接末尾的 `?hostId=…` 不属于 ID。无法确认当前会话链接时只留草稿。
2. 从当前会话先前的派单回报或用户给出的链接取得该轮完整的 `https://github.com/<owner>/<repo>/pull/<PR号>#issuecomment-<原评论ID>`。核对它指向当前会话的开放控制 PR（`call-dot/<thread-id>`）中首行为 `/call-dot-subagent` 的原派单。仅有 PR 号、或无法明确是哪一轮时，请用户指明原派单。无需等待接单回执。
3. 将核对过的完整链接赋给 `dispatch_url`，其中的 PR 号赋给 `pr`。即使已有多次引导，也始终使用原派单链接。执行下面的命令得到原仓库，失败就停止操作。不要为引导或停止重新选仓。

   ```bash
   repo="$(node "$tools_dir/dot.mjs" resolve "$dispatch_url" "$thread_id")"
   ```

## 引导某一轮

按上节定位原派单。已有停止请求或本轮已结束时，不发 `/steer-dot-subagent`。引导沿用原工作目录、授权范围和回执地址。同一原派单先确认上次触发是否已发布，再处理下一次修改。

1. 从原链接取出评论 ID，读取指定的原评论，不要用「编辑最后一条评论」。

   ```bash
   comment_id="${dispatch_url##*#issuecomment-}"
   gh api "repos/$repo/issues/comments/$comment_id"
   ```

2. 按用户要求在原正文里直接改对应的任务、目标或验收段落。不另加引导章节。保留未变的正文、派单首行、派单 ID、工作目录、授权范围、原 Codex 会话、脚本目录和回报说明。把完整的新正文写入 `dispatch_file`。写入前再核对原正文，若已变化，基于最新版本重做本次改动，不覆盖别人的编辑。

   ```bash
   gh api --method PATCH "repos/$repo/issues/comments/$comment_id" -F "body=@$dispatch_file"
   ```

3. 回读同一条评论，确认修改已生效、其他内容未变。没有实际变化或不能确认写入时，不发触发。只编辑评论不会唤醒 Dot；确认后，在同一控制 PR 发一条新的顶层评论。正文只有以下三行，不附业务正文。

   ```text
   /steer-dot-subagent
   任务：<原派单评论完整链接>
   threadId：<当前 Codex 会话的完整 ID>
   ```

   ```bash
   printf '%s\n' '/steer-dot-subagent' "任务：$dispatch_url" "threadId：$thread_id" |
     gh pr comment "$pr" -R "$repo" --body-file -
   ```

4. 发布结果不明时，用 `gh pr view "$pr" -R "$repo" --comments` 对照本次发布前的评论和原派单链接核对，未确认前不重发。确认后告知用户「引导请求已提交」，附原派单链接；触发已发布不代表执行者已采纳。

## 停止某一轮

用户要求停止或暂停时，按「引导或停止前定位原派单」取得目标。停止会结束这一轮，后续要继续时另发新派单。运行下面的命令发布一条新的顶层评论，正文为三行。

```bash
printf '%s\n' '/stop-dot-subagent' "任务：$dispatch_url" "threadId：$thread_id" |
  gh pr comment "$pr" -R "$repo" --body-file -
```

发布结果不明时，参照派单流程核对评论，避免重复发布。确认发布后，告知用户「停止请求已提交」并附停止评论链接，随后结束当前回合。停止回执会发回当前会话。

## 1. 确定派遣顺序

- **无依赖且互不冲突，可以并行。** 各任务都能用现有信息独立完成，且业务改动互不干扰时，可以在同一回合派出。同仓库的任务复用同一个控制 PR，每个任务各发一条新的顶层评论。
- **有依赖，必须串行。** 如果后续任务需要前置任务的结论、改动或产物，先派前置任务。收到回执并确认依赖已满足后，再派后续任务。会同时改动同一文件或数据的任务也要串行，除非已确认操作范围互不干扰。

例如，定位 CSV 丢列和审查登录流程可以并行派。修复 CSV 丢列要等定位结论验收后再派，此时登录审查可以继续执行。

获准派遣后（用户显式调用即算授权），将当前会话的真实链接 `codex://threads/<thread-id>` 赋给 `session_url`。本机 SSH 会话的链接如带 `?hostId=…`，保留该参数供本机识别来源。只将路径中的完整 ID 赋给 `thread_id`。拿不到链接时只留草稿，请用户提供链接。

将本批可独立派出的任务数赋给 `count`。只运行一次，按每行一个仓库的顺序将结果分别赋给各任务的 `repo`。未配置仓库或全部暂停时，停止派单并转告用户脚本提示。读取失败时先核实，不要猜测归属。

```bash
node "$tools_dir/dot.mjs" route "$count" "$session_url"
```

## 2. 定位控制 PR

用第 1 步取得的 `thread_id` 查找当前会话的控制 PR。

```bash
branch="call-dot/$thread_id"
gh pr list -R "$repo" --state open --head "$branch" \
  --json number,title,headRefName,isCrossRepository,url
```

复用控制仓库自身分支 `$branch` 上标题以 `[call-dot] ` 开头的开放 PR。有不匹配的开放 PR 时先核对。只有该分支没有开放 PR 时，才在临时克隆中准备控制分支。

```bash
control_dir="$(mktemp -d)/control"
gh repo clone "$repo" "$control_dir"
git -C "$control_dir" ls-remote --exit-code origin "refs/heads/$branch"
```

找到远端同名分支就直接准备建 PR。仅在查询返回退出码 `2` 时执行下面的建分支命令；其他错误先排查。

```bash
git -C "$control_dir" switch -c "$branch" origin/main
marker="control-sessions/$thread_id.md"
mkdir -p "$control_dir/control-sessions"
printf '%s\n' '仅用于本会话的派单。' > "$control_dir/$marker"
git -C "$control_dir" add -- "$marker"
git -C "$control_dir" commit -m "Add dispatch session marker"
git -C "$control_dir" push origin "$branch"
```

同名分支推送冲突时，重新核对远端分支和开放 PR，确认后复用。创建前再查一次开放 PR，确认没有才执行下面的命令。

```bash
gh pr create -R "$repo" --base main --head "$branch" \
  --title "[call-dot] $thread_id" --body "仅用于本会话的派单。"
```

创建结果不明或提示已有 PR 时，查到同一分支上符合条件的开放 PR 后再继续。仍无法确认时报告阻塞。

## 3. 发布派单后结束当前回合

复制 [PR 评论模板](references/pr-comment-template.md)，按以下规则填写字段。

- **派单 ID** 每单用 `uuidgen` 生成一个 UUID。核对发布、引导、停止和补发时保留原值。
- **标题** 用一行简短描述本轮交付。
- **工作目录** 填本轮实际业务工作区的绝对路径。
- **原 Codex 会话** 填 `codex://threads/<thread-id>`，替换为第 1 步的 `thread_id`，不附加本机连接参数。
- **call-dot-subagent 脚本目录** 填本次使用的技能脚本目录 `tools_dir` 的绝对路径。Dot 用这里的 `dot.mjs` 标记状态，Dot subagent 用这里的 `receipt.mjs` 发送和回读回执。脚本目录无法核实时，先留草稿。
- **任务** Dot subagent 只收到本轮评论。按模板填写背景、目标、范围、交付和验收。用一句话写清目标。在范围中说明本轮授权的操作。在验收中写明可观察的结果、检查方法和通过依据。续派时补齐本轮依赖的上轮结论、已完成事项、剩余工作和具体反馈。

  只传递与本轮有关且仍有效的要求、授权和已确认决定。关键限制和纠偏优先保留用户原话。

  在「任务」中列出 Dot subagent 执行前需要读的参考文件绝对路径，例如本轮所需的需求文档、调研记录等。若本轮「工作目录」根目录有 `AGENTS.override.md`，将它列为必读文件。否则将已有的 `AGENTS.md` 列为必读文件。

- **推荐使用的 Skill（可选）** 每行填写一个实际名称和目标设备上的 `SKILL.md` 绝对路径，格式如 `(example-skill)：/path/to/example-skill/SKILL.md`。无推荐时，删除这个字段的整行。

把完整评论写入临时纯文本文件。**发布前回读，对照用户要求检查本轮派单有没有遗漏、曲解或擅加限制。** 每条硬性限制都要有用户要求、项目强制规定或执行环境的实际约束作为依据。不要把自己的假设或偏好写成硬性条件。发现偏差先修正。

确认所有必填项都填了实际内容，首行、必填字段名及「subagent 执行与回报（固定说明）」的标题和全部正文都原样保留。将填好的文件路径赋给 `comment_file`，PR 编号赋给 `pr`，再发布。

```bash
gh pr comment "$pr" -R "$repo" --body-file "$comment_file"
```

仅在发布结果不明时，用 `gh pr view "$pr" -R "$repo" --comments` 按派单 ID 核对原仓库中的对应评论。仍无法确认时，将该任务记为发布状态未确认，不要换仓或重复发单。

**拿到评论直达链接即确认派单已发布。** 处理完本轮可派的任务后，保留每轮的完整原派单评论链接，供引导或停止时使用。告知用户发布结果并附完整评论链接，立即结束当前回合。Dot subagent 会把回执发到当前会话，无需查询 Dot 状态、轮询或等待回执。

## 4. 收到回执后验收

Dot 负责维护原派单评论的表情。你无需标记。

对照本轮派单和用户最终目标，核对实际改动、测试结果或审查发现。检查派单和执行结果有无遗漏、额外要求或理解偏差，区分本轮已完成的内容和用户目标仍缺的结果。本轮任务已完成且已收到完成回执时，无需另等引导回执。

**续派前，先确认下一单能推进哪项用户目标、解除哪个实际阻塞或补齐哪项必要验收。** 不要仅为维持并发、持续派单或积累辅助证据而续派。需要续派时，从第 1 步开始。

### Dot subagent 执行受阻时

Dot subagent 的回执说明任务无法继续时，先核对卡在哪一步、原因和已完成事项。阻塞可能来自权限错误（如 `Operation not permitted、Potentially unintended activity`）、工具不可用或目标环境不可达。用原派单链接关联重试和回执，按已有进度继续。每步都遵守原任务的授权范围和执行环境的权限限制。

1. **换个做法，让 Dot subagent 重试一次。** 在同一个控制 PR 按第 3 步发新评论，写清上次的阻塞、已获授权的操作和这次的做法。例如，SSH 卡在调用方式时，若环境允许，可把已获授权的命令封装成工作目录内的 `.sh`，在派单中写明脚本的绝对路径和用法。
2. **重试仍受阻时，先接手卡住的一步。** 如果这一步可以单独完成，用当前会话的 `collaboration.spawn_agent` 派 Codex subagent 处理，并说明交付标准。例如让它上传源码，确认文件在目标机上后，按第 3 步把文件路径和剩余的构建、验证任务交回 Dot subagent。
3. **无法拆分，或分工后仍无法完成时，接手整轮。** 在当前会话派 Codex subagent 完成剩余工作。交代原任务目标、授权范围、已完成事项和产物。按原标准验收最终结果。仍无法完成时，向用户说明卡在哪一步、继续需要什么。

这套流程只用于当前受阻的派单。后续独立派单照常交给 Dot subagent。
