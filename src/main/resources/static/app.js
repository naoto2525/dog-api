'use strict';

// ====================================================================
// 設定
// ====================================================================
const AUTH_URL = '/api/auth';   // AuthController   : POST /login, POST /register
const DOGS_URL = '/api/dogs';   // DogController    : GET / POST / GET {id} / PUT {id} / DELETE {id}
const SESSION_KEY = 'kimatu-kadai.session';

// サーバーが返す英語メッセージを画面用の日本語に置き換える
const MESSAGE_MAP = {
    'Invalid username or password': 'ユーザー名またはパスワードが違います。',
    'username already exists': 'このユーザー名はすでに使われています。',
    'username is empty': 'ユーザー名を入力してください。',
    'password is empty': 'パスワードを入力してください。',
    'Title is empty': 'タイトルを入力してください。',
    'Content is empty': '内容を入力してください。',
};

// ====================================================================
// 状態
// ====================================================================
const state = {
    token: null,
    username: null,
    expiresAt: null,       // トークンの有効期限 (ミリ秒)
    expiryTimer: null,
    editingId: null,       // 編集中のID (新規作成時は null)
    lookupId: null,        // ID検索で表示中のID
    dogs: new Map(),       // id -> dog (編集ボタン用)
};

const $ = (id) => document.getElementById(id);

// ====================================================================
// API 通信
// ====================================================================
class ApiError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

async function readErrorMessage(response) {
    const text = await response.text();
    if (!text) return '';
    try {
        const json = JSON.parse(text);
        return json.message || json.error || text;
    } catch {
        return text;   // 400 などはプレーンテキストで返ってくる
    }
}

/**
 * fetch の共通処理。成功時はJSON(または null)を返し、失敗時は ApiError を投げる。
 * auth: true のときは Authorization ヘッダーを付ける。
 */
async function request(url, { method = 'GET', body, auth = true } = {}) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (auth) headers['Authorization'] = `Bearer ${state.token}`;

    let response;
    try {
        response = await fetch(url, {
            method,
            headers,
            body: body !== undefined ? JSON.stringify(body) : undefined,
        });
    } catch {
        throw new ApiError(0, 'サーバーに接続できません。アプリが起動しているか確認してください。');
    }

    if (response.ok) {
        if (response.status === 204) return null;
        const text = await response.text();
        return text ? JSON.parse(text) : null;
    }

    // ログイン済みなのに 401 / 403 → トークン切れ・不正とみなしてログアウト
    if (auth && (response.status === 401 || response.status === 403)) {
        endSession('ログインの有効期限が切れました。もう一度ログインしてください。', 'error');
        throw new ApiError(response.status, '');
    }

    const raw = await readErrorMessage(response);
    if (raw) throw new ApiError(response.status, MESSAGE_MAP[raw] || raw);
    if (response.status === 404) throw new ApiError(404, '指定したIDのデータが見つかりません。');
    if (response.status === 403) {
        throw new ApiError(403, 'アクセスが拒否されました (403)。サーバーのセキュリティ設定を確認してください。');
    }
    throw new ApiError(response.status, `エラーが発生しました (HTTP ${response.status})。`);
}

// ====================================================================
// メッセージ表示
// ====================================================================
function showMessage(type, text) {
    const box = $('message');
    if (!text) {
        box.hidden = true;
        box.textContent = '';
        return;
    }
    box.dataset.type = type;
    box.textContent = text;
    box.hidden = false;
}

function clearMessage() {
    showMessage('info', '');
}

// ====================================================================
// セッション (ログイン状態)
// ====================================================================
function readTokenExpiry(token) {
    try {
        let payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
        payload = payload.padEnd(Math.ceil(payload.length / 4) * 4, '=');
        const exp = JSON.parse(atob(payload)).exp;
        return typeof exp === 'number' ? exp * 1000 : null;
    } catch {
        return null;
    }
}

function saveSession() {
    try {
        sessionStorage.setItem(SESSION_KEY, JSON.stringify({ token: state.token, username: state.username }));
    } catch { /* 保存できなくても動作は続ける */ }
}

function removeSession() {
    try {
        sessionStorage.removeItem(SESSION_KEY);
    } catch { /* 何もしない */ }
}

function formatTime(ms) {
    return new Date(ms).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
}

function renderSession() {
    const loggedIn = Boolean(state.token);
    $('auth-view').hidden = loggedIn;
    $('app-view').hidden = !loggedIn;
    $('session').hidden = !loggedIn;

    const label = $('session-label');
    label.textContent = '';
    if (loggedIn) {
        const name = document.createElement('strong');
        name.textContent = state.username || 'ログイン中';
        label.append(name);
        if (state.expiresAt) label.append(` (${formatTime(state.expiresAt)} まで有効)`);
    }
}

function scheduleExpiry() {
    clearTimeout(state.expiryTimer);
    if (!state.expiresAt) return;
    const delay = state.expiresAt - Date.now();
    if (delay <= 0) {
        endSession('ログインの有効期限が切れました。もう一度ログインしてください。', 'error');
        return;
    }
    state.expiryTimer = setTimeout(
        () => endSession('ログインの有効期限が切れました。もう一度ログインしてください。', 'error'),
        Math.min(delay, 2 ** 31 - 1)
    );
}

function startSession(token, username) {
    state.token = token;
    state.username = username;
    state.expiresAt = readTokenExpiry(token);
    saveSession();
    scheduleExpiry();
    renderSession();
    loadDogs();
}

function endSession(text, type = 'info') {
    clearTimeout(state.expiryTimer);
    state.token = null;
    state.username = null;
    state.expiresAt = null;
    removeSession();
    resetEditor();
    clearLookup();
    state.dogs.clear();
    $('entries').textContent = '';
    $('count').textContent = '';
    renderSession();
    showMessage(type, text);
}

function restoreSession() {
    try {
        const saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null');
        if (!saved || !saved.token) return;
        const expiresAt = readTokenExpiry(saved.token);
        if (expiresAt && expiresAt <= Date.now()) {
            removeSession();
            return;
        }
        startSession(saved.token, saved.username);
    } catch {
        removeSession();
    }
}

// ====================================================================
// ログイン / 新規登録
// ====================================================================
function setBusy(form, busy) {
    form.querySelectorAll('button[type="submit"]').forEach((button) => { button.disabled = busy; });
}

async function submitAuth(kind, form) {
    const username = form.elements.username.value.trim();
    const password = form.elements.password.value;

    if (!username || !password) {
        showMessage('error', 'ユーザー名とパスワードを入力してください。');
        return;
    }

    clearMessage();
    setBusy(form, true);
    try {
        const data = await request(`${AUTH_URL}/${kind}`, {
            method: 'POST',
            body: { username, password },
            auth: false,
        });
        if (!data || !data.token) throw new ApiError(0, 'サーバーの応答にトークンが含まれていません。');

        form.reset();
        startSession(data.token, username);
        showMessage('success', kind === 'login' ? 'ログインしました。' : '登録が完了しました。ログイン済みです。');
    } catch (error) {
        showMessage('error', error.message);
    } finally {
        setBusy(form, false);
    }
}

function selectTab(kind) {
    const isLogin = kind === 'login';
    $('tab-login').setAttribute('aria-selected', String(isLogin));
    $('tab-register').setAttribute('aria-selected', String(!isLogin));
    $('login-form').hidden = !isLogin;
    $('register-form').hidden = isLogin;
    clearMessage();
}

// ====================================================================
// 画面の組み立て (ユーザー入力は textContent で入れる → XSS対策)
// ====================================================================
function formatDate(value) {
    if (!value) return '';
    let date;
    if (Array.isArray(value)) {
        const [y, mo, d, h = 0, mi = 0, s = 0] = value;
        date = new Date(y, mo - 1, d, h, mi, s);
    } else {
        date = new Date(value);
    }
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleString('ja-JP', {
        year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    });
}

function createButton(text, className, action, id) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.textContent = text;
    button.dataset.action = action;
    button.dataset.id = String(id);
    return button;
}

function createDogItem(dog) {
    const item = document.createElement('li');
    item.className = 'entry';

    const top = document.createElement('div');
    top.className = 'entry-top';
    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = `ID ${dog.id}`;
    const title = document.createElement('h3');
    title.textContent = dog.title;
    top.append(tag, title);

    const body = document.createElement('p');
    body.className = 'entry-body';
    body.textContent = dog.content;

    const foot = document.createElement('div');
    foot.className = 'entry-foot';
    const time = document.createElement('time');
    time.textContent = formatDate(dog.createdAt);
    const actions = document.createElement('div');
    actions.className = 'entry-actions';
    actions.append(
        createButton('編集', 'btn btn-quiet btn-small', 'edit', dog.id),
        createButton('削除', 'btn btn-danger btn-small', 'delete', dog.id)
    );
    foot.append(time, actions);

    item.append(top, body, foot);
    return item;
}

function renderDogs(dogs) {
    const list = $('entries');
    list.textContent = '';
    state.dogs.clear();

    $('count').textContent = `${dogs.length} 件`;

    if (dogs.length === 0) {
        const empty = document.createElement('li');
        empty.className = 'empty';
        empty.textContent = 'まだ何も書かれていません。左のフォームから最初の1件を保存しましょう。';
        list.append(empty);
        return;
    }

    dogs.forEach((dog) => {
        state.dogs.set(dog.id, dog);
        list.append(createDogItem(dog));
    });
}

// ====================================================================
// 一覧の取得 (GET /api/dogs)
// ====================================================================
async function loadDogs() {
    try {
        const dogs = await request(DOGS_URL);
        renderDogs(Array.isArray(dogs) ? dogs : []);
    } catch (error) {
        if (error.message) showMessage('error', `一覧を取得できませんでした: ${error.message}`);
    }
}

// ====================================================================
// ID検索 (GET /api/dogs/{id})
// ====================================================================
function clearLookup() {
    state.lookupId = null;
    const box = $('lookup-result');
    box.hidden = true;
    box.textContent = '';
}

async function lookupDog(id, { silent = false } = {}) {
    try {
        const dog = await request(`${DOGS_URL}/${id}`);
        state.lookupId = dog.id;
        state.dogs.set(dog.id, dog);

        const box = $('lookup-result');
        box.textContent = '';

        const head = document.createElement('div');
        head.className = 'result-title';
        const label = document.createElement('span');
        label.textContent = '検索結果';
        const close = createButton('閉じる', 'btn btn-quiet btn-small', 'close-lookup', dog.id);
        head.append(label, close);

        const list = document.createElement('ul');
        list.className = 'entries';
        list.append(createDogItem(dog));

        box.append(head, list);
        box.hidden = false;
    } catch (error) {
        clearLookup();
        if (!silent && error.message) showMessage('error', error.message);
    }
}

// ====================================================================
// 作成 (POST) / 更新 (PUT)
// ====================================================================
function resetEditor() {
    state.editingId = null;
    $('dog-form').reset();
    $('editor-title').textContent = '新しく書く';
    $('dog-submit').textContent = '保存する';
    $('dog-cancel').hidden = true;
    $('editor').classList.remove('is-editing');
}

function startEditing(id) {
    const dog = state.dogs.get(id);
    if (!dog) return;

    state.editingId = id;
    $('dog-title').value = dog.title;
    $('dog-content').value = dog.content;
    $('editor-title').textContent = `ID ${id} を編集`;
    $('dog-submit').textContent = '変更を保存する';
    $('dog-cancel').hidden = false;
    $('editor').classList.add('is-editing');
    clearMessage();

    $('editor').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    $('dog-title').focus();
}

async function refreshAfterChange() {
    await loadDogs();
    if (state.lookupId !== null) await lookupDog(state.lookupId, { silent: true });
}

async function submitDog(form) {
    const title = $('dog-title').value.trim();
    const content = $('dog-content').value.trim();

    if (!title || !content) {
        showMessage('error', 'タイトルと内容の両方を入力してください。');
        return;
    }

    clearMessage();
    setBusy(form, true);
    try {
        if (state.editingId !== null) {
            const id = state.editingId;
            await request(`${DOGS_URL}/${id}`, { method: 'PUT', body: { title, content } });
            showMessage('success', `ID ${id} を更新しました。`);
        } else {
            await request(DOGS_URL, { method: 'POST', body: { title, content } });
            showMessage('success', '保存しました。');
        }
        resetEditor();
        await refreshAfterChange();
    } catch (error) {
        if (error.message) showMessage('error', error.message);
    } finally {
        setBusy(form, false);
    }
}

// ====================================================================
// 削除 (DELETE)
// ====================================================================
async function deleteDog(id) {
    const dog = state.dogs.get(id);
    const name = dog ? `「${dog.title}」(ID ${id})` : `ID ${id}`;
    if (!confirm(`${name} を削除しますか？この操作は取り消せません。`)) return;

    clearMessage();
    try {
        await request(`${DOGS_URL}/${id}`, { method: 'DELETE' });
        showMessage('success', `ID ${id} を削除しました。`);
        if (state.editingId === id) resetEditor();
        if (state.lookupId === id) clearLookup();
        await refreshAfterChange();
    } catch (error) {
        if (error.message) showMessage('error', error.message);
    }
}

// ====================================================================
// イベント登録
// ====================================================================
function bindEvents() {
    $('tab-login').addEventListener('click', () => selectTab('login'));
    $('tab-register').addEventListener('click', () => selectTab('register'));

    $('login-form').addEventListener('submit', (event) => {
        event.preventDefault();
        submitAuth('login', event.currentTarget);
    });
    $('register-form').addEventListener('submit', (event) => {
        event.preventDefault();
        submitAuth('register', event.currentTarget);
    });

    $('logout-button').addEventListener('click', () => endSession('ログアウトしました。', 'info'));

    $('dog-form').addEventListener('submit', (event) => {
        event.preventDefault();
        submitDog(event.currentTarget);
    });
    $('dog-cancel').addEventListener('click', () => {
        resetEditor();
        clearMessage();
    });

    $('reload-button').addEventListener('click', () => {
        clearMessage();
        loadDogs();
    });

    $('lookup-form').addEventListener('submit', (event) => {
        event.preventDefault();
        const id = $('lookup-id').value.trim();
        if (!id) {
            showMessage('error', '検索するIDを入力してください。');
            return;
        }
        clearMessage();
        lookupDog(id);
    });

    // 一覧・検索結果の「編集」「削除」「閉じる」ボタンをまとめて処理 (イベント委譲)
    $('app-view').addEventListener('click', (event) => {
        const button = event.target.closest('button[data-action]');
        if (!button) return;
        const id = Number(button.dataset.id);

        switch (button.dataset.action) {
            case 'edit': startEditing(id); break;
            case 'delete': deleteDog(id); break;
            case 'close-lookup': clearLookup(); break;
        }
    });
}

// ====================================================================
// 起動
// ====================================================================
bindEvents();
renderSession();
restoreSession();
