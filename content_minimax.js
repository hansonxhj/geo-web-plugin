// ===== MiniMax 内容脚本 =====
// URL: https://agent.minimaxi.com/
//
// 输入框: div.tiptap.ProseMirror.tiptap-editor[contenteditable="true"]
// 发送按钮: div#input-send-icon (bg-bg_interaction_primary_default = 正常, bg-bg_interaction_primary_inactive = 禁用)
// 停止按钮: div.bg-icon_default_quaternary (含方块 SVG)
// 分享按钮: button.button.white.ant-dropdown-trigger (顶部, 含"分享"文字)
// 复制链接: /html/body/div[6]/div/ul/li[1] → 下拉菜单第1项(含"分享"文字的 li)

console.log('[GEO MiniMax] 内容脚本注入');

let _aborted = false;

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'GEO_ASK' && msg.platform === 'minimax') {
        _aborted = false;
        runFlow(msg.question).then(sendResponse).catch(e => sendResponse({ success: false, error: e.message }));
        return true;
    }
    if (msg.type === 'GEO_ABORT') { _aborted = true; return true; }
});

// ============================================================
async function runFlow(question) {
    log('Step 1: 等待输入框...');
    await waitForEl('div.tiptap-editor[contenteditable="true"]', 20000);
    await sleep(800);

    log('Step 2: 填写问题...');
    await fillInput(question);
    await sleep(600);

    log('Step 3: 等待发送按钮可用...');
    await waitForSendButton(8000);

    log('Step 4: 点击发送...');
    await clickSend();

    log('Step 5: 等待停止按钮出现...');
    await waitForStopButtonAppear(10000);

    log('Step 6: 等待生成完成...');
    await waitForStopButtonGone(120000);
    await sleep(1000);

    log('Step 7: 抓取回复...');
    const reply = grabReply();

    log('Step 8: 点击分享按钮...');
    await clickShareButton();
    await sleep(1000);

    log('Step 9: 从下拉菜单点击复制链接...');
    const shareLink = await clickCopyLink();

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    return { success: true, reply: reply || '(获取失败)', link: shareLink };
}

// ============================================================
async function fillInput(text) {
    const editor = document.querySelector('div.tiptap-editor[contenteditable="true"]')
        || document.querySelector('.ProseMirror[contenteditable="true"]');
    if (!editor) throw new Error('找不到输入框');

    editor.focus();
    // 清空内容
    const sel = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(editor);
    sel.removeAllRanges();
    sel.addRange(range);
    document.execCommand('delete', false);
    await sleep(100);

    // 模拟粘贴输入
    const dt = new DataTransfer();
    dt.setData('text/plain', text);
    const pasteEvent = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
    editor.dispatchEvent(pasteEvent);

    if (!editor.textContent?.includes(text.substring(0, 5))) {
        document.execCommand('insertText', false, text);
    }
}

async function waitForSendButton(timeout = 8000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        const btn = document.getElementById('input-send-icon');
        if (btn) {
            const inner = btn.querySelector('div');
            // 判断是否是非禁用状态的背景色
            if (inner && inner.className.includes('bg-bg_interaction_primary_default') && !inner.className.includes('cursor-not-allowed')) return true;
        }
        await sleep(300);
    }
    return false;
}

async function clickSend() {
    const btn = document.getElementById('input-send-icon');
    if (!btn) throw new Error('找不到发送按钮');
    
    // 模拟真实点击
    const mouseOpts = { bubbles: true, cancelable: true, view: window };
    btn.dispatchEvent(new MouseEvent('mousedown', mouseOpts));
    btn.dispatchEvent(new MouseEvent('mouseup', mouseOpts));
    btn.click();
    log('已点击发送按钮');
}

async function waitForStopButtonAppear(timeout = 10000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        if (document.querySelector('div.bg-icon_default_quaternary svg')) return true;
        await sleep(400);
    }
    return false;
}

async function waitForStopButtonGone(timeout = 120000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        if (!document.querySelector('div.bg-icon_default_quaternary svg')) return true;
        await sleep(800);
    }
    return true;
}

function grabReply() {
    // 优先使用当前页面结构（dom/MiniMax.md）：.matrix-markdown
    const markdownBlocks = Array.from(document.querySelectorAll('.matrix-markdown'))
        .filter(el => el.offsetHeight > 0);
    if (markdownBlocks.length > 0) {
        return markdownBlocks[markdownBlocks.length - 1].innerText?.trim() || '';
    }

    // 兼容历史结构
    const wraps = document.querySelectorAll('.message-content-box');
    if (wraps.length > 0) {
        const last = wraps[wraps.length - 1];
        return last.innerText?.trim() || '';
    }

    return '';
}

async function clickShareButton() {
    const btns = Array.from(document.querySelectorAll('button'));
    const shareBtn = btns.find(b => b.textContent.includes('分享') && b.offsetHeight > 0);
    if (!shareBtn) throw new Error('找不到分享按钮');
    
    shareBtn.click();
}

async function clickCopyLink() {
    // MiniMax 的下拉菜单通常在 body 直接子级的 div 中
    let copyItem = null;
    for (let w = 0; w < 10; w++) {
        const items = Array.from(document.querySelectorAll('li, div[role="menuitem"]'));
        copyItem = items.find(el => el.textContent.includes('分享') && el.offsetHeight > 0);
        if (copyItem) break;
        await sleep(400);
    }
    if (!copyItem) throw new Error('找不到复制链接菜单项');
    
    // 模拟点击
    const mouseOpts = { bubbles: true, cancelable: true, view: window };
    copyItem.dispatchEvent(new MouseEvent('mousedown', mouseOpts));
    copyItem.dispatchEvent(new MouseEvent('mouseup', mouseOpts));
    copyItem.click();
    log('已点击复制链接，开始读取剪贴板...');

    // 轮询剪贴板
    for (let i = 0; i < 30; i++) {
        await sleep(400);
        try {
            const text = await navigator.clipboard.readText();
            if (text && text.includes('http')) {
                const matched = text.match(/https?:\/\/[^\s]+/);
                return matched ? matched[0] : text;
            }
        } catch (e) {
            // 忽略权限错误
        }
    }
    return '(获取成功链接超时)';
}

async function waitForEl(selector, timeout = 10000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        if (document.querySelector(selector)) return true;
        await sleep(300);
    }
    throw new Error(`等待超时: ${selector}`);
}

function log(msg) {
    console.log('[GEO MiniMax]', msg);
    chrome.runtime.sendMessage({ type: 'GEO_LOG', msg: `[MiniMax] ${msg}` }).catch(() => { });
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
