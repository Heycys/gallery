import * as api from './api';
import { outlineSaved, refreshWorkspaceAfresh } from './store';

/**
 * 侧栏的目录在工作台之外变了（别的标签页拖动栏、添加或移除文件夹、自定义页、回收区、扩展），
 * 工作台不用重新载入就跟上：服务器的事件流说 workspace（api.onWorkspaceChange），就重新读一次（GET outline）。
 * 一阵通知只读一次（100ms 内的合在一起），工作台自己改的目录写完了再读（outlineSaved），正在读的那次读完再读一次
 * （它可能是变之前开始的）。文件夹里的变化由文件夹自己的事件跟上（state/folders.ts）。
 */
export function followWorkspace(): () => void {
  let timer = 0;
  let running = false;
  let again = false;
  const run = async () => {
    if (running) { again = true; return; }
    running = true;
    try {
      do {
        again = false;
        await outlineSaved();
        await refreshWorkspaceAfresh();
      } while (again);
    } finally {
      running = false;
    }
  };
  const unheard = api.onWorkspaceChange(() => {
    clearTimeout(timer);
    timer = window.setTimeout(() => void run(), 100);
  });
  return () => { clearTimeout(timer); unheard(); };
}
