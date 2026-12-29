// Chrome 在指定网页内运行此函数。主对话可处理审批和问题卡，返回值只包含计数和界面状态。
export async function scanChatGPTPage(expectedURL, {
    readApprovals, actionDefaults, roomPath, groupLabels, choiceSelector, controls, signInSelector, draftSelector
}) {
    if (location.href !== expectedURL || document.readyState === "loading") return null;
    if (!navigator.onLine) return {offline: true};

    function rendered(node) {
        return node?.isConnected && !node.closest('[hidden], [aria-hidden="true"]') && node.getClientRects().length > 0;
    }

    // 登录提示必须在网页自身的界面上。对话正文里的登录链接不能当作登录状态。
    const signInRequired = Array.from(document.querySelectorAll(signInSelector))
        .some(node => rendered(node) && !node.closest(controls.messageSelector));
    if (signInRequired) return {signInRequired};
    if (!readApprovals) {
        // 入口只接受页面给出的唯一主对话链接。历史消息链接和跨站链接不纳入候选。
        const route = new RegExp(roomPath);
        const rooms = new Set();
        for (const link of document.links) {
            if (!URL.canParse(link.href)) continue;
            const destination = new URL(link.href);
            if (rendered(link) && !link.closest(controls.messageSelector) && destination.origin === location.origin &&
                route.test(destination.pathname) && !destination.search && !destination.hash) rooms.add(destination.href);
        }
        return {roomURL: rooms.size === 1 ? rooms.values().next().value : undefined};
    }

    const {
        messageSelector, groupSelector, questionGroupSelector, questionChoiceSelector, optionLabelSelector,
        dialogSelector, dotProfileTitle, alwaysAllowLabels, settleMilliseconds
    } = controls;
    const groups = (root = document) => Array.from(root.querySelectorAll(groupSelector))
        .filter(group => group.closest(messageSelector) && groupLabels.includes(group.getAttribute("aria-label")));
    const messageIdOf = group => group.closest(messageSelector)?.getAttribute("data-message-id");
    const questionGroups = (root = document) => Array.from(root.querySelectorAll(questionGroupSelector))
        .filter(group => messageIdOf(group) && !groupLabels.includes(group.getAttribute("aria-label")));
    function isDotProfilePanel(dialog) {
        // 资料面板也使用 dialog 角色。用非模态标记和面板自身的标题识别，其他弹窗仍参与审批判断。
        if (dialog.getAttribute("aria-modal") !== "false") return false;
        const title = document.getElementById(dialog.getAttribute("aria-labelledby") ?? "");
        return title != null && dialog.contains(title) && title.textContent.trim() === dotProfileTitle;
    }
    const dialogs = () => Array.from(document.querySelectorAll(dialogSelector))
        .filter(dialog => rendered(dialog) && !isDotProfilePanel(dialog));
    const disabled = button => button.matches(':disabled, [aria-disabled="true"]');
    const busy = button => button.getAttribute("aria-busy") === "true";
    const pressed = button => button.getAttribute("aria-pressed") === "true";
    const settled = button => pressed(button) && disabled(button) && !busy(button);
    const questionSubmitting = group => busy(group) || Boolean(group.querySelector('[aria-busy="true"]'));

    const isAlwaysAllow = text => alwaysAllowLabels.includes(text.trim());

    function alwaysAllowOption(group) {
        // 字母快捷键与勾选图标是独立节点，读取网页专门用于选项文案的元素。
        const matches = Array.from(group?.querySelectorAll(choiceSelector) ?? []).filter(button =>
            isAlwaysAllow(button.querySelector(optionLabelSelector)?.textContent ?? button.textContent));
        return matches.length === 1 ? matches[0] : undefined;
    }

    function currentGroup({element, messageId}, matchingGroups = groups) {
        if (element?.isConnected) return element;
        // 消息重绘后按站点的消息标识重新定位同一张卡，避免按位置误认其他请求。
        if (!messageId) return;
        const rows = document.querySelectorAll(`${messageSelector}[data-message-id="${CSS.escape(messageId)}"]`);
        if (rows.length !== 1) return;
        const matches = matchingGroups(rows[0]);
        return matches.length === 1 ? matches[0] : undefined;
    }

    function approved(card) {
        const button = alwaysAllowOption(currentGroup(card));
        return Boolean(button && settled(button));
    }

    function waitFor(check) {
        const immediate = check();
        if (immediate) return Promise.resolve(true);
        // React 回写选项或挂载弹窗后立即继续，超时则让后面的卡进入本轮处理。
        return new Promise(resolve => {
            const complete = result => {
                observer.disconnect();
                clearTimeout(timeout);
                resolve(Boolean(result));
            };
            const observer = new MutationObserver(() => {
                if (check()) complete(true);
            });
            const timeout = setTimeout(() => complete(check()), settleMilliseconds);
            observer.observe(document.body, {attributes: true, childList: true, subtree: true});
        });
    }

    // 在隔离环境内每次点击前读取开关。独立网页测试不传扩展配置时沿用原行为。
    async function enabled(key) {
        if (!actionDefaults) return true;
        const saved = await chrome.storage.local.get(actionDefaults);
        return saved[key] === true;
    }

    async function submitConfirmation() {
        if (!await enabled("autoAllow")) return false;
        if (location.href !== expectedURL) return false;
        const visible = dialogs();
        if (visible.length !== 1) return false;
        const [dialog] = visible;
        // 二次确认由审批表单提交。弹窗标题取决于请求类型，提交按钮沿用原选项文案。
        const submits = Array.from(dialog.querySelectorAll('button[type="submit"]')).filter(rendered);
        if (submits.length !== 1) return false;
        const [button] = submits;
        if (!button.form || !dialog.contains(button.form) || !isAlwaysAllow(button.textContent) || disabled(button) || busy(button)) return false;
        button.click();
        return waitFor(() => dialogs().length === 0);
    }

    async function approveCards() {
        let confirmed = 0;
        const candidates = groups().flatMap(element => {
            const option = alwaysAllowOption(element);
            if (!option || disabled(option) || busy(option)) return [];
            // 点击前保存消息标识，选项组单独重绘时旧节点也能对应回原消息。
            return [{element, messageId: messageIdOf(element)}];
        });
        if (dialogs().length) {
            if (!candidates.length || !await submitConfirmation()) return confirmed;
            await waitFor(() => candidates.some(approved));
        }
        for (const card of candidates) {
            if (!await enabled("autoAllow")) break;
            if (location.href !== expectedURL || dialogs().length) break;
            if (approved(card)) {
                confirmed += 1;
                continue;
            }
            const group = currentGroup(card);
            const option = alwaysAllowOption(group);
            if (!rendered(option) || disabled(option) || busy(option) || group.querySelector('[aria-busy="true"]')) continue;

            option.click();
            await waitFor(() => approved(card) || dialogs().length > 0);
            if (dialogs().length) {
                if (!await submitConfirmation()) break;
                await waitFor(() => approved(card));
            }
            if (approved(card)) confirmed += 1;
        }
        return confirmed;
    }

    function questionAnswered(card) {
        const group = currentGroup(card, questionGroups);
        const first = group?.querySelector(questionChoiceSelector);
        return Boolean(first && settled(first) && !questionSubmitting(group));
    }

    async function answerQuestions() {
        let confirmed = 0;
        const messageIds = new Set(questionGroups().map(messageIdOf));
        // Chrome 的扩展脚本在同一页复用隔离环境，按消息标识记住尝试，避免提交未确认或卡片重绘时再点一次。
        const attempts = globalThis.dotQuestionAttempts ??= new Set();
        for (const messageId of messageIds) {
            if (!await enabled("autoAnswer")) break;
            if (location.href !== expectedURL || dialogs().length) break;
            if (attempts.has(messageId)) continue;

            const card = {messageId};
            const group = currentGroup(card, questionGroups);
            const choices = Array.from(group?.querySelectorAll(questionChoiceSelector) ?? []);
            const [first] = choices;
            // 先取网页原有的第一项。首项不可用时留给用户处理。
            if (!rendered(first) || getComputedStyle(first).visibility !== "visible" || disabled(first) ||
                first.getAttribute("aria-pressed") !== "false" ||
                choices.some(pressed) || questionSubmitting(group)) continue;

            attempts.add(messageId);
            first.click();
            await waitFor(() => questionAnswered(card) || dialogs().length > 0);
            if (questionAnswered(card)) confirmed += 1;
        }
        return confirmed;
    }

    const confirmed = await approveCards() + await answerQuestions();
    const hasMessages = Array.from(document.querySelectorAll(messageSelector)).some(rendered);
    const dialog = dialogs().length > 0;
    const hasDraft = Array.from(document.querySelectorAll(draftSelector))
        .some(node => rendered(node) && (node.value ?? node.textContent).trim().length > 0);
    let approvals = 0, questions = 0;
    let submitting = false;
    for (const group of groups().filter(rendered)) {
        const choices = Array.from(group.querySelectorAll(choiceSelector)).filter(rendered);
        if (choices.some(busy)) submitting = true;
        // 历史卡的选项全部禁用。只把仍能作出决定的审批组计为待处理。
        if (choices.some(choice => !disabled(choice))) approvals += 1;
    }
    for (const group of questionGroups().filter(rendered)) {
        const choices = Array.from(group.querySelectorAll(questionChoiceSelector)).filter(rendered);
        if (questionSubmitting(group)) submitting = true;
        if (!choices.some(settled) && choices.some(choice => !disabled(choice))) questions += 1;
    }
    return {ready: hasMessages, pending: approvals + questions, approvals, questions, submitting, dialog, hasDraft, confirmed};
}
