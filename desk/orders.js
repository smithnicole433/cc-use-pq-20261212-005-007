import {DatabaseSync} from 'node:sqlite';
import {assertRule,details,homes,listing} from '../survey/catalog.js';
import {inspection} from '../survey/inspection.js';
import {quote,serviceSteps} from '../quote/breakdown.js';
import {evaluate} from '../quote/takeback.js';
import {action,crewLoad,days,schedule,sequence} from '../installation/calendar.js';
import {choices} from '../survey/choice.js';
import {dailyBrief,progress,visitText} from '../installation/progress.js';
import {certificate,printable} from './proof.js';

const decode=row=>JSON.parse(row.value);
function canonical(value) {
  if(Array.isArray(value)) return value.map(canonical);
  if(!value||typeof value!=='object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])]));
}
function blank(id) {
  return {id,revision:0,state:'draft',plan:null,quote:null,visits:null,history:[],certificate:null,handover:null};
}

export function desk(path,clock=()=>new Date()) {
  const db=new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=2000;
    CREATE TABLE IF NOT EXISTS orders (home TEXT PRIMARY KEY,value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS receipts (id TEXT PRIMARY KEY,signature TEXT NOT NULL,value TEXT NOT NULL);
  `);
  const initialize=db.prepare('INSERT OR IGNORE INTO orders VALUES (?,?)');
  for(const home of homes) initialize.run(home.id,JSON.stringify(blank(home.id)));
  const read=db.prepare('SELECT value FROM orders WHERE home=?');
  const list=db.prepare('SELECT value FROM orders ORDER BY rowid');
  const update=db.prepare('UPDATE orders SET value=? WHERE home=?');
  const receipt=db.prepare('SELECT signature,value FROM receipts WHERE id=?');
  const save=db.prepare('INSERT INTO receipts VALUES (?,?,?)');
  const all=()=>list.all().map(decode);

  function lookup(id) {
    const current=read.get(id);
    assertRule(current,'home','找不到该住址',404);
    return decode(current);
  }

  function survey(id) {
    const current=lookup(id);
    return {home:details(id),revision:current.revision,state:current.state,plan:current.plan};
  }
  function pricing(id) {
    const row=lookup(id);
    assertRule(row.plan,'unplanned','请先保存勘查结果');
    return {revision:row.revision,state:row.state,estimate:row.quote??quote(row.plan),quoted:Boolean(row.quote)};
  }
  function roster(id) {
    const row=lookup(id);
    assertRule(row.quote,'unquoted','先确认报价才能安排上门');
    const choices=days.map(day=>{
      const result=sequence(id,serviceSteps(row.plan),day,all(),id);
      return {day,ready:result.ready,missing:result.missing??null};
    });
    return {state:row.state,revision:row.revision,visits:row.visits,choices};
  }
  function proof(id) {
    const row=lookup(id);
    assertRule(row.certificate,'no_certificate','尚未办结全部上门任务',404);
    return row.certificate;
  }
  function handover(id,input) {
    const row=lookup(id);
    assertRule(row.quote,'unquoted','先确认报价才能核对旧件');
    return evaluate(row,input);
  }

  function transition(current,operation,input,at) {
    const id=current.id;
    if(operation==='survey') {
      assertRule(['draft','surveyed','quoted','cancelled'].includes(current.state),
        'locked','已有有效上门承诺，需先取消后才能改勘查');
      return {...current,state:'surveyed',plan:inspection(id,input.items,input.recycling),
        quote:null,visits:null,certificate:null,handover:null};
    }
    if(operation==='quote') {
      assertRule(current.state==='surveyed','quote_state','仅可确认当前勘查版报价');
      return {...current,state:'quoted',quote:quote(current.plan)};
    }
    if(operation==='schedule'||operation==='move') {
      const expected=operation==='schedule'?'quoted':'scheduled';
      assertRule(current.state===expected,'schedule_state','当前工单状态不能安排或改期');
      const visits=schedule(id,serviceSteps(current.plan),input.day,all(),id);
      return {...current,state:'scheduled',visits};
    }
    if(operation==='cancel') {
      assertRule(current.state==='scheduled','cancel_state','已开始作业，不能取消整个上门计划');
      return {...current,state:'cancelled',visits:null};
    }
    if(operation==='handover') {
      assertRule(current.state==='scheduled'||current.state==='servicing',
        'handover_state','回收队到场后才能核对旧件');
      assertRule(!current.handover,'handover_done','现场旧件已有核对记录，不能重记补差或签收');
      const result=evaluate(current,{room:input.room,category:input.category});
      assertRule(result.redeemable,'redeem','该旧件不在登记回收范围，不能兑现',422);
      const step=current.visits.steps.find(row=>row.id===result.replacement+'-remove');
      assertRule(step&&!step.completed,'collected','该旧件已回收离场，不能再核对');
      const decision={room:input.room,category:input.category,title:result.actual.title,
        credit:result.actual.credit,difference:result.difference,accept:Boolean(input.accept)};
      if(!input.accept) return {...current,handover:decision};
      const entry={...result.actual,replacement:result.replacement,room:input.room};
      const plan={...current.plan,
        recycling:[...current.plan.recycling.filter(row=>row.id!==result.surveyed.id),entry]};
      const steps=current.visits.steps.map(row=>
        row.id===step.id?{...row,verb:'回收 '+result.actual.title}:row);
      return {...current,plan,quote:quote(plan),visits:{...current.visits,steps},handover:decision};
    }
    assertRule(operation==='visit','action','未知办理动作',404);
    return action(current,input.id,at);
  }

  function operate(id,operation,key,input) {
    assertRule(typeof key==='string'&&/^[\w-]{8,80}$/.test(key),'key','操作号格式不正确',400);
    const signature=JSON.stringify(canonical({id,operation,input}));
    db.exec('BEGIN IMMEDIATE');
    try {
      const saved=receipt.get(key);
      if(saved) {
        assertRule(saved.signature===signature,'different_request','操作号已用于其他办理');
        db.exec('COMMIT');
        return {...decode(saved),reused:true};
      }
      const current=lookup(id);
      assertRule(input.revision===current.revision,'stale','请重新读取当前工作版',409,{revision:current.revision});
      const at=clock().toISOString();
      const next=transition(current,operation,input,at);
      const revision=current.revision+1;
      next.revision=revision;
      const event={operation,at,revision,state:next.state,day:next.visits?.day??null,
        previousDay:current.visits?.day??null,task:input.id??null};
      if(operation==='handover') Object.assign(event,{task:next.handover.title,
        accept:next.handover.accept,difference:next.handover.difference});
      next.history=[...current.history,event];
      if(next.state==='completed') next.certificate=certificate(next,at);
      update.run(JSON.stringify(next),id);
      const result={id,state:next.state,revision};
      save.run(key,signature,JSON.stringify(result));
      db.exec('COMMIT');
      return {...result,reused:false};
    } catch(error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  return {
    rooms:()=>listing(),
    survey,pricing,roster,operate,proof,handover,
    preview:(id,input)=>inspection(id,input.items,input.recycling),
    variants:(id,input)=>choices(inspection(id,input.items,input.recycling)),
    progress:id=>progress(lookup(id)),
    progressText:id=>visitText(progress(lookup(id))),
    history:id=>lookup(id).history,
    workload:day=>crewLoad(all(),day),
    workloadBrief:day=>dailyBrief(crewLoad(all(),day),day),
    printable:id=>printable(proof(id)),
    close:()=>db.close(),
  };
}
