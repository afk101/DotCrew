#!/bin/bash
set -euo pipefail

# 首次完成菜单栏连接后，以关联清单为准。解除最后一份关联也不会恢复旧的单号启动。
chrome="$HOME/Library/Application Support/Google/Chrome"
web="$HOME/Library/Application Support/call-dot-subagent/web"
settings="$HOME/.config/call-dot-subagent/links.json"
[[ -f "$settings" ]] || settings="$web/links.json"
if [[ -f "$settings" ]] && [[ "$(/usr/bin/plutil -extract managed raw -o - "$settings" 2>/dev/null)" == true ]]; then
    count="$(/usr/bin/plutil -extract links raw -o - "$settings")"
    started="$(/usr/bin/stat -f %m "$chrome/SingletonLock" 2>/dev/null || echo 0)"
    now="$(/bin/date +%s)"
    for ((i=0; i<count; i++)); do
        profile="$(/usr/bin/plutil -extract "links.$i.profile" raw -o - "$settings")"
        token="$(/usr/bin/plutil -extract "links.$i.token" raw -o - "$settings")"
        [[ -n "$profile" && "$profile" != */* && -d "$chrome/$profile" ]] || continue
        checked="$(/usr/bin/stat -f %m "$web/$token.json" 2>/dev/null || echo 0)"
        # Chrome 重开后的旧报告不算在线。两次检查周期内有报告就不再唤起。
        if (( started && checked >= started && now - checked < 1200 )); then continue; fi
        # 菜单栏正在用同一资料检查插件。异常退出留下的标记在命令超时后失效。
        checking="$(/usr/bin/stat -f %m "$web/$token.checking" 2>/dev/null || echo 0)"
        if (( now - checking < 45 )); then continue; fi
        /usr/bin/open -n -g -j -b com.google.Chrome --args --no-startup-window --profile-directory="$profile" ||
            printf '未能唤起 Chrome 资料 %s。\n' "$profile" >&2
    done
    exit 0
fi

# 旧版单号模式下，Chrome 已运行时直接退出，避免隐藏用户正在使用的窗口。
if /usr/bin/pgrep -u "$(/usr/bin/id -u)" -x 'Google Chrome' >/dev/null; then
    exit 0
fi

# 只启动安装时选定的现有资料。资料移除后停止，避免 Chrome 创建新的空资料。
profile_path="${1:?缺少 Chrome 资料目录}"
if [[ ! -d "$profile_path" ]]; then
    printf '找不到已选定的 Chrome 资料目录。\n' >&2
    exit 1
fi

# Launch Services 启动正常的 Chrome 应用，不激活窗口。Chrome 按原资料加载网站登录态。
exec /usr/bin/open -g -j -b com.google.Chrome --args --no-startup-window --profile-directory="${profile_path##*/}"
