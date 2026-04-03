// ============================================================================
// LabMind 前端原型 - 主逻辑文件
// ============================================================================
// 功能说明：
// 1. 提供三列布局界面（左侧日志、中间指令、右侧参数）
// 2. 两个弹窗：右侧结果面板、底部历史抽屉（互斥显示）
// 3. 与后端 API 交互：运行实验、轮询状态、查询历史、确认交互
//
// 后端 API 约定：
// POST /api/agent/run     - 运行实验
// GET  /api/agent/status  - 查询状态（轮询）
// GET  /api/agent/history - 查询历史
// POST /api/agent/confirm - 确认交互
// ============================================================================

document.addEventListener('DOMContentLoaded', ()=>{
  // ==========================================================================
  // 配置与 DOM 元素获取
  // ==========================================================================
  
  /** @type {string} 后端 API 基地址（开发时固定为本机 8001） */
  const API_BASE = 'http://127.0.0.1:8001';
  
  // 主要功能元素
  const runBtn = document.getElementById('runBtn');           // 运行按钮
  const stopBtn = document.getElementById('stopBtn');         // 停止按钮
  const log = document.getElementById('log');                 // 日志容器
  const results = document.getElementById('results');         // 结果容器
  const historyList = document.getElementById('historyList'); // 历史列表容器
  const paramDiff = document.getElementById('paramDiff');     // 参数对比容器
  const statusChip = document.getElementById('statusChip');
  const statusText = document.getElementById('statusText');
  
  // 结果面板元素
  const resultsToggle = document.getElementById('resultsToggle');     // 结果按钮
  const resultsPanel = document.getElementById('resultsPanel');       // 结果面板
  const overlay = document.getElementById('overlay');                 // 遮罩层
  const closePanel = document.getElementById('closePanel');           // 关闭按钮
  
  // 历史抽屉元素
  const historyDrawerBtn = document.getElementById('historyDrawerBtn');       // 历史按钮
  const historyDrawer = document.getElementById('historyDrawer');             // 历史抽屉
  const closeHistoryDrawer = document.getElementById('closeHistoryDrawer');   // 关闭按钮
  const clearHistoryBtn = document.getElementById('clearHistoryBtn');

  // 轻量级全局提示条：用于向用户展示友好错误/状态信息
  const noticeBar = document.createElement('div');
  noticeBar.id = 'noticeBar';
  noticeBar.style.cssText = [
    'position:fixed',
    'top:16px',
    'left:50%',
    'transform:translateX(-50%)',
    'z-index:2000',
    'min-width:320px',
    'max-width:min(720px, calc(100vw - 32px))',
    'padding:12px 16px',
    'border-radius:10px',
    'box-shadow:0 8px 24px rgba(0,0,0,0.16)',
    'display:none',
    'font-size:14px',
    'line-height:1.5',
    'white-space:pre-wrap'
  ].join(';');
  document.body.appendChild(noticeBar);

  // ==========================================================================
  // 工具函数
  // ==========================================================================

  /**
   * 向日志区域追加一行日志
   * @param {string} line - 日志内容
   */
  function appendLog(line){
    const el = document.createElement('div');
    el.classList.add('log-line');
    if(/^✅|^✔/.test(line)) el.classList.add('ok');
    else if(/^⚠️|失败|错误/.test(line)) el.classList.add('warn');
    else if(/^❌/.test(line)) el.classList.add('err');
    else if(/^🔔|^⏳|^▶|^→/.test(line)) el.classList.add('info');
    el.textContent = line;
    log.appendChild(el); 
    log.scrollTop = log.scrollHeight;  // 滚动到底部
  }

  /**
   * 更新顶部状态徽标（纯前端状态展示）
   * @param {'idle'|'running'|'waiting'|'done'|'error'} state
   * @param {string} [detail]
   */
  function setUiStatus(state, detail = '') {
    if (!statusChip || !statusText) return;
    statusChip.classList.remove('idle', 'running', 'waiting', 'done', 'error');
    statusChip.classList.add(state);
    const map = {
      idle: '空闲',
      running: '运行中',
      waiting: '等待确认',
      done: '已完成',
      error: '异常',
    };
    const base = map[state] || '空闲';
    statusText.textContent = detail ? `状态：${base}（${detail}）` : `状态：${base}`;
  }

  /**
   * 站内确认弹窗
   * @param {string} message
   * @returns {Promise<string|null>} null 表示取消
   */
  function requestUserConfirmation(message) {
    return new Promise((resolve) => {
      try {
        const fallback = window.prompt('请确认操作：\n' + message, '已上样，继续');
        resolve(fallback === null ? null : (fallback.trim() || '确认'));
      } catch (_e) {
        resolve(null);
      }
    });
  }

  /**
   * 展示友好提示条
   * @param {string} message
   * @param {'info'|'success'|'warning'|'error'} type
   */
  function showNotice(message, type = 'info') {
    const colors = {
      info: { bg: '#eef5ff', border: '#6ea8fe', text: '#084298' },
      success: { bg: '#ecfdf3', border: '#74c69d', text: '#146c43' },
      warning: { bg: '#fff8e1', border: '#f0ad4e', text: '#8a5a00' },
      error: { bg: '#fff1f2', border: '#f87171', text: '#b42318' },
    };
    const style = colors[type] || colors.info;
    noticeBar.style.background = style.bg;
    noticeBar.style.border = `1px solid ${style.border}`;
    noticeBar.style.color = style.text;
    noticeBar.textContent = message;
    noticeBar.style.display = 'block';

    clearTimeout(window._noticeTimer);
    window._noticeTimer = setTimeout(() => {
      noticeBar.style.display = 'none';
    }, type === 'error' ? 6000 : 3500);
  }

  /**
   * 统一错误处理：日志 + 提示条 + 控制台
   * @param {string} context
   * @param {unknown} err
   */
  function handleError(context, err) {
    const msg = err instanceof Error ? err.message : String(err || '未知错误');
    const friendly = `${context}失败：${msg}`;
    appendLog('❌ ' + friendly);
    showNotice(friendly, 'error');
    console.error(`[${context}]`, err);
  }

  /**
   * 带重试的 JSON 请求封装，避免网络抖动直接把交互打断。
   * @param {string} url
   * @param {RequestInit} options
   * @param {{label?: string, retry?: number, retryDelayMs?: number}} config
   */
  async function fetchJsonWithRetry(url, options = {}, config = {}) {
    const label = config.label || '请求';
    const retry = Number.isInteger(config.retry) ? config.retry : 1;
    const retryDelayMs = config.retryDelayMs || 800;
    let lastErr;

    for (let attempt = 0; attempt <= retry; attempt += 1) {
      try {
        const res = await fetch(url, options);
        let payload = null;
        const text = await res.text();
        if (text) {
          try {
            payload = JSON.parse(text);
          } catch (_jsonErr) {
            payload = text;
          }
        }

        if (!res.ok) {
          const detail = payload && typeof payload === 'object'
            ? (payload.detail || payload.message || JSON.stringify(payload))
            : (payload || res.statusText || '请求失败');
          throw new Error(`HTTP ${res.status}：${detail}`);
        }

        return payload;
      } catch (err) {
        lastErr = err;
        if (attempt < retry) {
          const waitMs = retryDelayMs * Math.pow(2, attempt);
          appendLog(`⚠️ ${label}暂时失败，${waitMs}ms 后自动重试（第 ${attempt + 1} 次）...`);
          await new Promise(r => setTimeout(r, waitMs));
        }
      }
    }

    throw lastErr;
  }

  /**
   * 切换按钮忙碌状态
   * @param {HTMLButtonElement|null} button
   * @param {boolean} busy
   * @param {string} text
   */
  function setButtonBusy(button, busy, text) {
    if (!button) return;
    if (busy) {
      if (!button.dataset.originalText) button.dataset.originalText = button.textContent || '';
      button.disabled = true;
      if (text) button.textContent = text;
    } else {
      button.disabled = false;
      if (button.dataset.originalText) button.textContent = button.dataset.originalText;
    }
  }

  /**
   * 格式化结果展示（力学指标 + 曲线图）
   * @param {Object} results - 结果数据
   * @param {string} runId - 运行 ID
   * @returns {string} HTML 字符串
   */
  function formatResultsDisplay(results, runId) {
    // 递归查找 image_file 字段
    function findImageFile(obj) {
      if (!obj || typeof obj !== 'object') return null;
      if (obj.image_file) return obj.image_file;
      for (let key in obj) {
        if (obj[key] && typeof obj[key] === 'object') {
          let found = findImageFile(obj[key]);
          if (found) return found;
        }
      }
      return null;
    }

    // 提取指标数据（支持中英文字段名）
    function extractMetric(data, names) {
      for (let name of names) {
        if (data[name] !== undefined) return data[name];
      }
     return undefined;
    }

    // 确保 results 是对象
    let data = results;
    if (typeof data === 'string') {
      try { data = JSON.parse(data); } catch(e) { data = {}; }
    }
    // 如果 data 有 results 字段且是对象，则使用它（处理嵌套）
    if (data.results && typeof data.results === 'object') data = data.results;
  
    // 控制台输出调试信息
    console.log('formatResultsDisplay received:', data);

    // 定义指标映射（别名列表）
    const metricMappings = {
      'Fm (kN)': ['Fm (kN)', 'Fm', '最大载荷 Fm', '最大力 Fm', 'peak_force_N'],
      'Rm (MPa)': ['Rm (MPa)', 'Rm', '抗拉强度 Rm'],
      'E (MPa)': ['E (MPa)', 'E', '弹性模量 E'],
      'Rp0.2 (MPa)': ['Rp0.2 (MPa)', 'Rp0.2', '屈服强度 Rp0.2'],
      'A (%)': ['A (%)', 'A', '断后伸长率 A'],
      'n': ['n', '加工硬化指数 n', 'strain hardening exponent'],
      'Energy (J)': ['Energy (J)', 'Energy', '吸收能量 Energy', '断裂能量']
    };

    let hasMetrics = false;
    let metricsHtml = '<table class="results-table"><thead><tr><th>指标</th><th>数值</th></tr></thead><tbody>';
    
    for (let [displayName, aliases] of Object.entries(metricMappings)) {
      let value = extractMetric(data, aliases);
      if (value !== undefined && value !== null) {
        hasMetrics = true;
        // 格式化数值：保留合适的小数位
        let numValue = parseFloat(value);
        let formatted = isNaN(numValue) ? value : (Number.isInteger(numValue) ? numValue : numValue.toFixed(2));
        metricsHtml += `<tr><td>${displayName}</td><td>${formatted}${displayName.includes('kN') ? ' kN' : (displayName.includes('MPa') ? ' MPa' : (displayName === 'A (%)' ? ' %' : (displayName === 'Energy (J)' ? ' J' : '')))}</td></tr>`;
      }
    }
    metricsHtml += '</tbody></table>';
    if (!hasMetrics) metricsHtml = '';
  
    // 图像显示
    const imagePath = findImageFile(results);
    let imageHtml = '';
    if (imagePath) {
      const imageUrl = `${API_BASE}/api/agent/result_image?run_id=${encodeURIComponent(runId)}&_ts=${Date.now()}`;
      imageHtml = `<div class="results-image"><img src="${imageUrl}" alt="力 - 位移曲线" onerror="this.onerror=null; this.src=''; this.alt='图像加载失败';" /></div>`;
    }
  
    if (imageHtml || metricsHtml) {
      return `<div class="results-container">${imageHtml}${metricsHtml}</div>`;
    } else {
      // 如果既无指标也无图像，显示原始数据（便于调试）
      return `<pre>${JSON.stringify(data, null, 2)}</pre>`;
    }
  }

  // ==========================================================================
  // 弹窗控制函数（互斥逻辑）
  // ==========================================================================

  /**
   * 关闭所有弹窗（结果面板 + 历史抽屉 + 遮罩层）
   */
  function closeAllDrawers(){
    resultsPanel.classList.remove('open');
    historyDrawer.classList.remove('open');
    overlay.classList.remove('show');
  }

  /**
   * 打开结果面板（自动先关闭其他弹窗）
   */
  function openResultsPanel(){
    closeAllDrawers();  // 互斥：先关闭其他弹窗
    resultsPanel.classList.add('open');
    overlay.classList.add('show');
  }

  /**
   * 关闭结果面板（检查是否还有其他弹窗打开）
   */
  function closeResultsPanel(){
    resultsPanel.classList.remove('open');
    // 只有当历史抽屉也关闭时，才隐藏遮罩层
    if(!historyDrawer.classList.contains('open')){
      overlay.classList.remove('show');
    }
  }

  /**
   * 打开历史抽屉（自动先关闭其他弹窗，并加载历史数据）
   */
  function openHistoryDrawer(){
    closeAllDrawers();  // 互斥：先关闭其他弹窗
    historyDrawer.classList.add('open');
    overlay.classList.add('show');
    fetchHistory();  // 加载历史数据
  }

  /**
   * 关闭历史抽屉（检查是否还有其他弹窗打开）
   */
  function closeHistoryDrawerFunc(){
    historyDrawer.classList.remove('open');
    // 只有当结果面板也关闭时，才隐藏遮罩层
    if(!resultsPanel.classList.contains('open')){
      overlay.classList.remove('show');
    }
  }

  // ==========================================================================
  // 事件监听器
  // ==========================================================================

  // 结果面板事件
  resultsToggle.addEventListener('click', openResultsPanel);
  closePanel.addEventListener('click', closeResultsPanel);
  // 遮罩层点击：关闭当前打开的弹窗
  overlay.addEventListener('click', () => {
    if(resultsPanel.classList.contains('open')){
      closeResultsPanel();
    } else if(historyDrawer.classList.contains('open')){
      closeHistoryDrawerFunc();
    }
  });
  
  // 历史抽屉事件
  historyDrawerBtn.addEventListener('click', openHistoryDrawer);
  closeHistoryDrawer.addEventListener('click', closeHistoryDrawerFunc);

  if (clearHistoryBtn) {
    clearHistoryBtn.addEventListener('click', async () => {
      if (!confirm('⚠️ 确定要清除所有历史记录吗？此操作不可恢复。')) return;
      setButtonBusy(clearHistoryBtn, true, '清除中...');
      try {
        const data = await fetchJsonWithRetry(API_BASE + '/api/agent/clear_history', { method: 'POST' }, { label: '清除历史', retry: 0 });
        if (data.status === 'ok') {
          appendLog('🗑️ 历史记录已清除。');
          showNotice('历史记录已清除。', 'success');
          fetchHistory();  // 刷新历史列表
        } else {
          throw new Error(data.message || '清除历史失败');
        }
      } catch (err) {
        handleError('清除历史', err);
      } finally {
        setButtonBusy(clearHistoryBtn, false);
      }
    });
  }

  // ==========================================================================
  // API 调用函数
  // ==========================================================================

  /**
   * 查询历史推荐（相似工作流）
   */
  async function fetchHistory(){
    historyList.innerHTML = '正在查询...';
    try{
      const q = encodeURIComponent(document.getElementById('prompt').value||'');
      const arr = await fetchJsonWithRetry(
        API_BASE + '/api/agent/history?query='+q,
        {},
        { label: '查询历史', retry: 1, retryDelayMs: 600 }
      );
      if(!arr.length) historyList.innerHTML = '<i>无相似历史。</i>';
      else{
        historyList.innerHTML = '';
        arr.forEach(r=>{
          const d = document.createElement('div'); d.className='histItem';
          d.innerHTML = `<b>${r.timestamp}</b> (${r.test_type})<br/><small>${JSON.stringify(r.parameters)}</small>`;
          historyList.appendChild(d);
        });
      }
    }catch(e){
      historyList.innerHTML = '<i>历史查询失败，稍后可重试。</i>';
      handleError('查询历史', e);
    }
  }

  /**
   * 运行实验按钮点击事件
   */
  runBtn.addEventListener('click', async ()=>{
    appendLog('▶ 准备运行智能体...');
    setUiStatus('running');
    setButtonBusy(runBtn, true, '运行中...');
    
    // 构建请求参数
    const payload = {
      prompt: document.getElementById('prompt').value,
      params: {
        so: Number(document.getElementById('so').value)||null,
        l0: Number(document.getElementById('l0').value)||null,
        test_type: document.getElementById('test_type').value,
        speed_mm_s: Number(document.getElementById('speed_mm_s').value)||null,
        max_displacement: Number(document.getElementById('max_displacement').value)||null,
        max_force: Number(document.getElementById('max_force').value)||null,
      }
    };

    appendLog('→ 发送请求到后端 /api/agent/run（原型）');
    try{
      const data = await fetchJsonWithRetry(API_BASE + '/api/agent/run', {
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify(payload)
      }, { label: '启动实验', retry: 1, retryDelayMs: 900 });
      appendLog('✔ run_id: '+data.run_id);
      showNotice('实验任务已提交，正在等待执行结果。', 'success');
      pollStatus(data.run_id);  // 开始轮询状态
    }catch(err){ 
      handleError('启动实验', err);
      setUiStatus('error', '启动失败');
      results.innerHTML='出错'; 
    } finally {
      setButtonBusy(runBtn, false);
    }
  });

  /**
   * 紧急停止按钮点击事件
   */
  stopBtn.addEventListener('click', async () => {
    const runId = window.currentRunId;
    if (!runId) {
      appendLog('⚠️ 没有正在运行的实验，无法执行紧急停止');
      showNotice('当前没有正在运行的实验。', 'warning');
      return;
    }
    appendLog('⚠️ 正在发送紧急停止请求...');
    try {
      const data = await fetchJsonWithRetry(API_BASE + '/api/agent/emergency_stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ run_id: runId })
      }, { label: '紧急停止', retry: 0 });
      if (data.status === 'ok') {
        appendLog('✅ 紧急停止指令已发送，实验将终止');
        showNotice('紧急停止已发送。', 'warning');
      } else {
        throw new Error(data.message || '紧急停止失败');
      }
    } catch (err) {
      handleError('紧急停止', err);
    }
  });

  /**
   * 轮询实验状态（核心逻辑）
   * @param {string} run_id - 运行 ID
   */
  async function pollStatus(run_id){
    window.currentRunId = run_id;
    appendLog('⏳ 开始轮询状态...');
    let consecutiveFailures = 0;
    try{
      // 跟踪每个运行的日志索引，避免重复追加
      if(!window._lastLogIndex) window._lastLogIndex = {};
      if(typeof window._lastLogIndex[run_id] === 'undefined') window._lastLogIndex[run_id] = 0;
      
      while(true){
        let s;
        try {
          s = await fetchJsonWithRetry(
            API_BASE + '/api/agent/status?run_id='+encodeURIComponent(run_id),
            {},
            { label: '查询状态', retry: 1, retryDelayMs: 700 }
          );
          consecutiveFailures = 0;
        } catch (statusErr) {
          consecutiveFailures += 1;
          appendLog(`⚠️ 状态查询失败（第 ${consecutiveFailures} 次）：${statusErr.message}`);
          if (consecutiveFailures >= 3) {
            throw new Error('连续多次查询状态失败，已停止轮询。请检查后端服务是否正常。');
          }
          await new Promise(r=>setTimeout(r, 1500));
          continue;
        }
        
        // 追加新日志（避免重复）
        if(s.logs && Array.isArray(s.logs)){
          const start = window._lastLogIndex[run_id] || 0;
          for(let i = start; i < s.logs.length; i++) appendLog(s.logs[i]);
          window._lastLogIndex[run_id] = s.logs.length;
        }
        
        // 更新参数对比
        if(s.param_diff) paramDiff.textContent = s.param_diff;
        
        // 处理等待前端确认的交互
                // 处理等待前端确认的交互
        if(s.awaiting_confirm){
          setUiStatus('waiting');
          appendLog('🔔 需要人工确认：'+s.awaiting_confirm);
          if(!window._confirmHandled) window._confirmHandled = {};
          if(!window._confirmHandled[run_id]){
            const userInput = await requestUserConfirmation(s.awaiting_confirm);
            let confirmPayload = { run_id };
            let logMsg = '';
            
            if (userInput === null) {
              // 用户点击了取消
              confirmPayload.user_input = 'cancel';
              logMsg = '用户取消了操作';
            } else {
              confirmPayload.user_input = userInput.trim() || '确认';
              logMsg = '已发送确认';
            }
            
            try{
              await fetchJsonWithRetry(API_BASE + '/api/agent/confirm', {
                method:'POST',
                headers:{'Content-Type':'application/json'},
                body:JSON.stringify(confirmPayload)
              }, { label: '发送确认', retry: 1, retryDelayMs: 600 });
              appendLog('✔ ' + logMsg);
              showNotice('确认信息已发送。', 'success');
              setUiStatus('running');
            } catch(e){ 
              handleError('发送确认', e);
              setUiStatus('error', '确认失败');
            }
            window._confirmHandled[run_id] = true;
          }
        }
        
        // 任务完成或出错
        if(s.status==='done' || s.status==='error' || s.status==='cancelled'){
            appendLog('✅ 任务完成：'+s.status);
            if(s.results){
                const formatted = formatResultsDisplay(s.results, run_id);
                results.innerHTML = formatted;
                // 自动打开结果面板（遵守互斥逻辑）
                openResultsPanel();
                appendLog('📊 结果已生成，包含力学性能指标和力 - 位移曲线。');
                setUiStatus('done');
            } else if(s.status==='cancelled') {
                results.innerHTML = '用户已取消实验';
                setUiStatus('idle', '已取消');
              } else if (s.status === 'error') {
                setUiStatus('error', '任务异常');
            }
            window.currentRunId = null;
            break;
          }
        
        // 等待 1.5 秒后继续轮询
        await new Promise(r=>setTimeout(r,1500));
      }
    }catch(e){ 
      handleError('轮询状态', e); 
      setUiStatus('error', '轮询失败');
      showNotice('任务轮询已停止，你可以稍后重试或查看后端状态。', 'warning');
    }
  }

  // ==========================================================================
  // 初始化
  // ==========================================================================
  setUiStatus('idle');
  fetchHistory();  // 页面加载时查询历史
});
