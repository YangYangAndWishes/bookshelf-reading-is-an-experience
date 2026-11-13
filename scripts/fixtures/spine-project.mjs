export const PNG='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
export function project(){
  const common={name:'测试图层',x:160,y:600,w:100,h:200,rotation:12.5,opacity:0.8,visible:true,locked:false};
  return {format:'bookspine-doc',version:1,doc:{width:320,height:1200,background:{kind:'linear',color:'#123456',from:'#abcdef',to:'#123456',angle:90},layers:[
    ...['rect','ellipse','triangle'].map((kind,i)=>({...common,id:'shape'+i,kind,fill:i?'#ff0000':'none',stroke:'#fff',strokeWidth:2,radius:3})),
    {...common,id:'text',kind:'text',text:'书脊\n标题',fontFamily:'sans-serif',fontSize:24,fontWeight:700,color:'#fff',align:'center',lineHeight:1.15,letterSpacing:-2,vertical:true,stroke:'#000',strokeWidth:0},
    {...common,id:'image',kind:'image',src:PNG,fit:'cover',radius:2,clip:true}
  ]}};
}
