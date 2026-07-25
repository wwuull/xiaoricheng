"""
日历代办 — Windows 桌面应用入口
启动后端 API 服务 + pywebview 桌面窗口
"""

import sys
import threading
import os
import json

# 切换到项目所在目录（确保 data.json 路径正确）
os.chdir(os.path.dirname(os.path.abspath(__file__)))

from server import start_server, PORT
import webview


class JsAPI:
    """暴露给前端 JavaScript 的原生 API（文件对话框等）"""

    def export_data(self, json_str):
        """原生保存文件对话框 → 写入 JSON"""
        try:
            result = webview.windows[0].create_file_dialog(
                dialog_type=webview.SAVE_DIALOG,
                directory=os.path.expanduser("~\\Desktop"),
                save_filename="日历代办_备份.json",
                file_types=("JSON 文件 (*.json)",),
            )
            if result:
                # 确保 JSON 格式正确
                try:
                    parsed = json.loads(json_str)
                    json_str = json.dumps(parsed, ensure_ascii=False, indent=2)
                except (json.JSONDecodeError, TypeError):
                    pass
                with open(result, "w", encoding="utf-8") as f:
                    f.write(json_str)
                return {"ok": True, "path": result}
            return {"ok": False, "reason": "用户取消"}
        except Exception as e:
            return {"ok": False, "reason": str(e)}

    def import_data(self):
        """原生打开文件对话框 → 读取 JSON 内容"""
        try:
            result = webview.windows[0].create_file_dialog(
                dialog_type=webview.OPEN_DIALOG,
                directory=os.path.expanduser("~\\Desktop"),
                file_types=("JSON 文件 (*.json)",),
            )
            if result and len(result) > 0:
                filepath = result[0] if isinstance(result, (list, tuple)) else result
                with open(filepath, "r", encoding="utf-8") as f:
                    content = f.read()
                return {"ok": True, "path": filepath, "data": content}
            return {"ok": False, "reason": "用户取消"}
        except Exception as e:
            return {"ok": False, "reason": str(e)}


def main():
    """主函数：启动后端服务 + 系统托盘倒计时 + 桌面窗口"""
    # 1. 启动后端 API 服务（在后台线程）
    server = start_server()
    server_thread = threading.Thread(target=server.serve_forever, daemon=True)
    server_thread.start()

    # 等待后端就绪（最多等 3 秒）
    import time, urllib.request, json
    for _ in range(30):
        try:
            urllib.request.urlopen(f"http://127.0.0.1:{PORT}/api/today", timeout=0.5)
            break
        except Exception:
            time.sleep(0.1)

    # 2. 启动系统托盘 + 悬浮倒计时窗（在后台线程）
    try:
        from tray import CountdownApp
        countdown = CountdownApp()
        tray_thread = threading.Thread(target=countdown.start, daemon=True)
        tray_thread.start()
    except Exception as e:
        print(f"[WARN] 系统托盘启动失败 (可能缺少 pystray): {e}")

    # 3. 创建桌面窗口（注入 JS API）
    url = f"http://127.0.0.1:{PORT}/index.html"
    window = webview.create_window(
        title="日历代办",
        url=url,
        width=1100,
        height=750,
        min_size=(800, 550),
        resizable=True,
        js_api=JsAPI(),
    )

    # 4. 启动窗口（会阻塞直到用户关闭窗口）
    webview.start(gui="edgechromium" if sys.platform == "win32" else None)

    # 5. 窗口关闭后停止服务
    server.shutdown()
    print("日历代办已退出")


if __name__ == "__main__":
    main()
