/**
 * pdf.js - 多格式文档阅读器（PDF / TXT / DOCX / EPUB / Markdown / HTML）
 * PDF → PDF.js | TXT → jschardet 编码检测 | DOCX → Mammoth.js
 * EPUB → epub.js | Markdown/HTML → Marked.js + DOMPurify
 * ——命名保持与需求文档一致，功能已全面升级——
 */
import Storage from './storage.js';
import Bookshelf from './bookshelf.js';
import Companions from './companions.js';
import UI from './ui.js';

const PDFReader = (() => {
  // ── 状态 ──
  let currentBookId = null;
  let currentFileType = null;  // 'pdf' | 'txt' | 'docx' | 'epub' | 'md' | 'html'
  let pdfDoc = null;           // PDF.js 文档对象
  let currentPage = 1;
  let scale = 1.2;
  let fileArrayBuffer = null;  // 用于 PDF / DOCX / EPUB
  let txtChunks = [];          // TXT 分页（每页 ~3000 字）
  let currentTxtIdx = 0;
  let epubBook = null;         // epub.js Book 对象
  let epubRendition = null;    // epub.js Rendition 对象
  let markdownHtml = '';       // Markdown 渲染后的 HTML

  const MIN_SCALE = 0.5;
  const MAX_SCALE = 3.0;
  const TXT_PAGE_SIZE = 3000;

  // ── 文件类型定义 ──
  const FILE_TYPES = {
    pdf: { icon: '📕', name: 'PDF', support: '★★★★★' },
    txt: { icon: '📄', name: 'TXT', support: '★★★★★' },
    docx: { icon: '📘', name: 'Word', support: '★★★★★' },
    epub: { icon: '📖', name: 'EPUB', support: '★★★★' },
    md: { icon: '📝', name: 'Markdown', support: '★★★★★' },
    html: { icon: '🌐', name: 'HTML', support: '★★★★' },
    doc: { icon: '📙', name: 'DOC', support: '★★' },
  };

  function getFileInfo(type) {
    return FILE_TYPES[type] || { icon: '📄', name: type?.toUpperCase() || '文件', support: '?' };
  }

  // ═════════════════════════════════════════════
  //  TXT 读取（核心：编码自动检测）
  // ═════════════════════════════════════════════

  /**
   * 读取 TXT 文件，使用多层编码检测
   * 策略：
   *   0. BOM 检测（FF FE / FE FF / EF BB BF）
   *   1. jschardet 参考（忽略不可靠结果）
   *   2. 中文编码优先尝试 (utf-16le → gb18030 → utf-8 → big5 → shift_jis)
   *   3. 每步用 looksReadable 验证可读性
   *   4. UTF-8 非严格模式兜底
   */
  async function readTxtWithEncoding(file) {
    const buffer = await file.arrayBuffer();
    const uint8 = new Uint8Array(buffer);

    /**
     * 可读性检测：中文字符多 + 替换字符少 + 常用字够 = 解码正确
     * 防止 Big5→GB18030 解码出鬼画符中文（字符对但意思全错）
     */
    function looksReadable(text) {
      const sample = text.slice(0, 2000);
      const replacements = (sample.match(/\uFFFD/g) || []).length;
      const chineseChars = (sample.match(/[\u4e00-\u9fff]/g) || []).length;

      if (replacements >= 3) return false;
      if (chineseChars <= 5) return false;

      // 常用字命中检测——鬼画符中文不会有这些字
      const commonChars = new Set('的是了我不在有这人那来去说要会看能到和就也对好可才吧吗呢啊哟嗯很更还都着看那的说個著說這那來會與為時後過');
      let commonHits = 0;
      for (const ch of sample) {
        if (commonChars.has(ch)) commonHits++;
      }
      return commonHits >= 3;
    }

    // ── 方案零：BOM 检测（在所有操作之前） ──
    if (uint8.length >= 2) {
      const b0 = uint8[0], b1 = uint8[1];
      // FF FE → UTF-16LE（Windows "Unicode" 记事本保存）
      if (b0 === 0xFF && b1 === 0xFE) {
        return new TextDecoder('utf-16le').decode(uint8);
      }
      // FE FF → UTF-16BE
      if (b0 === 0xFE && b1 === 0xFF) {
        return new TextDecoder('utf-16be').decode(uint8);
      }
      // EF BB BF → UTF-8 BOM
      if (b0 === 0xEF && b1 === 0xBB && uint8[2] === 0xBF) {
        return new TextDecoder('utf-8', { fatal: false }).decode(uint8.slice(3));
      }
    }

    /** jschardet 不可靠编码黑名单 */
    const ENC_BLACKLIST = ['ascii', 'windows-1252', 'iso-8859-1', 'iso-8859-2', 'macroman'];

    /** jschardet 编码名 → 标准名映射 */
    const ENC_MAP = {
      'GB2312': 'gbk',
      'EUC-CN': 'gbk',
      'x-euc-cn': 'gbk',
      'HZ-GB-2312': 'gbk',
      'GBK': 'gbk',
    };

    // ── 方案一：jschardet 检测（仅作参考，需要可读性验证） ──
    if (typeof jschardet !== 'undefined') {
      try {
        const result = jschardet.detect(uint8);
        const enc = result?.encoding?.toLowerCase();
        const conf = result?.confidence || 0;
        if (enc && conf >= 0.7 && !ENC_BLACKLIST.includes(enc)) {
          const realEnc = ENC_MAP[enc] || enc;
          try {
            const text = new TextDecoder(realEnc, { fatal: true }).decode(uint8);
            if (looksReadable(text)) {
              return text;
            }
          } catch {}
        }
      } catch {}
    }

    // ── 方案二：多编码尝试 ──
    // utf-16le 放最前面——因为有些下载器会删掉 BOM 但内容仍是 UTF-16LE
    const candidates = ['utf-16le', 'gb18030', 'utf-8', 'big5', 'shift_jis'];
    for (const enc of candidates) {
      try {
        const text = new TextDecoder(enc, { fatal: true }).decode(uint8);
        if (looksReadable(text)) {
          return text;
        }
      } catch {}
    }

    // ── 方案三：放宽可读性门槛（fatal:false 兜底尝试） ──
    for (const enc of ['utf-16le', 'gb18030', 'utf-8', 'big5']) {
      try {
        const text = new TextDecoder(enc, { fatal: false }).decode(uint8);
        if (looksReadable(text)) {
          return text;
        }
      } catch {}
    }

    // ── 方案四：UTF-8 非严格解码最终保底 ──
    return new TextDecoder('utf-8', { fatal: false }).decode(uint8);
  }

  /** TXT 按字符数分页 */
  function chunkTxt(text) {
    const chunks = [];
    for (let i = 0; i < text.length; i += TXT_PAGE_SIZE) {
      chunks.push(text.slice(i, i + TXT_PAGE_SIZE));
    }
    return chunks.length > 0 ? chunks : [''];
  }

  /** 加载并渲染 TXT */
  async function loadTxt(file) {
    const text = await readTxtWithEncoding(file);
    fileArrayBuffer = text; // 存为文本引用
    txtChunks = chunkTxt(text);
    const total = txtChunks.length || 1;
    updatePageInfo(total);
    showTextReader();
    currentTxtIdx = 0;
    renderTxtPage(0);
    return total;
  }

  function renderTxtPage(idx) {
    const viewer = document.getElementById('textViewer');
    const cvs = document.getElementById('pdfCanvas');
    const epubEl = document.getElementById('epubViewer');
    cvs.style.display = 'none';
    epubEl.style.display = 'none';
    viewer.style.display = 'block';

    if (idx >= 0 && idx < txtChunks.length) {
      // 先设纯文本，再恢复高亮（用 innerHTML 覆盖）
      viewer.textContent = txtChunks[idx];
      viewer.innerHTML = restoreHighlightsOnText(viewer.innerHTML);
    }
    currentTxtIdx = idx;
    document.querySelector('#pageInfo input').value = idx + 1;
    document.getElementById('zoomLevel').textContent = 'TXT';
    updateProgress(idx + 1, txtChunks.length || 1);
  }

  // ═════════════════════════════════════════════
  //  DOCX 读取（Mammoth.js）
  // ═════════════════════════════════════════════

  async function loadDocx(file) {
    const buffer = await file.arrayBuffer();
    fileArrayBuffer = buffer;

    if (typeof mammoth === 'undefined') {
      UI.showNotification('Mammoth.js 未加载，请检查网络连接 📘', 'error');
      return 0;
    }

    try {
      const result = await mammoth.convertToHtml({ arrayBuffer: buffer });
      const html = result.value;
      const viewer = document.getElementById('textViewer');
      const cvs = document.getElementById('pdfCanvas');
      const epubEl = document.getElementById('epubViewer');
      cvs.style.display = 'none';
      epubEl.style.display = 'none';
      viewer.style.display = 'block';
      viewer.innerHTML = DOMPurify.sanitize(html);
      // 恢复之前的高亮
      restoreHighlights();
      // 图片自适应
      viewer.querySelectorAll('img').forEach(img => {
        img.style.maxWidth = '100%';
        img.style.height = 'auto';
      });

      document.getElementById('zoomLevel').textContent = 'DOCX';
      document.getElementById('totalPages').textContent = '1';
      document.querySelector('#pageInfo input').value = '1';
      document.querySelector('#pageInfo input').max = '1';
      document.getElementById('zoomIn').style.display = 'none';
      document.getElementById('zoomOut').style.display = 'none';
      updateProgress(1, 1);
      return 1;
    } catch (err) {
      console.error('DOCX error:', err);
      UI.showNotification('Word 文件解析失败，请确认是 .docx 格式 📘', 'error');
      return 0;
    }
  }

  // ═════════════════════════════════════════════
  //  EPUB 读取（epub.js）
  // ═════════════════════════════════════════════

  async function loadEpub(file) {
    const buffer = await file.arrayBuffer();
    fileArrayBuffer = buffer;

    if (typeof ePub === 'undefined') {
      UI.showNotification('epub.js 未加载，请检查网络连接 📖', 'error');
      return 0;
    }

    try {
      // 销毁之前的渲染
      if (epubRendition) { epubRendition.destroy(); epubRendition = null; }
      if (epubBook) { epubBook.destroy(); epubBook = null; }

      // 用 Blob URL 加载 EPUB（epub.js 需要 URL，不是 ArrayBuffer）
      const blob = new Blob([buffer], { type: 'application/epub+zip' });
      const url = URL.createObjectURL(blob);

      epubBook = ePub(url);
      const epubViewer = document.getElementById('epubViewer');
      const cvs = document.getElementById('pdfCanvas');
      const viewer = document.getElementById('textViewer');
      cvs.style.display = 'none';
      viewer.style.display = 'none';
      epubViewer.style.display = 'block';

      epubRendition = epubBook.renderTo(epubViewer, {
        width: '100%',
        height: '100%',
        spread: 'none',
        flow: 'paginated',
      });

      // 获取总页数（epub.js 没有直接接口，显示为章节数）
      epubBook.ready.then(() => {
        const spine = epubBook.spine;
        const total = spine?.length || 1;
        document.getElementById('totalPages').textContent = total;
        // 设置页码输入框
        document.querySelector('#pageInfo input').value = '1';
        document.querySelector('#pageInfo input').max = total.toString();
      });

      await epubRendition.display();

      // 监听翻页事件更新进度
      epubRendition.on('relocated', (location) => {
        if (location && location.start) {
          const cfpi = location.start.cfi;
          // 简单解析 CFPI 来估算进度
          const pageNum = epubBook.spine?.length || 1;
          document.querySelector('#pageInfo input').value = cfpi ? '…' : '1';
          updateProgress(epubBook.spine?.currentIndex() + 1 || 1, epubBook.spine?.length || 1);
        }
      });

      document.getElementById('zoomLevel').textContent = 'EPUB';
      document.getElementById('zoomIn').style.display = 'none';
      document.getElementById('zoomOut').style.display = 'none';
      return epubBook.spine?.length || 1;
    } catch (err) {
      console.error('EPUB error:', err);
      UI.showNotification('EPUB 文件加载失败 📖', 'error');
      return 0;
    }
  }

  // ═════════════════════════════════════════════
  //  Markdown / HTML 读取
  // ═════════════════════════════════════════════

  async function loadMarkdown(file) {
    const text = await readTxtWithEncoding(file);
    fileArrayBuffer = text;
    markdownHtml = '';

    const viewer = document.getElementById('textViewer');
    const cvs = document.getElementById('pdfCanvas');
    const epubEl = document.getElementById('epubViewer');
    cvs.style.display = 'none';
    epubEl.style.display = 'none';
    viewer.style.display = 'block';

    try {
      markdownHtml = marked.parse(text, { breaks: true, gfm: true });
      viewer.innerHTML = DOMPurify.sanitize(markdownHtml);
      restoreHighlights();
    } catch {
      // Marked 失败时直接显示纯文本
      viewer.textContent = text;
    }

    document.getElementById('zoomLevel').textContent = 'Markdown';
    document.getElementById('totalPages').textContent = '1';
    document.querySelector('#pageInfo input').value = '1';
    document.querySelector('#pageInfo input').max = '1';
    document.getElementById('zoomIn').style.display = 'none';
    document.getElementById('zoomOut').style.display = 'none';
    updateProgress(1, 1);
    return 1;
  }

  async function loadHtml(file) {
    const text = await readTxtWithEncoding(file);
    fileArrayBuffer = text;

    const viewer = document.getElementById('textViewer');
    const cvs = document.getElementById('pdfCanvas');
    const epubEl = document.getElementById('epubViewer');
    cvs.style.display = 'none';
    epubEl.style.display = 'none';
    viewer.style.display = 'block';
    viewer.innerHTML = DOMPurify.sanitize(text);
    restoreHighlights();

    document.getElementById('zoomLevel').textContent = 'HTML';
    document.getElementById('totalPages').textContent = '1';
    document.querySelector('#pageInfo input').value = '1';
    document.querySelector('#pageInfo input').max = '1';
    document.getElementById('zoomIn').style.display = 'none';
    document.getElementById('zoomOut').style.display = 'none';
    updateProgress(1, 1);
    return 1;
  }

  // ═════════════════════════════════════════════
  //  PDF 读取（PDF.js — 保持原有实现）
  // ═════════════════════════════════════════════

  async function loadPdf(file) {
    const buffer = await file.arrayBuffer();
    fileArrayBuffer = buffer;
    try {
      pdfDoc = await pdfjsLib.getDocument({ data: buffer.slice(0) }).promise;
      currentPage = 1;
      scale = 1.2;
      showPdfReader();
      updatePageInfo(pdfDoc.numPages);
      await renderPdfPage(1);
      return pdfDoc.numPages;
    } catch (err) {
      console.error('PDF error:', err);
      UI.showNotification('PDF 加载失败，文件可能损坏 🥺', 'error');
      return 0;
    }
  }

  async function renderPdfPage(pageNum) {
    if (!pdfDoc) return;
    const canvas = document.getElementById('pdfCanvas');
    const ctx = canvas.getContext('2d');
    try {
      const page = await pdfDoc.getPage(pageNum);
      const viewport = page.getViewport({ scale });
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      await page.render({ canvasContext: ctx, viewport }).promise;
      document.querySelector('#pageInfo input').value = pageNum;
      document.getElementById('zoomLevel').textContent = Math.round(scale * 100) + '%';
      updateProgress(pageNum, pdfDoc.numPages);
      document.getElementById('pdfViewer').scrollTop = 0;
    } catch (err) {
      console.error('Render error:', err);
    }
  }

  // ═════════════════════════════════════════════
  //  阅读器 UI 切换
  // ═════════════════════════════════════════════

  function updatePageInfo(total) {
    document.getElementById('totalPages').textContent = total || 1;
    document.querySelector('#pageInfo input').value = 1;
    document.querySelector('#pageInfo input').max = total || 1;
  }

  function showPdfReader() {
    document.getElementById('pdfCanvas').style.display = 'block';
    document.getElementById('textViewer').style.display = 'none';
    document.getElementById('epubViewer').style.display = 'none';
    document.getElementById('zoomIn').style.display = 'inline-block';
    document.getElementById('zoomOut').style.display = 'inline-block';
  }

  function showTextReader() {
    document.getElementById('pdfCanvas').style.display = 'none';
    document.getElementById('textViewer').style.display = 'block';
    document.getElementById('epubViewer').style.display = 'none';
    document.getElementById('zoomIn').style.display = 'none';
    document.getElementById('zoomOut').style.display = 'none';
  }

  // ═════════════════════════════════════════════
  //  进度更新
  // ═════════════════════════════════════════════

  function updateProgress(current, total) {
    if (!currentBookId || total <= 0) return;
    const progress = Math.floor(current / total * 100);
    Storage.updateBook(currentBookId, {
      currentPage: current,
      totalPages: total,
      progress,
      lastReadAt: Date.now(),
    });
    Bookshelf.updateCounts();
    Bookshelf.checkFinish(currentBookId, current, total);
  }

  // ═════════════════════════════════════════════
  //  翻页（统一接口）
  // ═════════════════════════════════════════════

  async function prevPage() {
    if (currentFileType === 'pdf' && pdfDoc && currentPage > 1) {
      currentPage--;
      await renderPdfPage(currentPage);
    } else if (currentFileType === 'txt' && currentTxtIdx > 0) {
      renderTxtPage(currentTxtIdx - 1);
    } else if (currentFileType === 'epub' && epubRendition) {
      epubRendition.prev();
    }
  }

  async function nextPage() {
    if (currentFileType === 'pdf' && pdfDoc && currentPage < pdfDoc.numPages) {
      currentPage++;
      await renderPdfPage(currentPage);
    } else if (currentFileType === 'txt' && currentTxtIdx < txtChunks.length - 1) {
      renderTxtPage(currentTxtIdx + 1);
    } else if (currentFileType === 'epub' && epubRendition) {
      epubRendition.next();
    }
  }

  async function goToPage(pageNum) {
    if (currentFileType === 'pdf' && pdfDoc) {
      const num = Math.max(1, Math.min(pageNum, pdfDoc.numPages));
      if (num === currentPage) return;
      currentPage = num;
      await renderPdfPage(currentPage);
    } else if (currentFileType === 'txt') {
      const idx = Math.max(0, Math.min(pageNum - 1, txtChunks.length - 1));
      renderTxtPage(idx);
    } else if (currentFileType === 'epub' && epubBook && epubRendition) {
      // EPUB 通过 cfpi 跳转，不实现页码跳转（epub.js 限制）
      UI.showNotification('EPUB 请使用 ◀▶ 按钮翻页 📖', 'info', 1500);
    }
  }

  function zoomIn() {
    if (currentFileType !== 'pdf') return;
    scale = Math.min(scale + 0.2, MAX_SCALE);
    if (pdfDoc) renderPdfPage(currentPage);
  }

  function zoomOut() {
    if (currentFileType !== 'pdf') return;
    scale = Math.max(scale - 0.2, MIN_SCALE);
    if (pdfDoc) renderPdfPage(currentPage);
  }

  // ═════════════════════════════════════════════
  //  文件上传 & 打开（工厂分发）
  // ═════════════════════════════════════════════

  /** 根据文件扩展名返回格式类型 */
  function detectFileType(fileName) {
    const ext = fileName.split('.').pop().toLowerCase();
    const typeMap = {
      pdf: 'pdf', txt: 'txt', docx: 'docx',
      epub: 'epub', md: 'md', markdown: 'md',
      html: 'html', htm: 'html',
      doc: 'doc',  // 老式 DOC，不支持
    };
    return typeMap[ext] || null;
  }

  /** 文件上传主入口 */
  async function handleUpload(file) {
    if (!file) return;

    const fileType = detectFileType(file.name);
    if (!fileType) {
      UI.showNotification(`暂不支持 .${file.name.split('.').pop()} 格式`, 'error');
      return;
    }

    // DOC 特殊处理
    if (fileType === 'doc') {
      UI.showNotification(
        '📙 老式 DOC 格式暂不支持。\n请在 Word 中另存为 .docx 后再导入哦～',
        'error', 5000
      );
      return;
    }

    const title = file.name.replace(/\.(pdf|txt|docx|epub|md|markdown|html|htm)$/i, '');
    const books = Storage.getBooks();
    const existing = books.find(b =>
      b.title === title && b.status !== Bookshelf.BOOK_STATUS.DROPPED
    );

    if (existing) {
      // 去重处理
      const action = await UI.confirmDialog(
        `《${title}》已经在书架中了，是否继续阅读？`,
        '继续阅读',
        '重新导入'
      );
      if (action) {
        await openExistingBook(existing, file, fileType);
      } else {
        await reimportBook(existing, file, fileType);
      }
    } else {
      await createNewBook(file, fileType, title);
    }
  }

  async function openExistingBook(book, file, fileType) {
    currentBookId = book.id;
    fileArrayBuffer = null;
    txtChunks = [];
    if (epubRendition) { epubRendition.destroy(); epubRendition = null; }
    if (epubBook) { epubBook.destroy(); epubBook = null; }
    const totalPages = await loadFileOfType(file, fileType);
    if (totalPages > 0) {
      if (book.currentPage > 0 && currentFileType === 'pdf') {
        currentPage = book.currentPage;
        await renderPdfPage(currentPage);
      } else if (book.currentPage > 0 && currentFileType === 'txt') {
        currentTxtIdx = Math.min(book.currentPage - 1, txtChunks.length - 1);
        renderTxtPage(currentTxtIdx);
      }
      openBook(book);
    }
  }

  async function reimportBook(book, file, fileType) {
    currentBookId = book.id;
    if (epubRendition) { epubRendition.destroy(); epubRendition = null; }
    if (epubBook) { epubBook.destroy(); epubBook = null; }
    await loadFileOfType(file, fileType);
    Storage.updateBook(book.id, {
      currentPage: 1, progress: 0, totalPages: 0,
      lastReadAt: Date.now(), status: Bookshelf.BOOK_STATUS.READING, fileType,
    });
    openBook(Storage.getBook(book.id));
  }

  async function createNewBook(file, fileType, title) {
    // 检查是否从想读区导入
    const input = document.getElementById('pdfUploadInput');
    const importBookId = input?.dataset.importBookId;
    let importBook = null;
    if (importBookId) {
      importBook = Storage.getBook(importBookId);
      delete input.dataset.importBookId;
    }

    const book = {
      id: importBook ? importBook.id : Storage.generateBookId(),
      title: importBook ? importBook.title : title,
      author: importBook ? (importBook.author || '') : '',
      note: importBook ? (importBook.note || '') : '',
      fileName: file.name,
      fileType,
      status: Bookshelf.BOOK_STATUS.READING,
      progress: 0, currentPage: 0, totalPages: 0,
      companionId: Companions.getActive()?.id || 'xiaoq',
      createdAt: Date.now(), updatedAt: Date.now(), lastReadAt: Date.now(),
      totalReadingMinutes: 0, cover: null,
    };

    // 如果是导入想读，直接替换原记录（保留 id 避免 phantom 书籍）
    if (importBook) {
      Storage.updateBook(book.id, book);
    } else {
      Storage.addBook(book);
    }
    currentBookId = book.id;
    Bookshelf.updateCounts();

    await loadFileOfType(file, fileType);
    openBook(book);
    Storage.syncToServer('books');
    const info = getFileInfo(fileType);
    UI.showNotification(`${info.icon} 《${title}》已加入书架！`, 'success');
  }

  /** 保存文件到后端（刷新后恢复用） */
  async function persistFile(bookId, file) {
    try {
      const formData = new FormData();
      formData.append('file', file);
      await fetch("/api/file/" + bookId, {
        method: 'POST',
        body: file,  // 直接发二进制
      });
    } catch { /* 后端不可用时静默 */ }
  }

  /** 从后端加载已保存的文件 */
  async function loadPersistedFile(bookId) {
    try {
      const res = await fetch("/api/file/" + bookId);
      if (!res.ok) return null;
      const blob = await res.blob();
      return new File([blob], "restored", { type: blob.type });
    } catch { return null; }
  }

  /** 按类型加载文件（加载后自动持久化） */
  async function loadFileOfType(file, fileType) {
    currentFileType = fileType;
    // 加载后保存到后端
    let result = 0;
    if (fileType === 'pdf') result = await loadPdf(file);
    else if (fileType === 'txt') result = await loadTxt(file);
    else if (fileType === 'docx') result = await loadDocx(file);
    else if (fileType === 'epub') result = await loadEpub(file);
    else if (fileType === 'md') result = await loadMarkdown(file);
    else if (fileType === 'html') result = await loadHtml(file);

    // 持久化文件到后端
    if (currentBookId) {
      persistFile(currentBookId, file);
    }
    return result;
  }

  /** 打开已有书籍 */
  async function openBook(book) {
    if (!book) return;
    currentBookId = book.id;
    if (book.companionId) {
      Companions.setActive(book.companionId);
      Companions.renderList();
    }

    document.getElementById('bookshelf').style.display = 'none';
    document.getElementById('emptyState').style.display = 'none';
    document.getElementById('pdfReader').style.display = 'flex';

    const info = getFileInfo(book.fileType);
    document.getElementById('pdfTitle').textContent = `${info.icon} ${book.title}`;
    document.getElementById('zoomLevel').textContent = info.name;

    showTimer();

    // 恢复上次阅读位置
    if (fileArrayBuffer && currentFileType) {
      if (currentFileType === 'pdf' && pdfDoc) {
        await renderPdfPage(book.currentPage || 1);
      } else if (currentFileType === 'txt' && txtChunks.length > 0) {
        currentTxtIdx = Math.min((book.currentPage || 1) - 1, txtChunks.length - 1);
        renderTxtPage(currentTxtIdx);
      } else if (currentFileType === 'epub' && epubRendition) {
        // EPUB 自动显示
      }
    } else if (book.fileType && book.id) {
      // 内存没有文件数据 → 尝试从后端加载
      const persistedFile = await loadPersistedFile(book.id);
      if (persistedFile) {
        const fileType = book.fileType || currentFileType;
        currentFileType = fileType;
        await loadFileOfType(persistedFile, fileType);
        // 恢复进度
        if (book.currentPage > 0 && currentFileType === 'pdf') {
          currentPage = book.currentPage;
          await renderPdfPage(currentPage);
        } else if (currentFileType === 'txt' && txtChunks.length > 0) {
          currentTxtIdx = Math.min((book.currentPage || 1) - 1, txtChunks.length - 1);
          renderTxtPage(currentTxtIdx);
        }
      }
    }
  }

  /** 返回书架 */
  function backToShelf() {
    document.getElementById('pdfReader').style.display = 'none';
    document.getElementById('bookshelf').style.display = 'grid';
    hideTimer();
    Bookshelf.render();
    // 清理 EPUB
    if (epubRendition) { epubRendition.destroy(); epubRendition = null; }
    if (epubBook) { epubBook.destroy(); epubBook = null; }
    currentBookId = null;
    currentFileType = null;
    pdfDoc = null;
    txtChunks = [];
    fileArrayBuffer = null;
  }

  // ═════════════════════════════════════════════
  //  阅读计时器
  // ═════════════════════════════════════════════

  let timerInterval = null;
  let timerSeconds = 0; // 本次阅读会话的总秒数
  let timerHidden = false;

  /** 从 localStorage 读取计时器位置 */
  function getTimerPosition() {
    try {
      const pos = localStorage.getItem('rc_timer_pos');
      return pos ? JSON.parse(pos) : null;
    } catch { return null; }
  }

  /** 保存计时器位置到 localStorage */
  function saveTimerPosition(left, top) {
    localStorage.setItem('rc_timer_pos', JSON.stringify({ left, top }));
  }

  /** 获取已存储的累计阅读分钟数 */
  function getStoredMinutes() {
    if (!currentBookId) return 0;
    const book = Storage.getBook(currentBookId);
    return book ? (book.totalReadingMinutes || 0) : 0;
  }

  /** 格式化显示：X 小时 Y 分钟 Z 秒 */
  function formatTimerDisplay(totalSeconds) {
    const totalSecs = Math.floor(totalSeconds); // 去小数，只显示整数秒
    const totalMin = Math.floor(totalSecs / 60);
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    const s = totalSecs % 60;
    if (h > 0) return `⏱️ ${h}小时${m}分钟${s}秒`;
    if (m > 0) return `⏱️ ${m}分${s}秒`;
    return `⏱️ ${s}秒`;
  }

  /** 刷新计时器显示 */
  function updateTimerDisplay() {
    if (timerHidden) return;
    const el = document.getElementById('readingTimer');
    if (!el) return;
    const storedSecs = (getStoredMinutes() || 0) * 60;
    const textSpan = el.querySelector('.timer-text');
    if (textSpan) textSpan.textContent = formatTimerDisplay(storedSecs + timerSeconds);
  }

  /** 移除重新显示按钮 */
  function removeShowTimerBtn() {
    const btn = document.getElementById('timerShowBtn');
    if (btn) btn.remove();
  }

  /** 创建重新显示计时器的小按钮 */
  function createShowTimerBtn() {
    removeShowTimerBtn();
    const btn = document.createElement('div');
    btn.id = 'timerShowBtn';
    btn.className = 'timer-show-btn';
    btn.innerHTML = '⏱️';
    btn.title = '显示阅读计时器';
    const savedPos = getTimerPosition();
    if (savedPos) {
      btn.style.left = savedPos.left + 'px';
      btn.style.top = savedPos.top + 'px';
      btn.style.transform = 'none';
      btn.style.bottom = 'auto';
    }
    btn.addEventListener('click', resumeTimer);
    document.body.appendChild(btn);
  }

  /** 取消隐藏计时器（恢复显示，不重置秒数） */
  function resumeTimer() {
    removeShowTimerBtn();
    timerHidden = false;
    const el = document.getElementById('readingTimer');
    if (el) {
      el.style.display = '';
      updateTimerDisplay();
      return;
    }
    // fallback: 如果元素被意外移除了，重新创建
    createTimerElement(false);
  }

  /** 创建计时器 DOM 元素 */
  function createTimerElement(resetSeconds) {
    if (resetSeconds) timerSeconds = 0;
    timerHidden = false;
    removeShowTimerBtn();
    // 移除旧的 timer DOM
    const oldEl = document.getElementById('readingTimer');
    if (oldEl) {
      if (oldEl._dragCleanup) oldEl._dragCleanup();
      oldEl.remove();
    }

    const el = document.createElement('div');
    el.className = 'reading-timer';
    el.id = 'readingTimer';

    // 恢复保存的位置
    const savedPos = getTimerPosition();
    if (savedPos) {
      el.style.left = savedPos.left + 'px';
      el.style.top = savedPos.top + 'px';
      el.style.transform = 'none';
      el.style.bottom = 'auto';
    }

    // 计时文字
    const textSpan = document.createElement('span');
    textSpan.className = 'timer-text';
    textSpan.textContent = formatTimerDisplay((getStoredMinutes() || 0) * 60 + timerSeconds);
    el.appendChild(textSpan);

    // 隐藏按钮
    const hideBtn = document.createElement('span');
    hideBtn.className = 'timer-hide-btn';
    hideBtn.textContent = '×';
    hideBtn.title = '隐藏计时器（计时不中断）';
    hideBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      timerHidden = true;
      el.style.display = 'none'; // 只隐藏不停止计时
      createShowTimerBtn();
    });
    el.appendChild(hideBtn);

    document.body.appendChild(el);

    // ── 拖拽支持 ──
    let isDragging = false;
    let startX = 0, startY = 0;
    let origLeft = 0, origTop = 0;

    function onMouseDown(e) {
      if (e.target === hideBtn) return;
      isDragging = true;
      el.classList.add('dragging');
      const rect = el.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      if (savedPos) {
        origLeft = savedPos.left;
        origTop = savedPos.top;
      } else {
        origLeft = rect.left;
        origTop = rect.top;
      }
      el.style.left = origLeft + 'px';
      el.style.top = origTop + 'px';
      el.style.transform = 'none';
      el.style.bottom = 'auto';
      document.body.style.userSelect = 'none';
    }

    function onMouseMove(e) {
      if (!isDragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      el.style.left = (origLeft + dx) + 'px';
      el.style.top = (origTop + dy) + 'px';
    }

    function onMouseUp() {
      if (!isDragging) return;
      isDragging = false;
      el.classList.remove('dragging');
      document.body.style.userSelect = '';
      const left = parseInt(el.style.left) || 0;
      const top = parseInt(el.style.top) || 0;
      saveTimerPosition(left, top);
    }

    el.addEventListener('mousedown', onMouseDown);
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);

    el._dragCleanup = () => {
      el.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
    };

    return el;
  }

  function showTimer() {
    createTimerElement(true); // 重置秒数并创建
    // 启动计时器（如果未启动）
    if (timerInterval) clearInterval(timerInterval);
    timerInterval = setInterval(() => {
      timerSeconds++;
      updateTimerDisplay();
    }, 1000);
  }

  function hideTimer() {
    if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
    removeShowTimerBtn();
    const el = document.getElementById('readingTimer');
    if (el) {
      if (el._dragCleanup) el._dragCleanup();
      el.remove();
    }
    if (!timerHidden && timerSeconds > 0 && currentBookId) {
      const book = Storage.getBook(currentBookId);
      if (book) {
        const newMinutes = Math.round(((book.totalReadingMinutes || 0) + timerSeconds / 60) * 100) / 100;
        Storage.updateBook(currentBookId, {
          totalReadingMinutes: newMinutes,
        });
      }
      const wholeMins = Math.round(timerSeconds / 60);
      if (wholeMins > 0) {
        Storage.addReadingMinutes(wholeMins);
        // 记录每日书籍阅读详情（日历用）
        const bookTitle = book?.title || '未知书名';
        Storage.addDailyBookRecord(currentBookId, bookTitle, wholeMins);
      }
      Storage.syncToServer('stats');
    }
    timerHidden = false;
  }

  // ═════════════════════════════════════════════
  //  统一 Quote 系统（第二阶段）
  // ═════════════════════════════════════════════

  /**
   * 获取当前选中的 Quote 对象（跨格式统一）
   * 在任何阅读器上选中文字都能返回相同结构
   */
  function getCurrentQuote() {
    const sel = window.getSelection();
    const text = sel ? sel.toString().trim() : '';
    if (!text || !currentBookId) return null;

    const book = Storage.getBook(currentBookId);
    return {
      bookId: currentBookId,
      bookTitle: book ? book.title : '',
      quote: text.slice(0, 500),              // 最多 500 字
      page: book ? book.currentPage || 1 : 1,
      fileType: currentFileType,
    };
  }

  function getCurrentBookId() { return currentBookId; }

  function getSelectedText() {
    const sel = window.getSelection();
    return sel ? sel.toString().trim() : '';
  }

  // ═════════════════════════════════════════════
  //  高亮恢复（第二阶段）
  // ═════════════════════════════════════════════

  /**
   * 在文本阅读器（TXT/DOCX/MD/HTML）上恢复高亮 + 笔记/讨论标记
   */
  function restoreHighlights() {
    if (!currentBookId || currentFileType === 'pdf' || currentFileType === 'epub') return;
    const viewer = document.getElementById('textViewer');
    if (!viewer) return;
    viewer.innerHTML = restoreHighlightsOnText(viewer.innerHTML);
  }

  /**
   * 在文本中恢复高亮，并为有笔记/讨论的引用添加标记
   * 同时显示无引用笔记的概览
   */
  function restoreHighlightsOnText(textContent) {
    if (!currentBookId) return textContent;
    const allNotes = Storage.getNotes(currentBookId);
    if (allNotes.length === 0) return textContent;

    // 分离有引用和无引用的笔记
    const quoteMap = {};
    const generalNotes = [];
    allNotes.forEach(n => {
      if (n.quote) {
        if (!quoteMap[n.quote]) quoteMap[n.quote] = { highlights: [], notes: [], discussions: [], summaries: [] };
        if (n.type === 'highlight') quoteMap[n.quote].highlights.push(n);
        else if (n.type === 'note') quoteMap[n.quote].notes.push(n);
        else if (n.type === 'discussion' && n.label === 'AI总结') quoteMap[n.quote].summaries.push(n);
        else if (n.type === 'discussion') quoteMap[n.quote].discussions.push(n);
      } else if (n.type === 'note' || n.type === 'discussion') {
        generalNotes.push(n);
      }
    });

    // 先剥离已有的 <mark> 和 <sup> 标记，避免嵌套
    let cleanText = textContent
      .replace(/<mark\b[^>]*data-has-notes="true"[^>]*>([\s\S]*?)<\/mark>/g, '$1')
      .replace(/<sup\s+class="note-indicator"[^>]*>[\s\S]*?<\/sup>/g, '');

    // 将笔记引文编码为 HTML 实体（匹配 innerHTML 中的 &amp; 等）
    function _htmlEncode(str) {
      return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    // 第一轮：用占位符替换所有匹配的引文
    // 这样后续引文的 regex 不会被之前插入的 HTML 干扰
    const placeholders = {};
    let placeholderIdx = 0;
    Object.keys(quoteMap).forEach(quoteText => {
      const groups = quoteMap[quoteText];
      const htmlText = _htmlEncode(quoteText);
      const escaped = htmlText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      try {
        const regex = new RegExp(escaped, 'g');
        cleanText = cleanText.replace(regex, (match) => {
          const idx = placeholderIdx++;
          const hasHighlight = groups.highlights.length > 0;
          const hasNote = groups.notes.length > 0;
          const hasDiscussion = groups.discussions.length > 0;
          const hasSummary = groups.summaries.length > 0;
          const color = groups.highlights[0]?.color || 'yellow';

          let indicators = '';
          if (hasNote) indicators += '<sup class="note-indicator" data-type="note">📝</sup>';
          if (hasDiscussion) indicators += '<sup class="note-indicator" data-type="discuss">🤖</sup>';
          if (hasSummary) indicators += '<sup class="note-indicator" data-type="summary">✨</sup>';

          let replacement;
          if (hasHighlight) {
            replacement = `<mark class="hl-${color}" data-has-notes="true">${match}</mark>${indicators}`;
          } else {
            replacement = `${match}${indicators}`;
          }
          placeholders[`@@@MARK_${idx}@@@`] = replacement;
          return `@@@MARK_${idx}@@@`;
        });
      } catch {}
    });

    // 第二轮：将占位符替换为实际的 HTML
    let result = cleanText;
    Object.keys(placeholders).forEach(ph => {
      result = result.replaceAll(ph, placeholders[ph]);
    });

    // 在页面底部显示无引用笔记的概览
    if (generalNotes.length > 0) {
      let notesHtml = '<div style="margin-top:32px;padding:12px;border-top:1px solid var(--border-color);font-size:13px;">';
      notesHtml += '<div style="font-size:12px;font-weight:600;color:var(--text-secondary);margin-bottom:8px;">📋 随记</div>';
      generalNotes.forEach(n => {
        const content = n.note || n.assistantReply || '';
        const icon = n.type === 'note' ? '📝' : (n.label === 'AI总结' ? '✨' : '🤖');
        notesHtml += `<div style="padding:6px 0;border-bottom:1px solid var(--border-light);">${icon} ${UI.escapeHtml(content.slice(0, 100))}</div>`;
      });
      notesHtml += '</div>';
      result += notesHtml;
    }

    return result;
  }

  // ═════════════════════════════════════════════
  //  初始化
  // ═════════════════════════════════════════════

  function init() {
    document.getElementById('prevPage')?.addEventListener('click', prevPage);
    document.getElementById('nextPage')?.addEventListener('click', nextPage);

    document.addEventListener('keydown', (e) => {
      if (!currentBookId) return;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); nextPage(); }
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); prevPage(); }
    });

    document.getElementById('pageInput')?.addEventListener('change', (e) => {
      const num = parseInt(e.target.value);
      if (num) goToPage(num);
    });
    document.getElementById('zoomIn')?.addEventListener('click', zoomIn);
    document.getElementById('zoomOut')?.addEventListener('click', zoomOut);
    document.getElementById('backToShelf')?.addEventListener('click', backToShelf);

    const uploadBtn = document.getElementById('uploadBtn');
    const emptyBtn = document.getElementById('emptyUploadBtn');
    const fileInput = document.getElementById('pdfUploadInput');

    if (uploadBtn) {
      uploadBtn.addEventListener('click', () => {
        if (Bookshelf.getCurrentStatus() === Bookshelf.BOOK_STATUS.WANT_TO_READ) {
          UI.showModal('manualBookModal');
        } else {
          fileInput.click();
        }
      });
    }
    if (emptyBtn) {
      emptyBtn.addEventListener('click', () => {
        if (Bookshelf.getCurrentStatus() === Bookshelf.BOOK_STATUS.WANT_TO_READ) {
          UI.showModal('manualBookModal');
        } else {
          fileInput.click();
        }
      });
    }

    if (fileInput) {
      fileInput.addEventListener('change', async (e) => {
        const f = e.target.files[0];
        if (f) { await handleUpload(f); }
        e.target.value = '';
      });
    }

    // ── 选中文字 → 浮动工具栏（第二阶段：划线/笔记/讨论/总结） ──
    document.addEventListener('mouseup', (e) => {
      const sel = window.getSelection();
      const txt = sel?.toString().trim();

      if (!txt || txt.length === 0 || !currentBookId) {
        // 保留旧右键菜单兼容（可删除）
        const ctx = document.getElementById('contextMenu');
        if (ctx) setTimeout(() => { ctx.style.display = 'none'; }, 200);
        return;
      }

      // 忽略点击工具栏和标记本身触发的 mouseup
      if (e.target.closest && e.target.closest('.selection-toolbar')) return;
      if (e.target.closest && e.target.closest('.context-menu')) return;

      const quote = getCurrentQuote();
      if (!quote) return;

      // 分发事件，由 app.js 统一处理
      document.dispatchEvent(new CustomEvent('text-selected', {
        detail: { quote, x: e.clientX, y: e.clientY },
      }));
    });

    // 支持 JSON 序列化保存的书签位置（PDF）
    document.addEventListener('quote-restore', () => {
      restoreHighlights();
    });

    // ── 点击笔记/讨论标记 → 显示内容 ──
    document.addEventListener('click', (e) => {
      const target = e.target;
      if (target.classList.contains('note-indicator')) {
        // 从标记向前找到对应的文字（可能是 mark 或纯文本节点）
        let el = target.previousSibling;
        while (el && el.nodeType !== 3 && el.tagName !== 'MARK') {
          el = el.previousSibling;
        }
        let quoteText = '';
        if (el) {
          quoteText = el.nodeType === 3 ? el.textContent.trim() : (el.tagName === 'MARK' ? el.textContent : '');
        }
        // 降级：用被包围的文字作为 quote
        if (!quoteText) {
          const parent = target.parentNode;
          quoteText = parent ? parent.textContent.replace(/[📝💬🤖✨]/g, '').trim().slice(0, 100) : '';
        }
        if (!currentBookId || !quoteText) return;

        // 根据标记类型过滤对应的笔记
        const markerType = target.dataset.type || '';
        const notes = Storage.getNotes(currentBookId);

        // 匹配函数：判断笔记是否与标记类型对应
        function matchesType(n) {
          if (markerType === 'note') return n.type === 'note' && n.note;
          if (markerType === 'summary') return n.type === 'discussion' && n.label === 'AI总结';
          if (markerType === 'discuss') return n.type === 'discussion' && n.label !== 'AI总结';
          return n.note || n.assistantReply || n.type === 'highlight';
        }

        // 查找这个 quote 对应的笔记（先精确匹配，再模糊匹配）
        function findRelated(notes, quote, exact) {
          if (exact) {
            return notes.filter(n => n.quote === quote && matchesType(n));
          }
          const norm = quote.replace(/\s+/g, ' ').trim();
          return notes.filter(n => {
            const nq = (n.quote || '').replace(/\s+/g, ' ').trim();
            return (nq === norm || nq.includes(norm) || norm.includes(nq)) && matchesType(n);
          });
        }

        let related = findRelated(notes, quoteText, true);
        if (related.length === 0) {
          related = findRelated(notes, quoteText, false);
        }
        if (related.length === 0) return;

        // 使用统一的笔记详情弹窗
        const note = related[related.length - 1];
        if (note) UI.showNoteDetail(note);
      }
    });
  }

  return {
    init, openBook, handleUpload,
    prevPage, nextPage, goToPage,
    zoomIn, zoomOut, backToShelf,
    getCurrentBookId, getSelectedText,
    getCurrentQuote, restoreHighlights,
    restoreHighlightsOnText,
  };
})();

export default PDFReader;
