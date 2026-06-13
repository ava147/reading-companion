/**
 * ui.js - UI 工具模块
 * 提供弹窗、通知、DOM 操作等通用 UI 函数
 */
import Storage from './storage.js';

const UI = (() => {
  // ── 通知系统 ──
  let notificationTimer = null;

  /**
   * 显示通知
   * @param {string} message - 通知内容
   * @param {string} type - 'info' | 'success' | 'error'
   * @param {number} duration - 自动关闭毫秒数（0 不自动关闭）
   */
  function showNotification(message, type = 'info', duration = 3000) {
    // 移除已有通知
    const existing = document.querySelector('.notification');
    if (existing) existing.remove();
    if (notificationTimer) clearTimeout(notificationTimer);

    const notif = document.createElement('div');
    notif.className = `notification ${type}`;

    const msgSpan = document.createElement('span');
    msgSpan.textContent = message;
    notif.appendChild(msgSpan);

    const closeBtn = document.createElement('button');
    closeBtn.className = 'notif-close';
    closeBtn.textContent = '✕';
    closeBtn.onclick = () => notif.remove();
    notif.appendChild(closeBtn);

    document.body.appendChild(notif);

    if (duration > 0) {
      notificationTimer = setTimeout(() => {
        notif.remove();
      }, duration);
    }
  }

  // ── 弹窗管理 ──
  function showModal(modalId) {
    const el = document.getElementById(modalId);
    if (el) el.classList.add('show');
  }

  function hideModal(modalId) {
    const el = document.getElementById(modalId);
    if (el) el.classList.remove('show');
  }

  function hideAllModals() {
    document.querySelectorAll('.modal-overlay').forEach(el => {
      el.classList.remove('show');
    });
  }

  // ── 确认对话框 ──
  function confirmDialog(message, confirmText = '确认', cancelText = '取消') {
    return new Promise((resolve) => {
      const overlay = document.createElement('div');
      overlay.className = 'modal-overlay show';
      overlay.style.display = 'flex';

      const modal = document.createElement('div');
      modal.className = 'modal modal-sm';
      modal.innerHTML = `
        <div class="modal-body" style="text-align:center;padding:24px;">
          <p style="font-size:15px;margin-bottom:20px;">${message}</p>
          <div style="display:flex;gap:8px;justify-content:center;">
            <button class="btn" id="confirmNo">${cancelText}</button>
            <button class="btn primary-btn" id="confirmYes">${confirmText}</button>
          </div>
        </div>
      `;

      overlay.appendChild(modal);
      document.body.appendChild(overlay);

      modal.querySelector('#confirmYes').onclick = () => {
        overlay.remove();
        resolve(true);
      };
      modal.querySelector('#confirmNo').onclick = () => {
        overlay.remove();
        resolve(false);
      };
      overlay.onclick = (e) => {
        if (e.target === overlay) {
          overlay.remove();
          resolve(false);
        }
      };
    });
  }

  // ── 输入对话框 ──
  function promptDialog(title, placeholder = '', defaultValue = '') {
    return new Promise((resolve) => {
      const overlay = document.createElement('div');
      overlay.className = 'modal-overlay show';
      overlay.style.display = 'flex';

      const modal = document.createElement('div');
      modal.className = 'modal';
      modal.innerHTML = `
        <div class="modal-header">
          <h3>${title}</h3>
          <button class="icon-btn close-btn" id="promptClose">✕</button>
        </div>
        <div class="modal-body">
          <input type="text" id="promptInput" placeholder="${placeholder}" value="${defaultValue}"
                 style="width:100%;padding:8px 12px;border:1px solid var(--border-color);border-radius:8px;font-size:14px;" />
        </div>
        <div class="modal-footer">
          <button class="btn" id="promptCancel">取消</button>
          <button class="btn primary-btn" id="promptOk">确定</button>
        </div>
      `;

      overlay.appendChild(modal);
      document.body.appendChild(overlay);

      const input = modal.querySelector('#promptInput');
      input.focus();
      input.select();

      const close = () => { overlay.remove(); resolve(null); };
      modal.querySelector('#promptClose').onclick = close;
      modal.querySelector('#promptCancel').onclick = close;
      overlay.onclick = (e) => { if (e.target === overlay) close(); };

      modal.querySelector('#promptOk').onclick = () => {
        overlay.remove();
        resolve(input.value.trim() || null);
      };
      input.onkeydown = (e) => {
        if (e.key === 'Enter') {
          overlay.remove();
          resolve(input.value.trim() || null);
        }
      };
    });
  }

  // ── 深色模式切换 ──
  let isDarkMode = localStorage.getItem('rc_dark_mode') === 'true';

  function toggleTheme() {
    isDarkMode = !isDarkMode;
    document.body.className = isDarkMode ? 'dark-mode' : 'light-mode';
    localStorage.setItem('rc_dark_mode', isDarkMode);
    const btn = document.getElementById('themeToggle');
    if (btn) btn.textContent = isDarkMode ? '☀️' : '🌙';
  }

  function initTheme() {
    if (isDarkMode) {
      document.body.className = 'dark-mode';
      const btn = document.getElementById('themeToggle');
      if (btn) btn.textContent = '☀️';
    }
  }

  // ── 日期格式化 ──
  function formatDate(timestamp) {
    if (!timestamp) return '';
    const d = new Date(timestamp);
    const now = new Date();
    const diffMs = now - d;
    const diffMin = Math.floor(diffMs / 60000);
    const diffHour = Math.floor(diffMs / 3600000);
    const diffDay = Math.floor(diffMs / 86400000);

    if (diffMin < 1) return '刚刚';
    if (diffMin < 60) return `${diffMin} 分钟前`;
    if (diffHour < 24) return `${diffHour} 小时前`;
    if (diffDay < 7) return `${diffDay} 天前`;

    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}/${month}/${day}`;
  }

  function formatDuration(minutes) {
    if (!minutes) return '0 分钟';
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    if (h > 0) return `${h} 小时 ${m} 分钟`;
    return `${m} 分钟`;
  }

  // ── HTML 转义 ──
  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  // ── 获取 Emoji 的 URL 安全版本 ──
  function emojiToHtml(emoji) {
    return emoji || '📖';
  }

  // ════════════════════════════════════════════
  //  选择工具栏（划线/笔记/讨论/摘要/复制）
  // ════════════════════════════════════════════

  let selectionToolbarTimer = null;

  /** 显示选中文字后的浮动工具栏 */
  function showSelectionToolbar(x, y, callbacks) {
    hideSelectionToolbar();
    const toolbar = document.createElement('div');
    toolbar.className = 'selection-toolbar';
    toolbar.id = 'selectionToolbar';

    const buttons = [
      { text: '🟨', action: 'highlight', color: 'yellow' },
      { text: '🟩', action: 'highlight', color: 'green' },
      { text: '🟦', action: 'highlight', color: 'blue' },
      { text: '', action: 'highlight', color: 'pink' },
      { text: '📝 写想法', action: 'note' },
      { text: '🤖 讨论', action: 'discuss' },
      { text: '✨ 总结', action: 'summary' },
      { text: '📋 复制', action: 'copy' },
    ];

    buttons.forEach(btn => {
      const el = document.createElement('button');
      if (btn.color === 'pink') {
        // 粉色方块：没有标准粉色方块 emoji，用 inline-block 模拟
        el.innerHTML = '<span style="display:inline-block;width:1em;height:1em;background:#ff69b4;border-radius:2px;vertical-align:-2px;"></span>';
      } else {
        el.textContent = btn.text;
      }
      el.className = btn.action === 'highlight' ? 'hl-btn hl-' + btn.color : '';
      if (btn.action === 'highlight') {
        el.onclick = (e) => {
          e.stopPropagation();
          if (callbacks.onHighlight) callbacks.onHighlight(btn.color);
          hideSelectionToolbar();
        };
      } else if (callbacks['on' + btn.action.charAt(0).toUpperCase() + btn.action.slice(1)]) {
        el.onclick = (e) => {
          e.stopPropagation();
          callbacks['on' + btn.action.charAt(0).toUpperCase() + btn.action.slice(1)]();
          hideSelectionToolbar();
        };
      }
      toolbar.appendChild(el);
    });

    document.body.appendChild(toolbar);

    // 定位：确保不超出视口
    const rect = toolbar.getBoundingClientRect();
    const tw = rect.width;
    let left = x - tw / 2;
    if (left < 10) left = 10;
    if (left + tw > window.innerWidth - 10) left = window.innerWidth - tw - 10;
    let top = y - 50;
    if (top < 10) top = y + 20;

    toolbar.style.left = left + 'px';
    toolbar.style.top = top + 'px';

    // 点击空白处关闭
    const closeHandler = (e) => {
      if (!toolbar.contains(e.target)) {
        hideSelectionToolbar();
        document.removeEventListener('mousedown', closeHandler);
      }
    };
    setTimeout(() => document.addEventListener('mousedown', closeHandler), 0);
  }

  /** 隐藏选择工具栏 */
  function hideSelectionToolbar() {
    const el = document.getElementById('selectionToolbar');
    if (el) el.remove();
  }

  // ════════════════════════════════════════════
  //  笔记编辑器弹窗
  // ════════════════════════════════════════════

  /** 打开笔记编辑弹窗 */
  function showNoteEditor(quote, existingNote, onSave) {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay show';
    overlay.style.display = 'flex';

    const isEdit = !!existingNote;
    const modal = document.createElement('div');
    modal.className = 'modal';
    modal.innerHTML = `
      <div class="modal-header">
        <h3>${isEdit ? '✏️ 编辑想法' : '📝 写想法'}</h3>
        <button class="icon-btn close-btn" id="noteEditorClose">✕</button>
      </div>
      <div class="modal-body">
        <div class="form-group">
          <label>原文</label>
          <div style="padding:8px 12px;background:var(--bg-secondary);border-radius:8px;font-size:13px;color:var(--text-secondary);line-height:1.5;max-height:100px;overflow-y:auto;">${escapeHtml(quote)}</div>
        </div>
        <div class="form-group">
          <label>我的想法</label>
          <textarea id="noteEditorContent" rows="5" placeholder="写下你的想法…" style="width:100%;padding:10px 12px;border:1px solid var(--border-color);border-radius:8px;font-size:14px;background:var(--bg-input);color:var(--text-primary);resize:vertical;font-family:inherit;">${isEdit ? escapeHtml(existingNote.note || '') : ''}</textarea>
        </div>
      </div>
      <div class="modal-footer">
        ${isEdit ? '<button class="btn danger-btn" id="noteEditorDelete">🗑️ 删除</button>' : ''}
        <button class="btn" id="noteEditorCancel">取消</button>
        <button class="btn primary-btn" id="noteEditorSave">${isEdit ? '保存修改' : '保存想法'}</button>
      </div>
    `;

    overlay.appendChild(modal);
    document.body.appendChild(overlay);

    const close = () => overlay.remove();
    modal.querySelector('#noteEditorClose').onclick = close;
    modal.querySelector('#noteEditorCancel').onclick = close;
    overlay.onclick = (e) => { if (e.target === overlay) close(); };

    modal.querySelector('#noteEditorSave').onclick = () => {
      const content = modal.querySelector('#noteEditorContent').value.trim();
      modal.querySelector('#noteEditorContent').value = '';
      overlay.remove();
      if (onSave) onSave(content);
    };

    const deleteBtn = modal.querySelector('#noteEditorDelete');
    if (deleteBtn) {
      deleteBtn.onclick = async () => {
        const ok = await confirmDialog('确定删除这条笔记吗？');
        if (ok) {
          overlay.remove();
          if (onSave) onSave(null, true); // null + delete flag
        }
      };
    }

    // 聚焦输入框
    setTimeout(() => {
      const input = modal.querySelector('#noteEditorContent');
      if (input) input.focus();
    }, 100);
  }

  // ════════════════════════════════════════════
  //  笔记详情弹窗
  // ════════════════════════════════════════════

  /** 显示笔记详情弹窗 */
  function showNoteDetail(note) {
    if (!note) return;
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay show';
    overlay.style.display = 'flex';

    const modal = document.createElement('div');
    modal.className = 'modal';

    const typeIcon = note.type === 'highlight' ? '🟨' : note.type === 'note' ? '📝' : '💬';
    const typeLabel = note.type === 'highlight' ? '划线' : note.type === 'note' ? '想法' : '讨论';
    const book = Storage && Storage.getBook ? Storage.getBook(note.bookId) : null;
    const bookTitle = book ? book.title : (note.bookId === '_general' ? '日常聊天' : '未知书籍');

    let bodyHtml = '';

    // 引用原文
    if (note.quote) {
      bodyHtml += `
        <div class="form-group">
          <label>原文</label>
          <div style="padding:10px 12px;background:var(--bg-secondary);border-radius:8px;font-size:14px;color:var(--text-primary);line-height:1.7;max-height:160px;overflow-y:auto;border-left:3px solid var(--accent);">${escapeHtml(note.quote)}</div>
        </div>
      `;
    }

    // 想法内容
    if (note.type === 'note' && note.note) {
      bodyHtml += `
        <div class="form-group">
          <label>我的想法</label>
          <div style="padding:10px 12px;background:var(--bg-secondary);border-radius:8px;font-size:14px;color:var(--text-primary);line-height:1.7;white-space:pre-wrap;">${escapeHtml(note.note)}</div>
        </div>
      `;
    }

    // 讨论/AI 回复
    if (note.type === 'discussion' && note.assistantReply) {
      bodyHtml += `
        <div class="form-group">
          <label>🤖 小Q的回答</label>
          <div style="padding:10px 12px;background:var(--bg-secondary);border-radius:8px;font-size:14px;color:var(--text-primary);line-height:1.7;max-height:300px;overflow-y:auto;">${escapeHtml(note.assistantReply)}</div>
        </div>
      `;
    }

    // 标签
    if (note.label) {
      bodyHtml += `<div style="margin-top:8px;"><span style="display:inline-block;padding:2px 10px;border-radius:10px;background:var(--accent);color:#fff;font-size:12px;">${escapeHtml(note.label)}</span></div>`;
    }

    modal.innerHTML = `
      <div class="modal-header">
        <h3>${typeIcon} ${typeLabel} · ${escapeHtml(bookTitle)}</h3>
        <button class="icon-btn close-btn" id="noteDetailClose">✕</button>
      </div>
      <div class="modal-body">
        ${bodyHtml}
      </div>
      <div class="modal-footer">
        <span style="font-size:12px;color:var(--text-muted);">第 ${note.page || '?'} 页 · ${formatDate(note.createdAt)}</span>
        <button class="btn danger-btn" id="noteDetailDelete" style="margin-left:auto;">🗑️ 删除</button>
      </div>
    `;

    overlay.appendChild(modal);
    document.body.appendChild(overlay);

    const close = () => overlay.remove();
    modal.querySelector('#noteDetailClose').onclick = close;
    overlay.onclick = (e) => { if (e.target === overlay) close(); };

    modal.querySelector('#noteDetailDelete').onclick = async () => {
      const ok = await confirmDialog('确定删除这条记录吗？');
      if (ok) {
        if (Storage && Storage.removeNote) Storage.removeNote(note.id);
        overlay.remove();
        // 刷新笔记列表
        const evt = new CustomEvent('notes-changed');
        document.dispatchEvent(evt);
      }
    };

    // 点击背景关闭
    overlay.onclick = (e) => {
      if (e.target === overlay) {
        overlay.remove();
      }
    };
  }

  // ════════════════════════════════════════════
  //  颜色相关
  // ════════════════════════════════════════════

  const HIGHLIGHT_COLORS = {
    yellow: { bg: '#FFF3CD', border: '#FFC107' },
    green: { bg: '#D4EDDA', border: '#28A745' },
    blue: { bg: '#CCE5FF', border: '#007BFF' },
    pink: { bg: '#F8D7DA', border: '#E83E8C' },
  };

  function getHighlightStyle(color) {
    return HIGHLIGHT_COLORS[color] || HIGHLIGHT_COLORS.yellow;
  }

  return {
    showNotification,
    showModal, hideModal, hideAllModals,
    confirmDialog, promptDialog,
    toggleTheme, initTheme,
    formatDate, formatDuration,
    escapeHtml, emojiToHtml,
    showSelectionToolbar, hideSelectionToolbar,
    showNoteEditor, showNoteDetail,
    getHighlightStyle, HIGHLIGHT_COLORS,
  };
})();

export default UI;
