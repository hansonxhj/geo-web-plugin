// ===== 智谱清言 GLM 内容脚本 =====
// URL: https://chatglm.cn/
//
// 输入框: textarea (id=search-input-box 内)
// 发送按钮: div.enter-icon-container（不含 class "empty" 时可用）
// 停止按钮: div.enter-icon-container（含停止图标：方块 rect）
// 分享: DOM 里的 div.agent-share → 点击即直接复制链接到剪贴板（无需再点复制链接按钮）
// 回复: div.answer-content-wrap > div.markdown-body

console.log('[GEO GLM] 内容脚本注入');


let _aborted = false;

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'GEO_ASK' && msg.platform === 'glm') {
        _aborted = false;
        runFlow(msg.question).then(sendResponse).catch(e => sendResponse({ success: false, error: e.message }));
        return true;
    }
    if (msg.type === 'GEO_ABORT') { _aborted = true; return true; }
});

// ============================================================
async function runFlow(question) {
    log('Step 1: 等待输入框...');
    await waitForEl('textarea', 20000);
    await sleep(800);

    log('Step 2: 填写问题...');
    await fillInput(question);
    await sleep(600);

    log('Step 3: 等待发送按钮可用...');
    await waitForSendButton(8000);

    log('Step 4: 点击发送...');
    await clickSend();

    log('Step 5: 等待生成开始...');
    await waitForStopButtonAppear(10000);

    log('Step 6: 等待生成完成...');
    await waitForStopButtonGone(120000);
    await sleep(1000);

    log('Step 7: 抓取回复...');
    const reply = grabReply();

    log('Step 8: 点击分享按钮获取链接...');
    const shareLink = await clickShare();

    if (!shareLink) {
        throw new Error('获取分享链接失败，请检查分享功能是否正常');
    }

    return { success: true, reply: reply || '(获取失败)', link: shareLink };
}

// ============================================================
async function fillInput(text) {
    // GLM 使用普通 textarea
    const el = document.querySelector('#search-input-box textarea')
        || document.querySelector('textarea.scroll-display-none')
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
        // 可用状态: enter-icon-container 不含 "empty"，且内部有 img
        const container = document.querySelector('.enter-icon-container:not(.empty)');
        if (container && container.offsetHeight > 0) return true;
        await sleep(300);
    }
    return false;
}

async function clickSend() {
    log('开始寻找发送按钮...');

    let img = null;

    // 方式1: 找到可用的容器，然后点内部的 img.enter_icon
    try {
        const container = document.querySelector('#search-input-box .enter-icon-container:not(.empty)')
                       || document.querySelector('.enter-icon-container:not(.empty)');
        if (container) {
            img = container.querySelector('img.enter_icon') || container;
            log('Selector 找到容器，目标: ' + (img.tagName));
        }
    } catch(e) {
        log('Selector 出错: ' + e.message);
    }

    // 方式2: XPath 找到容器，取内部 img
    if (!img) {
        try {
            const container = byXPath('//*[@id="search-input-box"]/div/div[2]/div[2]/div[2]/div');
            if (container && !container.className.includes('empty')) {
                img = container.querySelector('img.enter_icon') || container;
                log('XPath 找到容器，目标: ' + (img.tagName));
            }
        } catch(e) {
            log('XPath 出错: ' + e.message);
        }
    }

    if (img) {
        log('点击目标: w=' + img.offsetWidth + ' h=' + img.offsetHeight);
        img.click();
        log('已点击 img.enter_icon');
        return;
    }

    // 方式3: Enter 键兜底
    log('未找到可点击目标，尝试 Enter 键...');
    try {
        const ta = document.querySelector('textarea');
        if (ta) {
            ta.focus();
            ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true }));
            log('已派发 Enter 键');
            return;
        }
    } catch(e) {
        log('Enter 键出错: ' + e.message);
    }

    throw new Error('无法发送：所有方式均失败 (GLM)');
}

function isStopButton(el) {
    // 停止状态: enter-icon-container 的 img src 含停止方块图标 (PHN...cmVjd=)
    if (!el) return false;
    const img = el.querySelector('img.enter_icon');
    const src = img?.src || '';
    // 停止图案 base64 特征（方块 rect）: 含特定标记
    return src.includes('cmVjd') || src.includes('PHN2ZyB3aWR0aD0iMzIi') || el.className.includes('empty') === false && src.length > 100;
}

async function waitForStopButtonAppear(timeout = 10000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        // 发送中时 enter-icon-container 但 src 变为停止图标
        const containers = document.querySelectorAll('.enter-icon-container');
        for (const c of containers) {
            const img = c.querySelector('img.enter_icon');
            if (img && img.src.includes('cmVjd')) { log('✓ 停止按钮出现'); return true; }
        }
        await sleep(300);
    }
    return false;
}

async function waitForStopButtonGone(timeout = 120000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        if (_aborted) throw new Error('已中断');
        // 生成完成时，按钮恢复为普通发送/禁止状态（不含 cmVjd 停止图标）
        const containers = document.querySelectorAll('.enter-icon-container');
        let hasStop = false;
        for (const c of containers) {
            const img = c.querySelector('img.enter_icon');
            if (img && img.src.includes('cmVjd')) { hasStop = true; break; }
        }
        if (!hasStop && Date.now() - start > 3000) { log('✓ 生成完成'); return; }
        await sleep(600);
    }
    log('⚠ 等待超时，继续执行');
}

function grabReply() {
    const els = document.querySelectorAll('.answer-content-wrap .markdown-body');
    if (els.length > 0) return els[els.length - 1].innerText?.trim() || '';
    // 备选
    const rows = document.querySelectorAll('.answer-content-wrap');
    if (rows.length > 0) return rows[rows.length - 1].innerText?.trim() || '';
    return '';
}

async function clickShare() {
    // GLM 分享按钮点击后直接复制链接到剪贴板
    const divOld = document.getElementById('geo-share-link-div');
    if (divOld) divOld.innerText = '';

    let shareBtn = document.querySelector('.agent-share .share-icon-box')
        || document.querySelector('.agent-share');

    if (!shareBtn) {
        shareBtn = Array.from(document.querySelectorAll('div')).find(d =>
            d.className?.includes('agent-share')
        );
    }

    if (!shareBtn) throw new Error('找不到分享按钮');

    // 模拟更真实的点击序列
    const mouseOpts = { bubbles: true, cancelable: true, view: window };
    shareBtn.dispatchEvent(new MouseEvent('mousedown', mouseOpts));
    shareBtn.dispatchEvent(new MouseEvent('mouseup', mouseOpts));
    shareBtn.click();
    log('已点击分享按钮，开始直接读取粘贴板...');

    // 等待链接被写入剪贴板
    for (let i = 0; i < 40; i++) {
        await sleep(300);
        try {
            const text = await navigator.clipboard.readText();
            if (text && text.includes('http')) {
                log('✓ 成功直接读到链接');
                const matched = text.match(/https?:\/\/[^\s]+/) || [text];
                return matched[0];
            }
        } catch (e) {
            // 忽略读取错误
        }
    }

    throw new Error('获取分享链接超时，请检查是否授予了剪贴板读取权限');
}

// ============================================================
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
    console.log('[GEO GLM]', msg); 
    chrome.runtime.sendMessage({ type: 'GEO_LOG', msg: `[GLM] ${msg}` }).catch(() => {});
}
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
