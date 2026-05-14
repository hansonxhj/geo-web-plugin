// ===== DeepSeek 内容脚本 =====
// URL: https://chat.deepseek.com/
//
// 按钮状态:
//   禁止: div._52c986b.ds-icon-button--disabled[aria-disabled="true"]
//   发送: div._52c986b[aria-disabled="false"] （同路径，无 --disabled class）
//   生成中: 发送按钮变为停止按钮（内含方块 SVG rect 图案）
//
// 分享流程: 点击[分享按钮] → 点击[创建分享链接] → 点击[创建并复制]

console.log('[GEO DeepSeek] 内容脚本注入');


console.log('[GEO DeepSeek] 内容脚本注入 (精简版)');

let _aborted = false;
let _clipboardCapture = null;

installClipboardBridge();

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'GEO_ASK' && msg.platform === 'deepseek') {
        _aborted = false;
        runFlow(msg.question).then(sendResponse).catch(e => sendResponse({ success: false, error: e.message }));
        return true;
    }
    if (msg.type === 'GEO_ABORT') { _aborted = true; return true; }
});

// ============================================================
async function runFlow(question) {
    log('Step 1: 等待输入框...');
    await waitForEl('textarea[name="search"], textarea[placeholder]', 20000);
    await sleep(800);

    log('Step 2: 填写问题...');
    await fillInput(question);
    await sleep(600);

    log('Step 3: 等待发送按钮可用...');
    await waitForSendButton(8000);

    log('Step 4: 点击发送...');
    await clickSend();

    log('Step 5: 等待生成开始（停止按钮出现）...');
    await waitForStopButtonAppear(10000);

    log('Step 6: 等待生成完成（停止按钮消失）...');
    await waitForStopButtonGone(120000);
    await sleep(1000);

    log('Step 7: 抓取回复...');
    const reply = grabReply();

    let shareLink = null;
    try {
        log('Step 8: 点击分享按钮...');
        await clickShareButton();
        await sleep(1500);

        log('Step 9: 点击[创建分享链接]...');
        await clickCreateShareLink();
        await sleep(1500);

        log('Step 10: 点击[创建并复制]获取链接...');
        shareLink = await clickCopyLink();
    } catch (e) {
        log(`获取链接失败: ${e.message}`);
        return { success: false, partial: true, reply: reply || '(获取失败)', link: '待补充', error: e.message };
    }

    if (!shareLink) {
        return { success: false, partial: true, reply: reply || '(获取失败)', link: '待补充', error: '获取分享链接失败，请检查分享功能是否正常' };
    }

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    return { success: true, reply: reply || '(获取失败)', link: shareLink };
}

// ============================================================
async function fillInput(text) {
    const el = document.querySelector('textarea[name="search"]')
        || document.querySelector('textarea._27c9245')
        || document.querySelector('textarea');
    if (!el) throw new Error('找不到输入框');
    el.focus();
    const nativeSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    nativeSetter ? nativeSetter.call(el, text) : (el.value = text);
    el.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
}

async function waitForSendButton(timeout = 8000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        const btn = document.querySelector('div._52c986b[role="button"]:not(.ds-icon-button--disabled):not([aria-disabled="true"])');
        if (btn && btn.offsetHeight > 0) return true;
        await sleep(300);
    }
    return false;
}

async function clickSend() {
    const btn = document.querySelector('div._52c986b[role="button"]:not(.ds-icon-button--disabled):not([aria-disabled="true"])');
    if (btn) { btn.click(); log('点击发送按钮'); return; }
    const ta = document.querySelector('textarea[name="search"]');
    if (ta) {
        ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true }));
        log('发送: Enter 键');
        return;
    }
    throw new Error('找不到发送按钮');
}

// 停止按钮特征: 内含矩形 SVG path（方块图案），aria-disabled=false
async function waitForStopButtonAppear(timeout = 10000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        const stopBtn = getStopButton();
        if (stopBtn) { log('✓ 停止按钮已出现'); return true; }
        await sleep(300);
    }
    return false;
}

async function waitForStopButtonGone(timeout = 120000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        if (_aborted) throw new Error('已中断');
        if (!getStopButton()) { log('✓ 生成完成'); return; }
        await sleep(600);
    }
    log('⚠ 等待超时，继续执行');
}

function getStopButton() {
    // 停止按钮: .ds-icon-button 内部含方块 path (M2 4.88 开头)
    const btns = document.querySelectorAll('div._52c986b[role="button"]:not([aria-disabled="true"])');
    for (const btn of btns) {
        if (btn.querySelector('path[d^="M2 4.88"]') || btn.querySelector('path[d^="M2 4"]')) return btn;
    }
    return null;
}

function grabReply() {
    const mdEls = document.querySelectorAll('.ds-markdown, .ds-markdown.pointer-events-none');
    if (mdEls.length > 0) return mdEls[mdEls.length - 1].innerText?.trim() || '';
    return '';
}

async function clickShareButton() {
    // 分享按钮 XPath: //*[@id="root"]/div/div/div[2]/div[3]/div/div[1]/div[3]/div[2]
    // 特征: 内含 share SVG path
    let shareBtn = byXPath('//*[@id="root"]/div/div/div[2]/div[3]/div/div[1]/div[3]/div[2]');
    if (!shareBtn) {
        // 备选: 找含分享图标 SVG path 的 div
        shareBtn = Array.from(document.querySelectorAll('div.ds-icon')).find(el => {
            const path = el.querySelector('path');
            return path?.getAttribute('d')?.startsWith('M7.95889');
        })?.parentElement;
    }
    if (!shareBtn) throw new Error('找不到分享按钮');
    shareBtn.click();
    log('分享按钮点击成功');
}

async function clickCreateShareLink() {
    // 按钮文字: "创建分享链接"
    let btn = null;
    for (let i = 0; i < 10; i++) {
        btn = Array.from(document.querySelectorAll('button')).find(b =>
            b.textContent.trim().includes('创建分享链接') && !b.disabled
        );
        if (btn) break;
        await sleep(400);
    }
    if (!btn) throw new Error('找不到"创建分享链接"按钮');
    btn.click();
}

async function clickCopyLink() {
    // 弹窗按钮文字: "创建并复制"
    let btn = null;
    for (let i = 0; i < 15; i++) {
        btn = Array.from(document.querySelectorAll('button')).find(b =>
            (b.textContent.trim() === '创建并复制' || b.textContent.trim() === '复制链接') && b.offsetHeight > 0
        );
        if (btn) break;
        await sleep(400);
    }
    if (!btn) throw new Error('找不到"创建并复制"按钮');

    _clipboardCapture = null;
    await clearClipboardBeforeCopy();

    // 模拟更真实的点击序列
    const mouseOpts = { bubbles: true, cancelable: true, view: window };
    btn.dispatchEvent(new MouseEvent('mousedown', mouseOpts));
    btn.dispatchEvent(new MouseEvent('mouseup', mouseOpts));
    btn.click();
    log('已点击复制按钮，开始直接读取粘贴板...');

    for (let i = 0; i < 40; i++) {
        await sleep(300);
        if (_clipboardCapture) {
            log('✓ 捕获到 DeepSeek prompt/剪贴板链接');
            return _clipboardCapture;
        }
        try {
            const text = await navigator.clipboard.readText();
            const link = extractExpectedLink(text);
            if (link) {
                log('✓ 成功直接读到 DeepSeek 链接');
                return link;
            }
            logIgnoredClipboardLink(text);
        } catch (e) {
            // 忽略读取错误
        }
    }
    throw new Error('获取分享链接超时，请检查是否授予了剪贴板读取权限');
}

// ============================================================
function byXPath(xpath) {
    try { return document.evaluate(xpath, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue; }
    catch (e) { return null; }
}

function installClipboardBridge() {
    window.addEventListener('geo-deepseek-clipboard', (event) => {
        const link = extractExpectedLink(event.detail?.text);
        if (link) {
            _clipboardCapture = link;
            log('页面桥接捕获: ' + link.substring(0, 80));
        } else {
            logIgnoredClipboardLink(event.detail?.text);
        }
    });

    const script = document.createElement('script');
    script.textContent = `
        (() => {
            if (window.__geoDeepSeekClipboardBridgeInstalled) return;
            window.__geoDeepSeekClipboardBridgeInstalled = true;

            const emit = (text) => {
                if (!text || !String(text).includes('http')) return;
                window.dispatchEvent(new CustomEvent('geo-deepseek-clipboard', {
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
        log('复制前已清空剪贴板');
    } catch (_) { }
}

function logIgnoredClipboardLink(text) {
    if (text && String(text).includes('http')) {
        log('忽略非 DeepSeek 剪贴板链接: ' + String(text).substring(0, 80));
    }
}

function extractExpectedLink(text) {
    if (!text || !String(text).includes('http')) return null;

    const urls = String(text).match(/https?:\/\/[^\s"'<>，。；、)）\]]+/g) || [];
    for (const rawUrl of urls) {
        try {
            const url = new URL(rawUrl);
            if (url.hostname.toLowerCase() === 'chat.deepseek.com' && url.pathname.startsWith('/share/')) {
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
        if (el && el.offsetHeight > 0) return el;
        await sleep(400);
    }
    throw new Error(`等待超时: ${selector}`);
}
function log(msg) { 
    console.log('[GEO DeepSeek]', msg); 
    chrome.runtime.sendMessage({ type: 'GEO_LOG', msg: `[DeepSeek] ${msg}` }).catch(() => {});
}
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
