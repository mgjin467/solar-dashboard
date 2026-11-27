export function pageBatch(step=10,groupSize=1){return Math.max(groupSize,Math.floor(step/groupSize)*groupSize)}
export function pageWindow(total,limit,step=10){const shown=Math.min(total,limit),remaining=Math.max(0,total-shown);return{shown,remaining,next:Math.min(total,shown+step),more:Math.min(remaining,step),canCollapse:shown>step,showPager:total>step}}
