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

    if (msg.type === 'GEO_GET_STATE') {
        if (!isRunning) {
            chrome.storage.local.set({ geoRunning: false });
        }
        sendResponse({ ok: true, running: isRunning });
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

    for (let qIndex = 0; qIndex < questions.length; qIndex++) {
        const question = questions[qIndex];
        if (!isRunning) break;

        pushLog(`开始第 ${qIndex + 1}/${questions.length} 个问题：${question}`, 'info');

        for (const platform of platforms) {
            if (!isRunning) break;

            const label = `[${platform.toUpperCase()}] ${question}`;
            pushProgress('正在采集...', done, total, label);
            pushLog(`提问: ${label}`);

            try {
                const result = await askPlatform(platform, question);
                const row = toResultRow(result);
                await appendResult(row);
                if (result.partial) {
                    pushLog(`⚠ 回复已保存，但分享链接待补充: ${result.error || '未知原因'}，保留标签页 tabId=${result.tabId}`, 'warning');
                } else {
                    pushLog(`✓ 回复 ${row.reply.length} 字`, 'success');
                }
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

    pushLog(`[${config.modelName}] 新建会话标签页...`, 'info');
    // 每个问题都打开一个新 Tab，避免复用旧会话导致回复带上历史上下文。
    let tab = await createFreshTab(config.url);
    if (!tab) throw new Error('无法打开目标页面');
    pushLog(`[${config.modelName}] 标签页已打开: tabId=${tab.id}`, 'info');

    try {
        await waitForTabLoaded(tab.id, 15000);
        pushLog(`[${config.modelName}] 页面加载完成，开始执行内容脚本`, 'info');
    } catch (e) {
        // 有些 SPA 会长期保持 loading 状态，但 DOM 已可用；交给内容脚本继续等待输入框。
        pushLog(`[${config.modelName}] 页面加载状态超时，继续尝试内容脚本等待 DOM`, 'warning');
    }

    await injectMainWorldClipboardBridge(tab.id, platform, config.modelName);

    // 通过内容脚本执行自动化。扩展刚更新后，已打开的页面可能还没有注入内容脚本，
    // 这里会自动注入对应平台脚本并重试一次。
    try {
        let resp;
        try {
            resp = await sendAskMessage(tab.id, platform, question);
        } catch (e) {
            pushLog(`[${config.modelName}] 内容脚本未响应，尝试重新注入...`, 'info');
            await injectContentScript(tab.id, config.script);
            await sleep(600);
            resp = await sendAskMessage(tab.id, platform, question);
        }
        
        if (resp?.success) {
            const result = { 
                model: config.modelName, 
                question, 
                reply: resp.reply || '(空)', 
                link: resp.link 
            };
            await closeTabAfterSuccess(tab.id, config.modelName);
            return result;
        }

        if (resp?.partial) {
            const recoveredLink = await recoverGlmShareLinkIfNeeded(platform, tab.id, config.modelName);
            if (recoveredLink) {
                pushLog(`[${config.modelName}] ✓ Debugger 真实点击补获分享链接`, 'success');
                await closeTabAfterSuccess(tab.id, config.modelName);
                return {
                    model: config.modelName,
                    question,
                    reply: resp.reply || '(空)',
                    link: recoveredLink
                };
            }

            pushLog(`[${config.modelName}] 回复已获取但链接失败，保留标签页便于补链: tabId=${tab.id}`, 'warning');
            return {
                model: config.modelName,
                question,
                reply: resp.reply || '(空)',
                link: resp.link || '待补充',
                partial: true,
                error: resp.error || '分享链接获取失败',
                tabId: tab.id
            };
        }
        
        // 内容脚本返回失败
        throw new Error(resp?.error || '内容脚本返回失败');
        
    } catch (e) {
        pushLog(`[${config.modelName}] 执行失败，保留标签页便于排查: tabId=${tab.id}`, 'warning');
        throw new Error(`内容脚本不可用: ${e.message}。请确保扩展已安装且页面已加载。`);
    }
}

function toResultRow(result) {
    return {
        model: result.model,
        question: result.question,
        reply: result.reply,
        link: result.link || '-'
    };
}

async function createFreshTab(url) {
    const tab = await chrome.tabs.create({ url, active: true });
    await new Promise(r => setTimeout(r, 2000));
    return tab;
}

async function sendAskMessage(tabId, platform, question) {
    return chrome.tabs.sendMessage(tabId, {
        type: 'GEO_ASK',
        platform,
        question
    });
}

async function injectContentScript(tabId, scriptFile) {
    if (!scriptFile) throw new Error('缺少内容脚本配置');
    await chrome.scripting.executeScript({
        target: { tabId },
        files: [scriptFile]
    });
}

async function injectMainWorldClipboardBridge(tabId, platform, modelName) {
    try {
        await chrome.scripting.executeScript({
            target: { tabId },
            world: 'MAIN',
            func: (eventName, markerName, platformName) => {
                if (window[markerName]) return;
                window[markerName] = true;

                const emit = (text) => {
                    if (!text || !String(text).includes('http')) return;
                    window[`__geo_${platformName}_last_clipboard_text__`] = String(text);
                    window.dispatchEvent(new CustomEvent(eventName, {
                        detail: { text: String(text) }
                    }));
                };

                const originalPrompt = window.prompt;
                window.prompt = function(message, defaultValue) {
                    emit(defaultValue || message);
                    return defaultValue || '';
                };

                if (navigator.clipboard?.writeText) {
                    const originalWriteText = navigator.clipboard.writeText.bind(navigator.clipboard);
                    navigator.clipboard.writeText = function(text) {
                        emit(text);
                        return originalWriteText(text);
                    };
                }

                document.addEventListener('copy', (event) => {
                    const data = event.clipboardData;
                    const text = data && (data.getData('text/plain') || data.getData('text'));
                    emit(text || window.getSelection()?.toString());
                }, true);
            },
            args: [`geo-${platform}-clipboard`, `__geo_${platform}_main_clipboard_bridge__`, platform]
        });
        pushLog(`[${modelName}] 已安装主世界剪贴板桥接`, 'info');
    } catch (e) {
        pushLog(`[${modelName}] 主世界剪贴板桥接安装失败，继续执行: ${e.message}`, 'warning');
    }
}

async function recoverGlmShareLinkIfNeeded(platform, tabId, modelName) {
    if (platform !== 'glm') return null;

    try {
        pushLog(`[${modelName}] 尝试 Debugger 真实鼠标点击补获分享链接...`, 'info');
        const before = await readTabClipboardLink(tabId, platform);
        if (before) {
            pushLog(`[${modelName}] Debugger 前已读到分享链接`, 'success');
            return before;
        }

        const point = await chrome.tabs.sendMessage(tabId, { type: 'GEO_GLM_SHARE_COORDS' });
        if (!point?.success) {
            pushLog(`[${modelName}] 获取分享按钮坐标失败: ${point?.error || '未知错误'}`, 'warning');
            return null;
        }

        pushLog(`[${modelName}] Debugger 点击坐标: (${point.x}, ${point.y}), hit=${point.hit || '-'}`, 'info');
        await dispatchDebuggerMouseClick(tabId, point.x, point.y);

        for (let i = 0; i < 40; i++) {
            await sleep(300);
            const link = await readTabClipboardLink(tabId, platform);
            if (link) return link;
        }

        return null;
    } catch (e) {
        pushLog(`[${modelName}] Debugger 补获失败: ${e.message}`, 'warning');
        return null;
    }
}

async function dispatchDebuggerMouseClick(tabId, x, y) {
    const target = { tabId };
    let attached = false;
    try {
        await chrome.debugger.attach(target, '1.3');
        attached = true;
        await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', {
            type: 'mouseMoved',
            x: Math.max(1, x - 28),
            y: Math.max(1, y - 16),
            button: 'none',
            pointerType: 'mouse'
        });
        await sleep(120);
        await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', {
            type: 'mouseMoved',
            x,
            y,
            button: 'none',
            pointerType: 'mouse'
        });
        await sleep(500);
        await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', {
            type: 'mousePressed',
            x,
            y,
            button: 'left',
            buttons: 1,
            clickCount: 1,
            pointerType: 'mouse'
        });
        await sleep(90);
        await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', {
            type: 'mouseReleased',
            x,
            y,
            button: 'left',
            buttons: 0,
            clickCount: 1,
            pointerType: 'mouse'
        });
    } finally {
        if (attached) {
            try { await chrome.debugger.detach(target); } catch (_) { }
        }
    }
}

async function readTabClipboardLink(tabId, platform) {
    if (platform === 'glm') {
        try {
            const resp = await chrome.tabs.sendMessage(tabId, { type: 'GEO_GLM_READ_LINK' });
            if (resp?.link) return resp.link;
        } catch (_) { }
    }

    const [result] = await chrome.scripting.executeScript({
        target: { tabId },
        func: (platformName) => {
            const extractExpectedLink = (text) => {
                if (!text || !String(text).includes('http')) return null;
                const urls = String(text).match(/https?:\/\/[^\s"'<>，。；、)）\]]+/g) || [];
                for (const rawUrl of urls) {
                    try {
                        const url = new URL(rawUrl);
                        const host = url.hostname.toLowerCase();
                        if (platformName === 'glm' && (host === 'chatglm.cn' || host.endsWith('.chatglm.cn')) && url.pathname.startsWith('/share/')) {
                            return url.href;
                        }
                    } catch (_) { }
                }
                return null;
            };

            const marker = window[`__geo_${platformName}_last_clipboard_text__`];
            const markerLink = extractExpectedLink(marker);
            if (markerLink) return markerLink;

            return navigator.clipboard.readText()
                .then(text => extractExpectedLink(text))
                .catch(() => null);
        },
        args: [platform]
    });
    return result?.result || null;
}

async function waitForTabLoaded(tabId, timeout = 30000) {
    const tab = await chrome.tabs.get(tabId);
    if (tab.status === 'complete') return;

    await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            chrome.tabs.onUpdated.removeListener(listener);
            reject(new Error('页面加载超时'));
        }, timeout);

        function listener(updatedTabId, changeInfo) {
            if (updatedTabId === tabId && changeInfo.status === 'complete') {
                clearTimeout(timer);
                chrome.tabs.onUpdated.removeListener(listener);
                resolve();
            }
        }

        chrome.tabs.onUpdated.addListener(listener);
    });
}

async function closeTabAfterSuccess(tabId, modelName) {
    try {
        await chrome.tabs.remove(tabId);
        pushLog(`[${modelName}] 已完成并关闭标签页: tabId=${tabId}`, 'info');
    } catch (e) {
        pushLog(`[${modelName}] 完成后关闭标签页失败: ${e.message}`, 'warning');
    }
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// ==================== 平台配置 ====================
function getPlatformConfig(platform) {
    return {
        kimi: { url: 'https://www.kimi.com/chat/', modelName: 'Kimi', script: 'content_kimi.js' },
        doubao: { url: 'https://www.doubao.com/chat/', modelName: '豆包', script: 'content_doubao.js' },
        yuanbao: { url: 'https://yuanbao.tencent.com/chat/', modelName: '元宝', script: 'content_yuanbao.js' },
        qwen: { url: 'https://www.qianwen.com/', modelName: '千问', script: 'content_qwen.js' },
        deepseek: { url: 'https://chat.deepseek.com/', modelName: 'DeepSeek', script: 'content_deepseek.js' },
        minimax: { url: 'https://agent.minimaxi.com/', modelName: 'MiniMax', script: 'content_minimax.js' },
        glm: { url: 'https://chatglm.cn/', modelName: '智谱GLM', script: 'content_glm.js' }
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
