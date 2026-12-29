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
export const pollIntervalMinutes = 10;

// 采用网页审批组选项的语义标记，审批对象和按钮文案可以不同。
export const approvalGroupLabels = ["Action approval", "操作审批", "操作批准"];
export const approvalChoiceSelector = "[data-option-picker-choice]";
export const approvalControls = {
    messageSelector: ".message-row",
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
