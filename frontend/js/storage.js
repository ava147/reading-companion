/**
 * storage.js - 本地数据存储模块
 * 负责将应用数据持久化到 localStorage 和 JSON 文件（通过 API）
 */
const Storage = (() => {
  // ── 存储键名 ──
  const KEYS = {
    BOOKS: 'rc_books',
    COMPANIONS: 'rc_companions',
    NOTES: 'rc_notes',
    STATS: 'rc_stats',
    SETTINGS: 'rc_settings',
    KNOWLEDGE_INDEX: 'rc_knowledge_index',
    KNOWLEDGE_SUMMARIES: 'rc_knowledge_summaries',
  };

  // ── 缓存（避免频繁序列化） ──
  let cache = {};

  /** 从 localStorage 读取并解析 JSON */
  function _load(key, fallback = null) {
    if (cache[key] !== undefined) return cache[key];
    try {
      const raw = localStorage.getItem(key);
      cache[key] = raw ? JSON.parse(raw) : fallback;
    } catch {
      cache[key] = fallback;
    }
    return cache[key];
  }

  /** 写入 localStorage 并更新缓存 */
  function _save(key, data) {
    cache[key] = data;
    try {
      localStorage.setItem(key, JSON.stringify(data));
    } catch (e) {
      console.warn('Storage save failed:', e);
    }
  }

  // ── 书籍操作 ──
  function getBooks() {
    return _load(KEYS.BOOKS, []);
  }

  function saveBooks(books) {
    _save(KEYS.BOOKS, books);
  }

  function getBook(id) {
    return getBooks().find(b => b.id === id) || null;
  }

  function addBook(book) {
    const books = getBooks();
    books.push(book);
    saveBooks(books);
    return book;
  }

  function updateBook(id, updates) {
    const books = getBooks();
    const idx = books.findIndex(b => b.id === id);
    if (idx === -1) return null;
    books[idx] = { ...books[idx], ...updates, updatedAt: Date.now() };
    saveBooks(books);
    return books[idx];
  }

  function removeBook(id) {
    const books = getBooks().filter(b => b.id !== id);
    saveBooks(books);
  }

  function findBooks(query) {
    const books = getBooks();
    if (!query) return books;
    const q = query.toLowerCase();
    return books.filter(b =>
      b.title.toLowerCase().includes(q) ||
      (b.author && b.author.toLowerCase().includes(q))
    );
  }

  function getBooksByStatus(status) {
    return getBooks().filter(b => b.status === status);
  }

  /** 按条件排序书籍 */
  function sortBooks(books, sortBy = 'recent') {
    const sorted = [...books];
    switch (sortBy) {
      case 'recent':
        sorted.sort((a, b) => (b.lastReadAt || b.updatedAt) - (a.lastReadAt || a.updatedAt));
        break;
      case 'created':
        sorted.sort((a, b) => b.createdAt - a.createdAt);
        break;
      case 'progress':
        sorted.sort((a, b) => b.progress - a.progress);
        break;
      case 'title':
        sorted.sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'));
        break;
    }
    return sorted;
  }

  function generateBookId() {
    return 'book_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  // ── 伴侣操作 ──
  function getCompanions() {
    return _load(KEYS.COMPANIONS, []);
  }

  function saveCompanions(companions) {
    _save(KEYS.COMPANIONS, companions);
  }

  function getCompanion(id) {
    return getCompanions().find(c => c.id === id) || null;
  }

  function addCompanion(companion) {
    const list = getCompanions();
    list.push(companion);
    saveCompanions(list);
    return companion;
  }

  function updateCompanion(id, updates) {
    const list = getCompanions();
    const idx = list.findIndex(c => c.id === id);
    if (idx === -1) return null;
    list[idx] = { ...list[idx], ...updates };
    saveCompanions(list);
    return list[idx];
  }

  function removeCompanion(id) {
    const list = getCompanions().filter(c => c.id !== id);
    saveCompanions(list);
  }

  function generateCompanionId() {
    return 'comp_' + Date.now().toString(36);
  }

  // ── 笔记操作（支持 highlight / note / discussion 三种类型） ──
  function getNotes(bookId = null) {
    const notes = _load(KEYS.NOTES, []);
    return bookId ? notes.filter(n => n.bookId === bookId) : notes;
  }

  function saveNotes(notes) {
    _save(KEYS.NOTES, notes);
  }

  function generateNoteId() {
    return 'note_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  }

  /** 添加一条笔记（划线/想法/讨论） */
  function addNote(data) {
    const notes = getNotes();
    const note = {
      id: generateNoteId(),
      createdAt: Date.now(),
      ...data,
    };
    notes.push(note);
    saveNotes(notes);
    syncToServer('notes');
    // 自动建立知识索引
    indexNoteForKnowledge(note);
    return note;
  }

  /** 更新笔记 */
  function updateNote(id, updates) {
    const notes = getNotes();
    const idx = notes.findIndex(n => n.id === id);
    if (idx === -1) return null;
    notes[idx] = { ...notes[idx], ...updates };
    saveNotes(notes);
    return notes[idx];
  }

  /** 删除笔记 */
  function removeNote(id) {
    saveNotes(getNotes().filter(n => n.id !== id));
  }

  /** 按类型获取笔记 */
  function getNotesByType(type, bookId = null) {
    return getNotes(bookId).filter(n => n.type === type);
  }

  /** 获取某本书的高亮（用于恢复划线） */
  function getHighlightsForBook(bookId) {
    return getNotes(bookId).filter(n => n.type === 'highlight' && n.quote);
  }

  /** 获取笔记统计（用于展示） */
  function getNoteStats(bookId) {
    const notes = getNotes(bookId);
    return {
      highlights: notes.filter(n => n.type === 'highlight').length,
      notes: notes.filter(n => n.type === 'note').length,
      discussions: notes.filter(n => n.type === 'discussion').length,
      total: notes.length,
    };
  }

  // ── 笔记全文搜索（用于 AI 检索增强） ──

  /**
   * 全文搜索笔记（搜索 quote, note, assistantReply, label 字段）
   * @param {string} query - 搜索关键词
   * @param {Object} [options] - 可选参数
   * @param {string} [options.bookId] - 限定某本书
   * @param {number} [options.limit=10] - 返回上限
   * @returns {Array} 匹配的笔记（按匹配度+时间排序）
   */
  function searchNotes(query, options = {}) {
    if (!query || !query.trim()) return [];
    const q = query.toLowerCase().trim();
    const notes = getNotes(options.bookId || null);
    const bookMap = {};
    for (const b of getBooks()) bookMap[b.id] = b.title;

    const results = [];

    for (const note of notes) {
      let matchCount = 0;

      // 在所有文本字段中搜索，引用权重更高
      const fields = [
        { key: 'quote', weight: 2 },
        { key: 'note', weight: 1 },
        { key: 'assistantReply', weight: 1 },
        { key: 'label', weight: 0.5 },
      ];

      for (const f of fields) {
        if (note[f.key] && note[f.key].toLowerCase().includes(q)) {
          matchCount += f.weight;
        }
      }

      if (matchCount > 0) {
        const bookTitle = note.bookId === '_general' ? '全局讨论' : (bookMap[note.bookId] || '未知书目');
        const typeLabel = note.type === 'highlight' ? '划线' : note.type === 'note' ? '想法' : '讨论';

        results.push({
          ...note,
          bookTitle,
          typeLabel,
          matchScore: matchCount,
        });
      }
    }

    // 匹配度优先 → 时间倒序
    results.sort((a, b) => {
      if (b.matchScore !== a.matchScore) return b.matchScore - a.matchScore;
      return (b.createdAt || 0) - (a.createdAt || 0);
    });

    return results.slice(0, options.limit || 10);
  }

  /**
   * 获取最近的笔记摘要（用于 AI 系统上下文）
   * @param {number} [limit=8] - 返回条数
   * @returns {string} 格式化的笔记文本
   */
  function getRecentNotesSummary(limit = 8) {
    const notes = getNotes();
    const bookMap = {};
    for (const b of getBooks()) bookMap[b.id] = b.title;

    const recent = [...notes]
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
      .slice(0, limit);

    if (recent.length === 0) return '';

    return recent.map(n => {
      const bookTitle = n.bookId === '_general' ? '全局讨论' : (bookMap[n.bookId] || '');
      const typeIcon = n.type === 'highlight' ? '🟨' : n.type === 'note' ? '📝' : '💬';
      const preview = (n.quote || n.note || '').slice(0, 120);
      const date = n.createdAt ? new Date(n.createdAt).toLocaleDateString('zh-CN') : '';
      const label = n.label ? ` [${n.label}]` : '';
      return `${typeIcon} ${bookTitle ? '《' + bookTitle + '》' : ''}${label} ${date}: "${preview}"`;
    }).join('\n');
  }

  // ════════════════════════════════════════════════════════════
  //  知识索引系统（三层检索：摘要→索引→全文回退）
  //   第一层: AI 提炼过的知识摘要（≈50 token，最快）
  //   第二层: 关键词→笔记 ID 索引（≈200 token，原文直引）
  //   第三层: 全文搜索回退（≈400 token，兜底）
  // ════════════════════════════════════════════════════════════

  /** 获取关键词→笔记ID 倒排索引 */
  function getKnowledgeIndex() {
    return _load(KEYS.KNOWLEDGE_INDEX, {});
  }

  function saveKnowledgeIndex(idx) {
    _save(KEYS.KNOWLEDGE_INDEX, idx);
  }

  /** 获取 AI 提炼的知识摘要列表 */
  function getKnowledgeSummaries() {
    return _load(KEYS.KNOWLEDGE_SUMMARIES, []);
  }

  function saveKnowledgeSummaries(ss) {
    _save(KEYS.KNOWLEDGE_SUMMARIES, ss);
  }

  /**
   * 从文本中提取高质量关键词（书名号、引号内的内容）
   */
  function extractIndexKeywords(text) {
    if (!text) return [];
    const words = new Set();
    // 书名号《》→ 书名人名
    const bookRefs = text.match(/《([^》]+)》/g);
    if (bookRefs) bookRefs.forEach(m => words.add(m));
    // 引号内的 2~15 字内容 → 术语
    const quoted = text.match(/[""「]([^""」]{2,15})[""」]/g);
    if (quoted) quoted.forEach(m => words.add(m.replace(/[""「」]/g, '')));
    return [...words].filter(w => w.length >= 2);
  }

  /**
   * 从所有笔记重建倒排索引
   * 关键词 → [noteId1, noteId2, ...]
   */
  function rebuildKnowledgeIndex() {
    const notes = getNotes();
    const index = {};
    for (const note of notes) {
      const textToIndex = note.quote || note.note || note.assistantReply || '';
      if (!textToIndex && !note.label) continue;
      const keywords = extractIndexKeywords(textToIndex);
      if (note.label) keywords.push(note.label);
      for (const kw of [...new Set(keywords)]) {
        if (!index[kw]) index[kw] = [];
        if (!index[kw].includes(note.id)) index[kw].push(note.id);
      }
    }
    saveKnowledgeIndex(index);
    return index;
  }

  /**
   * 为单条笔记建立关键词索引
   */
  function indexNoteForKnowledge(note) {
    if (!note) return;
    const index = getKnowledgeIndex();
    const textToIndex = note.quote || note.note || note.assistantReply || '';
    if (!textToIndex && !note.label) return;
    const keywords = extractIndexKeywords(textToIndex);
    if (note.label) keywords.push(note.label);
    for (const kw of [...new Set(keywords)]) {
      if (!index[kw]) index[kw] = [];
      if (!index[kw].includes(note.id)) index[kw].push(note.id);
    }
    saveKnowledgeIndex(index);
  }

  /**
   * 新增一条 AI 提炼的知识摘要（第一层检索）
   * @param {string[]} keywords - AI 提取的关键词
   * @param {string} summary - AI 提炼的 1-3 句摘要
   * @param {string[]} noteIds - 关联的笔记 ID
   */
  function addKnowledgeSummary(keywords, summary, noteIds = []) {
    if (!keywords || keywords.length === 0) return false;
    const summaries = getKnowledgeSummaries();
    // 查找是否有相同关键词的已有条目
    const existing = summaries.find(s =>
      s.keywords.some(k => keywords.includes(k))
    );
    if (existing) {
      // 合并：更新摘要，追加关键词和 noteId
      existing.summary = summary;
      existing.lastAccess = Date.now();
      for (const nid of noteIds) {
        if (!existing.noteIds.includes(nid)) existing.noteIds.push(nid);
      }
      for (const kw of keywords) {
        if (!existing.keywords.includes(kw)) existing.keywords.push(kw);
      }
    } else {
      summaries.push({
        id: 'ks_' + Date.now().toString(36),
        keywords,
        summary,
        noteIds,
        createdAt: Date.now(),
        accessedCount: 1,
        lastAccess: Date.now(),
      });
    }
    saveKnowledgeSummaries(summaries);
    return true;
  }

  /**
   * 三层知识检索：摘要→索引→全文回退
   * @param {string} query - 搜索关键词
   * @param {Object} [options]
   * @param {number} [options.limit=3]
   * @returns {{ source: string, items: Array } | null}
   *   source='summary' | 'index' | null（=需回退全文）
   */
  function searchKnowledge(query, options = {}) {
    if (!query || !query.trim()) return { source: 'none', items: [] };
    const q = query.toLowerCase().trim();
    const limit = options.limit || 3;

    // ── 第一层：AI 知识摘要检索 ──
    const summaries = getKnowledgeSummaries();
    const matchedSummaries = [];
    for (const s of summaries) {
      let score = 0;
      for (const kw of s.keywords) {
        if (kw.toLowerCase().includes(q) || q.includes(kw.toLowerCase())) {
          score += 2;
        }
      }
      if (s.summary && s.summary.toLowerCase().includes(q)) score += 1;
      if (score > 0) {
        matchedSummaries.push({ ...s, matchScore: score });
      }
    }

    if (matchedSummaries.length > 0) {
      matchedSummaries.sort((a, b) => b.matchScore - a.matchScore || b.lastAccess - a.lastAccess);
      // 更新访问计数
      const all = getKnowledgeSummaries();
      for (const ms of matchedSummaries.slice(0, limit)) {
        const found = all.find(s => s.id === ms.id);
        if (found) {
          found.accessedCount = (found.accessedCount || 0) + 1;
          found.lastAccess = Date.now();
        }
      }
      saveKnowledgeSummaries(all);

      return {
        source: 'summary',
        items: matchedSummaries.slice(0, limit).map(s => ({
          type: 'knowledge',
          summary: s.summary,
          keywords: s.keywords,
          noteIds: s.noteIds,
        })),
      };
    }

    // ── 第二层：关键词索引检索（定位原文） ──
    const index = getKnowledgeIndex();
    const qKeywords = [q];
    // 从查询中提取所有 2~6 字连续子串
    for (let i = 0; i < q.length - 1; i++) {
      for (let j = 2; j <= Math.min(6, q.length - i); j++) {
        qKeywords.push(q.slice(i, i + j));
      }
    }
    const matchedNoteIds = new Set();
    for (const kw of [...new Set(qKeywords)]) {
      if (index[kw]) {
        index[kw].forEach(id => matchedNoteIds.add(id));
      } else {
        // 模糊匹配索引关键词
        for (const [indexKw, ids] of Object.entries(index)) {
          if (indexKw.includes(kw) || kw.includes(indexKw)) {
            ids.forEach(id => matchedNoteIds.add(id));
          }
        }
      }
    }

    if (matchedNoteIds.size > 0) {
      const notes = getNotes();
      const bookMap = {};
      for (const b of getBooks()) bookMap[b.id] = b.title;
      const items = [];
      for (const noteId of matchedNoteIds) {
        const note = notes.find(n => n.id === noteId);
        if (note) {
          const snippet = (note.quote || note.note || note.assistantReply || '').slice(0, 200);
          const bookTitle = note.bookId === '_general' ? '全局讨论' : (bookMap[note.bookId] || '');
          items.push({ type: 'index', noteId, bookTitle, snippet, createdAt: note.createdAt });
        }
        if (items.length >= limit) break;
      }
      return { source: 'index', items };
    }

    // ── 第三层未命中 → 返回 null，调用方回退全文搜索 ──
    return null;
  }

  // ── 统计操作 ──
  function getStats() {
    return _load(KEYS.STATS, {
      totalReadingMinutes: 0,
      finishedBooks: 0,
      currentStreak: 0,
      dailyRecords: {},
    });
  }

  function saveStats(stats) {
    _save(KEYS.STATS, stats);
  }

  function addReadingMinutes(minutes) {
    const stats = getStats();
    stats.totalReadingMinutes += minutes;
    const today = new Date().toISOString().slice(0, 10);
    stats.dailyRecords[today] = (stats.dailyRecords[today] || 0) + minutes;
    saveStats(stats);
  }

  // ── 每日书籍阅读记录（日历用） ──
  const KEYS_DAILY_BOOKS = 'rc_daily_books';

  function getDailyBookRecords() {
    return _load(KEYS_DAILY_BOOKS, {});
  }

  function saveDailyBookRecords(records) {
    _save(KEYS_DAILY_BOOKS, records);
  }

  /** 添加当天某本书的阅读记录 */
  function addDailyBookRecord(bookId, bookTitle, minutes) {
    const records = getDailyBookRecords();
    const today = new Date().toISOString().slice(0, 10);
    if (!records[today]) records[today] = [];
    const existing = records[today].find(r => r.bookId === bookId);
    if (existing) {
      existing.minutes += minutes;
    } else {
      records[today].push({ bookId, bookTitle, minutes });
    }
    saveDailyBookRecords(records);
  }

  /** 获取指定月份的每日书籍记录 */
  function getDailyBookRecordsForMonth(year, month) {
    const records = getDailyBookRecords();
    const prefix = `${year}-${String(month).padStart(2, '0')}`;
    const result = {};
    for (const date of Object.keys(records)) {
      if (date.startsWith(prefix)) {
        result[date] = records[date];
      }
    }
    return result;
  }

  /** 获取某本书的累计阅读分钟数（遍历所有日期的记录） */
  function getBookTotalMinutes(bookId) {
    const records = getDailyBookRecords();
    let total = 0;
    for (const date of Object.keys(records)) {
      for (const record of records[date]) {
        if (record.bookId === bookId) {
          total += record.minutes;
        }
      }
    }
    return total;
  }

  /** 获取指定年份的每月阅读总分钟数 */
  function getYearlyMonthlyMinutes(year) {
    const stats = getStats();
    const monthly = {};
    for (let m = 1; m <= 12; m++) {
      monthly[m] = 0;
    }
    for (const [date, minutes] of Object.entries(stats.dailyRecords || {})) {
      if (date.startsWith(String(year))) {
        const m = parseInt(date.split('-')[1]);
        monthly[m] = (monthly[m] || 0) + minutes;
      }
    }
    return monthly;
  }

  /** 获取指定月份每日阅读总分钟数 */
  function getDailyMinutesForMonth(year, month) {
    const stats = getStats();
    const prefix = `${year}-${String(month).padStart(2, '0')}`;
    const daily = {};
    for (const [date, minutes] of Object.entries(stats.dailyRecords || {})) {
      if (date.startsWith(prefix)) {
        daily[parseInt(date.split('-')[2])] = minutes;
      }
    }
    return daily;
  }

  // ── 配置操作 ──
  function getSettings() {
    return _load(KEYS.SETTINGS, {
      base_url: '',
      api_key: '',
      model: 'deepseek-chat',
    });
  }

  function saveSettings(settings) {
    _save(KEYS.SETTINGS, settings);
  }

  // ── 同步到后端 ──
  async function syncToServer(type) {
    try {
      const dataMap = {
        books: { url: '/api/books', data: getBooks() },
        companions: { url: '/api/companions', data: getCompanions() },
        notes: { url: '/api/notes', data: getNotes() },
        stats: { url: '/api/stats', data: getStats() },
      };
      const item = dataMap[type];
      if (!item) return;
      await fetch(item.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(item.data),
      });
    } catch {}
  }

  async function syncAllToServer() {
    await Promise.allSettled([
      syncToServer('books'),
      syncToServer('companions'),
      syncToServer('notes'),
      syncToServer('stats'),
    ]);
  }

  // ── 从后端加载 ──
  async function loadFromServer(type) {
    try {
      const res = await fetch(`/api/${type}`);
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data) && data.length > 0) {
        _save(KEYS[type.toUpperCase()], data);
      }
    } catch {
      // 静默失败
    }
  }

  async function loadAllFromServer() {
    await Promise.allSettled([
      loadFromServer('books'),
      loadFromServer('companions'),
      loadFromServer('notes'),
      loadFromServer('stats'),
    ]);
  }

  // ── 初始化 ──
  async function init() {
    // 检查 localStorage 是否有数据
    const hasLocalBooks = !!localStorage.getItem(KEYS.BOOKS);
    const hasLocalCompanions = !!localStorage.getItem(KEYS.COMPANIONS);

    // 如果没有本地数据，尝试从后端加载
    if (!hasLocalBooks || !hasLocalCompanions) {
      await loadAllFromServer();
    }

    // 确保所有键都存在（后端也没有则初始化空）
    if (!localStorage.getItem(KEYS.BOOKS)) _save(KEYS.BOOKS, []);
    if (!localStorage.getItem(KEYS.COMPANIONS)) _save(KEYS.COMPANIONS, []);
    if (!localStorage.getItem(KEYS.NOTES)) _save(KEYS.NOTES, []);
    if (!localStorage.getItem(KEYS.STATS)) _save(KEYS.STATS, { totalReadingMinutes: 0, finishedBooks: 0, currentStreak: 0, dailyRecords: {} });
    if (!localStorage.getItem(KEYS.SETTINGS)) _save(KEYS.SETTINGS, { base_url: '', api_key: '', model: 'deepseek-chat' });

    // 诊断：输出当前书籍数量
    const books = _load(KEYS.BOOKS, []);
    console.log('📖 Storage 加载完成, 书籍:', books.length, '本');
  }

  // ── 公开接口 ──
  return {
    init,
    getBooks, saveBooks, getBook, addBook, updateBook, removeBook,
    findBooks, getBooksByStatus, sortBooks, generateBookId,
    getCompanions, saveCompanions, getCompanion, addCompanion,
    updateCompanion, removeCompanion, generateCompanionId,
    getNotes, saveNotes, addNote, updateNote, removeNote,
    getNotesByType, getHighlightsForBook, getNoteStats,
    searchNotes, getRecentNotesSummary,
    getKnowledgeIndex, saveKnowledgeIndex,
    getKnowledgeSummaries, saveKnowledgeSummaries,
    extractIndexKeywords, rebuildKnowledgeIndex,
    indexNoteForKnowledge,
    addKnowledgeSummary, searchKnowledge,
    getStats, saveStats, addReadingMinutes,
    getDailyBookRecords, saveDailyBookRecords, addDailyBookRecord,
    getDailyBookRecordsForMonth, getBookTotalMinutes,
    getYearlyMonthlyMinutes, getDailyMinutesForMonth,
    getSettings, saveSettings,
    syncToServer, syncAllToServer,
  };
})();

export default Storage;
