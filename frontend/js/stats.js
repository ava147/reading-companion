/**
 * stats.js - 阅读统计页面（总结）
 * 日历 + 折线图 + 年/月/日视图
 */
import Storage from './storage.js';

const StatsView = (() => {
  let currentYear, currentMonth;

  function initDate() {
    const now = new Date();
    currentYear = now.getFullYear();
    currentMonth = now.getMonth() + 1;
  }

  // ── 颜色常量（惰性获取） ──
  let _colors = null;
  function getColors() {
    if (_colors) return _colors;
    const doc = document.documentElement;
    const gcs = (v) => getComputedStyle(doc).getPropertyValue(v).trim();
    _colors = {
      line: '#4f9cf7',
      fill: 'rgba(79, 156, 247, 0.1)',
      grid: 'rgba(128, 128, 128, 0.15)',
      text: '#666',
      textLight: '#999',
      cardBg: gcs('--bg-card') || '#fff',
      border: gcs('--border-color') || '#e0e0e0',
    };
    return _colors;
  }

  /** 从 localStorage 读取 stats */
  function getStats() { return Storage.getStats(); }
  function getDailyBookRecords() { return Storage.getDailyBookRecords(); }
  function getDailyMinutesForMonth(y, m) { return Storage.getDailyMinutesForMonth(y, m); }
  function getDailyBookRecordsForMonth(y, m) { return Storage.getDailyBookRecordsForMonth(y, m); }
  function getYearlyMonthlyMinutes(y) { return Storage.getYearlyMonthlyMinutes(y); }

  // ── 渲染入口 ──
  function render(container) {
    initDate();
    container.innerHTML = `
      <div class="stats-page">
        <div class="stats-tabs">
          <button class="stats-tab active" data-view="daily">📊 日</button>
          <button class="stats-tab" data-view="monthly">📅 月</button>
          <button class="stats-tab" data-view="yearly">📈 年</button>
        </div>
        <div class="stats-view-body" id="statsViewBody"></div>
      </div>
    `;
    const body = container.querySelector('#statsViewBody');
    container.querySelectorAll('.stats-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        container.querySelectorAll('.stats-tab').forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        renderView(tab.dataset.view, body);
      });
    });
    renderView('daily', body);
  }

  function renderView(view, el) {
    if (!el) return;
    switch (view) {
      case 'daily': renderDailyView(el); break;
      case 'monthly': renderMonthlyView(el); break;
      case 'yearly': renderYearlyView(el); break;
    }
  }

  // ══════════════════════════════════════
  //  日视图
  // ══════════════════════════════════════
  function renderDailyView(el) {
    const stats = getStats();
    const today = new Date().toISOString().slice(0, 10);
    const todayMinutes = stats.dailyRecords?.[today] || 0;
    const dailyBooks = getDailyBookRecords()?.[today] || [];

    let bookList = '';
    if (dailyBooks.length > 0) {
      bookList = dailyBooks.map(b =>
        `<div class="stats-book-item">
          <span class="stats-book-title">📖 ${esc(b.bookTitle)}</span>
          <span class="stats-book-mins">${b.minutes} 分钟</span>
        </div>`
      ).join('');
    } else {
      bookList = '<div class="stats-empty">今天还没有阅读记录～</div>';
    }

    el.innerHTML = `
      <div class="stats-date-header">📅 ${today} 总计：${todayMinutes} 分钟</div>
      <div class="stats-section">
        <div class="stats-section-title">📚 今日阅读</div>
        <div class="stats-book-list">${bookList}</div>
      </div>
      <div class="stats-section">
        <div class="stats-section-title">📊 本周每日阅读</div>
        <div class="chart-wrap"><canvas id="dailyChart" width="600" height="220"></canvas></div>
      </div>
    `;
    setTimeout(drawWeeklyChart, 50);
  }

  function drawWeeklyChart() {
    const canvas = document.getElementById('dailyChart');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);

    const stats = getStats();
    const now = new Date();
    const dayOfWeek = now.getDay() || 7;
    const monday = new Date(now);
    monday.setDate(now.getDate() - dayOfWeek + 1);

    const labels = ['一','二','三','四','五','六','日'];
    const values = [];
    let maxVal = 0;
    for (let i = 0; i < 7; i++) {
      const d = new Date(monday);
      d.setDate(monday.getDate() + i);
      const mins = stats.dailyRecords?.[d.toISOString().slice(0,10)] || 0;
      values.push(mins);
      if (mins > maxVal) maxVal = mins;
    }
    if (maxVal === 0) { drawEmptyChart(ctx, W, H, '暂无本周阅读数据'); return; }

    const pad = { top: 20, right: 20, bottom: 35, left: 40 };
    const chartW = W - pad.left - pad.right;
    const chartH = H - pad.top - pad.bottom;
    const COLORS = getColors();

    drawGrid(ctx, pad, chartW, chartH, maxVal);
    const stepX = chartW / Math.max(values.length - 1, 1);
    const points = values.map((v, i) => ({
      x: pad.left + stepX * i,
      y: pad.top + chartH - (v / maxVal) * chartH,
    }));

    drawFill(ctx, points, pad, chartH, COLORS.fill);
    drawLine(ctx, points, COLORS.line, 2);
    drawPoints(ctx, points, values, COLORS);

    ctx.fillStyle = COLORS.textLight;
    ctx.font = '11px sans-serif';
    ctx.textAlign = 'center';
    points.forEach((p, i) => ctx.fillText(labels[i], p.x, H - 8));
  }

  // ══════════════════════════════════════
  //  月视图 — 日历 + 折线图
  // ══════════════════════════════════════
  function renderMonthlyView(el) {
    const stats = getStats();
    const dailyMinutes = getDailyMinutesForMonth(currentYear, currentMonth);
    const dailyBooks = getDailyBookRecordsForMonth(currentYear, currentMonth);
    let monthTotal = 0;
    for (const m of Object.values(dailyMinutes)) monthTotal += m;

    const firstDay = new Date(currentYear, currentMonth - 1, 1);
    const lastDay = new Date(currentYear, currentMonth, 0);
    const daysInMonth = lastDay.getDate();
    const startWeekday = firstDay.getDay() || 7;
    const weeks = Math.ceil((startWeekday - 1 + daysInMonth) / 7);
    const monthNames = ['一月','二月','三月','四月','五月','六月','七月','八月','九月','十月','十一月','十二月'];

    let html = `
      <div class="stats-date-header">
        <span class="stats-nav-btn" id="calPrevMonth">◀</span>
        <span>${currentYear}年 ${monthNames[currentMonth - 1]}</span>
        <span class="stats-nav-btn" id="calNextMonth">▶</span>
        <span style="font-size:12px;color:var(--text-muted);margin-left:8px;">共 ${Math.round(monthTotal)} 分钟 (${Math.round(monthTotal/60)}h)</span>
      </div>
      <div style="overflow-x:auto;">
      <table class="stats-calendar">
        <thead><tr>
          <th>一</th><th>二</th><th>三</th><th>四</th><th>五</th><th>六</th><th>日</th>
        </tr></thead>
        <tbody>`;

    let day = 1;
    for (let w = 0; w < weeks; w++) {
      html += '<tr>';
      for (let d = 1; d <= 7; d++) {
        if ((w === 0 && d < startWeekday) || day > daysInMonth) {
          html += '<td class="cal-empty"></td>';
        } else {
          const dateStr = `${currentYear}-${String(currentMonth).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
          const dayMins = dailyMinutes[day] || 0;
          const booksOnDay = dailyBooks[dateStr] || [];
          const isToday = dateStr === new Date().toISOString().slice(0, 10);

          let bookTags = '';
          if (booksOnDay.length > 0) {
            const display = booksOnDay.slice(0, 2);
            bookTags = display.map(b =>
              `<div class="cal-book-tag">${esc(b.bookTitle)}</div>`
            ).join('');
            if (booksOnDay.length > 2) {
              bookTags += `<div class="cal-book-tag cal-more">+${booksOnDay.length - 2}</div>`;
            }
          }

          const intensity = dayMins > 0 ? Math.min(Math.floor(dayMins / 30), 3) : -1;

          html += `<td class="cal-day${isToday?' cal-today':''}${intensity>=0?' cal-intensity-'+intensity:''}">
            <div class="cal-day-num">${day}</div>
            ${dayMins > 0 ? `<div class="cal-day-mins">${Math.round(dayMins)}m</div>` : ''}
            ${bookTags}
          </td>`;
          day++;
        }
      }
      html += '</tr>';
    }
    html += `</tbody></table></div>`;

    html += `
      <div class="stats-section" style="margin-top:16px;">
        <div class="stats-section-title">📊 ${currentYear}年${monthNames[currentMonth-1]}每日阅读</div>
        <div class="chart-wrap"><canvas id="monthlyChart" width="600" height="200"></canvas></div>
      </div>
    `;
    el.innerHTML = html;

    document.getElementById('calPrevMonth').addEventListener('click', () => {
      currentMonth--;
      if (currentMonth < 1) { currentMonth = 12; currentYear--; }
      renderMonthlyView(el);
    });
    document.getElementById('calNextMonth').addEventListener('click', () => {
      currentMonth++;
      if (currentMonth > 12) { currentMonth = 1; currentYear++; }
      renderMonthlyView(el);
    });

    setTimeout(() => drawMonthlyChart(dailyMinutes), 50);
  }

  function drawMonthlyChart(dailyMinutes) {
    const canvas = document.getElementById('monthlyChart');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);

    const lastDay = new Date(currentYear, currentMonth, 0).getDate();
    const values = [];
    let maxVal = 0;
    for (let d = 1; d <= lastDay; d++) {
      const v = dailyMinutes[d] || 0;
      values.push(v);
      if (v > maxVal) maxVal = v;
    }
    if (maxVal === 0) { drawEmptyChart(ctx, W, H, '暂无本月阅读数据'); return; }

    const pad = { top: 20, right: 15, bottom: 30, left: 35 };
    const chartW = W - pad.left - pad.right;
    const chartH = H - pad.top - pad.bottom;
    const COLORS = getColors();

    drawGrid(ctx, pad, chartW, chartH, maxVal);

    const stepX = chartW / Math.max(values.length - 1, 1);
    const points = values.map((v, i) => ({
      x: pad.left + stepX * i,
      y: pad.top + chartH - (v / maxVal) * chartH,
    }));

    drawFill(ctx, points, pad, chartH, COLORS.fill);
    drawLine(ctx, points, COLORS.line, 1.5);
    drawPoints(ctx, points, values, COLORS);

    ctx.fillStyle = COLORS.textLight;
    ctx.font = '9px sans-serif';
    ctx.textAlign = 'center';
    const labelStep = Math.max(1, Math.floor(lastDay / 15));
    points.forEach((p, i) => {
      if ((i + 1) % labelStep === 0 || i === 0 || i === values.length - 1) {
        ctx.fillText(i + 1, p.x, H - 5);
      }
    });
  }

  // ══════════════════════════════════════
  //  年视图 — 柱状图
  // ══════════════════════════════════════
  function renderYearlyView(el) {
    const monthlyData = getYearlyMonthlyMinutes(currentYear);
    const total = Object.values(monthlyData).reduce((a, b) => a + b, 0);
    const monthNames = ['一月','二月','三月','四月','五月','六月','七月','八月','九月','十月','十一月','十二月'];

    el.innerHTML = `
      <div class="stats-date-header">
        <span class="stats-nav-btn" id="yearPrev">◀</span>
        <span>${currentYear}年</span>
        <span class="stats-nav-btn" id="yearNext">▶</span>
        <span style="font-size:12px;color:var(--text-muted);margin-left:8px;">共 ${Math.round(total)} 分钟 (${Math.round(total/60)} 小时)</span>
      </div>
      <div class="stats-section">
        <div class="stats-section-title">📊 月度阅读趋势</div>
        <div class="chart-wrap"><canvas id="yearlyChart" width="600" height="220"></canvas></div>
      </div>
      <div class="stats-section">
        <div class="stats-section-title">📊 月度统计</div>
        <div class="stats-yearly-grid">
          ${monthNames.map((name, i) => {
            const mins = monthlyData[i + 1] || 0;
            return `<div class="stats-month-card">
              <div class="stats-month-name">${name}</div>
              <div class="stats-month-mins">${Math.round(mins)}m (${Math.round(mins/60)}h)</div>
              <div class="stats-month-bar"><div class="stats-month-bar-fill" style="width:${Math.min((mins/3000)*100, 100)}%"></div></div>
            </div>`;
          }).join('')}
        </div>
      </div>
    `;

    document.getElementById('yearPrev').addEventListener('click', () => {
      currentYear--; renderYearlyView(el);
    });
    document.getElementById('yearNext').addEventListener('click', () => {
      currentYear++; renderYearlyView(el);
    });

    setTimeout(() => drawYearlyChart(monthlyData), 50);
  }

  function drawYearlyChart(monthlyData) {
    const canvas = document.getElementById('yearlyChart');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);

    const values = [];
    let maxVal = 0;
    for (let m = 1; m <= 12; m++) {
      const v = monthlyData[m] || 0;
      values.push(v);
      if (v > maxVal) maxVal = v;
    }
    if (maxVal === 0) { drawEmptyChart(ctx, W, H, '暂无今年阅读数据'); return; }

    const pad = { top: 25, right: 15, bottom: 30, left: 40 };
    const chartW = W - pad.left - pad.right;
    const chartH = H - pad.top - pad.bottom;
    const COLORS = getColors();
    const gap = chartW / 12;
    const barW = gap * 0.55;

    drawGrid(ctx, pad, chartW, chartH, maxVal);

    values.forEach((v, i) => {
      if (v <= 0) return;
      const x = pad.left + gap * i + (gap - barW) / 2;
      const barH = (v / maxVal) * chartH;
      const y = pad.top + chartH - barH;

      const grad = ctx.createLinearGradient(x, y, x, pad.top + chartH);
      grad.addColorStop(0, '#6ab4ff');
      grad.addColorStop(1, '#4f9cf7');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.roundRect(x, y, barW, barH, [3, 3, 0, 0]);
      ctx.fill();

      ctx.fillStyle = COLORS.text;
      ctx.font = '9px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(Math.round(v) + 'm', x + barW / 2, y - 5);
    });

    const monthShort = ['1月','2月','3月','4月','5月','6月','7月','8月','9月','10月','11月','12月'];
    ctx.fillStyle = COLORS.textLight;
    ctx.font = '10px sans-serif';
    ctx.textAlign = 'center';
    values.forEach((_, i) => {
      ctx.fillText(monthShort[i], pad.left + gap * i + barW / 2 + (gap - barW) / 2, H - 5);
    });
  }

  // ── 图表辅助函数 ──
  function drawGrid(ctx, pad, chartW, chartH, maxVal) {
    const COLORS = getColors();
    ctx.strokeStyle = COLORS.grid;
    ctx.lineWidth = 0.5;
    for (let i = 0; i <= 4; i++) {
      const y = pad.top + (chartH / 4) * i;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + chartW, y);
      ctx.stroke();
      ctx.fillStyle = COLORS.textLight;
      ctx.font = '10px sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(Math.round(maxVal - (maxVal / 4) * i) + 'm', pad.left - 5, y + 3);
    }
  }

  function drawFill(ctx, points, pad, chartH, color) {
    const grad = ctx.createLinearGradient(0, pad.top, 0, pad.top + chartH);
    grad.addColorStop(0, color);
    grad.addColorStop(1, 'rgba(79, 156, 247, 0.01)');
    ctx.beginPath();
    ctx.moveTo(points[0].x, pad.top + chartH);
    points.forEach(p => ctx.lineTo(p.x, p.y));
    ctx.lineTo(points[points.length - 1].x, pad.top + chartH);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();
  }

  function drawLine(ctx, points, color, width) {
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineJoin = 'round';
    ctx.moveTo(points[0].x, points[0].y);
    points.forEach(p => ctx.lineTo(p.x, p.y));
    ctx.stroke();
  }

  function drawPoints(ctx, points, values, COLORS) {
    points.forEach((p, i) => {
      if (values[i] > 0) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
        ctx.fillStyle = COLORS.line;
        ctx.fill();
        ctx.fillStyle = COLORS.text;
        ctx.font = '10px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(Math.round(values[i]) + 'm', p.x, p.y - 8);
      }
    });
  }

  function drawEmptyChart(ctx, W, H, msg) {
    ctx.fillStyle = getColors().textLight;
    ctx.font = '14px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(msg, W / 2, H / 2);
  }

  function esc(str) {
    const d = document.createElement('div');
    d.textContent = str;
    return d.innerHTML;
  }

  return { render };
})();

export default StatsView;
