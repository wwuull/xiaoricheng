"""
日历代办 — 系统托盘 + 悬浮倒计时窗
使用 pystray（托盘图标）+ tkinter（倒计时浮窗）
"""

import threading
import time
import json
import os
import sys
import tkinter as tk
import urllib.request

import pystray
from PIL import Image, ImageDraw


PORT = 8765
COLORS = {
    "bg": "#F5F9FC",
    "primary": "#B8D8F0",
    "primary_dark": "#7BB3D9",
    "primary_active": "#5A9EC9",
    "text": "#2C3E50",
    "text_secondary": "#7F8C8D",
    "danger": "#D98080",
}


def fetch_next_task():
    """从后端 API 获取当前/下一个任务信息"""
    try:
        url = f"http://127.0.0.1:{PORT}/api/next-task"
        resp = urllib.request.urlopen(url, timeout=3)
        return json.loads(resp.read())
    except Exception:
        return {"has_task": False}


def create_icon_image():
    """用 Pillow 生成 64x64 托盘图标"""
    img = Image.new("RGBA", (64, 64), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    # 圆角矩形背景
    draw.rounded_rectangle([4, 4, 60, 60], radius=12, fill="#7BB3D9")
    # 时钟指针（简化十字）
    draw.line([32, 16, 32, 32], fill="white", width=4)
    draw.line([32, 32, 40, 32], fill="white", width=4)
    # 中心点
    draw.ellipse([28, 28, 36, 36], fill="white")
    return img


def seconds_to_str(sec):
    if sec <= 0:
        return "00:00"
    h = sec // 3600
    m = (sec % 3600) // 60
    s = sec % 60
    if h > 0:
        return f"{h}:{m:02d}:{s:02d}"
    return f"{m:02d}:{s:02d}"


class CountdownApp:
    """系统托盘 + 悬浮倒计时窗"""

    def __init__(self):
        self.paused = False
        self.extra_seconds = 0
        self.window = None
        self.tray_icon = None
        self.task_label = None
        self.countdown_label = None
        self.status_label = None
        self._running = True

    # ============================================================
    # 悬浮倒计时窗 (tkinter)
    # ============================================================

    def create_window(self):
        self.window = tk.Tk()
        self.window.title("倒计时")
        # 定位到屏幕右上角
        sw = self.window.winfo_screenwidth()
        self.window.geometry(f"240x120+{sw - 260}+40")
        self.window.overrideredirect(True)  # 无标题栏
        self.window.attributes("-topmost", True)  # 置顶
        self.window.configure(bg=COLORS["bg"])

        # 拖动窗口
        self.window.bind("<Button-1>", self._start_drag)
        self.window.bind("<B1-Motion>", self._on_drag)

        # 关闭按钮
        close_btn = tk.Label(
            self.window, text="x", bg=COLORS["bg"], fg=COLORS["text_secondary"],
            font=("Microsoft YaHei", 10), cursor="hand2"
        )
        close_btn.place(x=222, y=4)
        close_btn.bind("<Button-1>", lambda e: self.window.withdraw())

        # 任务名称
        self.task_label = tk.Label(
            self.window, text="加载中...", bg=COLORS["bg"], fg=COLORS["text"],
            font=("Microsoft YaHei", 11, "bold"), anchor="w"
        )
        self.task_label.place(x=10, y=10, width=200)

        # 倒计时数字
        self.countdown_label = tk.Label(
            self.window, text="--:--:--", bg=COLORS["bg"], fg=COLORS["primary_active"],
            font=("Consolas", 22, "bold")
        )
        self.countdown_label.place(x=10, y=38)

        # 状态文字
        self.status_label = tk.Label(
            self.window, text="", bg=COLORS["bg"], fg=COLORS["text_secondary"],
            font=("Microsoft YaHei", 9)
        )
        self.status_label.place(x=10, y=68)

        # 按钮栏
        btn_frame = tk.Frame(self.window, bg=COLORS["bg"])
        btn_frame.place(x=6, y=90, width=228, height=26)

        for text, cmd, color in [
            ("暂停", self.toggle_pause, COLORS["text"]),
            ("+5分", lambda: self.add_time(5), COLORS["primary_dark"]),
            ("+10分", lambda: self.add_time(10), COLORS["primary_dark"]),
        ]:
            btn = tk.Label(
                btn_frame, text=text, fg=color, bg=COLORS["bg"],
                font=("Microsoft YaHei", 9), cursor="hand2",
                padx=6, pady=2
            )
            btn.pack(side="left", padx=2)
            btn.bind("<Button-1>", lambda e, c=cmd: c())
            btn.bind("<Enter>", lambda e, b=None: self._on_btn_enter(e, b))
            btn.bind("<Leave>", lambda e, b=None: self._on_btn_leave(e, b))

        # 定时更新
        self._update_countdown()

    def _start_drag(self, event):
        self._drag_x = event.x
        self._drag_y = event.y

    def _on_drag(self, event):
        x = self.window.winfo_x() + event.x - self._drag_x
        y = self.window.winfo_y() + event.y - self._drag_y
        self.window.geometry(f"+{x}+{y}")

    def _on_btn_enter(self, event, btn):
        event.widget.configure(bg=COLORS["primary"])

    def _on_btn_leave(self, event, btn):
        event.widget.configure(bg=COLORS["bg"])

    # ============================================================
    # 倒计时更新
    # ============================================================

    def _update_countdown(self):
        if not self._running or not self.window:
            return

        if self.paused:
            self.countdown_label.config(text="已暂停")
            self.status_label.config(text="")
        else:
            data = fetch_next_task()
            if data.get("has_task"):
                remaining = data["seconds_until"] + self.extra_seconds
                if remaining > 0:
                    self.countdown_label.config(text=seconds_to_str(remaining))
                else:
                    self.countdown_label.config(text="已超时")
                prefix = "进行中 · " if data.get("is_current") else "即将开始 · "
                self.task_label.config(text=data.get("title", ""))
                self.status_label.config(text=f"{prefix}{data.get('time','')} ({data.get('duration',0)}分钟)")
            else:
                self.task_label.config(text="今日已无日程")
                self.countdown_label.config(text="--:--")
                self.status_label.config(text="")

        # 每秒更新
        if self.window:
            self.window.after(1000, self._update_countdown)

    def toggle_pause(self):
        self.paused = not self.paused
        if self.tray_icon:
            self.tray_icon.update_menu()

    def add_time(self, minutes):
        self.extra_seconds += minutes * 60

    # ============================================================
    # 系统托盘 (pystray)
    # ============================================================

    def _make_tray_menu(self):
        def show_window():
            if self.window:
                self.window.deiconify()

        def hide_window():
            if self.window:
                self.window.withdraw()

        return pystray.Menu(
            pystray.MenuItem(
                "暂停" if not self.paused else "继续",
                self.toggle_pause,
                checked=lambda _: self.paused,
            ),
            pystray.MenuItem("+5 分钟", lambda: self.add_time(5)),
            pystray.MenuItem("+10 分钟", lambda: self.add_time(10)),
            pystray.Menu.SEPARATOR,
            pystray.MenuItem("显示倒计时窗", show_window),
            pystray.MenuItem("隐藏倒计时窗", hide_window),
            pystray.Menu.SEPARATOR,
            pystray.MenuItem("退出", self.quit),
        )

    def run_tray(self):
        icon = create_icon_image()
        self.tray_icon = pystray.Icon(
            "日历代办", icon, "日历代办 — 等待中", self._make_tray_menu()
        )
        # 定期更新 tooltip
        def update_tooltip():
            while self._running:
                if not self.paused:
                    data = fetch_next_task()
                    if data.get("has_task"):
                        remaining = data["seconds_until"] + self.extra_seconds
                        prefix = "进行中" if data.get("is_current") else "即将开始"
                        tip = f"{prefix}: {data['title']} — {seconds_to_str(max(0, remaining))}"
                    else:
                        tip = "日历代办 — 今日已无日程"
                else:
                    tip = "日历代办 — 已暂停"
                if self.tray_icon:
                    self.tray_icon.title = tip
                time.sleep(5)  # 每 5 秒更新 tooltip

        threading.Thread(target=update_tooltip, daemon=True).start()
        self.tray_icon.run()

    # ============================================================
    # 生命周期
    # ============================================================

    def quit(self):
        self._running = False
        if self.tray_icon:
            self.tray_icon.stop()
        if self.window:
            self.window.destroy()
        os._exit(0)

    def start(self):
        """启动倒计时窗（主线程）+ 托盘（子线程）"""
        tray_thread = threading.Thread(target=self.run_tray, daemon=True)
        tray_thread.start()
        self.create_window()
        self.window.mainloop()


if __name__ == "__main__":
    app = CountdownApp()
    app.start()
