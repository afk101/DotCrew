// 同一浏览器个人资料内只处理唯一的 Dot 主对话。带消息定位的历史页和设置页不参与。
export const dotSite = "https://chatgpt.com";
export const chatgptTabPattern = `${dotSite}/*`;
export const dotLandingPage = `${dotSite}/dots`;
export const dotEntryPath = /^\/dots(?:\/(?:home|start))?\/?$/;
export const dotRoomPath = /^\/dots\/[^/~]+~[^/~]+$/;
export const signInPath = /^\/auth\/(?:login|signup)(?:\/|$)/;
export const dotTabKey = "dotTabId";
export const verifiedDotTabKey = "verifiedDotTabId";
export const dotURLKey = "dotRoomURL";
export const actionDefaults = {autoAllow: true, autoAnswer: true};
export const pollAlarm = "dot-approval-web";
export const logKey = "dotDailyLog";
export const logLimit = 300;
export const logEvents = {
    ready:"主对话可读", login:"需要登录", waiting:"暂时无法读取主对话", loading:"等待消息加载",
    pending:"有待处理的卡片", confirmed:"已确认卡片", dialog:"等待网页确认", draft:"有草稿，暂停重载",
    offline:"网络离线", permission:"缺少站点权限", changed:"当前对话已变化",
    denied:"未允许连接菜单栏", connected:"已连接菜单栏", pairFailed:"连接菜单栏失败",
    syncFailed:"无法向菜单栏同步", commandFailed:"菜单栏操作未完成"
};
export const retryAlarm = "dot-message-retry";
export const retryDelayMinutes = 0.5;
export const pollIntervalMinutes = 10;
export const pollSlotKey = "dotPollSlot";

// 采用网页审批组选项的语义标记，审批对象和按钮文案可以不同。
export const approvalGroupLabels = ["Action approval", "操作审批", "操作批准"];
export const approvalChoiceSelector = "[data-option-picker-choice]";
export const approvalControls = {
    messageSelector: ".message-row",
    messageWaitMilliseconds: 8000,
    ownMessage: '.self, [data-message-author-role="user"]',
    composer: '#prompt-textarea, textarea, [contenteditable="true"][role="textbox"], .ProseMirror[contenteditable="true"], [contenteditable="plaintext-only"]',
    sendButton: 'button[data-testid="send-button"], button[aria-label="发送"], button[aria-label="发送消息"], button[aria-label="Send"], button[aria-label="Send message"]',
    alertMarker: "[DOTCREW_BLOCKED]",
    maxPreview: 1200,
    groupSelector: '[role="group"][aria-label]',
    questionGroupSelector: '[data-dot-request-card="true"] > [role="group"][aria-label][data-codex-character-input-boundary="true"]',
    questionChoiceSelector: ':scope > button[type="button"][data-dot-request-action="true"][data-option-picker-choice="true"]',
    optionLabelSelector: ".message-bubble-label",
    dialogSelector: '[role="dialog"], [role="alertdialog"], dialog[open]',
    dotProfileTitle: "Your dot’s profile",
    alwaysAllowLabels: ["Always allow", "始终允许"],
    settleMilliseconds: 5000
};
export const signInSelector = '[data-testid="login-button"], a[href^="/auth/login"], a[href^="https://chatgpt.com/auth/login"]';
export const draftSelector = 'textarea, [contenteditable="true"], [contenteditable="plaintext-only"]';
export const statusKey = "dotStatus";
export const staleMs = pollIntervalMinutes * 2 * 60 * 1000;
export const accountSelectors = {
    profile: '[data-testid="accounts-profile-button"], [data-testid="profile-button"], button[aria-label="Open profile menu"], button[aria-label="打开个人资料菜单"], button[aria-label="打开个人信息菜单"]',
    sidebarDetails: ":scope > div > span + div",
    name: '[data-testid="account-name"], [data-testid="profile-name"]',
    workspace: '[data-testid="workspace-name"], [data-testid="workspace-switcher"]',
    plan: '[data-testid="subscription-plan"], [data-testid="account-plan"]'
};

export const nativeHost = "com.call_dot_subagent.approval";
export const linkKey = "menuLink";
export const nativeAccess = {permissions: ["nativeMessaging"]};
