(() => {
  "use strict";

  // ----- Constants -----
  const STORAGE_KEY = "task-manager.tasks.v1";
  const API_BASE = "/api";

  // ----- State -----
  /** @type {Array<Task>} */
  let tasks = [];
  /** @type {Filter} */
  let currentFilter = "all"; // all | active | completed
  /** @type {string} */
  let searchQuery = "";
  /** @type {SortKey} */
  let currentSort = "created-desc";
  /** @type {string|null} */
  let editingTaskId = null;
  /** @type {boolean} */
  let apiAvailable = false;

  // ----- Types (JSDoc) -----
  /**
   * @typedef {Object} Task
   * @property {string} id
   * @property {string} title
   * @property {string} notes
   * @property {string|null} dueDateISO
   * @property {"low"|"medium"|"high"} priority
   * @property {boolean} completed
   * @property {number} createdAt
   * @property {number} updatedAt
   * @property {string[]} [tags]
   * @property {string[]|undefined} [attachments]
   * @property {string|null} [repeatRule]
   * @property {string|null} [parentId]
   */
  /** @typedef {"all"|"active"|"completed"|"today"|"overdue"} Filter */
  /** @typedef {"created-desc"|"created-asc"|"due-asc"|"due-desc"|"priority-desc"|"priority-asc"|"title-asc"|"title-desc"} SortKey */

  // ----- Elements -----
  const newTaskForm = document.getElementById("newTaskForm");
  const taskTitleInput = document.getElementById("taskTitle");
  const taskNotesInput = document.getElementById("taskNotes");
  const taskDueInput = document.getElementById("taskDueDate");
  const taskDuePickerBtn = document.getElementById("taskDuePickerBtn");
  const taskPrioritySelect = document.getElementById("taskPriority");
  const taskTagsInput = document.getElementById("taskTags");
  const taskRepeatSelect = document.getElementById("taskRepeat");

  const taskListEl = document.getElementById("taskList");
  const emptyStateEl = document.getElementById("emptyState");
  const taskCountEl = document.getElementById("taskCount");

  const filterButtons = Array.from(document.querySelectorAll(".filter-btn"));
  const searchInput = document.getElementById("searchInput");
  const sortSelect = document.getElementById("sortSelect");
  const viewSelect = document.getElementById("viewSelect");
  const themeToggleBtn = document.getElementById("themeToggleBtn");
  const clearCompletedBtn = document.getElementById("clearCompletedBtn");
  const exportBtn = document.getElementById("exportBtn");
  const importInput = document.getElementById("importInput");

  const itemTemplate = /** @type {HTMLTemplateElement} */ (document.getElementById("taskItemTemplate"));

  const editDialog = /** @type {HTMLDialogElement} */ (document.getElementById("editDialog"));
  const calendarHeader = document.getElementById('calendarHeader');
  const calPrev = document.getElementById('calPrev');
  const calNext = document.getElementById('calNext');
  const calToday = document.getElementById('calToday');
  const calTitle = document.getElementById('calTitle');
  const calMode = document.getElementById('calMode');
  const calendarView = document.getElementById('calendarView');
  const editTitle = document.getElementById("editTitle");
  const editDueDate = document.getElementById("editDueDate");
  const editDuePickerBtn = document.getElementById("editDuePickerBtn");
  const editPriority = document.getElementById("editPriority");
  const editNotes = document.getElementById("editNotes");
  const editTags = document.getElementById("editTags");
  const editRepeat = document.getElementById("editRepeat");
  const editForm = document.getElementById("editForm");
  // Subtasks removed

  // ----- Init -----
  restoreFromStorage();
  render();
  bindEvents();
  // Try to connect API in background
  detectAndLoadFromApi();

  // ----- Event Bindings -----
  function bindEvents() {
    newTaskForm.addEventListener("submit", (e) => {
      e.preventDefault();
      handleAddTask();
    });

    filterButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        filterButtons.forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        currentFilter = /** @type {Filter} */ (btn.dataset.filter || "all");
        render();
      });
    });

    searchInput.addEventListener("input", () => {
      searchQuery = searchInput.value.trim().toLowerCase();
      render();
    });

    sortSelect.addEventListener("change", () => {
      currentSort = /** @type {SortKey} */ (sortSelect.value);
      render();
    });

    if (viewSelect) {
      const saved = localStorage.getItem('task-manager.view');
      if (saved) viewSelect.value = saved;
      viewSelect.addEventListener('change', () => {
        localStorage.setItem('task-manager.view', viewSelect.value);
        render();
      });
    }
    // Calendar header controls
    if (calPrev) calPrev.addEventListener('click', () => { shiftCalendar(-1); render(); });
    if (calNext) calNext.addEventListener('click', () => { shiftCalendar(1); render(); });
    if (calToday) calToday.addEventListener('click', () => { resetCalendarToToday(); render(); });
    if (calMode) {
      const saved = localStorage.getItem('task-manager.calMode');
      if (saved) calMode.value = saved;
      calMode.addEventListener('change', () => {
        localStorage.setItem('task-manager.calMode', calMode.value);
        render();
      });
    }
    if (themeToggleBtn) {
      const savedTheme = localStorage.getItem('task-manager.theme') || 'dark';
      setTheme(savedTheme);
      themeToggleBtn.addEventListener('click', () => {
        const next = (document.documentElement.dataset.theme === 'dark') ? 'light' : 'dark';
        setTheme(next);
        localStorage.setItem('task-manager.theme', next);
      });
    }

    // Date picker open buttons
    if (taskDuePickerBtn) {
      taskDuePickerBtn.addEventListener("click", () => openDatePicker(taskDueInput));
    }
    if (editDuePickerBtn) {
      editDuePickerBtn.addEventListener("click", () => openDatePicker(editDueDate));
    }

    clearCompletedBtn.addEventListener("click", async () => {
      if (apiAvailable) {
        try {
          await apiDeleteCompleted();
          tasks = tasks.filter((t) => !t.completed);
          saveToStorage();
          render();
        } catch (err) {
          console.error(err);
          alert("サーバー処理に失敗しました。");
        }
      } else {
        const before = tasks.length;
        tasks = tasks.filter((t) => !t.completed);
        if (tasks.length !== before) saveToStorage();
        render();
      }
    });

    exportBtn.addEventListener("click", async () => {
      try {
        const source = apiAvailable ? await apiGetAll() : tasks;
        const dataStr = JSON.stringify({ version: 1, tasks: source }, null, 2);
        const blob = new Blob([dataStr], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        const date = new Date().toISOString().slice(0, 10);
        a.download = `tasks-${date}.json`;
        a.click();
        URL.revokeObjectURL(url);
      } catch (err) {
        console.error(err);
        alert("エクスポートに失敗しました。");
      }
    });

    importInput.addEventListener("change", async () => {
      const file = importInput.files && importInput.files[0];
      if (!file) return;
      try {
        const text = await file.text();
        const json = JSON.parse(text);
        if (!json || typeof json !== "object" || !Array.isArray(json.tasks)) {
          alert("無効なファイルです。");
          return;
        }
        const imported = /** @type {Array<any>} */ (json.tasks)
          .map(sanitizeToTask)
          .filter(Boolean);
        if (apiAvailable) {
          // Upsert one by one
          for (const t of imported) {
            await apiUpsert(t);
          }
          tasks = await apiGetAll();
          saveToStorage();
          render();
        } else {
          // Merge by id (import wins)
          const byId = new Map(tasks.map((t) => [t.id, t]));
          imported.forEach((t) => byId.set(t.id, t));
          tasks = Array.from(byId.values());
          saveToStorage();
          render();
        }
        importInput.value = "";
      } catch (err) {
        console.error(err);
        alert("読み込みに失敗しました。");
      }
    });

    // Edit dialog form save
    editForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!editingTaskId) return;
      const idx = tasks.findIndex((t) => t.id === editingTaskId);
      if (idx === -1) return;
      const task = tasks[idx];
      const next = {
        ...task,
        title: editTitle.value.trim(),
        notes: editNotes.value.trim(),
        dueDateISO: editDueDate.value ? toISO(editDueDate.value) : null,
        priority: /** @type {Task["priority"]} */ (editPriority.value || "medium"),
        updatedAt: Date.now(),
      };
      if (!next.title) {
        alert("タイトルを入力してください。");
        return;
      }
      const tags = editTags ? parseTags(editTags.value) : (task.tags || []);
      const repeatRule = editRepeat ? (editRepeat.value || null) : (task.repeatRule || null);
      if (apiAvailable) {
        try {
          const updated = await apiUpdate(next.id, {
            title: next.title,
            notes: next.notes,
            dueDateISO: next.dueDateISO,
            priority: next.priority,
            completed: next.completed,
            updatedAt: next.updatedAt,
            tags,
            repeatRule,
          });
          tasks[idx] = sanitizeToTask(updated);
          saveToStorage();
          render();
        } catch (err) {
          console.error(err);
          alert("更新に失敗しました。");
          return;
        }
      } else {
        tasks[idx] = { ...next, tags, repeatRule };
        saveToStorage();
        render();
      }
      editingTaskId = null;
      editDialog.close();
    });

    // Allow closing dialog with ESC/backdrop (default), ensure reset when closed
    editDialog.addEventListener("close", () => {
      editingTaskId = null;
      editForm.reset();
    });
  }

  // ----- Handlers -----
  async function handleAddTask() {
    const title = taskTitleInput.value.trim();
    if (!title) {
      taskTitleInput.focus();
      return;
    }
    const notes = taskNotesInput.value.trim();
    const dueDateISO = taskDueInput.value ? toISO(taskDueInput.value) : null;
    const priority = /** @type {Task["priority"]} */ (taskPrioritySelect.value || "medium");

    const now = Date.now();
    const task = /** @type {Task} */ ({
      id: generateId(),
      title,
      notes,
      dueDateISO,
      priority,
      completed: false,
      createdAt: now,
      updatedAt: now,
      tags: parseTags(taskTagsInput ? taskTagsInput.value : ''),
      attachments: [],
      repeatRule: taskRepeatSelect ? (taskRepeatSelect.value || null) : null,
      // parentId removed
    });
    if (apiAvailable) {
      try {
        const created = await apiCreate(task);
        tasks.unshift(sanitizeToTask(created));
        saveToStorage();
        render();
      } catch (err) {
        console.error(err);
        alert("サーバーへの保存に失敗しました。");
        return;
      }
    } else {
      tasks.unshift(task);
      saveToStorage();
      render();
    }
    newTaskForm.reset();
    taskTitleInput.focus();
    // subtask context cleared (feature removed)
  }

  async function handleToggleComplete(id, isCompleted) {
    const idx = tasks.findIndex((t) => t.id === id);
    if (idx === -1) return;
    if (apiAvailable) {
      try {
        const updated = await apiUpdate(id, { completed: isCompleted, updatedAt: Date.now() });
        tasks[idx] = sanitizeToTask(updated);
        saveToStorage();
        render();
      } catch (err) {
        console.error(err);
        alert("更新に失敗しました。");
      }
    } else {
      tasks[idx] = { ...tasks[idx], completed: isCompleted, updatedAt: Date.now() };
      saveToStorage();
      render();
    }
  }

  async function handleDeleteTask(id) {
    const idx = tasks.findIndex((t) => t.id === id);
    if (idx === -1) return;
    if (apiAvailable) {
      try {
        await apiDelete(id);
        tasks.splice(idx, 1);
        saveToStorage();
        render();
      } catch (err) {
        console.error(err);
        alert("削除に失敗しました。");
      }
    } else {
      tasks.splice(idx, 1);
      saveToStorage();
      render();
    }
  }

  function handleOpenEdit(id) {
    const t = tasks.find((x) => x.id === id);
    if (!t) return;
    editingTaskId = id;
    editTitle.value = t.title;
    editNotes.value = t.notes;
    editPriority.value = t.priority;
    editDueDate.value = t.dueDateISO ? toDateInputValue(t.dueDateISO) : "";
    if (editTags) editTags.value = Array.isArray(t.tags) ? t.tags.join(' ') : '';
    if (editRepeat) editRepeat.value = t.repeatRule || '';
    if (!editDialog.open) editDialog.showModal();
  }

  // ----- Render -----
  function render() {
    const filtered = tasks
      .filter((t) => {
        if (currentFilter === "active") return !t.completed;
        if (currentFilter === "completed") return t.completed;
        if (currentFilter === "today") return isDueToday(t.dueDateISO);
        if (currentFilter === "overdue") return isOverdue(t.dueDateISO) && !t.completed;
        return true;
      })
      .filter((t) => {
        if (!searchQuery) return true;
        const tagsText = Array.isArray(t.tags) ? t.tags.join(" ") : "";
        const hay = `${t.title}\n${t.notes}\n${tagsText}`.toLowerCase();
        return hay.includes(searchQuery);
      })
      .sort(sortComparator(currentSort));

    taskListEl.innerHTML = "";
    if (calendarView) calendarView.hidden = true;
    if (calendarHeader) calendarHeader.hidden = true;

    const currentView = viewSelect ? viewSelect.value : 'list';
    if (filtered.length === 0) {
      emptyStateEl.hidden = false;
    } else {
      emptyStateEl.hidden = true;
      if (currentView === 'list') {
        if (taskListEl) taskListEl.hidden = false;
        const frag = document.createDocumentFragment();
        for (const t of filtered) {
          frag.appendChild(renderTaskItem(t));
        }
        taskListEl.appendChild(frag);
      } else if (currentView === 'calendar') {
        if (taskListEl) taskListEl.hidden = true;
        if (calendarHeader) calendarHeader.hidden = false;
        renderCalendar(filtered, calendarState.year, calendarState.month, calMode ? calMode.value : 'month');
      }
    }

    const total = tasks.length;
    const done = tasks.filter((t) => t.completed).length;
    taskCountEl.textContent = total ? `${done}/${total} 完了` : "0/0 完了";
  }

  function renderTaskItem(task) {
    const node = /** @type {HTMLElement} */ (itemTemplate.content.firstElementChild.cloneNode(true));
    node.dataset.id = task.id;
    node.setAttribute('draggable', 'true');
    if (task.completed) node.classList.add("completed");
    // styling classes
    node.classList.add(`priority-${task.priority}`);
    if (isDueToday(task.dueDateISO)) node.classList.add('due-today');
    if (isOverdue(task.dueDateISO) && !task.completed) node.classList.add('due-overdue');

    const checkbox = /** @type {HTMLInputElement} */ (node.querySelector(".task-toggle"));
    checkbox.checked = task.completed;
    checkbox.addEventListener("change", () => handleToggleComplete(task.id, checkbox.checked));

    const titleEl = node.querySelector('[data-role="title"]');
    titleEl.textContent = task.title;

    const priorityEl = node.querySelector('[data-role="priority"]');
    priorityEl.textContent = `優先度: ${priorityLabel(task.priority)}`;
    priorityEl.classList.add("badge", task.priority);

    const dueEl = node.querySelector('[data-role="due"]');
    dueEl.textContent = task.dueDateISO ? `期限: ${formatDate(task.dueDateISO)}` : "";
    const tagsEl = node.querySelector('[data-role="tags"]');
    if (tagsEl) {
      tagsEl.innerHTML = "";
      const tags = Array.isArray(task.tags) ? task.tags : [];
      for (const tg of tags) {
        const span = document.createElement('span');
        span.className = 'chip';
        span.textContent = tg.startsWith('#') ? tg : `#${tg}`;
        tagsEl.appendChild(span);
      }
    }

    const editBtn = node.querySelector('.edit-btn');
    editBtn.addEventListener('click', () => handleOpenEdit(task.id));

    const deleteBtn = node.querySelector('.delete-btn');
    deleteBtn.addEventListener('click', () => handleDeleteTask(task.id));
    // DnD handlers
    node.addEventListener('dragstart', (e) => {
      node.classList.add('dragging');
      e.dataTransfer.setData('text/plain', task.id);
      e.dataTransfer.effectAllowed = 'move';
    });
    node.addEventListener('dragend', () => node.classList.remove('dragging'));
    node.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
    });
    node.addEventListener('drop', (e) => {
      e.preventDefault();
      const draggedId = e.dataTransfer.getData('text/plain');
      if (!draggedId || draggedId === task.id) return;
      reorderTasks(draggedId, task.id);
    });
    // subtask button removed

    return node;
  }

  // ----- Storage -----
  async function detectAndLoadFromApi() {
    try {
      const ok = await apiHealth();
      if (!ok) return;
      apiAvailable = true;
      const serverTasks = await apiGetAll();
      if (serverTasks.length === 0) {
        // seed from local storage if any
        if (Array.isArray(tasks) && tasks.length > 0) {
          for (const t of tasks) {
            await apiUpsert(t);
          }
        }
      }
      const latest = await apiGetAll();
      tasks = latest.map(sanitizeToTask).filter(Boolean);
      saveToStorage(); // keep mirror locally
      render();
    } catch (err) {
      // stay in local mode silently
      console.warn("API not available, staying local.");
    }
  }
  function restoreFromStorage() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;
      tasks = parsed.map(sanitizeToTask).filter(Boolean);
    } catch (err) {
      console.error("Failed to parse storage", err);
    }
  }

  function saveToStorage() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(tasks));
    } catch (err) {
      console.error("Failed to save storage", err);
    }
  }

  // ----- Utilities -----
  async function fetchJson(path, options = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(`${API_BASE}${path}`, { ...options, signal: controller.signal, headers: { 'Content-Type': 'application/json', ...(options.headers||{}) } });
      if (!res.ok) {
        const msg = await res.text().catch(() => "");
        const error = new Error(`HTTP ${res.status} ${res.statusText} ${msg}`);
        error.status = res.status;
        throw error;
      }
      const isNoContent = res.status === 204;
      return isNoContent ? null : await res.json();
    } finally {
      clearTimeout(timeout);
    }
  }

  async function apiHealth() {
    try { await fetchJson('/health'); return true; } catch { return false; }
  }
  async function apiGetAll() { return await fetchJson('/tasks'); }
  async function apiCreate(task) { return await fetchJson('/tasks', { method: 'POST', body: JSON.stringify(task) }); }
  async function apiUpdate(id, fields) { return await fetchJson(`/tasks/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(fields) }); }
  async function apiDelete(id) { await fetchJson(`/tasks/${encodeURIComponent(id)}`, { method: 'DELETE' }); }
  async function apiDeleteCompleted() { await fetchJson(`/tasks?completed=true`, { method: 'DELETE' }); }
  async function apiUpsert(task) {
    try {
      return await apiUpdate(task.id, task);
    } catch (e) {
      if (e && e.status === 404) return await apiCreate(task);
      throw e;
    }
  }
  function generateId() {
    if (globalThis.crypto && "randomUUID" in globalThis.crypto) {
      return globalThis.crypto.randomUUID();
    }
    return (
      Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
    );
  }

  function toISO(dateInputValue) {
    // Convert yyyy-mm-dd (local) to ISO at midnight local time
    const [y, m, d] = dateInputValue.split("-").map((x) => parseInt(x, 10));
    const dt = new Date(y, m - 1, d, 0, 0, 0, 0);
    return dt.toISOString();
  }

  function toDateInputValue(iso) {
    const dt = new Date(iso);
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, "0");
    const d = String(dt.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function formatDate(iso) {
    try {
      const dt = new Date(iso);
      const y = dt.getFullYear();
      const m = String(dt.getMonth() + 1).padStart(2, "0");
      const d = String(dt.getDate()).padStart(2, "0");
      return `${y}/${m}/${d}`;
    } catch {
      return "";
    }
  }

  function openDatePicker(input) {
    if (!input) return;
    // Prefer native showPicker if available
    try {
      if (typeof input.showPicker === 'function') {
        input.showPicker();
        return;
      }
    } catch {}
    // Fallback: focus then open on supported browsers
    input.focus();
    // On some browsers, toggling type helps bring the picker
    const originalType = input.type;
    try {
      input.type = 'text';
      input.type = originalType;
    } catch {}
  }

  function setTheme(theme) {
    document.documentElement.dataset.theme = theme;
    if (theme === 'light') {
      // simple light palette override
      document.documentElement.style.setProperty('--bg', '#eef5ff');
      document.documentElement.style.setProperty('--bg-elev', '#ffffff');
      document.documentElement.style.setProperty('--text', '#0a1a33');
      document.documentElement.style.setProperty('--muted', '#4b6584');
      document.documentElement.style.setProperty('--border', '#d4e3ff');
      document.documentElement.style.setProperty('--accent', '#e8f1ff');
      document.documentElement.style.setProperty('--primary', '#1e66ff');
      document.documentElement.style.setProperty('--primary-600', '#194fd9');
    } else {
      document.documentElement.style.setProperty('--bg', '#0a1224');
      document.documentElement.style.setProperty('--bg-elev', '#0d1a2f');
      document.documentElement.style.setProperty('--text', '#e6f1ff');
      document.documentElement.style.setProperty('--muted', '#97a9c7');
      document.documentElement.style.setProperty('--border', '#1c2c48');
      document.documentElement.style.setProperty('--accent', '#13223a');
      document.documentElement.style.setProperty('--primary', '#4ea1ff');
      document.documentElement.style.setProperty('--primary-600', '#1e66ff');
    }
  }

  // ---- Calendar state and rendering ----
  const calendarState = (function initCalendarState(){
    const now = new Date();
    const stored = localStorage.getItem('task-manager.calendar');
    if (stored) {
      try { const o = JSON.parse(stored); return { year: o.year|0, month: o.month|0 }; } catch {}
    }
    return { year: now.getFullYear(), month: now.getMonth() };
  })();

  function setCalendarTitle(year, month) {
    if (calTitle) calTitle.textContent = `${year}/${String(month+1).padStart(2,'0')}`;
  }
  function shiftCalendar(delta) {
    if (calMode && calMode.value === 'day') {
      const base = new Date(calendarState.year, calendarState.month, calendarState.day || new Date().getDate());
      base.setDate(base.getDate() + delta);
      calendarState.year = base.getFullYear();
      calendarState.month = base.getMonth();
      calendarState.day = base.getDate();
    } else if (calMode && calMode.value === 'week') {
      const base = new Date(calendarState.year, calendarState.month, calendarState.day || new Date().getDate());
      base.setDate(base.getDate() + delta * 7);
      calendarState.year = base.getFullYear();
      calendarState.month = base.getMonth();
      calendarState.day = base.getDate();
    } else {
      let y = calendarState.year;
      let m = calendarState.month + delta;
      while (m < 0) { m += 12; y -= 1; }
      while (m > 11) { m -= 12; y += 1; }
      calendarState.year = y; calendarState.month = m;
    }
    localStorage.setItem('task-manager.calendar', JSON.stringify(calendarState));
  }
  function resetCalendarToToday() {
    const now = new Date();
    calendarState.year = now.getFullYear();
    calendarState.month = now.getMonth();
    calendarState.day = now.getDate();
    localStorage.setItem('task-manager.calendar', JSON.stringify(calendarState));
  }

  function renderCalendar(items, year, month, mode) {
    if (!calendarView) return;
    calendarView.hidden = false;
    calendarView.innerHTML = '';
    const weekdays = ['日','月','火','水','木','金','土'];
    const today = new Date(); today.setHours(0,0,0,0);
    if (mode === 'day') {
      setCalendarTitle(year, month);
      // header
      for (let i = 0; i < 7; i++) {
        const w = document.createElement('div');
        w.className = 'calendar-weekday';
        w.textContent = weekdays[i];
        calendarView.appendChild(w);
      }
      const base = new Date(year, month, calendarState.day || today.getDate());
      const start = new Date(base); start.setDate(base.getDate() - base.getDay());
      for (let i = 0; i < 7; i++) {
        const dt = new Date(start); dt.setDate(start.getDate() + i);
        appendCalendarCell(calendarView, items, dt, month, today);
      }
    } else if (mode === 'week') {
      setCalendarTitle(year, month);
      for (let i = 0; i < 7; i++) {
        const w = document.createElement('div');
        w.className = 'calendar-weekday';
        w.textContent = weekdays[i];
        calendarView.appendChild(w);
      }
      const base = new Date(year, month, calendarState.day || today.getDate());
      const start = new Date(base); start.setDate(base.getDate() - base.getDay());
      for (let i = 0; i < 7; i++) {
        const dt = new Date(start); dt.setDate(start.getDate() + i);
        appendCalendarCell(calendarView, items, dt, month, today);
      }
    } else {
      setCalendarTitle(year, month);
      for (let i = 0; i < 7; i++) {
        const w = document.createElement('div');
        w.className = 'calendar-weekday';
        w.textContent = weekdays[i];
        calendarView.appendChild(w);
      }
      const first = new Date(year, month, 1);
      const start = new Date(first); start.setDate(first.getDate() - first.getDay());
      for (let i = 0; i < 42; i++) {
        const dt = new Date(start); dt.setDate(start.getDate() + i);
        appendCalendarCell(calendarView, items, dt, month, today);
      }
    }
  }

  function appendCalendarCell(container, items, dt, currentMonth, today) {
    const cell = document.createElement('div');
    cell.className = 'calendar-cell';
    cell.dataset.date = `${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,'0')}-${String(dt.getDate()).padStart(2,'0')}`;
    cell.setAttribute('data-drop-target', 'true');
    cell.addEventListener('dragover', (e) => { e.preventDefault(); cell.classList.add('drag-over'); });
    cell.addEventListener('dragleave', () => cell.classList.remove('drag-over'));
    cell.addEventListener('drop', async (e) => {
      e.preventDefault(); cell.classList.remove('drag-over');
      const id = e.dataTransfer.getData('text/plain');
      const t = tasks.find(x => x.id === id);
      if (!t) return;
      const y = dt.getFullYear(); const m = dt.getMonth()+1; const d = dt.getDate();
      const value = `${y}-${String(m).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
      const nextISO = toISO(value);
      if (apiAvailable) {
        try { const updated = await apiUpdate(t.id, { dueDateISO: nextISO, updatedAt: Date.now() }); Object.assign(t, sanitizeToTask(updated)); } catch {}
      } else {
        t.dueDateISO = nextISO; t.updatedAt = Date.now();
      }
      saveToStorage(); render();
    });
    const h = document.createElement('h4');
    h.textContent = `${dt.getMonth()+1}/${dt.getDate()}`;
    cell.appendChild(h);
    if (dt.getMonth() !== currentMonth) cell.classList.add('is-other-month');
    const midnight = new Date(dt); midnight.setHours(0,0,0,0);
    if (midnight.getTime() === today.getTime()) cell.classList.add('is-today');
    const dayStart = new Date(dt); dayStart.setHours(0,0,0,0);
    const dayEnd = new Date(dt); dayEnd.setHours(23,59,59,999);
    for (const t of items) {
      if (!t.dueDateISO) continue;
      const due = new Date(t.dueDateISO);
      if (due >= dayStart && due <= dayEnd) {
        const el = document.createElement('div');
        el.className = 'calendar-task draggable';
        el.classList.add(t.priority || 'medium');
        el.draggable = true;
        el.textContent = t.title;
        el.addEventListener('click', () => handleOpenEdit(t.id));
        el.addEventListener('dragstart', (e) => {
          e.dataTransfer.setData('text/plain', t.id);
          e.dataTransfer.effectAllowed = 'move';
          el.classList.add('dragging');
        });
        el.addEventListener('dragend', () => el.classList.remove('dragging'));
        if (t.completed) { el.style.opacity = '0.6'; el.style.textDecoration = 'line-through'; }
        cell.appendChild(el);
      }
    }
    container.appendChild(cell);
  }

  function renderTimeline(items) {
    if (!timelineView) return;
    timelineView.hidden = false;
    timelineView.innerHTML = '';
    const lane = document.createElement('div');
    lane.className = 'lane';
    for (const t of items) {
      const bar = document.createElement('div');
      bar.className = 'bar';
      bar.style.width = '100px';
      bar.title = t.title;
      lane.appendChild(bar);
    }
    timelineView.appendChild(lane);
  }

  function renderGantt(items) {
    if (!ganttView) return;
    ganttView.hidden = false;
    ganttView.innerHTML = '';
    const lane = document.createElement('div');
    lane.className = 'lane';
    for (const t of items) {
      const bar = document.createElement('div');
      bar.className = 'bar';
      bar.style.width = t.dueDateISO ? '160px' : '80px';
      bar.title = t.title;
      lane.appendChild(bar);
    }
    ganttView.appendChild(lane);
  }

  function renderRoadmap(items) {
    if (!roadmapView) return;
    roadmapView.hidden = false;
    roadmapView.innerHTML = '';
    const lane = document.createElement('div');
    lane.className = 'lane';
    for (const t of items) {
      const bar = document.createElement('div');
      bar.className = 'bar';
      bar.style.width = '120px';
      bar.title = t.title;
      lane.appendChild(bar);
    }
    roadmapView.appendChild(lane);
  }

  async function reorderTasks(draggedId, targetId) {
    const fromIdx = tasks.findIndex(t => t.id === draggedId);
    const toIdx = tasks.findIndex(t => t.id === targetId);
    if (fromIdx === -1 || toIdx === -1) return;
    const [moved] = tasks.splice(fromIdx, 1);
    tasks.splice(toIdx, 0, moved);
    // assign descending sortOrder so top is larger
    const base = Date.now();
    tasks.forEach((t, i) => t.sortOrder = base - i);
    saveToStorage();
    render();
    if (apiAvailable) {
      // persist in background
      for (const t of tasks) {
        try { await apiUpdate(t.id, { sortOrder: t.sortOrder, updatedAt: Date.now() }); } catch {}
      }
    }
  }

  function priorityLabel(p) {
    if (p === "high") return "高";
    if (p === "low") return "低";
    return "中";
  }

  /** @param {any} obj */
  function sanitizeToTask(obj) {
    try {
      const id = String(obj.id);
      const title = String(obj.title || "").trim();
      if (!title) return null;
      const notes = String(obj.notes || "").trim();
      const dueDateISO = obj.dueDateISO ? String(obj.dueDateISO) : null;
      const priority = ["low", "medium", "high"].includes(obj.priority)
        ? obj.priority
        : "medium";
      const completed = Boolean(obj.completed);
      const createdAt = Number(obj.createdAt) || Date.now();
      const updatedAt = Number(obj.updatedAt) || createdAt;
      const tags = Array.isArray(obj.tags) ? obj.tags.map(String) : [];
      const attachments = Array.isArray(obj.attachments) ? obj.attachments.map(String) : [];
      const repeatRule = obj.repeatRule ? String(obj.repeatRule) : null;
      const parentId = obj.parentId ? String(obj.parentId) : null;
      return { id, title, notes, dueDateISO, priority, completed, createdAt, updatedAt, tags, attachments, repeatRule, parentId };
    } catch {
      return null;
    }
  }

  /**
   * @param {SortKey} key
   */
  function sortComparator(key) {
    const byCreated = (a, b) => a.createdAt - b.createdAt;
    const byTitle = (a, b) => a.title.localeCompare(b.title, "ja");
    const order = (v) => (v === "high" ? 3 : v === "medium" ? 2 : 1);
    const byPriority = (a, b) => order(a.priority) - order(b.priority);
    const byDue = (a, b) => {
      const ad = a.dueDateISO ? new Date(a.dueDateISO).getTime() : Infinity;
      const bd = b.dueDateISO ? new Date(b.dueDateISO).getTime() : Infinity;
      return ad - bd;
    };
    /** @type {Record<SortKey, (a: Task, b: Task) => number>} */
    const map = {
      "created-desc": (a, b) => byCreated(b, a),
      "created-asc": byCreated,
      "due-asc": byDue,
      "due-desc": (a, b) => byDue(b, a),
      "priority-desc": (a, b) => byPriority(b, a),
      "priority-asc": byPriority,
      "title-asc": byTitle,
      "title-desc": (a, b) => byTitle(b, a),
    };
    return map[key] || map["created-desc"];
  }
  function parseTags(input) {
    const s = String(input || "");
    if (!s.trim()) return [];
    return s
      .split(/[\,\s]+/)
      .map(x => x.trim())
      .filter(Boolean)
      .map(x => x.startsWith('#') ? x : `#${x}`)
      .slice(0, 20);
  }
  function isDueToday(iso) {
    if (!iso) return false;
    const d = new Date(iso);
    const now = new Date();
    return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  }
  function isOverdue(iso) {
    if (!iso) return false;
    const d = new Date(iso).getTime();
    const now = Date.now();
    const sod = new Date();
    sod.setHours(0,0,0,0);
    return d < sod.getTime();
  }

  function clearSubtaskTarget() {
    if (subtaskTarget) subtaskTarget.hidden = true;
    if (subtaskParentTitle) subtaskParentTitle.textContent = '';
    newTaskParentId = null;
  }
})();


