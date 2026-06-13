/**
 * app.js - 小Q读书馆主入口
 * 负责初始化所有模块、绑定全局事件、协调各模块协作
 */
import Storage from './storage.js';
import Api from './api.js';
import UI from './ui.js';
import Companions from './companions.js';
import Bookshelf from './bookshelf.js';
import PDFReader from './pdf.js';
import Chat from './chat.js';
import StatsView from './stats.js';

// ── 诊断日志（开发阶段） ──
console.log('📖 小Q读书馆模块已加载');

// ── 应用初始化 ──
async function init() {
  console.log('📖 app.js: init() 开始执行');
  try {
    console.log('📖 正在初始化 Storage...');
    await Storage.init();
    console.log('📖 Storage 初始化完成');
    // 重建知识索引（支持已有笔记）
    Storage.rebuildKnowledgeIndex();
    console.log('📖 知识索引重建完成');

    UI.initTheme();
    console.log('📖 主题初始化完成');

    Bookshelf.setOnOpenBook((book) => {
      PDFReader.openBook(book);
      Chat.updateContextHint();
    });

    Companions.renderList();
    Bookshelf.init();
    console.log('📖 书架初始化完成，注册 mouseup 监听器...');
    PDFReader.init();
    console.log('📖 PDFReader 初始化完成');
    Chat.init();
    console.log('📖 Chat 初始化完成');
    bindEvents();
    console.log('📖 全局事件绑定完成');

    Storage.syncAllToServer().catch(() => {});
    Api.healthCheck().then(ok => {
      if (!ok) console.warn('后端未连接，运行在本地模式');
    });

    // 监听笔记变更事件（从弹窗删除后刷新）
    document.addEventListener('notes-changed', () => {
      const notesCenter = document.getElementById('notesCenter');
      if (notesCenter && notesCenter.style.display !== 'none') {
        renderNotesCenter();
      }
    });

    console.log('✅ 小Q读书馆启动完成 (第二阶段升级)');
  } catch (err) {
    console.error('❌ 初始化失败:', err);
  }
}

// ── 第二阶段：选中文字处理 ──
function handleTextSelection(quote, x, y) {
  if (!quote || !quote.quote) return;

  // 获取选中文本（用于保存 Quote）
  const book = Storage.getBook(quote.bookId);
  const page = book ? (book.currentPage || 1) : 1;

  // 显示浮动工具栏
  UI.showSelectionToolbar(x, y, {
    onHighlight: (color) => {
      // 保存高亮
      Storage.addNote({
        type: 'highlight',
        bookId: quote.bookId,
        quote: quote.quote,
        color,
        page,
        fileType: quote.fileType,
      });
      UI.showNotification(`🟨 已添加 ${color} 色划线`, 'success', 1500);
      // 重新渲染当前页以显示高亮
      if (PDFReader.restoreHighlights) PDFReader.restoreHighlights();
    },
    onNote: () => {
      UI.showNoteEditor(quote.quote, null, (content, isDelete) => {
        if (isDelete) return;
        if (content) {
          Storage.addNote({
            type: 'note',
            bookId: quote.bookId,
            quote: quote.quote,
            note: content,
            page,
          });
          UI.showNotification('📝 想法已保存！', 'success', 1500);
          // 实时更新文档：显示 📝 标记
          if (PDFReader.restoreHighlights) PDFReader.restoreHighlights();
        }
      });
    },
    onDiscuss: () => {
      // 在陪读面板显示引用卡片，用户可修改后发送
      if (Chat.showQuoteCard) Chat.showQuoteCard(quote);
    },
    onSummary: () => {
      Chat.sendSummary(quote, 'selection');
    },
    onCopy: () => {
      navigator.clipboard.writeText(quote.quote).then(() => {
        UI.showNotification('📋 已复制到剪贴板', 'success', 1000);
      }).catch(() => {
        // 备用：用 textarea 复制
        const ta = document.createElement('textarea');
        ta.value = quote.quote;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        UI.showNotification('📋 已复制到剪贴板', 'success', 1000);
      });
    },
  });
}

// ── 第二阶段：笔记中心 ──
function renderNotesCenter() {
  const container = document.getElementById('notesCenterContent');
  if (!container) return;

  const notes = Storage.getNotes();
  const books = Storage.getBooks();

  if (notes.length === 0) {
    container.innerHTML = `
      <div style="text-align:center;padding:60px 20px;color:var(--text-muted);">
        <div style="font-size:48px;margin-bottom:16px;">📒</div>
        <h3 style="color:var(--text-secondary);margin-bottom:8px;">还没有笔记呢～</h3>
        <p>阅读时选中文字，可以划线、写想法、和小Q讨论</p>
      </div>
    `;
    return;
  }

  // 按书籍分组
  const grouped = {};
  notes.forEach(n => {
    if (!grouped[n.bookId]) grouped[n.bookId] = [];
    grouped[n.bookId].push(n);
  });

  let html = '';
  Object.keys(grouped).forEach(bookId => {
    const book = books.find(b => b.id === bookId);
    const bookNotes = grouped[bookId];
    const stats = Storage.getNoteStats(bookId);
    const bookTitle = book ? book.title : '未知书籍';

    html += `<div class="note-group">
      <div class="note-group-title">
        📖 ${UI.escapeHtml(bookTitle)}
        <span class="note-group-stats">
          🟨 ${stats.highlights} · 📝 ${stats.notes} · 💬 ${stats.discussions}
        </span>
      </div>`;

    bookNotes.sort((a, b) => b.createdAt - a.createdAt).forEach(n => {
      const time = UI.formatDate(n.createdAt);
      const colorClass = n.color || 'yellow';

      html += `<div class="note-card" data-id="${n.id}">`;

      if (n.quote) {
        html += `<div class="note-quote hl-${colorClass}">${UI.escapeHtml(n.quote)}</div>`;
      }

      if (n.type === 'note' && n.note) {
        html += `<div class="note-content">${UI.escapeHtml(n.note)}</div>`;
      }

      if (n.type === 'discussion' && n.assistantReply) {
        const previewText = typeof n.assistantReply === 'string' ? n.assistantReply.slice(0, 200) : '';
        html += `<div class="note-content" style="color:var(--text-secondary);font-size:13px;">
          🤖 ${UI.escapeHtml(previewText)}${n.assistantReply && n.assistantReply.length > 200 ? '…' : ''}
        </div>`;
      }

      html += `<div class="note-meta">
        <span>${time}</span>
        <span>第 ${n.page || '?'} 页</span>
        <span>${n.type === 'highlight' ? '🟨 划线' : n.type === 'note' ? '📝 想法' : '💬 讨论'}</span>
      </div>
      <div class="note-actions">`;

      if (n.type === 'note') {
        html += `<button class="edit-note-btn" data-id="${n.id}">✏️ 编辑</button>`;
      }
      html += `<button class="delete-note-btn" data-id="${n.id}">🗑️ 删除</button>`;
      html += `</div></div>`;
    });

    html += `</div>`;
  });

  container.innerHTML = html;

  // 点击卡片查看详情
  container.querySelectorAll('.note-card').forEach(card => {
    card.style.cursor = 'pointer';
    card.addEventListener('click', (e) => {
      // 如果点击的是按钮，不触发详情
      if (e.target.closest('.note-actions') || e.target.closest('button')) return;
      const id = card.dataset.id;
      const allNotes = Storage.getNotes();
      const note = allNotes.find(n => n.id === id);
      if (note) UI.showNoteDetail(note);
    });
  });

  // 绑定编辑/删除
  container.querySelectorAll('.edit-note-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.id;
      const allNotes = Storage.getNotes();
      const note = allNotes.find(n => n.id === id);
      if (!note) return;
      UI.showNoteEditor(note.quote, note, (content, isDelete) => {
        if (isDelete) {
          Storage.removeNote(id);
          renderNotesCenter();
          return;
        }
        if (content !== null) {
          Storage.updateNote(id, { note: content });
          renderNotesCenter();
          UI.showNotification('✅ 笔记已更新', 'success', 1500);
        }
      });
    });
  });

  container.querySelectorAll('.delete-note-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const ok = await UI.confirmDialog('确定删除这条笔记吗？');
      if (ok) {
        Storage.removeNote(btn.dataset.id);
        renderNotesCenter();
        UI.showNotification('🗑️ 已删除', 'info');
      }
    });
  });
}

function showNotesCenter() {
  document.getElementById('bookshelf').style.display = 'none';
  document.getElementById('pdfReader').style.display = 'none';
  document.getElementById('emptyState').style.display = 'none';
  document.getElementById('notesCenter').style.display = 'block';
  renderNotesCenter();
}

function hideNotesCenter() {
  document.getElementById('notesCenter').style.display = 'none';
  Bookshelf.render();
}

// ── 笔记导出 ──
function showExportDialog() {
  const books = Storage.getBooks();
  const allNotes = Storage.getNotes();
  if (allNotes.length === 0) {
    UI.showNotification('还没有笔记可以导出 📭', 'info', 2000);
    return;
  }

  // 构建选项
  const bookOptions = [
    { id: '_all', title: '📋 全部笔记' },
    ...books.map(b => ({ id: b.id, title: `📖 ${b.title}` })),
  ];

  // 弹出选择框
  let html = '<div style="padding:8px 0;">';
  html += '<p style="margin-bottom:12px;color:var(--text-secondary);font-size:14px;">选择要导出的内容：</p>';
  bookOptions.forEach(b => {
    const count = b.id === '_all' ? allNotes.length : Storage.getNotes(b.id).length;
    html += `<button class="btn export-option-btn" data-id="${b.id}" style="display:block;width:100%;text-align:left;padding:10px 14px;margin-bottom:6px;border-radius:8px;border:1px solid var(--border-light);background:var(--bg-card);cursor:pointer;">
      ${b.title} <span style="color:var(--text-muted);font-size:12px;">(${count} 条)</span>
    </button>`;
  });
  html += '</div>';

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay show';
  overlay.style.display = 'flex';
  overlay.innerHTML = `<div class="modal">
    <div class="modal-header">
      <h3>📥 导出笔记</h3>
      <button class="icon-btn close-btn" id="exportClose">✕</button>
    </div>
    <div class="modal-body">${html}</div>
  </div>`;
  document.body.appendChild(overlay);

  const close = () => overlay.remove();
  overlay.querySelector('#exportClose').onclick = close;
  overlay.onclick = (e) => { if (e.target === overlay) close(); };

  overlay.querySelectorAll('.export-option-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const bookId = btn.dataset.id;
      exportNotes(bookId);
      close();
    });
  });
}

function exportNotes(bookId) {
  const books = Storage.getBooks();
  const notes = Storage.getNotes(bookId === '_all' ? null : bookId);
  if (notes.length === 0) {
    UI.showNotification('没有笔记可导出 📭', 'info', 1500);
    return;
  }

  let markdown = '';
  let filename = '';

  if (bookId === '_all') {
    markdown = '# 📒 全部笔记\n\n';
    filename = '全部笔记';
    // 按书分组
    const grouped = {};
    notes.forEach(n => {
      if (!grouped[n.bookId]) grouped[n.bookId] = [];
      grouped[n.bookId].push(n);
    });
    Object.keys(grouped).forEach(bid => {
      const book = books.find(b => b.id === bid);
      const title = book ? book.title : (bid === '_general' ? '日常聊天' : '未知书籍');
      markdown += `## 📖 ${title}\n\n`;
      markdown += formatNotesMarkdown(grouped[bid]);
    });
  } else {
    const book = books.find(b => b.id === bookId);
    const title = book ? book.title : '书籍';
    markdown += `# 📖 ${title}\n\n`;
    filename = title;
    markdown += formatNotesMarkdown(notes);
  }

  // 下载
  const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${filename}.md`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  UI.showNotification(`✅ 已导出 ${filename}.md (${notes.length} 条)`, 'success', 2000);
}

function formatNotesMarkdown(notes) {
  let md = '';
  notes.sort((a, b) => b.createdAt - a.createdAt).forEach(n => {
    // 按实际颜色显示
    const colorMap = { yellow: '🟨', green: '🟩', blue: '🟦', pink: '🟪' };
    const colorIcon = colorMap[n.color] || '🟨';
    const typeIcon = n.type === 'highlight' ? colorIcon : (n.type === 'note' ? '📝' : '💬');
    // 绝对日期
    const d = new Date(n.createdAt);
    const dateStr = `${d.getFullYear()}/${String(d.getMonth()+1).padStart(2,'0')}/${String(d.getDate()).padStart(2,'0')} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
    const page = n.page || '?';
    md += `### ${typeIcon} - 第 ${page} 页 - ${dateStr}\n\n`;
    if (n.quote) md += `> ${n.quote}\n\n`;
    if (n.type === 'note' && n.note) md += `${n.note}\n\n`;
    if (n.type === 'discussion' && n.assistantReply) md += `**🤖 AI回复：** ${n.assistantReply}\n\n`;
    md += `---\n\n`;
  });
  return md;
}

// ── 第二阶段：今日阅读总结 ──
function requestDailySummary() {
  // 获取当前在读书籍的信息
  const readingBooks = Storage.getBooksByStatus('reading');
  if (readingBooks.length === 0) {
    UI.showNotification('今天还没有阅读记录呢～先读一会吧 📖', 'info', 3000);
    return;
  }
  const currentBook = readingBooks[0];
  const stats = Storage.getStats();
  const today = new Date().toISOString().slice(0, 10);
  const todayMinutes = stats.dailyRecords?.[today] || 0;

  if (todayMinutes === 0) {
    UI.showNotification('今天还没有阅读记录呢～先读一会吧 📖', 'info', 3000);
    return;
  }

  Chat.sendSummary(
    { bookId: currentBook.id, page: currentBook.currentPage || 1 },
    'daily'
  );
}

// ── 全局事件绑定 ──
function bindEvents() {
  document.getElementById('themeToggle')?.addEventListener('click', UI.toggleTheme);

  // 设置
  const settingsBtn = document.getElementById('settingsBtn');
  const settingsModal = document.getElementById('settingsModal');
  const closeSettings = document.getElementById('closeSettings');
  if (settingsBtn) {
    settingsBtn.addEventListener('click', () => {
      const s = Storage.getSettings();
      document.getElementById('settingsBaseUrl').value = s.base_url || '';
      document.getElementById('settingsApiKey').value = s.api_key || '';
      document.getElementById('settingsModel').value = s.model || 'deepseek-chat';
      UI.showModal('settingsModal');
    });
  }
  if (closeSettings) closeSettings.addEventListener('click', () => UI.hideModal('settingsModal'));
  if (settingsModal) settingsModal.addEventListener('click', (e) => {
    if (e.target === settingsModal) UI.hideModal('settingsModal');
  });
  document.getElementById('saveSettings')?.addEventListener('click', async () => {
    const settings = {
      base_url: document.getElementById('settingsBaseUrl').value.trim(),
      api_key: document.getElementById('settingsApiKey').value.trim(),
      model: document.getElementById('settingsModel').value.trim() || 'deepseek-chat',
    };
    Storage.saveSettings(settings);
    UI.hideModal('settingsModal');
    await Api.saveConfig({ provider: settings });
    UI.showNotification('✅ 设置已保存', 'success');
    Chat.clearChat();
  });

  // 伴侣
  document.getElementById('closeCompanionModal')?.addEventListener('click', () => UI.hideModal('companionModal'));
  document.getElementById('companionModal')?.addEventListener('click', (e) => {
    if (e.target === e.currentTarget) UI.hideModal('companionModal');
  });
  document.getElementById('addCompanionBtn')?.addEventListener('click', () => Companions.openEditor());
  document.getElementById('saveCompanionBtn')?.addEventListener('click', Companions.saveFromEditor);
  document.getElementById('deleteCompanionBtn')?.addEventListener('click', Companions.deleteCurrent);

  // 手动添加书籍
  const manualBookModal = document.getElementById('manualBookModal');
  if (manualBookModal) {
    manualBookModal.addEventListener('click', (e) => {
      if (e.target === manualBookModal) UI.hideModal('manualBookModal');
    });
  }

  // 通用弹窗外关闭
  document.querySelectorAll('.modal-overlay').forEach(m => {
    m.addEventListener('click', (e) => {
      if (e.target === m) UI.hideModal(m.id);
    });
  });

  // ════════════════════════════════════════════
  //  第二阶段：新功能绑定
  // ════════════════════════════════════════════

  // 选中文字 → 显示浮动工具栏
  document.addEventListener('text-selected', (e) => {
    handleTextSelection(e.detail.quote, e.detail.x, e.detail.y);
  });

  // 笔记中心
  document.getElementById('notesCenterBtn')?.addEventListener('click', showNotesCenter);
  document.getElementById('closeNotesCenter')?.addEventListener('click', hideNotesCenter);
  document.getElementById('exportNotesBtn')?.addEventListener('click', showExportDialog);

  // ── 总结（阅读统计） ──
  const statsTabBtn = document.getElementById('statsTabBtn');
  const statsSection = document.getElementById('statsSection');
  const bookshelfEl = document.getElementById('bookshelf');
  const notesCenter = document.getElementById('notesCenter');

  function showStats() {
    // 先处理阅读器（会触发 backToShelf，内部会设置 bookshelf 可见）
    const reader = document.getElementById('pdfReader');
    if (reader && reader.style.display !== 'none') {
      PDFReader.backToShelf(); // 保存计时后回到书架
    }
    // 再隐藏所有其他区域
    if (bookshelfEl) bookshelfEl.style.display = 'none';
    if (notesCenter) notesCenter.style.display = 'none';
    if (reader) reader.style.display = 'none';
    const empty = document.getElementById('emptyState');
    if (empty) empty.style.display = 'none';
    // 显示统计
    if (statsSection) {
      statsSection.style.display = 'flex';
      StatsView.render(statsSection.querySelector('#statsContent'));
    }
    // 更新导航标签高亮
    document.querySelectorAll('.shelf-tab').forEach(t => t.classList.remove('active'));
    if (statsTabBtn) statsTabBtn.classList.add('active');
  }

  function hideStats() {
    if (statsSection) statsSection.style.display = 'none';
    if (statsTabBtn) statsTabBtn.classList.remove('active');
  }

  // ── 离开正文时保存阅读计时 ──
  // 用 capturing 阶段（true）提前拦截导航点击，确保在其它 handler 之前保存
  document.addEventListener('click', (e) => {
    const reader = document.getElementById('pdfReader');
    if (!reader || reader.style.display === 'none') return;
    // 点击了 ⬅️ 书架 / 导航标签 / 总结 / 笔记 → 先保存再跳转
    if (e.target.closest('#backToShelf, [data-status], #statsTabBtn, #notesCenterBtn')) {
      PDFReader.backToShelf();
    }
  }, true);

  if (statsTabBtn) {
    statsTabBtn.addEventListener('click', showStats);
  }

  // 其他 tab 点击时隐藏 stats
  document.querySelectorAll('.shelf-tab[data-status]').forEach(tab => {
    tab.addEventListener('click', hideStats);
  });
  document.getElementById('notesCenterBtn')?.addEventListener('click', hideStats);

  // 键盘快捷键
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') UI.hideAllModals();
    if (e.key === '/' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      document.getElementById('chatInput')?.focus();
    }
  });
}

// ── 启动 ──
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
