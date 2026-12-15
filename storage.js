const filename = 'tasty-notebook-v2.json';
const emptyBook = () => ({ notes: [], papers: [] });
// Imported and older versions can put the same fields in different orders.
function same(a, b) {
    if (a === b) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const key of keys) if (!same(a[key], b[key])) return false;
    return true;
}
const byId = items => new Map(items.map(item => [item.id, item]));
const validId = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(id);

// randomUUID is unavailable on phones visiting a LAN server over plain HTTP.
export function newId() {
    return crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)),
        n => n.toString(16).padStart(2, '0')).join('');
}

export function serialize(book) {
    return JSON.stringify({ format: 'tasty-notebook', version: 2, notes: book.notes, papers: book.papers });
}

export function parseBackup(text, server = false) {
    const data = JSON.parse(text);
    if (data?.format !== 'tasty-notebook' || ![1, 2].includes(data.version) || !Array.isArray(data.notes)) {
        throw new Error('请选择拾光手札导出的 JSON 备份。');
    }
    if (!server && data.notes.length > 10000) throw new Error('一次最多导入 10000 篇笔记。');
    const papers = data.version === 1 ? [] : data.papers;
    if (!Array.isArray(papers) || papers.some(p => !p) || byId(papers).size !== papers.length) throw new Error('纸张目录无效。');
    const images = papers.map(p => {
        if (!validId(p.id) || !p.id.startsWith('p-') || typeof p.name !== 'string' ||
            typeof p.src !== 'string' || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(p.src)) {
            throw new Error('备份中有无效的笔记纸。');
        }
        return { id: p.id, name: p.name.slice(0, 60), src: p.src };
    });
    const available = byId(images);
    const notes = data.notes.map(note => {
        if (!note || typeof note.body !== 'string' || typeof note.title !== 'string' ||
            (!server && note.body.length > 2000000) || (server && !validId(note.id))) {
            throw new Error('备份中有无效的笔记，未导入任何内容。');
        }
        const paper = note.paper;
        if (data.version === 2 && !available.has(paper) && !(Number.isInteger(paper) && paper >= 1 && paper <= 11)) {
            throw new Error('缺少笔记使用的纸张。');
        }
        return {
            id: server ? note.id : newId(), title: note.title.slice(0, 160), body: note.body,
            source: typeof note.source === 'string' ? note.source : '',
            created: typeof note.created === 'string' ? note.created : new Date().toISOString(),
            paper: data.version === 2 || (Number.isInteger(paper) && paper >= 1 && paper <= 11) ? paper : 1,
            formatting: note.formatting && typeof note.formatting === 'object' ? {
                name: typeof note.formatting.name === 'string' ? note.formatting.name.slice(0, 500) : '',
                isUser: note.formatting.isUser === true, isSystem: note.formatting.isSystem === true,
                isSelection: note.formatting.isSelection === true,
                messageId: Number.isInteger(note.formatting.messageId) ? note.formatting.messageId : -1,
                chatId: typeof note.formatting.chatId === 'string' ? note.formatting.chatId.slice(0, 500) : '',
                sentAt: typeof note.formatting.sentAt === 'string' ? note.formatting.sentAt.slice(0, 100) : '',
                scope: typeof note.formatting.scope === 'string' ? note.formatting.scope.slice(0, 500) : '',
            } : undefined,
        };
    });
    if (byId(notes).size !== notes.length) throw new Error('笔记标识重复。');
    return { notes, papers: images };
}

// Import as copies. Never allow an imported paper id to replace an existing image.
export function importBook(book, incoming) {
    const ids = new Map();
    const papers = [...book.papers];
    for (const item of incoming.papers) {
        let match = papers.find(p => p.src === item.src);
        if (!match) {
            match = { ...item, id: 'p-' + newId() };
            papers.push(match);
        }
        ids.set(item.id, match.id);
    }
    const key = n => JSON.stringify([n.title, n.body, n.source, n.paper]);
    const keys = new Set(book.notes.map(key));
    const added = [];
    for (const n of incoming.notes) {
        const note = { ...n, paper: ids.get(n.paper) ?? n.paper };
        if (!keys.has(key(note))) {
            added.push(note);
            keys.add(key(note));
        }
    }
    return { notes: [...added, ...book.notes], papers };
}

// Apply only local changes since the last successful sync. Never resurrect an
// unchanged note after a remote deletion. Keep both versions on competing edits.
export function mergeBooks(base, local, remote) {
    const before = byId(base.notes);
    const here = byId(local.notes);
    const result = byId(remote.notes);
    const additions = [];
    for (const [id, note] of here) {
        const original = before.get(id);
        const other = result.get(id);
        if (same(note, original) || same(note, other)) continue;
        if (!other) additions.push(note);
        else if (same(other, original)) result.set(id, note);
        else additions.push({ ...note, id: newId(), title: ('副本 · ' + note.title).slice(0, 160) });
    }
    for (const [id, note] of before) {
        if (!here.has(id) && same(result.get(id), note)) result.delete(id);
    }
    const notes = [...additions, ...result.values()];
    const used = new Set(notes.map(n => n.paper));
    const prior = byId(base.papers);
    const left = byId(local.papers);
    const right = byId(remote.papers);
    // Images are immutable. Keep a removed paper if another device still uses it.
    const papers = [...new Map([...right, ...left]).values()].filter(p =>
        used.has(p.id) || !prior.has(p.id) || (left.has(p.id) && right.has(p.id)));
    return { notes, papers };
}

function openCache() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open('tasty-notebook-v1', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('books');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

async function cache(db, scope, value) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction('books', value ? 'readwrite' : 'readonly');
        const books = tx.objectStore('books');
        const request = value ? books.put(value, scope) : books.get(scope);
        tx.oncomplete = () => resolve(request.result);
        tx.onabort = () => reject(tx.error || new Error('保存中止'));
    });
}

async function readServer() {
    const response = await fetch('/user/files/' + filename, {
        cache: 'no-store', signal: AbortSignal.timeout(12000), redirect: 'error',
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error('读取酒馆失败 ' + response.status);
    return parseBackup(await response.text(), true);
}

async function upload(book, headers) {
    const data = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result.split(',')[1]);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(new Blob([serialize(book)]));
    });
    const response = await fetch('/api/files/upload', {
        method: 'POST', headers: headers(), body: JSON.stringify({ name: filename, data }),
        signal: AbortSignal.timeout(30000), redirect: 'error',
    });
    if (!response.ok || (await response.json()).path !== '/user/files/' + filename) {
        throw new Error('写入酒馆失败 ' + response.status);
    }
}

export function createStore(scope, headers) {
    let db;
    let book = emptyBook();
    let base = emptyBook();
    let message = '';
    const localOnly = !headers;

    async function read() {
        try {
            db = await openCache();
            const saved = await cache(db, scope);
            if (saved) {
                // v1 stored a bare array. Its notes are pending additions on first sync.
                book = Array.isArray(saved) ? { notes: saved, papers: [] } : saved.book;
                base = Array.isArray(saved) ? emptyBook() : saved.base ?? book;
                if (!Array.isArray(book?.notes) || !Array.isArray(book?.papers)) {
                    throw new Error('本地笔记数据异常');
                }
            }
        } catch (error) {
            if (localOnly) throw error;
            db = null;
            base = book = emptyBook();
            console.warn('[tasty-notebook] 本地缓存不可用', error);
        }
        message = localOnly ? '预览仅保存在本机。' : '打开手札时同步。';
        return book;
    }

    async function sync(updated = book) {
        let cached = false;
        let currentCache;
        try {
            if (db) {
                // Preserve another tab's pending edits before replacing its cache.
                const saved = await cache(db, scope);
                if (saved?.book) {
                    if (!same(saved.book, book)) updated = mergeBooks(book, updated, saved.book);
                    base = saved.base ?? saved.book;
                }
                if (!same(saved?.book, updated)) {
                    const pending = !localOnly && !same(base, updated);
                    await cache(db, scope, { book: updated, base: pending ? base : undefined });
                }
                cached = true;
                if (same(base, updated)) currentCache = updated;
            }
            if (localOnly) {
                base = book = updated;
                message = '预览仅保存在本机。';
                return book;
            }
        } catch (error) {
            if (localOnly) throw error;
            console.warn('[tasty-notebook] 本地写入失败', error);
        }
        let merged;
        try {
            const remote = await readServer();
            // A restored settings backup can exist without the user/files folder.
            // Confirm absence through the authenticated API before recreating a book.
            if (!remote && (updated.notes.length || updated.papers.length)) {
                const path = '/user/files/' + filename;
                const check = await fetch('/api/files/verify', {
                    method: 'POST', headers: headers(), body: JSON.stringify({ urls: [path] }),
                    signal: AbortSignal.timeout(12000), redirect: 'error',
                });
                if (!check.ok || (await check.json())[path] !== false) throw new Error('无法确认手札文件状态');
            }
            merged = remote ? mergeBooks(base, updated, remote) : updated;
            if (!same(merged, remote ?? emptyBook())) await upload(merged, headers);
        } catch (error) {
            if (!cached) throw error;
            book = updated;
            message = '仅存本机，未同步到酒馆。请重试或导出备份。';
            console.warn('[tasty-notebook] 同步失败', error);
            return book;
        }
        base = book = merged;
        message = '已同步到酒馆。';
        try {
            if (!db) message += '本机缓存不可用。';
            else if (!same(book, currentCache)) await cache(db, scope, { book });
        } catch {
            message += '本机缓存写入失败。';
        }
        return book;
    }

    return {
        read, localOnly,
        get message() { return message; },
        write: updated => navigator.locks
            ? navigator.locks.request('tasty-notebook-' + scope, () => sync(updated))
            : sync(updated),
    };
}
