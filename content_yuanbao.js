// ===== 元宝 内容脚本 (正确完成检测版) =====
// DOM 信息来源: 元宝.md 实测
//
// 按钮状态说明:
//   输入框: .ql-editor (Quill 编辑器)
//   发送按钮: #yuanbao-send-btn
//   按钮禁用类: style__send-btn--disabled___mhfdQ
//   生成中: 按钮内部包含 <rect> 图标
//   分享逻辑: 会话设置 (.yb-recent-conv-list__dropdown-trigger) -> 分享按钮 -> 复制链接

// ==================== 跨域剪贴板拦截 (注入 main world) ====================
const _geoScript = document.createElement('script');
_geoScript.textContent = `
    function geoEmit(text) {
        if (!text) return;
        if (!text.includes('http')) return;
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
            if (!text && document.activeElement && (document.activeElement.value || document.activeElement.innerText)) {
                text = document.activeElement.value || document.activeElement.innerText;
            }
            geoEmit(text);
        }
        return _origExec.apply(this, [cmd, ...args]);
    };
    document.addEventListener('copy', (e) => {
        let text = window.getSelection()?.toString();
        if (text) geoEmit(text);
    }, true);
`;
document.documentElement.appendChild(_geoScript);
_geoScript.remove();

console.log('[GEO Yuanbao] 内容脚本注入 (含剪贴板拦截)');

let _aborted = false;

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
    const started = await waitForStopButtonAppear(10000);

    log('Step 6: 等待生成完成 (停止按钮消失)...');
    await waitForStopButtonGone(90000);
    await sleep(1000);

    if (_aborted) throw new Error('已中断');

    log('Step 7: 抓取回复...');
    const reply = grabReply();
    log(`回复长度: ${reply.length} 字`);

    log('Step 8: 获取分享链接...');
    const shareLink = await getShareLink();
    log(`链接: ${shareLink}`);

    return { success: true, reply: reply || '(获取失败)', link: shareLink || window.location.href };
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
        const btn = document.getElementById('yuanbao-send-btn');
        if (btn && !btn.classList.contains('style__send-btn--disabled___mhfdQ')) return true;
        await sleep(300);
    }
    return false;
}

async function clickSend() {
    const btn = document.getElementById('yuanbao-send-btn');
    if (btn && !btn.classList.contains('style__send-btn--disabled___mhfdQ')) {
        btn.click();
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
        const btn = document.getElementById('yuanbao-send-btn');
        // 元宝停止按钮特征是有个 rect (方形)
        if (btn && btn.querySelector('rect')) return true;
        await sleep(300);
    }
    return false;
}

async function waitForStopButtonGone(timeout = 90000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        if (_aborted) throw new Error('已中断');
        const btn = document.getElementById('yuanbao-send-btn');
        const isStopping = btn && btn.querySelector('rect');
        if (!isStopping) return;
        await sleep(600);
    }
}

function grabReply() {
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

        // 模拟更真实的点击序列
        const mouseOpts = { bubbles: true, cancelable: true, view: window };
        copyBtn.dispatchEvent(new MouseEvent('mousedown', mouseOpts));
        copyBtn.dispatchEvent(new MouseEvent('mouseup', mouseOpts));
        copyBtn.click();
        log('已点击复制按钮，开始直接读取粘贴板...');

        for (let i = 0; i < 40; i++) { // 最多等 12 秒
            await sleep(300);
            try {
                const text = await navigator.clipboard.readText();
                if (text && text.includes('http')) {
                    log('✓ 成功直接读到链接');
                    // 提取 URL 部分（如果有前缀）
                    const matched = text.match(/https?:\/\/[^\s]+/) || [text];
                    return matched[0];
                }
            } catch (e) {
                // 忽略读取错误
            }
        }

        return '(获取分享链接未能在规定时间完成)';

    } catch (e) {
        log(`获取链接失败: ${e.message}`);
        return '(获取分享链接出现错误: ' + e.message + ')';
    }
}

function byXPath(xpath) {
    try { return document.evaluate(xpath, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue; }
    catch (e) { return null; }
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
