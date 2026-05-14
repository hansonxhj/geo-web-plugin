// content_qwen.js - Qwen (千问) 自动化脚本

console.log('[GEO Qwen] 内容脚本注入 (精简版)');

let _aborted = false;
let _clipboardCapture = null;

installClipboardBridge();

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function log(msg) { 
    console.log('[GEO Qwen]', msg); 
    chrome.runtime.sendMessage({ type: 'GEO_LOG', msg: `[千问] ${msg}` }).catch(() => {});
}

// ==================== 通用填写输入框 ====================
async function fillInput(text) {
    const editor = document.querySelector('div[data-slate-editor="true"]');
    if (!editor) throw new Error('未找到输入框');
    
    editor.focus();
    // 清空内容
    const sel = window.getSelection();
    if (sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        range.selectNodeContents(editor);
        sel.removeAllRanges();
        sel.addRange(range);
        document.execCommand('delete', false);
    }

    // 模拟粘贴以触发生命周期
    const dataTransfer = new DataTransfer();
    dataTransfer.setData('text/plain', text);
    const pasteEvent = new ClipboardEvent('paste', {
        clipboardData: dataTransfer,
        bubbles: true,
        cancelable: true
    });
    editor.dispatchEvent(pasteEvent);
    
    // 补一刀 insertText
    if (editor.innerText.trim() !== text) {
        document.execCommand('insertText', false, text);
    }
}

// ==================== 自动化流程 ====================
async function runAuto(question) {
    _aborted = false;
    log('开始执行...');

    // 1. 填写并发送
    await fillInput(question);
    await sleep(800);

    const sendBtn = document.querySelector('button[aria-label="发送消息"]:not([disabled])');
    if (sendBtn) {
        sendBtn.click();
    } else {
        log('未找到可用发送按钮，尝试回车');
        const editor = document.querySelector('div[data-slate-editor="true"]');
        editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true }));
    }

    // 2. 等待生成完成
    const startTime = Date.now();
    let isFinished = false;
    while (Date.now() - startTime < 120000 && !_aborted) {
        // 千问生成时，发送按钮会变成停止按钮 (aria-label="停止回答")
        const stopBtn = document.querySelector('button[aria-label="停止回答"]');
        if (!stopBtn) {
            // 还需要确认是否真的开始了，至少等3秒
            if (Date.now() - startTime > 4000) {
                isFinished = true;
                break;
            }
        }
        await sleep(1000);
    }
    
    await sleep(2000); // 彻底完成后多等一下

    // 3. 获取内容
    const contentEls = document.querySelectorAll('.markdown-pc-special-class, .content-MqQgCb');
    const reply = contentEls.length > 0 ? contentEls[contentEls.length - 1].innerText : '(未捕获到回答内容)';

    // 4. 获取分享链接
    let shareLink = null;
    try {
        shareLink = await getShareLink();
    } catch (e) {
        log(`获取链接失败: ${e.message}`);
    }

    if (!shareLink) {
        return { success: false, partial: true, reply, link: '待补充', error: '获取分享链接失败，请检查分享功能是否正常' };
    }
    return { success: true, reply, link: shareLink };
}

// ==================== 获取分享链接 ====================
async function getShareLink() {
    const findByXPath = (xpath) => {
        try {
            return document.evaluate(xpath, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue;
        } catch (_) {
            return null;
        }
    };
    const isVisible = (el) => {
        if (!el) return false;
        if (el.offsetParent === null) return false;
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
    };
    const getOpenMenu = () =>
        Array.from(document.querySelectorAll('[role="menu"]')).find(isVisible) || null;
    const clickLikeUser = (el) => {
        const mouseOpts = { bubbles: true, cancelable: true, view: window };
        try { el.dispatchEvent(new PointerEvent('pointerdown', { ...mouseOpts, pointerType: 'mouse' })); } catch (_) { }
        try { el.dispatchEvent(new PointerEvent('pointerup', { ...mouseOpts, pointerType: 'mouse' })); } catch (_) { }
        el.dispatchEvent(new MouseEvent('mousedown', mouseOpts));
        el.dispatchEvent(new MouseEvent('mouseup', mouseOpts));
        el.click();
    };
    const findShareMenuItem = () => {
        const menu = getOpenMenu();
        if (!menu) return null;
        const items = Array.from(menu.querySelectorAll('[role="menuitem"]'))
            .filter(isVisible);
        return items.find(el =>
            el.textContent.includes('分享此对话') ||
            el.querySelector('[data-icon-type="qwpcicon-share2"]')
        ) || null;
    };
    const findMoreButton = () => {
        const preferred = findByXPath('/html/body/div/div/div[1]/aside/div/div/div[2]/div[1]/div[4]/div/button');
        if (isVisible(preferred)) return preferred;

        const sidebarButtons = Array.from(
            document.querySelectorAll('aside button[aria-haspopup="menu"], aside button')
        ).filter(btn =>
            isVisible(btn) &&
            (btn.querySelector('[data-icon-type="qwpcicon-more"]') || btn.innerHTML.includes('qwpcicon-more'))
        );

        if (sidebarButtons.length > 0) {
            return sidebarButtons[sidebarButtons.length - 1];
        }

        const anyMore = Array.from(document.querySelectorAll('button')).find(btn =>
            isVisible(btn) &&
            (btn.querySelector('[data-icon-type="qwpcicon-more"]') || btn.innerHTML.includes('qwpcicon-more'))
        );
        return anyMore || null;
    };
    const openMoreMenu = async (moreBtn, sessionRow) => {
        for (let i = 0; i < 6; i++) {
            if (_aborted) throw new Error('已中断');

            for (const el of [sessionRow, moreBtn]) {
                if (!el) continue;
                el.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
                el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
                el.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
            }
            try { moreBtn.scrollIntoView({ block: 'center', inline: 'center' }); } catch (_) { }
            moreBtn.focus();
            clickLikeUser(moreBtn);
            await sleep(350 + i * 120);

            if (moreBtn.getAttribute('aria-expanded') === 'true' || getOpenMenu()) {
                return true;
            }

            // 兜底：键盘触发
            moreBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
            moreBtn.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true, cancelable: true }));
            await sleep(220);
            if (moreBtn.getAttribute('aria-expanded') === 'true' || getOpenMenu()) {
                return true;
            }
        }
        return false;
    };

    // 1. 先定位到“会话行”容器 (因为更多按钮可能是悬停才显示的)
    // 优先通过 ID 路径或通用侧边栏项查找
    const sessionRow = findByXPath('//*[@id="new-nav-tab-wrapper"]/div/div/div[2]/div[1]/div[4]/div')
                  || document.querySelector('aside .flex.items-center.cursor-pointer')
                  || document.querySelector('[class*="nav-item"]');

    if (sessionRow) {
        log('正在模拟悬停会话行以激活按钮...');
        sessionRow.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
        sessionRow.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
        await sleep(600);
    }

    // 2. 侧边栏更多按钮
    const moreBtn = sessionRow?.querySelector('[data-icon-type="qwpcicon-more"]')?.closest('button')
               || findMoreButton();

    if (!moreBtn) throw new Error('找不到侧边栏更多设置按钮 (Qwen)');

    log('已尝试（悬停容器+物理点击）更多按钮，等待菜单...');
    const opened = await openMoreMenu(moreBtn, sessionRow);
    if (!opened) throw new Error('更多菜单未成功打开');

    // 3. 找到"分享此对话"并在菜单中点击
    let shareItem = null;
    for (let w = 0; w < 20; w++) {
        shareItem = findShareMenuItem();
        if (shareItem) break;
        if (w === 7 || w === 14) {
            await openMoreMenu(moreBtn, sessionRow);
        }
        await sleep(400);
    }

    if (!shareItem) {
        throw new Error('找不到分享菜单项 (菜单可能未弹出)');
    }

    // 点击进入分享弹窗
    clickLikeUser(shareItem);
    log('已点击"分享"菜单项，等待弹窗...');
    await sleep(1500);

    // 4. 弹出分享弹窗，点击"复制链接"
    let copyBtn = null;
    for (let w = 0; w < 15; w++) {
        copyBtn = Array.from(document.querySelectorAll('button'))
            .find(b => b.textContent.includes('复制链接') && b.offsetHeight > 0);
        if (copyBtn) break;
        await sleep(400);
    }

    if (!copyBtn) throw new Error('找不到复制链接按钮');

    _clipboardCapture = null;
    await clearClipboardBeforeCopy();

    // 模拟更真实的点击序列
    clickLikeUser(copyBtn);
    log('已点击复制按钮，开始直接读取粘贴板...');
    
    // 等待链接产生
    for (let i = 0; i < 40; i++) {
        await sleep(300);
        if (_clipboardCapture) {
            log('✓ 捕获到千问 prompt/剪贴板链接');
            document.body.click();
            return _clipboardCapture;
        }
        try {
            const text = await navigator.clipboard.readText();
            const link = extractExpectedLink(text);
            if (link) {
                log('✓ 成功直接读到千问链接');
                document.body.click(); 
                return link;
            }
            logIgnoredClipboardLink(text);
        } catch (e) {
            // 忽略读取错误
        }
    }

    throw new Error('获取分享链接超时，请检查是否授予了剪贴板读取权限');
}

function byXPath(xpath) {
    try {
        return document.evaluate(xpath, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue;
    } catch (_) {
        return null;
    }
}

function installClipboardBridge() {
    window.addEventListener('geo-qwen-clipboard', (event) => {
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
            if (window.__geoQwenClipboardBridgeInstalled) return;
            window.__geoQwenClipboardBridgeInstalled = true;

            const emit = (text) => {
                if (!text || !String(text).includes('http')) return;
                window.dispatchEvent(new CustomEvent('geo-qwen-clipboard', {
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
        log('忽略非千问剪贴板链接: ' + String(text).substring(0, 80));
    }
}

function extractExpectedLink(text) {
    if (!text || !String(text).includes('http')) return null;

    const urls = String(text).match(/https?:\/\/[^\s"'<>，。；、)）\]]+/g) || [];
    for (const rawUrl of urls) {
        try {
            const url = new URL(rawUrl);
            if (url.hostname.toLowerCase() === 'www.qianwen.com' && url.pathname.startsWith('/share/chat/')) {
                return url.href;
            }
        } catch (_) { }
    }

    return null;
}

// ==================== 监听入口 ====================
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'GEO_ASK' && msg.platform === 'qwen') {
        runAuto(msg.question).then(sendResponse).catch(err => {
            sendResponse({ success: false, error: err.message });
        });
        return true;
    }
    if (msg.type === 'GEO_ABORT') {
        _aborted = true;
        return true;
    }
});
