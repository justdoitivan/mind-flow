// ===== MindFlow v3: unified inbox + daily mainline + evening settlement =====
(function () {
  'use strict';

  const STORAGE_KEY = 'mindflow_data';
  const SYNC_CONFIG_KEY = 'mindflow_sync_config';
  const ACTIVE_CATEGORIES = new Set(['inbox', 'quick', 'scheduled', 'someday']);
  const STATUS_META = {
    not_started: { label: '没开始', summary: '今天没有推进，也已经可以结束。' },
    progressed: { label: '已推进', summary: '今天已经有推进，今天没有白过。' },
    completed: { label: '已完成', summary: '主线完成了，今天可以安心结束。' },
  };

  let state = loadState();
  let currentView = 'inbox';
  let editingTaskId = null;
  let pickSelected = [];
  let settlementStatus = 'progressed';
  let editingSettlement = false;
  let syncTimer = null;
  let syncInterval = null;
  let syncInFlight = false;
  let syncAgain = false;

  function getTodayStr() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function defaultState() {
    return {
      version: 3,
      tasks: [],
      deletedTaskIds: {},
      todayIds: [],
      todayDate: getTodayStr(),
      todayProgress: 'not_started',
      todayUpdatedAt: 0,
      dailyLogs: [],
      updatedAt: Date.now(),
    };
  }

  function normalizeState(input) {
    const base = defaultState();
    const source = input && typeof input === 'object' ? input : {};
    const sourceUpdatedAt = Number(source.updatedAt) || 0;
    const normalized = {
      ...base,
      ...source,
      version: 3,
      tasks: Array.isArray(source.tasks) ? source.tasks.map(task => ({
        id: task.id || genId(),
        title: task.title || '未命名事项',
        category: task.category || 'inbox',
        type: task.type || null,
        steps: Array.isArray(task.steps) ? task.steps : [],
        notes: task.notes || '',
        completed: task.category === 'done' || Boolean(task.completed),
        createdAt: Number(task.createdAt) || sourceUpdatedAt || 0,
        updatedAt: Number(task.updatedAt) || Number(task.createdAt) || sourceUpdatedAt || 0,
      })) : [],
      deletedTaskIds: source.deletedTaskIds && typeof source.deletedTaskIds === 'object' ? source.deletedTaskIds : {},
      todayIds: Array.isArray(source.todayIds) ? source.todayIds : [],
      todayDate: source.todayDate || getTodayStr(),
      todayProgress: source.todayProgress || 'not_started',
      todayUpdatedAt: Number(source.todayUpdatedAt) || 0,
      dailyLogs: Array.isArray(source.dailyLogs) ? source.dailyLogs : [],
      updatedAt: sourceUpdatedAt,
    };

    const taskIds = new Set(normalized.tasks.map(task => task.id));
    normalized.todayIds = normalized.todayIds.filter(id => taskIds.has(id)).slice(0, 3);
    normalized.dailyLogs = normalized.dailyLogs
      .filter(log => log && log.date)
      .map(log => ({ ...log, updatedAt: Number(log.updatedAt) || Number(log.settledAt) || 0 }));
    return normalized;
  }

  function ensureCurrentDay() {
    const today = getTodayStr();
    if (state.todayDate === today) return false;
    state.todayDate = today;
    state.todayIds = [];
    state.todayProgress = 'not_started';
    state.todayUpdatedAt = 0;
    return true;
  }

  function touchToday() {
    const now = Date.now();
    const previous = Number(state.todayUpdatedAt) || 0;
    state.todayDate = getTodayStr();
    state.todayUpdatedAt = Math.max(now, previous + 1);
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const normalized = normalizeState(JSON.parse(raw));
        localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
        return normalized;
      }
    } catch (error) {
      console.warn('Failed to load MindFlow data', error);
    }
    return defaultState();
  }

  function persistState(options = {}) {
    const { sync = true, touch = true, syncDelay = 900 } = options;
    if (touch) state.updatedAt = Date.now();
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    if (sync) scheduleCloudSync(syncDelay);
  }

  function genId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
  }

  function escapeHtml(value) {
    const div = document.createElement('div');
    div.textContent = value == null ? '' : String(value);
    return div.innerHTML;
  }

  function formatTime(timestamp) {
    const diff = Date.now() - Number(timestamp);
    if (diff < 60000) return '刚刚';
    if (diff < 3600000) return `${Math.floor(diff / 60000)}分钟前`;
    if (diff < 86400000) return `${Math.floor(diff / 3600000)}小时前`;
    if (diff < 604800000) return `${Math.floor(diff / 86400000)}天前`;
    return new Date(timestamp).toLocaleDateString('zh-CN', { month: 'short', day: 'numeric' });
  }

  function formatDate(dateString) {
    const date = new Date(`${dateString}T00:00:00`);
    return date.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' });
  }

  function getActiveTasks() {
    return state.tasks
      .filter(task => ACTIVE_CATEGORIES.has(task.category))
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  function getTask(id) {
    return state.tasks.find(task => task.id === id);
  }

  function addTask(title) {
    const now = Date.now();
    state.tasks.unshift({
      id: genId(),
      title: title.trim(),
      category: 'inbox',
      type: null,
      steps: [],
      notes: '',
      completed: false,
      createdAt: now,
      updatedAt: now,
    });
    persistState();
    renderAll();
  }

  function updateTask(id, updates) {
    const task = getTask(id);
    if (!task) return null;
    Object.assign(task, updates, { updatedAt: Date.now() });
    persistState();
    return task;
  }

  function toggleComplete(id) {
    const task = getTask(id);
    if (!task) return;
    const isPrimary = state.todayIds[0] === id;
    if (task.category === 'done') {
      task.category = 'inbox';
      task.completed = false;
      if (isPrimary) state.todayProgress = 'progressed';
    } else {
      task.category = 'done';
      task.completed = true;
      task.steps.forEach(step => { step.done = true; });
      if (isPrimary) state.todayProgress = 'completed';
      showToast('✅ 完成了，今天已经很棒');
    }
    task.updatedAt = Date.now();
    if (isPrimary) touchToday();
    persistState({ syncDelay: isPrimary ? 50 : 900 });
    renderAll();
  }

  function moveToTrashOrDelete(id) {
    const task = getTask(id);
    if (!task) return;
    const wasToday = state.todayIds.includes(id);
    const wasPrimary = state.todayIds[0] === id;
    if (task.category === 'trash') {
      if (!window.confirm('永久删除这条事项？删除后无法恢复。')) return;
      state.tasks = state.tasks.filter(item => item.id !== id);
      state.todayIds = state.todayIds.filter(taskId => taskId !== id);
      state.deletedTaskIds[id] = Date.now();
      showToast('已永久删除');
    } else {
      task.category = 'trash';
      task.completed = false;
      task.updatedAt = Date.now();
      state.todayIds = state.todayIds.filter(taskId => taskId !== id);
      if (wasPrimary) state.todayProgress = 'not_started';
      showToast('已经放下，不再占用今天');
    }
    if (wasToday) touchToday();
    persistState({ syncDelay: wasToday ? 50 : 900 });
    renderAll();
  }

  function restoreTask(id) {
    const task = getTask(id);
    if (!task || task.category !== 'trash') return;
    task.category = 'inbox';
    task.completed = false;
    task.updatedAt = Date.now();
    delete state.deletedTaskIds[id];
    persistState();
    renderAll();
    showToast('↩️ 已恢复到收件箱');
  }

  function markMainlineProgress() {
    const primary = getTask(state.todayIds[0]);
    if (!primary) return;
    state.todayProgress = primary.category === 'done' ? 'completed' : 'progressed';
    touchToday();
    persistState({ syncDelay: 50 });
    renderAll();
    showToast('🌱 已记下：今天有推进');
  }

  function renderAll() {
    renderTaskLists();
    renderBadges();
    renderTodaySlots();
    renderDailyStats();
    renderSettlement();
    renderHistory();
    renderSyncUI();
  }

  function renderTaskLists() {
    renderTaskList('taskList-inbox', getActiveTasks(), 'empty-inbox');
    renderTaskList('taskList-done', state.tasks.filter(task => task.category === 'done').sort((a, b) => b.updatedAt - a.updatedAt));
    renderTaskList('taskList-trash', state.tasks.filter(task => task.category === 'trash').sort((a, b) => b.updatedAt - a.updatedAt));
  }

  function renderTaskList(containerId, tasks, emptyId) {
    const container = document.getElementById(containerId);
    if (!container) return;
    const empty = emptyId ? document.getElementById(emptyId) : null;
    container.innerHTML = tasks.map(renderTaskCard).join('');
    empty?.classList.toggle('show', tasks.length === 0);

    container.querySelectorAll('.task-card').forEach(card => {
      const id = card.dataset.id;
      card.addEventListener('click', () => openTaskModal(id));
      card.querySelector('.task-checkbox')?.addEventListener('click', event => {
        event.stopPropagation();
        toggleComplete(id);
      });
      card.querySelector('.task-action-btn.restore')?.addEventListener('click', event => {
        event.stopPropagation();
        restoreTask(id);
      });
      card.querySelector('.task-action-btn.edit')?.addEventListener('click', event => {
        event.stopPropagation();
        openTaskModal(id);
      });
      card.querySelector('.task-action-btn.delete')?.addEventListener('click', event => {
        event.stopPropagation();
        moveToTrashOrDelete(id);
      });
    });
  }

  function renderTaskCard(task) {
    const doneSteps = task.steps.filter(step => step.done).length;
    const isDone = task.category === 'done';
    const isTrash = task.category === 'trash';
    const deleteTitle = task.category === 'trash' ? '永久删除' : '放下这件事';
    return `
      <article class="task-card ${isDone ? 'completed' : ''}" data-id="${task.id}">
        ${isTrash ? '<span class="task-checkbox parked" aria-hidden="true"></span>' : `<button class="task-checkbox ${isDone ? 'checked' : ''}" aria-label="${isDone ? '恢复任务' : '完成任务'}"></button>`}
        <div class="task-body">
          <div class="task-title">${escapeHtml(task.title)}</div>
          <div class="task-meta">
            ${task.steps.length ? `<span class="task-tag has-steps">📋 ${doneSteps}/${task.steps.length} 步</span>` : ''}
            <span class="task-time">${formatTime(task.createdAt)}</span>
          </div>
        </div>
        <div class="task-actions">
          ${isTrash ? '<button class="task-action-btn restore" title="恢复到收件箱" aria-label="恢复到收件箱">↩️</button>' : ''}
          <button class="task-action-btn edit" title="编辑">✏️</button>
          <button class="task-action-btn delete" title="${deleteTitle}">🗑️</button>
        </div>
      </article>`;
  }

  function renderBadges() {
    document.getElementById('badge-inbox').textContent = getActiveTasks().length;
    document.getElementById('badge-today').textContent = state.todayIds.length;
    document.getElementById('badge-history').textContent = state.dailyLogs.length;
    document.getElementById('doneSummaryCount').textContent = state.tasks.filter(task => task.category === 'done').length;
    document.getElementById('trashSummaryCount').textContent = state.tasks.filter(task => task.category === 'trash').length;
  }

  function renderTodaySlots() {
    for (let index = 0; index < 3; index += 1) {
      const slot = document.getElementById(`todaySlot${index}`);
      const task = getTask(state.todayIds[index]);
      const isPrimary = index === 0;
      const role = isPrimary ? '今日主线' : '有余力再做';
      if (!task) {
        slot.className = `today-slot empty ${isPrimary ? 'primary' : 'optional'}`;
        slot.innerHTML = `
          <div class="slot-number">${isPrimary ? '1' : index + 1}</div>
          <div class="slot-content"><span class="slot-role">${role}</span><div class="slot-placeholder">${isPrimary ? '先选一件最值得推进的事' : '可以空着，不影响今天合格'}</div></div>`;
        slot.onclick = openPickModal;
        continue;
      }

      const isDone = task.category === 'done';
      const doneSteps = task.steps.filter(step => step.done).length;
      slot.className = `today-slot filled ${isPrimary ? 'primary' : 'optional'} ${isDone ? 'done' : ''}`;
      slot.innerHTML = `
        <div class="slot-number">${isDone ? '✓' : index + 1}</div>
        <div class="slot-content">
          <span class="slot-role">${role}</span>
          <div class="slot-title">${escapeHtml(task.title)}</div>
          ${task.steps.length ? `<div class="slot-progress">${doneSteps}/${task.steps.length} 步完成</div>` : ''}
        </div>
        <div class="slot-actions">
          ${isPrimary && !isDone ? `<button class="slot-progress-btn" data-action="progress">${state.todayProgress === 'progressed' ? '已推进' : '记为推进'}</button>` : ''}
          ${!isDone ? `<button class="slot-check-btn" data-action="complete" title="完成">✓</button>` : ''}
          <button class="slot-remove-btn" data-action="remove" title="移出今天">✕</button>
        </div>`;
      slot.onclick = () => openTaskModal(task.id);
      slot.querySelector('[data-action="progress"]')?.addEventListener('click', event => {
        event.stopPropagation();
        markMainlineProgress();
      });
      slot.querySelector('[data-action="complete"]')?.addEventListener('click', event => {
        event.stopPropagation();
        toggleComplete(task.id);
      });
      slot.querySelector('[data-action="remove"]')?.addEventListener('click', event => {
        event.stopPropagation();
        const wasPrimary = index === 0;
        state.todayIds.splice(index, 1);
        if (wasPrimary) state.todayProgress = 'not_started';
        touchToday();
        persistState({ syncDelay: 50 });
        renderAll();
      });
    }
  }

  function renderDailyStats() {
    const primary = getTask(state.todayIds[0]);
    let progress = state.todayProgress;
    if (primary?.category === 'done') progress = 'completed';
    if (!primary) progress = 'not_started';
    const percent = progress === 'completed' ? 1 : progress === 'progressed' ? 0.55 : 0;
    const circumference = 2 * Math.PI * 34;
    document.getElementById('ringFill').style.strokeDashoffset = circumference * (1 - percent);
    document.getElementById('statNumber').textContent = primary ? (progress === 'completed' ? '完成' : progress === 'progressed' ? '已推进' : '待开始') : '未选择';
    document.getElementById('statDesc').textContent = !primary ? '先选一件就够了' : progress === 'completed' ? '今天已经完成' : progress === 'progressed' ? '今天已经合格' : '开始一个专注块';
  }

  function getTodayLog() {
    return state.dailyLogs.find(log => log.date === getTodayStr());
  }

  function renderSettlement() {
    const log = getTodayLog();
    const form = document.getElementById('settlementForm');
    const settled = document.getElementById('settledState');
    if (log && !editingSettlement) {
      form.hidden = true;
      settled.hidden = false;
      document.getElementById('settledSummary').textContent = log.tomorrowStep ? `明天第一步：${log.tomorrowStep}` : STATUS_META[log.status]?.summary || '剩下的事情属于明天。';
      return;
    }

    form.hidden = false;
    settled.hidden = true;
    const primary = getTask(state.todayIds[0]);
    if (editingSettlement && log) {
      settlementStatus = log.status;
      document.getElementById('tomorrowStep').value = log.tomorrowStep || '';
    } else if (primary?.category === 'done') {
      settlementStatus = 'completed';
    } else if (state.todayProgress === 'progressed') {
      settlementStatus = 'progressed';
    }
    document.querySelectorAll('.status-choice').forEach(button => button.classList.toggle('active', button.dataset.status === settlementStatus));
  }

  function settleDay() {
    const primary = getTask(state.todayIds[0]);
    if (primary?.category === 'done') settlementStatus = 'completed';
    if (settlementStatus === 'completed' && primary && primary.category !== 'done') {
      primary.category = 'done';
      primary.completed = true;
      primary.updatedAt = Date.now();
      primary.steps.forEach(step => { step.done = true; });
    }
    state.todayProgress = settlementStatus;
    touchToday();
    const now = Date.now();
    const record = {
      date: getTodayStr(),
      primaryId: primary?.id || null,
      primaryTitle: primary?.title || '今天没有设置主线',
      optionalTitles: state.todayIds.slice(1).map(id => getTask(id)?.title).filter(Boolean),
      status: settlementStatus,
      tomorrowStep: document.getElementById('tomorrowStep').value.trim(),
      settledAt: now,
      updatedAt: now,
    };
    const existingIndex = state.dailyLogs.findIndex(log => log.date === record.date);
    if (existingIndex >= 0) state.dailyLogs[existingIndex] = record;
    else state.dailyLogs.unshift(record);
    editingSettlement = false;
    persistState({ syncDelay: 50 });
    renderAll();
    showToast('🌙 今天已经结算，剩下的属于明天');
  }

  function renderHistory() {
    const list = document.getElementById('dailyLogList');
    const logs = [...state.dailyLogs].sort((a, b) => b.date.localeCompare(a.date));
    list.innerHTML = logs.map(log => {
      const meta = STATUS_META[log.status] || STATUS_META.not_started;
      return `
        <article class="daily-log-card">
          <div class="log-date">${formatDate(log.date)}</div>
          <div class="log-mainline"><strong>${escapeHtml(log.primaryTitle)}</strong><p>${log.tomorrowStep ? `下一步：${escapeHtml(log.tomorrowStep)}` : escapeHtml(meta.summary)}</p></div>
          <span class="log-status ${log.status}">${meta.label}</span>
        </article>`;
    }).join('');
    document.getElementById('empty-history').classList.toggle('show', logs.length === 0);
  }

  function openTaskModal(id) {
    const task = getTask(id);
    if (!task) return;
    editingTaskId = id;
    document.getElementById('modalTaskName').value = task.title;
    document.getElementById('modalNotes').value = task.notes || '';
    renderModalSteps(task.steps);
    document.getElementById('taskDetails').open = Boolean(task.notes || task.steps.length);
    document.getElementById('taskModal').classList.add('open');
  }

  function closeTaskModal() {
    document.getElementById('taskModal').classList.remove('open');
    editingTaskId = null;
  }

  function renderModalSteps(steps) {
    const container = document.getElementById('substepsList');
    container.innerHTML = steps.map((step, index) => `
      <div class="substep-item" data-index="${index}">
        <span class="substep-num">${index + 1}</span>
        <button class="substep-check ${step.done ? 'done' : ''}" type="button" aria-label="切换步骤状态"></button>
        <input type="text" class="substep-input" value="${escapeHtml(step.text)}" placeholder="具体到不需要思考就能做">
        <button class="substep-delete" type="button" aria-label="删除这一步">✕</button>
      </div>`).join('');
    bindStepEvents();
  }

  function bindStepEvents() {
    const container = document.getElementById('substepsList');
    container.querySelectorAll('.substep-check').forEach(button => button.addEventListener('click', () => button.classList.toggle('done')));
    container.querySelectorAll('.substep-delete').forEach(button => button.addEventListener('click', () => {
      button.closest('.substep-item')?.remove();
      reindexSteps();
    }));
  }

  function reindexSteps() {
    document.querySelectorAll('#substepsList .substep-item').forEach((item, index) => {
      item.dataset.index = index;
      item.querySelector('.substep-num').textContent = index + 1;
    });
  }

  function addEmptyStep() {
    const container = document.getElementById('substepsList');
    const index = container.querySelectorAll('.substep-item').length;
    container.insertAdjacentHTML('beforeend', `
      <div class="substep-item" data-index="${index}">
        <span class="substep-num">${index + 1}</span>
        <button class="substep-check" type="button" aria-label="切换步骤状态"></button>
        <input type="text" class="substep-input" placeholder="具体到不需要思考就能做">
        <button class="substep-delete" type="button" aria-label="删除这一步">✕</button>
      </div>`);
    const item = container.querySelector('.substep-item:last-child');
    item.querySelector('.substep-check').addEventListener('click', event => event.currentTarget.classList.toggle('done'));
    item.querySelector('.substep-delete').addEventListener('click', () => {
      item.remove();
      reindexSteps();
    });
    item.querySelector('.substep-input')?.focus();
  }

  function saveTaskFromModal() {
    if (!editingTaskId) return;
    const title = document.getElementById('modalTaskName').value.trim();
    if (!title) {
      showToast('任务名称不能为空');
      return;
    }
    const steps = [...document.querySelectorAll('#substepsList .substep-item')].map(item => ({
      text: item.querySelector('.substep-input').value.trim(),
      done: item.querySelector('.substep-check').classList.contains('done'),
    })).filter(step => step.text);
    updateTask(editingTaskId, {
      title,
      notes: document.getElementById('modalNotes').value.trim(),
      steps,
    });
    closeTaskModal();
    renderAll();
    showToast('已保存');
  }

  function openPickModal() {
    pickSelected = state.todayIds.filter(id => {
      const task = getTask(id);
      return task && task.category !== 'trash';
    }).slice(0, 3);
    renderPickList();
    document.getElementById('pickModal').classList.add('open');
  }

  function closePickModal() {
    document.getElementById('pickModal').classList.remove('open');
  }

  function renderPickList() {
    const available = state.tasks.filter(task => task.category !== 'trash' && (task.category !== 'done' || pickSelected.includes(task.id)));
    const list = document.getElementById('pickList');
    const empty = document.getElementById('pickEmpty');
    empty.hidden = available.length !== 0;
    list.innerHTML = available.map(task => {
      const selectedIndex = pickSelected.indexOf(task.id);
      const selected = selectedIndex >= 0;
      const role = selectedIndex === 0 ? '主线' : selectedIndex > 0 ? `可选 ${selectedIndex}` : '';
      return `
        <button class="pick-item ${selected ? 'selected' : ''}" data-id="${task.id}">
          <span class="pick-item-check"></span>
          <span class="pick-item-text">${escapeHtml(task.title)}</span>
          <span class="pick-order">${role}</span>
        </button>`;
    }).join('');
    list.querySelectorAll('.pick-item').forEach(item => item.addEventListener('click', () => {
      const id = item.dataset.id;
      const index = pickSelected.indexOf(id);
      if (index >= 0) pickSelected.splice(index, 1);
      else if (pickSelected.length < 3) pickSelected.push(id);
      else showToast('最多选择一条主线和两条可选');
      renderPickList();
    }));
    document.getElementById('pickCount').textContent = `已选 ${pickSelected.length}/3`;
  }

  function confirmPick() {
    const oldPrimary = state.todayIds[0];
    state.todayIds = [...pickSelected];
    if (oldPrimary !== state.todayIds[0]) state.todayProgress = getTask(state.todayIds[0])?.category === 'done' ? 'completed' : 'not_started';
    state.todayDate = getTodayStr();
    touchToday();
    editingSettlement = false;
    persistState({ syncDelay: 50 });
    closePickModal();
    switchView('today');
    renderAll();
    if (state.todayIds[0]) showToast('🎯 主线已定，今天只推进它就够了');
  }

  function switchView(view) {
    currentView = view;
    document.querySelectorAll('.nav-item').forEach(item => item.classList.toggle('active', item.dataset.view === view));
    document.querySelectorAll('.view').forEach(section => section.classList.toggle('active', section.id === `view-${view}`));
  }

  function showToast(message) {
    const container = document.getElementById('toastContainer');
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = message;
    container.appendChild(toast);
    window.setTimeout(() => toast.classList.add('out'), 2200);
    window.setTimeout(() => toast.remove(), 2600);
  }

  function exportData() {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `mindflow_backup_${getTodayStr()}.json`;
    link.click();
    URL.revokeObjectURL(url);
    showToast('备份已经导出');
  }

  function importData(file) {
    const reader = new FileReader();
    reader.onload = event => {
      try {
        const imported = normalizeState(JSON.parse(event.target.result));
        state = mergeStates(state, imported);
        persistState();
        renderAll();
        showToast('备份已经合并');
      } catch (error) {
        showToast('备份文件无法读取');
      }
    };
    reader.readAsText(file);
  }

  function loadSyncConfig() {
    try {
      return JSON.parse(localStorage.getItem(SYNC_CONFIG_KEY)) || {};
    } catch (error) {
      return {};
    }
  }

  function saveSyncConfig(config) {
    localStorage.setItem(SYNC_CONFIG_KEY, JSON.stringify(config));
  }

  function hasSyncConfig(config = loadSyncConfig()) {
    return Boolean(config.url && config.key && config.room);
  }

  function setSyncStatus(text, type = '') {
    const status = document.getElementById('syncStatus');
    const dot = document.getElementById('syncDot');
    if (status) {
      status.textContent = text;
      status.className = `sync-status ${type}`.trim();
    }
    if (dot) dot.className = `sync-dot ${type}`.trim();
    const overview = document.getElementById('syncOverviewText');
    if (overview && hasSyncConfig()) overview.textContent = type === 'error' ? '自动同步暂时失败，本地数据仍然安全保存。' : '已经开启。记录、修改和结算后会自动同步。';
  }

  function renderSyncUI() {
    const config = loadSyncConfig();
    const configured = hasSyncConfig(config);
    document.getElementById('syncOverviewText').textContent = configured ? '已经开启。记录、修改和结算后会自动同步。' : '尚未配置，当前数据只保存在这台设备。';
    document.getElementById('btnSyncNow').hidden = !configured;
    document.getElementById('btnClearSync').hidden = !configured;
    if (configured && !document.getElementById('syncUrl').value) {
      document.getElementById('syncUrl').value = config.url;
      document.getElementById('syncKey').value = config.key;
      document.getElementById('syncRoom').value = config.room;
    }
  }

  function scheduleCloudSync(delay = 900) {
    if (!hasSyncConfig()) return;
    window.clearTimeout(syncTimer);
    syncTimer = window.setTimeout(() => cloudSync(), delay);
  }

  function restartSyncPolling() {
    window.clearInterval(syncInterval);
    syncInterval = null;
    if (!hasSyncConfig()) return;
    syncInterval = window.setInterval(() => {
      if (document.visibilityState === 'visible') cloudSync();
    }, 30000);
  }

  async function supabaseRequest(method, config, body) {
    const base = `${config.url}/rest/v1/mindflow_sync`;
    const url = method === 'GET' ? `${base}?id=eq.${encodeURIComponent(config.room)}` : base;
    const headers = {
      apikey: config.key,
      Authorization: `Bearer ${config.key}`,
      'Content-Type': 'application/json',
    };
    if (method === 'POST') headers.Prefer = 'resolution=merge-duplicates';
    const response = await fetch(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return method === 'GET' ? response.json() : null;
  }

  function mergeStates(localInput, remoteInput) {
    const local = normalizeState(localInput);
    const remote = normalizeState(remoteInput);
    const deletedTaskIds = { ...remote.deletedTaskIds, ...local.deletedTaskIds };
    Object.entries(remote.deletedTaskIds).forEach(([id, timestamp]) => {
      deletedTaskIds[id] = Math.max(Number(deletedTaskIds[id]) || 0, Number(timestamp) || 0);
    });

    const taskMap = new Map();
    [...remote.tasks, ...local.tasks].forEach(task => {
      const existing = taskMap.get(task.id);
      if (!existing || Number(task.updatedAt) >= Number(existing.updatedAt)) taskMap.set(task.id, { ...task });
    });
    const tasks = [...taskMap.values()].filter(task => (Number(deletedTaskIds[task.id]) || 0) < Number(task.updatedAt));

    const logMap = new Map();
    [...remote.dailyLogs, ...local.dailyLogs].forEach(log => {
      const existing = logMap.get(log.date);
      if (!existing || Number(log.updatedAt) >= Number(existing.updatedAt)) logMap.set(log.date, { ...log });
    });

    const localTodayTime = Number(local.todayUpdatedAt) || 0;
    const remoteTodayTime = Number(remote.todayUpdatedAt) || 0;
    let todaySource;
    if (local.todayDate !== remote.todayDate) {
      todaySource = remote.todayDate > local.todayDate ? remote : local;
    } else {
      todaySource = remoteTodayTime > localTodayTime ? remote : local;
    }
    return normalizeState({
      ...local,
      tasks,
      deletedTaskIds,
      dailyLogs: [...logMap.values()],
      todayIds: todaySource.todayIds,
      todayDate: todaySource.todayDate,
      todayProgress: todaySource.todayProgress,
      todayUpdatedAt: todaySource.todayUpdatedAt,
      updatedAt: Math.max(Number(local.updatedAt) || 0, Number(remote.updatedAt) || 0),
    });
  }

  async function cloudSync() {
    const config = loadSyncConfig();
    if (!hasSyncConfig(config)) return;
    if (syncInFlight) {
      syncAgain = true;
      return;
    }
    syncInFlight = true;
    setSyncStatus('正在自动同步…', 'syncing');
    try {
      const rows = await supabaseRequest('GET', config);
      if (rows[0]?.data) state = mergeStates(state, rows[0].data);
      ensureCurrentDay();
      state.updatedAt = Date.now();
      await supabaseRequest('POST', config, {
        id: config.room,
        data: state,
        updated_at: new Date().toISOString(),
      });
      persistState({ sync: false, touch: false });
      renderAll();
      setSyncStatus(`上次同步：${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`, 'success');
    } catch (error) {
      console.error('MindFlow sync failed', error);
      setSyncStatus('同步失败，稍后会自动重试。', 'error');
    } finally {
      syncInFlight = false;
      if (syncAgain) {
        syncAgain = false;
        scheduleCloudSync(200);
      }
    }
  }

  function refreshCurrentState() {
    if (hasSyncConfig()) {
      scheduleCloudSync(50);
      return;
    }
    if (ensureCurrentDay()) {
      persistState({ sync: false });
      renderAll();
    }
  }

  function bindEvents() {
    document.getElementById('captureForm').addEventListener('submit', event => {
      event.preventDefault();
      const input = document.getElementById('captureInput');
      const value = input.value.trim();
      if (!value) return;
      addTask(value);
      input.value = '';
      showToast('💡 收下了，不用现在处理');
    });

    document.querySelectorAll('.nav-item').forEach(item => item.addEventListener('click', () => switchView(item.dataset.view)));
    document.getElementById('btnChooseMainline').addEventListener('click', openPickModal);
    document.getElementById('btnPickTasks').addEventListener('click', openPickModal);

    document.getElementById('modalClose').addEventListener('click', closeTaskModal);
    document.getElementById('modalCancel').addEventListener('click', closeTaskModal);
    document.getElementById('modalSave').addEventListener('click', saveTaskFromModal);
    document.getElementById('btnAddStep').addEventListener('click', addEmptyStep);
    document.getElementById('taskModal').addEventListener('click', event => {
      if (event.target.id === 'taskModal') closeTaskModal();
    });

    document.getElementById('pickModalClose').addEventListener('click', closePickModal);
    document.getElementById('pickCancel').addEventListener('click', closePickModal);
    document.getElementById('pickConfirm').addEventListener('click', confirmPick);
    document.getElementById('pickModal').addEventListener('click', event => {
      if (event.target.id === 'pickModal') closePickModal();
    });

    document.querySelectorAll('.status-choice').forEach(button => button.addEventListener('click', () => {
      settlementStatus = button.dataset.status;
      document.querySelectorAll('.status-choice').forEach(choice => choice.classList.toggle('active', choice === button));
    }));
    document.getElementById('btnSettleDay').addEventListener('click', settleDay);
    document.getElementById('btnEditSettlement').addEventListener('click', () => {
      editingSettlement = true;
      renderSettlement();
    });

    document.getElementById('btnExportData').addEventListener('click', exportData);
    document.getElementById('btnImportData').addEventListener('change', event => {
      if (event.target.files[0]) importData(event.target.files[0]);
      event.target.value = '';
    });
    document.getElementById('btnCopySQL').addEventListener('click', () => {
      navigator.clipboard?.writeText(document.getElementById('syncSQL').textContent)
        .then(() => showToast('建表 SQL 已复制'));
    });
    document.getElementById('btnToggleSyncKey').addEventListener('click', event => {
      const input = document.getElementById('syncKey');
      const showing = input.type === 'password';
      input.type = showing ? 'text' : 'password';
      event.currentTarget.textContent = showing ? '隐藏' : '显示';
      event.currentTarget.setAttribute('aria-pressed', String(showing));
    });
    document.querySelectorAll('[data-copy-sync]').forEach(button => {
      button.addEventListener('click', async () => {
        const input = document.getElementById(button.dataset.copySync);
        if (!input.value) { showToast('这里还没有内容'); return; }
        try {
          if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
          await navigator.clipboard.writeText(input.value);
          showToast('已复制，请妥善保管');
        } catch (_) {
          input.focus();
          input.select();
          showToast('无法自动复制，请长按选中的内容手动复制');
        }
      });
    });
    document.getElementById('btnGenerateRoom').addEventListener('click', () => {
      const bytes = new Uint8Array(18);
      crypto.getRandomValues(bytes);
      document.getElementById('syncRoom').value = [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
    });
    document.getElementById('btnSaveSync').addEventListener('click', () => {
      const config = {
        url: document.getElementById('syncUrl').value.trim().replace(/\/$/, ''),
        key: document.getElementById('syncKey').value.trim(),
        room: document.getElementById('syncRoom').value.trim(),
      };
      if (!hasSyncConfig(config)) {
        showToast('请填写三个同步配置项');
        return;
      }
      saveSyncConfig(config);
      restartSyncPolling();
      renderSyncUI();
      showToast('自动同步已经开启');
      cloudSync();
    });
    document.getElementById('btnSyncNow').addEventListener('click', cloudSync);
    document.getElementById('btnClearSync').addEventListener('click', () => {
      if (!window.confirm('断开这台设备的自动同步？本地数据会保留。')) return;
      localStorage.removeItem(SYNC_CONFIG_KEY);
      restartSyncPolling();
      document.getElementById('syncUrl').value = '';
      document.getElementById('syncKey').value = '';
      document.getElementById('syncRoom').value = '';
      setSyncStatus('已断开，数据只保存在这台设备。');
      renderSyncUI();
    });

    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        closeTaskModal();
        closePickModal();
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        document.getElementById('captureInput').focus();
      }
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') refreshCurrentState();
    });
    window.addEventListener('focus', refreshCurrentState);
    window.addEventListener('online', refreshCurrentState);
  }

  function init() {
    bindEvents();
    if (!hasSyncConfig() && ensureCurrentDay()) persistState({ sync: false });
    renderAll();
    restartSyncPolling();
    if (hasSyncConfig()) scheduleCloudSync(300);
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  document.addEventListener('DOMContentLoaded', init);
})();
