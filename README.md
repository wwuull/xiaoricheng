# 📅 小日程

> 轻量级周计划拼图工具 — 拖拽积木，编排一周

![version](https://img.shields.io/badge/version-1.1-blue)
![python](https://img.shields.io/badge/python-3.10+-green)
![license](https://img.shields.io/badge/license-MIT-orange)

---

## ✨ 这是什么

**小日程**是一个用"拼图"方式管理日程的桌面工具。你把要做的事情（晨跑、阅读、开会）做成一个个**积木块**，然后拖到一周的某一天，就安排好了。

不需要复杂的设置，**拖拽即完成**。

---

## 🚀 快速开始

### 方式一：直接运行 exe（推荐，不用装 Python）

1. 下载 `dist/小日程.exe`
2. 双击运行
3. 桌面右下角托盘区会出现小日程图标

### 方式二：从源码运行

```bash
# 1. 安装依赖
pip install pywebview pystray pillow

# 2. 启动
python app.py
```

### 方式三：仅浏览器模式

```bash
# 1. 启动后端
python server.py

# 2. 浏览器打开
http://127.0.0.1:8765
```

或者直接双击 `start_browser.bat`。

---

## 📖 怎么用

### 四个页面

| 页面 | 干什么 |
|------|--------|
| **今日** | 看今天要做什么，点圆圈完成，拖进度条标记进度 |
| **日历** | 看整月安排，红色=节假日，蓝色点=有日程 |
| **周计划** | 🧩 核心功能：左边积木拖到右边日期，编排一周 |
| **设置** | 暗色模式、开机自启、导出备份、数据修复 |

### 操作流程（3 分钟上手）

```
1. 点 ＋ 添加 → 创建积木（晨跑 7:00、阅读 20:00...）
2. 切到「周计划」→ 把积木拖到周一、周二...
3. 回到「今日」→ 点圆圈完成任务 → 评分反思
```

### 实用功能

- ⭐ **星标**：重要任务金色置顶
- 🌙 **暗色模式**：设置页一键切换
- 📝 **便签**：周计划页底部写感悟，每天下面写日便签
- 💾 **自动备份**：每天自动备份数据，保留 7 天
- 📤 **导出导入**：数据可以导出 JSON 备份，导入恢复
- ⌨ **快捷键**：`Ctrl+N` 添加 `Ctrl+1~4` 切换页面
- 🖥 **系统托盘**：最小化到托盘，右键菜单可暂停倒计时

---

## 🔧 自己打包

```bash
# 双击运行
build.bat

# 或手动
pip install pyinstaller pystray pillow
pyinstaller --onefile --windowed --name "小日程" --add-data "web;web" --add-data "data.json;." --add-data "holidays.json;." --hidden-import pystray --hidden-import PIL --hidden-import PIL.Image --hidden-import PIL.ImageDraw --collect-all pystray app.py
```

输出在 `dist/小日程.exe`。

---

## 📁 文件说明

```
小日程/
├── app.py              # 桌面应用入口
├── server.py           # 后端 API 服务
├── tray.py             # 系统托盘 + 倒计时
├── web/                # 前端页面
│   ├── index.html
│   ├── app.js
│   └── style.css
├── data.json           # 初始数据模板
├── holidays.json       # 节假日数据
├── build.bat           # 一键打包脚本
├── start_browser.bat   # 浏览器模式启动
├── install_startup.bat # 开机自启安装
├── devlog/             # 开发日志
└── dist/               # 打包输出
    └── 小日程.exe
```

---

## ❓ 常见问题

**Q: 数据存在哪里？**
A: `%APPDATA%\小日程\data.json`，自动备份在同目录 `backup\` 下。

**Q: 怎么换电脑保留数据？**
A: 设置页 → 导出 JSON → 新电脑 → 导入 JSON。周计划和便签都会一起迁移。

**Q: 开机自启怎么关？**
A: 设置页 → 偏好 → 开机自启动 → 点一下切换。

**Q: 托盘图标不显示？**
A: 确保安装了 `pystray` 和 `pillow`：`pip install pystray pillow`。

---

## 👤 作者

**a=w²l**

- B站：[DK-114514l](https://space.bilibili.com/488052940)
- 抖音：[a=w²l](https://www.douyin.com/user/self)
- GitHub：[wwuull](https://github.com/wwuull)

---

## 📜 License

MIT — 随便用，随便改。
