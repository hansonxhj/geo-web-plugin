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


console.log('[GEO Kimi] 内容脚本注入 (精简版)');

let _aborted = false; // 中断标志
let _clipboardCapture = null; // 剪贴板拦截捕获

installClipboardBridge();

// ==================== 剪贴板拦截 ====================
// 拦截 navigator.clipboard.writeText，捕获 Kimi 写入的分享链接
const _origClipboardWrite = navigator.clipboard.writeText.bind(navigator.clipboard);
navigator.clipboard.writeText = function(text) {
    const link = extractExpectedLink(text);
    if (link) {
        _clipboardCapture = link;
        log('剪贴板拦截捕获: ' + link.substring(0, 80));
    }
    return _origClipboardWrite(text);
};
log('✓ 剪贴板拦截已安装');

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

    let shareLink = null;
    try {
        // Step 8: 点击分享按钮
        log('Step 8: 点击分享...');
        await clickShareButton();
        await sleep(2000);

        // Step 9: 点击"复制链接"并获取 URL
        log('Step 9: 复制链接...');
        shareLink = await clickCopyLink();
        log(`链接: ${shareLink}`);
    } catch (e) {
        log(`获取链接失败: ${e.message}`);
        return { success: false, partial: true, reply: reply || '(获取失败)', link: '待补充', error: e.message };
    }

    // 关闭分享弹窗（精准查找）
    const closeBtn = document.querySelector('.modal-close, [aria-label="关闭"], .share-dialog .close');
    if (closeBtn) {
        closeBtn.click();
    } else {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    }

    if (!shareLink) {
        return { success: false, partial: true, reply: reply || '(获取失败)', link: '待补充', error: '获取分享链接失败，请检查分享功能是否正常' };
    }
    return { success: true, reply: reply || '(获取失败)', link: shareLink };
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
    log('开始查找分享按钮...');

    // 方式1: XPath
    const shareByXPath = byXPath('/html/body/div[1]/div/div[1]/div[2]/div/div/div[1]/div[2]/div/div[2]/div');
    log(`XPath查找结果: ${shareByXPath ? '找到' : '未找到'}`);
    if (shareByXPath) {
        log('点击分享按钮 (XPath方式)');
        shareByXPath.click();
        await sleep(1000);
        log('分享按钮点击完成，等待分享面板弹出...');
        return;
    }

    // 方式2: 通过 SVG name="Share_a" 找父级 .icon
    log('尝试通过SVG查找分享按钮...');
    const svgShare = document.querySelector('svg[name="Share_a"]');
    log(`SVG[name="Share_a"]查找结果: ${svgShare ? '找到' : '未找到'}`);
    if (svgShare) {
        const iconDiv = svgShare.closest('.icon') || svgShare.parentElement;
        log(`SVG父级元素: ${iconDiv ? iconDiv.className : '未找到'}`);
        if (iconDiv) {
            iconDiv.click();
            log('分享按钮点击 (SVG Share_a)');
            await sleep(1000);
            return;
        }
    }

    // 方式3: 遍历所有可点击元素，找分享图标
    log('尝试遍历查找分享图标...');
    const icons = document.querySelectorAll('[class*="icon"]');
    log(`找到 ${icons.length} 个包含icon的元素`);
    for (const el of icons) {
        if (el.querySelector('svg[name="Share_a"]')) {
            el.click();
            log('分享按钮点击 (class icon + Share_a)');
            await sleep(1000);
            return;
        }
    }

    // 方式4: 查找所有可能的分享相关元素
    log('尝试查找所有share相关元素...');
    const allSvgs = document.querySelectorAll('svg');
    log(`页面共有 ${allSvgs.length} 个SVG元素`);
    for (const svg of allSvgs) {
        const name = svg.getAttribute('name') || '';
        const classList = svg.className?.baseVal || svg.className || '';
        if (name.toLowerCase().includes('share') || classList.includes('share')) {
            log(`找到分享相关SVG: name=${name}, class=${classList}`);
            const parent = svg.closest('div[class*="icon"]') || svg.parentElement;
            if (parent) {
                parent.click();
                log('点击分享SVG父元素');
                await sleep(1000);
                return;
            }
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
    log('开始查找复制链接按钮...');

    // 1. 查找"复制链接"按钮
    for (let i = 0; i < 16; i++) {
        log(`第 ${i + 1} 次查找复制按钮...`);
        
        // 方法1: XPath
        copyBtn = byXPath('/html/body/div[1]/div/div[1]/div[2]/div/div/div[2]/div/div/div/div[2]/div[2]/div[2]/div[2]');
        if (copyBtn) {
            log('XPath方式找到复制按钮');
            break;
        }
        
        // 方法2: 查找 .simple-button 包含 Link SVG
        const simpleBtns = document.querySelectorAll('.simple-button.size-medium.main-button');
        if (simpleBtns.length > 0) {
            log(`找到 ${simpleBtns.length} 个 .simple-button`);
            copyBtn = Array.from(simpleBtns).find(btn => btn.querySelector('svg[name="Link"]'));
            if (copyBtn) {
                log('通过simple-button找到复制按钮');
                break;
            }
        }
        
        // 方法3: 查找包含"复制链接"文本的元素
        const allElements = document.querySelectorAll('div, span, button');
        const linkElements = Array.from(allElements).filter(el => 
            el.textContent.trim() === '复制链接' && el.offsetHeight > 0
        );
        if (linkElements.length > 0) {
            log(`找到 ${linkElements.length} 个包含"复制链接"文本的元素`);
            copyBtn = linkElements[linkElements.length - 1].closest('.simple-button, button, div[class*="button"]');
            if (copyBtn) {
                log('通过文本找到复制按钮');
                break;
            }
        }
        
        // 方法4: 查找包含Link SVG的任何元素
        const linkSvgs = document.querySelectorAll('svg[name="Link"]');
        if (linkSvgs.length > 0) {
            log(`找到 ${linkSvgs.length} 个 Link SVG`);
            copyBtn = linkSvgs[0].closest('div[role="button"], button, .simple-button');
            if (copyBtn) {
                log('通过Link SVG找到复制按钮');
                break;
            }
        }
        
        await sleep(500);
    }

    if (!copyBtn) {
        log('❌ 未找到复制链接按钮，打印页面结构...');
        // 打印可能的按钮元素帮助调试
        const allVisibleButtons = Array.from(document.querySelectorAll('button, div[role="button"], .simple-button'))
            .filter(el => el.offsetHeight > 0);
        log(`页面可见按钮数量: ${allVisibleButtons.length}`);
        allVisibleButtons.slice(0, 5).forEach((btn, idx) => {
            log(`按钮${idx}: "${btn.textContent.trim().substring(0, 20)}" class="${btn.className.substring(0, 50)}"`);
        });
        throw new Error('找不到"复制链接"按钮');
    }

    log(`找到复制按钮: class="${copyBtn.className.substring(0, 50)}", 文本="${copyBtn.textContent.trim().substring(0, 20)}"`);

    _clipboardCapture = null;
    await clearClipboardBeforeCopy();

    // 2. 模拟点击仪式（确保触发 Kimi 的逻辑）
    const mouseOpts = { bubbles: true, cancelable: true, view: window };
    copyBtn.dispatchEvent(new MouseEvent('mousedown', mouseOpts));
    copyBtn.dispatchEvent(new MouseEvent('mouseup', mouseOpts));
    copyBtn.click();
    log('已点击复制按钮，开始轮询剪贴板...');

    // 3. 轮询剪贴板拦截捕获结果（优先）+ navigator.clipboard.readText（备选）
    for (let j = 0; j < 40; j++) {
        await sleep(300);
        // 优先：通过拦截捕获
        if (_clipboardCapture) {
            log(`✓ 第 ${j + 1} 次拦截捕获成功，链接长度: ${_clipboardCapture.length}`);
            return _clipboardCapture;
        }
        // 备选：直接读取剪贴板（需要权限，可能失败）
        try {
            const t = await navigator.clipboard.readText();
            const link = extractExpectedLink(t);
            if (link) {
                log(`✓ 第 ${j + 1} 次直接读取到 Kimi 链接，长度: ${link.length}`);
                return link;
            }
            if (t && t.includes('http')) {
                log(`忽略非 Kimi 剪贴板链接: ${t.substring(0, 80)}`);
            }
        } catch (e) {
            // 剪贴板读取权限被拒绝，忽略（依赖拦截方式）
        }
    }

    throw new Error('获取分享链接超时，请检查分享功能是否正常');
}

// ============================================================
// 工具函数
// ============================================================
function byXPath(xpath) {
    try {
        return document.evaluate(xpath, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue;
    } catch (e) { return null; }
}

function installClipboardBridge() {
    window.addEventListener('geo-kimi-clipboard', (event) => {
        const link = extractExpectedLink(event.detail?.text);
        if (link) {
            _clipboardCapture = link;
            log('页面桥接捕获: ' + link.substring(0, 80));
        }
    });

    const script = document.createElement('script');
    script.textContent = `
        (() => {
            if (window.__geoKimiClipboardBridgeInstalled) return;
            window.__geoKimiClipboardBridgeInstalled = true;

            const emit = (text) => {
                if (!text || !String(text).includes('http')) return;
                window.dispatchEvent(new CustomEvent('geo-kimi-clipboard', {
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
    const matched = String(text).match(/https?:\/\/[^\s]+/);
    const link = matched ? matched[0] : String(text);
    if (/^https?:\/\/([^/]+\.)?(kimi\.com|moonshot\.cn)\//i.test(link)) return link;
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
    console.log('[GEO Kimi]', msg);
    chrome.runtime.sendMessage({ type: 'GEO_LOG', msg: `[Kimi] ${msg}` }).catch(() => {});
}
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
