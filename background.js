// ===== Background Service Worker — GEO 自动化引擎 =====
// 所有 Tab 创建、消息通信、结果采集都在这里运行
// Popup 只负责发指令和显示结果

console.log('[GEO] Background Service Worker 启动');

// ==================== 全局状态 ====================
let isRunning = false;

// ==================== 安装 ====================
chrome.runtime.onInstalled.addListener(() => {
    console.log('[GEO] 插件已安装');
    chrome.storage.local.set({ geoResults: [], geoRunning: false, geoLog: [] });
});

// ==================== 消息入口 ====================
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'GEO_START') {
        if (isRunning) {
            sendResponse({ ok: false, error: '任务正在运行中' });
            return true;
        }
        // 异步启动，立即返回响应
        runAutomation(msg.platforms, msg.questions);
        sendResponse({ ok: true });
        return true;
    }

    if (msg.type === 'GEO_STOP') {
        isRunning = false;
        // 中断所有内容脚本
        chrome.tabs.query({}, (tabs) => {
            for (const tab of tabs) {
                chrome.tabs.sendMessage(tab.id, { type: 'GEO_ABORT' }).catch(() => { });
            }
        });
        pushStatus('已停止', 'idle');
        sendResponse({ ok: true });
        return true;
    }

    if (msg.type === 'GEO_CLEAR') {
        chrome.storage.local.set({ geoResults: [], geoLog: [] });
        sendResponse({ ok: true });
        return true;
    }

    if (msg.type === 'GEO_LOG') {
        pushLog(msg.msg, msg.level || 'normal');
        return true;
    }

    return true;
});

// ==================== 主自动化流程 ====================
async function runAutomation(platforms, questions) {
    isRunning = true;
    const total = platforms.length * questions.length;
    let done = 0;

    // 重置本次运行结果
    await setStorage({ geoRunning: true, geoResults: [] });
    pushLog(`开始自动测试：${platforms.length} 个平台 × ${questions.length} 个问题`, 'info');
    pushProgress('正在采集...', 0, total, '');

    for (const platform of platforms) {
        if (!isRunning) break;

        for (const question of questions) {
            if (!isRunning) break;

            const label = `[${platform.toUpperCase()}] ${question}`;
            pushProgress('正在采集...', done, total, label);
            pushLog(`提问: ${label}`);

            try {
                const result = await askPlatform(platform, question);
                await appendResult(result);
                pushLog(`✓ 回复 ${result.reply.length} 字`, 'success');
            } catch (e) {
                pushLog(`✗ ${e.message}`, 'error');
                await appendResult({
                    model: getPlatformConfig(platform)?.modelName || platform,
                    question,
                    reply: `[错误] ${e.message}`,
                    link: '-'
                });
            }

            done++;
            pushProgress('正在采集...', done, total, label);
        }
    }

    isRunning = false;
    pushStatus('已完成', 'idle');
    pushLog('✓ 全部完成', 'success');
    await setStorage({ geoRunning: false });
}

// ==================== 调用内容脚本 ====================
async function askPlatform(platform, question) {
    const config = getPlatformConfig(platform);
    if (!config) throw new Error(`未知平台: ${platform}`);

    // 查找或创建目标 Tab
    let tab = await findOrCreateTab(config.url);
    if (!tab) throw new Error('无法打开目标页面');

    // 通过内容脚本执行自动化
    try {
        const resp = await chrome.tabs.sendMessage(tab.id, { 
            type: 'GEO_ASK', 
            question 
        });
        
        if (resp?.success) {
            return { 
                model: config.modelName, 
                question, 
                reply: resp.reply || '(空)', 
                link: resp.link 
            };
        }
        
        // 内容脚本返回失败
        throw new Error(resp?.error || '内容脚本返回失败');
        
    } catch (e) {
        throw new Error(`内容脚本不可用: ${e.message}。请确保扩展已安装且页面已加载。`);
    }
}

async function findOrCreateTab(url) {
    const tabs = await chrome.tabs.query({ url: url + '*' });
    if (tabs.length > 0) {
        await chrome.tabs.update(tabs[0].id, { active: true });
        return tabs[0];
    }
    const tab = await chrome.tabs.create({ url, active: true });
    await new Promise(r => setTimeout(r, 2000));
    return tab;
}

// ==================== 平台配置 ====================
function getPlatformConfig(platform) {
    return {
        kimi: { url: 'https://www.kimi.com/chat/', modelName: 'Kimi' },
        doubao: { url: 'https://www.doubao.com/chat/', modelName: '豆包' },
        yuanbao: { url: 'https://yuanbao.tencent.com/chat/', modelName: '元宝' },
        qwen: { url: 'https://www.qianwen.com/', modelName: '千问' },
        deepseek: { url: 'https://chat.deepseek.com/', modelName: 'DeepSeek' },
        minimax: { url: 'https://agent.minimaxi.com/', modelName: 'MiniMax' },
        glm: { url: 'https://chatglm.cn/', modelName: '智谱GLM' }
    }[platform];
}

// ==================== 辅助函数 ====================
function pushProgress(label, current, total, currentItem) {
    chrome.storage.local.set({ geoProgress: { label, current, total, currentItem } });
    broadcast({ type: 'GEO_PROGRESS', label, current, total, currentItem });
}

function pushStatus(text, type) {
    broadcast({ type: 'GEO_STATUS', text, statusType: type });
}

function pushLog(msg, level = 'normal') {
    chrome.storage.local.get('geoLog', (d) => {
        const log = d.geoLog || [];
        log.push({ msg, level, time: new Date().toLocaleTimeString('zh-CN', { hour12: false }) });
        if (log.length > 200) log.splice(0, log.length - 200);
        chrome.storage.local.set({ geoLog: log });
    });
    broadcast({ type: 'GEO_LOG', msg, level });
}

async function appendResult(row) {
    return new Promise(resolve => {
        chrome.storage.local.get('geoResults', (d) => {
            const results = d.geoResults || [];
            results.push(row);
            chrome.storage.local.set({ geoResults: results }, () => {
                broadcast({ type: 'GEO_RESULT', row });
                resolve();
            });
        });
    });
}

function broadcast(msg) {
    chrome.runtime.sendMessage(msg).catch(() => { });
}

function setStorage(obj) {
    return new Promise(resolve => chrome.storage.local.set(obj, resolve));
}