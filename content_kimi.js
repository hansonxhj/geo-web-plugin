// ===== Kimi 内容脚本 (正确完成检测版) =====
// DOM 信息来源: kimi.md 实测
//
// 按钮状态说明（来自 kimi.md）:
//   空输入框  → 禁止发送按钮: .send-button-container.disabled (无 stop)
//   有内容    → 发送按钮: .send-button-container  (无 disabled 无 stop)
//   生成中    → 停止生成按钮: .send-button-container.disabled.stop
//   生成完成  → 停止按钮消失，恢复发送按钮
//
// 输入框: div[data-lexical-editor="true"].chat-input-editor (contenteditable)
// 分享按钮: SVG name="Share_a", class=iconify, 父级 .icon
// 复制链接: .simple-button.size-medium.main-button

// ==================== 跨域剪贴板拦截 (注入 main world) ====================
const _geoScript = document.createElement('script');
_geoScript.textContent = `
    function geoEmit(text) {
        if (!text) return;
        // 允许包含 http 的任何字符串，防止带前缀
        if (!text.includes('http')) return;
        
        let div = document.getElementById('geo-share-link-div');
        if (!div) {
            div = document.createElement('div');
            div.id = 'geo-share-link-div';
            div.style.display = 'none';
            document.documentElement.appendChild(div);
        }
        div.innerText = text;
        console.log('[GEO Injected] Intercepted link:', text);
    }

    // 1. 拦截现代 navigator.clipboard.writeText
    const _origWrite = navigator.clipboard.writeText;
    navigator.clipboard.writeText = function(text) {
        geoEmit(text);
        return _origWrite.call(navigator.clipboard, text);
    };

    // 2. 拦截旧式 document.execCommand('copy')
    const _origExec = document.execCommand;
    document.execCommand = function(cmd, ...args) {
        if (cmd.toLowerCase() === 'copy') {
            // 尝试获取当前选中的文本
            let text = window.getSelection().toString();
            if (!text && document.activeElement && (document.activeElement.value || document.activeElement.innerText)) {
                text = document.activeElement.value || document.activeElement.innerText;
            }
            geoEmit(text);
        }
        return _origExec.apply(this, [cmd, ...args]);
    };

    // 3. 拦截通过事件触发的复制 (最可靠)
    document.addEventListener('copy', (e) => {
        let text = window.getSelection()?.toString();
        if (text) geoEmit(text);
    }, true);
`;
document.documentElement.appendChild(_geoScript);
_geoScript.remove();

console.log('[GEO Kimi] 内容脚本注入 (含剪贴板拦截)');

let _aborted = false; // 中断标志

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
    await waitForEl('div[data-lexical-editor="true"]', 20000);
    await sleep(800);

    if (_aborted) throw new Error('已中断');

    // Step 2: 填写问题
    log('Step 2: 填写问题...');
    await fillInput(question);
    await sleep(500);

    // Step 3: 等待发送按钮可用（输入内容后 disabled 类消失）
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
    await sleep(800);

    if (_aborted) throw new Error('已中断');

    // Step 7: 抓取回复内容
    log('Step 7: 抓取回复...');
    const reply = grabReply();
    log(`回复长度: ${reply.length} 字`);

    // Step 8: 点击分享按钮
    log('Step 8: 点击分享...');
    await clickShareButton();
    await sleep(2000);

    // Step 9: 点击"复制链接"并获取 URL
    log('Step 9: 复制链接...');
    const shareLink = await clickCopyLink();
    log(`链接: ${shareLink}`);

    // 关闭分享弹窗
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

    return { success: true, reply: reply || '(获取失败)', link: shareLink || window.location.href };
}

// ============================================================
// 填写输入框 (Kimi 使用 Lexical contenteditable div)
// 选择器: div[data-lexical-editor="true"].chat-input-editor
// ============================================================
async function fillInput(text) {
    const selector = 'div[data-lexical-editor="true"]';
    await waitForEl(selector, 15000);
    const el = document.querySelector(selector);
    if (!el) throw new Error('找不到 Kimi 输入框');

    el.focus();
    el.click();
    await sleep(400);

    // 尝试清空
    const sel = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(el);
    sel.removeAllRanges();
    sel.addRange(range);
    document.execCommand('delete', false);
    await sleep(200);

    // 首先尝试粘贴模拟
    log('尝试粘贴模拟...');
    const data = new DataTransfer();
    data.setData('text/plain', text);
    el.dispatchEvent(new ClipboardEvent('paste', {
        clipboardData: data,
        bubbles: true,
        cancelable: true
    }));
    await sleep(500);

    // 检查是否生效
    if (!el.innerText.trim().includes(text.substring(0, 5))) {
        log('粘贴未生效，尝试 insertText...');
        document.execCommand('insertText', false, text);
        await sleep(500);
    }

    // 二次检查
    if (!el.innerText.trim().includes(text.substring(0, 5))) {
        log('insertText 未生效，强行更新 innerHTML...');
        el.innerHTML = `<p dir="ltr"><span data-lexical-text="true">${text}</span></p>`;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        await sleep(500);
    }

    // 最终检查并手动触发事件
    el.dispatchEvent(new InputEvent('input', { bubbles: true }));
    log(`输入框填充完成，当前文本长度: ${el.innerText.length}`);
}

// ============================================================
// 等待发送按钮可用
// 可用状态: .send-button-container 且 不含 disabled 类
// ============================================================
async function waitForSendButton(timeout = 8000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        const btn = document.querySelector('.send-button-container');
        if (btn && !btn.classList.contains('disabled')) {
            log('✓ 发送按钮已可用');
            return true;
        }
        await sleep(300);
    }
    log('⚠ 等待发送按钮超时，尝试继续');
    return false;
}

// ============================================================
// 点击发送
// 发送按钮: .send-button-container (不含 disabled 不含 stop)
// 备选: Enter 键
// ============================================================
async function clickSend() {
    const btn = document.querySelector('.send-button-container:not(.disabled):not(.stop)');
    if (btn) {
        btn.click();
        log('发送按钮点击成功 (.send-button-container)');
        return;
    }
    // 备选：在 contenteditable 上按 Enter
    const editor = document.querySelector('div[data-lexical-editor="true"]')
        || document.querySelector('[contenteditable="true"]');
    if (editor) {
        editor.dispatchEvent(new KeyboardEvent('keydown', {
            key: 'Enter', code: 'Enter', keyCode: 13,
            bubbles: true, cancelable: true
        }));
        log('发送: Enter 键备选');
        return;
    }
    throw new Error('找不到发送按钮');
}

// ============================================================
// 等待停止按钮【出现】（确认 AI 开始生成）
// 停止按钮: .send-button-container.disabled.stop
// ============================================================
async function waitForStopButtonAppear(timeout = 10000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        const stopBtn = document.querySelector('.send-button-container.disabled.stop');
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
        const stopBtn = document.querySelector('.send-button-container.disabled.stop');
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
// 精准: 最后一个 .segment-content-box 下的 .markdown 或 .markdown-container
// ============================================================
function grabReply() {
    // 优先：最后一个 segment-content-box 里的 markdown 文字
    const segments = document.querySelectorAll('.segment-content-box');
    if (segments.length > 0) {
        const last = segments[segments.length - 1];
        const md = last.querySelector('.markdown') || last.querySelector('.markdown-container');
        if (md) {
            const text = md.innerText?.trim();
            if (text && text.length > 2) { log('回复来源: .segment-content-box .markdown'); return text; }
        }
        const text = last.innerText?.trim();
        if (text && text.length > 2) return text;
    }

    // 备选：直接取 .markdown-container 最后一个
    const mdContainers = document.querySelectorAll('.markdown-container');
    if (mdContainers.length > 0) {
        const text = mdContainers[mdContainers.length - 1].innerText?.trim();
        if (text && text.length > 2) { log('回复来源: .markdown-container'); return text; }
    }

    log('⚠ 回复兜底：取页面最长文本块');
    const divs = Array.from(document.querySelectorAll('div'));
    return divs.map(el => el.innerText?.trim() || '')
        .filter(t => t.length > 30)
        .sort((a, b) => b.length - a.length)[0] || '';
}

// ============================================================
// 点击分享按钮
// XPath: /html/body/div[1]/div/div[1]/div[2]/div/div/div[1]/div[2]/div/div[2]/div
// 特征: SVG[name="Share_a"] 的父级 div.icon
// ============================================================
async function clickShareButton() {
    // 方式1: XPath
    const shareByXPath = byXPath('/html/body/div[1]/div/div[1]/div[2]/div/div/div[1]/div[2]/div/div[2]/div');
    if (shareByXPath) {
        shareByXPath.click();
        log('分享按钮点击 (XPath)');
        return;
    }

    // 方式2: 通过 SVG name="Share_a" 找父级 .icon
    const svgShare = document.querySelector('svg[name="Share_a"]');
    if (svgShare) {
        const iconDiv = svgShare.closest('.icon') || svgShare.parentElement;
        if (iconDiv) { iconDiv.click(); log('分享按钮点击 (SVG Share_a)'); return; }
    }

    // 方式3: 遍历所有可点击元素，找分享图标
    for (const el of document.querySelectorAll('[class*="icon"]')) {
        if (el.querySelector('svg[name="Share_a"]')) {
            el.click();
            log('分享按钮点击 (class icon + Share_a)');
            return;
        }
    }

    throw new Error('找不到 Kimi 分享按钮');
}

// ============================================================
// 点击"复制链接"并获取 URL
// 按钮: .simple-button.size-medium.main-button（包含 SVG name="Link"）
// XPath: /html/body/div[1]/div/div[1]/div[2]/div/div/div[2]/div/div/div/div[2]/div[2]/div[2]/div[2]
// ============================================================
async function clickCopyLink() {
    let copyBtn = null;

    // 1. 查找“复制链接”按钮
    for (let i = 0; i < 16; i++) {
        copyBtn = byXPath('/html/body/div[1]/div/div[1]/div[2]/div/div/div[2]/div/div/div/div[2]/div[2]/div[2]/div[2]')
            || Array.from(document.querySelectorAll('.simple-button.size-medium.main-button'))
               .find(btn => btn.querySelector('svg[name="Link"]'))
            || Array.from(document.querySelectorAll('div, span, button'))
               .find(el => el.children.length === 0 && el.textContent.trim() === '复制链接')
               ?.closest('.simple-button, button');

        if (copyBtn) break;
        await sleep(500);
    }

    if (!copyBtn) throw new Error('找不到"复制链接"按钮');

    // 2. 模拟点击仪式（确保触发 Kimi 的逻辑）
    const mouseOpts = { bubbles: true, cancelable: true, view: window };
    copyBtn.dispatchEvent(new MouseEvent('mousedown', mouseOpts));
    copyBtn.dispatchEvent(new MouseEvent('mouseup', mouseOpts));
    copyBtn.click();
    log('已点击复制按钮，开始直接读取粘贴板...');

    // 3. 循环轮询粘贴板内容
    for (let j = 0; j < 40; j++) {
        await sleep(300);
        try {
            // 直接尝试读取系统粘贴板
            const t = await navigator.clipboard.readText();
            if (t && t.includes('http')) {
                log('✓ 成功直接读到链接');
                const matched = t.match(/https?:\/\/[^\s]+/) || [t];
                return matched[0];
            }
        } catch (e) {
            // 忽略读取尝试中的错误
        }
    }

    return '(获取分享链接未能在规定时间完成，请检查是否点击了允许剪贴板权限)';
}

// ============================================================
// 工具函数
// ============================================================
function byXPath(xpath) {
    try {
        return document.evaluate(xpath, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue;
    } catch (e) { return null; }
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
    console.log('[GEO Kimi]', msg); 
    chrome.runtime.sendMessage({ type: 'GEO_LOG', msg: `[Kimi] ${msg}` }).catch(() => {});
}
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
