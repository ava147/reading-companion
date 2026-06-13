/**
 * companions.js - 读书伴侣管理模块
 * 负责伴侣列表展示、增删改查、切换激活
 */
import Storage from './storage.js';
import UI from './ui.js';

const Companions = (() => {
  let activeCompanionId = localStorage.getItem('rc_active_companion') || 'xiaoq';

  /** 获取所有伴侣 */
  function getAll() {
    return Storage.getCompanions();
  }

  /** 获取当前激活的伴侣 */
  function getActive() {
    return Storage.getCompanion(activeCompanionId) || getAll()[0] || null;
  }

  /** 设置当前伴侣 */
  function setActive(id) {
    const companion = Storage.getCompanion(id);
    if (!companion) return false;
    activeCompanionId = id;
    localStorage.setItem('rc_active_companion', id);
    return true;
  }

  /** 渲染左侧伴侣列表 */
  function renderList() {
    const list = document.getElementById('companionsList');
    if (!list) return;
    const companions = getAll();
    list.innerHTML = companions.map(c => {
      const isActive = c.id === activeCompanionId;
      return `
        <div class="companion-card ${isActive ? 'active' : ''}" data-id="${c.id}">
          <div class="companion-avatar" style="background:${c.avatarColor || '#FFE4B5'}">
            ${c.emoji || '🐶'}
          </div>
          <div class="companion-info">
            <div class="companion-name">${c.name || '未命名'}</div>
            <div class="companion-desc">${c.model || '默认模型'}</div>
          </div>
          <button class="icon-btn small edit-companion-btn" data-id="${c.id}" title="编辑">✏️</button>
        </div>
      `;
    }).join('');

    // 绑定点击事件——切换伴侣
    list.querySelectorAll('.companion-card').forEach(card => {
      card.addEventListener('click', (e) => {
        if (e.target.closest('.edit-companion-btn')) return;
        const id = card.dataset.id;
        if (setActive(id)) {
          renderList();
          // 触发切换事件
          document.dispatchEvent(new CustomEvent('companion-changed', {
            detail: { companion: getActive() },
          }));
        }
      });
    });

    // 绑定编辑按钮
    list.querySelectorAll('.edit-companion-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.dataset.id;
        openEditor(id);
      });
    });

    // 更新聊天标题
    updateChatHeader();
  }

  /** 更新聊天窗口头部信息 */
  function updateChatHeader() {
    const info = document.getElementById('chatCompanionInfo');
    if (!info) return;
    const active = getActive();
    if (active) {
      info.textContent = `${active.emoji || '🐶'} ${active.name || '读书伴侣'}`;
    }
  }

  /** 打开伴侣编辑器 */
  function openEditor(id = null) {
    const isNew = !id;
    const companion = isNew ? {
      id: Storage.generateCompanionId(),
      name: '',
      emoji: '🐶',
      avatarColor: '#FFE4B5',
      systemPrompt: '',
      model: 'deepseek-chat',
      temperature: 0.8,
      maxTokens: 2000,
    } : Storage.getCompanion(id);

    if (!companion) return;

    document.getElementById('companionEditId').value = companion.id;
    document.getElementById('companionEditName').value = companion.name || '';
    document.getElementById('companionEditEmoji').value = companion.emoji || '🐶';
    document.getElementById('companionEditColor').value = companion.avatarColor || '#FFE4B5';
    document.getElementById('companionEditPrompt').value = companion.systemPrompt || '';
    document.getElementById('companionEditModel').value = companion.model || 'deepseek-chat';
    document.getElementById('companionEditTemp').value = companion.temperature ?? 0.8;
    document.getElementById('companionEditTokens').value = companion.maxTokens ?? 2000;

    document.getElementById('companionModalTitle').textContent = isNew ? '➕ 新建伴侣' : '✏️ 编辑伴侣';
    document.getElementById('deleteCompanionBtn').style.display = isNew ? 'none' : 'inline-block';

    UI.showModal('companionModal');
  }

  /** 保存伴侣 */
  function saveFromEditor() {
    const id = document.getElementById('companionEditId').value;
    const isNew = !Storage.getCompanion(id);
    const data = {
      id,
      name: document.getElementById('companionEditName').value.trim() || '未命名',
      emoji: document.getElementById('companionEditEmoji').value.trim() || '🐶',
      avatarColor: document.getElementById('companionEditColor').value || '#FFE4B5',
      systemPrompt: document.getElementById('companionEditPrompt').value.trim(),
      model: document.getElementById('companionEditModel').value.trim() || 'deepseek-chat',
      temperature: parseFloat(document.getElementById('companionEditTemp').value) || 0.8,
      maxTokens: parseInt(document.getElementById('companionEditTokens').value) || 2000,
    };

    if (isNew) {
      Storage.addCompanion(data);
    } else {
      Storage.updateCompanion(id, data);
    }

    Storage.syncToServer('companions');
    UI.hideModal('companionModal');
    renderList();
    UI.showNotification(isNew ? '✨ 新伴侣创建成功！' : '✅ 伴侣已更新', 'success');
  }

  /** 删除伴侣 */
  async function deleteCurrent() {
    const id = document.getElementById('companionEditId').value;
    if (getAll().length <= 1) {
      UI.showNotification('至少保留一个读书伴侣哦～', 'error');
      return;
    }
    const confirmed = await UI.confirmDialog('确定要删除这个伴侣吗？');
    if (!confirmed) return;

    Storage.removeCompanion(id);
    Storage.syncToServer('companions');
    UI.hideModal('companionModal');

    // 如果删除的是当前激活的，切换到第一个
    if (activeCompanionId === id) {
      const first = getAll()[0];
      if (first) setActive(first.id);
    }
    renderList();
    UI.showNotification('🗑️ 伴侣已删除', 'info');
  }

  /** 获取伴侣的简短描述 */
  function getShortDesc(companion) {
    if (!companion) return '';
    const prompt = companion.systemPrompt || '';
    return prompt.slice(0, 30) + (prompt.length > 30 ? '…' : '');
  }

  return {
    getAll, getActive, setActive,
    renderList, updateChatHeader,
    openEditor, saveFromEditor, deleteCurrent,
    getShortDesc,
  };
})();

export default Companions;
