// ===== MiniMax 内容脚本 =====
// URL: https://agent.minimaxi.com/
//
// 输入框: div.tiptap.ProseMirror.tiptap-editor[contenteditable="true"]
// 发送按钮: div#input-send-icon (bg-bg_interaction_primary_default = 正常, bg-bg_interaction_primary_inactive = 禁用)
// 停止按钮: div.bg-icon_default_quaternary (含方块 SVG)
// 分享按钮: button.button.white.ant-dropdown-trigger (顶部, 含"分享"文字)
// 复制链接: /html/body/div[6]/div/ul/li[1] → 下拉菜单第1项(含"分享"文字的 li)

const MINIMAX_SCRIPT_VERSION = '2026-05-14-v7';
console.log(`[GEO MiniMax] 内容脚本注入 (${MINIMAX_SCRIPT_VERSION})`);

let _aborted = false;
let _clipboardCapture = null;

installClipboardBridge();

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
    await waitForStopButtonGone(180000, started, baseline);
    await sleep(1000);

    log('Step 7: 抓取回复...');
    const reply = await waitForReply(question, 45000, baseline);

    let shareLink = null;
    try {
        await assertGenerationCompleteBeforeShare();

        log('Step 8: 点击分享按钮...');
        await clickShareButton();
        await sleep(1000);

        log('Step 9: 从下拉菜单点击复制链接...');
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
            const hasStopByEnter = getStopButtonInfo().exists;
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
    const hasStop = getStopButtonInfo().exists;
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
            const afterEnterStop = getStopButtonInfo().exists;
            log(`Enter 二次兜底后状态: hasStop=${afterEnterStop}, editorLen=${getEditorTextLength()}`);
        }
    }
}

async function waitForStopButtonAppear(timeout = 10000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        const stopInfo = getStopButtonInfo();
        if (stopInfo.exists) {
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
    let hasSeenStop = !!started;
    let clearSamples = 0;
    let lastStateLogAt = 0;
    while (Date.now() - start < timeout) {
        if (_aborted) throw new Error('已中断');
        const stopInfo = getStopButtonInfo();
        const hasStop = stopInfo.exists;
        if (hasStop) {
            hasSeenStop = true;
            clearSamples = 0;
        }

        const elapsed = Date.now() - start;
        const sendInfo = getSendButtonInfo();
        const inputButtonSettled = sendInfo.exists;

        // 正常路径：看到过停止按钮，然后连续多轮确认可见停止按钮消失。
        // MiniMax 回复完成后输入框为空，发送按钮常是禁用态，所以不能要求 ready=true。
        if (hasSeenStop && !hasStop && inputButtonSettled) {
            clearSamples += 1;
            if (clearSamples >= 4) {
                log(`生成完成：停止按钮已连续消失，输入区按钮已回到稳定状态（${elapsed}ms, ready=${sendInfo.ready}）`);
                return true;
            }
        } else {
            clearSamples = 0;
        }

        if (elapsed - lastStateLogAt > 5000) {
            lastStateLogAt = elapsed;
            log(`等待生成完成中: hasStop=${hasStop}, stop=${stopInfo.reason}, sendExists=${sendInfo.exists}, sendReady=${sendInfo.ready}, sendClass=${sendInfo.className || '-'}`);
        }

        if (!hasSeenStop && elapsed > 25000) {
            throw new Error('未可靠检测到 MiniMax 停止按钮出现，已停止分享以避免提前复制链接');
        }

        await sleep(800);
    }
    throw new Error('等待 MiniMax 生成完成超时，已停止分享以避免提前复制链接');
}

async function assertGenerationCompleteBeforeShare() {
    let clearSamples = 0;
    for (let i = 0; i < 8; i++) {
        const stopInfo = getStopButtonInfo();
        const sendInfo = getSendButtonInfo();
        if (stopInfo.exists) {
            throw new Error(`MiniMax 仍在生成中，停止按钮未消失，已取消获取分享链接: ${stopInfo.reason}`);
        }
        if (sendInfo.exists) {
            clearSamples += 1;
            if (clearSamples >= 3) {
                log(`分享前确认：停止按钮已消失，输入区按钮稳定（ready=${sendInfo.ready}）`);
                return true;
            }
        } else {
            clearSamples = 0;
        }
        await sleep(500);
    }
    throw new Error('分享前未确认发送按钮恢复可用，已取消获取分享链接');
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

function getStopButtonInfo() {
    const inputWrap = document.getElementById('input-send-icon')?.parentElement
        || document.querySelector('div.tiptap-editor[contenteditable="true"]')?.closest('main')
        || document;
    const candidates = Array.from(inputWrap.querySelectorAll('div.bg-icon_default_quaternary'));

    for (const el of candidates) {
        if (!isVisible(el)) continue;

        const text = (el.textContent || '').trim();
        const className = String(el.className || '');
        const hasStopClass = className.includes('bg-icon_default_quaternary');
        const hasSquareSvg = Array.from(el.querySelectorAll('svg path')).some(path => {
            const d = path.getAttribute('d') || '';
            return d.startsWith('M0 3C0 1.34315 1.34315 0 3 0H9');
        });
        const saysStop = (el.getAttribute('aria-label') || '').includes('停止');

        if ((hasStopClass && hasSquareSvg) || saysStop) {
            return {
                exists: true,
                el,
                reason: `class=${hasStopClass}, squareSvg=${hasSquareSvg}, text=${text || '-'}`
            };
        }
    }

    return { exists: false, el: null, reason: 'not-found' };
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
    // MiniMax 的下拉菜单通常在 body 直接子级的 div 中：
    // li.ant-dropdown-menu-item[role="menuitem"] -> .matrix-menu-item -> "分享"
    let copyItem = null;
    for (let w = 0; w < 10; w++) {
        const items = Array.from(document.querySelectorAll(
            'li.ant-dropdown-menu-item[role="menuitem"], li[role="menuitem"], div[role="menuitem"]'
        )).filter(isVisible);

        copyItem = items.find(el =>
            el.getAttribute('aria-disabled') !== 'true' &&
            el.textContent.includes('分享') &&
            (el.querySelector('.matrix-menu-item') || el.querySelector('svg'))
        );
        if (copyItem) break;
        await sleep(400);
    }
    if (!copyItem) throw new Error('找不到复制链接菜单项');

    _clipboardCapture = null;
    await clearClipboardBeforeCopy();
    
    // 模拟点击
    const mouseOpts = { bubbles: true, cancelable: true, view: window };
    const clickTarget = copyItem.querySelector('.matrix-menu-item') || copyItem;
    clickTarget.dispatchEvent(new MouseEvent('mousedown', mouseOpts));
    clickTarget.dispatchEvent(new MouseEvent('mouseup', mouseOpts));
    clickTarget.click();
    if (clickTarget !== copyItem) copyItem.click();
    log('已点击复制链接，开始读取剪贴板...');

    // 轮询剪贴板
    for (let i = 0; i < 30; i++) {
        await sleep(400);
        if (_clipboardCapture) {
            log('✓ 捕获到 MiniMax prompt/剪贴板链接');
            return _clipboardCapture;
        }
        try {
            const text = await navigator.clipboard.readText();
            const link = extractExpectedLink(text);
            if (link) {
                log('✓ 成功直接读到 MiniMax 链接');
                return link;
            }
            if (text && text.includes('http')) {
                log('忽略非 MiniMax 剪贴板链接: ' + text.substring(0, 80));
            }
        } catch (e) {
            // 忽略权限错误
        }
    }
    throw new Error('获取分享链接超时，请检查是否授予了剪贴板读取权限');
}

function installClipboardBridge() {
    window.addEventListener('geo-minimax-clipboard', (event) => {
        const link = extractExpectedLink(event.detail?.text);
        if (link) {
            _clipboardCapture = link;
            log('页面桥接捕获: ' + link.substring(0, 80));
        }
    });

    const script = document.createElement('script');
    script.textContent = `
        (() => {
            if (window.__geoMiniMaxClipboardBridgeInstalled) return;
            window.__geoMiniMaxClipboardBridgeInstalled = true;

            const emit = (text) => {
                if (!text || !String(text).includes('http')) return;
                window.dispatchEvent(new CustomEvent('geo-minimax-clipboard', {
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
            if (url.hostname.toLowerCase() === 'agent.minimaxi.com' && url.pathname.startsWith('/share/')) {
                return url.href;
            }
        } catch (_) { }
    }

    return null;
}

function isVisible(el) {
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && el.offsetParent !== null;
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
