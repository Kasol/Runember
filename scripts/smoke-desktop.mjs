import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync, copyFileSync, writeFileSync, readFileSync, openSync, closeSync, existsSync, renameSync } from 'node:fs';
import { resolve,join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync,spawn } from 'node:child_process';
import net from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { smokeFixture } from './smoke-fixture.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const { fixture, runtime }=smokeFixture(process.argv[2], 'desktop');
const startupFailure=process.argv.includes('--startup-failure');
const daemonExit=process.argv.includes('--daemon-exit');
const closeStartup=process.argv.includes('--close-startup');
const failureMode=startupFailure||daemonExit;
const captureStartup=process.argv.includes('--capture-startup');
const noHostTools=process.argv.includes('--no-host-tools');
const slowStartup=process.argv.includes('--slow-startup');
if(noHostTools&&process.platform!=='win32')throw new Error('--no-host-tools currently requires Windows (macOS restores system tool paths).');
// Delay only the disposable runtime, reproducing a cold installation without
// slowing the user's daemon or requiring any host CLI to be installed.
if(slowStartup||closeStartup){const file=join(runtime,'daemon.mjs');writeFileSync(file,`await new Promise(resolve=>setTimeout(resolve,${slowStartup?65000:12000}));\n`+readFileSync(file,'utf8'));}
if(daemonExit){copyFileSync(join(runtime,'daemon.mjs'),join(fixture,'daemon-original.mjs'));writeFileSync(join(runtime,'daemon.mjs'),'process.exit(7);\n');}
if(closeStartup){const file=join(runtime,'desk.mjs');writeFileSync(file,`if(process.argv.includes('start'))(await import('node:fs')).writeFileSync(${JSON.stringify(join(fixture,'launcher.pid'))},String(process.pid));\n`+readFileSync(file,'utf8'));}
let main=join(fixture,'main.mjs');
if(process.argv[3]&&!process.argv[3].startsWith('--')) {
  const asar=join(fixture,'app.asar');copyFileSync(resolve(process.argv[3]),asar);main=join(asar,'dist/main.mjs');
} else {
  copyFileSync(join(root,'apps/desktop/dist/main.mjs'),main);
  copyFileSync(join(root,'apps/desktop/dist/preload.cjs'),join(fixture,'preload.cjs'));
}
if(startupFailure)renameSync(join(runtime,'node_modules/smol-toml'),join(fixture,'smol-toml'));
const entry=join(fixture,'app');
mkdirSync(join(entry,'assets'),{recursive:true});mkdirSync(join(fixture,'profile'));
copyFileSync(join(root,'apps/desktop/assets/tray.png'),join(entry,'assets/tray.png'));
writeFileSync(join(entry,'package.json'),JSON.stringify({name:'runember-desktop-selftest',version:JSON.parse(readFileSync(join(runtime,'runtime.json'),'utf8')).version,main:'main.cjs'}));
const reserve=net.createServer();await new Promise(r=>reserve.listen(0,'127.0.0.1',r));const port=reserve.address().port;await new Promise(r=>reserve.close(r));
const config=join(fixture,'config.json');
writeFileSync(config,JSON.stringify({dataDir:join(fixture,'state'),logDir:join(fixture,'logs'),server:{host:'127.0.0.1',port},notify:{channels:[]},feedback:{},
 ...(noHostTools?{agents:Object.fromEntries(['codex','zcode','deepseek'].map(id=>[id,{executable:join(fixture,'missing',id)}]))}:{})}));
const resultFile=join(fixture,'result.json');
writeFileSync(join(entry,'main.cjs'),`
const {app,Menu,dialog}=require('electron');const fs=require('node:fs');
if(${captureStartup})app.disableHardwareAcceleration();
app.setPath('userData',${JSON.stringify(join(fixture,'profile'))});
const result=${JSON.stringify(resultFile)};
const fail=e=>{fs.writeFileSync(result,JSON.stringify({error:e.stack||String(e)}));app.exit(1)};
process.on('uncaughtException',fail);dialog.showErrorBox=(title,detail)=>fail(new Error(title+': '+detail));
const dialogs=[];
let startupWindow=false,startupShown=false,dashboardChecking=false;
app.on('will-quit',()=>{if(${closeStartup})fs.writeFileSync(result,JSON.stringify({startupWindow,startupShown,closedDuringStartup:true,dialogs}))});
dialog.showMessageBox=async options=>{
 dialogs.push({title:options.title,message:options.message,detail:options.detail,buttons:options.buttons});
 if(!${failureMode})throw new Error('Unexpected startup dialog: '+JSON.stringify(options));
 if(dialogs.length===1){
  if(options.message!=='后台服务未能启动'||!options.detail.includes(${JSON.stringify(daemonExit?'退出码 7':'smol-toml')})||options.detail.includes('node:internal'))throw new Error('Expected a clear startup failure');
  return {response:1};
 }
 if(dialogs.length===2){
  if(options.message!=='本机诊断结果')throw new Error('Expected explicitly requested diagnostics');
  return {response:0};
 }
 if(dialogs.length===3){
  if(options.message!=='后台服务未能启动')throw new Error('Closing diagnostics must return to recovery');
  if(${daemonExit})fs.copyFileSync(${JSON.stringify(join(fixture,'daemon-original.mjs'))},${JSON.stringify(join(runtime,'daemon.mjs'))});
  else fs.renameSync(${JSON.stringify(join(fixture,'smol-toml'))},${JSON.stringify(join(runtime,'node_modules/smol-toml'))});
  return {response:0};
 }
 throw new Error('Unexpected recovery dialog');
};
setTimeout(()=>fail(new Error('Desktop smoke test timed out')),100000).unref();
app.on('browser-window-created',(_,win)=>{
 win.webContents.setBackgroundThrottling(false);
 win.on('show',()=>{if(win.webContents.getURL().startsWith('data:'))startupShown=true;if(process.platform==='win32'&&!${captureStartup})win.hide()});
 win.webContents.on('did-finish-load',async()=>{try{
  if(win.webContents.getURL().startsWith('data:')){
   const body=await win.webContents.executeJavaScript('document.body.innerText');
   if(!body.includes('后台服务启动中'))throw new Error('Startup window must explain service startup');
   startupWindow=true;
   for(let i=0;i<100&&!startupShown;i++)await new Promise(r=>setTimeout(r,50));
   if(${captureStartup}){await new Promise(r=>setTimeout(r,500));fs.writeFileSync(${JSON.stringify(join(fixture,'startup.png'))},(await win.capturePage()).toPNG());}
   if(${closeStartup}){
    for(let i=0;i<100&&!fs.existsSync(${JSON.stringify(join(fixture,'launcher.pid'))});i++)await new Promise(r=>setTimeout(r,100));
    if(!fs.existsSync(${JSON.stringify(join(fixture,'launcher.pid'))}))throw new Error('No launcher started');
    win.close();
   }
   return;
  }
  if(dashboardChecking)return;dashboardChecking=true;
  let before;for(let i=0;i<100;i++){before=await win.webContents.executeJavaScript('({title:document.title,guide:!!document.querySelector(".tour-overlay[open]"),body:document.body.innerText.slice(0,500)})');if(before.guide)break;await new Promise(r=>setTimeout(r,200));}
  await win.webContents.executeJavaScript('document.querySelector("[aria-label=关闭引导]")?.click();document.querySelector("[data-guide=environment]")?.click()');
  let diagnosis=false;for(let i=0;i<100;i++){diagnosis=await win.webContents.executeJavaScript('!!document.querySelector(".diagnostics .environment-check, .diagnostics .diagnostic-finding")');if(diagnosis)break;await new Promise(r=>setTimeout(r,200));}
  const help=Menu.getApplicationMenu().items.find(x=>x.label==='帮助')?.submenu.items.map(x=>x.label)||[];
  fs.writeFileSync(result,JSON.stringify({title:before.title,startupWindow,startupShown,firstLaunchGuide:before.guide,diagnosis,offlineDiagnosisMenu:help.some(x=>x.includes('本机诊断')),dialogs,node:process.versions.node,...(!before.guide?{body:before.body}:{})}));app.exit(0);
 }catch(e){fail(e)}});
});
import(require('node:url').pathToFileURL(${JSON.stringify(main)}).href).catch(fail);
`);
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('AGENTDESK_')&&!['ELECTRON_RUN_AS_NODE','NODE_PATH','NODE_OPTIONS'].includes(k)));
Object.assign(env,{AGENTDESK_APP_DIR:runtime,AGENTDESK_CONFIG:config,HOME:fixture,USERPROFILE:fixture,CODEX_HOME:join(fixture,'.codex'),DSH_HOME:join(fixture,'.dsh')});
if(noHostTools){
 for(const key of Object.keys(env))if(key.toUpperCase()==='PATH')delete env[key];
 env.PATH=runtime;
 Object.assign(env,{LOCALAPPDATA:join(fixture,'local'),APPDATA:join(fixture,'roaming'),ProgramFiles:join(fixture,'programs')});
 // Confirm Git really cannot run; do not change or rename host installations.
 assert.throws(()=>execFileSync('git',['--version'],{cwd:runtime,env,windowsHide:true,stdio:'ignore'}),error=>error.code==='ENOENT');
}
const electron=createRequire(join(root,'apps/desktop/package.json'))('electron');
const log=openSync(join(fixture,'electron.log'),'a');
let child;
const stopHost=()=>{if(child&&child.exitCode===null){try{if(process.platform==='win32')execFileSync('taskkill.exe',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});else child.kill('SIGKILL');}catch{}}};
try{
 child=spawn(electron,[entry],{cwd:fixture,env,windowsHide:true,stdio:['ignore',log,log]});
 let launchError;child.once('error',error=>{launchError=error});
 const exit=new Promise(resolve=>child.once('exit',resolve));
 for(let i=0;i<550&&!existsSync(resultFile);i++){if(launchError)throw launchError;if(child.exitCode!==null)break;await delay(200);}
 assert.ok(existsSync(resultFile),`Desktop exited without a result (exit=${child.exitCode}): ${readFileSync(join(fixture,'electron.log'),'utf8')}`);
 const result=JSON.parse(readFileSync(resultFile,'utf8'));
 // Terminate only this disposable UI host; the detached daemon must survive it.
 stopHost();
 await Promise.race([exit,delay(5000).then(()=>{throw Error('Test UI host did not stop')})]);
 assert.ok(!result.error,JSON.stringify(result));assert.ok(result.startupWindow);assert.ok(result.startupShown);
 assert.equal(result.dialogs.length,failureMode?3:0);
 if(closeStartup){
  assert.ok(result.closedDuringStartup);
  const pid=Number(readFileSync(join(fixture,'launcher.pid'),'utf8'));
  let alive=true;for(let i=0;i<30;i++){try{process.kill(pid,0)}catch(error){if(error.code==='ESRCH'){alive=false;break}}await delay(100)}
  assert.equal(alive,false,'Closing startup must stop its waiting CLI');
 }else{
 assert.equal(result.title,'Runember');assert.ok(result.firstLaunchGuide,JSON.stringify(result));assert.ok(result.diagnosis);assert.ok(result.offlineDiagnosisMenu);
 const health=await fetch('http://127.0.0.1:'+port+'/healthz',{signal:AbortSignal.timeout(3000)});assert.equal(health.status,200);
 if(noHostTools){
  const agents=await (await fetch('http://127.0.0.1:'+port+'/api/agents')).json();
  assert.equal(agents.details.length,3);assert.ok(agents.details.every(agent=>!agent.available));
  const report=await (await fetch('http://127.0.0.1:'+port+'/api/diagnostics')).json();
  for(const name of ['宿主 Git','Codex CLI','ZCode CLI','DeepSeek Harness CLI'])assert.ok(report.findings.some(item=>item.title===name&&item.check?.ok===false),JSON.stringify(report));
  assert.equal((await fetch('http://127.0.0.1:'+port+'/healthz')).status,200);
 }
 }
 console.log(JSON.stringify({desktopStartup:true,startupWindow:true,closedDuringStartup:closeStartup,firstLaunchGuide:!closeStartup,diagnostics:!closeStartup,daemonSurvivesClient:!closeStartup,noHostTools,slowStartup,startupRecovery:failureMode,daemonExit,packagedApp:!!process.argv[3]&&!process.argv[3].startsWith('--'),platform:process.platform,fixture}));
}finally{
 stopHost();
 closeSync(log);
 // A failed readiness check must not leave the delayed test daemon behind.
 if(slowStartup||closeStartup){
  const deadline=Date.now()+(slowStartup?75000:20000);
  while(Date.now()<deadline){
   try{
    const lock=JSON.parse(readFileSync(join(fixture,'state','daemon.lock'),'utf8'));
    const health=await (await fetch('http://127.0.0.1:'+port+'/healthz',{signal:AbortSignal.timeout(500)})).json();
    if(health.instanceId===lock.instanceId)break;
   }catch{}
   await delay(250);
  }
 }
 try{execFileSync(join(runtime,process.platform==='win32'?'node.exe':'node'),[join(runtime,'desk.mjs'),'stop'],{env,windowsHide:true,stdio:'ignore',timeout:15000});}catch{}
 await delay(500);
}
