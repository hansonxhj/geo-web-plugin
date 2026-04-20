# GEO 量化统计插件 — 使用说明

这是一个扩展浏览器插件, 我需要做生成引擎优化（Generative Engine Optimization, GEO, 在这个任务中, 我需要做一个量化统计的功能出来. 具体如下: 我这里有多个问题, 多个AI大语言平台, 我需要通过自动化执行,在每个平台上询问 多个问题, 并且记录回复,并且需要获取到会话的链接,以回溯验证真实性,生成一份表格出来[模型 问题 回复 会话链接]. 先使用下面的开展 ai平台:kimi、元宝、豆包、千问、DeepSeek、MiniMax、智谱GLM 问题先发送 问题1: 1+1=? ,问题2 AI 到底是什么? 问题3 你是谁?  步骤:1、打开网页 2、先发送问题 3、等待返回完成(通过发送按钮状态判断) 4、发送完成后 5、点击分享按钮 6、获取到分享链接 + 返回内容。 7、保存数据. 必须点击分享按钮然后通过点击'复制链接'获取到分享链接才有效,直接拼接url也不行,平台没有把会话生成为真实的分享链接,也是访问不了的.


## 项目结构

```
geo-web-plugin/
├── manifest.json        # 插件配置 (Manifest V3)
├── popup.html           # 弹窗界面
├── popup.css            # 样式
├── popup.js             # 弹窗逻辑 + 自动化调度
├── background.js        # 后台 Service Worker
├── content_kimi.js      # Kimi 平台内容脚本
├── content_doubao.js    # 豆包平台内容脚本
├── content_yuanbao.js   # 元宝平台内容脚本
├── content_qwen.js      # 千问平台内容脚本
├── content_deepseek.js  # DeepSeek平台内容脚本
├── content_minimax.js   # MiniMax平台内容脚本
├── content_glm.js       # 智谱GLM平台内容脚本
└── icons/
    ├── icon16.png
    ├── icon48.png
    └── icon128.png
```

---

## 安装步骤

1. 打开 Chrome 浏览器，地址栏输入：
    ```
    chrome://extensions/
    ```

2. 右上角开启 **「开发者模式」**（Developer mode）

3. 点击 **「加载已解压的扩展程序」**（Load unpacked）

4. 选择文件夹：`c:\Users\Slicejobs\Desktop\geo-web-plugin`

5. 插件出现在列表中即安装成功 ✅

---

## 使用说明

### 首次使用前置条件

> ⚠️ **重要**：使用前请确保已在浏览器中登录以下账号：
> - Kimi：https://www.kimi.com（登录 Moonshot 账号）
> - 豆包：https://www.doubao.com（登录抖音/字节账号）
> - 元宝：https://yuanbao.tencent.com（登录腾讯账号）
> - 千问：https://www.qianwen.com（登录阿里账号）
> - DeepSeek：https://chat.deepseek.com（登录 DeepSeek 账号）
> - MiniMax：https://agent.minimaxi.com（登录 MiniMax 账号）
> - 智谱GLM：https://chatglm.cn（登录智谱账号）

### 操作流程

1. 点击 Chrome 工具栏中的 **GEO 图标** 打开面板

2. **选择平台**：勾选 Kimi、豆包、元宝、千问、DeepSeek、MiniMax、智谱GLM（可多选）

3. **配置问题**：
    - 默认已预设 3 个问题（可修改/添加/删除）
    - 点击「+ 添加问题」增加新问题

4. 点击 **「开始自动测试」**

5. 插件将自动：
    - 为每个平台 × 每个问题创建新标签页
    - 自动输入问题并等待回复
    - 捕获回复内容和会话 URL
    - 关闭标签页并记录结果

6. 测试完成后，结果汇总在下方表格：`模型 | 问题 | 回复 | 会话链接`

7. 点击 **下载图标** 导出为 `.csv` 文件（支持 Excel 直接打开）

---

## 功能特性

| 功能 | 说明 |
|------|------|
| 多平台 | Kimi、豆包、元宝、千问、DeepSeek、MiniMax、智谱GLM（可扩展） |
| 多问题 | 动态添加/删除问题 |
| 自动化 | 自动打开页面、输入、等待、抓取 |
| 会话链接 | 记录真实会话 URL 供回溯验证 |
| 结果持久化 | 结果保存在 storage，重启不丢失 |
| CSV 导出 | 带 BOM 的 UTF-8，Excel 完美兼容 |
| 操作日志 | 实时显示每步执行状态 |

---

## 常见问题

### Q: 插件自动操作失败，显示"找不到输入框"
**A:** AI 平台更新了 DOM 结构，需要手动更新 `content_kimi.js` 或 `content_doubao.js` 中的 CSS 选择器。用浏览器开发者工具检查平台输入框的实际选择器。

### Q: 回复显示"(回复获取超时)"
**A:** 网络较慢或 AI 响应时间超过 35 秒。可在内容脚本中增大 `waitForReply(35000)` 参数。

### Q: 会话链接无法点击/显示"无链接"
**A:** 某些平台在新建对话前 URL 不含 ID，等回复生成后 URL 会更新。当前逻辑已在等待回复后再抓取 URL。

### Q: 导出的 CSV 在 Excel 中乱码
**A:** CSV 已带 UTF-8 BOM，Excel 应能直接识别。如仍乱码，在 Excel 中用「数据→从文本/CSV导入」并选择 UTF-8 编码。

---

## 扩展新平台

在 `manifest.json` 添加权限和内容脚本匹配，参考 `content_kimi.js` 创建新平台脚本，在 `popup.js` 的 `getPlatformConfig()` 添加配置即可。
