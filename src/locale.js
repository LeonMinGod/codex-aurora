// Only Aurora's own controls participate. Leave filenames, user input and the host untouched.
const names={
  '极光炫影':'Aurora','壁纸库':'Library','网络媒体':'Online media','设置与热键':'Settings & keys','返回会话':'Back to chat',
  '背景':'Wallpaper','关联文件':'Link files','导入本地文件':'Import files','同步':'Sync','播放与外观':'Playback & appearance',
  '排序':'Reorder','向前移动':'Move earlier','向后移动':'Move later','调整媒体顺序':'Reorder media',
  '当前队列':'In queue','清空播放队列':'Clear queue','清空最近':'Clear recent','清空最近播放':'Clear recent',
  '悬浮播放':'Pop out','打开悬浮播放器':'Show floating player','直链悬浮播放':'Show floating player',
  '继续上次媒体':'Resume last media','重新加载媒体':'Reload media','刷新':'Reload','轮播进度':'Rotation progress',
  '置顶书签':'Pin bookmark','取消置顶书签':'Unpin bookmark','重命名书签':'Rename bookmark','书签名称':'Bookmark name',
  '取消关联':'Unlink','取消失效关联':'Remove missing link','移出当前队列':'Remove from queue','确认移除':'Confirm',
  '播放速度':'Speed','视频倍速':'Playback speed','网络媒体已加载。点「返回本地壁纸」结束网络播放。':'Media loaded. Choose Back to files to stop playback.',
  '我的播放列表':'My playlists','AGY 播放列表':'AGY playlists','Steam 播放列表':'Steam playlists',
  '媒体库':'All media','我的收藏':'Favorites','最近播放':'Recent','全部类型':'All types','我的导入':'Imports','本地关联':'Linked',
  '搜索壁纸':'Search wallpapers','播放这组':'Play group','播放当前分组':'Play selected group','删除列表':'Delete','重命名':'Rename','保存当前列表':'Update list',
  '正在使用':'Now playing','点击左侧封面应用壁纸':'Select a wallpaper','视频':'Video','图片':'Image','预览':'Preview','开启视频声音':'Unmute','关闭视频声音':'Mute',
  '音量':'Volume','视频音量':'Video volume','左移一位':'Move left','右移一位':'Move right',
  '壁纸设置':'Wallpaper settings','重置当前壁纸':'Reset this wallpaper','重置':'Reset',
  '已记住这张壁纸的设置':'Saved for this wallpaper','使用默认设置':'Using defaults',
  '仅本次有效，保存本机副本后记住设置':'Save a local copy to keep these settings.',
  '点击封面上的加号加入播放列表':'Use + on a cover to add it to the playlist.',
  '水平翻转':'Flip horizontally','图像滤镜':'Filter','原图':'Original','黑白':'Mono','暖调':'Warm','冷调':'Cool','鲜艳':'Vivid','倍速':'Speed',
  '画面布局':'Layout','遮光':'Dim','模糊':'Blur','对齐':'Position','自动':'Auto','铺满':'Cover','完整显示':'Contain','同步双屏':'Diptych','同步三屏':'Triptych','柔光侧翼':'Blurred sides','横向平铺':'Tile across',
  '视频流畅模式':'Smooth video','毛玻璃':'Glass','随机轮播':'Shuffle','失焦暂停':'Pause on blur','最小化时暂停':'Pause when minimized',
  '遵循减少动态':'Reduce motion','多屏只播放一屏':'One active panel','启动恢复上次壁纸':'Resume on startup',
  '快捷键':'Keyboard shortcuts','实时背景':'Live wallpaper','暂停或继续':'Play / pause','切换静音':'Mute','下一张':'Next','上一张':'Previous','背景开关':'Wallpaper',
  '固定播放器':'Pin player','透视预览':'Peek','网络媒体与壁纸切换':'Online media','网页或直链全屏交互':'Interact','快退 10 秒':'Back 10 s','快进 10 秒':'Skip 10 s',
  '恢复默认快捷键':'Reset shortcuts','点按键框后输入组合键，按退格键解绑。':'Click a shortcut and press a key combination. Backspace clears it.',
  '快捷键已保存。':'Shortcut saved.','手动切换':'Manual','已静音':'Muted','播放':'Play','暂停':'Pause','视频已暂停':'Video paused','保存为播放列表':'Save as playlist',
  '播放列表名称':'Playlist name','退出预览 · Esc':'Exit preview · Esc','随机':'Shuffle','打开':'Open','外部打开 ↗':'Open externally ↗',
  '设为背景':'Set as wallpaper','全屏交互':'Interact','返回本地壁纸':'Back to files','返回会话 · Esc':'Back to chat · Esc','清空':'Clear',
  '仅支持 HTTPS 视频和图片直链。普通网页请在外部浏览器打开。':'Only direct HTTPS video and image links are supported. Open websites in your browser.',
  '离线预览不提供网页视图。请点「外部打开」，或输入视频、图片直链。':'The offline preview has no web view. Open externally or enter a direct media link.',
  '网页全屏交互':'Interact with page','网页背景':'Web background','网页视频':'Web video','播放受限，请返回网页播放':'Playback blocked. Play on page.','网页与媒体':'Web & media','网页前进':'Forward','网页后退':'Back','网页静音':'Mute page','返回网页面板 · Esc':'Back to web panel · Esc',
  '输入网址或用 Google 搜索':'Search Google or enter a URL',
  '普通网页由独立的 WebView2 打开。仅在设为背景后，网页画面才会传入 Codex。':'WebView2 opens pages separately. Only setting a wallpaper sends frames to Codex.',
  '设为背景时自动铺满主视频。未识别到视频时显示整页，请留意隐私。':'The main video fills the wallpaper. If none is detected, the whole page is visible. Keep private information off screen.',
  '开启网页声音':'Unmute page','取消网页加载':'Cancel page load','取消加载':'Cancel',
  '已拦截弹窗或跨站跳转。设为背景时自动铺满主视频，未识别时显示整页。':'Pop-up or cross-site navigation blocked. Wallpaper shows the main video or, if none is detected, the full page.',
  '网页加载超时，请检查连接或更换地址。':'Page timed out. Check your connection or try a different address.',
  '已拦截跨站重定向。请直接输入目标网站的地址。':'Cross-site redirect blocked. Enter the destination address directly.',
  '正在打开网页…':'Opening page…','网页加载失败，请检查地址和网络。':'Page failed to load. Check the address and connection.',
  '未找到 WebView2 运行时，请安装后重试。':'Install the WebView2 Runtime to open pages.',
  '网页视图关闭失败，请检查启动器。':'Could not close the page. Check the launcher.',
  '网页视图启动或传输失败，请检查启动器与 WebView2 运行时。':'Could not display the page. Check the launcher and WebView2 Runtime.',
  '正在加载网络媒体，当前壁纸继续播放。':'Loading media. Your wallpaper will keep playing.',
  '无法加载该媒体。请检查直链、格式或站点限制，当前壁纸已保留。':'Cannot load media. Check the link, format or site restrictions. Your wallpaper is unchanged.',
  '网络媒体播放中断，已退出网络播放。':'Network media playback was interrupted.',
  'HTTPS 视频或图片直链':'Direct HTTPS video or image link','打开链接':'Open link','链接地址':'Link address',
  '正在读取本机媒体库…':'Reading library…','选择本地视频或图片，也可以把文件拖进这里。':'Choose local videos or images, or drag them here.',
  '未绑定':'Unassigned','封面不可用':'No cover','封面加载失败':'Preview failed','未选择壁纸':'No wallpaper selected',
  '添加本地媒体':'Import local media','关联本地文件':'Link files','播放上一项':'Previous','播放下一项':'Next','暂停视频':'Pause video',
  '继续视频':'Resume video','上一页':'Previous page','下一页':'Next page','加入播放队列':'Add to queue','查看实际背景':'Preview wallpaper'
};
function translation(s){
  if (Object.hasOwn(names,s)) return names[s];
  return s.replace(/^第 (\d+) 页$/,'Page $1').replace(/^播放列表 ·/,'Playlist ·').replace(/^队列\s*·/,'Queue ·').replace(/^书签 ·/,'Bookmarks ·').replace(/^最近访问 ·/,'History ·')
    .replace(/^(\d+) 项$/,'$1 items').replace(/^(\d+) 个播放列表$/,'$1 playlists')
    .replace(/^(\d+) 分钟$/,'$1 min').replace(/^(\d+) 小时$/,'$1 h').replace(/^(\d+) 秒$/,'$1 s')
    .replace(/^源文件缺失 (\d+) 项 · 已跳过 (\d+) 个不支持的项目$/,'Missing $1 · Skipped $2')
    .replace('极光炫影 ·','Aurora ·').replace(/^固定播放器 ·/,'Pin player ·').replace(/^透视观影 ·/,'Peek ·')
    .replace(/^上一项 ·/,'Previous ·').replace(/^下一项 ·/,'Next ·').replace(/^显示背景 ·/,'Wallpaper ·');
}
export function languages(roots,toggle,signal){
  const originals=new WeakMap();
  let en=false;
  function process(node){
    if(node.nodeType===3){
      if(node.parentElement?.closest('.ca-name,.ca-playing,.codex-aurora-track,.codex-aurora-hud b,optgroup,.ca-web-links button.codex-aurora-grow,.ca-missing span'))return;
      const previous=originals.get(node);
      const old=previous?.value===node.data ? previous.raw : node.data;
      const value=en?translation(old):old;
      if(node.data!==value){ originals.set(node,{raw:old,value});node.data=value; }
    }else if(node.nodeType===1){
      for(const attr of ['placeholder','title','aria-label','label']){
        const a=node.getAttributeNode(attr);
        if(!a || node.closest('.codex-aurora-track,.ca-apply'))continue;
        const prev=originals.get(a);
        const raw=prev?.value===a.value?prev.raw:a.value;
        const value=en?translation(raw):raw;
        if(a.value!==value){originals.set(a,{raw,value});a.value=value;}
      }
      for(const child of node.childNodes)process(child);
    }
  }
  const changes=new MutationObserver(records=>{
    for(const r of records)for(const n of r.addedNodes)process(n);
  });
  toggle.onclick=()=>{
    en=!en;
    changes.disconnect();
    toggle.textContent=en?'简体中文':'English';
    for(const root of roots){
      process(root);
      if(en)changes.observe(root,{subtree:true,childList:true});
    }
  };
  signal.addEventListener('abort',()=>changes.disconnect(),{once:true});
}
