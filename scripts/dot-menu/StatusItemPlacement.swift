import Foundation

// 系统按菜单栏右边缘的距离保存图标位置。只修复带刘海屏幕上不可见的图标。
struct StatusItemPlacement {
    private var attempt = 0
    private var wasHidden = false

    mutating func recoveryOffset(frame: CGRect, screen: CGRect, topRight: CGRect?, visible: Bool) -> Int? {
        // 全屏切换也会短暂遮住整条菜单栏。与刘海相隔一整个图标时保留原位置。
        guard !visible, let area = topRight, frame.minX < area.minX + frame.width,
              screen.contains(CGPoint(x: frame.midX, y: frame.midY)),
              frame.midY >= area.minY, frame.width > 0, frame.width < area.width else {
            attempt = 0
            wasHidden = false
            return nil
        }
        // 右侧区域也可能因拥挤而隐藏图标。等下一次检查，排除短暂的布局变化。
        if frame.minX >= area.minX && !wasHidden {
            wasHidden = true
            return nil
        }
        // 其他图标也会抢占空间。若仍放不下，停止移动，避免每次轮询都闪烁。
        guard attempt < MenuConfig.recoveryPositions.count else { return nil }
        let offset = (area.width - frame.width) * MenuConfig.recoveryPositions[attempt]
        attempt += 1
        return Int(offset.rounded())
    }
}
