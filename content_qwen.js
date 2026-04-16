// content_qwen.js - Qwen (千问) 自动化脚本

console.log('[GEO Qwen] 内容脚本注入 (含剪贴板拦截)');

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

let _aborted = false;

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
    let shareLink = '(获取失败)';
    try {
        shareLink = await getShareLink();
    } catch (e) {
        log(`获取链接失败: ${e.message}`);
        shareLink = `(获取失败: ${e.message})`;
    }

    return { success: true, reply, link: shareLink };
}

// ==================== 获取分享链接 ====================
async function getShareLink() {
    // 1. 先定位到“会话行”容器 (因为更多按钮可能是悬停才显示的)
    // 优先通过 ID 路径或通用侧边栏项查找
    let sessionRow = byXPath('//*[@id="new-nav-tab-wrapper"]/div/div/div[2]/div[1]/div[4]/div')
                  || document.querySelector('aside .flex.items-center.cursor-pointer')
                  || document.querySelector('[class*="nav-item"]');

    if (sessionRow) {
        log('正在模拟悬停会话行以激活按钮...');
        sessionRow.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
        sessionRow.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
        await sleep(600);
    }

    // 2. 侧边栏更多按钮 (优先使用物理 ID 或图标)
    let moreBtn = sessionRow?.querySelector('[data-icon-type="qwpcicon-more"]')?.closest('button')
               || byXPath('/html/body/div/div/div[1]/aside/div/div/div[2]/div[1]/div[4]/div/button')
               || document.querySelector('button[aria-haspopup="menu"]')
               || Array.from(document.querySelectorAll('button')).find(b => b.innerHTML.includes('qwpcicon-more'));
    
    if (!moreBtn) throw new Error('找不到侧边栏更多设置按钮 (Qwen)');
    
    // 再次确保悬停按钮本身
    moreBtn.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
    moreBtn.focus();
    
    const po = { bubbles: true, cancelable: true, view: window, pointerType: 'mouse' };
    moreBtn.dispatchEvent(new PointerEvent('pointerdown', po));
    moreBtn.dispatchEvent(new PointerEvent('pointerup', po));
    moreBtn.click();
    
    log('已尝试（悬停容器+物理点击）更多按钮，等待菜单...');
    await sleep(1000);

    // 2. 找到"分享此对话"并在菜单中点击
    let shareItem = null;
    for (let w = 0; w < 15; w++) {
        // 先找菜单容器 [role="menu"]
        const menu = document.querySelector('[role="menu"]') || document.body;
        shareItem = Array.from(menu.querySelectorAll('[role="menuitem"], .relative.cursor-pointer'))
            .find(el => (el.textContent.includes('分享') || el.querySelector('[data-icon-type="qwpcicon-share2"]')) && el.offsetHeight > 0);
        
        if (shareItem) break;
        await sleep(400);
    }
    
    if (!shareItem) {
        // 自动重试：如果菜单没出来，尝试再次点击
        moreBtn.click();
        await sleep(500);
        throw new Error('找不到分享菜单项 (菜单可能未弹出)');
    }
    
    // 点击进入分享弹窗
    shareItem.click();
    log('已点击"分享"菜单项，等待弹窗...');
    await sleep(1500);

    // 3. 弹出分享弹窗，点击"复制链接"
    let copyBtn = null;
    for (let w = 0; w < 15; w++) {
        copyBtn = Array.from(document.querySelectorAll('button'))
            .find(b => b.textContent.includes('复制链接') && b.offsetHeight > 0);
        if (copyBtn) break;
        await sleep(400);
    }

    if (!copyBtn) throw new Error('找不到复制链接按钮');

    // 模拟更真实的点击序列
    const mouseOpts = { bubbles: true, cancelable: true, view: window };
    copyBtn.dispatchEvent(new MouseEvent('mousedown', mouseOpts));
    copyBtn.dispatchEvent(new MouseEvent('mouseup', mouseOpts));
    copyBtn.click();
    log('已点击复制按钮，开始直接读取粘贴板...');
    
    // 等待链接产生
    for (let i = 0; i < 40; i++) {
        await sleep(300);
        try {
            const text = await navigator.clipboard.readText();
            if (text && text.includes('http')) {
                log('✓ 成功直接读到链接');
                // 点击完成后关掉弹窗，防止影响后续
                document.body.click(); 
                const matched = text.match(/https?:\/\/[^\s]+/) || [text];
                return matched[0];
            }
        } catch (e) {
            // 忽略读取错误
        }
    }

    return '(获取分享链接未能在规定时间完成)';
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
