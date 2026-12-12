import {bar,button,card,field,h,money,p,select} from './dom.js';

export async function renderHandover(host,id,nav,revision) {
  const ask=(input,scope)=>nav.preview('handover',input,scope);
  const options=await ask({},nav.signal);
  if(nav.signal.aborted) return;
  const room=select('handover-room',options.rooms.map(row=>({id:row.id,title:row.title})));
  const kind=select('handover-category',options.categories.map(row=>({id:row.id,title:row.label})));
  const result=card();
  let checking=0;
  function show(data) {
    if(data.decision) {
      const record=data.decision;
      result.replaceChildren(card(h(4,'已记录现场核对',{'data-decision':record.accept?'accepted':'declined'}),
        p(record.title+' · '+(record.accept?'采用实物 · 补差（分） '+record.difference:'拒绝补差 · 出车未收'))));
      return;
    }
    if(!data.redeemable) {
      result.replaceChildren(card(h(4,'旧件不能兑现',{'data-redeemable':'false'}),p(data.reason)));
      return;
    }
    result.replaceChildren(card(
      h(4,'差额确认',{'data-difference':data.difference}),
      p('实物 '+data.actual.title+' · 当前抵扣 '+money(data.actual.credit)),
      p('登记 '+data.surveyed.title+' · 原抵扣 '+money(data.surveyed.credit)),
      p('换装设备 '+data.device+' · 回收搬运 '+money(data.handling)),
      p('补差 '+money(data.difference)+' · 应付 '+money(data.total),{class:'error'}),
      bar(button('住户接受补差',()=>decide(true),{'data-handover-accept':true}),
        button('住户拒绝',()=>decide(false),{'data-handover-decline':true,class:'quiet'})),
    ));
  }
  async function check() {
    const mine=++checking;
    result.textContent='正在核对实物…';
    try {
      const data=await ask({room:room.value,category:kind.value},nav.signal);
      if(mine===checking&&!nav.signal.aborted) show(data);
    } catch(error) {
      if(mine===checking&&!nav.signal.aborted) result.textContent=error.message;
    }
  }
  function decide(accept) {
    return nav.submit('handover',{room:room.value,category:kind.value,accept,revision});
  }
  room.addEventListener('change',check);
  kind.addEventListener('change',check);
  host.replaceChildren(h(3,'现场实物核对',{'data-handover':id}),
    card(field('交接地点',room),field('检测品类',kind)),result);
  if(options.decision) show(options);
  else await check();
}
