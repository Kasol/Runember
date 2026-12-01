/** Local startup content stays available before the daemon can serve the Web UI. */
export const startupPage = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Runember</title><style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f5f6f8;color:#17212e;font-family:system-ui,"Microsoft YaHei",sans-serif}
main{width:min(480px,90vw);padding:40px;text-align:center}.brand{font-size:16px;font-weight:650;color:#566476;letter-spacing:.03em}
.indicator{width:36px;height:36px;margin:32px auto 24px;border:3px solid #dbe5f1;border-top-color:#3975bd;border-radius:50%;animation:spin 1.2s linear infinite}
h1{font-size:24px;font-weight:600;margin:0 0 14px}p{margin:0;color:#637184;font-size:14px;line-height:1.8}
@keyframes spin{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){.indicator{animation:none}}
</style></head><body><main><div class="brand">Runember</div><div class="indicator" aria-hidden="true"></div>
<div role="status"><h1 data-startup-title>后台服务启动中</h1><p data-startup-detail>首次启动可能需要一些时间，准备就绪后将自动打开看板。</p></div>
</main></body></html>`;
