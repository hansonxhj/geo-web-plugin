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
                const modelName = getPlatformConfig(platform).modelName;
                await appendResult({ model: modelName, question, reply: `[错误] ${e.message}`, link: '-' });
                pushLog(`✗ ${e.message}`, 'error');
            }

            done++;
            pushProgress('正在采集...', done, total, label);

            // 两次任务之间等 1.5s
            await sleep(1500);
        }
    }

    pushProgress('完成', total, total, '');
    pushStatus('完成', 'idle');
    pushLog(`✓ 全部完成`, 'success');
    await setStorage({ geoRunning: false });
    isRunning = false;
}

// ==================== 单次平台提问 ====================
function askPlatform(platform, question) {
    return new Promise((resolve, reject) => {
        const config = getPlatformConfig(platform);

        // 打开新标签页（active:true 确保页面正常加载渲染）
        chrome.tabs.create({ url: config.url, active: true }, (tab) => {
            if (chrome.runtime.lastError) {
                return reject(new Error(`创建标签页失败: ${chrome.runtime.lastError.message}`));
            }

            const tabId = tab.id;
            let settled = false;
            let timerTimeout, timerListener;

            function settle(fn) {
                if (settled) return;
                settled = true;
                clearTimeout(timerTimeout);
                chrome.tabs.onUpdated.removeListener(timerListener);
                fn();
            }

            // 超时保护：120 秒（Kimi 响应较慢）
            timerTimeout = setTimeout(() => {
                settle(() => {
                    chrome.tabs.remove(tabId).catch(() => { });
                    reject(new Error(`${platform} 超时（120s），请检查网络和登录状态`));
                });
            }, 120000);

            // 监听页面加载完成
            timerListener = (updatedTabId, changeInfo) => {
                if (updatedTabId !== tabId || changeInfo.status !== 'complete') return;
                chrome.tabs.onUpdated.removeListener(timerListener);

                // 给 SPA 框架（React）额外 5s 初始化时间
                setTimeout(async () => {
                    try {
                        const result = await sendToContentScript(tabId, platform, question, config);
                        settle(() => {
                            chrome.tabs.remove(tabId).catch(() => { });
                            resolve(result);
                        });
                    } catch (e) {
                        settle(() => {
                            chrome.tabs.remove(tabId).catch(() => { });
                            reject(e);
                        });
                    }
                }, 5000);
            };

            chrome.tabs.onUpdated.addListener(timerListener);
        });
    });
}

// ==================== 与内容脚本通信 ====================
async function sendToContentScript(tabId, platform, question, config) {
    // 先尝试 sendMessage（内容脚本已注入）
    try {
        const response = await new Promise((resolve, reject) => {
            chrome.tabs.sendMessage(tabId, { type: 'GEO_ASK', question, platform }, (res) => {
                if (chrome.runtime.lastError) {
                    reject(new Error(chrome.runtime.lastError.message));
                } else {
                    resolve(res);
                }
            });
        });

        if (response?.success) {
            return { model: config.modelName, question, reply: response.reply || '(空)', link: response.link || window.location?.href || '-' };
        } else {
            throw new Error(response?.error || '内容脚本返回失败');
        }
    } catch (msgErr) {
        console.warn(`[GEO] sendMessage 失败 (${platform}):`, msgErr.message, '→ 尝试 executeScript');
    }

    // 备用：直接 executeScript 注入（内容脚本未就绪时）
    const results = await chrome.scripting.executeScript({
        target: { tabId },
        func: injectedRunner,
        args: [question, platform]
    });

    const res = results?.[0]?.result;
    if (res?.success) {
        return { model: config.modelName, question, reply: res.reply || '(空)', link: res.link || '-' };
    } else {
        throw new Error(res?.error || `executeScript 执行失败 (${platform})`);
    }
}

// ==================== 注入函数（自包含，豆包/Kimi 通用）====================
// 注意：此函数在目标页面执行，不能引用外部变量
function injectedRunner(question, platform) {
    return new Promise(async (resolve) => {

        function log(msg) {
            console.log('[GEO Injected]', msg);
            chrome.runtime.sendMessage({ type: 'GEO_LOG', msg: `[Injected] ${msg}` }).catch(() => { });
        }
        function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

        const _geoScript = document.createElement('script');
        _geoScript.textContent = `
            function geoEmit(text) {
                if (!text || !text.startsWith('http')) return;
                let div = document.getElementById('geo-share-link-div');
                if (!div) {
                    div = document.createElement('div');
                    div.id = 'geo-share-link-div';
                    div.style.display = 'none';
                    document.documentElement.appendChild(div);
                }
                div.innerText = text;
            }
            const _origWrite = navigator.clipboard.writeText;
            navigator.clipboard.writeText = function(text) {
                geoEmit(text);
                return _origWrite.call(navigator.clipboard, text);
            };
            const _origExec = document.execCommand;
            document.execCommand = function(cmd, ...args) {
                if (cmd.toLowerCase() === 'copy') {
                    let text = window.getSelection().toString();
                    if (!text && document.activeElement && document.activeElement.value) {
                        const el = document.activeElement;
                        text = el.value.substring(el.selectionStart, el.selectionEnd);
                    }
                    geoEmit(text);
                }
                return _origExec.apply(this, [cmd, ...args]);
            };
        `;
        document.documentElement.appendChild(_geoScript);
        _geoScript.remove();

        // ---------- 通用填写输入框 (由 injectedRunner 内部调用) ----------
        async function fillInputInjected(text) {
            const selectors = platform === 'doubao'
                ? ['textarea.semi-input-textarea', 'textarea']
                : platform === 'yuanbao'
                    ? ['.ql-editor', 'textarea']
                    : platform === 'qwen'
                        ? ['div[data-slate-editor="true"]', 'textarea']
                        : ['div[data-lexical-editor="true"]', '[contenteditable="true"]'];

            for (const sel of selectors) {
                const el = document.querySelector(sel);
                if (!el || el.offsetParent === null) continue;
                el.focus();

                if (el.tagName === 'TEXTAREA') {
                    const desc = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value');
                    desc?.set?.call(el, text);
                    el.value = text;
                    el.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }));
                } else {
                    // contenteditable 辅助 (Lexical, Quill 等)
                    el.click();
                    await sleep(200);

                    // 模拟全选删除
                    const selection = window.getSelection();
                    const range = document.createRange();
                    range.selectNodeContents(el);
                    selection.removeAllRanges();
                    selection.addRange(range);
                    document.execCommand('delete', false, null);

                    await sleep(100);

                    // 模拟粘贴事件
                    const dataTransfer = new DataTransfer();
                    dataTransfer.setData('text/plain', text);
                    el.dispatchEvent(new ClipboardEvent('paste', {
                        bubbles: true,
                        cancelable: true,
                        clipboardData: dataTransfer
                    }));

                    await sleep(200);

                    // 如果粘贴没生效，尝试 insertText
                    if (!el.innerText.includes(text.substring(0, Math.min(text.length, 5)))) {
                        document.execCommand('insertText', false, text);
                    }

                    // 最后检查兜底
                    if (!el.innerText.includes(text.substring(0, Math.min(text.length, 5)))) {
                        el.innerHTML = `<p dir="ltr"><span data-lexical-text="true">${text}</span></p>`;
                    }

                    el.dispatchEvent(new InputEvent('input', { bubbles: true, data: text }));
                    el.dispatchEvent(new Event('change', { bubbles: true }));
                }
                return true;
            }
            return false;
        }

        try {
            await sleep(2000);
            if (platform === 'doubao') {
                const r = await runDoubao();
                return resolve(r);
            }
            if (platform === 'yuanbao') {
                const r = await runYuanbao();
                return resolve(r);
            }
            // Kimi 流程
            const r = await runKimi();
            return resolve(r);
        } catch (e) {
            resolve({ success: false, error: e.message });
        }

        // ---------- 豆包完整 7 步 ----------
        async function runDoubao() {
            function byXP(xp) {
                try { return document.evaluate(xp, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue; }
                catch (e) { return null; }
            }
            for (let i = 0; i < 30; i++) {
                if (document.querySelector('textarea.semi-input-textarea')?.offsetParent !== null) break;
                await sleep(500);
            }
            await fillInputInjected(question);
            await sleep(600);

            const tSendWait = Date.now();
            while (Date.now() - tSendWait < 8000) {
                const btn = document.getElementById('flow-end-msg-send');
                if (btn && btn.getAttribute('data-disabled') === 'false' && !btn.disabled) break;
                await sleep(300);
            }
            const sb = document.getElementById('flow-end-msg-send');
            if (sb && sb.getAttribute('data-disabled') === 'false') sb.click();
            else document.querySelector('textarea')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true }));

            while (Date.now() - tSendWait < 100000) {
                const stopBtn = document.querySelector('.break-btn-fISNgC');
                if (!stopBtn || stopBtn.offsetParent === null) {
                    if (Date.now() - tSendWait > 5000) break; // 至少等5秒确认开始了
                }
                await sleep(1000);
            }
            await sleep(1000);
            const msgEls = document.querySelectorAll('div[data-message-id]');
            let reply = '';
            if (msgEls.length > 0) {
                const lastMsg = msgEls[msgEls.length - 1];
                const mdBody = lastMsg.querySelector('.flow-markdown-body') || lastMsg.querySelector('.container-P2rR72');
                reply = mdBody ? mdBody.innerText : lastMsg.innerText;
            }
            let shareLink = window.location.href;
            try {
                const shareBtn = byXP('/html/body/div[1]/div/div/main/div/div[1]/div[3]/button');
                if (shareBtn) {
                    shareBtn.click();
                    await sleep(2000);
                    const copyBtn = document.querySelector('button.semi-button-primary.samantha-button-BghSMg') || Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('复制链接'));
                    if (copyBtn) {
                        let cap = null;
                        const orig = navigator.clipboard.writeText.bind(navigator.clipboard);
                        navigator.clipboard.writeText = (t) => { cap = t; return orig(t); };
                        copyBtn.click();
                        await sleep(1000);
                        navigator.clipboard.writeText = orig;
                        if (cap) shareLink = cap;
                    }
                }
            } catch (_) { }
            return { success: true, reply: reply || '(未获取)', link: shareLink };
        }

        // ---------- Kimi 完整流程 ----------
        async function runKimi() {
            function byXP(xp) {
                try { return document.evaluate(xp, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue; }
                catch (e) { return null; }
            }
            for (let i = 0; i < 40; i++) {
                if (document.querySelector('div[data-lexical-editor="true"]')?.offsetParent !== null) break;
                await sleep(500);
            }
            await fillInputInjected(question);
            await sleep(800);

            const sendBtn = document.querySelector('.send-button-container:not(.disabled):not(.stop)');
            if (sendBtn) sendBtn.click();
            else document.querySelector('[contenteditable="true"]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true }));

            const tWait = Date.now();
            while (Date.now() - tWait < 100000) {
                const stopBtn = document.querySelector('.send-button-container.disabled.stop');
                if (!stopBtn || stopBtn.offsetParent === null) {
                    if (Date.now() - tWait > 5000) break;
                }
                await sleep(1000);
            }
            await sleep(1000);
            const segments = document.querySelectorAll('.segment-content-box');
            let reply = '';
            if (segments.length > 0) {
                const last = segments[segments.length - 1];
                const md = last.querySelector('.markdown') || last.querySelector('.markdown-container');
                reply = md ? md.innerText : last.innerText;
            }
            let shareLink = window.location.href;
            try {
                const shareBtn = document.querySelector('svg[name="Share_a"]')?.closest('.icon') || byXP('/html/body/div[1]/div/div[1]/div[2]/div/div/div[1]/div[2]/div/div[2]/div');
                if (shareBtn) {
                    shareBtn.click();
                    await sleep(2000);
                    const copyBtn = document.querySelector('.simple-button.size-medium.main-button') || Array.from(document.querySelectorAll('div')).find(d => d.textContent.includes('复制链接'));
                    if (copyBtn) {
                        const divOld = document.getElementById('geo-share-link-div');
                        if (divOld) divOld.innerText = '';
                        copyBtn.click();
                        for (let j = 0; j < 20; j++) {
                            await sleep(300);
                            const divInfo = document.getElementById('geo-share-link-div');
                            if (divInfo && divInfo.innerText.startsWith('http')) {
                                shareLink = divInfo.innerText;
                                break;
                            }
                        }
                    }
                }
            } catch (_) { }
            return { success: true, reply: reply || '(未获取)', link: shareLink };
        }

        // ---------- 元宝 完整流程 ----------
        async function runYuanbao() {
            function byXP(xp) {
                try { return document.evaluate(xp, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue; }
                catch (e) { return null; }
            }
            for (let i = 0; i < 40; i++) {
                if (document.querySelector('.ql-editor')?.offsetParent !== null) break;
                await sleep(500);
            }
            await fillInputInjected(question);
            await sleep(600);
            const sendBtn = document.getElementById('yuanbao-send-btn');
            if (sendBtn && !sendBtn.classList.contains('style__send-btn--disabled___mhfdQ')) sendBtn.click();
            else document.querySelector('.ql-editor')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true }));

            const tWait = Date.now();
            while (Date.now() - tWait < 110000) {
                const btn = document.getElementById('yuanbao-send-btn');
                if (!btn || !btn.querySelector('rect')) {
                    if (Date.now() - tWait > 5000) break;
                }
                await sleep(1000);
            }
            await sleep(1000);
            const replyEls = document.querySelectorAll('.hyc-common-markdown');
            const reply = replyEls.length > 0 ? replyEls[replyEls.length - 1].innerText : '';
            let shareLink = window.location.href;
            try {
                const trigger = document.querySelector('.yb-recent-conv-list__dropdown-trigger');
                if (trigger) {
                    trigger.click();

                    let shareItem = null;
                    for (let w = 0; w < 15; w++) {
                        let items = Array.from(document.querySelectorAll('div,span,li')).filter(el => el.textContent.trim() === '分享');
                        if (items.length === 0) items = Array.from(document.querySelectorAll('div,span')).filter(el => el.textContent.trim() === '分享此对话');
                        if (items.length > 0) {
                            shareItem = items.reverse().find(el => el.getBoundingClientRect().height > 0) || items[0];
                            break;
                        }
                        await sleep(300);
                    }

                    if (shareItem) {
                        shareItem.click();
                        let copyBtn = null;
                        for (let w = 0; w < 20; w++) {
                            let cBtns = Array.from(document.querySelectorAll('div, button, span')).filter(el => el.textContent.trim() === '复制链接');
                            if (cBtns.length > 0) {
                                let viable = cBtns.reverse().find(el => el.getBoundingClientRect().height > 0) || cBtns[0];
                                copyBtn = viable.closest('.agent-chat__share-bar__item, button, div.cursor-pointer') || viable;
                                break;
                            }
                            if (!copyBtn) copyBtn = byXP('/html/body/div[1]/div/div/div[5]/div/div/div[1]/div/div[1]/div/div[3]/div/div/div[2]/div/div[1]');
                            if (copyBtn) break;
                            await sleep(400);
                        }
                        if (copyBtn) {
                            const divOld = document.getElementById('geo-share-link-div');
                            if (divOld) divOld.innerText = '';
                            copyBtn.click();
                            for (let j = 0; j < 20; j++) {
                                await sleep(300);
                                const divInfo = document.getElementById('geo-share-link-div');
                                if (divInfo && divInfo.innerText.startsWith('http')) {
                                    shareLink = divInfo.innerText;
                                    break;
                                }
                            }
                        }
                    }
                }
            } catch (_) { }
            return { success: true, reply: reply || '(未获取)', link: shareLink };
        }

        // ---------- 千问 完整流程 ----------
        async function runQwen() {
            function byXP(xp) {
                try { return document.evaluate(xp, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue; }
                catch (e) { return null; }
            }
            // 等待编辑器加载
            for (let i = 0; i < 40; i++) {
                if (document.querySelector('div[data-slate-editor="true"]')?.offsetParent !== null) break;
                await sleep(500);
            }
            await fillInputInjected(question);
            await sleep(800);

            const sendBtn = document.querySelector('button[aria-label="发送消息"]:not([disabled])');
            if (sendBtn) sendBtn.click();
            else document.querySelector('div[data-slate-editor="true"]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true }));

            const tWait = Date.now();
            while (Date.now() - tWait < 110000) {
                const stopBtn = document.querySelector('button[aria-label="停止回答"]');
                if (!stopBtn || stopBtn.offsetParent === null) {
                    if (Date.now() - tWait > 4000) break;
                }
                await sleep(1000);
            }
            await sleep(2000);
            const msgEls = document.querySelectorAll('.markdown-pc-special-class, .content-MqQgCb');
            let reply = '';
            if (msgEls.length > 0) {
                reply = msgEls[msgEls.length - 1].innerText;
            }
            let shareLink = window.location.href;
            try {
                let moreBtn = document.querySelector('button[aria-haspopup="menu"]') || Array.from(document.querySelectorAll('button')).find(b => b.innerHTML.includes('qwpcicon-more'));
                if (moreBtn) {
                    moreBtn.click(); await sleep(800);
                    let shareItem = Array.from(document.querySelectorAll('div[role="menuitem"]')).find(el => el.textContent.includes('分享此对话') && el.offsetHeight > 0);
                    if (shareItem) {
                        shareItem.click(); await sleep(1500);
                        let copyBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('复制链接') && b.offsetHeight > 0);
                        if (copyBtn) {
                            const divOld = document.getElementById('geo-share-link-div');
                            if (divOld) divOld.innerText = '';
                            copyBtn.click();
                            for (let j = 0; j < 20; j++) {
                                await sleep(300);
                                const divInfo = document.getElementById('geo-share-link-div');
                                if (divInfo && divInfo.innerText.startsWith('http')) {
                                    shareLink = divInfo.innerText;
                                    break;
                                }
                            }
                        }
                    }
                }
            } catch (_) { }
            return { success: true, reply: reply || '(未获取)', link: shareLink };
        }

        // ---------- 路由入口 ----------
        if (platform === 'qwen') return resolve(await runQwen());
        if (platform === 'yuanbao') return resolve(await runYuanbao());
        if (platform === 'kimi') return resolve(await runKimi());
        return resolve(await runDoubao());
    });
}

// ==================== 平台配置 ====================
function getPlatformConfig(platform) {
    return {
        kimi: { url: 'https://kimi.com/chat/', modelName: 'Kimi' },
        doubao: { url: 'https://www.doubao.com/chat/', modelName: '豆包' },
        yuanbao: { url: 'https://yuanbao.tencent.com/chat/', modelName: '元宝' },
        qwen: { url: 'https://www.qianwen.com/', modelName: '千问' },
        deepseek: { url: 'https://chat.deepseek.com/', modelName: 'DeepSeek' },
        minimax: { url: 'https://agent.minimaxi.com/', modelName: 'MiniMax' },
        glm: { url: 'https://chatglm.cn/', modelName: '智谱GLM' }
    }[platform];
}

// ==================== 辅助：推送状态到 popup ====================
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
    chrome.runtime.sendMessage(msg).catch(() => {
        // popup 可能已关闭，忽略
    });
}

function setStorage(obj) {
    return new Promise(resolve => chrome.storage.local.set(obj, resolve));
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
