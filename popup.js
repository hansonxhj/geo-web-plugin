// ===== GEO 量化统计 Popup — 纯 UI 层 =====
// 所有自动化逻辑由 background.js 执行
// Popup 只负责：发指令 / 渲染结果 / 显示进度

let results = [];
let isRunning = false;
let logOpen = true;
const MAX_RENDER_REPLY_CHARS = 500;
const MAX_RENDER_ROWS = 100;
const MAX_RESTORE_LOG_LINES = 80;

// ==================== 问题管理 ====================
function updateQNumbers() {
  document.querySelectorAll('.question-item').forEach((item, i) => {
    item.querySelector('.q-num').textContent = `Q${i + 1}`;
  });
}

function addQuestion() {
  const list = document.getElementById('questionsList');
  const item = document.createElement('div');
  item.className = 'question-item';
  item.innerHTML = `
    <span class="q-num">Q?</span>
    <input type="text" class="q-input" placeholder="请输入问题..." />
    <button class="q-remove">×</button>
  `;
  list.appendChild(item);
  updateQNumbers();
  item.querySelector('.q-input').focus();
}

function removeQuestion(btn) {
  if (document.querySelectorAll('.question-item').length <= 1) {
    addLog('至少保留一个问题', 'error');
    return;
  }
  btn.closest('.question-item').remove();
  updateQNumbers();
}

function getQuestions() {
  return Array.from(document.querySelectorAll('.q-input'))
    .map(el => el.value.trim())
    .filter(q => q.length > 0);
}

// ==================== 状态 ====================
function setStatus(text, type = 'idle') {
  const dot = document.querySelector('.status-dot');
  const label = document.getElementById('statusText');
  label.textContent = text;
  dot.className = 'status-dot';
  if (type === 'running') dot.classList.add('running');
  if (type === 'error') dot.classList.add('error');
}

function setRunningUI(running) {
  isRunning = running;
  const btn = document.getElementById('runBtn');
  btn.disabled = running;
  btn.classList.toggle('running', running);
  btn.querySelector('span').textContent = running ? '测试中... (后台运行)' : '开始自动测试';
}

// ==================== 进度 ====================
function setProgress(label, current, total, currentItem = '') {
  document.getElementById('progressWrap').style.display = 'block';
  document.getElementById('progressLabel').textContent = label;
  document.getElementById('progressCounter').textContent = `${current}/${total}`;
  document.getElementById('progressFill').style.width = total > 0 ? `${(current / total) * 100}%` : '0%';
  document.getElementById('progressCurrent').textContent = currentItem;
}

function hideProgress() {
  document.getElementById('progressWrap').style.display = 'none';
}

// ==================== 日志 ====================
function addLog(msg, level = 'normal') {
  document.getElementById('logSection').style.display = 'block';
  const body = document.getElementById('logBody');
  const time = new Date().toLocaleTimeString('zh-CN', { hour12: false });
  const line = document.createElement('div');
  line.className = 'log-line';
  line.innerHTML = `<span class="log-time">${time}</span><span class="log-msg ${level}">${msg}</span>`;
  body.appendChild(line);
  body.scrollTop = body.scrollHeight;
}

function toggleLog() {
  logOpen = !logOpen;
  document.getElementById('logBody').classList.toggle('open', logOpen);
  document.getElementById('logArrow').classList.toggle('open', logOpen);
}

// ==================== 结果渲染 ====================
function renderResults() {
  const section = document.getElementById('resultsSection');
  const empty = document.getElementById('emptyState');
  const body = document.getElementById('resultsBody');

  if (results.length === 0) {
    section.style.display = 'none';
    empty.style.display = 'flex';
    return;
  }

  empty.style.display = 'none';
  section.style.display = 'block';
  document.getElementById('resultsCount').textContent = `${results.length} 条记录`;

  body.innerHTML = '';
  const visibleResults = results.slice(-MAX_RENDER_ROWS);
  visibleResults.forEach((row, idx) => {
    const tr = document.createElement('tr');
    tr.className = 'result-row-anim';
    tr.style.animationDelay = `${idx * 0.04}s`;

    let modelClass = 'kimi';
    const lowerModel = row.model.toLowerCase();
    if (lowerModel.includes('doubao') || lowerModel.includes('豆包')) modelClass = 'doubao';
    else if (lowerModel.includes('yuanbao') || lowerModel.includes('元宝')) modelClass = 'yuanbao';
    else if (lowerModel.includes('qwen') || lowerModel.includes('千问')) modelClass = 'qwen';
    else if (lowerModel.includes('deepseek')) modelClass = 'deepseek';
    else if (lowerModel.includes('minimax')) modelClass = 'minimax';
    else if (lowerModel.includes('glm') || lowerModel.includes('智谱')) modelClass = 'glm';

    const reply = String(row.reply || '');
    const displayReply = reply.length > MAX_RENDER_REPLY_CHARS
      ? `${reply.slice(0, MAX_RENDER_REPLY_CHARS)}...`
      : reply;
    const replyClass = reply.startsWith('[错误]') ? 'error-text' : '';
    const linkHtml = row.link && row.link !== '-'
      ? `<a href="${row.link}" target="_blank">
           <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
           打开
         </a>`
      : `<span class="no-link">无链接</span>`;

    tr.innerHTML = `
      <td><span class="model-badge ${modelClass}">${row.model}</span></td>
      <td style="font-size:11.5px">${escapeHtml(row.question)}</td>
      <td><div class="reply-text ${replyClass}" title="${escapeHtml(reply.length > MAX_RENDER_REPLY_CHARS ? '回复已截断显示，导出保留完整内容' : '')}">${escapeHtml(displayReply)}</div></td>
      <td class="link-cell">${linkHtml}</td>
    `;
    body.appendChild(tr);
  });

  if (results.length > visibleResults.length) {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td colspan="4" style="text-align:center;color:#8b90a8;font-size:11px;padding:8px">
        仅显示最近 ${visibleResults.length} 条，导出会包含全部 ${results.length} 条
      </td>
    `;
    body.insertBefore(tr, body.firstChild);
  }
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// ==================== 操作 ====================
function clearResults() {
  results = [];
  chrome.storage.local.remove(['geoResults', 'geoLog', 'geoProgress']); // 物理清空存储
  chrome.runtime.sendMessage({ type: 'GEO_CLEAR' });
  renderResults();
  addLog('已清空所有结果和存储', 'info');
}

function exportCSV() {
  if (results.length === 0) { addLog('暂无数据可导出', 'error'); return; }
  const header = ['模型', '问题', '回复', '会话链接'];
  const rows = results.map(r => [
    `"${r.model}"`,
    `"${r.question.replace(/"/g, '""')}"`,
    `"${r.reply.replace(/"/g, '""')}"`,
    `"${r.link || '-'}"`
  ]);
  const csv = '\uFEFF' + [header, ...rows].map(r => r.join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `GEO统计_${new Date().toLocaleDateString('zh-CN').replace(/\//g, '-')}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  addLog(`已导出 ${results.length} 条数据`, 'success');
}

// ==================== 启动自动化 ====================
function startAutomation() {
  if (isRunning) { addLog('任务正在后台运行中', 'error'); return; }

  const questions = getQuestions();
  if (questions.length === 0) { addLog('请至少填写一个问题', 'error'); return; }

  const platforms = [];
  if (document.getElementById('chk-kimi').checked) platforms.push('kimi');
  if (document.getElementById('chk-doubao').checked) platforms.push('doubao');
  if (document.getElementById('chk-yuanbao').checked) platforms.push('yuanbao');
  if (document.getElementById('chk-qwen').checked) platforms.push('qwen');
  if (document.getElementById('chk-deepseek').checked) platforms.push('deepseek');
  if (document.getElementById('chk-minimax').checked) platforms.push('minimax');
  if (document.getElementById('chk-glm').checked) platforms.push('glm');
  
  if (platforms.length === 0) { addLog('请至少选择一个平台', 'error'); return; }

  // 发送给 background 执行
  chrome.runtime.sendMessage({ type: 'GEO_START', platforms, questions }, (res) => {
    if (chrome.runtime.lastError) {
      addLog(`启动失败: ${chrome.runtime.lastError.message}`, 'error');
      return;
    }
    if (res?.ok) {
      setRunningUI(true);
      setStatus('运行中', 'running');
      addLog(`✈ 已发送给后台执行，关闭弹窗不影响运行`, 'info');
      // 清空本次旧结果显示
      results = [];
      renderResults();
    } else {
      addLog(`启动被拒绝: ${res?.error || '未知'}`, 'error');
    }
  });
}

// ==================== 监听 background 消息 ====================
chrome.runtime.onMessage.addListener((msg) => {
  switch (msg.type) {
    case 'GEO_PROGRESS':
      setProgress(msg.label, msg.current, msg.total, msg.currentItem);
      break;

    case 'GEO_STATUS':
      setStatus(msg.text, msg.statusType);
      if (msg.statusType !== 'running') {
        setRunningUI(false);
        setTimeout(hideProgress, 3000);
      }
      break;

    case 'GEO_LOG':
      addLog(msg.msg, msg.level);
      break;

    case 'GEO_RESULT':
      results.push(msg.row);
      renderResults();
      break;
  }
});

// ==================== 初始化：恢复状态 ====================
document.addEventListener('DOMContentLoaded', () => {
  bindEvents();
  requestAnimationFrame(restoreState);
});

function restoreState() {
  chrome.runtime.sendMessage({ type: 'GEO_GET_STATE' }, (state) => {
    const running = !chrome.runtime.lastError && !!state?.running;
    restoreStorageState(running);
  });
}

function restoreStorageState(running) {
  // 从 storage 恢复上次结果和运行状态
  chrome.storage.local.get(['geoResults', 'geoLog', 'geoProgress'], (data) => {
    setRunningUI(running);
    setStatus(running ? '运行中' : '就绪', running ? 'running' : 'idle');
    if (!running) hideProgress();

    // 恢复结果
    if (Array.isArray(data.geoResults) && data.geoResults.length > 0) {
      results = data.geoResults;
      renderResults();
      addLog(`已恢复 ${results.length} 条历史记录`, 'info');
    }

    // 恢复运行状态
    if (running) {
      addLog('后台任务仍在运行中...', 'info');
    }

    // 恢复进度
    if (data.geoProgress && running) {
      const p = data.geoProgress;
      setProgress(p.label, p.current, p.total, p.currentItem);
    }

    // 恢复日志（最近一部分）
    if (Array.isArray(data.geoLog) && data.geoLog.length > 0) {
      const body = document.getElementById('logBody');
      const logSection = document.getElementById('logSection');
      logSection.style.display = 'block';
      data.geoLog.slice(-MAX_RESTORE_LOG_LINES).forEach(entry => {
        const line = document.createElement('div');
        line.className = 'log-line';
        line.innerHTML = `<span class="log-time">${entry.time}</span><span class="log-msg ${entry.level}">${entry.msg}</span>`;
        body.appendChild(line);
      });
      body.scrollTop = body.scrollHeight;
    }
  });
}

function bindEvents() {
  // 按钮事件绑定
  document.getElementById('runBtn').addEventListener('click', startAutomation);
  document.getElementById('exportBtn').addEventListener('click', exportCSV);
  document.getElementById('clearBtn').addEventListener('click', clearResults);
  document.getElementById('addQuestionBtn').addEventListener('click', addQuestion);
  document.getElementById('logHeader').addEventListener('click', toggleLog);

  // 事件委托：处理动态生成的 q-remove 按钮
  document.getElementById('questionsList').addEventListener('click', (e) => {
    if (e.target.classList.contains('q-remove')) {
      removeQuestion(e.target);
    }
  });

  // chip 样式同步
  document.querySelectorAll('.chip input').forEach(chk => {
    chk.addEventListener('change', () => {
      chk.closest('.chip').classList.toggle('active', chk.checked);
    });
  });
}
