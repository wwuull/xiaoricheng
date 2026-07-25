/**
 * 日历代办 — 前端核心逻辑
 * 处理视图切换、API 调用、任务渲染、弹窗交互
 */

// ============================================================
// 全局状态
// ============================================================
const state = {
    currentView: 'today',        // 'today' | 'calendar' | 'weekly'
    calendarYear: new Date().getFullYear(),
    calendarMonth: new Date().getMonth() + 1,
    selectedDate: null,          // 日历中选中的日期 'YYYY-MM-DD'
    todayTasks: [],              // 今日任务列表
    monthCounts: {},             // { day: count } 某月日程数
    editMode: false,             // 是否编辑模式
    editTaskId: null,            // 编辑中的任务 ID
    editTaskType: null,          // 'regular' | 'special'
    qualityScore: 0,             // 完成质量评分
    tagFilter: '',               // 当前标签筛选（空=全部）
    tags: [],                    // 可用标签列表 [{id, color, icon}]
    expandedNotes: {},           // { taskId: true } 备注展开状态
    weeklyMonday: null,          // 周计划视图的周一日期
    weeklyWeekKey: '',           // 当前周号 '2026-W30'
    weeklyDays: {},              // { '0': ['t1'], '1': [], ... }
    templates: [],               // 日程模板列表
};

// ============================================================
// DOM 引用
// ============================================================
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

/** 返回本地日期字符串 YYYY-MM-DD，避免 toISOString() 的 UTC 时区偏移 */
const todayStr = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
};

const dom = {
    viewToday: $('#view-today'),
    viewCalendar: $('#view-calendar'),
    tabBtns: $$('.tab-btn'),
    // 今日
    todayDate: $('#todayDate'),
    todayProgressFill: $('#todayProgressFill'),
    todayProgressText: $('#todayProgressText'),
    todayTaskList: $('#todayTaskList'),
    todayEmpty: $('#todayEmpty'),
    templateStrip: $('#templateStrip'),
    templateStripToggle: $('#templateStripToggle'),
    // 日历
    calTitle: $('#calTitle'),
    calendarGrid: $('.calendar-grid'),
    weekStrip: $('#weekStrip'),
    // 详情面板
    detailPanel: $('#detailPanel'),
    detailDate: $('#detailDate'),
    detailBody: $('#detailBody'),
    // 弹窗
    overlay: $('#overlay'),
    modalForm: $('#modalForm'),
    modalReflection: $('#modalReflection'),
    // 按钮
    btnAddTask: $('#btnAddTask'),
    btnAddDetail: $('#btnAddDetail'),
    btnEditMode: $('#btnEditMode'),
};

// ============================================================
// API 调用封装
// ============================================================

const api = {
    /** 统一请求封装，自动处理异常 */
    async _request(method, url, data) {
        try {
            const opts = {
                method,
                headers: { 'Content-Type': 'application/json' },
            };
            if (data) opts.body = JSON.stringify(data);
            const resp = await fetch(url, opts);
            const json = await resp.json();
            if (!resp.ok) {
                throw new Error(json.error || `HTTP ${resp.status}`);
            }
            return json;
        } catch (e) {
            // 网络不通 / 服务未启动时给出友好提示
            if (e.message.includes('Failed to fetch') || e.message.includes('NetworkError')) {
                showToast('⚠️ 无法连接后端服务，请确认程序是否正常运行', 'error');
            } else {
                showToast('❌ ' + e.message, 'error');
            }
            throw e;  // 向上抛出，调用方可自行处理
        }
    },
    get(url) { return this._request('GET', url); },
    post(url, data) { return this._request('POST', url, data); },
    put(url, data) { return this._request('PUT', url, data); },
    del(url) { return this._request('DELETE', url); },
};

// ============================================================
// 消息提示（Toast）
// ============================================================

function showToast(message, type = 'info') {
    const toast = $('#toast');
    toast.textContent = message;
    toast.className = 'toast toast-' + type + ' show';
    clearTimeout(toast._timeout);
    toast._timeout = setTimeout(() => {
        toast.classList.remove('show');
    }, 3000);
}

// ============================================================
// 数据导出
// ============================================================

async function exportData() {
    showToast('正在准备导出...', 'info');
    try {
        const data = await api.get('/api/export');
        const jsonStr = JSON.stringify(data, null, 2);

        // 方法 1：原生 pywebview 对话框
        if (typeof pywebview !== 'undefined' && pywebview.api) {
            try {
                const result = await pywebview.api.export_data(jsonStr);
                if (result && result.ok) {
                    showToast(`✅ 已导出到：${result.path}`, 'success');
                } else if (result && result.reason !== '用户取消') {
                    throw new Error(result.reason);
                }
                return;
            } catch (e) {
                console.log('pywebview 导出失败，使用浏览器方式:', e);
            }
        }

        // 方法 2：浏览器 Blob 下载
        const blob = new Blob([jsonStr], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const now = new Date();
        const filename = `日历代办_备份_${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}.json`;

        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        showToast('✅ 导出成功！文件已保存到下载目录', 'success');
    } catch (e) {
        showToast('❌ 导出失败：' + e.message, 'error');
    }
}

// ============================================================
// 数据导入
// ============================================================

async function importData() {
    try {
        let jsonStr = '';

        // 方法 1：原生 pywebview 对话框
        if (typeof pywebview !== 'undefined' && pywebview.api) {
            try {
                const result = await pywebview.api.import_data();
                if (result && result.ok && result.data) {
                    jsonStr = result.data;
                } else if (result && result.reason !== '用户取消') {
                    throw new Error(result.reason);
                } else {
                    return; // 用户取消
                }
            } catch (e) {
                console.log('pywebview 导入失败，使用浏览器方式:', e);
                // 回退到浏览器方法
                jsonStr = '';
            }
        }

        // 方法 2：浏览器文件选择器
        if (!jsonStr) {
            const fileInput = $('#importFileInput');
            const file = await new Promise((resolve) => {
                fileInput.onchange = (e) => resolve(e.target.files[0]);
                fileInput.value = '';
                fileInput.click();
            });
            if (!file) return; // 用户取消

            jsonStr = await new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = (e) => resolve(e.target.result);
                reader.onerror = () => reject(new Error('文件读取失败'));
                reader.readAsText(file);
            });
        }

        // 验证 JSON
        const data = JSON.parse(jsonStr);
        if (!data.regular && !data.special) {
            showToast('❌ 无效的备份文件：缺少 regular 或 special 数据', 'error');
            return;
        }

        // 确认对话框
        const regularCount = (data.regular || []).length;
        const specialCount = (data.special || []).length;
        const msg = `即将导入 ${regularCount} 条常规日程 + ${specialCount} 条特殊日程。\n\n已存在的日程（相同ID）会被更新，新日程会被添加。\n\n确认导入？`;
        if (!confirm(msg)) return;

        // 发送导入请求
        const result = await api.post('/api/import', data);
        showToast(`✅ ${result.message}`, 'success');

        // 刷新视图
        if (state.currentView === 'today') loadToday();
        else loadCalendar();
    } catch (e) {
        if (e instanceof SyntaxError) {
            showToast('❌ 文件格式错误：无效的 JSON', 'error');
        } else if (e.message && !e.message.includes('用户取消')) {
            showToast('❌ 导入失败：' + e.message, 'error');
        }
    }
}

// 按钮绑定
$('#btnExport').addEventListener('click', exportData);
$('#btnImport').addEventListener('click', importData);

// ============================================================
// 视图切换
// ============================================================

function switchView(viewName) {
    state.currentView = viewName;
    dom.tabBtns.forEach(b => b.classList.toggle('active', b.dataset.view === viewName));
    dom.viewToday.classList.toggle('active', viewName === 'today');
    dom.viewCalendar.classList.toggle('active', viewName === 'calendar');
    const $weekly = $('#view-weekly');
    if ($weekly) $weekly.classList.toggle('active', viewName === 'weekly');
    const $settings = $('#view-settings');
    if ($settings) $settings.classList.toggle('active', viewName === 'settings');

    if (viewName === 'today') { loadToday(); }
    else if (viewName === 'calendar') { loadCalendar(); }
    else if (viewName === 'weekly') { loadWeekly(); }
    else if (viewName === 'settings') { loadSettings(); }
    closeDetail();
}

dom.tabBtns.forEach(btn => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
});

// ============================================================
// 今日视图
// ============================================================

async function loadToday() {
    const tagParam = state.tagFilter ? `?tag=${encodeURIComponent(state.tagFilter)}` : '';
    const data = await api.get(`/api/today${tagParam}`);
    state.todayTasks = data.tasks || [];

    if (state.tags.length === 0) {
        try { state.tags = await api.get('/api/tags'); } catch (e) { state.tags = []; }
    }

    const d = new Date(data.date);
    const weekdays = ['周日','周一','周二','周三','周四','周五','周六'];
    dom.todayDate.textContent = `${d.getFullYear()}年${d.getMonth()+1}月${d.getDate()}日 ${weekdays[d.getDay()]}`;

    renderTagFilter();
    renderTemplateStrip();

    dom.todayTaskList.innerHTML = state.todayTasks.map(t => taskCardHTML(t)).join('');

    const isEmpty = state.todayTasks.length === 0;
    dom.todayEmpty.style.display = isEmpty ? 'block' : 'none';

    updateTodayProgress();
    bindTaskEvents();
}

function renderTagFilter() {
    const $filter = $('#tagFilter');
    let html = `<button class="tag-filter-btn ${state.tagFilter === '' ? 'active' : ''}" data-tag="">全部</button>`;
    state.tags.forEach(tag => {
        html += `<button class="tag-filter-btn ${state.tagFilter === tag.id ? 'active' : ''}" data-tag="${tag.id}">
            <span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${tag.color};margin-right:4px;"></span>${tag.id}
        </button>`;
    });
    $filter.innerHTML = html;
    $filter.querySelectorAll('.tag-filter-btn').forEach(btn => {
        btn.addEventListener('click', () => { state.tagFilter = btn.dataset.tag; loadToday(); });
    });
}

async function renderTemplateStrip() {
    if (state.templates.length === 0) {
        try { state.templates = await api.get('/api/templates'); } catch (e) { state.templates = []; }
    }
    const strip = dom.templateStrip;
    if (!strip) return;
    strip.innerHTML = state.templates.map(t => `
        <div class="strip-card" draggable="true" data-tmpl-id="${t.id}"
             style="border-left-color:${t.color || '#7BB3D9'}"
             ondragstart="handleStripDragStart(event)" ondragend="handleStripDragEnd(event)">
            <div class="strip-title">${escapeHTML(t.title)}</div>
            <div class="strip-time">${t.time || ''} · ${t.duration || 30}分钟</div>
        </div>
    `).join('');
}

// 模板横条折叠
dom.templateStripToggle.addEventListener('click', () => {
    const strip = dom.templateStrip;
    const toggle = dom.templateStripToggle;
    const show = strip.style.display === 'none';
    strip.style.display = show ? 'flex' : 'none';
    toggle.classList.toggle('open', show);
});

function taskCardHTML(task) {
    const completed = task.completed ? ' completed' : '';
    const starred = task.starred ? ' starred' : '';
    const title = escapeHTML(task.title);
    const time = task.time || '';
    const duration = task.duration || 30;
    const progress = task.progress || 0;

    const tag = task.tag;
    const tagInfo = state.tags.find(t => t.id === tag);
    const tagDot = tagInfo
        ? `<span class="tag-dot" style="background:${tagInfo.color}" title="${tagInfo.icon} ${tag}"></span>`
        : '';

    const starClass = starred ? ' active' : '';
    const starHTML = (task.type === 'template')
        ? `<span class="star-toggle${starClass}" data-action="star" data-id="${task.id}">★</span>`
        : '';

    const hasNotes = task.notes && task.notes.trim().length > 0;
    const notesExpanded = state.expandedNotes[task.id];
    const notesSection = hasNotes ? `
        <div class="task-notes-toggle" data-action="toggle-notes">📝 ${notesExpanded ? '收起备注' : '查看备注'}</div>
        <div class="task-notes-content" style="display:${notesExpanded ? 'block' : 'none'}">${escapeHTML(task.notes)}</div>
    ` : '';

    return `
        <div class="task-card${completed}${starred}" data-id="${task.id}" data-type="${task.type}">
            <div class="task-check" data-action="toggle"></div>
            ${starHTML}
            <div class="task-time">${time}</div>
            <div class="task-info">
                <div class="task-title">${tagDot}${title}</div>
                <div class="task-duration">${duration}分钟</div>
                ${notesSection}
            </div>
            <div class="task-progress">
                <input type="range" min="0" max="100" value="${progress}" data-action="progress">
                <span>${progress}%</span>
            </div>
            <button class="btn-trash" data-action="trash" title="删除">🗑</button>
        </div>`;
}

function escapeHTML(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
}

function updateTodayProgress() {
    const total = state.todayTasks.length;
    if (total === 0) {
        dom.todayProgressFill.style.width = '0%';
        dom.todayProgressText.textContent = '0%';
        return;
    }
    const sum = state.todayTasks.reduce((acc, t) => acc + (t.progress || 0), 0);
    const avg = Math.round(sum / total);
    dom.todayProgressFill.style.width = avg + '%';
    dom.todayProgressText.textContent = avg + '%';
}

// ============================================================
// 任务卡片事件（进度条 + 完成勾选）
// ============================================================

function bindTaskEvents() {
    document.querySelectorAll('.task-card').forEach(card => {
        // 完成勾选
        card.querySelector('[data-action="toggle"]').addEventListener('click', async (e) => {
            e.stopPropagation();
            const taskId = card.dataset.id;
            const taskType = card.dataset.type;
            const task = state.todayTasks.find(t => t.id === taskId);

            if (taskType === 'template') {
                if (!task.completed) {
                    openReflection(taskId, 'template');
                } else {
                    card.classList.remove('completed');
                    task.completed = false;
                    task.progress = Math.min(task.progress, 99);
                    card.querySelector('.task-check').style.pointerEvents = '';
                    card.querySelector('input[type="range"]').value = task.progress;
                    card.querySelector('.task-progress span').textContent = task.progress + '%';
                    updateTodayProgress();
                }
            } else {
                // 特殊日程：切换完成状态
                if (card.classList.contains('completed')) {
                    // 取消完成
                    card.classList.remove('completed');
                    task.completed = false;
                    task.progress = Math.min(task.progress, 99);
                    await api.put(`/api/special/${taskId}`, {
                        completed: false,
                        progress: task.progress,
                    });
                } else {
                    // 标记完成 → 弹出反思窗
                    openReflection(taskId, 'special');
                }
                updateTodayProgress();
            }
        });

        // 进度条拖动
        const range = card.querySelector('input[type="range"]');
        const label = card.querySelector('.task-progress span');
        range.addEventListener('input', async (e) => {
            const val = parseInt(e.target.value);
            label.textContent = val + '%';

            const task = state.todayTasks.find(t => t.id === card.dataset.id);
            if (task) task.progress = val;
        });

        range.addEventListener('change', async (e) => {
            const val = parseInt(e.target.value);
            const taskId = card.dataset.id;
            const taskType = card.dataset.type;

            if (taskType === 'special') {
                const task = state.todayTasks.find(t => t.id === taskId);
                await api.put(`/api/special/${taskId}`, {
                    progress: val,
                    completed: val >= 100,
                });
                if (val >= 100 && task && !task.completed) {
                    task.completed = true;
                    card.classList.add('completed');
                    openReflection(taskId, taskType);
                }
            } else if (taskType === 'regular') {
                // 常规日程：进度到 100% 也弹出反思窗
                const task = state.todayTasks.find(t => t.id === taskId);
                if (val >= 100 && task && !task.completed) {
                    openReflection(taskId, taskType);
                }
            }
            updateTodayProgress();
        });

        // 星标切换
        const starBtn = card.querySelector('[data-action="star"]');
        if (starBtn) {
            starBtn.addEventListener('click', async (e) => {
                e.stopPropagation();
                const tid = starBtn.dataset.id;
                const tmpl = state.templates.find(t => t.id === tid);
                if (tmpl) {
                    tmpl.starred = !tmpl.starred;
                    await api.put(`/api/templates/${tid}`, { starred: tmpl.starred });
                    loadToday();
                }
            });
        }

        // 编辑模式下点击卡片 → 弹出编辑弹窗
        card.addEventListener('click', (e) => {
            if (!editMode) return;
            // 不拦截操作按钮的点击
            if (e.target.closest('[data-action]')) return;
            e.stopPropagation();
            openEditForm(card.dataset.id, card.dataset.type);
        });

        // 垃圾桶删除
        const trashBtn = card.querySelector('[data-action="trash"]');
        if (trashBtn) {
            trashBtn.addEventListener('click', async (e) => {
                e.stopPropagation();
                const taskId = card.dataset.id;
                const taskType = card.dataset.type;
                const task = state.todayTasks.find(t => t.id === taskId);
                if (!task || !confirm(`确定删除「${task.title}」？`)) return;
                if (taskType === 'special') {
                    await api.del(`/api/special/${taskId}`);
                } else {
                    // 模板类型：从今日周计划中移除
                    const now = new Date();
                    const d = new Date(now);
                    d.setDate(d.getDate() + 4 - (d.getDay() || 7));
                    const yStart = new Date(d.getFullYear(), 0, 1);
                    const wkNum = Math.ceil(((d - yStart) / 86400000 + 1) / 7);
                    const iso = `${d.getFullYear()}-W${String(wkNum).padStart(2,'0')}`;
                    const wd = String(now.getDay() === 0 ? 6 : now.getDay() - 1);
                    const plan = await api.get(`/api/week-plan?week=${iso}`);
                    const days = plan.days || {};
                    if (days[wd]) days[wd] = days[wd].filter(id => id !== taskId);
                    await api.put('/api/week-plan', { week: iso, days });
                }
                loadToday();
            });
        }

        // 备注展开/折叠
        const notesToggle = card.querySelector('[data-action="toggle-notes"]');
        if (notesToggle) {
            notesToggle.addEventListener('click', (e) => {
                e.stopPropagation();
                const taskId = card.dataset.id;
                state.expandedNotes[taskId] = !state.expandedNotes[taskId];
                const expanded = state.expandedNotes[taskId];
                notesToggle.textContent = expanded ? '📝 收起备注' : '📝 查看备注';
                const content = card.querySelector('.task-notes-content');
                if (content) content.style.display = expanded ? 'block' : 'none';
            });
        }
    });
}

// 模板横条拖到今日
let stripDragId = null;
function handleStripDragStart(e) { stripDragId = e.target.closest('.strip-card')?.dataset.tmplId; }
function handleStripDragEnd(e) { stripDragId = null; }
(function(){
    const list = dom.todayTaskList;
    if (!list) return;
    list.addEventListener('dragover', e => { e.preventDefault(); list.classList.add('drag-over-day'); });
    list.addEventListener('dragleave', () => list.classList.remove('drag-over-day'));
    list.addEventListener('drop', async e => {
        e.preventDefault();
        list.classList.remove('drag-over-day');
        if (!stripDragId) return;
        const now = new Date();
        const d = new Date(now);
        d.setDate(d.getDate() + 4 - (d.getDay() || 7));
        const yStart = new Date(d.getFullYear(), 0, 1);
        const wkNum = Math.ceil(((d - yStart) / 86400000 + 1) / 7);
        const iso = `${d.getFullYear()}-W${String(wkNum).padStart(2,'0')}`;
        const wd = String(now.getDay() === 0 ? 6 : now.getDay() - 1);
        const plan = await api.get(`/api/week-plan?week=${iso}`);
        const days = plan.days || {};
        if (!days[wd]) days[wd] = [];
        if (!days[wd].includes(stripDragId)) {
            days[wd].push(stripDragId);
            await api.put('/api/week-plan', { week: iso, days });
        }
        stripDragId = null;
        loadToday();
    });
})();

// ============================================================
// 拖拽排序
// ============================================================

let dragSrcId = null;

function handleDragStart(e) {
    dragSrcId = this.dataset.id;
    this.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', dragSrcId);
}

function handleDragOver(e) {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    this.classList.add('drag-over');
}

function handleDragLeave() {
    this.classList.remove('drag-over');
}

function handleDrop(e) {
    e.preventDefault();
    this.classList.remove('drag-over');
    const targetId = this.dataset.id;
    if (!dragSrcId || dragSrcId === targetId) return;

    // 获取当前 regular 卡片顺序
    const cards = [...document.querySelectorAll('#regularTaskList .task-card')];
    cards.forEach(c => c.classList.remove('dragging'));
    const orderedIds = cards.map(c => c.dataset.id);

    // 从原位移除，插入到目标位之前
    const srcIdx = orderedIds.indexOf(dragSrcId);
    const targetIdx = orderedIds.indexOf(targetId);
    if (srcIdx !== -1 && targetIdx !== -1) {
        orderedIds.splice(srcIdx, 1);
        orderedIds.splice(targetIdx, 0, dragSrcId);
        // 保存到后端
        reorderRegulars(orderedIds);
    }
    dragSrcId = null;
}

async function reorderRegulars(orderedIds) {
    await api.put('/api/regular/reorder', { order: orderedIds });
    // 局部刷新
    loadToday();
}

async function loadCalendar() {
    // 清除旧的日期格子（保留星期头）
    const oldDays = dom.calendarGrid.querySelectorAll('.cal-day');
    oldDays.forEach(d => d.remove());

    const year = state.calendarYear;
    const month = state.calendarMonth;
    dom.calTitle.textContent = `${year}年 ${month}月`;

    // 加载当月数据（含节假日）
    const data = await api.get(`/api/month?year=${year}&month=${month}`);
    state.monthCounts = data.counts || {};
    const holidays = data.holidays || {};

    // 计算第一天是周几（0=周日 → 转为 1=周一）
    const firstDay = new Date(year, month - 1, 1);
    let startDow = firstDay.getDay(); // 0=周日
    startDow = startDow === 0 ? 7 : startDow; // 转为 1=周一

    // 填充前面的空白
    for (let i = 1; i < startDow; i++) {
        const cell = document.createElement('div');
        cell.className = 'cal-day other-month';
        dom.calendarGrid.appendChild(cell);
    }

    // 该月天数
    const daysInMonth = new Date(year, month, 0).getDate();

    for (let day = 1; day <= daysInMonth; day++) {
        const cell = document.createElement('div');
        cell.className = 'cal-day';
        cell.textContent = day;

        const dateStr = `${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
        const holidayInfo = holidays[String(day)];
        const hasSpecial = !!state.monthCounts[day];
        const regularCount = data.regular_count || 0;

        // 节假日标记
        if (holidayInfo) {
            if (holidayInfo.type === 'holiday') {
                cell.classList.add('holiday');
                const label = document.createElement('div');
                label.className = 'holiday-label';
                label.textContent = holidayInfo.name.length > 4
                    ? holidayInfo.name.slice(0, 4) + '…'
                    : holidayInfo.name;
                cell.appendChild(label);
                cell.title = holidayInfo.name;
            } else if (holidayInfo.type === 'workday') {
                cell.classList.add('makeup-workday');
                cell.title = holidayInfo.name;
            }
        }

        // 今天高亮
        if (dateStr === todayStr()) cell.classList.add('today');
        // 选中高亮
        if (dateStr === state.selectedDate) cell.classList.add('selected');

        // 日程指示器（底部一排小点）
        const dots = document.createElement('div');
        dots.className = 'cal-dots';

        // 有特殊日程 → 蓝色点
        if (hasSpecial) {
            const dot = document.createElement('span');
            dot.className = 'cal-dot dot-special';
            dots.appendChild(dot);
        }

        // 有活跃常规日程 → 灰色小点
        if (regularCount > 0) {
            const dot = document.createElement('span');
            dot.className = 'cal-dot dot-regular';
            dots.appendChild(dot);
        }

        // 有日程才添加指示器容器
        if (dots.children.length > 0) {
            cell.appendChild(dots);
        }

        cell.addEventListener('click', () => {
            // 取消上次选中
            dom.calendarGrid.querySelectorAll('.cal-day.selected').forEach(c => c.classList.remove('selected'));
            cell.classList.add('selected');
            state.selectedDate = dateStr;
            // 更新图例中的节假日名称
            updateHolidayLegend(dateStr, holidays);
            openDetail(dateStr);
        });

        dom.calendarGrid.appendChild(cell);
    }

    // 更新图例默认显示
    updateHolidayLegend(null, holidays);

    // 加载近7天快览
    loadWeekStrip();
}

function updateHolidayLegend(selectedDateStr, holidays) {
    const legendName = $('#legendHolidayName');
    if (selectedDateStr && holidays) {
        const day = String(new Date(selectedDateStr).getDate());
        const info = holidays[day];
        if (info) {
            legendName.textContent = '📌 ' + info.name;
            legendName.style.display = '';
            return;
        }
    }
    legendName.style.display = 'none';
}

async function loadWeekStrip() {
    const data = await api.get('/api/week');
    const weeks = data.week_specials || [];
    dom.weekStrip.innerHTML = weeks.map(w => {
        const d = new Date(w.date);
        const tasks = w.tasks || [];
        return `
            <div class="week-card" data-date="${w.date}">
                <div class="week-date">${w.weekday}</div>
                <div class="week-day">${d.getMonth()+1}/${d.getDate()}</div>
                <div class="week-count">${tasks.length} 项日程</div>
            </div>`;
    }).join('');

    // 点击横条卡片 → 日历选中 + 打开右侧面板
    dom.weekStrip.querySelectorAll('.week-card').forEach(card => {
        card.addEventListener('click', () => {
            const dateStr = card.dataset.date;
            state.selectedDate = dateStr;
            // 切换到对应月份
            const d = new Date(dateStr);
            state.calendarYear = d.getFullYear();
            state.calendarMonth = d.getMonth() + 1;
            loadCalendar().then(() => openDetail(dateStr));
        });
    });

    // 如果没有近7天日程，显示空状态
    if (weeks.length === 0 && dom.weekStrip.children.length === 0) {
        dom.weekStrip.innerHTML = '<div style="padding:12px;color:#999;font-size:13px;">近7天暂无特殊日程</div>';
    }
}

// 日历翻页
$('#calPrev').addEventListener('click', () => {
    if (state.calendarMonth === 1) {
        state.calendarYear--;
        state.calendarMonth = 12;
    } else {
        state.calendarMonth--;
    }
    loadCalendar();
});

$('#calNext').addEventListener('click', () => {
    if (state.calendarMonth === 12) {
        state.calendarYear++;
        state.calendarMonth = 1;
    } else {
        state.calendarMonth++;
    }
    loadCalendar();
});

// ============================================================
// 右侧详情面板
// ============================================================

async function openDetail(dateStr) {
    const data = await api.get(`/api/date?date=${dateStr}`);
    const tasks = data.tasks || [];
    const d = new Date(dateStr);
    dom.detailDate.textContent = `${d.getMonth()+1}月${d.getDate()}日 详情`;

    if (tasks.length === 0) {
        dom.detailBody.innerHTML = '<div style="color:#999;font-size:13px;padding:20px 0;">当天暂无日程安排</div>';
    } else {
        dom.detailBody.innerHTML = tasks.map(t => `
            <div class="task-card" style="margin-bottom:8px;flex-wrap:wrap;">
                <div class="task-time">${t.time || ''}</div>
                <div class="task-info">
                    <div class="task-title">${escapeHTML(t.title)}</div>
                    <div class="task-duration">${t.duration || 0}分钟 · ${t.type === 'regular' ? '常规' : '特殊'}</div>
                </div>
            </div>
        `).join('');
    }

    dom.detailPanel.classList.add('open');
    // 存储当前查看日期到按钮
    dom.btnAddDetail.dataset.date = dateStr;
}

function closeDetail() {
    dom.detailPanel.classList.remove('open');
}

$('#detailClose').addEventListener('click', closeDetail);

// 面板内添加按钮
dom.btnAddDetail.addEventListener('click', () => {
    const dateStr = dom.btnAddDetail.dataset.date || todayStr();
    openAddForm('special', dateStr);
});

// ============================================================
// 添加/编辑弹窗
// ============================================================

function openAddForm(type, defaultDate) {
    state.editMode = false;
    state.editTaskId = null;
    state.editTaskType = 'template';

    $('#modalTitle').textContent = '添加日程模板';
    $('#inputId').value = '';
    $('#inputTitle').value = '';
    $('#inputTime').value = '08:00';
    $('#inputDuration').value = '30';
    $('#inputTag').value = '';
    $('#inputNotes').value = '';
    $('#modalDelete').style.display = 'none';
    populateTagSelect();
    showModal('modalForm');
}

function openEditForm(taskId, taskType) {
    state.editMode = true;
    state.editTaskId = taskId;
    state.editTaskType = 'template';

    const task = state.todayTasks.find(t => t.id === taskId) || state.templates.find(t => t.id === taskId);

    $('#modalTitle').textContent = '编辑日程';
    $('#inputId').value = taskId;
    $('#inputTitle').value = task ? task.title : '';
    $('#inputTime').value = task ? task.time : '08:00';
    $('#inputDuration').value = task ? (task.duration || 30) : 30;
    $('#inputTag').value = task ? (task.tag || '') : '';
    $('#inputNotes').value = task ? (task.notes || '') : '';
    $('#modalDelete').style.display = 'inline-block';
    populateTagSelect();
    showModal('modalForm');
}

function toggleSpecialFields(type) {
    document.querySelectorAll('.special-only').forEach(el => {
        el.style.display = type === 'special' ? '' : 'none';
        if (type === 'special') {
            el.previousElementSibling && el.previousElementSibling.tagName === 'LABEL' && (el.previousElementSibling.style.display = '');
        } else {
            el.previousElementSibling && el.previousElementSibling.tagName === 'LABEL' &&
                el.classList.contains('special-only') && (el.previousElementSibling.style.display = 'none');
        }
    });
    document.querySelectorAll('label.special-only').forEach(l => {
        l.style.display = type === 'special' ? '' : 'none';
    });
    // 重复模式区域：仅常规日程显示
    const recurrenceSection = $('#recurrenceSection');
    if (recurrenceSection) {
        recurrenceSection.style.display = type === 'regular' ? '' : 'none';
    }
    if (type === 'regular') {
        updateRecurrenceUI();
    }
}

function updateRecurrenceUI() {
    const rtype = $('#inputRecurrenceType').value;
    ['Weekly','Monthly','Interval'].forEach(suffix => {
        const el = $('#recurrence' + suffix);
        if (el) el.style.display = (rtype === suffix.toLowerCase()) ? '' : 'none';
    });
}

function buildRecurrenceObj() {
    const rtype = $('#inputRecurrenceType').value;
    if (rtype === 'daily') return { type: 'daily' };
    if (rtype === 'weekly') {
        const days = [];
        document.querySelectorAll('.weekday-picker button.active').forEach(b => days.push(parseInt(b.dataset.d)));
        return { type: 'weekly', weekdays: days.length > 0 ? days : [0,1,2,3,4] };
    }
    if (rtype === 'monthly') {
        return { type: 'monthly', monthDay: parseInt($('#inputMonthDay').value) || 1 };
    }
    if (rtype === 'interval') {
        return { type: 'interval', intervalDays: parseInt($('#inputIntervalDays').value) || 3, startDate: todayStr() };
    }
    return { type: 'daily' };
}

function populateRecurrenceUI(recurrence) {
    if (!recurrence || recurrence.type === 'daily') {
        $('#inputRecurrenceType').value = 'daily';
        $('#recurrenceWeekly').style.display = 'none';
        $('#recurrenceMonthly').style.display = 'none';
        $('#recurrenceInterval').style.display = 'none';
        return;
    }
    $('#inputRecurrenceType').value = recurrence.type;
    if (recurrence.type === 'weekly' && recurrence.weekdays) {
        document.querySelectorAll('.weekday-picker button').forEach(b => {
            b.classList.toggle('active', recurrence.weekdays.includes(parseInt(b.dataset.d)));
        });
        $('#recurrenceWeekly').style.display = '';
    }
    if (recurrence.type === 'monthly') {
        $('#inputMonthDay').value = recurrence.monthDay || 1;
        $('#recurrenceMonthly').style.display = '';
    }
    if (recurrence.type === 'interval') {
        $('#inputIntervalDays').value = recurrence.intervalDays || 3;
        $('#recurrenceInterval').style.display = '';
    }
}

function populateTagSelect() {
    const $sel = $('#inputTag');
    if (!$sel) return;
    $sel.innerHTML = '<option value="">无标签</option>';
    state.tags.forEach(tag => {
        $sel.innerHTML += `<option value="${tag.id}">${tag.icon} ${tag.id}</option>`;
    });
    // 如果 value 已在选项中则保持，否则回退到空
    if ($sel.dataset.prevValue && [...$sel.options].some(o => o.value === $sel.dataset.prevValue)) {
        $sel.value = $sel.dataset.prevValue;
    }
}

// 重复模式切换（仅在元素存在时绑定）
const $recType = $('#inputRecurrenceType');
if ($recType) $recType.addEventListener('change', updateRecurrenceUI);

const $weekPicker = document.querySelector('.weekday-picker');
if ($weekPicker) {
    $weekPicker.addEventListener('click', (e) => {
        const btn = e.target.closest('button');
        if (!btn) return;
        btn.classList.toggle('active');
    });
}

// 类型切换按钮
$$('.type-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        $$('.type-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        state.editTaskType = btn.dataset.type;
        toggleSpecialFields(btn.dataset.type);
    });
});

// 保存
$('#modalSave').addEventListener('click', async () => {
    const title = $('#inputTitle').value.trim();
    if (!title) { alert('请输入日程标题'); return; }

    const body = {
        title: title,
        time: $('#inputTime').value || '08:00',
        duration: parseInt($('#inputDuration').value) || 30,
        tag: $('#inputTag').value || null,
        notes: $('#inputNotes').value.trim(),
        color: $('#inputTmplColor')?.value || '#7BB3D9',
    };

    if (state.editMode) {
        await api.put(`/api/templates/${state.editTaskId}`, body);
    } else {
        // 始终创建模板
        await api.post('/api/templates', body);
    }

    hideModal('modalForm');
    state.templates = []; // 强制刷新模板缓存
    if (state.currentView === 'today') loadToday();
    else if (state.currentView === 'weekly') loadWeekly();
    else loadCalendar();
    if (state.selectedDate) openDetail(state.selectedDate);
});

// 删除
$('#modalDelete').addEventListener('click', async () => {
    if (!confirm('确定要删除这个日程吗？')) return;
    const url = `/api/${state.editTaskType}/${state.editTaskId}`;
    await api.del(url);
    hideModal('modalForm');
    if (state.currentView === 'today') loadToday();
    else loadCalendar();
    if (state.selectedDate) openDetail(state.selectedDate);
});

// 取消
$('#modalCancel').addEventListener('click', () => hideModal('modalForm'));
$('#modalClose').addEventListener('click', () => hideModal('modalForm'));

// 顶层添加按钮
dom.btnAddTask.addEventListener('click', () => openAddForm());

// 编辑模式切换
let editMode = false;
dom.btnEditMode.addEventListener('click', () => {
    editMode = !editMode;
    dom.btnEditMode.classList.toggle('active', editMode);
    dom.btnEditMode.textContent = editMode ? '✎ 完成' : '✎ 编辑';
    document.querySelectorAll('.view-panel.active').forEach(v => v.classList.toggle('edit-mode', editMode));
});

// ============================================================
// 完成反思弹窗
// ============================================================

function openReflection(taskId, taskType) {
    state.qualityScore = 0;
    $('#reflectionTaskId').value = taskId;
    // 存储任务类型，供保存时判断
    $('#reflectionTaskId').dataset.taskType = taskType || 'special';
    $('#inputReflection').value = '';

    // 重置星级
    $$('#qualityStars span').forEach(s => s.classList.remove('active'));
    // 默认 3 星
    highlightStars(3);
    state.qualityScore = 3;

    showModal('modalReflection');
}

function highlightStars(score) {
    $$('#qualityStars span').forEach(s => {
        s.classList.toggle('active', parseInt(s.dataset.v) <= score);
    });
}

$$('#qualityStars span').forEach(star => {
    star.addEventListener('click', () => {
        state.qualityScore = parseInt(star.dataset.v);
        highlightStars(state.qualityScore);
    });
    star.addEventListener('mouseenter', () => highlightStars(parseInt(star.dataset.v)));
});

$('#qualityStars').addEventListener('mouseleave', () => highlightStars(state.qualityScore));

// 保存反思
$('#reflectionSave').addEventListener('click', async () => {
    const taskId = $('#reflectionTaskId').value;
    const taskType = $('#reflectionTaskId').dataset.taskType || 'special';
    const reflection = $('#inputReflection').value.trim();

    if (taskType === 'template') {
        // 模板日程：保存反思到 reflections 存储
        const task = state.todayTasks.find(t => t.id === taskId);
        const title = task ? task.title : '';
        await api.post('/api/reflections', {
            task_id: taskId, task_title: title,
            quality: state.qualityScore, reflection: reflection,
        });
        // UI 更新
        if (task) { task.completed = true; task.progress = 100; }
        const card = document.querySelector(`.task-card[data-id="${taskId}"]`);
        if (card) {
            card.classList.add('completed');
            card.querySelector('.task-check').style.pointerEvents = 'none';
            card.querySelector('input[type="range"]').value = 100;
            card.querySelector('.task-progress span').textContent = '100%';
        }
        updateTodayProgress();
    } else {
        // 特殊日程：持久化到后端
        await api.put(`/api/special/${taskId}`, {
            completed: true, progress: 100,
            quality: String(state.qualityScore), reflection: reflection,
        });
        loadToday();
    }

    hideModal('modalReflection');
});

$('#reflectionCancel').addEventListener('click', () => hideModal('modalReflection'));
$('#reflectionClose').addEventListener('click', () => hideModal('modalReflection'));

// ============================================================
// 弹窗通用方法
// ============================================================

function showModal(id) {
    $('#' + id).classList.add('show');
    $('#overlay').classList.add('show');
}

function hideModal(id) {
    $('#' + id).classList.remove('show');
    $('#overlay').classList.remove('show');
}

// 点击遮罩关闭弹窗
$('#overlay').addEventListener('click', () => {
    $$('.modal.show').forEach(m => m.classList.remove('show'));
    $('#overlay').classList.remove('show');
});

// ============================================================
// 周计划视图
// ============================================================

// 获取当前 ISO 周号
function getWeekInfo(date) {
    const d = new Date(date);
    const dayNum = d.getDay() || 7; // 周日=7
    d.setDate(d.getDate() + 4 - dayNum); // 调整到周四
    const yearStart = new Date(d.getFullYear(), 0, 1);
    const weekNum = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
    // 计算该周星期一的日期
    const monday = new Date(date);
    monday.setDate(monday.getDate() - (dayNum - 1));
    return { year: d.getFullYear(), week: weekNum, weekKey: `${d.getFullYear()}-W${String(weekNum).padStart(2,'0')}`, monday };
}

const WEEKDAY_NAMES = ['周一','周二','周三','周四','周五','周六','周日'];

function getMondayOfWeek(weekKey) {
    const parts = weekKey.split('-W');
    const year = parseInt(parts[0]), week = parseInt(parts[1]);
    const jan4 = new Date(year, 0, 4);
    const jan4Day = jan4.getDay() || 7;
    const firstMonday = new Date(jan4);
    firstMonday.setDate(jan4.getDate() - (jan4Day - 1));
    const monday = new Date(firstMonday);
    monday.setDate(firstMonday.getDate() + (week - 1) * 7);
    return monday;
}

function formatDate(date) {
    return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
}

async function loadWeekly() {
    const weekInfo = getWeekInfo(state.weeklyMonday || todayStr());
    state.weeklyWeekKey = weekInfo.weekKey;
    state.weeklyMonday = formatDate(weekInfo.monday);
    $('#weeklyTitle').textContent = `${weekInfo.year}年 第${weekInfo.week}周`;

    // 加载模板
    const templates = await api.get('/api/templates');
    renderTemplates(templates);

    // 加载周计划
    const plan = await api.get(`/api/week-plan?week=${weekInfo.weekKey}`);
    state.weeklyDays = plan.days || {};
    renderWeekGrid(weekInfo.monday);

    // 加载周便签
    const note = await api.get(`/api/journal-notes?key=${weekInfo.weekKey}`);
    $('#weeklyNote').value = note.content || '';
}

function renderTemplates(templates) {
    state.templates = templates || [];
    const list = $('#templateList');
    list.innerHTML = state.templates.map(t => `
        <div class="template-card" draggable="true" data-tmpl-id="${t.id}"
             style="border-left-color:${t.color || '#7BB3D9'}"
             ondragstart="handleTmplDragStart(event)" ondragend="handleTmplDragEnd(event)">
            <div class="tmpl-title">${escapeHTML(t.title)}</div>
            <div class="tmpl-time">${t.time || ''} · ${t.duration || 30}分钟</div>
            <div class="tmpl-actions">
                <button onclick="event.stopPropagation();editTemplate('${t.id}')" title="编辑">✎</button>
                <button onclick="event.stopPropagation();copyTemplate('${t.id}')" title="复制">📋</button>
                <button onclick="event.stopPropagation();deleteTemplate('${t.id}')" title="删除" style="font-size:12px">✕</button>
            </div>
        </div>
    `).join('');
}

function renderWeekGrid(monday) {
    const grid = $('#weekGrid');
    const todayStrLocal = todayStr();
    let html = '';
    for (let i = 0; i < 7; i++) {
        const day = new Date(monday);
        day.setDate(monday.getDate() + i);
        const dateStr = formatDate(day);
        const isToday = dateStr === todayStrLocal;
        const dayTemplates = state.weeklyDays[String(i)] || [];

        html += `<div class="day-column${isToday ? ' today-col' : ''}" data-day="${i}" data-date="${dateStr}"
                     ondragover="handleDayDragOver(event)" ondragleave="handleDayDragLeave(event)" ondrop="handleDayDrop(event)">
            <div class="day-col-header">
                <div class="day-date">${day.getDate()}</div>
                <div class="day-weekday">${WEEKDAY_NAMES[i]}</div>
            </div>
            <div class="day-col-body" id="dayBody${i}">`;

        // 按时间排序后渲染
        const sortedTemplates = dayTemplates.map(id => state.templates.find(t => t.id === id)).filter(Boolean);
        sortedTemplates.sort((a, b) => (a.time || '').localeCompare(b.time || ''));
        sortedTemplates.forEach((tmpl, idx) => {
            html += `<div class="day-schedule-item" style="border-left-color:${tmpl.color || '#7BB3D9'}">
                <span class="item-title">${escapeHTML(tmpl.title)}</span>
                <span class="item-time">${tmpl.time || ''}</span>
                <button class="item-remove" onclick="removeDaySchedule('${i}','${tmpl.id}')">✕</button>
            </div>`;
        });

        html += `</div>
            <div class="day-note-toggle" onclick="toggleDayNote('${i}','${dateStr}')">📝 日便签</div>
            <textarea class="day-note-input" id="dayNote${i}" rows="2" placeholder="今日感悟..."
                      onblur="saveDayNote('${i}','${dateStr}')"></textarea>
        </div>`;
    }
    grid.innerHTML = html;

    // 延迟加载日便签
    setTimeout(async () => {
        for (let i = 0; i < 7; i++) {
            const day = new Date(monday);
            day.setDate(monday.getDate() + i);
            const note = await api.get(`/api/journal-notes?key=${formatDate(day)}`);
            const ta = document.getElementById('dayNote' + i);
            if (ta && note.content) ta.value = note.content;
        }
    }, 50);
}

// --- 模板拖拽 ---
let dragTmplId = null;
function handleTmplDragStart(e) {
    dragTmplId = e.target.closest('.template-card')?.dataset.tmplId;
    e.target.closest('.template-card')?.classList.add('dragging-tmpl');
    e.dataTransfer.effectAllowed = 'copy';
}
function handleTmplDragEnd(e) {
    e.target.closest('.template-card')?.classList.remove('dragging-tmpl');
    dragTmplId = null;
}

function handleDayDragOver(e) {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    e.currentTarget.classList.add('drag-over-day');
}
function handleDayDragLeave(e) {
    e.currentTarget.classList.remove('drag-over-day');
}
async function handleDayDrop(e) {
    e.preventDefault();
    e.currentTarget.classList.remove('drag-over-day');
    const dayIdx = e.currentTarget.dataset.day;
    if (!dragTmplId || dayIdx === undefined) return;

    const days = state.weeklyDays;
    if (!days[dayIdx]) days[dayIdx] = [];
    if (!days[dayIdx].includes(dragTmplId)) {
        days[dayIdx].push(dragTmplId);
        await api.put('/api/week-plan', { week: state.weeklyWeekKey, days });
        const monday = getMondayOfWeek(state.weeklyWeekKey);
        renderWeekGrid(monday);
        reloadDayNotes(monday);
        showSyncPrompt();
    }
}

// --- 移除日程 ---
async function removeDaySchedule(dayIdx, tmplId) {
    const days = state.weeklyDays;
    if (days[String(dayIdx)]) {
        days[String(dayIdx)] = days[String(dayIdx)].filter(id => id !== tmplId);
        await api.put('/api/week-plan', { week: state.weeklyWeekKey, days });
        const monday = getMondayOfWeek(state.weeklyWeekKey);
        renderWeekGrid(monday);
        reloadDayNotes(monday);
        // 同步弹窗
        showSyncPrompt();
    }
}

// 周计划修改后的同步弹窗
function showSyncPrompt() {
    const today = new Date();
    const wd = String(today.getDay() === 0 ? 6 : today.getDay() - 1);
    const days = state.weeklyDays;
    const todayIds = days[wd] || [];
    if (todayIds.length === 0) {
        // 今天没有安排，直接刷新今日即可
        if (state.currentView === 'today') loadToday();
        return;
    }
    // 询问是否同步
    if (confirm('本周计划已更新。是否刷新今日视图以反映变更？')) {
        if (state.currentView === 'today') loadToday();
    }
}

// --- 模板编辑/复制/删除 ---
function editTemplate(id) {
    const tmpl = (state.templates || []).find(t => t.id === id);
    if (!tmpl) return;
    $('#modalTemplateTitle').textContent = '编辑模板';
    $('#inputTmplId').value = id;
    $('#inputTmplTitle').value = tmpl.title;
    $('#inputTmplTime').value = tmpl.time || '08:00';
    $('#inputTmplDuration').value = tmpl.duration || 30;
    $('#inputTmplColor').value = tmpl.color || '#7BB3D9';
    populateTmplTagSelect(tmpl.tag || '');
    showModal('modalTemplate');
}

function populateTmplTagSelect(selected) {
    const $sel = $('#inputTmplTag');
    if (!$sel) return;
    $sel.innerHTML = '<option value="">无标签</option>';
    (state.tags || []).forEach(tag => {
        $sel.innerHTML += `<option value="${tag.id}" ${tag.id === selected ? 'selected' : ''}>${tag.icon} ${tag.id}</option>`;
    });
}
async function copyTemplate(id) {
    await api.post(`/api/templates/${id}/copy`);
    loadWeekly();
}
async function deleteTemplate(id) {
    if (!confirm('确定删除这个模板？')) return;
    await api.del(`/api/templates/${id}`);
    loadWeekly();
}

// 模板弹窗事件
$('#btnAddTemplate').addEventListener('click', () => {
    $('#modalTemplateTitle').textContent = '添加模板';
    $('#inputTmplId').value = '';
    $('#inputTmplTitle').value = '';
    $('#inputTmplTime').value = '08:00';
    $('#inputTmplDuration').value = '30';
    $('#inputTmplColor').value = '#7BB3D9';
    populateTmplTagSelect('');
    showModal('modalTemplate');
});
$('#modalTemplateSave').addEventListener('click', async () => {
    const title = $('#inputTmplTitle').value.trim();
    if (!title) { alert('请输入模板标题'); return; }
    const body = {
        title, time: $('#inputTmplTime').value || '08:00',
        duration: parseInt($('#inputTmplDuration').value) || 30,
        color: $('#inputTmplColor').value || '#7BB3D9',
        tag: $('#inputTmplTag').value || null,
    };
    const id = $('#inputTmplId').value;
    if (id) await api.put(`/api/templates/${id}`, body);
    else await api.post('/api/templates', body);
    hideModal('modalTemplate');
    loadWeekly();
});
$('#modalTemplateDelete').addEventListener('click', async () => {
    const id = $('#inputTmplId').value;
    if (id && confirm('确定删除？')) {
        await api.del(`/api/templates/${id}`);
        hideModal('modalTemplate');
        loadWeekly();
    }
});
$('#modalTemplateCancel').addEventListener('click', () => hideModal('modalTemplate'));
$('#modalTemplateClose').addEventListener('click', () => hideModal('modalTemplate'));

// --- 周便签自动保存 ---
let _weeklyNoteTimer = null;
$('#weeklyNote').addEventListener('input', () => {
    clearTimeout(_weeklyNoteTimer);
    _weeklyNoteTimer = setTimeout(async () => {
        await api.put('/api/journal-notes', {
            key: state.weeklyWeekKey,
            content: $('#weeklyNote').value,
        });
    }, 1000);
});

// --- 日便签 ---
function toggleDayNote(dayIdx, dateStr) {
    const ta = document.getElementById('dayNote' + dayIdx);
    if (!ta) return;
    const show = ta.style.display === 'none' || ta.style.display === '';
    ta.style.display = show ? 'block' : 'none';
    if (show) ta.focus();
}
async function saveDayNote(dayIdx, dateStr) {
    const ta = document.getElementById('dayNote' + dayIdx);
    if (!ta) return;
    await api.put('/api/journal-notes', { key: dateStr, content: ta.value });
}

async function reloadDayNotes(monday) {
    for (let i = 0; i < 7; i++) {
        const day = new Date(monday);
        day.setDate(monday.getDate() + i);
        const note = await api.get(`/api/journal-notes?key=${formatDate(day)}`);
        const ta = document.getElementById('dayNote' + i);
        if (ta && note.content) ta.value = note.content;
    }
}

// --- 周导航 ---
$('#weeklyPrev').addEventListener('click', () => {
    const monday = getMondayOfWeek(state.weeklyWeekKey);
    monday.setDate(monday.getDate() - 7);
    state.weeklyMonday = formatDate(monday);
    loadWeekly();
});
$('#weeklyNext').addEventListener('click', () => {
    const monday = getMondayOfWeek(state.weeklyWeekKey);
    monday.setDate(monday.getDate() + 7);
    state.weeklyMonday = formatDate(monday);
    loadWeekly();
});

// --- 复制上周 ---
$('#btnCopyLastWeek').addEventListener('click', async () => {
    const currentMonday = getMondayOfWeek(state.weeklyWeekKey);
    const lastMonday = new Date(currentMonday);
    lastMonday.setDate(lastMonday.getDate() - 7);
    const lastWeekInfo = getWeekInfo(formatDate(lastMonday));
    if (!confirm(`将 ${lastWeekInfo.weekKey} 的安排复制到本周？`)) return;
    const result = await api.post('/api/week-plan/copy-last', {
        from_week: lastWeekInfo.weekKey,
        to_week: state.weeklyWeekKey,
    });
    state.weeklyDays = result.days || {};
    const monday = getMondayOfWeek(state.weeklyWeekKey);
    renderWeekGrid(monday);
    reloadDayNotes(monday);
});

// ============================================================
// 设置页面
// ============================================================

async function loadSettings() {
    // 加载关于信息
    try {
        const data = await api.get('/api/about');
        const bili = document.getElementById('contactBilibili');
        const dy = document.getElementById('contactDouyin');
        const gh = document.getElementById('contactGithub');
        const auth = document.getElementById('settingsAuthor');
        if (bili) { bili.textContent = data.bilibili || '—'; bili.href = data.bilibili_url || '#'; }
        if (dy) { dy.textContent = data.douyin || '—'; dy.href = data.douyin_url || '#'; }
        if (gh) { gh.textContent = data.github || '—'; gh.href = data.github_url || '#'; }
        if (auth) auth.textContent = data.author || 'a=w²l';
    } catch (e) {}

    // 开机自启
    updateStartupUI();
    // 暗色模式
    updateDarkModeUI();
    // 统计
    loadStats();
    // 备份信息
    loadBackupInfo();
    // 反思记录
    loadReflections();
}

// 设置侧边栏切换
document.querySelectorAll('.settings-nav-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        document.querySelectorAll('.settings-nav-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        document.querySelectorAll('.settings-section').forEach(s => s.classList.remove('active'));
        const sec = document.getElementById('sec-' + btn.dataset.section);
        if (sec) sec.classList.add('active');
    });
});

// 暗色模式
function updateDarkModeUI() {
    const btn = $('#btnDarkMode');
    if (!btn) return;
    const isDark = document.body.classList.contains('dark');
    btn.textContent = isDark ? '开启' : '关闭';
    btn.className = 'startup-toggle-btn ' + (isDark ? 'off' : 'on');
    if (localStorage.getItem('dark_mode') === 'true' && !isDark) {
        document.body.classList.add('dark');
    }
    if (localStorage.getItem('dark_mode') === 'false' && isDark) {
        document.body.classList.remove('dark');
    }
}
$('#btnDarkMode').addEventListener('click', () => {
    const isDark = !document.body.classList.contains('dark');
    document.body.classList.toggle('dark', isDark);
    localStorage.setItem('dark_mode', isDark ? 'true' : 'false');
    updateDarkModeUI();
});

// 开机自启
async function updateStartupUI() {
    const btn = $('#btnStartupToggle');
    if (!btn) return;
    try {
        const status = await api.get('/api/startup-status');
        btn.textContent = status.enabled ? '已开启' : '已关闭';
        btn.className = 'startup-toggle-btn ' + (status.enabled ? 'on' : 'off');
    } catch (e) { btn.textContent = '—'; }
}
$('#btnStartupToggle').addEventListener('click', async () => {
    const btn = $('#btnStartupToggle');
    btn.textContent = '...';
    try {
        const r = await api.post('/api/startup-toggle');
        btn.textContent = r.enabled ? '已开启' : '已关闭';
        btn.className = 'startup-toggle-btn ' + (r.enabled ? 'on' : 'off');
        showToast(r.message, r.enabled ? 'success' : 'info');
    } catch (e) { updateStartupUI(); }
});

// 统计
async function loadStats() {
    try {
        const s = await api.get('/api/stats');
        document.getElementById('statTemplates').textContent = s.templates || 0;
        document.getElementById('statToday').textContent = s.tasks_today || 0;
        document.getElementById('statSpecials').textContent = s.specials_total || 0;
        document.getElementById('statNotes').textContent = s.journal_count || 0;
    } catch (e) {}
}

// 备份信息
function loadBackupInfo() { document.getElementById('backupInfo').textContent = '每天首次启动时自动备份（保留7天）'; }

// 反思记录
async function loadReflections() {
    const list = document.getElementById('reflectionsList');
    if (!list) return;
    try {
        const data = await api.get('/api/reflections?limit=30');
        if (!data.length) {
            list.innerHTML = '<p style="color:var(--text-secondary);font-size:13px">暂无反思记录。完成任务并填写反思后这里就会出现。</p>';
            return;
        }
        list.innerHTML = data.map(r => {
            const stars = '★'.repeat(r.quality || 3) + '☆'.repeat(5 - (r.quality || 3));
            return `<div class="reflection-card">
                <div class="rf-header"><span class="rf-task">${escapeHTML(r.task_title || '未命名')}</span><span class="rf-date">${r.date} ${r.time||''}</span></div>
                <div class="rf-stars">${stars}</div>
                <div class="rf-text">${escapeHTML(r.reflection || '(无文字)')}</div>
            </div>`;
        }).join('');
    } catch (e) { list.innerHTML = '<p style="color:var(--text-secondary);font-size:13px">加载失败</p>'; }
}

// 数据操作按钮
$('#btnSettingsExport').addEventListener('click', exportData);
$('#btnSettingsImport').addEventListener('click', importData);
$('#btnExportCSV').addEventListener('click', async () => {
    window.open('/api/export-csv', '_blank');
    showToast('CSV 已下载', 'success');
});
$('#btnRepair').addEventListener('click', async () => {
    if (!confirm('修复数据将清理无效引用和空周计划，确定继续？')) return;
    const r = await api.get('/api/repair');
    showToast(`修复完成：清理了 ${r.fixed} 项`, 'success');
    loadStats();
});

// 快捷键
document.addEventListener('keydown', e => {
    if (e.ctrlKey && e.shiftKey && e.key === 'X') { e.preventDefault(); /* 窗口显隐由托盘控制 */ }
    if (e.ctrlKey && e.key === 'n') { e.preventDefault(); openAddForm(); }
    if (e.ctrlKey && e.key === '1') { e.preventDefault(); switchView('today'); }
    if (e.ctrlKey && e.key === '2') { e.preventDefault(); switchView('calendar'); }
    if (e.ctrlKey && e.key === '3') { e.preventDefault(); switchView('weekly'); }
    if (e.ctrlKey && e.key === '4') { e.preventDefault(); switchView('settings'); }
});

// 恢复暗色模式偏好
if (localStorage.getItem('dark_mode') === 'true') document.body.classList.add('dark');

// ============================================================
// 初始化：先检测后端是否可用
// ============================================================

async function checkServer(retries = 5) {
    for (let i = 0; i < retries; i++) {
        try {
            const resp = await fetch('/api/today');
            if (resp.ok) return true;
        } catch (e) {}
        if (i < retries - 1) await new Promise(r => setTimeout(r, 500));
    }
    return false;
}

async function init() {
    const $guide = $('#startupGuide');
    const $status = $('#startupStatus');
    const $main = $('.main-container');
    const $topbar = $('.topbar');

    const ok = await checkServer();
    if (ok) {
        // 后端可用 → 隐藏引导，显示主界面
        $guide.style.display = 'none';
        $main.style.display = 'flex';
        $topbar.style.display = 'flex';
        switchView('today');
        // 首次访问弹出新手指引
        if (!localStorage.getItem('onboarding_dont_show')) {
            setTimeout(() => {
                showOnboardingStep(1);
                showModal('onboardingModal');
            }, 500);
        }
    } else {
        // 后端不可用 → 显示引导页（默认已有 display:flex）
        $status.textContent = '未检测到后端服务（端口 8765）';
    }
}

// 重新检测按钮
$('#startupRetry').addEventListener('click', async () => {
    const $status = $('#startupStatus');
    $status.textContent = '正在检测...';
    const ok = await checkServer();
    if (ok) {
        // 后端已就绪，刷新进入主界面
        location.reload();
    } else {
        $status.textContent = '仍未检测到后端服务，请按上方指引启动';
    }
});

// ============================================================
// 新手指引
// ============================================================

let onboardingStep = 1;
const MAX_ONBOARDING_STEPS = 6;

function showOnboardingStep(step) {
    document.querySelectorAll('.onboarding-step').forEach(s => s.classList.remove('active'));
    const target = document.querySelector('.onboarding-step[data-step="' + step + '"]');
    if (target) target.classList.add('active');
    document.querySelectorAll('.step-dot').forEach(d => d.classList.toggle('active', d.dataset.dot == step));
    $('#onboardingPrev').disabled = step === 1;
    $('#onboardingNext').textContent = step === MAX_ONBOARDING_STEPS ? '完成' : '下一步';
    onboardingStep = step;
}

$('#onboardingNext').addEventListener('click', () => {
    if (onboardingStep < MAX_ONBOARDING_STEPS) {
        showOnboardingStep(onboardingStep + 1);
    } else {
        closeOnboarding();
    }
});

$('#onboardingPrev').addEventListener('click', () => {
    if (onboardingStep > 1) showOnboardingStep(onboardingStep - 1);
});

$('#onboardingClose').addEventListener('click', closeOnboarding);

function closeOnboarding() {
    if ($('#onboardingDontShow').checked) {
        localStorage.setItem('onboarding_dont_show', 'true');
    }
    hideModal('onboardingModal');
}

// 帮助按钮：重新打开指引
$('#btnHelp').addEventListener('click', () => {
    showOnboardingStep(1);
    showModal('onboardingModal');
});

init();
