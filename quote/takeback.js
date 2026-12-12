import {assertRule,home,item} from '../survey/catalog.js';
import {quote} from './breakdown.js';

// 现场交出旧件的标准抵扣（分），按检测品类；与勘查登记的逐台抵扣不同。
export const takeback={
  fridge:{label:'冰箱',credit:9000},
  washer:{label:'洗衣机',credit:7000},
  dryer:{label:'干衣机',credit:5500},
  cooker:{label:'电灶',credit:5000},
};

function recorded(plan,room,category) {
  return plan.recycling.find(old=>{
    if(old.room!==room) return false;
    const row=plan.rows.find(line=>line.id===old.replacement);
    return row&&item(row.device).category===category;
  });
}

export function evaluate(order,input={}) {
  const plan=order.plan;
  const rooms=[...new Map(plan.rows.map(row=>[row.room,row.roomTitle]))]
    .map(([id,title])=>({id,title}));
  const categories=Object.entries(takeback).map(([id,row])=>({id,label:row.label}));
  const base={home:order.id,rooms,categories,decision:order.handover??null};
  if(!input.room||!input.category) return base;
  const place=home(order.id);
  assertRule(place.rooms.some(row=>row.id===input.room),'room','该住址没有所选交接地点',422);
  const rate=takeback[input.category];
  assertRule(rate,'category','无法登记该品类的旧件',422);
  const old=recorded(plan,input.room,input.category);
  if(!old) return {...base,redeemable:false,reason:'该地点没有登记回收的同品类旧件，不能兑现'};
  const row=plan.rows.find(line=>line.id===old.replacement);
  const actual={id:'onsite-'+input.room+'-'+input.category,title:'现场旧'+rate.label,credit:rate.credit};
  const entry={...actual,replacement:old.replacement,room:input.room};
  const recycling=[...plan.recycling.filter(line=>line.id!==old.id),entry];
  const next=quote({...plan,recycling});
  return {...base,redeemable:true,replacement:old.replacement,device:row.title,
    surveyed:{id:old.id,title:old.title,credit:old.credit},actual,
    handling:next.takeback.find(line=>line.id===actual.id).handling,
    difference:next.total-order.quote.total,current:order.quote.total,total:next.total};
}
