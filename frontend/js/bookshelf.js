/**
 * bookshelf.js - 书架管理模块
 * 负责书籍列表展示、CRUD、排序搜索、状态切换
 */
import Storage from './storage.js';
import UI from './ui.js';
import Companions from './companions.js';

const Bookshelf = (() => {
  // ── 阅读状态常量 ──
  const BOOK_STATUS = {
    WANT_TO_READ: 'want',
    READING: 'reading',
    FINISHED: 'finished',
    DROPPED: 'dropped',
  };

  /** 文件类型对应封面图标 */
  const FILE_ICONS = {
    pdf: '📕',
    txt: '📄',
    docx: '📘',
    epub: '📖',
    md: '📝',
    html: '🌐',
  };

  let currentStatus = BOOK_STATUS.READING;
  let currentSort = 'recent';
  let currentSearch = '';

  // ── 外部回调引用 ──
  let onOpenBook = null;

  function setOnOpenBook(callback) {
    onOpenBook = callback;
  }

  /** 更新所有状态标签的计数 */
  function updateCounts() {
    const books = Storage.getBooks();
    const countMap = {};
    books.forEach(b => {
      countMap[b.status] = (countMap[b.status] || 0) + 1;
    });

    // status → HTML 元素 ID 映射
    const idMap = {
      [BOOK_STATUS.READING]: 'countReading',
      [BOOK_STATUS.WANT_TO_READ]: 'countWant',
      [BOOK_STATUS.FINISHED]: 'countFinished',
      [BOOK_STATUS.DROPPED]: 'countDropped',
    };
    Object.keys(idMap).forEach(status => {
      const el = document.getElementById(idMap[status]);
      if (el) el.textContent = countMap[status] || 0;
    });
  }

  /** 更新书架导航标签高亮 */
  function updateTabs() {
    document.querySelectorAll('.shelf-tab').forEach(tab => {
      if (!tab.dataset.status) { tab.classList.remove('active'); return; } // 跳过 stats 标签
      const isActive = tab.dataset.status === currentStatus;
      tab.classList.toggle('active', isActive);
    });
  }

  /** 渲染书架 */
  function render() {
    const shelf = document.getElementById('bookshelf');
    const reader = document.getElementById('pdfReader');
    const empty = document.getElementById('emptyState');
    if (!shelf) return;

    // 隐藏阅读器和空状态
    if (reader) reader.style.display = 'none';
    if (empty) empty.style.display = 'none';
    shelf.style.display = 'grid';

    // 获取并过滤书籍
    let books = Storage.getBooksByStatus(currentStatus);

    // 搜索过滤
    if (currentSearch) {
      const q = currentSearch.toLowerCase();
      books = books.filter(b =>
        b.title.toLowerCase().includes(q) ||
        (b.author && b.author.toLowerCase().includes(q))
      );
    }

    // 排序
    books = Storage.sortBooks(books, currentSort);

    if (books.length === 0) {
      shelf.style.display = 'none';
      if (empty) {
        empty.style.display = 'flex';
        const title = {
          [BOOK_STATUS.WANT_TO_READ]: '想读清单还空空如也～',
          [BOOK_STATUS.READING]: '还没有在读的书呢～',
          [BOOK_STATUS.FINISHED]: '还没有读完的书～',
          [BOOK_STATUS.DROPPED]: '还没有弃读的书～',
        }[currentStatus] || '还没有书呢～';
        const desc = {
          [BOOK_STATUS.WANT_TO_READ]: '点击下方按钮添加想读的书籍信息',
          [BOOK_STATUS.READING]: '上传一本 PDF 开始阅读吧！',
          [BOOK_STATUS.FINISHED]: '读完的书会出现在这里～',
          [BOOK_STATUS.DROPPED]: '弃读记录会保留在这里',
        }[currentStatus] || '';
        empty.querySelector('h3').textContent = title;
        empty.querySelector('p').textContent = desc;
        // 想读区按钮改为添加书籍信息
        const emptyBtn = empty.querySelector('#emptyUploadBtn');
        if (emptyBtn) {
          if (currentStatus === BOOK_STATUS.WANT_TO_READ) {
            emptyBtn.textContent = '📝 添加想读的书';
            emptyBtn.style.display = '';
          } else if (currentStatus === BOOK_STATUS.FINISHED || currentStatus === BOOK_STATUS.DROPPED) {
            emptyBtn.style.display = 'none';
          } else {
            emptyBtn.textContent = '📤 上传第一本书';
            emptyBtn.style.display = '';
          }
        }
      }
      return;
    }

    shelf.innerHTML = books.map(book => {
      const companion = Storage.getCompanion(book.companionId);
      const companionTag = companion
        ? `${companion.emoji || '🐶'} ${companion.name}`
        : '';

      // 封面：优先用文件类型图标，其次用户上传封面，最后默认
      const fileIcon = FILE_ICONS[book.fileType] || '📖';
      const coverHtml = book.cover
        ? `<img src="${book.cover}" alt="${book.title}" />`
        : fileIcon;

      return `
        <div class="book-card" data-id="${book.id}">
          <div class="book-cover">${coverHtml}</div>
          <div class="book-info">
            <div class="book-title" title="${book.title}">${UI.escapeHtml(book.title)}</div>
            <div class="book-author">${book.author ? UI.escapeHtml(book.author) : '未知作者'}</div>
            <div class="book-progress">
              <div class="book-progress-bar" style="width:${book.progress || 0}%"></div>
            </div>
            <div class="book-meta">
              <span>${book.progress || 0}%</span>
              ${companionTag ? `<span class="book-companion-tag">${companionTag}</span>` : ''}
              <span>${UI.formatDate(book.lastReadAt || book.updatedAt)}</span>
            </div>
          </div>
        </div>
      `;
    }).join('');

    // 绑定点击事件
    shelf.querySelectorAll('.book-card').forEach(card => {
      card.addEventListener('click', () => {
        const book = Storage.getBook(card.dataset.id);
        if (!book) return;
        if (book.status === BOOK_STATUS.WANT_TO_READ) {
          // 想读区 → 显示编辑/删除弹窗
          showWantToReadActions(book);
        } else if (onOpenBook) {
          onOpenBook(book);
        }
      });
    });

    // 绑定右键菜单——弃读/删除等
    shelf.querySelectorAll('.book-card').forEach(card => {
      card.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        showContextMenu(e, card.dataset.id);
      });
    });
  }

  /** 想读区书籍点击弹窗（编辑/删除） */
  function showWantToReadActions(book) {
    if (!book) return;
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay show';
    overlay.style.display = 'flex';
    overlay.innerHTML = `
      <div class="modal">
        <div class="modal-header">
          <h3>📖 ${UI.escapeHtml(book.title)}</h3>
          <button class="icon-btn close-btn" id="wantReadClose">✕</button>
        </div>
        <div class="modal-body">
          <p style="color:var(--text-secondary);margin-bottom:16px;">${book.author ? UI.escapeHtml(book.author) : '未知作者'}</p>
          <div style="display:flex;flex-direction:column;gap:8px;">
            <button class="btn" id="wantReadEdit" style="text-align:left;">✏️ 编辑书籍信息</button>
            <button class="btn" id="wantReadImport" style="text-align:left;">📤 导入文件（PDF/TXT/DOCX/MD…）</button>
            <button class="btn danger-btn" id="wantReadDelete" style="text-align:left;">❌ 删除书籍</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    const close = () => overlay.remove();
    overlay.querySelector('#wantReadClose').onclick = close;
    overlay.onclick = (e) => { if (e.target === overlay) close(); };

    overlay.querySelector('#wantReadEdit').onclick = () => {
      close();
      showEditBookModal(book.id);
    };
    overlay.querySelector('#wantReadImport').onclick = () => {
      close();
      triggerImport(book.id);
    };
    overlay.querySelector('#wantReadDelete').onclick = async () => {
      close();
      const ok = await UI.confirmDialog('确定要删除《' + book.title + '》吗？');
      if (ok) {
        Storage.removeBook(book.id);
        render();
        updateCounts();
        UI.showNotification('🗑️ 已删除', 'info');
      }
    };
  }

  /** 右键菜单操作 */
  function showContextMenu(event, bookId) {
    const book = Storage.getBook(bookId);
    if (!book) return;

    // 移除已有菜单
    document.querySelectorAll('.context-menu').forEach(m => m.remove());

    const menu = document.createElement('div');
    menu.className = 'context-menu';
    menu.style.left = event.clientX + 'px';
    menu.style.top = event.clientY + 'px';
    menu.style.display = 'block';
    menu.style.position = 'fixed';

    const items = [];

    if (book.status === BOOK_STATUS.READING) {
      items.push({ text: '📖 继续阅读', action: () => { if (onOpenBook) onOpenBook(book); } });
    }
    if (book.status === BOOK_STATUS.DROPPED) {
      items.push({ text: '📖 恢复到在读', action: () => { changeStatus(book.id, BOOK_STATUS.READING); } });
    }
    if (book.status === BOOK_STATUS.WANT_TO_READ) {
      items.push({ text: '📤 导入文件', action: () => { triggerImport(book.id); } });
    }
    if (book.status !== BOOK_STATUS.DROPPED) {
      items.push({ text: '🗑️ 弃读', action: () => promptDrop(book.id) });
    }
    items.push({ text: '❌ 删除书籍', action: () => confirmDelete(book.id) });

    items.forEach(item => {
      const btn = document.createElement('button');
      btn.textContent = item.text;
      btn.onclick = () => {
        menu.remove();
        item.action();
      };
      menu.appendChild(btn);
    });

    document.body.appendChild(menu);

    // 点击其他地方关闭
    const closeMenu = (e) => {
      if (!menu.contains(e.target)) {
        menu.remove();
        document.removeEventListener('click', closeMenu);
      }
    };
    setTimeout(() => document.addEventListener('click', closeMenu), 0);
  }

  /** 切换书籍状态 */
  function changeStatus(bookId, newStatus) {
    const updates = { status: newStatus };
    if (newStatus === BOOK_STATUS.FINISHED) {
      updates.finishedAt = Date.now();
    }
    Storage.updateBook(bookId, updates);
    Storage.syncToServer('books');
    render();
    updateCounts();
    UI.showNotification('✅ 状态已更新', 'success', 1500);
  }

  /** 弃读弹窗 */
  async function promptDrop(bookId) {
    const reason = await UI.promptDialog('为什么要弃读这本书呢？', '填写弃读原因（可选）', '');
    Storage.updateBook(bookId, {
      status: BOOK_STATUS.DROPPED,
      dropReason: reason || '',
    });
    Storage.syncToServer('books');
    render();
    updateCounts();
    UI.showNotification('📌 已标记为弃读', 'info');
  }

  /** 确认删除 */
  async function confirmDelete(bookId) {
    const ok = await UI.confirmDialog('确定要删除这本书吗？笔记和进度也会被删除哦～');
    if (!ok) return;
    Storage.removeBook(bookId);
    Storage.syncToServer('books');
    render();
    updateCounts();
    UI.showNotification('🗑️ 已删除', 'info');
  }

  /** 书籍读完确认 */
  function checkFinish(bookId, currentPage, totalPages) {
    const book = Storage.getBook(bookId);
    if (!book || book.status === BOOK_STATUS.FINISHED) return;
    const progress = totalPages > 0 ? Math.floor(currentPage / totalPages * 100) : 0;
    if (progress >= 99) {
      Storage.updateBook(bookId, {
        progress,
        currentPage,
        totalPages,
        lastReadAt: Date.now(),
      });
      // 弹窗确认
      const modal = document.getElementById('finishBookModal');
      document.getElementById('finishBookMsg').textContent = `《${book.title}》快读完啦！要标记为已读吗？`;
      modal.showConfirm = () => {
        changeStatus(bookId, BOOK_STATUS.FINISHED);
        // 更新统计
        const stats = Storage.getStats();
        stats.finishedBooks += 1;
        Storage.saveStats(stats);
        Storage.syncToServer('stats');
        UI.showNotification(`🎉 恭喜读完《${book.title}》！`, 'success');
      };
      UI.showModal('finishBookModal');
    }
  }

  /** 添加想读书籍（手动） */
  async function addManualBook() {
    const title = document.getElementById('manualBookTitle').value.trim();
    if (!title) {
      UI.showNotification('请输入书名～', 'error');
      return;
    }

    const book = {
      id: Storage.generateBookId(),
      title,
      author: document.getElementById('manualBookAuthor').value.trim() || '',
      fileName: null,
      status: BOOK_STATUS.WANT_TO_READ,
      progress: 0,
      currentPage: 0,
      totalPages: 0,
      companionId: Companions.getActive()?.id || 'xiaoq',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      lastReadAt: null,
      totalReadingMinutes: 0,
      cover: null,
      note: document.getElementById('manualBookNote').value.trim() || '',
    };

    Storage.addBook(book);
    Storage.syncToServer('books');
    UI.hideModal('manualBookModal');
    document.getElementById('manualBookTitle').value = '';
    document.getElementById('manualBookAuthor').value = '';
    document.getElementById('manualBookNote').value = '';

    render();
    updateCounts();
    UI.showNotification(`📚 《${title}》已加入想读清单！`, 'success');
  }

  /** 编辑书籍信息（复用添加想读弹窗） */
  function showEditBookModal(bookId) {
    const book = Storage.getBook(bookId);
    if (!book) return;

    // 预填表单
    document.getElementById('manualBookTitle').value = book.title || '';
    document.getElementById('manualBookAuthor').value = book.author || '';
    document.getElementById('manualBookNote').value = book.note || '';

    // 修改保存按钮行为
    const saveBtn = document.getElementById('saveManualBook');
    const originalClick = saveBtn.onclick;
    saveBtn.onclick = async () => {
      const title = document.getElementById('manualBookTitle').value.trim();
      if (!title) { UI.showNotification('请输入书名～', 'error'); return; }
      Storage.updateBook(bookId, {
        title,
        author: document.getElementById('manualBookAuthor').value.trim(),
        note: document.getElementById('manualBookNote').value.trim(),
        updatedAt: Date.now(),
      });
      Storage.syncToServer('books');
      UI.hideModal('manualBookModal');
      render();
      updateCounts();
      UI.showNotification('✅ 书籍信息已更新', 'success', 1500);
      saveBtn.onclick = originalClick; // 恢复
    };

    UI.showModal('manualBookModal');

    // 窗口关闭时恢复
    const modal = document.getElementById('manualBookModal');
    const restoreHandler = () => {
      if (!modal.classList.contains('show')) {
        saveBtn.onclick = originalClick;
        modal.removeEventListener('transitionend', restoreHandler);
      }
    };
    modal.addEventListener('transitionend', restoreHandler);
  }

  /** 触发导入 PDF 并关联已有想读记录 */
  function triggerImport(bookId) {
    const input = document.getElementById('pdfUploadInput');
    if (input) {
      input.dataset.importBookId = bookId;
      input.click();
    }
  }

  /** 获取当前分类 */
  function getCurrentStatus() {
    return currentStatus;
  }

  /** 切换到特定分类 */
  function setStatus(status) {
    currentStatus = status;
    updateTabs();
    render();
  }

  /** 初始化事件绑定 */
  function init() {
    // 书架导航切换
    document.querySelectorAll('.shelf-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        if (!tab.dataset.status) return; // 跳过无 data-status 的标签（如 总结）
        setStatus(tab.dataset.status);
        // 切换时切换分类按钮可见性
        const uploadBtn = document.getElementById('uploadBtn');
        if (uploadBtn) {
          uploadBtn.style.display = tab.dataset.status === BOOK_STATUS.FINISHED || tab.dataset.status === BOOK_STATUS.DROPPED
            ? 'none' : 'inline-block';
        }
      });
    });

    // 搜索
    const searchInput = document.getElementById('searchInput');
    if (searchInput) {
      let searchTimer;
      searchInput.addEventListener('input', () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => {
          currentSearch = searchInput.value.trim();
          render();
        }, 300);
      });
    }

    // 排序
    const sortSelect = document.getElementById('sortSelect');
    if (sortSelect) {
      sortSelect.addEventListener('change', () => {
        currentSort = sortSelect.value;
        render();
      });
    }

    // 想读手动添加
    document.getElementById('saveManualBook')?.addEventListener('click', addManualBook);
    document.getElementById('closeManualBook')?.addEventListener('click', () => UI.hideModal('manualBookModal'));

    // 完成书籍弹窗
    document.getElementById('finishBookConfirm')?.addEventListener('click', () => {
      if (document.getElementById('finishBookModal').showConfirm) {
        document.getElementById('finishBookModal').showConfirm();
      }
      UI.hideModal('finishBookModal');
    });
    document.getElementById('finishBookLater')?.addEventListener('click', () => {
      UI.hideModal('finishBookModal');
    });

    // 初始渲染
    render();
    updateCounts();
    // 默认显示上传按钮
    const uploadBtn = document.getElementById('uploadBtn');
    if (uploadBtn) uploadBtn.style.display = 'inline-block';
  }

  return {
    BOOK_STATUS,
    init, render, updateCounts,
    setOnOpenBook, setStatus,
    getCurrentStatus, changeStatus,
    checkFinish, addManualBook,
  };
})();

export default Bookshelf;
