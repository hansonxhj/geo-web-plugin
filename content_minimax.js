// ===== MiniMax 内容脚本 =====
// URL: https://agent.minimaxi.com/
//
// 输入框: div.tiptap.ProseMirror.tiptap-editor[contenteditable="true"]
// 发送按钮: div#input-send-icon (bg-bg_interaction_primary_default = 正常, bg-bg_interaction_primary_inactive = 禁用)
// 停止按钮: div.bg-icon_default_quaternary (含方块 SVG)
// 分享按钮: button.button.white.ant-dropdown-trigger (顶部, 含"分享"文字)
// 复制链接: /html/body/div[6]/div/ul/li[1] → 下拉菜单第1项(含"分享"文字的 li)

const MINIMAX_SCRIPT_VERSION = '2026-04-18-v4';
console.log(`[GEO MiniMax] 内容脚本注入 (${MINIMAX_SCRIPT_VERSION})`);

let _aborted = false;

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'GEO_ASK' && msg.platform === 'minimax') {
        _aborted = false;
        log(`脚本版本: ${MINIMAX_SCRIPT_VERSION}`);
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

    const baseline = getReplyBaseline();
    log(`发送前回复块数量: ${baseline.count}, 基线文本长度: ${baseline.lastText.length}`);

    log('Step 4: 点击发送...');
    await clickSend(question);

    log('Step 5: 等待停止按钮出现...');
    const started = await waitForStopButtonAppear(12000);

    log('Step 6: 等待生成完成...');
    await waitForStopButtonGone(65000, started, baseline);
    await sleep(1000);

    log('Step 7: 抓取回复...');
    const reply = await waitForReply(question, 45000, baseline);

    log('Step 8: 点击分享按钮...');
    await clickShareButton();
    await sleep(1000);

    log('Step 9: 从下拉菜单点击复制链接...');
    const shareLink = await clickCopyLink();

    if (!shareLink) {
        throw new Error('获取分享链接失败，请检查分享功能是否正常');
    }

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
    log(`输入完成，编辑器文本长度: ${(editor.innerText || '').trim().length}`);
}

async function waitForSendButton(timeout = 8000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        const info = getSendButtonInfo();
        if (info.ready) {
            log(`发送按钮可用，耗时 ${Date.now() - start}ms`);
            return true;
        }
        await sleep(300);
    }
    const info = getSendButtonInfo();
    log(`等待发送按钮超时，state=${JSON.stringify({ exists: info.exists, ready: info.ready, className: info.className })}`);
    return false;
}

async function clickSend(question) {
    const infoBefore = getSendButtonInfo();
    if (!infoBefore.exists || !infoBefore.btn) throw new Error('找不到发送按钮');
    const btn = infoBefore.btn;
    log(`发送前状态: ready=${infoBefore.ready}, class=${infoBefore.className || '(none)'}`);
    const beforeEditorLen = getEditorTextLength();
    const beforeReplyCount = getReplyElements().length;

    if (!infoBefore.ready) {
        const editor = document.querySelector('div.tiptap-editor[contenteditable="true"]')
            || document.querySelector('.ProseMirror[contenteditable="true"]');
        if (editor) {
            editor.focus();
            editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true, cancelable: true }));
            log('发送按钮未就绪，已尝试 Enter 兜底发送');
            await sleep(350);
            const hasStopByEnter = !!document.querySelector('div.bg-icon_default_quaternary svg');
            log(`Enter 兜底后状态: hasStop=${hasStopByEnter}`);
            return;
        }
    }
    
    // 模拟真实点击
    const mouseOpts = { bubbles: true, cancelable: true, view: window };
    const innerBtn = btn.querySelector('div');
    if (innerBtn) {
        innerBtn.dispatchEvent(new MouseEvent('mousedown', mouseOpts));
        innerBtn.dispatchEvent(new MouseEvent('mouseup', mouseOpts));
        innerBtn.click();
    }
    btn.dispatchEvent(new MouseEvent('mousedown', mouseOpts));
    btn.dispatchEvent(new MouseEvent('mouseup', mouseOpts));
    btn.click();
    await sleep(500);

    const infoAfter = getSendButtonInfo();
    const hasStop = !!document.querySelector('div.bg-icon_default_quaternary svg');
    const afterEditorLen = getEditorTextLength();
    const afterReplyCount = getReplyElements().length;
    log(`已点击发送按钮，点击后状态: ready=${infoAfter.ready}, hasStop=${hasStop}, editorLen ${beforeEditorLen}->${afterEditorLen}, replyCount ${beforeReplyCount}->${afterReplyCount}, class=${infoAfter.className || '(none)'}`);

    // 如果点击后输入框内容没变化且未进入停止态，再尝试一次 Enter
    if (!hasStop && afterEditorLen >= beforeEditorLen && (question || '').trim().length > 0) {
        const editor = document.querySelector('div.tiptap-editor[contenteditable="true"]')
            || document.querySelector('.ProseMirror[contenteditable="true"]');
        if (editor) {
            editor.focus();
            editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true, cancelable: true }));
            log('点击后疑似未发出，已尝试 Enter 二次兜底');
            await sleep(500);
            const afterEnterStop = !!document.querySelector('div.bg-icon_default_quaternary svg');
            log(`Enter 二次兜底后状态: hasStop=${afterEnterStop}, editorLen=${getEditorTextLength()}`);
        }
    }
}

async function waitForStopButtonAppear(timeout = 10000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        if (document.querySelector('div.bg-icon_default_quaternary svg')) {
            log(`检测到停止按钮出现，耗时 ${Date.now() - start}ms`);
            return true;
        }
        await sleep(400);
    }
    log('未检测到停止按钮出现（可能未发送成功，或响应过快）');
    return false;
}

async function waitForStopButtonGone(timeout = 120000, started = false, baseline = { count: 0, lastText: '' }) {
    const start = Date.now();
    let hasSeenStop = false;
    while (Date.now() - start < timeout) {
        if (_aborted) throw new Error('已中断');
        const hasStop = !!document.querySelector('div.bg-icon_default_quaternary svg');
        if (hasStop) hasSeenStop = true;

        const elapsed = Date.now() - start;
        const sendReady = isSendButtonReady();
        const currentBaseline = getReplyBaseline();
        const hasNewReply = currentBaseline.count > (baseline.count || 0)
            || ((currentBaseline.lastText || '').trim().length > 0
                && (currentBaseline.lastText || '').trim() !== (baseline.lastText || '').trim());

        // 正常路径：看到过停止按钮，然后停止按钮消失且发送按钮恢复可用
        if (hasSeenStop && !hasStop && sendReady) {
            log(`生成完成：曾看到停止按钮，当前发送按钮已恢复（${elapsed}ms）`);
            return true;
        }

        // 回复已增长，说明已开始生成并有可抓取内容，不再卡死等待停止按钮
        if (hasNewReply && elapsed > 3000) {
            log(`检测到新回复内容，提前结束等待生成（${elapsed}ms, replyCount=${currentBaseline.count}）`);
            return true;
        }

        // 兜底路径：未捕获停止按钮时，拉长等待，避免过早结束
        if (!hasSeenStop && elapsed > (started ? 10000 : 18000) && sendReady) {
            log(`生成完成兜底：未捕获停止按钮，但发送按钮恢复可用（${elapsed}ms, started=${started}）`);
            return true;
        }

        await sleep(800);
    }
    log('等待生成完成超时，继续后续流程');
    return false;
}

function extractTextFromElement(el) {
    if (!el) return '';
    const cloned = el.cloneNode(true);
    cloned.querySelectorAll('.hidden, [aria-hidden="true"], .think-container, script, style').forEach(n => n.remove());
    return cloned.innerText?.trim() || '';
}

function grabReplyOnce(baselineCount = 0) {
    // 优先使用当前页面结构（dom/MiniMax.md）：#message-container .matrix-markdown
    const allMarkdownBlocks = getReplyElements();
    let markdownBlocks = allMarkdownBlocks.slice(Math.min(baselineCount, allMarkdownBlocks.length));
    if (markdownBlocks.length === 0) markdownBlocks = allMarkdownBlocks;

    for (let i = markdownBlocks.length - 1; i >= 0; i--) {
        const text = extractTextFromElement(markdownBlocks[i]);
        if (text && text.length > 0) return { text, source: 'matrix-markdown', replyCount: allMarkdownBlocks.length };
    }

    // 兼容历史结构
    const wraps = Array.from(document.querySelectorAll('.message-content-box'))
        .filter(el => el.offsetHeight > 0 || el.getBoundingClientRect().height > 0);
    for (let i = wraps.length - 1; i >= 0; i--) {
        const text = extractTextFromElement(wraps[i]);
        if (text && text.length > 0) return { text, source: 'message-content-box', replyCount: allMarkdownBlocks.length };
    }

    return { text: '', source: '', replyCount: allMarkdownBlocks.length };
}

async function waitForReply(question, timeout = 30000, baseline = { count: 0, lastText: '' }) {
    const start = Date.now();
    let lastText = '';
    let lastSource = '';
    let lastReplyCount = baseline.count || 0;
    const normalizedQuestion = (question || '').trim();
    const normalizedBaselineText = (baseline.lastText || '').trim();
    let lastProgressLogAt = 0;
    while (Date.now() - start < timeout) {
        if (_aborted) throw new Error('已中断');
        const { text, source, replyCount } = grabReplyOnce(baseline.count || 0);
        const normalizedText = (text || '').trim();
        const isEcho = normalizedQuestion && normalizedText === normalizedQuestion;
        const isSameAsBaseline = normalizedBaselineText
            && normalizedText === normalizedBaselineText
            && (replyCount || 0) <= (baseline.count || 0);

        if (normalizedText && !isEcho && !isSameAsBaseline) {
            log(`已抓取回复，来源=${source}，长度=${normalizedText.length} 字，replyCount=${replyCount}`);
            return normalizedText;
        }

        if (isEcho) {
            log('检测到回显问题文本，继续等待真实回复...');
        }
        if (isSameAsBaseline) {
            log('检测到基线旧回复文本，继续等待新回复...');
        }

        if (normalizedText) {
            lastText = normalizedText;
            lastSource = source;
            lastReplyCount = replyCount || lastReplyCount;
        }
        if (Date.now() - lastProgressLogAt > 3000) {
            lastProgressLogAt = Date.now();
            log(`等待回复中... 候选长度=${normalizedText.length || 0}, 来源=${source || '-'}, 回复块=${replyCount}`);
        }
        await sleep(600);
    }

    const timeoutEcho = normalizedQuestion && lastText === normalizedQuestion;
    const timeoutSameAsBaseline = normalizedBaselineText
        && lastText === normalizedBaselineText
        && lastReplyCount <= (baseline.count || 0);
    if (lastText && !timeoutEcho && !timeoutSameAsBaseline) {
        log(`回复抓取超时，返回最后候选，来源=${lastSource || '-'}，长度=${lastText.length}, replyCount=${lastReplyCount}`);
        return lastText;
    }

    log('回复抓取超时，未获取到有效新文本');
    return '';
}

function isSendButtonReady() {
    return getSendButtonInfo().ready;
}

function getSendButtonInfo() {
    const btn = document.getElementById('input-send-icon');
    if (!btn) {
        return { exists: false, ready: false, className: '', btn: null };
    }
    const inner = btn.querySelector('div');
    const className = inner?.className || '';
    const ready = !!(inner && className.includes('bg-bg_interaction_primary_default') && !className.includes('cursor-not-allowed'));
    return { exists: true, ready, className, btn };
}

function getEditorTextLength() {
    const editor = document.querySelector('div.tiptap-editor[contenteditable="true"]')
        || document.querySelector('.ProseMirror[contenteditable="true"]');
    return (editor?.innerText || '').trim().length;
}

function getReplyElements() {
    return Array.from(document.querySelectorAll('#message-container .matrix-markdown, .matrix-markdown'))
        .filter(el => el.offsetHeight > 0 || el.getBoundingClientRect().height > 0);
}

function getReplyBaseline() {
    const els = getReplyElements();
    let lastText = '';
    for (let i = els.length - 1; i >= 0; i--) {
        const text = extractTextFromElement(els[i]);
        if (text && text.length > 0) {
            lastText = text;
            break;
        }
    }
    return { count: els.length, lastText };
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
    throw new Error('获取分享链接超时，请检查是否授予了剪贴板读取权限');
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
