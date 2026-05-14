// ===== 智谱清言 GLM 内容脚本 =====
// URL: https://chatglm.cn/
//
// 输入框: textarea (id=search-input-box 内)
// 发送按钮: div.enter-icon-container（不含 class "empty" 时可用）
// 停止按钮: div.enter-icon-container（含停止图标：方块 rect）
// 分享: DOM 里的 div.agent-share → 点击即直接复制链接到剪贴板（无需再点复制链接按钮）
// 回复: div.answer-content-wrap > div.markdown-body

console.log('[GEO GLM] 内容脚本注入');

const GLM_SCRIPT_VERSION = '2026-05-14-v5';

let _aborted = false;
let _clipboardCapture = null;

installClipboardBridge();

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'GEO_ASK' && msg.platform === 'glm') {
        _aborted = false;
        log(`脚本版本: ${GLM_SCRIPT_VERSION}`);
        runFlow(msg.question).then(sendResponse).catch(e => sendResponse({ success: false, error: e.message }));
        return true;
    }
    if (msg.type === 'GEO_GLM_SHARE_COORDS') {
        getShareClickPoint()
            .then(sendResponse)
            .catch(e => sendResponse({ success: false, error: e.message }));
        return true;
    }
    if (msg.type === 'GEO_GLM_READ_LINK') {
        readCurrentShareLink()
            .then(link => sendResponse({ success: !!link, link }))
            .catch(e => sendResponse({ success: false, error: e.message }));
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

    const baseline = getReplyBaseline();
    log(`发送前回复块数量: ${baseline.count}, 基线文本长度: ${baseline.lastText.length}`);

    log('Step 4: 点击发送...');
    await clickSend();

    log('Step 5: 等待生成开始...');
    await waitForStopButtonAppear(10000);

    log('Step 6: 等待生成完成...');
    await waitForStopButtonGone(120000);
    await sleep(1000);

    log('Step 7: 抓取回复...');
    const reply = await waitForReply(question, 45000, baseline);

    let shareLink = null;
    try {
        log('Step 8: 点击分享按钮获取链接...');
        shareLink = await clickShare();
    } catch (e) {
        log(`获取链接失败: ${e.message}`);
        return { success: false, partial: true, reply: reply || '(获取失败)', link: '待补充', error: e.message };
    }

    if (!shareLink) {
        return { success: false, partial: true, reply: reply || '(获取失败)', link: '待补充', error: '获取分享链接失败，请检查分享功能是否正常' };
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
    el.click();

    const nativeSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    nativeSetter ? nativeSetter.call(el, '') : (el.value = '');
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
    await sleep(100);

    try {
        const dt = new DataTransfer();
        dt.setData('text/plain', text);
        el.dispatchEvent(new ClipboardEvent('paste', {
            clipboardData: dt,
            bubbles: true,
            cancelable: true
        }));
    } catch (_) { }

    if ((el.value || '').trim() !== text.trim()) {
        nativeSetter ? nativeSetter.call(el, text) : (el.value = text);
    }

    el.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, data: text, inputType: 'insertText' }));
    el.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new KeyboardEvent('keyup', { key: text.slice(-1) || 'Process', bubbles: true, cancelable: true }));
    log(`输入完成，textarea 文本长度: ${(el.value || '').trim().length}`);
}

async function waitForSendButton(timeout = 8000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        const info = getSendButtonInfo();
        if (info.ready) {
            log(`发送按钮可用，耗时 ${Date.now() - start}ms，state=${info.reason}`);
            return true;
        }
        await sleep(300);
    }
    const info = getSendButtonInfo();
    throw new Error(`发送按钮未变为可用状态: ${info.reason}`);
}

async function clickSend() {
    log('开始寻找发送按钮...');

    let target = null;

    const info = getSendButtonInfo();
    if (info.ready && info.btn) {
        target = info.btn;
        log('Selector 找到可发送容器: ' + info.reason);
    }

    // XPath 兜底
    if (!target) {
        try {
            const container = byXPath('//*[@id="search-input-box"]/div/div[2]/div[2]/div[2]/div');
            if (container && getSendButtonInfo(container).ready) {
                target = container;
                log('XPath 找到可发送容器');
            }
        } catch(e) {
            log('XPath 出错: ' + e.message);
        }
    }

    if (target) {
        log('点击发送目标: w=' + target.offsetWidth + ' h=' + target.offsetHeight);
        clickLikeUser(target);
        await sleep(600);

        let stopInfo = getStopButtonInfo();
        let textareaLen = getTextareaValue().length;
        if (!stopInfo.exists && textareaLen > 0) {
            const img = target.querySelector('img.enter_icon');
            if (img) {
                log('容器点击后未确认发送，尝试点击内部 img.enter_icon');
                clickLikeUser(img);
                await sleep(600);
            }
        }

        stopInfo = getStopButtonInfo();
        textareaLen = getTextareaValue().length;
        log(`点击发送后状态: hasStop=${stopInfo.exists}, textareaLen=${textareaLen}, stop=${stopInfo.reason}`);
        if (stopInfo.exists || textareaLen === 0) {
            log('已点击发送按钮');
            return;
        }
    }

    // 方式3: Enter 键兜底
    log('未找到可点击目标，尝试 Enter 键...');
    try {
        const ta = document.querySelector('textarea');
        if (ta) {
            ta.focus();
            ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
            ta.dispatchEvent(new KeyboardEvent('keypress', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
            ta.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
            await sleep(800);
            if (getStopButtonInfo().exists || getTextareaValue().length === 0) {
                log('已派发 Enter 键并确认发送');
                return;
            }
            log('已派发 Enter 键');
        }
    } catch(e) {
        log('Enter 键出错: ' + e.message);
    }

    throw new Error('无法发送：所有方式均失败 (GLM)');
}

function isStopButton(el) {
    // 停止状态: enter-icon-container 的 img src 内有白色方块 rect x=10/y=10/w=12/h=12
    if (!el) return false;
    const img = el.querySelector('img.enter_icon');
    const svg = decodeDataSvg(img?.src || '');
    return svg.includes('<rect x="10" y="10" width="12" height="12"')
        || svg.includes('<rect x="10" y="10" w')
        || (img?.src || '').includes('PHJlY3QgeD0iMTAiIHk9IjEwIiB3aWR0aD0iMTIi');
}

async function waitForStopButtonAppear(timeout = 10000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        const stopInfo = getStopButtonInfo();
        if (stopInfo.exists) {
            log('✓ 停止按钮出现: ' + stopInfo.reason);
            return true;
        }
        await sleep(300);
    }
    return false;
}

async function waitForStopButtonGone(timeout = 120000) {
    const start = Date.now();
    let clearSamples = 0;
    while (Date.now() - start < timeout) {
        if (_aborted) throw new Error('已中断');
        const stopInfo = getStopButtonInfo();
        if (!stopInfo.exists && Date.now() - start > 3000) {
            clearSamples += 1;
            if (clearSamples >= 3) {
                log('✓ 生成完成');
                return;
            }
        } else {
            clearSamples = 0;
        }
        await sleep(600);
    }
    throw new Error('等待 GLM 生成完成超时，已停止分享以避免提前复制链接');
}

function grabReply() {
    const els = document.querySelectorAll('.answer-content-wrap .markdown-body');
    if (els.length > 0) return els[els.length - 1].innerText?.trim() || '';
    // 备选
    const rows = document.querySelectorAll('.answer-content-wrap');
    if (rows.length > 0) return rows[rows.length - 1].innerText?.trim() || '';
    return '';
}

function getReplyBaseline() {
    const els = Array.from(document.querySelectorAll('.answer-content-wrap .markdown-body, .answer-content-wrap'));
    let lastText = '';
    for (let i = els.length - 1; i >= 0; i--) {
        const text = els[i].innerText?.trim() || '';
        if (text) {
            lastText = text;
            break;
        }
    }
    return { count: els.length, lastText };
}

async function waitForReply(question, timeout = 30000, baseline = { count: 0, lastText: '' }) {
    const start = Date.now();
    const normalizedQuestion = (question || '').trim();
    const normalizedBaselineText = (baseline.lastText || '').trim();
    let lastText = '';
    let lastProgressLogAt = 0;

    while (Date.now() - start < timeout) {
        if (_aborted) throw new Error('已中断');
        const current = getReplyBaseline();
        const text = grabReply();
        const normalizedText = (text || '').trim();
        const isEcho = normalizedQuestion && normalizedText === normalizedQuestion;
        const isOld = normalizedBaselineText
            && normalizedText === normalizedBaselineText
            && current.count <= (baseline.count || 0);

        if (normalizedText && !isEcho && !isOld && current.count >= (baseline.count || 0)) {
            log(`已抓取回复，长度=${normalizedText.length}, replyCount=${current.count}`);
            return normalizedText;
        }

        if (normalizedText) lastText = normalizedText;
        if (Date.now() - lastProgressLogAt > 3000) {
            lastProgressLogAt = Date.now();
            log(`等待回复中... 候选长度=${normalizedText.length || 0}, 回复块=${current.count}`);
        }
        await sleep(600);
    }

    if (lastText && lastText !== normalizedQuestion && lastText !== normalizedBaselineText) {
        log(`回复抓取超时，返回最后候选，长度=${lastText.length}`);
        return lastText;
    }

    log('回复抓取超时，未获取到有效新文本');
    return '';
}

async function clickShare() {
    // GLM 分享按钮点击后直接复制链接到剪贴板
    const divOld = document.getElementById('geo-share-link-div');
    if (divOld) divOld.innerText = '';

    const shareBtn = await findShareButton();

    if (!shareBtn) throw new Error('找不到分享按钮');

    _clipboardCapture = null;
    await clearClipboardBeforeCopy();

    log(`准备点击分享按钮: ${describeElement(shareBtn)}`);
    logSharePoint(shareBtn);
    const linkFromClick = await clickShareAndWaitForLink(shareBtn);
    if (linkFromClick) return linkFromClick;
    log('已点击分享按钮，开始直接读取粘贴板...');

    // 等待链接被写入剪贴板
    for (let i = 0; i < 40; i++) {
        await sleep(300);
        if (_clipboardCapture) {
            log('✓ 捕获到 GLM prompt/剪贴板链接');
            return _clipboardCapture;
        }
        const domLink = extractExpectedLinkFromDom();
        if (domLink) {
            log('✓ 从页面 DOM 读到 GLM 链接');
            return domLink;
        }
        try {
            const text = await navigator.clipboard.readText();
            const link = extractExpectedLink(text);
            if (link) {
                log('✓ 成功直接读到 GLM 链接');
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
async function clickShareAndWaitForLink(shareBtn) {
    const targets = uniqueElements([
        shareBtn,
        shareBtn.querySelector?.('.share-icon-box'),
        shareBtn.closest?.('.agent-share-container')
    ]).filter(Boolean);

    for (const target of targets) {
        log(`尝试悬浮并点击分享目标: ${describeElement(target)}`);
        await hoverThenClickLikeUser(target, { hoverMs: 1000 });

        const link = await waitForShareLinkAfterClick(8000);
        if (link) return link;
    }

    return null;
}

async function waitForShareLinkAfterClick(timeout = 2000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        await sleep(200);
        if (_clipboardCapture) {
            log('✓ 捕获到 GLM prompt/剪贴板链接');
            return _clipboardCapture;
        }

        const domLink = extractExpectedLinkFromDom();
        if (domLink) {
            log('✓ 从页面 DOM 读到 GLM 链接');
            return domLink;
        }

        try {
            const text = await navigator.clipboard.readText();
            const link = extractExpectedLink(text);
            if (link) {
                log('✓ 成功直接读到 GLM 链接');
                return link;
            }
            logIgnoredClipboardLink(text);
        } catch (_) { }
    }
    return null;
}

async function readCurrentShareLink() {
    if (_clipboardCapture) return _clipboardCapture;

    const domLink = extractExpectedLinkFromDom();
    if (domLink) return domLink;

    try {
        const text = await navigator.clipboard.readText();
        return extractExpectedLink(text);
    } catch (_) {
        return null;
    }
}

async function clickSharePopupActions() {
    const popup = findVisibleSharePopup();
    if (!popup) {
        log('未发现可见分享弹层');
        return null;
    }

    log(`发现分享弹层: ${describeElement(popup)}`);
    const directLink = extractExpectedLink(popup.innerText || '');
    if (directLink) {
        log('✓ 从分享弹层文本读到 GLM 链接');
        return directLink;
    }

    const actionCandidates = Array.from(popup.querySelectorAll('button, .button, [role="button"], div, span, a'))
        .filter(el => isVisible(el))
        .filter(el => {
            const text = (el.textContent || '').trim();
            const className = String(el.className || '');
            return text.includes('复制')
                || text.includes('分享')
                || text.includes('链接')
                || className.includes('copy')
                || className.includes('share');
        });

    for (const action of actionCandidates.slice(0, 8)) {
        log(`尝试点击分享弹层动作: ${describeElement(action)}`);
        clickLikeUser(action);
        const link = await waitForShareLinkAfterClick(1500);
        if (link) return link;
    }

    return null;
}

function findVisibleSharePopup() {
    const popups = Array.from(document.querySelectorAll(
        '.share-popper, .el-popover, .el-popper, [role="tooltip"], [class*="popover"], [class*="popper"]'
    )).filter(isVisible);

    return popups.find(el => {
        const text = (el.textContent || '').trim();
        const className = String(el.className || '');
        return className.includes('share')
            || text.includes('分享')
            || text.includes('复制')
            || text.includes('链接')
            || text.includes('二维码');
    }) || null;
}

function extractExpectedLinkFromDom() {
    const attrs = [];
    for (const el of document.querySelectorAll('a[href], input[value], textarea, [data-clipboard-text], [data-url]')) {
        attrs.push(
            el.getAttribute('href'),
            el.getAttribute('value'),
            el.value,
            el.getAttribute('data-clipboard-text'),
            el.getAttribute('data-url')
        );
    }
    attrs.push(document.body?.innerText || '');
    return extractExpectedLink(attrs.filter(Boolean).join('\n'));
}

function logIgnoredClipboardLink(text) {
    if (text && String(text).includes('http')) {
        log('忽略非 GLM 剪贴板链接: ' + String(text).substring(0, 80));
    }
}

async function findShareButton() {
    const isShareEl = (el) => {
        if (!el || !isVisible(el)) return false;
        const className = String(el.className || '');
        return className.includes('agent-share-container')
            || className.includes('share-icon-box')
            || el.matches?.('.agent-share-container, .share-icon-box');
    };

    const exact = byXPath('/html/body/div[1]/div/section/main/div/div[1]/div[1]/div[3]/div[1]/div[1]');
    if (isVisible(exact)) {
        log('使用智谱 DOM 文档 XPath 找到分享按钮外层容器');
        return exact;
    }

    const topShareContainer = Array.from(document.querySelectorAll('.agent-share-container'))
        .find(isShareEl);
    if (topShareContainer) {
        log('使用顶部 agent-share-container 找到分享按钮外层容器');
        return topShareContainer;
    }

    const topShareIcon = Array.from(document.querySelectorAll('.agent-share-container > .share-icon-box'))
        .find(isShareEl);
    if (topShareIcon) {
        log('使用顶部 share-icon-box 找到分享按钮内层图标');
        return topShareIcon;
    }

    const answerRows = Array.from(document.querySelectorAll('[id^="row-answer-"], .answer-content-wrap'))
        .filter(isVisible);
    for (let i = answerRows.length - 1; i >= 0; i--) {
        const row = answerRows[i].closest('[id^="row-answer-"]') || answerRows[i].parentElement?.parentElement?.parentElement || answerRows[i];
        if (!row) continue;
        try {
            row.scrollIntoView({ block: 'center', inline: 'center' });
        } catch (_) { }
        row.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
        row.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
        await sleep(250);

        const scoped = Array.from(row.querySelectorAll('.share-icon-box'))
            .find(isShareEl);
        if (scoped) return scoped;
    }

    const all = Array.from(document.querySelectorAll('.share-icon-box'))
        .filter(isShareEl);
    return all[all.length - 1] || null;
}

async function getShareClickPoint() {
    const shareBtn = await findShareButton();
    if (!shareBtn) throw new Error('找不到分享按钮坐标');
    try { shareBtn.scrollIntoView({ block: 'center', inline: 'center' }); } catch (_) { }
    await sleep(300);
    const rect = shareBtn.getBoundingClientRect();
    if (!rect.width || !rect.height) throw new Error('分享按钮坐标不可用');
    const x = Math.floor(rect.left + rect.width / 2);
    const y = Math.floor(rect.top + rect.height / 2);
    const hit = document.elementFromPoint(x, y) || shareBtn;
    log(`提供 Debugger 点击坐标: center=(${x},${y}), rect=${Math.round(rect.width)}x${Math.round(rect.height)}, hit=${describeElement(hit)}`);
    return {
        success: true,
        x,
        y,
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        target: describeElement(shareBtn),
        hit: describeElement(hit)
    };
}

function logSharePoint(shareBtn) {
    try {
        const rect = shareBtn.getBoundingClientRect();
        const x = Math.floor(rect.left + rect.width / 2);
        const y = Math.floor(rect.top + rect.height / 2);
        const hit = document.elementFromPoint(x, y) || shareBtn;
        log(`分享按钮坐标: center=(${x},${y}), rect=${Math.round(rect.width)}x${Math.round(rect.height)}, hit=${describeElement(hit)}`);
    } catch (_) { }
}

function installClipboardBridge() {
    window.addEventListener('geo-glm-clipboard', (event) => {
        const link = extractExpectedLink(event.detail?.text);
        if (link) {
            _clipboardCapture = link;
            log('页面桥接捕获: ' + link.substring(0, 80));
        }
    });

    const script = document.createElement('script');
    script.textContent = `
        (() => {
            if (window.__geoGlmClipboardBridgeInstalled) return;
            window.__geoGlmClipboardBridgeInstalled = true;

            const emit = (text) => {
                if (!text || !String(text).includes('http')) return;
                window.dispatchEvent(new CustomEvent('geo-glm-clipboard', {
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

            document.addEventListener('copy', (event) => {
                const data = event.clipboardData;
                const text = data && (data.getData('text/plain') || data.getData('text'));
                emit(text || window.getSelection()?.toString());
            }, true);

            const originalExecCommand = document.execCommand?.bind(document);
            if (originalExecCommand) {
                document.execCommand = function(commandId, showUI, value) {
                    const result = originalExecCommand(commandId, showUI, value);
                    if (String(commandId || '').toLowerCase() === 'copy') {
                        emit(window.getSelection()?.toString());
                    }
                    return result;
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
            const host = url.hostname.toLowerCase();
            if ((host === 'chatglm.cn' || host.endsWith('.chatglm.cn')) && url.pathname.startsWith('/share/')) {
                return url.href;
            }
        } catch (_) { }
    }

    return null;
}

function getSendButtonInfo(specificBtn = null) {
    const candidates = specificBtn
        ? [specificBtn]
        : Array.from(document.querySelectorAll('#search-input-box .enter-icon-container, .enter-icon-container'));

    let firstExisting = null;
    for (const btn of candidates) {
        if (!isVisible(btn)) continue;
        const className = String(btn.className || '');
        const hasImg = !!btn.querySelector('img.enter_icon');
        const isEmpty = className.split(/\s+/).includes('empty');
        const isStop = isStopButton(btn);
        if (hasImg) {
            const info = {
                exists: true,
                ready: !isEmpty && !isStop,
                btn,
                className,
                reason: `empty=${isEmpty}, stop=${isStop}, class=${className || '-'}`
            };
            if (info.ready || specificBtn) return info;
            if (!firstExisting) firstExisting = info;
        }
    }

    return firstExisting || { exists: false, ready: false, btn: null, className: '', reason: 'not-found' };
}

function getStopButtonInfo() {
    const containers = Array.from(document.querySelectorAll('#search-input-box .enter-icon-container, .enter-icon-container'));
    for (const c of containers) {
        if (!isVisible(c)) continue;
        if (isStopButton(c)) {
            return {
                exists: true,
                btn: c,
                reason: String(c.className || '-')
            };
        }
    }
    return { exists: false, btn: null, reason: 'not-found' };
}

function getTextareaValue() {
    const el = document.querySelector('#search-input-box textarea')
        || document.querySelector('textarea.scroll-display-none')
        || document.querySelector('textarea');
    return (el?.value || '').trim();
}

function decodeDataSvg(src) {
    if (!src || !src.startsWith('data:image/svg+xml')) return '';
    try {
        const comma = src.indexOf(',');
        if (comma === -1) return '';
        const meta = src.slice(0, comma);
        const payload = src.slice(comma + 1);
        if (meta.includes(';base64')) return atob(payload);
        return decodeURIComponent(payload);
    } catch (_) {
        return '';
    }
}

function clickLikeUser(el) {
    if (!el) return;
    const mouseOpts = { bubbles: true, cancelable: true, view: window };
    try { el.scrollIntoView({ block: 'center', inline: 'center' }); } catch (_) { }
    try { el.dispatchEvent(new PointerEvent('pointerdown', { ...mouseOpts, pointerType: 'mouse' })); } catch (_) { }
    try { el.dispatchEvent(new PointerEvent('pointerup', { ...mouseOpts, pointerType: 'mouse' })); } catch (_) { }
    el.dispatchEvent(new MouseEvent('mousedown', mouseOpts));
    el.dispatchEvent(new MouseEvent('mouseup', mouseOpts));
    el.dispatchEvent(new MouseEvent('click', mouseOpts));
    try { el.click(); } catch (_) { }
}

async function hoverThenClickLikeUser(el, options = {}) {
    if (!el) return;
    const hoverMs = options.hoverMs ?? 800;
    try { el.scrollIntoView({ block: 'center', inline: 'center' }); } catch (_) { }
    await sleep(350);

    const rect = el.getBoundingClientRect();
    const x = Math.floor(rect.left + rect.width / 2);
    const y = Math.floor(rect.top + rect.height / 2);
    const startX = Math.max(1, Math.floor(x - Math.min(36, rect.width + 12)));
    const startY = Math.max(1, Math.floor(y - Math.min(22, rect.height + 10)));
    const topTarget = document.elementFromPoint(x, y) || el;
    const mouseOpts = { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y };
    const path = [
        [startX, startY],
        [Math.floor((startX + x) / 2), Math.floor((startY + y) / 2)],
        [Math.floor(x - 3), Math.floor(y - 2)],
        [x, y]
    ];

    log(`拟人点击坐标: center=(${x},${y}), elementFromPoint=${describeElement(topTarget)}`);

    for (const [px, py] of path) {
        const stepOpts = { bubbles: true, cancelable: true, view: window, clientX: px, clientY: py };
        const hit = document.elementFromPoint(px, py) || topTarget;
        try { hit.dispatchEvent(new PointerEvent('pointermove', { ...stepOpts, pointerType: 'mouse', pointerId: 1, isPrimary: true })); } catch (_) { }
        hit.dispatchEvent(new MouseEvent('mousemove', stepOpts));
        await sleep(90);
    }

    for (const type of ['mouseenter', 'mouseover', 'mousemove']) {
        el.dispatchEvent(new MouseEvent(type, mouseOpts));
        topTarget.dispatchEvent(new MouseEvent(type, mouseOpts));
        el.parentElement?.dispatchEvent(new MouseEvent(type, mouseOpts));
        await sleep(160);
    }

    log(`悬浮等待 ${hoverMs}ms 后点击`);
    await sleep(hoverMs);

    try { el.focus?.(); } catch (_) { }
    const downOpts = { ...mouseOpts, button: 0, buttons: 1 };
    const upOpts = { ...mouseOpts, button: 0, buttons: 0 };
    const eventTargets = uniqueElements([topTarget, el, el.querySelector?.('.share-icon-box'), el.parentElement]).filter(Boolean);

    for (const target of eventTargets) {
        try { target.dispatchEvent(new PointerEvent('pointerover', { ...mouseOpts, pointerType: 'mouse', pointerId: 1, isPrimary: true })); } catch (_) { }
        try { target.dispatchEvent(new PointerEvent('pointerenter', { ...mouseOpts, pointerType: 'mouse', pointerId: 1, isPrimary: true })); } catch (_) { }
        try { target.dispatchEvent(new PointerEvent('pointermove', { ...mouseOpts, pointerType: 'mouse', pointerId: 1, isPrimary: true })); } catch (_) { }
    }

    for (const target of eventTargets) {
        try { target.dispatchEvent(new PointerEvent('pointerdown', { ...downOpts, pointerType: 'mouse', pointerId: 1, isPrimary: true })); } catch (_) { }
        target.dispatchEvent(new MouseEvent('mousedown', downOpts));
    }
    await sleep(140);
    for (const target of eventTargets) {
        try { target.dispatchEvent(new PointerEvent('pointerup', { ...upOpts, pointerType: 'mouse', pointerId: 1, isPrimary: true })); } catch (_) { }
        target.dispatchEvent(new MouseEvent('mouseup', upOpts));
        target.dispatchEvent(new MouseEvent('click', upOpts));
    }
    try { el.click(); } catch (_) { }
    if (topTarget !== el) {
        try { topTarget.click(); } catch (_) { }
    }
}

function uniqueElements(elements) {
    const seen = new Set();
    const result = [];
    for (const el of elements) {
        if (!el || seen.has(el)) continue;
        seen.add(el);
        result.push(el);
    }
    return result;
}

function describeElement(el) {
    if (!el) return 'null';
    const className = String(el.className || '').replace(/\s+/g, ' ').trim();
    const text = (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    return `${el.tagName.toLowerCase()} class="${className}" text="${text}"`;
}

function isVisible(el) {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && el.offsetParent !== null;
}

function byXPath(xpath) {
    try {
        return document.evaluate(xpath, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue;
    } catch (_) {
        return null;
    }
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
    console.log('[GEO GLM]', msg); 
    chrome.runtime.sendMessage({ type: 'GEO_LOG', msg: `[GLM] ${msg}` }).catch(() => {});
}
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
