export const VOLUME_FRAME = 3;
export const VOLUME_GAP = 2;

export function volumePageRanges(totalPages,startPages) {
  const total=Number(totalPages);
  if(!Number.isSafeInteger(total)||total<1||!Array.isArray(startPages)||!startPages.length||startPages[0]!==1||
    startPages.some((page,i)=>!Number.isSafeInteger(page)||page<1||page>total||(i>0&&page<=startPages[i-1])))throw new Error('请按正确格式输入');
  return startPages.map((start,i)=>{const end=i+1<startPages.length?startPages[i+1]-1:total;return {start,end,pages:end-start+1};});
}

export function defaultVolumeStarts(totalPages,count,weights=[]) {
  const total=Number(totalPages);
  if(!Number.isSafeInteger(total)||total<count||!Number.isSafeInteger(count)||count<1)return null;
  const values=Array.from({length:count},(_,i)=>Number(weights[i])>0&&Number.isFinite(Number(weights[i]))?Number(weights[i]):1);
  const sum=values.reduce((s,n)=>s+n,0),starts=[1];let cumulative=0;
  for(let i=1;i<count;i++){
    cumulative+=values[i-1];
    starts.push(Math.max(starts[i-1]+1,Math.min(total-count+i+1,volumePageAtFraction(cumulative/sum,total))));
  }
  return starts;
}

// The fixed first page is outside the input; users enter the remaining starts.
export function parseVolumeStarts(text,totalPages,count) {
  if(typeof text!=='string'||(count===1?text!=='':!/^\d+(?:[,，]\d+)*$/.test(text)))throw new Error('请按正确格式输入');
  const rest=text===''?[]:text.split(/[,，]/).map(Number).sort((a,b)=>a-b);
  if(rest.length!==count-1)throw new Error('请按正确格式输入');
  const starts=[1,...rest];volumePageRanges(totalPages,starts);return starts;
}

export function volumePageAtFraction(fraction,totalPages) {
  const total=Math.max(1,Math.round(Number(totalPages)||1));
  return Math.max(1,Math.min(total,Math.round(fraction*total)+1));
}

export function volumeEntryFraction(volumes,index,totalPages) {
  const starts=volumes?.startPages??defaultVolumeStarts(totalPages,volumes?.items?.length||0,(volumes?.items||[]).map(item=>item.w));
  if(!starts||index<0||index>=starts.length)return null;
  volumePageRanges(totalPages,starts);
  return (starts[index]-1)/totalPages;
}

export function maxVolumeCount(width) {
  return Math.max(1, Math.floor((Math.max(0, Number(width) || 0) - 2 * VOLUME_FRAME + VOLUME_GAP) / (VOLUME_FRAME + VOLUME_GAP)));
}

// Bound proportional widths by the sleeve edge. Saturated small volumes take
// their minimum first; the remaining width retains the other volumes' ratios.
export function volumeLayout(width, weights) {
  const total = Math.max(1, Number(width) || 1);
  const values = (weights.length ? weights : [1]).map(w => Number.isFinite(Number(w)) && Number(w) > 0 ? Number(w) : 1);
  const count = values.length;
  // Old saved books may already contain too many volumes. Keep their data and
  // scale the old sleeve together, until the user changes width/count explicitly.
  const legacyScale = Math.min(1, total / (2 * VOLUME_FRAME + count * VOLUME_FRAME + (count - 1) * VOLUME_GAP));
  const frame = VOLUME_FRAME * legacyScale, gap = VOLUME_GAP * legacyScale;
  const widths = Array(count).fill(0);
  let left = total - 2 * frame - (count - 1) * gap;
  let remaining = values.map((_, i) => i);
  while (remaining.length) {
    const sum = remaining.reduce((s, i) => s + values[i], 0);
    const small = remaining.filter(i => left * values[i] / sum < frame);
    if (!small.length) {
      remaining.forEach(i => { widths[i] = left * values[i] / sum; });
      break;
    }
    for (const i of small) { widths[i] = frame; left -= frame; }
    remaining = remaining.filter(i => !small.includes(i));
  }
  return { frame, gap, widths };
}

export function validateVolumeCount(raw, width) {
  if (!raw?.enabled) return;
  const count = Math.max(1, Math.round(Number(raw.count) || raw.items?.length || 1));
  const max = maxVolumeCount(width);
  if (count > max) throw new Error(`当前书脊宽度最多容纳 ${max} 卷；请减少卷数或增加书脊宽度。每卷至少与一侧函套边等宽。`);
}
