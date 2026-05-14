// ===== 豆包 内容脚本 (正确完成检测版) =====
// DOM 信息来源: 豆包.md 实测
//
// 按钮状态说明:
//   空输入框  → 语言输入按钮 (麦克风 div[data-state="inactive"])
//   有内容    → 发送按钮 #flow-end-msg-send (data-disabled="false")
//   生成中    → 停止按钮 .break-btn-fISNgC (圆形方块图标)
//   生成完成  → 停止按钮消失, 发送按钮恢复

console.log('[GEO Doubao] 内容脚本注入');

let _aborted = false; // 中断标志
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

// ============================================================
// 主流程
// ============================================================
async function runFlow(question) {
    // Step 1: 等待输入框
    log('Step 1: 等待输入框...');
    await waitForEl('textarea.semi-input-textarea', 20000);
    await sleep(800);

    if (_aborted) throw new Error('已中断');

    // Step 2: 填写问题
    log('Step 2: 填写问题...');
    await fillInput(question);
    await sleep(500);

    // Step 3: 等待发送按钮可用（语言按钮→发送按钮的切换）
    log('Step 3: 等待发送按钮可用...');
    await waitForSendButton(8000);

    // Step 4: 点击发送
    log('Step 4: 点击发送...');
    await clickSend();

    if (_aborted) throw new Error('已中断');

    // Step 5: 等待停止按钮出现（确认生成已开始）
    log('Step 5: 等待停止按钮出现（确认生成开始）...');
    const started = await waitForStopButtonAppear(10000);
    if (!started) log('⚠ 停止按钮未出现，可能生成很快或已完成');

    // Step 6: 等待停止按钮消失（生成完成）
    log('Step 6: 等待停止按钮消失（生成完成）...');
    await waitForStopButtonGone(90000);
    await sleep(600);

    if (_aborted) throw new Error('已中断');

    // Step 7: 抓取回复内容
    log('Step 7: 抓取回复...');
    const reply = grabReply();
    log(`回复长度: ${reply.length} 字`);

    let shareLink = null;
    try {
        // Step 8: 点击分享按钮
        log('Step 8: 点击分享...');
        await clickShareButton();
        await sleep(1800);

        // Step 9: 点击"复制链接"
        log('Step 9: 复制链接...');
        shareLink = await clickCopyLink();
        log(`链接: ${shareLink}`);
    } catch (e) {
        log(`获取链接失败: ${e.message}`);
        return { success: false, partial: true, reply: reply || '(获取失败)', link: '待补充', error: e.message };
    }

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

    if (!shareLink) {
        return { success: false, partial: true, reply: reply || '(获取失败)', link: '待补充', error: '获取分享链接失败，请检查分享功能是否正常' };
    }
    return { success: true, reply: reply || '(获取失败)', link: shareLink };
}

// ============================================================
// 填写输入框
// ============================================================
async function fillInput(text) {
    const el = document.querySelector('textarea.semi-input-textarea')
        || byXPath('/html/body/div[1]/div/div/main/div/div[2]/div[5]/div/div/div[2]/div[2]/div/div/div/div/textarea');
    if (!el) throw new Error('找不到输入框 (textarea.semi-input-textarea)');
    el.focus();
    const nativeSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    nativeSetter ? nativeSetter.call(el, text) : (el.value = text);
    el.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
}

// ============================================================
// 等待发送按钮可用（输入内容后语言按钮切换为发送按钮）
// ============================================================
async function waitForSendButton(timeout = 8000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        const btn = document.getElementById('flow-end-msg-send');
        if (btn && btn.getAttribute('data-disabled') === 'false' && !btn.disabled) return true;
        await sleep(300);
    }
    return false; // 超时也继续（用 Enter 备选）
}

// ============================================================
// 点击发送
// ============================================================
async function clickSend() {
    const btn = document.getElementById('flow-end-msg-send');
    if (btn && btn.getAttribute('data-disabled') === 'false' && !btn.disabled) {
        btn.click();
        log('发送按钮点击成功 (id=flow-end-msg-send)');
        return;
    }
    // 备选：Enter 键
    const ta = document.querySelector('textarea.semi-input-textarea');
    if (ta) {
        ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true, cancelable: true }));
        log('发送: Enter 键');
        return;
    }
    throw new Error('找不到发送按钮');
}

// ============================================================
// 等待停止按钮【出现】（确认 AI 开始生成）
// 停止按钮: .break-btn-fISNgC（圆形方块图标）
// ============================================================
async function waitForStopButtonAppear(timeout = 10000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        const stopBtn = document.querySelector('.break-btn-fISNgC');
        if (stopBtn && stopBtn.offsetParent !== null) {
            log('✓ 停止按钮已出现，生成进行中');
            return true;
        }
        await sleep(300);
    }
    return false;
}

// ============================================================
// 等待停止按钮【消失】（确认 AI 生成完成）
// ============================================================
async function waitForStopButtonGone(timeout = 90000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        if (_aborted) throw new Error('已中断');
        const stopBtn = document.querySelector('.break-btn-fISNgC');
        const stopVisible = stopBtn && stopBtn.offsetParent !== null;
        if (!stopVisible) {
            log('✓ 停止按钮消失，生成完成');
            return;
        }
        await sleep(600);
    }
    log('⚠ 等待超时（停止按钮未消失），继续执行...');
}

// ============================================================
// 抓取回复内容
// 精准: div[data-message-id] > .flow-markdown-body（最后一条）
// ============================================================
function grabReply() {
    const msgEls = document.querySelectorAll('div[data-message-id]');
    if (msgEls.length > 0) {
        const lastMsg = msgEls[msgEls.length - 1];
        const mdBody = lastMsg.querySelector('.flow-markdown-body')
            || lastMsg.querySelector('.container-P2rR72');
        if (mdBody) {
            const text = mdBody.innerText?.trim();
            if (text && text.length > 2) { log('回复来源: .flow-markdown-body'); return text; }
        }
        const text = lastMsg.innerText?.trim();
        if (text) return text;
    }
    log('⚠ 回复兜底：取页面最长文本块');
    const divs = Array.from(document.querySelectorAll('main div, main p'));
    return divs.map(el => el.innerText?.trim() || '').filter(t => t.length > 20)
        .sort((a, b) => b.length - a.length)[0] || '';
}

// ============================================================
// 点击分享按钮
// XPath: /html/body/div[1]/div/div/main/div/div[1]/div[3]/button
// ============================================================
async function clickShareButton() {
    const shareBtn = byXPath('/html/body/div[1]/div/div/main/div/div[1]/div[3]/button');
    if (shareBtn) { shareBtn.click(); log('分享按钮点击 (XPath)'); return; }
    // 备选：找分享图标特征
    for (const b of document.querySelectorAll('[data-dbx-name="button"]')) {
        const path = b.querySelector('svg path');
        if (path?.getAttribute('d')?.startsWith('M10.984')) { b.click(); log('分享按钮点击 (SVG)'); return; }
    }
    throw new Error('找不到分享按钮');
}

// ============================================================
// 点击"复制链接"并获取 URL
// XPath: /html/.../div[2]/div/div/button
// class: semi-button-primary samantha-button-BghSMg
// ============================================================
async function clickCopyLink() {
    let copyBtn = null;
    for (let i = 0; i < 16; i++) {
        copyBtn = byXPath('/html/body/div[1]/div/div/main/div/div[2]/div/div[3]/div/div/div/div/div[2]/div/div/button')
            || document.querySelector('button.semi-button-primary.samantha-button-BghSMg[aria-disabled="false"]')
            || Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === '复制链接');
        if (copyBtn) break;
        await sleep(500);
    }
    if (!copyBtn) throw new Error('找不到"复制链接"按钮');

    _clipboardCapture = null;
    let captured = null;
    const orig = navigator.clipboard.writeText.bind(navigator.clipboard);
    navigator.clipboard.writeText = (t) => {
        captured = t;
        _clipboardCapture = t;
        return orig(t);
    };
    copyBtn.click();
    await sleep(3000);
    navigator.clipboard.writeText = orig;

    const extractLink = (text) => {
        if (!text || !text.includes('http')) return null;
        const matched = text.match(/https?:\/\/[^\s]+/);
        return matched ? matched[0] : text;
    };

    const capturedLink = extractLink(captured);
    if (capturedLink) return capturedLink;

    const bridgedLink = extractLink(_clipboardCapture);
    if (bridgedLink) return bridgedLink;

    for (let i = 0; i < 30; i++) {
        await sleep(300);
        const delayedBridgeLink = extractLink(_clipboardCapture);
        if (delayedBridgeLink) return delayedBridgeLink;
        try {
            const t = await navigator.clipboard.readText();
            const textLink = extractLink(t);
            if (textLink) return textLink;
        } catch (_) { }
    }

    try {
        const t = await navigator.clipboard.readText();
        const textLink = extractLink(t);
        if (textLink) return textLink;
    } catch (_) { }

    throw new Error('复制链接失败，未能获取到有效的分享链接');
}

// ============================================================
// 工具
// ============================================================
function byXPath(xpath) {
    try { return document.evaluate(xpath, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue; }
    catch (e) { return null; }
}

function installClipboardBridge() {
    window.addEventListener('geo-doubao-clipboard', (event) => {
        const text = event.detail?.text;
        if (text && text.includes('http')) {
            _clipboardCapture = text;
            log('捕获到页面复制链接: ' + text.substring(0, 80));
        }
    });

    const script = document.createElement('script');
    script.textContent = `
        (() => {
            if (window.__geoDoubaoClipboardBridgeInstalled) return;
            window.__geoDoubaoClipboardBridgeInstalled = true;

            const emit = (text) => {
                if (!text || !String(text).includes('http')) return;
                window.dispatchEvent(new CustomEvent('geo-doubao-clipboard', {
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
    console.log('[GEO Doubao]', msg); 
    chrome.runtime.sendMessage({ type: 'GEO_LOG', msg: `[豆包] ${msg}` }).catch(() => {});
}
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
