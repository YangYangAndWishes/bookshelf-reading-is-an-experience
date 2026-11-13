// Explicit task dispatch; renderer IPC never exposes a module/function runner.
export async function executeParseTask(task) {
  if(!task||typeof task!=='object')throw Error('解析任务无效');
  if(task.kind==='book') {
    const services={pdf:['pdf.mjs','getPdfInfo'],epub:['epub.mjs','getEpubData'],txt:['txt.mjs','getTxtData'],mobi:['mobi.mjs','getMobiData'],md:['md.mjs','getMdData']};
    const entry=services[task.type];if(!entry||typeof task.file!=='string')throw Error('不支持的解析任务');
    // Markdown text parser is the identical upstream implementation with the
    // host's cover boundary fix. Both entry points must use that boundary.
    const base=task.reader&&task.type!=='md'?'../modules/bookshelf/src/services/':'./services/';
    const implementation=await import(new URL(base+entry[0],import.meta.url));
    const data=await implementation[entry[1]](task.file,{summary:task.mode==='summary'});
    if(task.mode==='summary')return {title:data.title,author:data.author,publisher:data.publisher,pageCount:data.pageCount,coverDataUrl:data.coverDataUrl||null};
    return data;
  }
  if(task.kind==='markdown-cover') {
    const {readMarkdownCover}=await import('./services/markdown-cover.mjs');
    return readMarkdownCover(task.file);
  }
  if(task.kind==='theme-image') {
    const {normalizeThemeImage}=await import('./image-normalizer.mjs');
    return normalizeThemeImage(task.data,task.category);
  }
  if(task.kind==='theme-archive') {
    const {readThemeArchive}=await import('./theme-archive.mjs');
    return readThemeArchive(task.bytes);
  }
  throw Error('不支持的解析任务');
}
