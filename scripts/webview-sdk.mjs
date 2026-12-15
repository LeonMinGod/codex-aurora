import { homedir } from 'node:os';
import { join } from 'node:path';
import { existsSync } from 'node:fs';

export function webviewSDK(){
  const root=process.env.WEBVIEW2_SDK_DIR || join(homedir(),'.nuget','packages','microsoft.web.webview2','1.0.3719.77');
  const core=join(root,'lib','net462','Microsoft.Web.WebView2.Core.dll');
  const loader=join(root,'runtimes','win-x64','native','WebView2Loader.dll');
  if(!existsSync(core)||!existsSync(loader))throw new Error('缺少 WebView2 SDK 1.0.3719.77，请按说明配置 WEBVIEW2_SDK_DIR');
  return ['/reference:'+core,'/resource:'+core+',WebView2.Core','/resource:'+loader+',WebView2.Loader'];
}
