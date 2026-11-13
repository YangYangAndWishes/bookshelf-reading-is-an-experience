// Transport snapshots remain private to each host webContents. Public preload
// methods still return complete shelves; only IPC carries changed records.
export function createShelfPublisher(){
  const clients=new WeakMap();let revision=0;
  return (client,result,force=false)=>{
    if(!result||!Array.isArray(result.books)||!Array.isArray(result.layers))return result;
    const previous=clients.get(client),records=new Map(result.books.map(book=>[book.id,JSON.stringify(book)]));
    const order=result.books.map(book=>book.id),orderKey=JSON.stringify(order),metadata={};
    for(const key of ['folders','layers','scene','metrics'])metadata[key]=JSON.stringify(result[key]);
    const current={revision:++revision,records,orderKey,metadata};clients.set(client,current);
    if(force||!previous)return {...result,shelfWire:{revision:current.revision,full:true}};
    const {books,...rest}=result;
    for(const key of Object.keys(metadata))if(metadata[key]===previous.metadata[key])delete rest[key];
    return {...rest,shelfWire:{revision:current.revision,base:previous.revision,changed:books.filter(book=>records.get(book.id)!==previous.records.get(book.id)),removed:[...previous.records.keys()].filter(id=>!records.has(id)),...(orderKey!==previous.orderKey?{order}:{})}};
  };
}
