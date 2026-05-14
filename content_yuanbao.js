// ===== 元宝 内容脚本 (正确完成检测版) =====
// DOM 信息来源: 元宝.md 实测
//
// 按钮状态说明:
//   输入框: .ql-editor (Quill 编辑器)
//   发送按钮: #yuanbao-send-btn
//   按钮禁用类: style__send-btn--disabled___mhfdQ
//   生成中: 按钮内部包含 <rect> 图标
//   分享逻辑: 会话设置 (.yb-recent-conv-list__dropdown-trigger) -> 分享按钮 -> 复制链接


console.log('[GEO Yuanbao] 内容脚本注入 (含剪贴板拦截)');

let _aborted = false;
let _clipboardCapture = null;

installClipboardBridge();

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'GEO_ASK') {
        _aborted = false;
        runFlow(msg.question)
            .then(sendResponse)
            .catch(e => sendResponse({ success: false, error: e.message }));
        return true;
    }
    if (msg.type === 'GEO_ABORT') {
        _aborted = true;
        sendResponse({ ok: true });
    }
});

async function runFlow(question) {
    log('Step 1: 等待输入框...');
    await waitForEl('.ql-editor', 20000);
    await sleep(800);

    if (_aborted) throw new Error('已中断');

    log('Step 2: 填写问题...');
    await fillInput(question);
    await sleep(500);

    log('Step 3: 等待发送按钮可用...');
    await waitForSendButton(8000);

    log('Step 4: 点击发送...');
    await clickSend();

    if (_aborted) throw new Error('已中断');

    log('Step 5: 等待生成开始 (停止按钮出现)...');
    await waitForStopButtonAppear(10000);

    log('Step 6: 等待生成完成 (停止按钮消失)...');
    await waitForStopButtonGone(120000);
    await sleep(1000);

    if (_aborted) throw new Error('已中断');

    log('Step 7: 抓取回复...');
    const reply = grabReply();
    log(`回复长度: ${reply.length} 字`);

    log('Step 8: 获取分享链接...');
    let shareLink = null;
    try {
        shareLink = await getShareLink();
        log(`链接: ${shareLink}`);
    } catch (e) {
        log(`获取链接失败: ${e.message}`);
        return { success: false, partial: true, reply: reply || '(获取失败)', link: '待补充', error: e.message };
    }

    if (!shareLink) {
        return { success: false, partial: true, reply: reply || '(获取失败)', link: '待补充', error: '获取分享链接失败，请检查分享功能是否正常' };
    }
    return { success: true, reply: reply || '(获取失败)', link: shareLink };
}

async function fillInput(text) {
    const el = document.querySelector('.ql-editor');
    if (!el) throw new Error('找不到输入框 (.ql-editor)');

    el.focus();
    el.innerHTML = '<p><br></p>';
    await sleep(100);

    // 设置光标
    const range = document.createRange();
    const sel = window.getSelection();
    range.selectNodeContents(el);
    range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);

    if (!document.execCommand('insertText', false, text)) {
        el.innerText = text;
    }

    el.dispatchEvent(new InputEvent('input', { bubbles: true }));
}

async function waitForSendButton(timeout = 8000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        const info = getSendButtonInfo();
        if (info.state === 'ready') return true;
        await sleep(300);
    }
    return false;
}

async function clickSend() {
    const info = getSendButtonInfo();
    if (info.state === 'ready' && info.btn) {
        info.btn.click();
        return;
    }
    // 备选
    const editor = document.querySelector('.ql-editor');
    if (editor) {
        editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true }));
    }
}

async function waitForStopButtonAppear(timeout = 10000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        const info = getSendButtonInfo();
        if (info.state === 'generating') {
            log('✓ 检测到停止状态，生成进行中');
            return true;
        }
        await sleep(300);
    }
    log('⚠ 未检测到停止状态，继续等待发送按钮恢复');
    return false;
}

async function waitForStopButtonGone(timeout = 120000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        if (_aborted) throw new Error('已中断');
        const info = getSendButtonInfo();
        if (info.state !== 'generating') {
            log(`✓ 停止按钮消失，当前按钮状态: ${info.state}`);
            return;
        }
        await sleep(600);
    }

    log('⚠ 等待超时（停止按钮未消失），继续执行...');
}

function getSendButtonInfo() {
    const btn = getSendButton();
    if (!btn) return { btn: null, state: 'missing' };
    if (btn.querySelector('svg rect')) return { btn, state: 'generating' };
    if (btn.className.includes('style__send-btn--disabled')) return { btn, state: 'disabled' };
    if (btn.querySelector('.icon-send, span[class*="icon-send"]')) return { btn, state: 'ready' };
    return { btn, state: 'unknown' };
}

function getSendButton() {
    const byId = document.getElementById('yuanbao-send-btn');
    if (byId) return byId;

    // 元宝生成中时同一个发送按钮会丢失 id，只保留 style__send-btn___* class。
    // 先从输入框所在的 composer 容器向上找，避免匹配到分享面板里的按钮。
    const editor = document.querySelector('.ql-editor');
    const roots = [];
    let node = editor;
    for (let i = 0; node && i < 8; i++) {
        roots.push(node);
        node = node.parentElement;
    }

    for (const root of roots.reverse()) {
        const btn = root.querySelector('a[class*="style__send-btn"], a[class*="send-btn"]');
        if (btn) return btn;
    }

    return Array.from(document.querySelectorAll('a[class*="style__send-btn"], a[class*="send-btn"]'))
        .find(el => el.offsetParent !== null) || null;
}

function grabReply() {
    return getReplyText();
}

function getReplyText() {
    const contents = document.querySelectorAll('.hyc-common-markdown');
    if (contents.length > 0) {
        return contents[contents.length - 1].innerText?.trim() || '';
    }
    return '';
}

async function getShareLink() {
    try {
        // 1. 寻找会话列表中的三个点
        const trigger = document.querySelector('.yb-recent-conv-list__dropdown-trigger');
        if (!trigger) throw new Error('找不到会话设置按钮');

        // 元宝需要先悬停
        trigger.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
        trigger.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
        await sleep(400);

        trigger.click(); // 改为点击打开
        await sleep(800);

        // 2. 查找"分享"菜单项 (增加循环等待，因为React渲染/动画有延迟)
        let shareMenuItem = null;
        for (let w = 0; w < 10; w++) {
            let items = Array.from(document.querySelectorAll('div, span, li, .t-dropdown__item'))
                .filter(el => {
                    const t = el.textContent.trim();
                    return (t === '分享' || t === '分享此对话') && el.offsetHeight > 0;
                });

            if (items.length > 0) {
                shareMenuItem = items[items.length - 1];
                break;
            }
            await sleep(400);
        }

        if (shareMenuItem) {
            log('✓ 找到分享菜单项');
            // 复合点击确保触发
            const mOpts = { bubbles: true, cancelable: true, view: window };
            shareMenuItem.dispatchEvent(new MouseEvent('mousedown', mOpts));
            shareMenuItem.dispatchEvent(new MouseEvent('mouseup', mOpts));
            shareMenuItem.click();
            await sleep(1000); 
        } else {
            log('⚠ 未找到分享菜单项');
        }

        // 3. 查找"复制链接"按钮 (逻辑：找文字 -> 找容器 -> 点 Logo)
        let copyBtn = null;
        for (let w = 0; w < 30; w++) {
            // 策略A: 找到文本，然后点击它兄弟节点中的 Logo
            const nameEl = Array.from(document.querySelectorAll('.agent-chat__share-bar__item__name, span, div'))
                .find(el => el.textContent.trim() === '复制链接' && el.offsetHeight > 0);
            
            if (nameEl) {
                const parent = nameEl.closest('.agent-chat__share-bar__item');
                copyBtn = parent?.querySelector('.agent-chat__share-bar__item__logo') || parent || nameEl;
                if (copyBtn) break;
            }
            
            // 策略B: 直接根据用户提供的新 XPath
            copyBtn = byXPath('//*[@id="app"]/div/div[5]/div/div/div[1]/div/div[1]/div/div[3]/div/div/div[2]/div/div[1]/div[1]')
                   || byXPath('//div[contains(@class, "logo")][parent::div[contains(., "复制链接")]]');
            
            if (copyBtn) break;
            await sleep(400);
        }

        if (!copyBtn) throw new Error('找不到复制链接的可点击目标 (Logo)');

        await clearClipboardBeforeCopy();
        _clipboardCapture = null;

        // 模拟更真实的点击序列
        const mouseOpts = { bubbles: true, cancelable: true, view: window };
        copyBtn.dispatchEvent(new MouseEvent('mousedown', mouseOpts));
        copyBtn.dispatchEvent(new MouseEvent('mouseup', mouseOpts));
        copyBtn.click();
        log('已点击复制按钮，开始直接读取粘贴板...');

        for (let i = 0; i < 40; i++) { // 最多等 12 秒
            await sleep(300);
            if (_clipboardCapture) {
                log('✓ 捕获到元宝 prompt/剪贴板链接');
                return _clipboardCapture;
            }
            try {
                const text = await navigator.clipboard.readText();
                const link = extractExpectedLink(text);
                if (link) {
                    log('✓ 成功直接读到元宝链接');
                    return link;
                }
                if (text && text.includes('http')) {
                    log('忽略非元宝剪贴板链接: ' + text.substring(0, 80));
                }
            } catch (e) {
                // 忽略读取错误
            }
        }

        throw new Error('获取分享链接超时，请检查是否授予了剪贴板读取权限');

    } catch (e) {
        log(`获取链接失败: ${e.message}`);
        throw new Error('获取分享链接失败: ' + e.message);
    }
}

function byXPath(xpath) {
    try { return document.evaluate(xpath, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue; }
    catch (e) { return null; }
}

function installClipboardBridge() {
    window.addEventListener('geo-yuanbao-clipboard', (event) => {
        const link = extractExpectedLink(event.detail?.text);
        if (link) {
            _clipboardCapture = link;
            log('页面桥接捕获: ' + link.substring(0, 80));
        }
    });

    const script = document.createElement('script');
    script.textContent = `
        (() => {
            if (window.__geoYuanbaoClipboardBridgeInstalled) return;
            window.__geoYuanbaoClipboardBridgeInstalled = true;

            const emit = (text) => {
                if (!text || !String(text).includes('http')) return;
                window.dispatchEvent(new CustomEvent('geo-yuanbao-clipboard', {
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
        })();
    `;
    (document.documentElement || document.head || document.body).appendChild(script);
    script.remove();
}

async function clearClipboardBeforeCopy() {
    try {
        await navigator.clipboard.writeText('');
    } catch (_) { }
}

function extractExpectedLink(text) {
    if (!text || !String(text).includes('http')) return null;

    const urls = String(text).match(/https?:\/\/[^\s"'<>，。；、)）\]]+/g) || [];
    for (const rawUrl of urls) {
        try {
            const url = new URL(rawUrl);
            const host = url.hostname.toLowerCase();
            if (host === 'yb.tencent.com' || host === 'yuanbao.tencent.com') {
                return url.href;
            }
        } catch (_) { }
    }

    return null;
}

async function waitForEl(selector, timeout = 10000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        const el = document.querySelector(selector);
        if (el && el.offsetParent !== null) return el;
        await sleep(400);
    }
    throw new Error(`等待超时: ${selector}`);
}

function log(msg) { 
    console.log('[GEO Yuanbao]', msg); 
    chrome.runtime.sendMessage({ type: 'GEO_LOG', msg: `[元宝] ${msg}` }).catch(() => {});
}
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
