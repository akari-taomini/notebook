import { makePaper } from './paper.js';
import { parseBackup, importBook, serialize, newId } from './storage.js';
import { mountTheaters } from './theater.js';

const art = name => new URL(`./assets/${name}.png`, import.meta.url).href;
const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
};
const button = (text, action) => {
    const node = el('button', '', text);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
};

export async function createNotebook(store, options = {}) {
    let { notes, papers } = await store.read();
    let draftPaper;
    let selected;
    let current = null;
    let dirty = false;
    let busy = false;
    let opener;
    const dialog = el('dialog', 'tn-dialog');
    dialog.setAttribute('aria-label', '拾光手札');
    const header = el('header', 'tn-header');
    header.append(el('strong', '', '拾光手札'), el('span', '', '把喜欢的片段，好好收起来。'));
    const close = button('关闭 ×', () => { if (canLeave()) dialog.close(); });
    const catalogue = button('目录', () => toggleList(!layout.classList.contains('tn-browse')));
    catalogue.className = 'tn-catalogue';
    catalogue.setAttribute('aria-expanded', 'false');
    header.append(catalogue, button('＋ 新笔记', () => newNote()), close);
    close.autofocus = true;
    const layout = el('div', 'tn-layout');
    const sidebar = el('aside', 'tn-sidebar');
    sidebar.style.backgroundImage = `url("${art('catalogue')}")`;
    const search = el('input');
    search.placeholder = '搜索标题、正文或来源';
    search.setAttribute('aria-label', '搜索笔记');
    search.type = 'search';
    const list = el('nav', 'tn-list');
    list.setAttribute('aria-label', '笔记目录');
    sidebar.append(el('h2', '', '收藏目录'), search, list);
    const stage = el('main', 'tn-stage');
    const cover = el('div', 'tn-cover');
    const coverImg = el('img');
    coverImg.src = art('book');
    coverImg.alt = '收藏笔记本封面';
    coverImg.addEventListener('error', () => { coverImg.hidden = true; });
    cover.append(coverImg, el('h2', '', '值得再读一遍'), el('p', '', '从酒馆收藏一段正文，或在这里写下新的笔记。'), button('写一篇笔记', () => newNote()));
    const editor = el('section', 'tn-editor');
    editor.hidden = true;
    const sheet = el('div', 'tn-sheet');
    const title = el('input', 'tn-title');
    title.maxLength = 160;
    title.placeholder = '给这段正文起个名字';
    title.setAttribute('aria-label', '笔记标题');
    const source = el('p', 'tn-source');
    const paper = button('纸张', openPapers);
    paper.title = '选择或上传笔记纸';
    const picker = el('section', 'tn-picker');
    picker.hidden = true;
    const upload = el('input');
    upload.type = 'file';
    upload.accept = 'image/jpeg,image/png,image/webp';
    upload.hidden = true;
    const gallery = el('div', 'tn-gallery');
    const back = button('返回笔记', closePapers);
    const pickerBar = el('div', 'tn-picker-bar');
    pickerBar.append(el('strong', '', '笔记纸'), button('＋ 上传图片', () => upload.click()), back, upload);
    picker.append(pickerBar, gallery);
    const body = el('textarea', 'tn-body');
    body.placeholder = '留住值得重读的片段……';
    body.setAttribute('aria-label', '笔记正文');
    const reading = el('div', 'tn-body tn-reading mes_text');
    reading.tabIndex = 0;
    reading.setAttribute('aria-label', '正文阅读');
    let readingMode = true;
    const modeButton = button('编辑原文', () => setMode(!readingMode));
    const actions = el('div', 'tn-actions');
    const saveButton = button('保存笔记', save);
    const previous = button('‹', () => move(-1));
    const next = button('›', () => move(1));
    for (const [node, label] of [[previous, '上一篇'], [next, '下一篇']]) {
        node.title = label;
        node.setAttribute('aria-label', label);
        node.className = 'tn-arrow';
    }
    saveButton.className = 'tn-save';
    actions.append(previous, next, paper, modeButton, saveButton, button('删除', remove));
    sheet.append(title, source, body, reading);
    const page = el('div', 'tn-page');
    page.append(sheet);
    editor.append(page, actions);
    stage.append(cover, editor);
    layout.append(sidebar, stage);
    const footer = el('footer', 'tn-footer');
    const status = el('span', 'tn-status', store.message);
    status.setAttribute('role', 'status');
    const file = el('input');
    file.type = 'file';
    file.accept = '.json,application/json';
    file.hidden = true;
    const syncButton = button('同步', refresh);
    syncButton.hidden = store.localOnly;
    const tools = el('div', 'tn-tools');
    tools.append(syncButton, button('导出备份', exportNotes), button('导入备份', () => file.click()), file);
    footer.append(tools, status);
    dialog.append(header, layout, picker, footer);
    document.body.append(dialog);

    function toggleList(open) {
        layout.classList.toggle('tn-browse', open);
        catalogue.setAttribute('aria-expanded', String(open));
        catalogue.textContent = open ? '返回' : '目录';
    }

    function fitViewport() {
        if (!dialog.open) return;
        const view = window.visualViewport;
        const height = view?.height || innerHeight;
        dialog.style.setProperty('--tn-height', height + 'px');
        dialog.style.setProperty('--tn-top', (view?.offsetTop || 0) + 'px');
        dialog.classList.toggle('tn-short', height < 500);
    }
    window.addEventListener('resize', fitViewport);
    window.visualViewport?.addEventListener('resize', fitViewport);
    window.visualViewport?.addEventListener('scroll', fitViewport);

    function canLeave() {
        if (busy) return false;
        return !dirty || confirm('当前修改还没有保存，确定放弃这些修改吗？');
    }
    function show() {
        if (dialog.open) return;
        opener = document.activeElement;
        dialog.showModal();
        fitViewport();
        if (store.localOnly && current && readingMode) renderReading();
        if (!current) toggleList(notes.length > 0);
    }
    async function refresh() {
        if (busy || dirty || !picker.hidden) {
            if (dirty) status.textContent = '请先保存当前笔记再同步。';
            return;
        }
        const id = current?.id;
        if (await commit({ notes, papers })) {
            const latest = notes.find(n => n.id === id);
            if (latest) edit(latest);
            else { showCover(); toggleList(notes.length > 0); }
        } else if (current && readingMode) renderReading();
    }

    function renderReading() {
        reading.replaceChildren();
        try {
            const html = options.render?.(body.value, current);
            if (typeof html === 'string') {
                // Only the injected host formatter may return HTML. Stored/imported
                // note bodies are never assigned directly to innerHTML.
                reading.innerHTML = html;
                mountTheaters(reading);
                reading.classList.remove('tn-plain');
            } else {
                reading.textContent = body.value;
                reading.classList.add('tn-plain');
            }
        } catch (error) {
            reading.textContent = body.value;
            reading.classList.add('tn-plain');
            status.textContent = '酒馆排版暂时不可用，已显示原文。';
            console.error('[tasty-notebook] 正文渲染失败', error);
        }
    }
    function setMode(read) {
        readingMode = read;
        body.hidden = read;
        reading.hidden = !read;
        modeButton.textContent = read ? '编辑原文' : '阅读排版';
        modeButton.setAttribute('aria-pressed', String(!read));
        if (read) renderReading();
        else {
            // Remove regex-produced style elements while editing.
            reading.replaceChildren();
            if (!matchMedia('(pointer: coarse)').matches) body.focus();
        }
    }
    function renderList() {
        list.replaceChildren();
        const query = search.value.trim().toLocaleLowerCase();
        const filtered = notes.filter(n => `${n.title}\n${n.body}\n${n.source}`.toLocaleLowerCase().includes(query));
        if (!filtered.length) list.append(el('p', 'tn-empty', query ? '没有找到这段收藏。' : '目录还是空的，等一段喜欢的文字。'));
        for (const note of filtered) {
            const item = button('', () => { if (canLeave()) edit(note); });
            item.className = 'tn-entry';
            item.setAttribute('aria-current', String(current?.id === note.id));
            item.append(el('strong', '', note.title || '未命名笔记'), el('small', '', note.source || '随手记'));
            list.append(item);
        }
    }
    function setPaper(id) {
        selected = id;
        const custom = typeof id === 'string' && (draftPaper?.id === id ? draftPaper : papers.find(p => p.id === id));
        sheet.dataset.paper = custom ? 'custom' : String(id);
        const url = custom ? custom.src : art('page' + id);
        sheet.style.backgroundImage = `url("${url}")`;
    }
    function choosePaper(id) {
        if (selected !== id) {
            dirty = true;
            setPaper(id);
            status.textContent = '保存笔记后会记住这张纸。';
        }
        closePapers();
    }
    function openPapers() {
        if (busy) return;
        gallery.replaceChildren();
        const items = Array.from({ length: 11 }, (_, i) => ({
            id: i + 1, name: '内页 ' + (i + 1), src: art('page' + (i + 1)),
        }));
        items.unshift(...papers);
        if (draftPaper) items.unshift(draftPaper);
        for (const item of items) {
            const card = el('div', 'tn-swatch');
            const pick = button('', () => choosePaper(item.id));
            pick.setAttribute('aria-pressed', String(item.id === selected));
            const img = el('img');
            img.alt = '';
            img.loading = 'lazy';
            img.src = item.src;
            pick.append(img, el('span', '', item.name));
            card.append(pick);
            if (typeof item.id === 'string' && item.id !== selected && !notes.some(n => n.paper === item.id)) {
                card.append(button('移除', async () => {
                    if (busy || !confirm('从纸张库移除这张未使用的纸？')) return;
                    if (item === draftPaper) draftPaper = null;
                    else if (!await commit({ notes, papers: papers.filter(p => p.id !== item.id) })) return;
                    renderList();
                    openPapers();
                }));
            }
            gallery.append(card);
        }
        layout.hidden = header.hidden = tools.hidden = true;
        picker.hidden = false;
        back.focus();
    }
    function closePapers() {
        picker.hidden = true;
        layout.hidden = header.hidden = tools.hidden = false;
        paper.focus({ preventScroll: true });
    }
    upload.addEventListener('change', async () => {
        const image = upload.files[0];
        upload.value = '';
        if (!image || busy) return;
        busy = true;
        picker.inert = true;
        status.textContent = '正在处理图片…';
        try {
            const item = await makePaper(image);
            const existing = papers.find(p => p.src === item.src);
            draftPaper = existing ? null : item;
            choosePaper((existing || item).id);
            status.textContent = '已应用图片，点「保存笔记」保留纸张。';
        } catch (error) {
            status.textContent = error.message;
        } finally {
            busy = false;
            picker.inert = false;
        }
    });

    function showCover() {
        current = draftPaper = null;
        dirty = false;
        reading.replaceChildren();
        editor.hidden = true;
        cover.hidden = false;
        renderList();
    }
    function edit(note) {
        toggleList(false);
        draftPaper = null;
        current = { ...note };
        dirty = false;
        cover.hidden = true;
        editor.hidden = false;
        title.value = note.title;
        body.value = note.body;
        setPaper(note.paper);
        source.textContent = note.source || '随手记';
        setMode(true);
        reading.scrollTop = body.scrollTop = 0;
        renderList();
    }
    function newNote(text = '', origin = '', formatting = undefined) {
        if (!canLeave()) return;
        show();
        edit({ id: newId(), title: text.trim().split('\n')[0].slice(0, 30), body: text, source: origin, formatting, paper: [1, 11, 7][notes.length % 3], created: new Date().toISOString() });
        if (!text) setMode(false);
        dirty = true;
        status.textContent = '新笔记尚未保存，可以先修剪正文。';
        if (!text && !matchMedia('(pointer: coarse)').matches) title.focus();
    }
    async function commit(updated) {
        if (busy) return false;
        busy = true;
        layout.inert = header.inert = tools.inert = picker.inert = true;
        status.textContent = store.localOnly ? '正在保存…' : '正在同步到酒馆…';
        try {
            ({ notes, papers } = await store.write(updated));
            status.textContent = store.message;
            return true;
        } catch (error) {
            console.error('[tasty-notebook]', error);
            status.textContent = '保存失败，修改仍在编辑器中。请检查存储空间和网络。';
            return false;
        } finally {
            busy = false;
            layout.inert = header.inert = tools.inert = picker.inert = false;
        }
    }
    async function save() {
        if (!current || busy || !picker.hidden) return;
        if (!body.value.trim()) { status.textContent = '先写一点正文再保存吧。'; return; }
        const note = { ...current, title: title.value.trim() || '未命名笔记', body: body.value, paper: selected };
        const updated = notes.some(n => n.id === note.id) ? notes.map(n => n.id === note.id ? note : n) : [note, ...notes];
        const images = draftPaper?.id === selected ? [draftPaper, ...papers] : papers;
        if (await commit({ notes: updated, papers: images })) {
            const saved = notes.find(n => n.id === note.id && n.body === note.body && n.title === note.title && n.paper === note.paper);
            if (saved) edit(saved);
            else if (notes.length) {
                edit(notes[0]);
                status.textContent = '其他设备也有修改，请检查目录。' + store.message;
            } else showCover();
        }
    }
    async function remove() {
        if (!current || busy || !confirm('确定删除这篇笔记？原聊天消息不会受影响。')) return;
        if (await commit({ notes: notes.filter(n => n.id !== current.id), papers })) {
            showCover();
            toggleList(notes.length > 0);
        }
    }
    function move(step) {
        if (!canLeave()) return;
        const index = notes.findIndex(n => n.id === current?.id);
        const note = notes[index + step];
        if (note) edit(note);
    }
    function exportNotes() {
        const blob = new Blob([serialize({ notes, papers })], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const link = el('a');
        link.href = url;
        link.download = `拾光手札-${new Date().toISOString().slice(0, 10)}.json`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        status.textContent = dirty ? '已导出已保存的笔记；当前未保存的修改不在备份内。' : '已导出备份。';
    }
    file.addEventListener('change', async () => {
        const upload = file.files[0];
        file.value = '';
        if (!upload || busy) return;
        try {
            if (upload.size > 100 * 1024 * 1024) throw new Error('备份文件不能超过 100 MB。');
            const incoming = parseBackup(await upload.text());
            if (!dialog.open || !canLeave()) return;
            const updated = importBook({ notes, papers }, incoming);
            const count = updated.notes.length - notes.length;
            if (await commit(updated)) {
                showCover();
                toggleList(true);
                status.textContent = `已导入 ${count} 篇。${store.message}`;
            }
        } catch (error) { status.textContent = `导入失败：${error.message}`; }
    });
    search.addEventListener('input', renderList);
    for (const node of [title, body]) node.addEventListener('input', () => { dirty = true; status.textContent = '有修改尚未保存。'; });
    dialog.addEventListener('cancel', event => {
        if (!picker.hidden) {
            event.preventDefault();
            if (!busy) closePapers();
        } else if (!canLeave()) event.preventDefault();
    });
    dialog.addEventListener('close', () => {
        reading.replaceChildren();
        if (dirty) showCover();
        opener?.focus();
    });
    dialog.addEventListener('keydown', event => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); save(); }
    });
    window.addEventListener('beforeunload', event => { if (dirty || busy) { event.preventDefault(); event.returnValue = ''; } });
    renderList();
    if (!store.localOnly) window.addEventListener('online', () => {
        if (dialog.open && !dirty && !busy && picker.hidden) refresh();
    });
    return { open() { show(); if (!store.localOnly) refresh(); }, capture: newNote };
}
