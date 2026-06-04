// ===== MindFlow App =====
(function () {
  'use strict';

  // ===== Constants =====
  const STORAGE_KEY = 'mindflow_data';
  const CATEGORIES = {
    inbox: { label: '收件箱', icon: '📥' },
    quick: { label: '立即做', icon: '⚡' },
    scheduled: { label: '安排做', icon: '📅' },
    someday: { label: '以后看', icon: '💭' },
    done: { label: '已完成', icon: '✅' },
    trash: { label: '不重要', icon: '🗑️' },
  };

  const TASK_TEMPLATES = {
    research: [
      { text: '明确要搜索的关键问题', done: false },
      { text: '搜索并浏览前3个结果', done: false },
      { text: '记录核心结论（一句话总结）', done: false },
    ],
    shopping: [
      { text: '明确需求和预算范围', done: false },
      { text: '搜索推荐 / 看测评', done: false },
      { text: '对比3个选项，选择下单', done: false },
    ],
    habit: [
      { text: '确定最小可执行动作（5分钟内能做的）', done: false },
      { text: '设定触发时机（什么时候做）', done: false },
      { text: '完成第一次，记录感受', done: false },
    ],
    project: [
      { text: '明确最终交付物是什么', done: false },
      { text: '列出需要的资源和前置条件', done: false },
      { text: '拆分第一个里程碑', done: false },
      { text: '确定第一步行动', done: false },
    ],
    learn: [
      { text: '找到一个入门教程或文章', done: false },
      { text: '花20分钟快速浏览', done: false },
      { text: '动手做一个最小练习', done: false },
      { text: '总结3个关键收获', done: false },
    ],
    custom: [],
  };

  const MOTIVATIONS = [
    '"做了60分的事 > 计划了100分但没做的事"',
    '"千里之行，始于足下"',
    '"完成比完美更重要"',
    '"今天的一小步，明天的一大步"',
    '"不要等到万事俱备，先开始就好"',
    '"你不需要很厉害才能开始，但你需要开始才能很厉害"',
    '"最好的时间是十年前，其次是现在"',
    '"专注于进步，而非完美"',
  ];

  // ===== State =====
  let state = loadState();
  let currentView = 'inbox';
  let editingTaskId = null;
  let pickSelected = new Set();

  function defaultState() {
    return { tasks: [], todayIds: [], todayDate: getTodayStr() };
  }

  function getTodayStr() {
    return new Date().toISOString().slice(0, 10);
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const s = JSON.parse(raw);
        // Reset today's focus if it's a new day
        if (s.todayDate !== getTodayStr()) {
          s.todayIds = [];
          s.todayDate = getTodayStr();
        }
        return s;
      }
    } catch (e) { /* ignore */ }
    return defaultState();
  }

  function saveState() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  function genId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function formatTime(ts) {
    const d = new Date(ts);
    const now = new Date();
    const diff = now - d;
    if (diff < 60000) return '刚刚';
    if (diff < 3600000) return Math.floor(diff / 60000) + '分钟前';
    if (diff < 86400000) return Math.floor(diff / 3600000) + '小时前';
    if (diff < 604800000) return Math.floor(diff / 86400000) + '天前';
    return d.toLocaleDateString('zh-CN', { month: 'short', day: 'numeric' });
  }

  // ===== Task CRUD =====
  function addTask(title) {
    const task = {
      id: genId(),
      title: title.trim(),
      category: 'inbox',
      type: null,
      steps: [],
      notes: '',
      completed: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    state.tasks.unshift(task);
    saveState();
    return task;
  }

  function updateTask(id, updates) {
    const task = state.tasks.find(t => t.id === id);
    if (task) {
      Object.assign(task, updates, { updatedAt: Date.now() });
      saveState();
    }
    return task;
  }

  function deleteTask(id) {
    state.tasks = state.tasks.filter(t => t.id !== id);
    state.todayIds = state.todayIds.filter(tid => tid !== id);
    saveState();
  }

  function getTasksByCategory(cat) {
    return state.tasks.filter(t => t.category === cat);
  }

  // ===== Rendering =====
  function renderAll() {
    renderTaskLists();
    renderBadges();
    renderTodaySlots();
    renderDailyStats();
  }

  function renderTaskLists() {
    ['inbox', 'quick', 'scheduled', 'someday', 'done', 'trash'].forEach(cat => {
      const listEl = document.getElementById(`taskList-${cat}`);
      const emptyEl = document.getElementById(`empty-${cat}`);
      if (!listEl) return;
      const tasks = getTasksByCategory(cat);
      if (tasks.length === 0) {
        listEl.innerHTML = '';
        emptyEl?.classList.add('show');
        return;
      }
      emptyEl?.classList.remove('show');
      listEl.innerHTML = tasks.map(t => renderTaskCard(t)).join('');
      // Attach events
      listEl.querySelectorAll('.task-card').forEach(card => {
        const id = card.dataset.id;
        card.querySelector('.task-checkbox')?.addEventListener('click', (e) => {
          e.stopPropagation();
          toggleComplete(id);
        });
        card.addEventListener('click', () => openTaskModal(id));
        card.querySelector('.task-action-btn.edit')?.addEventListener('click', (e) => {
          e.stopPropagation();
          openTaskModal(id);
        });
        card.querySelector('.task-action-btn.delete')?.addEventListener('click', (e) => {
          e.stopPropagation();
          moveToTrashOrDelete(id);
        });
      });
    });
  }

  function renderTaskCard(task) {
    const stepsTotal = task.steps.length;
    const stepsDone = task.steps.filter(s => s.done).length;
    const hasSteps = stepsTotal > 0;
    const isCompleted = task.category === 'done';
    const stepDots = task.steps.map(s =>
      `<div class="substep-dot ${s.done ? 'done' : ''}"></div>`
    ).join('');
    return `
      <div class="task-card ${isCompleted ? 'completed' : ''}" data-id="${task.id}">
        <div class="task-checkbox ${isCompleted ? 'checked' : ''}"></div>
        <div class="task-body">
          <div class="task-title">${escapeHtml(task.title)}</div>
          <div class="task-meta">
            ${hasSteps ? `<span class="task-tag has-steps">📋 ${stepsDone}/${stepsTotal} 步</span>` : ''}
            ${task.type ? `<span class="task-tag">${getTypeLabel(task.type)}</span>` : ''}
            <span class="task-time">${formatTime(task.createdAt)}</span>
          </div>
          ${hasSteps ? `<div class="task-substeps">${stepDots}</div>` : ''}
        </div>
        <div class="task-actions">
          <button class="task-action-btn edit" title="编辑拆解">✏️</button>
          <button class="task-action-btn delete" title="删除">🗑️</button>
        </div>
      </div>
    `;
  }

  function getTypeLabel(type) {
    const map = { research: '🔍 研究', shopping: '🛒 购物', habit: '🏃 习惯', project: '📦 项目', learn: '📚 学习', custom: '✏️ 自定义' };
    return map[type] || type;
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  function renderBadges() {
    Object.keys(CATEGORIES).forEach(cat => {
      const badge = document.getElementById(`badge-${cat}`);
      if (badge) badge.textContent = getTasksByCategory(cat).length;
    });
    // Update today badge separately (not in CATEGORIES)
    const todayBadge = document.getElementById('badge-today');
    if (todayBadge) todayBadge.textContent = state.todayIds.length;
  }

  function renderTodaySlots() {
    for (let i = 0; i < 3; i++) {
      const slot = document.getElementById(`todaySlot${i}`);
      if (!slot) continue;
      const taskId = state.todayIds[i];
      const task = taskId ? state.tasks.find(t => t.id === taskId) : null;
      if (!task) {
        slot.className = 'today-slot empty';
        slot.innerHTML = `
          <div class="slot-number">${i + 1}</div>
          <div class="slot-content"><span class="slot-placeholder">点击"选择今日任务"添加</span></div>
        `;
        continue;
      }
      const isDone = task.category === 'done';
      const stepsTotal = task.steps.length;
      const stepsDone = task.steps.filter(s => s.done).length;
      slot.className = `today-slot filled ${isDone ? 'done' : ''}`;
      slot.innerHTML = `
        <div class="slot-number">${isDone ? '✓' : i + 1}</div>
        <div class="slot-content">
          <div class="slot-title">${escapeHtml(task.title)}</div>
          ${stepsTotal > 0 ? `<div class="slot-progress">进度：${stepsDone}/${stepsTotal} 步完成</div>` : ''}
        </div>
        <div class="slot-actions">
          ${!isDone ? `<button class="slot-check-btn" data-action="complete" data-id="${task.id}" title="完成">✓</button>` : ''}
          <button class="slot-remove-btn" data-action="remove" data-slot="${i}" title="移除">✕</button>
        </div>
      `;
      // Events
      slot.querySelector('.slot-check-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleComplete(task.id);
      });
      slot.querySelector('.slot-remove-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        state.todayIds.splice(i, 1);
        saveState();
        renderAll();
      });
      slot.addEventListener('click', () => openTaskModal(task.id));
    }
  }

  function renderDailyStats() {
    const todayTasks = state.todayIds.map(id => state.tasks.find(t => t.id === id)).filter(Boolean);
    const total = todayTasks.length || 3;
    const done = todayTasks.filter(t => t.category === 'done').length;
    const pct = total > 0 ? done / 3 : 0;
    const circumference = 2 * Math.PI * 34;
    const offset = circumference * (1 - pct);
    document.getElementById('ringFill').style.strokeDashoffset = offset;
    document.getElementById('statNumber').textContent = `${done}/3`;
    const desc = document.getElementById('statDesc');
    if (done === 3) desc.textContent = '🎉 今日目标达成！';
    else if (done > 0) desc.textContent = `加油，还剩 ${3 - done} 个`;
    else if (todayTasks.length > 0) desc.textContent = '开始行动吧！';
    else desc.textContent = '选择今日聚焦任务';

    // Random motivation
    const motCard = document.getElementById('motivationCard');
    if (motCard) {
      const idx = new Date().getDate() % MOTIVATIONS.length;
      motCard.querySelector('.motivation-text').textContent = MOTIVATIONS[idx];
    }
  }

  // ===== Actions =====
  function toggleComplete(id) {
    const task = state.tasks.find(t => t.id === id);
    if (!task) return;
    if (task.category === 'done') {
      task.category = 'inbox';
      task.completed = false;
    } else {
      task.category = 'done';
      task.completed = true;
      task.steps.forEach(s => s.done = true);
      showToast('✅ 任务已完成！');
    }
    saveState();
    renderAll();
  }

  function moveToTrashOrDelete(id) {
    const task = state.tasks.find(t => t.id === id);
    if (!task) return;
    if (task.category === 'trash') {
      deleteTask(id);
      showToast('🗑️ 已永久删除');
    } else {
      task.category = 'trash';
      saveState();
      showToast('已移到不重要');
    }
    renderAll();
  }

  // ===== Modal: Task Detail =====
  function openTaskModal(id) {
    const task = state.tasks.find(t => t.id === id);
    if (!task) return;
    editingTaskId = id;
    document.getElementById('modalTaskName').value = task.title;
    document.getElementById('modalNotes').value = task.notes || '';

    // Category
    document.querySelectorAll('.cat-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.category === task.category);
    });

    // Type
    document.querySelectorAll('.type-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.type === task.type);
    });

    // Steps
    renderModalSteps(task.steps);

    document.getElementById('taskModal').classList.add('open');
  }

  function closeTaskModal() {
    document.getElementById('taskModal').classList.remove('open');
    editingTaskId = null;
  }

  function renderModalSteps(steps, isTemplate) {
    const container = document.getElementById('substepsList');
    container.innerHTML = steps.map((s, i) => `
      <div class="substep-item" data-index="${i}">
        <span class="substep-num">${i + 1}</span>
        <div class="substep-check ${s.done ? 'done' : ''}" data-index="${i}"></div>
        <input type="text" class="substep-input" value="${escapeHtml(s.text)}" placeholder="具体到不需要思考就能做..." data-index="${i}"${isTemplate ? ' data-from-template="true"' : ''}>
        <span class="substep-delete" data-index="${i}">✕</span>
      </div>
    `).join('');

    // Events
    container.querySelectorAll('.substep-check').forEach(el => {
      el.addEventListener('click', () => {
        const idx = parseInt(el.dataset.index);
        el.classList.toggle('done');
      });
    });
    container.querySelectorAll('.substep-delete').forEach(el => {
      el.addEventListener('click', () => {
        const idx = parseInt(el.dataset.index);
        const items = [...container.querySelectorAll('.substep-item')];
        items[idx]?.remove();
        reindexSteps();
      });
    });
    // When user edits a template step, mark it as user content
    container.querySelectorAll('.substep-input').forEach(el => {
      el.addEventListener('input', () => {
        delete el.dataset.fromTemplate;
      });
    });
  }

  function reindexSteps() {
    const container = document.getElementById('substepsList');
    container.querySelectorAll('.substep-item').forEach((item, i) => {
      item.querySelector('.substep-num').textContent = i + 1;
    });
  }

  function addEmptyStep() {
    const container = document.getElementById('substepsList');
    const count = container.querySelectorAll('.substep-item').length;
    const div = document.createElement('div');
    div.className = 'substep-item';
    div.innerHTML = `
      <span class="substep-num">${count + 1}</span>
      <div class="substep-check" data-index="${count}"></div>
      <input type="text" class="substep-input" placeholder="具体到不需要思考就能做..." data-index="${count}">
      <span class="substep-delete" data-index="${count}">✕</span>
    `;
    container.appendChild(div);
    div.querySelector('.substep-check').addEventListener('click', function () { this.classList.toggle('done'); });
    div.querySelector('.substep-delete').addEventListener('click', function () { div.remove(); reindexSteps(); });
    div.querySelector('.substep-input').focus();
  }

  function saveTaskFromModal() {
    if (!editingTaskId) return;
    const title = document.getElementById('modalTaskName').value.trim();
    if (!title) { showToast('⚠️ 任务名不能为空'); return; }

    const catBtn = document.querySelector('.cat-btn.active');
    const category = catBtn ? catBtn.dataset.category : 'inbox';
    const typeBtn = document.querySelector('.type-btn.active');
    const type = typeBtn ? typeBtn.dataset.type : null;
    const notes = document.getElementById('modalNotes').value.trim();

    // Collect steps
    const stepItems = document.querySelectorAll('#substepsList .substep-item');
    const steps = [];
    stepItems.forEach(item => {
      const text = item.querySelector('.substep-input').value.trim();
      const done = item.querySelector('.substep-check').classList.contains('done');
      if (text) steps.push({ text, done });
    });

    updateTask(editingTaskId, { title, category, type, steps, notes });
    closeTaskModal();
    showToast('💾 已保存');
    renderAll();
  }

  // ===== Modal: Pick Today Tasks =====
  function openPickModal() {
    pickSelected = new Set(state.todayIds);
    const available = state.tasks.filter(t => t.category !== 'done' && t.category !== 'trash');
    const listEl = document.getElementById('pickList');
    const emptyEl = document.getElementById('pickEmpty');

    if (available.length === 0) {
      listEl.innerHTML = '';
      emptyEl.style.display = 'block';
    } else {
      emptyEl.style.display = 'none';
      listEl.innerHTML = available.map(t => `
        <div class="pick-item ${pickSelected.has(t.id) ? 'selected' : ''}" data-id="${t.id}">
          <div class="pick-item-check"></div>
          <span class="pick-item-text">${escapeHtml(t.title)}</span>
          <span class="pick-item-cat">${CATEGORIES[t.category]?.icon || ''} ${CATEGORIES[t.category]?.label || ''}</span>
        </div>
      `).join('');

      listEl.querySelectorAll('.pick-item').forEach(item => {
        item.addEventListener('click', () => {
          const id = item.dataset.id;
          if (pickSelected.has(id)) {
            pickSelected.delete(id);
            item.classList.remove('selected');
          } else if (pickSelected.size < 3) {
            pickSelected.add(id);
            item.classList.add('selected');
          } else {
            showToast('⚠️ 最多选3个任务');
          }
          document.getElementById('pickCount').textContent = `已选 ${pickSelected.size}/3`;
        });
      });
    }
    document.getElementById('pickCount').textContent = `已选 ${pickSelected.size}/3`;
    document.getElementById('pickModal').classList.add('open');
  }

  function closePickModal() {
    document.getElementById('pickModal').classList.remove('open');
  }

  function confirmPick() {
    state.todayIds = [...pickSelected];
    saveState();
    closePickModal();
    renderAll();
    if (state.todayIds.length > 0) showToast('🎯 今日任务已设定，加油！');
  }

  // ===== Navigation =====
  function switchView(view) {
    currentView = view;
    document.querySelectorAll('.nav-item').forEach(n => n.classList.toggle('active', n.dataset.view === view));
    document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === `view-${view}`));
  }

  // ===== Toast =====
  function showToast(message) {
    const container = document.getElementById('toastContainer');
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => { toast.classList.add('out'); }, 2200);
    setTimeout(() => { toast.remove(); }, 2500);
  }

  // ===== Data Export/Import =====
  function exportData() {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mindflow_backup_${getTodayStr()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('📤 数据已导出');
  }

  function importData(file) {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const imported = JSON.parse(e.target.result);
        if (!imported.tasks || !Array.isArray(imported.tasks)) {
          showToast('⚠️ 无效的数据文件');
          return;
        }
        // Merge: imported tasks take priority by ID
        const existingIds = new Set(state.tasks.map(t => t.id));
        const importedIds = new Set(imported.tasks.map(t => t.id));
        // Update existing, add new
        imported.tasks.forEach(t => {
          const existing = state.tasks.find(e => e.id === t.id);
          if (existing) {
            if (t.updatedAt > existing.updatedAt) Object.assign(existing, t);
          } else {
            state.tasks.push(t);
          }
        });
        saveState();
        renderAll();
        showToast('📥 数据已导入（智能合并）');
      } catch (err) {
        showToast('⚠️ 文件格式错误');
      }
    };
    reader.readAsText(file);
  }

  // ===== Supabase Cloud Sync =====
  const SYNC_CONFIG_KEY = 'mindflow_sync_config';

  function loadSyncConfig() {
    try {
      return JSON.parse(localStorage.getItem(SYNC_CONFIG_KEY)) || {};
    } catch { return {}; }
  }

  function saveSyncConfig(config) {
    localStorage.setItem(SYNC_CONFIG_KEY, JSON.stringify(config));
  }

  function setSyncStatus(text, type) {
    const el = document.getElementById('syncStatus');
    if (el) {
      el.textContent = text;
      el.className = 'sync-status' + (type ? ' ' + type : '');
    }
  }

  async function supabaseRequest(method, config, body) {
    const url = `${config.url}/rest/v1/mindflow_sync?id=eq.${encodeURIComponent(config.room)}`;
    const headers = {
      'apikey': config.key,
      'Authorization': `Bearer ${config.key}`,
      'Content-Type': 'application/json',
      'Prefer': method === 'POST' ? 'resolution=merge-duplicates' : undefined,
    };
    // Clean undefined headers
    Object.keys(headers).forEach(k => headers[k] === undefined && delete headers[k]);
    const res = await fetch(method === 'GET' ? url : `${config.url}/rest/v1/mindflow_sync`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${await res.text()}`);
    if (method === 'GET') return res.json();
    return null;
  }

  async function cloudSync(config) {
    setSyncStatus('🔄 同步中...', '');
    try {
      // 1. Fetch remote data
      const remote = await supabaseRequest('GET', config);
      const remoteData = remote.length > 0 ? remote[0].data : null;

      if (remoteData && remoteData.tasks) {
        // Merge: newer updatedAt wins per task
        const merged = [...state.tasks];
        remoteData.tasks.forEach(rt => {
          const local = merged.find(lt => lt.id === rt.id);
          if (local) {
            if (rt.updatedAt > local.updatedAt) Object.assign(local, rt);
          } else {
            merged.push(rt);
          }
        });
        state.tasks = merged;
        // Merge todayIds
        if (remoteData.todayDate === getTodayStr() && state.todayIds.length === 0) {
          state.todayIds = remoteData.todayIds || [];
        }
      }

      // 2. Push merged data up
      state.updatedAt = Date.now();
      await supabaseRequest('POST', config, {
        id: config.room,
        data: state,
        updated_at: new Date().toISOString(),
      });

      saveState();
      renderAll();
      setSyncStatus('✅ 同步成功 — ' + new Date().toLocaleTimeString('zh-CN'), 'success');
    } catch (err) {
      console.error('Sync error:', err);
      setSyncStatus('❌ 同步失败：' + err.message, 'error');
    }
  }

  function initSyncUI() {
    const config = loadSyncConfig();

    // Populate fields if config exists
    if (config.url) document.getElementById('syncUrl').value = config.url;
    if (config.key) document.getElementById('syncKey').value = config.key;
    if (config.room) document.getElementById('syncRoom').value = config.room;
    if (config.url && config.key && config.room) {
      document.getElementById('btnSyncNow').style.display = '';
      document.getElementById('btnClearSync').style.display = '';
      setSyncStatus('✅ 已配置，点击"立即同步"开始', 'success');
    }

    // Export
    document.getElementById('btnExportData')?.addEventListener('click', exportData);

    // Import
    document.getElementById('btnImportData')?.addEventListener('change', (e) => {
      if (e.target.files[0]) importData(e.target.files[0]);
    });

    // Copy SQL
    document.getElementById('btnCopySQL')?.addEventListener('click', () => {
      const sql = document.getElementById('syncSQL')?.textContent;
      navigator.clipboard?.writeText(sql).then(() => showToast('📋 SQL 已复制'));
    });

    // Save config
    document.getElementById('btnSaveSync')?.addEventListener('click', () => {
      const url = document.getElementById('syncUrl').value.trim().replace(/\/$/, '');
      const key = document.getElementById('syncKey').value.trim();
      const room = document.getElementById('syncRoom').value.trim();
      if (!url || !key || !room) {
        showToast('⚠️ 请填写所有字段');
        return;
      }
      saveSyncConfig({ url, key, room });
      document.getElementById('btnSyncNow').style.display = '';
      document.getElementById('btnClearSync').style.display = '';
      showToast('💾 同步配置已保存');
      setSyncStatus('✅ 已配置，点击"立即同步"开始', 'success');
    });

    // Sync now
    document.getElementById('btnSyncNow')?.addEventListener('click', () => {
      const cfg = loadSyncConfig();
      if (cfg.url && cfg.key && cfg.room) cloudSync(cfg);
      else showToast('⚠️ 请先配置同步信息');
    });

    // Clear config
    document.getElementById('btnClearSync')?.addEventListener('click', () => {
      localStorage.removeItem(SYNC_CONFIG_KEY);
      document.getElementById('syncUrl').value = '';
      document.getElementById('syncKey').value = '';
      document.getElementById('syncRoom').value = '';
      document.getElementById('btnSyncNow').style.display = 'none';
      document.getElementById('btnClearSync').style.display = 'none';
      setSyncStatus('已断开连接', '');
      showToast('已断开云同步');
    });
  }

  // ===== Init =====
  function init() {
    // Capture input
    document.getElementById('captureInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const val = e.target.value.trim();
        if (val) {
          addTask(val);
          e.target.value = '';
          showToast('💡 已收入收件箱');
          if (currentView === 'inbox') renderAll();
          else { renderBadges(); }
        }
      }
    });

    // Navigation
    document.querySelectorAll('.nav-item').forEach(item => {
      item.addEventListener('click', () => switchView(item.dataset.view));
    });

    // Task modal
    document.getElementById('modalClose').addEventListener('click', closeTaskModal);
    document.getElementById('modalCancel').addEventListener('click', closeTaskModal);
    document.getElementById('modalSave').addEventListener('click', saveTaskFromModal);
    document.getElementById('taskModal').addEventListener('click', (e) => {
      if (e.target === document.getElementById('taskModal')) closeTaskModal();
    });
    document.getElementById('btnAddStep').addEventListener('click', addEmptyStep);

    // Category picker
    document.querySelectorAll('.cat-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.cat-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
      });
    });

    // Type picker + template
    document.querySelectorAll('.type-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.type-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        const type = btn.dataset.type;
        const template = TASK_TEMPLATES[type];
        if (template && template.length > 0) {
          renderModalSteps(template.map(t => ({ ...t })), true);
        } else {
          // custom type: clear to let user add own steps
          renderModalSteps([], false);
        }
      });
    });

    // Pick modal
    document.getElementById('btnPickTasks').addEventListener('click', openPickModal);
    document.getElementById('pickModalClose').addEventListener('click', closePickModal);
    document.getElementById('pickCancel').addEventListener('click', closePickModal);
    document.getElementById('pickConfirm').addEventListener('click', confirmPick);
    document.getElementById('pickModal').addEventListener('click', (e) => {
      if (e.target === document.getElementById('pickModal')) closePickModal();
    });

    // Clear buttons
    document.getElementById('btnClearDone')?.addEventListener('click', () => {
      state.tasks = state.tasks.filter(t => t.category !== 'done');
      saveState(); renderAll(); showToast('🧹 已清空完成列表');
    });
    document.getElementById('btnClearTrash')?.addEventListener('click', () => {
      state.tasks = state.tasks.filter(t => t.category !== 'trash');
      saveState(); renderAll(); showToast('🧹 已清空');
    });
    document.getElementById('btnClearProcessed')?.addEventListener('click', () => {
      const inboxTasks = getTasksByCategory('inbox');
      if (inboxTasks.length === 0) showToast('收件箱已经很干净了 ✨');
      else showToast('先给它们分类吧 📋');
    });

    // Keyboard shortcut
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeTaskModal();
        closePickModal();
      }
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        document.getElementById('captureInput').focus();
      }
    });

    // Init sync UI
    initSyncUI();

    // Auto-sync on load if configured
    const syncCfg = loadSyncConfig();
    if (syncCfg.url && syncCfg.key && syncCfg.room) {
      setTimeout(() => cloudSync(syncCfg), 1000);
    }

    // Initial render
    renderAll();
  }

  // ===== Register Service Worker =====
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  document.addEventListener('DOMContentLoaded', init);
})();

