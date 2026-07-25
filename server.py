"""
日历代办 — 后端 API 服务
使用 Python 内置 http.server，无需安装第三方库。
提供日程的增删改查 API，数据存储在 data.json 中。
"""

import json
import os
import sys
import uuid
from http.server import HTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs
from datetime import date, datetime, timedelta

# ============================================================
# 配置
# ============================================================

def get_user_data_dir():
    """获取可写的用户数据目录，PyInstaller 打包后也能正常读写"""
    appdata = os.environ.get("APPDATA", os.path.expanduser("~"))
    data_dir = os.path.join(appdata, "日历代办")
    os.makedirs(data_dir, exist_ok=True)
    return data_dir


def get_bundled_dir():
    """获取程序资源目录（开发模式 = 脚本目录，打包后 = PyInstaller 临时目录）"""
    if getattr(sys, "frozen", False):
        return sys._MEIPASS
    return os.path.dirname(os.path.abspath(__file__))


def get_holidays_path():
    """获取 holidays.json 路径：优先用户目录（支持手动更新），回退到程序目录"""
    user_path = os.path.join(get_user_data_dir(), "holidays.json")
    if os.path.exists(user_path):
        return user_path
    bundled = os.path.join(os.path.dirname(os.path.abspath(__file__)), "holidays.json")
    if os.path.exists(bundled):
        return bundled
    return user_path


DATA_FILE = os.path.join(get_user_data_dir(), "data.json")
PORT = 8765

# ============================================================
# 数据读写
# ============================================================

def load_data():
    """从 JSON 文件加载数据，文件不存在则尝试从程序目录复制初始数据"""
    if not os.path.exists(DATA_FILE):
        bundled_data = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data.json")
        if os.path.exists(bundled_data):
            import shutil
            shutil.copy(bundled_data, DATA_FILE)
        else:
            default = {"regular": [], "special": [], "schedule_templates": [], "weekly_plans": {}, "journal_notes": {}}
            save_data(default)
            return default
    with open(DATA_FILE, "r", encoding="utf-8") as f:
        data = json.load(f)
    # 向后兼容：确保新字段存在
    for key in ["schedule_templates", "weekly_plans", "journal_notes", "reflections"]:
        if key not in data:
            data[key] = [] if key in ("schedule_templates", "reflections") else {}
    save_data(data)
    # 自动备份（每天首次启动时）
    _auto_backup()
    return data

def _auto_backup():
    """每天首次启动时备份 data.json，保留最近 7 份"""
    try:
        backup_dir = os.path.join(get_user_data_dir(), "backup")
        os.makedirs(backup_dir, exist_ok=True)
        today_str = date.today().isoformat()
        backup_file = os.path.join(backup_dir, f"data_{today_str}.json")
        if not os.path.exists(backup_file):
            import shutil
            shutil.copy(DATA_FILE, backup_file)
            # 清理旧备份，只保留 7 份
            all_backups = sorted([f for f in os.listdir(backup_dir) if f.startswith("data_") and f.endswith(".json")])
            while len(all_backups) > 7:
                old = all_backups.pop(0)
                os.remove(os.path.join(backup_dir, old))
    except Exception:
        pass  # 备份静默失败


def save_data(data):
    """保存数据到 JSON 文件"""
    with open(DATA_FILE, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)


# ============================================================
# 辅助函数
# ============================================================

def json_response(handler, data, status=200):
    """发送 JSON 响应"""
    handler.send_response(status)
    handler.send_header("Content-Type", "application/json; charset=utf-8")
    handler.send_header("Access-Control-Allow-Origin", "*")
    handler.end_headers()
    handler.wfile.write(json.dumps(data, ensure_ascii=False).encode("utf-8"))


def read_body(handler):
    """读取请求体 JSON，安全解析"""
    try:
        length = int(handler.headers.get("Content-Length", 0))
        if length == 0:
            return {}
        body = handler.rfile.read(length)
        if isinstance(body, bytes):
            body = body.decode("utf-8")
        return json.loads(body) if body else {}
    except Exception as e:
        print(f"[ERROR] 读取请求体失败: {e}")
        return {}


def load_holidays():
    """加载节假日数据（优先用户目录，回退程序目录）"""
    holidays_path = get_holidays_path()
    if not os.path.exists(holidays_path):
        return {}
    with open(holidays_path, "r", encoding="utf-8") as f:
        raw = json.load(f)
    # 过滤掉以 _ 开头的元数据字段
    return {k: v for k, v in raw.items() if not k.startswith("_")}


def new_id():
    """生成简短唯一 ID"""
    return uuid.uuid4().hex[:8]


def match_recurrence(recurrence, target_date):
    """判断某天是否匹配重复规则，默认 daily = 每天都匹配"""
    if not recurrence:
        return True
    rtype = recurrence.get("type", "daily")
    if rtype == "daily":
        return True
    elif rtype == "weekly":
        # weekday: 0=Mon, 6=Sun
        return target_date.weekday() in recurrence.get("weekdays", [])
    elif rtype == "monthly":
        return target_date.day == recurrence.get("monthDay", 1)
    elif rtype == "interval":
        start_str = recurrence.get("startDate") or "2026-01-01"
        try:
            start = date.fromisoformat(start_str)
        except (ValueError, TypeError):
            start = date(2026, 1, 1)
        delta = (target_date - start).days
        return delta >= 0 and delta % recurrence.get("intervalDays", 1) == 0
    return True


# ============================================================
# API 路由处理
# ============================================================

class APIHandler(BaseHTTPRequestHandler):

    # ---------- CORS 预检 ----------
    def do_OPTIONS(self):
        self.send_response(200)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    # ---------- GET ----------
    def do_GET(self):
        path = urlparse(self.path).path
        params = parse_qs(urlparse(self.path).query)
        data = load_data()
        today = date.today()

        # --- /api/today --- 今日全部日程（来自周计划 + 特殊日程）---
        if path == "/api/today":
            tag_filter = params.get("tag", [None])[0]
            # 计算今天在周计划中的位置
            today_weekday = today.weekday()  # 0=Mon ... 6=Sun
            # ISO 周号
            cal = today.isocalendar()
            week_key = f"{cal[0]}-W{str(cal[1]).zfill(2)}"
            # 从周计划获取今天模板 ID 列表
            plans = data.get("weekly_plans", {})
            week_data = plans.get(week_key, {})
            day_template_ids = week_data.get("days", {}).get(str(today_weekday), [])
            # 展开模板为任务
            templates = {t["id"]: t for t in data.get("schedule_templates", [])}
            today_tasks = []
            for tmpl_id in day_template_ids:
                tmpl = templates.get(tmpl_id)
                if tmpl:
                    today_tasks.append({
                        "id": tmpl["id"],
                        "title": tmpl["title"],
                        "time": tmpl["time"],
                        "duration": tmpl.get("duration", 30),
                        "type": "template",
                        "completed": False,
                        "progress": 0,
                        "quality": "",
                        "reflection": "",
                        "tag": tmpl.get("tag"),
                        "notes": tmpl.get("notes", ""),
                        "color": tmpl.get("color", "#7BB3D9"),
                        "starred": tmpl.get("starred", False),
                    })
            # 合并特殊日程
            specials = [s for s in data["special"] if s["date"] == today.isoformat()]
            for s in specials:
                today_tasks.append({**s, "type": "special", "starred": s.get("starred", False)})
            # 标签筛选
            if tag_filter:
                today_tasks = [t for t in today_tasks if t.get("tag") == tag_filter]
            # 排序：星标置顶 → 时间
            today_tasks.sort(key=lambda t: (not t.get("starred", False), t["time"]))
            return json_response(self, {"date": today.isoformat(), "tasks": today_tasks})

        # --- /api/month?year=&month= --- 某月每日特殊日程数量 + 节假日 ---
        elif path == "/api/month":
            year = int(params.get("year", [today.year])[0])
            month = int(params.get("month", [today.month])[0])
            # 计算该月天数
            if month == 12:
                next_month = date(year + 1, 1, 1)
            else:
                next_month = date(year, month + 1, 1)
            days_in_month = (next_month - date(year, month, 1)).days

            # 统计每天特殊日程数
            day_counts = {}
            for s in data["special"]:
                try:
                    d = date.fromisoformat(s["date"])
                    if d.year == year and d.month == month:
                        day = d.day
                        day_counts[day] = day_counts.get(day, 0) + 1
                except ValueError:
                    pass

            # 加载当月节假日
            holidays = load_holidays()
            month_holidays = {}
            for day in range(1, days_in_month + 1):
                date_str = f"{year}-{str(month).zfill(2)}-{str(day).zfill(2)}"
                if date_str in holidays:
                    month_holidays[str(day)] = holidays[date_str]

            return json_response(self, {
                "year": year,
                "month": month,
                "days": days_in_month,
                "counts": day_counts,
                "holidays": month_holidays,
                "regular_count": len([r for r in data["regular"] if r.get("active", True)])
            })

        # --- /api/date?date=YYYY-MM-DD --- 指定日期完整日程 ---
        elif path == "/api/date":
            date_str = params.get("date", [today.isoformat()])[0]
            try:
                target_date = date.fromisoformat(date_str)
            except (ValueError, TypeError):
                target_date = today
            # 计算周计划位置
            cal = target_date.isocalendar()
            week_key = f"{cal[0]}-W{str(cal[1]).zfill(2)}"
            target_weekday = target_date.weekday()
            plans = data.get("weekly_plans", {})
            week_data = plans.get(week_key, {})
            day_template_ids = week_data.get("days", {}).get(str(target_weekday), [])
            templates = {t["id"]: t for t in data.get("schedule_templates", [])}
            tasks = []
            for tmpl_id in day_template_ids:
                tmpl = templates.get(tmpl_id)
                if tmpl:
                    tasks.append({
                        "id": tmpl["id"], "title": tmpl["title"], "time": tmpl["time"],
                        "duration": tmpl.get("duration", 30), "type": "template",
                        "color": tmpl.get("color", "#7BB3D9"), "starred": tmpl.get("starred", False),
                    })
            for s in data["special"]:
                if s["date"] == date_str:
                    tasks.append({**s, "type": "special"})
            tasks.sort(key=lambda t: (not t.get("starred", False), t["time"]))
            return json_response(self, {"date": date_str, "tasks": tasks})

        # --- /api/week --- 近 7 天特殊日程 ---
        elif path == "/api/week":
            week_specials = []
            for i in range(7):
                d = today + timedelta(days=i)
                day_str = d.isoformat()
                day_tasks = [s for s in data["special"] if s["date"] == day_str]
                if day_tasks:
                    week_specials.append({
                        "date": day_str,
                        "weekday": ["周一","周二","周三","周四","周五","周六","周日"][d.weekday()],
                        "tasks": sorted(day_tasks, key=lambda t: t["time"])
                    })
            return json_response(self, {"week_specials": week_specials})

        # --- /api/next-task --- 当前/下一个任务 + 倒计时 ---
        elif path == "/api/next-task":
            now = datetime.now()
            # 从周计划读取今天任务
            cal = today.isocalendar()
            week_key = f"{cal[0]}-W{str(cal[1]).zfill(2)}"
            today_weekday = today.weekday()
            plans = data.get("weekly_plans", {})
            week_data = plans.get(week_key, {})
            day_ids = week_data.get("days", {}).get(str(today_weekday), [])
            templates = {t["id"]: t for t in data.get("schedule_templates", [])}
            all_tasks = []
            for tmpl_id in day_ids:
                tmpl = templates.get(tmpl_id)
                if tmpl:
                    all_tasks.append({"title": tmpl["title"], "time": tmpl["time"], "duration": tmpl.get("duration", 30)})
            for s in data["special"]:
                if s["date"] == today.isoformat() and not s.get("completed"):
                    all_tasks.append({"title": s["title"], "time": s["time"], "duration": s.get("duration", 30)})
            all_tasks.sort(key=lambda t: t["time"])
            # 找当前进行中或下一个任务
            next_task = None
            seconds_until = 0
            is_current = False
            for task in all_tasks:
                try:
                    h, m = map(int, task["time"].split(":"))
                    task_start = h * 3600 + m * 60
                    task_end = task_start + task["duration"] * 60
                    now_seconds = now.hour * 3600 + now.minute * 60 + now.second
                    if now_seconds < task_end:
                        next_task = task
                        if now_seconds >= task_start:
                            is_current = True
                            seconds_until = task_end - now_seconds
                        else:
                            seconds_until = task_start - now_seconds
                        break
                except (ValueError, IndexError):
                    continue
            if next_task:
                return json_response(self, {
                    "has_task": True,
                    "title": next_task["title"],
                    "time": next_task["time"],
                    "duration": next_task["duration"],
                    "is_current": is_current,
                    "seconds_until": seconds_until,
                })
            return json_response(self, {"has_task": False})

        # --- /api/holidays --- 全部节假日数据 ---
        elif path == "/api/holidays":
            holidays = load_holidays()
            return json_response(self, holidays)

        # --- /api/stats --- 统计信息 ---
        elif path == "/api/stats":
            today_str = today.isoformat()
            tpls = data.get("schedule_templates", [])
            plans = data.get("weekly_plans", {})
            cal = today.isocalendar()
            week_key = f"{cal[0]}-W{str(cal[1]).zfill(2)}"
            wd = str(today.weekday())
            today_ids = plans.get(week_key, {}).get("days", {}).get(wd, [])
            specials_today = [s for s in data["special"] if s["date"] == today_str]
            total_today = len(today_ids) + len(specials_today)
            # 本周完成天数
            week_plan = plans.get(week_key, {}).get("days", {})
            week_specials_count = sum(1 for s in data["special"]
                if s.get("date","").startswith(f"{cal[0]}-") and s.get("completed"))
            stats = {
                "templates": len(tpls),
                "tasks_today": total_today,
                "specials_total": len(data["special"]),
                "journal_count": len(data.get("journal_notes", {})),
                "week_key": week_key,
            }
            return json_response(self, stats)

        # --- /api/reflections --- 获取反思记录 ---
        elif path == "/api/reflections":
            reflist = data.get("reflections", [])
            limit = int(params.get("limit", [50])[0])
            reflist = sorted(reflist, key=lambda r: r.get("date", "") + r.get("time", ""), reverse=True)[:limit]
            return json_response(self, reflist)

        # --- /api/repair --- 数据修复 ---
        elif path == "/api/repair":
            fixed = 0
            # 清理 weekly_plans 中不存在的模板引用
            valid_ids = {t["id"] for t in data.get("schedule_templates", [])}
            for wk, wk_data in data.get("weekly_plans", {}).items():
                for day, ids in wk_data.get("days", {}).items():
                    before = len(ids)
                    wk_data["days"][day] = [i for i in ids if i in valid_ids]
                    fixed += before - len(wk_data["days"][day])
            # 清理空周
            empty_weeks = [wk for wk, wk_data in data.get("weekly_plans", {}).items()
                          if all(len(v) == 0 for v in wk_data.get("days", {}).values())]
            for wk in empty_weeks:
                del data["weekly_plans"][wk]
            # 确保基础字段
            for key in ["schedule_templates", "weekly_plans", "journal_notes"]:
                if key not in data:
                    data[key] = [] if key == "schedule_templates" else {}
                    fixed += 1
            save_data(data)
            return json_response(self, {"ok": True, "fixed": fixed, "empty_weeks_removed": len(empty_weeks)})

        # --- /api/export-csv --- 导出本周计划为 CSV ---
        elif path == "/api/export-csv":
            plans = data.get("weekly_plans", {})
            tpls = {t["id"]: t for t in data.get("schedule_templates", [])}
            cal = today.isocalendar()
            week_key = f"{cal[0]}-W{str(cal[1]).zfill(2)}"
            week_data = plans.get(week_key, {}).get("days", {})
            lines = ["星期,时间,日程,时长(分钟)"]
            wd_names = ["周一","周二","周三","周四","周五","周六","周日"]
            for day_idx in range(7):
                day_ids = sorted(week_data.get(str(day_idx), []),
                    key=lambda tid: tpls.get(tid, {}).get("time", "99:99"))
                for tid in day_ids:
                    t = tpls.get(tid, {})
                    lines.append(f"{wd_names[day_idx]},{t.get('time','')},{t.get('title','')},{t.get('duration','')}")
            csv_content = "\n".join(lines)
            self.send_response(200)
            self.send_header("Content-Type", "text/csv; charset=utf-8-sig")
            self.send_header("Content-Disposition", f"attachment; filename=schedule_{week_key}.csv")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            self.wfile.write(csv_content.encode("utf-8-sig"))
            return

        # --- /api/startup-status --- 查询开机自启状态 ---
        elif path == "/api/startup-status":
            import sys as _sys
            startup_dir = os.path.join(os.environ.get("APPDATA", ""),
                r"Microsoft\Windows\Start Menu\Programs\Startup")
            link_path = os.path.join(startup_dir, "小日程.lnk")
            enabled = os.path.exists(link_path)
            return json_response(self, {"enabled": enabled, "path": link_path})

        # --- /api/about --- 关于信息 ---
        elif path == "/api/about":
            return json_response(self, {
                "name": "小日程",
                "version": "1.0",
                "author": "a=w²l",
                "bilibili": "DK-114514l",
                "bilibili_url": "https://space.bilibili.com/488052940",
                "douyin": "a=w²l",
                "douyin_url": "https://www.douyin.com/user/self",
                "github": "wwuull",
                "github_url": "https://github.com/wwuull",
            })

        # --- /api/tags --- 预设标签列表 ---
        elif path == "/api/tags":
            tags = [
                {"id": "工作", "color": "#4A90D9", "icon": "💼"},
                {"id": "学习", "color": "#F5A623", "icon": "📚"},
                {"id": "运动", "color": "#7ED321", "icon": "🏃"},
                {"id": "生活", "color": "#BD10E0", "icon": "🏠"},
                {"id": "娱乐", "color": "#E74C3C", "icon": "🎮"},
            ]
            return json_response(self, tags)

        # --- /api/templates --- 获取所有模板 ---
        elif path == "/api/templates":
            return json_response(self, data.get("schedule_templates", []))

        # --- /api/week-plan?week=2026-W30 --- 获取某周计划 ---
        elif path == "/api/week-plan":
            week = params.get("week", [None])[0]
            if not week:
                return json_response(self, {"error": "缺少 week 参数"}, 400)
            plans = data.get("weekly_plans", {})
            week_data = plans.get(week, {"days": {str(i): [] for i in range(7)}})
            return json_response(self, {"week": week, "days": week_data.get("days", {})})

        # --- /api/journal-notes?key=... --- 获取便签 ---
        elif path == "/api/journal-notes":
            key = params.get("key", [None])[0]
            notes = data.get("journal_notes", {})
            content = notes.get(key, "") if key else ""
            return json_response(self, {"key": key, "content": content})

        # --- /api/export --- 导出全部数据 ---
        elif path == "/api/export":
            holidays = load_holidays()
            export_data = {
                "_version": "2.0",
                "_exported_at": datetime.now().isoformat(),
                "regular": data["regular"],
                "special": data["special"],
                "holidays": holidays,
                "schedule_templates": data.get("schedule_templates", []),
                "weekly_plans": data.get("weekly_plans", {}),
                "journal_notes": data.get("journal_notes", {}),
            }
            return json_response(self, export_data)

        # --- 静态文件（前端页面） ---
        elif path == "/" or path == "":
            return self.serve_static("/index.html")
        elif path.startswith("/web/") or path in ["/index.html", "/style.css", "/app.js"]:
            return self.serve_static(path)

        else:
            return json_response(self, {"error": "404 Not Found"}, 404)

    # ---------- POST ----------
    def do_POST(self):
        try:
            path = urlparse(self.path).path
            body = read_body(self)
            data = load_data()

            # --- POST /api/startup-toggle --- 切换开机自启 ---
            if path == "/api/startup-toggle":
                startup_dir = os.path.join(os.environ.get("APPDATA", ""),
                    r"Microsoft\Windows\Start Menu\Programs\Startup")
                link_path = os.path.join(startup_dir, "小日程.lnk")
                if os.path.exists(link_path):
                    os.remove(link_path)
                    return json_response(self, {"enabled": False, "message": "已关闭开机自启动"})
                else:
                    # 尝试定位 exe 路径
                    exe_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "小日程.exe")
                    if not os.path.exists(exe_path):
                        exe_path = os.path.join(get_bundled_dir(), "小日程.exe")
                    if not os.path.exists(exe_path):
                        import sys as _sys
                        exe_path = _sys.executable
                    # 用 PowerShell 创建快捷方式
                    import subprocess
                    ps_cmd = (
                        f"$s=(New-Object -COM WScript.Shell).CreateShortcut('{link_path}');"
                        f"$s.TargetPath='{exe_path}';$s.Save()"
                    )
                    subprocess.run(["powershell", "-Command", ps_cmd],
                        capture_output=True, shell=True)
                    ok = os.path.exists(link_path)
                    return json_response(self, {"enabled": ok, "message": "已开启开机自启动" if ok else "设置失败"})

            # --- POST /api/reflections --- 保存反思 ---
            if path == "/api/reflections":
                now = datetime.now()
                entry = {
                    "id": "rf_" + new_id(),
                    "task_id": body.get("task_id", ""),
                    "task_title": body.get("task_title", ""),
                    "date": body.get("date", date.today().isoformat()),
                    "time": now.strftime("%H:%M:%S"),
                    "quality": int(body.get("quality", 3)),
                    "reflection": body.get("reflection", ""),
                }
                data.setdefault("reflections", []).append(entry)
                save_data(data)
                return json_response(self, entry, 201)

            # --- POST /api/templates --- 新增模板 ---
            if path == "/api/templates":
                new_tmpl = {
                    "id": "t_" + new_id(),
                    "title": body.get("title", "未命名"),
                    "time": body.get("time", "08:00"),
                    "duration": int(body.get("duration", 30)),
                    "tag": body.get("tag") or None,
                    "color": body.get("color", "#7BB3D9"),
                    "notes": body.get("notes", ""),
                    "starred": body.get("starred", False),
                }
                data.setdefault("schedule_templates", []).append(new_tmpl)
                save_data(data)
                return json_response(self, new_tmpl, 201)

            # --- POST /api/templates/<id>/copy --- 复制模板 ---
            elif path.startswith("/api/templates/") and path.endswith("/copy"):
                tmpl_id = path.split("/")[-2]
                templates = data.get("schedule_templates", [])
                for t in templates:
                    if t["id"] == tmpl_id:
                        copy = dict(t)
                        copy["id"] = "t_" + new_id()
                        copy["title"] = copy["title"] + " (副本)"
                        templates.append(copy)
                        save_data(data)
                        return json_response(self, copy, 201)
                return json_response(self, {"error": "模板未找到"}, 404)

            # --- POST /api/week-plan/copy-last --- 复制上周到本周 ---
            elif path == "/api/week-plan/copy-last":
                from_week = body.get("from_week", "")
                to_week = body.get("to_week", "")
                if not from_week or not to_week:
                    return json_response(self, {"error": "缺少 from_week 或 to_week"}, 400)
                plans = data.setdefault("weekly_plans", {})
                source = plans.get(from_week, {})
                plans[to_week] = {"days": dict(source.get("days", {}))}
                save_data(data)
                return json_response(self, {"ok": True, "week": to_week, "days": plans[to_week]["days"]})

            # --- POST /api/special --- 新增特殊日程 ---
            if path == "/api/special":
                new_task = {
                    "id": "s_" + new_id(),
                    "title": body.get("title", "未命名"),
                    "date": body.get("date", date.today().isoformat()),
                    "time": body.get("time", "08:00"),
                    "duration": int(body.get("duration", 30)),
                    "completed": False,
                    "progress": 0,
                    "quality": "",
                    "reflection": "",
                    "tag": body.get("tag") or None,
                    "notes": body.get("notes", ""),
                    "order": body.get("order", 0),
                }
                data["special"].append(new_task)
                save_data(data)
                json_response(self, new_task, 201)

            # --- POST /api/regular --- 新增常规日程 ---
            elif path == "/api/regular":
                # 计算 order：放在最后
                max_order = max((r.get("order", 0) for r in data["regular"]), default=0)
                new_task = {
                    "id": "r_" + new_id(),
                    "title": body.get("title", "未命名"),
                    "time": body.get("time", "08:00"),
                    "duration": int(body.get("duration", 30)),
                    "active": True,
                    "tag": body.get("tag") or None,
                    "notes": body.get("notes", ""),
                    "recurrence": body.get("recurrence") or {"type": "daily"},
                    "order": body.get("order") if body.get("order") is not None else max_order + 1000,
                }
                data["regular"].append(new_task)
                save_data(data)
                json_response(self, new_task, 201)

            # --- POST /api/import --- 导入数据（合并模式） ---
            elif path == "/api/import":
                if not body:
                    return json_response(self, {"error": "导入数据为空或格式错误"}, 400)

                # 验证基本结构
                if "regular" not in body and "special" not in body:
                    return json_response(self, {"error": "数据格式无效：缺少 regular 或 special 字段"}, 400)

                imported_count = 0
                # 合并 regular：按 id 去重，以导入数据为准
                if "regular" in body and isinstance(body["regular"], list):
                    existing_ids = {r["id"] for r in data["regular"]}
                    for r in body["regular"]:
                        if r.get("id") in existing_ids:
                            # 更新已有的
                            for existing in data["regular"]:
                                if existing["id"] == r["id"]:
                                    existing.update(r)
                                    break
                        else:
                            data["regular"].append(r)
                            imported_count += 1

                # 合并 special：按 id 去重
                if "special" in body and isinstance(body["special"], list):
                    existing_ids = {s["id"] for s in data["special"]}
                    for s in body["special"]:
                        if s.get("id") in existing_ids:
                            for existing in data["special"]:
                                if existing["id"] == s["id"]:
                                    existing.update(s)
                                    break
                        else:
                            data["special"].append(s)
                            imported_count += 1

                # 合并 holidays（如果导入数据包含）
                if "holidays" in body and isinstance(body["holidays"], dict):
                    existing_holidays = load_holidays()
                    existing_holidays.update(body["holidays"])
                    holidays_path = os.path.join(get_user_data_dir(), "holidays.json")
                    with open(holidays_path, "w", encoding="utf-8") as f:
                        json.dump(existing_holidays, f, ensure_ascii=False, indent=2)

                # 合并 schedule_templates（按 id 去重）
                if "schedule_templates" in body and isinstance(body["schedule_templates"], list):
                    existing_tmpls = data.setdefault("schedule_templates", [])
                    existing_ids = {t["id"] for t in existing_tmpls}
                    for t in body["schedule_templates"]:
                        if t.get("id") in existing_ids:
                            for existing in existing_tmpls:
                                if existing["id"] == t["id"]:
                                    existing.update(t)
                                    break
                        else:
                            existing_tmpls.append(t)

                # 合并 weekly_plans
                if "weekly_plans" in body and isinstance(body["weekly_plans"], dict):
                    existing_plans = data.setdefault("weekly_plans", {})
                    existing_plans.update(body["weekly_plans"])

                # 合并 journal_notes
                if "journal_notes" in body and isinstance(body["journal_notes"], dict):
                    existing_notes = data.setdefault("journal_notes", {})
                    existing_notes.update(body["journal_notes"])

                save_data(data)
                return json_response(self, {
                    "ok": True,
                    "message": f"导入完成：新增 {imported_count} 条，总计 regular {len(data['regular'])} 条、special {len(data['special'])} 条",
                    "regular_count": len(data["regular"]),
                    "special_count": len(data["special"])
                })

            # --- POST /api/holidays/update --- 更新节假日数据 ---
            elif path == "/api/holidays/update":
                if not body or not isinstance(body, dict):
                    return json_response(self, {"error": "请求体为空或格式错误"}, 400)

                # 合并模式：更新已有 + 添加新的
                current = load_holidays()
                for date_str, info in body.items():
                    if date_str.startswith("_"):
                        continue
                    if not isinstance(info, dict) or "name" not in info or "type" not in info:
                        continue
                    if info["type"] not in ("holiday", "workday"):
                        continue
                    current[date_str] = {"name": info["name"], "type": info["type"]}

                holidays_path = os.path.join(get_user_data_dir(), "holidays.json")
                with open(holidays_path, "w", encoding="utf-8") as f:
                    json.dump(current, f, ensure_ascii=False, indent=2)

                return json_response(self, {
                    "ok": True,
                    "message": f"节假日数据已更新，共 {len(current)} 条",
                    "count": len(current)
                })

            else:
                json_response(self, {"error": "404 Not Found"}, 404)
        except Exception as e:
            print(f"[POST ERROR] {e}")
            import traceback
            traceback.print_exc()
            json_response(self, {"error": str(e)}, 500)

    # ---------- PUT ----------
    def do_PUT(self):
        try:
            path = urlparse(self.path).path
            body = read_body(self)
            data = load_data()

            # --- PUT /api/templates/<id> --- 更新模板 ---
            if path.startswith("/api/templates/"):
                tmpl_id = path.split("/")[-1]
                templates = data.get("schedule_templates", [])
                for t in templates:
                    if t["id"] == tmpl_id:
                        for key in ["title","time","duration","tag","color","notes","starred"]:
                            if key in body:
                                t[key] = body[key]
                        save_data(data)
                        return json_response(self, t)
                return json_response(self, {"error": "模板未找到"}, 404)

            # --- PUT /api/week-plan --- 保存某周计划 ---
            elif path == "/api/week-plan":
                week = body.get("week", "")
                days = body.get("days", {})
                if not week:
                    return json_response(self, {"error": "缺少 week"}, 400)
                plans = data.setdefault("weekly_plans", {})
                plans[week] = {"days": days}
                save_data(data)
                return json_response(self, {"ok": True})

            # --- PUT /api/journal-notes --- 保存便签 ---
            elif path == "/api/journal-notes":
                key = body.get("key", "")
                content = body.get("content", "")
                if not key:
                    return json_response(self, {"error": "缺少 key"}, 400)
                notes = data.setdefault("journal_notes", {})
                notes[key] = content
                save_data(data)
                return json_response(self, {"ok": True})

            # --- PUT /api/regular/reorder --- 批量更新排序 ---
            if path == "/api/regular/reorder":
                ordered_ids = body.get("order", [])
                if not isinstance(ordered_ids, list):
                    return json_response(self, {"error": "order 必须是 ID 数组"}, 400)
                # 按数组顺序分配 order 值（留间隔方便后续插入）
                for i, tid in enumerate(ordered_ids):
                    for r in data["regular"]:
                        if r["id"] == tid:
                            r["order"] = i * 1000
                            break
                save_data(data)
                return json_response(self, {"ok": True})

            if path.startswith("/api/special/"):
                task_id = path.split("/")[-1]
                for s in data["special"]:
                    if s["id"] == task_id:
                        for key in ["title","date","time","duration","completed","progress","quality","reflection","tag","notes","order"]:
                            if key in body:
                                s[key] = body[key]
                        save_data(data)
                        json_response(self, s)
                        return
                json_response(self, {"error": "未找到该特殊日程"}, 404)

            elif path.startswith("/api/regular/"):
                task_id = path.split("/")[-1]
                for r in data["regular"]:
                    if r["id"] == task_id:
                        for key in ["title","time","duration","active","tag","notes","recurrence","order"]:
                            if key in body:
                                r[key] = body[key]
                        save_data(data)
                        json_response(self, r)
                        return
                json_response(self, {"error": "未找到该常规日程"}, 404)

            else:
                json_response(self, {"error": "404 Not Found"}, 404)
        except Exception as e:
            print(f"[PUT ERROR] {e}")
            import traceback
            traceback.print_exc()
            json_response(self, {"error": str(e)}, 500)

    # ---------- DELETE ----------
    def do_DELETE(self):
        try:
            path = urlparse(self.path).path
            data = load_data()

            # --- DELETE /api/templates/<id> ---
            if path.startswith("/api/templates/"):
                tmpl_id = path.split("/")[-1]
                templates = data.get("schedule_templates", [])
                before = len(templates)
                data["schedule_templates"] = [t for t in templates if t["id"] != tmpl_id]
                if len(data["schedule_templates"]) < before:
                    save_data(data)
                    return json_response(self, {"ok": True})
                return json_response(self, {"error": "模板未找到"}, 404)

            if path.startswith("/api/special/"):
                task_id = path.split("/")[-1]
                before = len(data["special"])
                data["special"] = [s for s in data["special"] if s["id"] != task_id]
                if len(data["special"]) < before:
                    save_data(data)
                    json_response(self, {"ok": True})
                else:
                    json_response(self, {"error": "未找到该特殊日程"}, 404)

            elif path.startswith("/api/regular/"):
                task_id = path.split("/")[-1]
                before = len(data["regular"])
                data["regular"] = [r for r in data["regular"] if r["id"] != task_id]
                if len(data["regular"]) < before:
                    save_data(data)
                    json_response(self, {"ok": True})
                else:
                    json_response(self, {"error": "未找到该常规日程"}, 404)

            else:
                json_response(self, {"error": "404 Not Found"}, 404)
        except Exception as e:
            print(f"[DELETE ERROR] {e}")
            import traceback
            traceback.print_exc()
            json_response(self, {"error": str(e)}, 500)

    # ---------- 静态文件服务 ----------
    def serve_static(self, path):
        """提供 web/ 目录下的静态文件"""
        # 去掉 /web/ 前缀，映射到本地 web/ 文件夹
        if path.startswith("/web/"):
            file_path = path[1:]  # /web/xxx -> web/xxx
        else:
            file_path = "web" + path  # /index.html -> web/index.html

        # 使用程序资源目录（开发模式 = 脚本目录，打包后 = sys._MEIPASS）
        base_dir = get_bundled_dir()
        full_path = os.path.join(base_dir, file_path)

        content_types = {
            ".html": "text/html; charset=utf-8",
            ".css": "text/css; charset=utf-8",
            ".js": "application/javascript; charset=utf-8",
            ".json": "application/json",
        }
        ext = os.path.splitext(full_path)[1]
        content_type = content_types.get(ext, "text/plain; charset=utf-8")

        try:
            with open(full_path, "r", encoding="utf-8") as f:
                content = f.read()
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.end_headers()
            self.wfile.write(content.encode("utf-8"))
        except FileNotFoundError:
            json_response(self, {"error": "文件未找到"}, 404)

    # ---------- 日志 ----------
    def log_message(self, format, *args):
        """定制日志格式"""
        print(f"[API] {args[0]}")


# ============================================================
# 启动服务
# ============================================================

def start_server():
    """启动 HTTP 服务，返回 server 对象"""
    HTTPServer.allow_reuse_address = True
    server = HTTPServer(("127.0.0.1", PORT), APIHandler)
    print(f"后端服务已启动 → http://127.0.0.1:{PORT}")
    return server


if __name__ == "__main__":
    srv = start_server()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\n服务已停止")
        srv.shutdown()
