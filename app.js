// ==========================================
// 0. CONSTANTS, STORAGE & HELPERS
// ==========================================
const KEYS = {
    courses: 'folderlyCourses',
    tasks: 'folderlyTasks',
    schedules: 'folderlySchedules',
    labels: 'folderlyCustomLabels',
    glass: 'folderlyGlass'
};

const DEFAULT_COLOR = '#4fc2f8';
const LONG_PRESS_MS = 500;
const SCHEDULE_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June",
                     "July", "August", "September", "October", "November", "December"];
const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const EMPTY_TEXT = {
    Ongoing: 'No tasks to accomplish.',
    Missed: 'Nothing missed. Nice work.',
    Completed: 'No completed tasks yet.'
};

// Background settings
const BG_MAX_SIDE = 1280;   // longest edge in pixels; plenty for iPad and phone screens
const BG_BLUR_PX = 14;      // fixed blur applied once at save time
const BG_TINT = 'rgba(0, 0, 0, 0.2)'; // light darkening so text stays readable
const BG_QUALITY = 0.85;
const DB_NAME = 'folderly';
const DB_STORE = 'assets';
const BG_KEY = 'background';

// Single place for localStorage access. Swapping this for Google Drive later
// should mainly mean changing these two methods.
const Store = {
    read(key, fallback) {
        try {
            const raw = localStorage.getItem(key);
            return raw ? JSON.parse(raw) : fallback;
        } catch (err) {
            console.error(`Could not read ${key}:`, err);
            return fallback;
        }
    },
    write(key, value) {
        try {
            localStorage.setItem(key, JSON.stringify(value));
            return true;
        } catch (err) {
            console.error(`Could not save ${key}:`, err);
            alert('Could not save your changes. Your device storage may be full.');
            return false;
        }
    }
};

function newId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function escapeHTML(value) {
    return String(value ?? '').replace(/[&<>"']/g, ch => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
}

// Local date as YYYY-MM-DD (matches <input type="date"> values)
function toDateKey(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function todayKey() {
    return toDateKey(new Date());
}

function formatDeadline(key) {
    const [, m, d] = key.split('-').map(Number);
    return `${d} ${MONTH_NAMES[m - 1].slice(0, 3)}`;
}

function isMissed(task, today = todayKey()) {
    return !task.completed && !!task.deadline && task.deadline < today;
}

// Helper to generate the matching darker shade for the course strip
function getDarkerShade(hexColor) {
    let num = parseInt(hexColor.replace('#', ''), 16);
    let r = (num >> 16) - 45;
    let g = ((num >> 8) & 0x00ff) - 45;
    let b = (num & 0x0000ff) - 45;

    r = Math.max(0, Math.min(255, r));
    g = Math.max(0, Math.min(255, g));
    b = Math.max(0, Math.min(255, b));

    return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
}

// ==========================================
// 1. DATA LOADING & MIGRATION
// ==========================================
// Courses: IDs are stable strings. Old image data is dropped (feature removed).
function loadCourses() {
    const raw = Store.read(KEYS.courses, null);
    if (!Array.isArray(raw)) {
        return [{ id: newId(), name: 'course 1', color: DEFAULT_COLOR }];
    }
    return raw.map(c => ({
        id: String(c.id),
        name: String(c.name || '').toLowerCase(),
        color: c.color && c.color !== DEFAULT_COLOR ? c.color : null
    }));
}

// Tasks link to courses by ID. Older tasks stored the course NAME, so those
// are matched by name once and converted.
function loadTasks(courses) {
    const raw = Store.read(KEYS.tasks, []);
    if (!Array.isArray(raw)) return [];

    return raw.map(t => {
        const base = {
            id: String(t.id ?? newId()),
            title: String(t.title || ''),
            description: String(t.description || ''),
            deadline: t.deadline || '',
            completed: !!t.completed
        };

        if (t.labelType === 'custom') {
            return { ...base, labelType: 'custom', label: t.label ?? t.course ?? null, courseId: null };
        }

        let courseId = t.courseId != null ? String(t.courseId) : null;
        if (courseId === null && t.course && t.course !== 'General') {
            const match = courses.find(c => c.name === String(t.course).toLowerCase());
            courseId = match ? match.id : null;
        }
        return { ...base, labelType: 'course', courseId, label: null };
    });
}

function loadSchedules() {
    const raw = Store.read(KEYS.schedules, []);
    if (!Array.isArray(raw)) return [];
    return raw.map(s => ({
        ...s,
        id: String(s.id ?? newId()),
        title: String(s.title || ''),
        room: s.room || ''
    }));
}

function loadLabels() {
    const raw = Store.read(KEYS.labels, []);
    return Array.isArray(raw) ? raw.map(String) : [];
}

let myCourses = loadCourses();
let myTasks = loadTasks(myCourses);
let mySchedules = loadSchedules();
let myCustomLabels = loadLabels();

// Disable the native browser right-click menu globally, except in text inputs
document.addEventListener('contextmenu', (e) => {
    if (e.target.tagName !== 'INPUT') {
        e.preventDefault();
    }
});

// ==========================================
// 2. DOM REFERENCES
// ==========================================
// Home / tasks
const timeGreeting = document.getElementById('time-greeting');
const homeDate = document.getElementById('home-date');
const todoDropdown = document.getElementById('todo-dropdown');
const todoTrigger = document.getElementById('todo-trigger');
const todoOptions = document.querySelectorAll('#todo-dropdown .dropdown-option');
const todoList = document.getElementById('todo-list');
const todoEmpty = document.getElementById('todo-empty');
const todoEmptyText = todoEmpty.querySelector('p');
const addTaskBtn = document.getElementById('add-task-btn');

// Courses
const folderGrid = document.getElementById('folder-grid');
const courseSearch = document.getElementById('course-search');
const newCourseModal = document.getElementById('new-course-modal');
const courseModalTitle = document.querySelector('#new-course-modal h2');
const courseTitleInput = document.getElementById('course-title-input');
const createCourseBtn = document.getElementById('create-course-btn');
const closeCourseModalBtn = document.getElementById('close-course-modal-btn');

// Context menus & hidden inputs
const ctxMenu = document.getElementById('context-menu');
const taskCtxMenu = document.getElementById('task-context-menu');
const colorPicker = document.getElementById('hidden-color-picker');

// Task modal
const taskModal = document.getElementById('new-task-modal');
const taskModalTitle = document.querySelector('#new-task-modal h2');
const closeModalBtn = document.getElementById('close-modal-btn');
const createTaskBtn = document.getElementById('create-task-btn');
const taskTitleInput = document.getElementById('task-title-input');
const taskDescInput = document.getElementById('task-desc-input');
const taskDeadlineInput = document.getElementById('task-deadline-input');
const taskCourseSelect = document.getElementById('task-course-select');
const taskCustomSelectBtn = document.getElementById('task-custom-select-btn');
const selectedCustomLabelEl = document.getElementById('selected-custom-label');
const labelToggleBtns = document.querySelectorAll('#label-type-toggle .seg-btn');
const customLabelManager = document.getElementById('custom-label-manager');
const customLabelList = document.getElementById('custom-label-list');
const newCustomLabelInput = document.getElementById('new-custom-label-input');
const addCustomLabelBtn = document.getElementById('add-custom-label-btn');
const closeLabelManagerBtn = document.getElementById('close-label-manager');

// Schedule
const schedGrid = document.getElementById('schedule-grid');
const scheduleDate = document.getElementById('schedule-date');
const schedModal = document.getElementById('schedule-modal');
const schedModalTitle = document.querySelector('#schedule-modal h2');
const closeSchedModalBtn = document.getElementById('close-sched-modal');
const deleteSchedBtn = document.getElementById('delete-sched-btn');
const saveSchedBtn = document.getElementById('save-sched-btn');
const schedTitleInput = document.getElementById('sched-title-input');
const schedRoomInput = document.getElementById('sched-room-input');
const schedStartInput = document.getElementById('sched-start-input');
const schedEndInput = document.getElementById('sched-end-input');

// Calendar
const calendarMonthHeader = document.getElementById('calendar-month-header');
const calendarYearHeader = document.getElementById('calendar-year-header');
const calendarWeekdays = document.querySelector('#calendar-view .calendar-weekdays');
const calendarDays = document.getElementById('calendar-days');

// Appearance (settings)
const bgLayer = document.getElementById('app-background');
const glassToggle = document.getElementById('glass-toggle');
const chooseBgBtn = document.getElementById('choose-bg-btn');
const resetBgBtn = document.getElementById('reset-bg-btn');
const backgroundPicker = document.getElementById('background-picker');

// ==========================================
// 3. STATE
// ==========================================
let currentFilter = 'Ongoing';
let editingTaskId = null;
let selectedLabel = '';
let courseModalMode = 'create';
let renamingCourseId = null;
let activeCourseId = null;
let activeTaskId = null;
let activeSchedDay = null;
let editingSchedId = null;
let lastLongPress = 0;
let currentBgUrl = null;

// ==========================================
// 4. LOOKUPS
// ==========================================
function courseById(id) {
    return myCourses.find(c => c.id === String(id)) || null;
}

function findTask(id) {
    return myTasks.find(t => t.id === String(id)) || null;
}

function findSched(id) {
    return mySchedules.find(s => s.id === String(id)) || null;
}

// What to show as a task's label. Renamed courses update automatically,
// because tasks only store the course ID.
function taskLabelText(task) {
    if (task.labelType === 'custom') return task.label || 'General';
    const course = task.courseId ? courseById(task.courseId) : null;
    return course ? course.name : 'General';
}

// ==========================================
// 5. MENUS & TOUCH
// ==========================================
function hideMenus() {
    ctxMenu.style.display = 'none';
    taskCtxMenu.style.display = 'none';
}

function showMenu(menu, pageX, pageY) {
    hideMenus();
    menu.style.display = 'block';
    const x = Math.max(8, Math.min(pageX, window.innerWidth - 170));
    menu.style.left = x + 'px';
    menu.style.top = pageY + 'px';
}

function showCourseMenu(courseId, pageX, pageY) {
    activeCourseId = String(courseId);
    showMenu(ctxMenu, pageX, pageY);
}

function showTaskMenu(taskId, pageX, pageY) {
    activeTaskId = String(taskId);
    showMenu(taskCtxMenu, pageX, pageY);
}

// Long-press via event delegation. Cancels if the finger moves (so scrolling
// doesn't open menus by accident) or lifts early.
function attachLongPress(container, selector, onLongPress) {
    let timer = null;
    let startX = 0;
    let startY = 0;

    const cancel = () => {
        clearTimeout(timer);
        timer = null;
    };

    container.addEventListener('touchstart', (e) => {
        const el = e.target.closest(selector);
        if (!el || e.touches.length !== 1) return;

        const touch = e.touches[0];
        const pageX = touch.pageX;
        const pageY = touch.pageY;
        startX = touch.clientX;
        startY = touch.clientY;

        cancel();
        timer = setTimeout(() => {
            timer = null;
            lastLongPress = Date.now();
            onLongPress(el, pageX, pageY);
        }, LONG_PRESS_MS);
    }, { passive: true });

    container.addEventListener('touchmove', (e) => {
        if (!timer) return;
        const touch = e.touches[0];
        if (Math.abs(touch.clientX - startX) > 10 || Math.abs(touch.clientY - startY) > 10) {
            cancel();
        }
    }, { passive: true });

    ['touchend', 'touchcancel'].forEach(type => {
        container.addEventListener(type, cancel, { passive: true });
    });
}

// Close menus and the filter dropdown on any tap elsewhere
document.addEventListener('click', () => {
    // Ignore the click that can follow a long-press, so the menu stays open
    if (Date.now() - lastLongPress < 600) return;
    hideMenus();
    todoDropdown.classList.remove('open');
    todoTrigger.setAttribute('aria-expanded', 'false');
});

// ==========================================
// 6. MODAL CONTROLLER
// ==========================================
// Tracks unsaved changes: closing (button or overlay tap) asks first only if
// the form was actually changed since it was opened.
function makeFormModal(modal, readForm, resetForm) {
    let snapshot = '';

    const ctrl = {
        open(setup) {
            resetForm();
            if (setup) setup();
            snapshot = JSON.stringify(readForm());
            modal.classList.add('active');
        },
        close(force = false) {
            if (!force && JSON.stringify(readForm()) !== snapshot) {
                if (!confirm('You have unsaved changes. Close anyway?')) return;
            }
            modal.classList.remove('active');
            resetForm();
        }
    };

    modal.addEventListener('click', (e) => {
        if (e.target === modal) ctrl.close();
    });

    return ctrl;
}

// ==========================================
// 7. HOME TAB — FILTER DROPDOWN
// ==========================================
function setFilterLabel(value) {
    todoTrigger.textContent = '';
    todoTrigger.append(`${value} `);
    const arrow = document.createElement('span');
    arrow.style.fontSize = '10px';
    arrow.textContent = '▼';
    todoTrigger.append(arrow);
}

todoTrigger.addEventListener('click', (e) => {
    e.stopPropagation();
    const isOpen = todoDropdown.classList.toggle('open');
    todoTrigger.setAttribute('aria-expanded', String(isOpen));
});

todoOptions.forEach(option => {
    option.addEventListener('click', (e) => {
        e.stopPropagation();
        currentFilter = option.dataset.value;
        setFilterLabel(currentFilter);

        todoOptions.forEach(opt => opt.classList.remove('selected'));
        option.classList.add('selected');

        todoDropdown.classList.remove('open');
        todoTrigger.setAttribute('aria-expanded', 'false');
        renderTasks();
    });
});

// ==========================================
// 8. TASKS — RENDERING
// ==========================================
function getVisibleTasks() {
    const today = todayKey();

    return myTasks
        .filter(t => {
            if (currentFilter === 'Completed') return t.completed;
            if (t.completed) return false;
            if (currentFilter === 'Missed') return isMissed(t, today);
            return true; // Ongoing: all open tasks, including overdue ones
        })
        .sort((a, b) => {
            if (a.deadline && b.deadline) return a.deadline.localeCompare(b.deadline);
            if (a.deadline) return -1;
            if (b.deadline) return 1;
            return 0;
        });
}

function taskCardHTML(task) {
    const missed = isMissed(task);
    const deadlineText = task.deadline
        ? `${missed ? 'Missed · ' : 'Due '}${formatDeadline(task.deadline)}`
        : '';

    return `
        <div class="task-card ${task.completed ? 'task-done' : ''} ${missed ? 'is-missed' : ''}" data-task-id="${escapeHTML(task.id)}">
            <input type="checkbox" data-task-check="${escapeHTML(task.id)}" ${task.completed ? 'checked' : ''} aria-label="Mark ${escapeHTML(task.title)} complete">
            <div class="task-details">
                <h3>${escapeHTML(task.title)}</h3>
                <p>${escapeHTML(taskLabelText(task))}</p>
                ${task.description ? `<div class="task-desc">${escapeHTML(task.description)}</div>` : ''}
                ${deadlineText ? `<div class="task-deadline">${escapeHTML(deadlineText)}</div>` : ''}
            </div>
        </div>
    `;
}

function renderTasks() {
    const visible = getVisibleTasks();

    if (visible.length === 0) {
        todoEmpty.style.display = 'flex';
        todoEmptyText.textContent = EMPTY_TEXT[currentFilter];
        todoList.innerHTML = '';
    } else {
        todoEmpty.style.display = 'none';
        todoList.innerHTML = visible.map(taskCardHTML).join('');
    }

    Store.write(KEYS.tasks, myTasks);
    renderCalendar(); // deadlines also show on the calendar
}

// Checkbox toggles completion
todoList.addEventListener('change', (e) => {
    const checkbox = e.target.closest('input[data-task-check]');
    if (!checkbox) return;
    const task = findTask(checkbox.dataset.taskCheck);
    if (!task) return;
    task.completed = checkbox.checked;
    renderTasks();
});

// Right-click and long-press open the task menu
todoList.addEventListener('contextmenu', (e) => {
    const card = e.target.closest('.task-card');
    if (!card) return;
    e.preventDefault();
    showTaskMenu(card.dataset.taskId, e.pageX, e.pageY);
});

attachLongPress(todoList, '.task-card', (card, x, y) => {
    showTaskMenu(card.dataset.taskId, x, y);
});

// Task context menu actions
document.getElementById('ctx-task-edit').addEventListener('click', () => {
    const task = findTask(activeTaskId);
    hideMenus();
    if (task) openTaskModal(task);
});

document.getElementById('ctx-task-delete').addEventListener('click', () => {
    hideMenus();
    if (confirm('Are you sure you want to delete this task?')) {
        myTasks = myTasks.filter(t => t.id !== String(activeTaskId));
        renderTasks();
    }
});

// ==========================================
// 9. TASK MODAL
// ==========================================
function currentLabelType() {
    const active = document.querySelector('#label-type-toggle .seg-btn.active');
    return active ? active.dataset.type : 'course';
}

function setLabelType(type) {
    labelToggleBtns.forEach(btn => btn.classList.toggle('active', btn.dataset.type === type));
    const isCourse = type === 'course';
    taskCourseSelect.style.display = isCourse ? 'block' : 'none';
    taskCustomSelectBtn.style.display = isCourse ? 'none' : 'flex';
    customLabelManager.style.display = 'none';
}

function setSelectedLabel(label) {
    selectedLabel = label || '';
    selectedCustomLabelEl.textContent = selectedLabel || 'Select a label';
}

function updateCreateReady() {
    createTaskBtn.classList.toggle('ready', taskTitleInput.value.trim().length > 0);
}

function readTaskForm() {
    return {
        title: taskTitleInput.value,
        description: taskDescInput.value,
        deadline: taskDeadlineInput.value,
        labelType: currentLabelType(),
        courseId: taskCourseSelect.value,
        label: selectedLabel
    };
}

function resetTaskForm() {
    taskTitleInput.value = '';
    taskDescInput.value = '';
    taskDeadlineInput.value = '';
    taskCourseSelect.value = '';
    setSelectedLabel('');
    setLabelType('course');
    editingTaskId = null;
    taskModalTitle.textContent = 'New To-do';
    createTaskBtn.textContent = 'Create';
    updateCreateReady();
}

const taskModalCtrl = makeFormModal(taskModal, readTaskForm, resetTaskForm);

function openTaskModal(task = null) {
    taskModalCtrl.open(() => {
        if (!task) return;
        editingTaskId = task.id;
        taskTitleInput.value = task.title;
        taskDescInput.value = task.description || '';
        taskDeadlineInput.value = task.deadline || '';

        if (task.labelType === 'custom') {
            setLabelType('custom');
            setSelectedLabel(task.label || '');
        } else {
            setLabelType('course');
            taskCourseSelect.value = task.courseId || '';
        }

        taskModalTitle.textContent = 'Edit To-do';
        createTaskBtn.textContent = 'Save';
        updateCreateReady();
    });
}

addTaskBtn.addEventListener('click', () => openTaskModal());
closeModalBtn.addEventListener('click', () => taskModalCtrl.close());
taskTitleInput.addEventListener('input', updateCreateReady);

labelToggleBtns.forEach(btn => {
    btn.addEventListener('click', () => setLabelType(btn.dataset.type));
});

taskCustomSelectBtn.addEventListener('click', () => {
    customLabelManager.style.display = 'flex';
    renderCustomLabels();
});

closeLabelManagerBtn.addEventListener('click', () => {
    customLabelManager.style.display = 'none';
});

function saveTask() {
    const title = taskTitleInput.value.trim();
    if (!title) return;

    const fields = {
        title,
        description: taskDescInput.value.trim(),
        deadline: taskDeadlineInput.value || ''
    };

    const labelFields = currentLabelType() === 'custom'
        ? { labelType: 'custom', label: selectedLabel || null, courseId: null }
        : { labelType: 'course', courseId: taskCourseSelect.value || null, label: null };

    if (editingTaskId) {
        const task = findTask(editingTaskId);
        if (task) Object.assign(task, fields, labelFields);
    } else {
        myTasks.push({ id: newId(), ...fields, ...labelFields, completed: false });
    }

    renderTasks();
    taskModalCtrl.close(true);
}

createTaskBtn.addEventListener('click', saveTask);

// Custom labels
function renderCustomLabels() {
    customLabelList.innerHTML = '';

    myCustomLabels.forEach(label => {
        const chip = document.createElement('div');
        chip.className = 'custom-label-item';

        const name = document.createElement('span');
        name.className = 'label-text';
        name.textContent = label;

        const del = document.createElement('button');
        del.className = 'delete-label-btn';
        del.innerHTML = '&times;';
        del.setAttribute('aria-label', `Delete label ${label}`);

        chip.append(name, del);

        chip.addEventListener('click', (e) => {
            if (e.target === del) return;
            selectCustomLabel(label);
        });

        del.addEventListener('click', (e) => {
            e.stopPropagation();
            if (!confirm(`Are you sure you want to delete the label "${label}"?`)) return;
            myCustomLabels = myCustomLabels.filter(l => l !== label);
            Store.write(KEYS.labels, myCustomLabels);
            if (selectedLabel === label) setSelectedLabel('');
            renderCustomLabels();
        });

        customLabelList.appendChild(chip);
    });
}

function selectCustomLabel(label) {
    setSelectedLabel(label);
    customLabelManager.style.display = 'none';
}

addCustomLabelBtn.addEventListener('click', () => {
    const value = newCustomLabelInput.value.trim();
    if (!value) return;
    if (myCustomLabels.some(l => l.toLowerCase() === value.toLowerCase())) return;

    myCustomLabels.push(value);
    Store.write(KEYS.labels, myCustomLabels);
    newCustomLabelInput.value = '';
    renderCustomLabels();
});

// ==========================================
// 10. COURSES — RENDERING
// ==========================================
function folderSVG(bodyColor, stripColor) {
    return `
        <svg width="110" height="88" viewBox="0 0 512 384" fill="none" xmlns="http://www.w3.org/2000/svg" style="width:100%; height:100%;">
            <path d="M16 56C16 33.9086 33.9086 16 56 16H184.453C196.248 16 207.509 21.2386 215.111 30.3333L243.689 64.6667C251.291 73.7614 262.552 79 274.347 79H456C478.091 79 496 96.9086 496 119V130H16V56Z" fill="${stripColor}" />
            <path d="M16 95C16 83.9543 24.9543 75 36 75H476C487.046 75 496 83.9543 496 95V360C496 371.046 487.046 380 476 380H36C24.9543 380 16 371.046 16 360V95Z" fill="${bodyColor}" />
        </svg>
    `;
}

function courseTileHTML(course) {
    // No colour set: transparent glass folder. Colour set: solid folder.
    const iconHTML = course.color
        ? folderSVG(course.color, getDarkerShade(course.color))
        : '<div class="folder-glass" aria-hidden="true"></div>';

    return `
        <div class="mac-folder" data-course-id="${escapeHTML(course.id)}">
            <div class="mac-icon-box">${iconHTML}</div>
            <div class="mac-label-row">
                <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHTML(course.name)}</span>
            </div>
        </div>
    `;
}

function renderTaskCourseOptions() {
    const current = taskCourseSelect.value;
    taskCourseSelect.innerHTML = `<option value="">Select a course</option>` +
        myCourses.map(c => `<option value="${escapeHTML(c.id)}">${escapeHTML(c.name)}</option>`).join('');
    taskCourseSelect.value = current;
}

function renderCourses() {
    const query = courseSearch.value.trim().toLowerCase();
    const visible = myCourses.filter(c => c.name.includes(query));

    folderGrid.innerHTML = visible.map(courseTileHTML).join('') + `
        <div class="mac-folder" id="add-course-btn">
            <div class="mac-icon-box dashed-box">+</div>
            <div class="mac-label-row"><span style="color:var(--text-muted);">new course</span></div>
        </div>
    `;

    renderTaskCourseOptions();
    Store.write(KEYS.courses, myCourses);
}

courseSearch.addEventListener('input', renderCourses);

// Tile taps: the "+" tile opens the New Course sheet
folderGrid.addEventListener('click', (e) => {
    if (e.target.closest('#add-course-btn')) openCourseModal('create');
});

// Right-click opens the course menu
folderGrid.addEventListener('contextmenu', (e) => {
    const tile = e.target.closest('.mac-folder[data-course-id]');
    if (!tile) return;
    e.preventDefault();
    showCourseMenu(tile.dataset.courseId, e.pageX, e.pageY);
});

attachLongPress(folderGrid, '.mac-folder[data-course-id]', (tile, x, y) => {
    showCourseMenu(tile.dataset.courseId, x, y);
});

// Course context menu actions
document.getElementById('ctx-rename').addEventListener('click', () => {
    hideMenus();
    openCourseModal('rename', activeCourseId);
});

document.getElementById('ctx-color').addEventListener('click', () => {
    const course = courseById(activeCourseId);
    hideMenus();
    if (!course) return;
    colorPicker.value = course.color || DEFAULT_COLOR;
    colorPicker.dataset.courseId = course.id;
    colorPicker.click();
});

colorPicker.addEventListener('change', () => {
    const course = courseById(colorPicker.dataset.courseId);
    if (!course) return;
    course.color = colorPicker.value;
    renderCourses();
});

document.getElementById('ctx-color-reset').addEventListener('click', () => {
    const course = courseById(activeCourseId);
    hideMenus();
    if (!course) return;
    course.color = null;
    renderCourses();
});

document.getElementById('ctx-delete').addEventListener('click', () => {
    const course = courseById(activeCourseId);
    hideMenus();
    if (!course) return;
    if (!confirm(`Delete "${course.name}"? Its to-dos will move to General.`)) return;

    myCourses = myCourses.filter(c => c.id !== course.id);
    myTasks.forEach(t => {
        if (t.labelType === 'course' && t.courseId === course.id) t.courseId = null;
    });

    renderCourses();
    renderTasks();
});

// ==========================================
// 11. COURSE MODAL (CREATE & RENAME)
// ==========================================
function resetCourseForm() {
    courseTitleInput.value = '';
    courseModalMode = 'create';
    renamingCourseId = null;
    courseModalTitle.textContent = 'New Course';
    createCourseBtn.textContent = 'Create';
}

const courseModalCtrl = makeFormModal(newCourseModal, () => courseTitleInput.value, resetCourseForm);

function openCourseModal(mode, courseId = null) {
    courseModalCtrl.open(() => {
        courseModalMode = mode;
        renamingCourseId = courseId ? String(courseId) : null;

        if (mode === 'rename') {
            const course = courseById(renamingCourseId);
            courseTitleInput.value = course ? course.name : '';
            courseModalTitle.textContent = 'Rename Course';
            createCourseBtn.textContent = 'Save';
        }
    });
}

function saveCourse() {
    const name = courseTitleInput.value.trim().toLowerCase();
    if (!name) return;

    const duplicate = myCourses.some(c => c.name === name && c.id !== renamingCourseId);
    if (duplicate) {
        alert(`A course called "${name}" already exists.`);
        return;
    }

    if (courseModalMode === 'rename') {
        const course = courseById(renamingCourseId);
        if (course) course.name = name;
    } else {
        myCourses.push({ id: newId(), name, color: null });
    }

    renderCourses();
    renderTasks(); // task labels update from the course name
    courseModalCtrl.close(true);
}

createCourseBtn.addEventListener('click', saveCourse);
closeCourseModalBtn.addEventListener('click', () => courseModalCtrl.close());

// ==========================================
// 12. SCHEDULE — RENDERING
// ==========================================
function formatTime(timeStr) {
    if (!timeStr) return '';
    const [hourString, minute] = timeStr.split(':');
    const hour = +hourString;
    const ampm = hour >= 12 ? 'PM' : 'AM';
    const formattedHour = hour % 12 || 12;
    return `${formattedHour}:${minute} ${ampm}`;
}

function renderSchedules() {
    let html = '';

    SCHEDULE_DAYS.forEach(day => {
        const daySchedules = mySchedules
            .filter(s => s.day === day)
            .sort((a, b) => a.start.localeCompare(b.start));

        const cardsHtml = daySchedules.map(sched => {
            const overlaps = daySchedules.some(other =>
                other !== sched && sched.start < other.end && other.start < sched.end
            );

            return `
                <div class="sched-card" data-sched-id="${escapeHTML(sched.id)}">
                    <div class="sched-title">${escapeHTML(sched.title)}</div>
                    <div class="sched-time">${formatTime(sched.start)} - ${formatTime(sched.end)}</div>
                    ${sched.room ? `<div class="sched-room">📍 ${escapeHTML(sched.room)}</div>` : ''}
                    ${overlaps ? `<div class="sched-room" style="color: var(--yellow-accent);">⚠ overlaps another class</div>` : ''}
                </div>
            `;
        }).join('');

        html += `
            <div class="day-column">
                <div class="day-header-text">${day}</div>
                ${cardsHtml}
                <button class="add-sched-btn" data-add-day="${day}" aria-label="Add class on ${day}">+</button>
            </div>
        `;
    });

    schedGrid.innerHTML = html;
    Store.write(KEYS.schedules, mySchedules);
}

// Tap a card to edit, tap "+" to add
schedGrid.addEventListener('click', (e) => {
    const card = e.target.closest('.sched-card');
    if (card) {
        const sched = findSched(card.dataset.schedId);
        if (sched) openSchedModal(sched.day, sched.id);
        return;
    }

    const addBtn = e.target.closest('[data-add-day]');
    if (addBtn) openSchedModal(addBtn.dataset.addDay);
});

// ==========================================
// 13. SCHEDULE MODAL
// ==========================================
function isSchedValid() {
    return schedTitleInput.value.trim() !== '' &&
        schedStartInput.value !== '' &&
        schedEndInput.value !== '' &&
        schedEndInput.value > schedStartInput.value;
}

function checkSchedValid() {
    saveSchedBtn.classList.toggle('ready', isSchedValid());
}

function readSchedForm() {
    return [schedTitleInput.value, schedRoomInput.value, schedStartInput.value, schedEndInput.value];
}

function resetSchedForm() {
    schedTitleInput.value = '';
    schedRoomInput.value = '';
    schedStartInput.value = '';
    schedEndInput.value = '';
    editingSchedId = null;
    checkSchedValid();
}

const schedCtrl = makeFormModal(schedModal, readSchedForm, resetSchedForm);

function openSchedModal(day, schedId = null) {
    schedCtrl.open(() => {
        activeSchedDay = day;
        editingSchedId = schedId ? String(schedId) : null;

        if (editingSchedId) {
            const sched = findSched(editingSchedId);
            if (sched) {
                schedTitleInput.value = sched.title;
                schedRoomInput.value = sched.room || '';
                schedStartInput.value = sched.start;
                schedEndInput.value = sched.end;
            }
            schedModalTitle.textContent = 'Edit Schedule';
        } else {
            schedModalTitle.textContent = 'New Schedule';
        }

        deleteSchedBtn.style.display = editingSchedId ? 'block' : 'none';
        checkSchedValid();
    });
}

[schedTitleInput, schedStartInput, schedEndInput].forEach(el => {
    el.addEventListener('input', checkSchedValid);
});

closeSchedModalBtn.addEventListener('click', () => schedCtrl.close());

saveSchedBtn.addEventListener('click', () => {
    if (!isSchedValid()) return;

    const fields = {
        day: activeSchedDay,
        title: schedTitleInput.value.trim(),
        room: schedRoomInput.value.trim(),
        start: schedStartInput.value,
        end: schedEndInput.value
    };

    if (editingSchedId) {
        const sched = findSched(editingSchedId);
        if (sched) Object.assign(sched, fields);
    } else {
        mySchedules.push({ id: newId(), ...fields });
    }

    renderSchedules();
    schedCtrl.close(true);
});

deleteSchedBtn.addEventListener('click', () => {
    if (!editingSchedId) return;
    if (!confirm('Delete this schedule?')) return;

    mySchedules = mySchedules.filter(s => s.id !== editingSchedId);
    renderSchedules();
    schedCtrl.close(true);
});

// ==========================================
// 14. CALENDAR
// ==========================================
// Small coloured dots for each task deadline on a day (max 3 shown)
function deadlineDotsHTML(tasks = []) {
    if (tasks.length === 0) return '';

    const dots = tasks.slice(0, 3).map(t => {
        const color = t.completed
            ? 'var(--text-muted)'
            : (isMissed(t) ? 'var(--red-accent)' : 'var(--blue-accent)');
        return `<span style="width:5px;height:5px;border-radius:50%;background:${color};display:block;"></span>`;
    }).join('');

    return `<div style="display:flex;gap:3px;justify-content:center;">${dots}</div>`;
}

function renderCalendar() {
    const today = new Date();
    const year = today.getFullYear();
    const month = today.getMonth();
    const todayDate = today.getDate();

    calendarMonthHeader.textContent = MONTH_NAMES[month];
    calendarYearHeader.textContent = year;

    // Monday-first, to match the class schedule
    calendarWeekdays.innerHTML = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
        .map(d => `<span>${d}</span>`).join('');

    const offset = (new Date(year, month, 1).getDay() + 6) % 7;
    const daysInMonth = new Date(year, month + 1, 0).getDate();

    const tasksByDate = {};
    myTasks.forEach(t => {
        if (!t.deadline) return;
        (tasksByDate[t.deadline] = tasksByDate[t.deadline] || []).push(t);
    });

    let html = '';
    for (let i = 0; i < offset; i++) {
        html += `<div class="calendar-day-cell empty"></div>`;
    }

    for (let day = 1; day <= daysInMonth; day++) {
        const key = toDateKey(new Date(year, month, day));
        const isToday = day === todayDate ? 'today' : '';
        html += `
            <div class="calendar-day-cell ${isToday}">
                <div class="date-number">${day}</div>
                <div class="day-events">${deadlineDotsHTML(tasksByDate[key])}</div>
            </div>
        `;
    }

    calendarDays.innerHTML = html;
}

// ==========================================
// 15. APPEARANCE (GLASS & BACKGROUND)
// ==========================================

// --- Glass toggle ---
// Default is on. If the system has "Reduce Transparency" enabled, the app
// starts with glass off. The user's choice is remembered after that.
function loadGlassPref() {
    const saved = Store.read(KEYS.glass, null);
    if (typeof saved === 'boolean') return saved;
    const prefersReduced = window.matchMedia &&
        window.matchMedia('(prefers-reduced-transparency: reduce)').matches;
    return !prefersReduced;
}

function applyGlass(on) {
    document.body.classList.toggle('glass-on', on);
    glassToggle.setAttribute('aria-checked', String(on));
}

glassToggle.addEventListener('click', () => {
    const next = !document.body.classList.contains('glass-on');
    applyGlass(next);
    Store.write(KEYS.glass, next);
});

// --- Background storage (IndexedDB: too big for localStorage) ---
// Kept separate from Store so the image never ends up in localStorage.
function openDB() {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(DB_STORE);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

async function dbRun(mode, operation) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, mode);
        const req = operation(tx.objectStore(DB_STORE));
        tx.oncomplete = () => {
            db.close();
            resolve(req ? req.result : undefined);
        };
        tx.onerror = () => {
            db.close();
            reject(tx.error);
        };
        tx.onabort = () => {
            db.close();
            reject(tx.error || new Error('Transaction aborted'));
        };
    });
}

const Backgrounds = {
    async load() {
        try {
            return (await dbRun('readonly', s => s.get(BG_KEY))) || null;
        } catch (err) {
            console.error('Could not load background:', err);
            return null;
        }
    },
    save(blob) {
        return dbRun('readwrite', s => s.put(blob, BG_KEY));
    },
    clear() {
        return dbRun('readwrite', s => s.delete(BG_KEY));
    }
};

// --- Image processing ---
function loadImageFromFile(file) {
    return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => {
            URL.revokeObjectURL(url);
            resolve(img);
        };
        img.onerror = () => {
            URL.revokeObjectURL(url);
            reject(new Error('Could not read that image'));
        };
        img.src = url;
    });
}

// Fallback blur for browsers without canvas filters: shrink, then stretch back
// up with smoothing. Looks similar to a soft blur at this scale.
function blurByDownscale(ctx, img, w, h) {
    const factor = 12;
    const tiny = document.createElement('canvas');
    tiny.width = Math.max(1, Math.round(w / factor));
    tiny.height = Math.max(1, Math.round(h / factor));

    const tinyCtx = tiny.getContext('2d');
    tinyCtx.imageSmoothingQuality = 'high';
    tinyCtx.drawImage(img, 0, 0, tiny.width, tiny.height);

    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(tiny, 0, 0, w, h);
}

// Resize, blur once, tint lightly, and encode as JPEG for storage
async function makeBlurredBackground(file) {
    const img = await loadImageFromFile(file);

    const scale = Math.min(1, BG_MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * scale);
    const h = Math.round(img.naturalHeight * scale);

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';

    if ('filter' in ctx) {
        // Draw slightly oversized so the blur doesn't fade the edges to transparent
        ctx.filter = `blur(${BG_BLUR_PX}px)`;
        const bleed = BG_BLUR_PX * 2;
        ctx.drawImage(img, -bleed, -bleed, w + bleed * 2, h + bleed * 2);
        ctx.filter = 'none';
    } else {
        blurByDownscale(ctx, img, w, h);
    }

    ctx.fillStyle = BG_TINT;
    ctx.fillRect(0, 0, w, h);

    return new Promise((resolve, reject) => {
        canvas.toBlob(
            blob => blob ? resolve(blob) : reject(new Error('Could not encode image')),
            'image/jpeg',
            BG_QUALITY
        );
    });
}

// --- Applying the background ---
function applyBackgroundBlob(blob) {
    if (currentBgUrl) {
        URL.revokeObjectURL(currentBgUrl);
        currentBgUrl = null;
    }

    if (!blob) {
        bgLayer.style.backgroundImage = '';
        bgLayer.classList.remove('has-custom');
        return;
    }

    currentBgUrl = URL.createObjectURL(blob);
    bgLayer.style.backgroundImage = `url("${currentBgUrl}")`;
    bgLayer.classList.add('has-custom');
}

function setBackgroundBusy(busy) {
    chooseBgBtn.disabled = busy;
    resetBgBtn.disabled = busy;
    chooseBgBtn.textContent = busy ? 'Saving…' : 'Choose';
}

chooseBgBtn.addEventListener('click', () => backgroundPicker.click());

backgroundPicker.addEventListener('change', async () => {
    const file = backgroundPicker.files[0];
    backgroundPicker.value = ''; // lets the same photo be picked again later
    if (!file) return;

    if (!file.type.startsWith('image/')) {
        alert('Please choose an image file.');
        return;
    }

    setBackgroundBusy(true);
    try {
        const blob = await makeBlurredBackground(file);
        await Backgrounds.save(blob);
        applyBackgroundBlob(blob);
    } catch (err) {
        console.error(err);
        alert('Could not set that background. Try another photo.');
    } finally {
        setBackgroundBusy(false);
    }
});

resetBgBtn.addEventListener('click', async () => {
    if (!confirm('Go back to the default background?')) return;
    try {
        await Backgrounds.clear();
        applyBackgroundBlob(null);
    } catch (err) {
        console.error(err);
        alert('Could not reset the background. Please try again.');
    }
});

// ==========================================
// 16. HEADER TEXT (DATES & GREETING)
// ==========================================
function setHeaderDates() {
    const now = new Date();
    const weekday = WEEKDAY_NAMES[now.getDay()];
    homeDate.textContent = `${weekday}, ${now.getDate()} ${MONTH_NAMES[now.getMonth()]}`;
    scheduleDate.textContent = `${weekday}, ${MONTH_NAMES[now.getMonth()]} ${now.getDate()}`;
}

function setDynamicGreeting() {
    if (!timeGreeting) return;
    const hour = new Date().getHours();
    if (hour < 12) timeGreeting.innerText = 'good morning';
    else if (hour < 18) timeGreeting.innerText = 'good afternoon';
    else timeGreeting.innerText = 'good evening';
}

// Refresh date-dependent views when the app comes back into focus
// (e.g. after midnight, so "Missed" updates)
document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    setHeaderDates();
    setDynamicGreeting();
    renderTasks();
});

// ==========================================
// 17. TAB NAVIGATION
// ==========================================
const navButtons = document.querySelectorAll('.bottom-nav button');
const tabs = document.querySelectorAll('.tab-content');

navButtons.forEach(button => {
    button.addEventListener('click', () => {
        navButtons.forEach(btn => btn.classList.remove('active'));
        tabs.forEach(tab => tab.classList.remove('active'));

        button.classList.add('active');
        document.getElementById(button.getAttribute('data-target')).classList.add('active');
    });
});

// ==========================================
// 18. INITIAL RENDER
// ==========================================
applyGlass(loadGlassPref());
Backgrounds.load().then(blob => applyBackgroundBlob(blob));

setHeaderDates();
setDynamicGreeting();
setFilterLabel(currentFilter);
renderCourses();
renderTasks();
renderSchedules();
renderCalendar();