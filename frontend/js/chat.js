/**
 * chat.js - AI 聊天系统模块
 * 支持流式输出、Markdown 渲染、DOMPurify 安全过滤、停止生成、重试
 */
import Storage from './storage.js';
import Api from './api.js';
import Companions from './companions.js';
import PDFReader from './pdf.js';
import UI from './ui.js';

const Chat = (() => {
  let messages = [];            // 消息历史
  let isStreaming = false;      // 是否正在流式输出
  let abortController = null;   // 用于取消请求
  let currentAssistantMsgEl = null; // 当前正在输出的消息 DOM 元素

  /** 确保头部存在 */
  function ensureHeader() {
    const container = document.getElementById('chatMessages');
    if (!container) return null;
    let header = document.getElementById('companionHeader');
    if (!header) {
      header = document.createElement('div');
      header.id = 'companionHeader';
      header.style.cssText = 'flex-shrink:0;padding:0 0 8px 0;border-bottom:1px solid var(--border-light);margin-bottom:8px;';
      container.insertBefore(header, container.firstChild);
    }
    return header;
  }

  /** 确保消息列表存在 */
  function ensureMessageList() {
    const container = document.getElementById('chatMessages');
    if (!container) return null;
    let list = document.getElementById('messageList');
    if (!list) {
      list = document.createElement('div');
      list.id = 'messageList';
      const header = document.getElementById('companionHeader');
      if (header && header.nextSibling) {
        container.insertBefore(list, header.nextSibling);
      } else if (header) {
        container.appendChild(list);
      } else {
        container.insertBefore(list, container.firstChild);
      }
    }
    return list;
  }

  /** 渲染消息列表(不触及头部) */
  function renderMessages() {
    const container = document.getElementById('chatMessages');
    if (!container) return;
    // 清除旧的陪读面板和引用卡片
    const panel = document.getElementById('companionPanel');
    if (panel) panel.remove();
    const quoteCard = document.getElementById('quoteCard');
    if (quoteCard) quoteCard.remove();

    // 确保头部和消息列表存在
    ensureHeader();
    const msgList = ensureMessageList();
    if (!msgList) return;

    // 如果有消息,隐藏引卡片提示
    const quoteHint = document.getElementById('quoteHint');
    if (quoteHint) quoteHint.style.display = messages.length > 0 ? 'none' : '';

    msgList.innerHTML = messages.map((msg, idx) => {
      if (msg.role === 'system') return '';

      const isUser = msg.role === 'user';
      const content = isUser
        ? UI.escapeHtml(msg.content)
        : renderMarkdown(msg.content);

      return `
        <div class="message ${isUser ? 'user' : 'assistant'}" data-index="${idx}">
          <div style="display:flex;align-items:flex-start;gap:4px;">
            <div style="flex:1;">
              ${!isUser ? '<div class="msg-header">🐶 读书伴侣</div>' : ''}
              <div class="msg-content${msg.isError ? ' msg-error' : ''}">${content}</div>
              ${msg.isError ? `<button class="retry-btn" data-index="${idx}">🔄 重试</button>` : ''}
            </div>
            <button class="delete-msg-btn" data-index="${idx}" title="删除此条">✕</button>
          </div>
        </div>
      `;
    }).join('');

    // 绑定重试按钮
    msgList.querySelectorAll('.retry-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.index);
        retryMessage(idx);
      });
    });

    // 绑定消息删除按钮
    msgList.querySelectorAll('.delete-msg-btn').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const idx = parseInt(btn.dataset.index);
        const msg = messages[idx];
        if (!msg) return;
        const ok = await UI.confirmDialog('确定删除这条消息吗?\n(不会影响已保存的笔记)');
        if (ok) {
          messages.splice(idx, 1);
          renderMessages();
        }
      });
    });

    // 自动滚动到底部
    autoScroll();

    // 更新头部信息(书名+时长)
    renderCompanionHeader();
  }

  /** 渲染 Markdown(安全过滤) */
  function renderMarkdown(text) {
    if (!text) return '';
    try {
      const html = marked.parse(text, { breaks: true, gfm: true });
      return DOMPurify.sanitize(html);
    } catch {
      return UI.escapeHtml(text || '');
    }
  }

  /** 追加一条消息并重新渲染 */
  function addMessage(role, content, extras = {}) {
    messages.push({
      role,
      content,
      timestamp: Date.now(),
      ...extras,
    });
    renderMessages();
  }

  /** 聊天面板自动滚动 */
  function autoScroll() {
    const container = document.getElementById('chatMessages');
    if (container) {
      setTimeout(() => {
        container.scrollTop = container.scrollHeight;
      }, 50);
    }
  }

  /** 显示打字指示器 */
  function showTyping() {
    const container = document.getElementById('chatMessages');
    if (!container) return;
    const el = document.createElement('div');
    el.className = 'typing-indicator';
    el.id = 'typingIndicator';
    el.innerHTML = '<span class="typing-dot"></span><span class="typing-dot"></span><span class="typing-dot"></span>';
    container.appendChild(el);
    autoScroll();
  }

  /** 移除打字指示器 */
  function hideTyping() {
    const el = document.getElementById('typingIndicator');
    if (el) el.remove();
  }

  /** 发送消息 */
  async function sendMessage(text) {
    if (!text || !text.trim()) return;
    const content = text.trim();

    // 检查 API Key
    const settings = Storage.getSettings();
    if (!settings.api_key && !settings.base_url) {
      UI.showNotification('请先在设置中填写 API 信息 📝', 'error', 4000);
      UI.showModal('settingsModal');
      return;
    }

    if (isStreaming) return;

    // 保存引用信息(在 pendingQuote 被消费之前)
    const pendingQuoteCopy = pendingQuote && pendingQuote.quote ? { ...pendingQuote } : null;

    // 如果存在 pending quote,自动构建带引用的完整消息
    let finalContent = content;
    if (pendingQuote && pendingQuote.quote) {
      const q = pendingQuote;
      const bookTitle = q.bookTitle || '';
      const page = q.page || 1;
      finalContent = `【当前阅读:《${bookTitle}》第 ${page} 页】\n【引用】"${q.quote}"\n${content}`;
      // 消费完毕
      const quoteCard = document.getElementById('quoteCard');
      if (quoteCard) quoteCard.remove();
      pendingQuote = null;
    }

    // 恢复引用信息(onDone 需要用)
    if (pendingQuoteCopy) pendingQuote = pendingQuoteCopy;

    // 添加用户消息
    addMessage('user', finalContent);

    // 清空输入框 + 重置占位符
    const input = document.getElementById('chatInput');
    if (input) {
      input.value = '';
      input.placeholder = '有什么想和小Q聊的吗?';
    }

    // 开始助手回复
    isStreaming = true;
    document.getElementById('sendBtn').style.display = 'none';
    document.getElementById('stopBtn').style.display = 'inline-block';

    // 显示打字指示器
    showTyping();

    // 创建 AbortController
    abortController = new AbortController();

    // 构建上下文信息
    const currentBookId = PDFReader.getCurrentBookId();
    let contextInfo = '';
    if (currentBookId) {
      const book = Storage.getBook(currentBookId);
      if (book) {
        const readPages = book.currentPage || 1;
        const totalPages = book.totalPages || '?';
        contextInfo = `《${book.title}》${book.author ? ' - ' + book.author : ''}\n已读:第 1~${readPages} 页 / 共 ${totalPages} 页`;
        // 检查是否有选中的文字
        const selectedText = PDFReader.getSelectedText();
        if (selectedText) {
          contextInfo += `\n当前页:第 ${readPages} 页\n选中文本:"${selectedText}"`;
        }
      }
    }

    // ════════════════════════════════════════════
    //  笔记检索增强:搜索相关笔记注入 AI 上下文
    // ════════════════════════════════════════════
    const companion = Companions.getActive();
    const apiMessages = [];

    // 构建系统级上下文(搜索增强)
    const systemContextLines = [];

    // 1. 当前阅读状态
    if (contextInfo) {
      systemContextLines.push(`【当前阅读】${contextInfo}`);
    }

    // 2. 三层知识检索(摘要→索引→全文回退)
    // 用用户输入作为关键词搜索,有引用时优先用引用文本
    let searchQuery = content;
    if (pendingQuote && pendingQuote.quote && pendingQuote.quote.length > 10) {
      searchQuery = pendingQuote.quote.slice(0, 150);
    }

    // 第一层+第二层:查知识库(摘要或索引)
    let knowledgeResult = Storage.searchKnowledge(searchQuery, { limit: 3 });

    if (knowledgeResult && knowledgeResult.source === 'summary') {
      // 🏆 命中摘要!最省 token
      const summaryText = knowledgeResult.items.map(s =>
        `- 💡 ${s.summary}`
      ).join('\n');
      systemContextLines.push(`【相关知识】\n以下是你之前讨论过的相关内容摘要(可直接参考):\n${summaryText}\n(如需更详细的内容可以追问)`);

    } else if (knowledgeResult && knowledgeResult.source === 'index') {
      // 🥈 命中索引→读原文片段
      const snippetText = knowledgeResult.items.map(s =>
        `- 📖 ${s.bookTitle ? '《' + s.bookTitle + '》' : ''}: "${s.snippet}"`
      ).join('\n');
      systemContextLines.push(`【相关笔记】\n${snippetText}`);

    } else {
      // 🥉 都没命中→回退全文搜索(只取 2 条最相关)
      const fallbackNotes = Storage.searchNotes(searchQuery, { limit: 2 });
      if (fallbackNotes.length > 0) {
        const noteText = fallbackNotes.map(n => {
          const icon = n.type === 'highlight' ? '🟨' : n.type === 'note' ? '📝' : '💬';
          const date = n.createdAt ? new Date(n.createdAt).toLocaleDateString('zh-CN') : '';
          const preview = (n.quote || n.note || '').slice(0, 100);
          return `- ${icon} ${n.bookTitle ? '《' + n.bookTitle + '》' : ''} (${date}): "${preview}"`;
        }).join('\n');
        systemContextLines.push(`【相关笔记】\n${noteText}`);
      }
    }

    // 3. 书架概览(精简书目列表)
    const allBooks = Storage.getBooks();
    if (allBooks.length > 0) {
      const bookList = allBooks.map(b => {
        const badge = b.status === 'reading' ? '(在读)' : b.status === 'finished' ? '(已读)' : b.status === 'want' ? '(想读)' : '';
        return `- 《${b.title}》${b.author ? ' - ' + b.author : ''} ${badge}`;
      }).join('\n');
      systemContextLines.push(`【书架】\n用户书架上的书籍:\n${bookList}`);
    }

    // 注入系统消息
    if (systemContextLines.length > 0) {
      apiMessages.push({
        role: 'system',
        content: `你是一个温暖的读书伴侣AI助手。请用自然易懂的语言回答用户的问题。\n\n${systemContextLines.join('\n\n')}\n\n注意事项:\n- 如果用户问及书中未读到的内容(如后面章节),可以基于你自身知识回答,但说明"具体请以原书内容为准"。\n- 如果用户问之前聊过的话题,查看下方的对话历史摘要保持连贯。\n\n---\n*回答结束时,请用以下格式输出 3~5 个最重要的关键词(覆盖回答的核心概念),这将帮助我建立知识索引记住这次讨论:*\n<!--keywords-->["关键词1","关键词2","关键词3"]<!--/keywords-->`
      });
    }

    // ════════════════════════════════════════════
    //  两级对话上下文管理
    //  超过 12 条→压缩早期为摘要,保留最近 8 条完整
    // ════════════════════════════════════════════

    // 添加上下文信息(如果有)
    if (contextInfo) {
      const contextMsg = `[用户当前阅读状态] ${contextInfo}`;
      apiMessages.push({ role: 'user', content: contextMsg });
    }

    if (messages.length > 12) {
      // 超过 6 轮对话→压缩前面部分
      const historyToSummarize = messages.slice(0, -8); // 前 N-8 条
      const summaryLines = [];
      for (const msg of historyToSummarize) {
        if (msg.role === 'system') continue;
        const prefix = msg.role === 'user' ? '🧑 用户' : '🐶 助手';
        const brief = (msg.content || '')
          .replace(/<[^>]+>/g, '')
          .replace(/<!--keywords-->.*?<!--\/keywords-->/gs, '')
          .slice(0, 120);
        summaryLines.push(`${prefix}:${brief}`);
      }
      apiMessages.push({
        role: 'system',
        content: `【对话历史摘要】\n以下是前面讨论的简要记录,请参考以保持连贯:\n${summaryLines.join('\n')}`
      });
      // 保留最近 4 轮(8 条)完整对话
      const recent = messages.slice(-8);
      for (const msg of recent) {
        if (msg.role !== 'system') {
          apiMessages.push({ role: msg.role, content: msg.content });
        }
      }
    } else {
      // 不超过 6 轮→全部保留,同时包含用户和 AI 回复
      const allMessages = messages.slice(-20);
      for (const msg of allMessages) {
        if (msg.role !== 'system') {
          apiMessages.push({ role: msg.role, content: msg.content });
        }
      }
    }

    try {
      // 准备消息 DOM 元素
      const container = document.getElementById('chatMessages');
      hideTyping();
      // 确保头部和消息列表存在
      ensureHeader();
      const msgList = ensureMessageList();

      const msgDiv = document.createElement('div');
      msgDiv.className = 'message assistant';
      msgDiv.innerHTML = '<div class="msg-header">🐶 读书伴侣</div><div class="msg-content" id="streamingContent"></div>';
      if (msgList) msgList.appendChild(msgDiv);
      currentAssistantMsgEl = msgDiv;
      autoScroll();

      let fullContent = '';

      await Api.chatStream({
        messages: apiMessages,
        companion: {
          ...companion,
          base_url: settings.base_url,
          api_key: settings.api_key,
          model: settings.model || companion?.model || 'deepseek-chat',
        },
        signal: abortController.signal,
        onDelta: (delta) => {
          fullContent += delta;
          const contentEl = document.getElementById('streamingContent');
          if (contentEl) {
            // 过滤掉关键词标记(不让用户看到)
            const displayContent = fullContent.replace(/<!--keywords-->.*?(<!--\/keywords-->|$)/, '');
            contentEl.innerHTML = renderMarkdown(displayContent);
            autoScroll();
          }
        },
        onError: (error) => {
          console.warn('Chat API error:', error);
          hideTyping();
          const contentEl = document.getElementById('streamingContent');
          if (contentEl) {
            contentEl.innerHTML = `<span class="msg-error">${UI.escapeHtml(error)}</span>`;
          }
          // 添加错误消息到记录
          messages.push({
            role: 'assistant',
            content: error,
            timestamp: Date.now(),
            isError: true,
          });
          if (currentAssistantMsgEl) {
            currentAssistantMsgEl.remove();
          }
          renderMessages();
        },
        onDone: () => {
          hideTyping();
          if (fullContent) {
            // ═══ 从回答中提取 AI 关键词 ═══
            let aiKeywords = [];
            const kwMatch = fullContent.match(/<!--keywords-->\s*(\[.*?\])\s*<!--\/keywords-->/);
            if (kwMatch) {
              try { aiKeywords = JSON.parse(kwMatch[1]); } catch {}
            }
            // 过滤关键词标记,保存干净的回答
            const cleanContent = fullContent.replace(/<!--keywords-->.*?<!--\/keywords-->/s, '').trim();

            // 保存到消息历史(干净的版本)
            messages.push({
              role: 'assistant',
              content: cleanContent,
              timestamp: Date.now(),
            });

            // 保存讨论到永久笔记系统
            const savedQuote = pendingQuote;
            const userMsgContent = messages.length >= 2 ? messages[messages.length - 2]?.content : '';
            const isSummary = userMsgContent && (userMsgContent.includes('总结') || userMsgContent.includes('summary'));
            const isAnalysis = userMsgContent && (userMsgContent.includes('分析') || userMsgContent.includes('这段'));
            const currentBookId = PDFReader.getCurrentBookId();

            // 有选中文字 → 保存带引用的讨论
            if (savedQuote && savedQuote.quote) {
              if (savedQuote.bookId) {
                Storage.addNote({
                  type: 'discussion',
                  bookId: savedQuote.bookId,
                  quote: savedQuote.quote,
                  assistantReply: cleanContent.slice(0, 2000),
                  page: savedQuote.page || 1,
                  label: isSummary ? 'AI总结' : (isAnalysis ? '讨论' : '讨论'),
                });
              }
            } else if (currentBookId) {
              // 没有选中文字但在读书 → 以当前页为上下文保存讨论
              const book = Storage.getBook(currentBookId);
              const quoteText = userMsgContent ? userMsgContent.slice(0, 300) : '';
              Storage.addNote({
                type: 'discussion',
                bookId: currentBookId,
                quote: quoteText,
                assistantReply: cleanContent.slice(0, 2000),
                page: (book ? book.currentPage : 1) || 1,
                label: isSummary ? 'AI总结' : '讨论',
              });
            } else {
              // 没有在读书 → 保存为全局讨论
              Storage.addNote({
                type: 'discussion',
                bookId: '_general',
                quote: userMsgContent ? userMsgContent.slice(0, 300) : '',
                assistantReply: cleanContent.slice(0, 2000),
                page: 1,
                label: isSummary ? 'AI总结' : '讨论',
              });
            }

            // ═══ AI 知识提炼:提取摘要 + 存储知识库 ═══
            if (aiKeywords.length > 0) {
              // 摘取回答的前 1-2 句话作为摘要
              const summarySentences = cleanContent
                .split(/[。!?\n]/)
                .filter(s => s.trim().length > 5)
                .slice(0, 2)
                .join('。') + '。';
              const summary = summarySentences.length > 300 ? summarySentences.slice(0, 300) + '...' : summarySentences;

              // 收集本次引用的笔记 ID
              const referencedNoteIds = [];
              const quoteBookId = savedQuote?.bookId || (currentBookId ? PDFReader.getCurrentBookId() : null);
              if (quoteBookId) {
                const notes = Storage.getNotes(quoteBookId);
                if (savedQuote?.quote) {
                  const matched = notes.find(n => n.quote === savedQuote.quote);
                  if (matched) referencedNoteIds.push(matched.id);
                }
              }

              Storage.addKnowledgeSummary(aiKeywords, summary, referencedNoteIds);
            }

            // 刷新正文标记
            setTimeout(() => { try { PDFReader.restoreHighlights(); } catch {} }, 100);

            // 在陪读面板中显示引用+回答
            const lastMsg = messages[messages.length - 2];
            showDiscussionView(savedQuote || (lastMsg ? lastMsg.content : ''), cleanContent);
            // 消费 pendingQuote
            pendingQuote = null;
          }
          currentAssistantMsgEl = null;
          isStreaming = false;
          document.getElementById('sendBtn').style.display = 'inline-block';
          document.getElementById('stopBtn').style.display = 'none';
          abortController = null;
          // 更新陪读面板上下文
          updateContextHint();
        },
      });
    } catch (err) {
      hideTyping();
      if (err.name !== 'AbortError') {
        UI.showNotification('发送失败: ' + err.message, 'error');
      }
      isStreaming = false;
      document.getElementById('sendBtn').style.display = 'inline-block';
      document.getElementById('stopBtn').style.display = 'none';
      currentAssistantMsgEl = null;
    }
  }

  /** 停止生成 */
  function stopStreaming() {
    if (abortController) {
      abortController.abort();
      abortController = null;
    }
    hideTyping();
    if (currentAssistantMsgEl) {
      currentAssistantMsgEl.remove();
      currentAssistantMsgEl = null;
    }
    isStreaming = false;
    document.getElementById('sendBtn').style.display = 'inline-block';
    document.getElementById('stopBtn').style.display = 'none';
  }

  /** 重试某条消息 */
  function retryMessage(index) {
    const msg = messages[index];
    if (!msg || msg.role === 'user') return;

    // 找到上一条用户消息
    let userMsgIdx = -1;
    for (let i = index - 1; i >= 0; i--) {
      if (messages[i].role === 'user') {
        userMsgIdx = i;
        break;
      }
    }

    if (userMsgIdx === -1) return;

    // 删除当前和之后的消息
    messages = messages.slice(0, index);

    // 清空消息列表（保留头部）
    const msgList = document.getElementById('messageList');
    if (msgList) msgList.innerHTML = '';
    renderMessages();

    // 重新发送
    sendMessage(messages[userMsgIdx].content);
  }

  /** 陪读面板状态管理 */
  let pendingQuote = null;

  /**
   * 清空消息列表,保留头部
   */
  function clearChat() {
    messages = [];
    pendingQuote = null;
    const msgList = document.getElementById('messageList');
    if (msgList) msgList.innerHTML = '';
    // 移除旧面板/卡片
    const panel = document.getElementById('companionPanel');
    if (panel) panel.remove();
    const quoteCard = document.getElementById('quoteCard');
    if (quoteCard) quoteCard.remove();
    const quoteHint = document.getElementById('quoteHint');
    if (quoteHint) quoteHint.remove();
    // 更新头部
    renderCompanionHeader();
    resetInputPlaceholder();
  }

  /** 重置输入框占位符和内容 */
  function resetInputPlaceholder() {
    const input = document.getElementById('chatInput');
    if (input) {
      input.placeholder = '';
      input.value = '';
    }
  }

  /**
   * 渲染陪读头部(固定显示,永不消失)
   * 显示:伴侣头像 + 书名 + 今日时长 + 累计时长
   */
  function renderCompanionHeader() {
    ensureHeader();
    const header = document.getElementById('companionHeader');
    if (!header) return;

    const companion = Companions.getActive();
    const bookId = PDFReader.getCurrentBookId();
    const book = bookId ? Storage.getBook(bookId) : null;

    let html = `<div style="display:flex;align-items:center;gap:10px;">`;
    html += `<span style="font-size:20px;">${companion ? companion.emoji : '🐶'}</span>`;
    html += `<span style="font-weight:600;font-size:14px;color:var(--text-secondary);">${companion ? companion.name : '小Q'} · 陪读助手</span>`;
    html += `</div>`;

    if (book) {
      // 按书计算今日时长
      const today = new Date().toISOString().slice(0, 10);
      const dailyBooks = Storage.getDailyBookRecords();
      const todayRecords = dailyBooks[today] || [];
      const bookToday = todayRecords.find(r => r.bookId === book.id);
      const bookTodayMinutes = bookToday ? bookToday.minutes : 0;
      // 累计时长
      const bookTotalMinutes = Storage.getBookTotalMinutes(book.id);

      html += `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:4px;font-size:12px;color:var(--text-muted);">`;
      html += `<span>📖 ${UI.escapeHtml(book.title)} · 第 ${book.currentPage || 1}${book.totalPages ? '/' + book.totalPages : ''} 页</span>`;
      html += `<span style="color:var(--accent);">📅 今日 ${UI.formatDuration(bookTodayMinutes)}</span>`;
      if (bookTotalMinutes > 0) {
        html += `<span>📚 累计 ${UI.formatDuration(bookTotalMinutes)}</span>`;
      }
      html += `</div>`;
    }

    header.innerHTML = html;
  }

  /**
   * 渲染完整的陪读面板(首次打开时显示的完整页面)
   * 包括:头部 + 最近讨论 + 温柔提示
   */
  function renderCompanionPanel() {
    renderCompanionHeader();

    const container = document.getElementById('chatMessages');
    if (!container) return;

    // 如果已经有消息,不覆盖
    if (messages.length > 0) return;

    // 清除旧面板
    const old = document.getElementById('companionPanel');
    if (old) old.remove();

    const bookId = PDFReader.getCurrentBookId();
    const book = bookId ? Storage.getBook(bookId) : null;

    const panel = document.createElement('div');
    panel.id = 'companionPanel';

    let html = '';

    if (book) {
      // ── 小Q的温柔提示 ──
      html += `
        <div style="padding:16px 0 8px;text-align:center;">
          <div style="font-size:13px;color:var(--text-muted);line-height:1.6;">
            💭 选中一段喜欢的文字,<br>或者有看不懂的地方,<br>我会陪你一起读。
          </div>
        </div>
      `;

      // ── 分隔线 ──
      html += `<div style="border-top:1px solid var(--border-color);margin:4px 0 12px;"></div>`;

      // ── 最近讨论(划线/想法) ──
      const bookNotes = Storage.getNotes(book.id);
      const recentNotes = bookNotes.slice(-3).reverse();

      if (recentNotes.length > 0) {
        html += `<div style="font-size:12px;font-weight:600;color:var(--text-secondary);margin-bottom:8px;">📌 最近讨论</div>`;
        recentNotes.forEach(n => {
          const icon = n.type === 'highlight' ? '🟨' : n.type === 'note' ? '📝' : '💬';
          const preview = (n.quote || n.note || '').slice(0, 40);
          html += `
            <div style="font-size:12px;color:var(--text-muted);padding:6px 0;border-bottom:1px solid var(--border-light);">
              ${icon} ${UI.escapeHtml(preview)}${preview.length >= 40 ? '...' : ''}
            </div>
          `;
        });
      } else {
        html += `
          <div style="font-size:12px;color:var(--text-muted);text-align:center;padding:8px 0 16px;">
            📌 还没有讨论内容<br>
            <span style="font-size:11px;">选中文字,开始你的第一条笔记吧</span>
          </div>
        `;
      }
    } else {
      // ── 没有打开书 ──
      html += `
        <div style="text-align:center;padding:24px 0;">
          <div style="font-size:13px;color:var(--text-secondary);line-height:1.6;">
            打开一本书<br>选中一段文字<br>小Q就能陪你一起读了 ✨
          </div>
        </div>
      `;
    }

    panel.innerHTML = html;
    container.appendChild(panel);
  }

  /** 更新上下文提示 + 刷新陪读头部 */
  function updateContextHint() {
    // 更新底部提示
    const hint = document.getElementById('chatContextHint');
    if (!hint) return;
    const bookId = PDFReader.getCurrentBookId();
    if (bookId) {
      const book = Storage.getBook(bookId);
      if (book) {
        hint.textContent = `📖 ${book.title} · 第 ${book.currentPage || 1} 页`;
      }
    } else {
      hint.textContent = '';
    }
    // 刷新头部
    renderCompanionHeader();
  }

  // ════════════════════════════════════════════
  //  第二阶段:Quote 发送 & 聊天模式
  // ════════════════════════════════════════════

  /**
   * 选中文字后调用：预填输入框，不动消息列表
   */
  function showQuoteCard(quote) {
    if (!quote || !quote.quote) return;
    pendingQuote = quote;

    // 打开聊天弹窗
    const popup = document.getElementById('chatPopup');
    if (popup && popup.style.display === 'none') {
      popup.style.display = 'flex';
      // 确保头部存在
      ensureHeader();
      renderCompanionHeader();
      renderMessages();
      setTimeout(() => { autoScroll(); }, 100);
    }

    // 如果没有任何消息，在消息列表前显示引用提示
    if (messages.length === 0) {
      const container = document.getElementById('chatMessages');
      if (!container) return;
      let quoteHint = document.getElementById('quoteHint');
      if (!quoteHint) {
        quoteHint = document.createElement('div');
        quoteHint.id = 'quoteHint';
        const header = document.getElementById('companionHeader');
        if (header && header.nextSibling) {
          container.insertBefore(quoteHint, header.nextSibling);
        } else {
          container.appendChild(quoteHint);
        }
      }
      quoteHint.style.cssText = 'padding:12px;margin-bottom:8px;background:var(--bg-secondary);border-radius:8px;border-left:3px solid var(--accent);';
      quoteHint.innerHTML = `
        <div style="font-size:12px;color:var(--text-muted);margin-bottom:6px;">📌 选中了这段文字</div>
        <div style="font-size:14px;color:var(--text-primary);line-height:1.7;">
          "${UI.escapeHtml(quote.quote.slice(0, 200))}"
        </div>
      `;
      // 清除旧的陪读面板
      const panel = document.getElementById('companionPanel');
      if (panel) panel.remove();
    }

    // 预填输入框
    const input = document.getElementById('chatInput');
    if (input) {
      input.placeholder = '帮我分析这段…';
      input.value = '帮我分析这段';
      input.focus();
      input.setSelectionRange(0, input.value.length);
    }
  }

  /**
   * 显示讨论结果——直接渲染消息列表，不再覆盖
   */
  function showDiscussionView(quote, reply) {
    // 不需要额外操作，消息已经在 messages 数组里了
    // renderMessages() 会被其他地方调用
    renderMessages();
  }

  let chatMode = 'reading';

  /**
   * 发送引用给小Q讨论--自动携带上下文
   */
  function sendQuote(quote, customMessage) {
    const q = quote || pendingQuote;
    const text = q?.quote || q;
    if (!text) return;

    const bookTitle = q.bookTitle || '';
    const page = q.page || 1;
    const userMsg = customMessage || '帮我分析这段';
    const msg = `【当前阅读:《${bookTitle}》第 ${page} 页】\n【引用】"${text}"\n${userMsg}`;

    // quote 卡片由 sendMessage 内部消费 pendingQuote
    const quoteCard = document.getElementById('quoteCard');
    if (quoteCard) quoteCard.remove();

    sendMessage(msg);
    setChatMode('companion');
  }

  /** 切换聊天模式(浮动图标模式) */
  function setChatMode(mode) {
    chatMode = mode;
    if (mode === 'companion') {
      const popup = document.getElementById('chatPopup');
      if (popup) {
        popup.style.display = 'flex';
        renderMessages();
        updateContextHint();
        setTimeout(() => { autoScroll(); }, 100);
      }
    }
  }

  /** 发送 AI 摘要请求 */
  function sendSummary(quote, mode) {
    // mode: 'selection' | 'chapter' | 'daily'
    if (mode === 'selection') {
      // 直接设置 pendingQuote,让 sendMessage 处理引用保存
      pendingQuote = quote;
      // 打开聊天弹窗
      const popup = document.getElementById('chatPopup');
      if (popup && popup.style.display === 'none') {
        popup.style.display = 'flex';
        renderMessages();
      }
      const msg = `请用 100~200 字总结下面这段文字的核心内容:\n\n> ${quote.quote}`;
      sendMessage(msg);
    } else if (mode === 'chapter') {
      const book = Storage.getBook(quote.bookId);
      const title = book ? book.title : '';
      const msg = `我在阅读《${title}》第 ${quote.page} 页附近的内容,请用 300 字以内总结这一部分的核心内容。`;
      sendMessage(msg);
    } else if (mode === 'daily') {
      const book = Storage.getBook(quote.bookId);
      const title = book ? book.title : '';
      const stats = Storage.getStats();
      const today = new Date().toISOString().slice(0, 10);
      const todayMinutes = stats.dailyRecords?.[today] || 0;
      const msg = `📚 今日阅读小结\n\n阅读:《${title}》\n时长:${UI.formatDuration(todayMinutes)}\n\n请帮我总结今天阅读的内容,包括主要内容、值得思考的点,语气温暖一些~`;
      sendMessage(msg);
    }
  }

  /** 初始化 */
  /** 使元素可拖拽 */
  function makeDraggable(el, handle) {
    let x1 = 0, y1 = 0, x2 = 0, y2 = 0;
    const onMouseDown = (e) => {
      e.preventDefault();
      x1 = e.clientX;
      y1 = e.clientY;
      document.addEventListener('mousemove', onMouseMove);
      document.addEventListener('mouseup', onMouseUp);
    };
    const onMouseMove = (e) => {
      x2 = x1 - e.clientX;
      y2 = y1 - e.clientY;
      x1 = e.clientX;
      y1 = e.clientY;
      el.style.top = (el.offsetTop - y2) + 'px';
      el.style.left = (el.offsetLeft - x2) + 'px';
    };
    const onMouseUp = () => {
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
    };
    (handle || el).addEventListener('mousedown', onMouseDown);
  }

  function init() {
    // 浮动图标 → 点击切换弹窗
    const floatingChar = document.getElementById('floatingChar');
    const chatPopup = document.getElementById('chatPopup');
    if (floatingChar) {
      makeDraggable(floatingChar);
      floatingChar.addEventListener('click', () => {
        if (chatPopup) {
          const isOpen = chatPopup.style.display !== 'none';
          chatPopup.style.display = isOpen ? 'none' : 'flex';
          if (!isOpen) {
            renderMessages();
            updateContextHint();
            setTimeout(() => { autoScroll(); }, 100);
          }
        }
      });
    }

    // 弹窗可拖拽(拖拽标题栏)
    const popupHeader = document.getElementById('chatPopupHeader');
    if (chatPopup && popupHeader) {
      makeDraggable(chatPopup, popupHeader);
    }

    // 关闭弹窗
    document.getElementById('chatPopupClose')?.addEventListener('click', () => {
      if (chatPopup) chatPopup.style.display = 'none';
    });

    // 发送消息
    document.getElementById('sendBtn')?.addEventListener('click', () => {
      const input = document.getElementById('chatInput');
      if (input) sendMessage(input.value);
    });

    // Enter 发送(Shift+Enter 换行)
    document.getElementById('chatInput')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        const input = e.target;
        sendMessage(input.value);
      }
    });

    // 停止生成
    document.getElementById('stopBtn')?.addEventListener('click', stopStreaming);

    // 清空对话
    document.getElementById('clearChatBtn')?.addEventListener('click', async () => {
      const ok = await UI.confirmDialog('确定要清空当前对话吗?');
      if (ok) clearChat();
    });

    // 选中文字讨论(旧右键菜单,保留兼容)
    document.getElementById('discussSelectedBtn')?.addEventListener('click', () => {
      const selection = window.getSelection();
      const text = selection?.toString().trim();
      if (text) {
        document.getElementById('contextMenu').style.display = 'none';
        sendMessage('我选中了这段文字:"' + text + '",帮我解释一下~');
        selection.removeAllRanges();
      }
    });

    // 监听伴侣切换,刷新陪读面板
    document.addEventListener('companion-changed', () => {
      clearChat();
      updateContextHint();
    });

    // 监听页面切换,更新上下文提示
    document.addEventListener('page-changed', updateContextHint);

    // 添加欢迎消息
    clearChat();
  }

  return {
    init, sendMessage, stopStreaming,
    clearChat, addMessage, renderMessages,
    updateContextHint,
    sendQuote, sendSummary, setChatMode, showQuoteCard,
  };
})();

export default Chat;
