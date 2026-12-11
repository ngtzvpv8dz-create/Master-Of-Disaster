'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const model=require('../finance-payment-parts-v958.js');
const fixture=()=>({id:'order',merchant:'Amazon',bank_reference:'Amazon Bestellung test',transaction_date:'2026-12-10',currency:'EUR',transaction_type:'expense',booking_status:'not_visible',total_amount:54.49,finance_items:[{id:'a',item_name:'Bademantel',total_price:26.59,sort_order:1},{id:'b',item_name:'Handtücher',total_price:27.90,sort_order:2}],bank_payment_parts:[{id:'p1',amount_cents:2659,status:'pending',bank_reference:'bank1',allocations:[{item_id:'a',amount_cents:2659}]}]});
const context={window:{__modFinancePaymentPartsV958:model},document:{readyState:'loading',addEventListener(){}},Intl,Date,console,structuredClone};
vm.createContext(context);
vm.runInContext(read('finance-forecast-v900.js'),context);
const anchor='  const api={version:VERSION,activate,load,render,getState:()=>structuredClone(state)};';
const instrumented=read('finance-data-v553.js').replace(anchor,anchor+'\n  api.test={bookingTagHtml,transactionDetailHtml,recentHtml,bankMeta,expand:id=>expandedTransactions.add(id),setState:s=>state=s};');
assert.notEqual(instrumented,read('finance-data-v553.js'));
vm.runInContext(instrumented,context);
const ui=context.window.__modFinanceDataV555.test;
const forecast=context.window.__modFinanceForecastV900;
const num=x=>Number(x)||0,impact=r=>r.transaction_type==='expense'?-num(r.total_amount):r.transaction_type==='income'?num(r.total_amount):0;
function calc(row,current){
 const open=model.partition([row]);
 return forecast.calculate({currentBalance:current,...open,plannedExpenses:[],recurringTransactions:[]},{todayIso:()=>'2026-12-11',bookingImpact:impact,num});
}
test('visible partial debit is counted once; order and item amounts remain intact',()=>{
 const row=fixture(),before=JSON.stringify(row),m=model.summarize(row),p=model.partition([row]);
 assert.deepEqual(m,{structured:true,total:5449,booked:0,pending:2659,unseen:2790,unallocated:0});
 assert.equal(p.pendingTransactions[0].total_amount,26.59);
 assert.equal(p.notVisibleTransactions[0].total_amount,27.90);
 assert.equal(p.pendingTransactions[0].finance_items[0].item_name,'Bademantel');
 assert.equal(p.notVisibleTransactions[0].finance_items[0].item_name,'Handtücher');
 assert.equal(JSON.stringify(row),before);
 assert.equal(calc(row,977.84).afterAll,923.35);
});
test('settling each part lowers actual balance but not available balance twice',()=>{
 const row=fixture();
 row.bank_payment_parts[0].status='booked';
 row.bank_payment_parts[0].bank_booking_date='2026-12-12';
 assert.equal(calc(row,951.25).afterAll,923.35);
 assert.equal(model.partition([row]).pendingTransactions.length,0);
 row.bank_payment_parts.push({id:'p2',amount_cents:2790,status:'pending',bank_reference:'bank2',allocations:[{item_id:'b',amount_cents:2790}]});
 assert.equal(calc(row,951.25).afterAll,923.35);
 row.bank_payment_parts[1].status='booked';row.bank_payment_parts[1].bank_booking_date='2026-12-13';row.booking_status='booked';
 assert.equal(calc(row,923.35).afterAll,923.35);
 assert.equal(model.partition([row]).notVisibleTransactions.length,0);
});
test('multiple articles per bank movement and multiple movements per article',()=>{
 const row=fixture();
 row.bank_payment_parts=[{id:'x',amount_cents:3000,status:'booked',allocations:[{item_id:'a',amount_cents:2659},{item_id:'b',amount_cents:341}]},{id:'y',amount_cents:1000,status:'pending',allocations:[{item_id:'b',amount_cents:1000}]}];
 assert.deepEqual(model.itemStatus(row,row.finance_items[1]),{booked:341,pending:1000,unseen:1449,unknown:0});
 assert.equal(calc(row,947.84).afterAll,923.35);
});
test('unknown allocation is not guessed',()=>{
 const row=fixture();row.bank_payment_parts[0].allocations=[];
 const p=model.partition([row]);
 assert.match(p.pendingTransactions[0].finance_items[0].item_name,/zuordnung offen/i);
 assert.match(p.notVisibleTransactions[0].finance_items[0].item_name,/zuordnung noch offen/i);
 assert.equal(model.itemStatus(row,row.finance_items[0]).unknown,2659);
 assert.equal(calc(row,977.84).afterAll,923.35);
});
test('legacy bookings, deposits and discounts retain correct totals',()=>{
 const legacy=[{id:'a',booking_status:'pending',transaction_type:'expense',total_amount:'6.65'},{id:'b',booking_status:'not_visible',transaction_type:'expense',total_amount:29.98},{id:'c',booking_status:'booked',transaction_type:'expense',total_amount:100}];
 const p=model.partition(legacy);assert.equal(p.pendingTransactions[0],legacy[0]);assert.equal(p.notVisibleTransactions[0],legacy[1]);
 const row=fixture();row.total_amount=53.49;row.finance_items[1].discount_amount=2;row.finance_items[1].deposit_amount=1;
 assert.equal(model.itemStatus(row,row.finance_items[1]).unseen,2690);
});
test('500 orders remain independently counted and no parent purchase is duplicated in history',()=>{
 const rows=Array.from({length:500},(_,i)=>({...fixture(),id:String(i)}));
 const p=model.partition(rows);
 assert.equal(p.pendingTransactions.length,500);assert.equal(p.notVisibleTransactions.length,500);
 assert.equal(p.pendingTransactions.reduce((sum,r)=>sum+Math.round(r.total_amount*100),0),1329500);
 assert.equal(p.notVisibleTransactions.reduce((sum,r)=>sum+Math.round(r.total_amount*100),0),1395000);
});
test('booking detail shows per-item status and actual bank evidence',()=>{
 const row=fixture();ui.expand(row.id);ui.setState({periodTransactions:[row]});
 const detail=ui.transactionDetailHtml(row);
 assert.match(detail,/Bademantel/);assert.match(detail,/Vorgemerkt 26,59/);
 assert.match(detail,/Handtücher/);assert.match(detail,/Noch nicht sichtbar 27,90/);
 assert.match(detail,/bank1/);assert.match(ui.bookingTagHtml(row),/26,59/);
 assert.match(ui.bookingTagHtml(row),/27,90/);
 assert.equal((ui.recentHtml().match(/data-finance-transaction-toggle=/g)||[]).length,1);
});
test('forecast renders even a single allocated item in each payment group',()=>{
 const row=fixture();const p=model.partition([row]);
 const html=forecast.render({loaded:true,currentBalance:977.84,...p,plannedExpenses:[],recurringTransactions:[]},{todayIso:()=>'2026-12-11',bookingImpact:impact,num,fmtMoney:x=>Number(x).toFixed(2),fmtImpact:x=>Number(x).toFixed(2),fmtDate:x=>x||'',esc:x=>String(x),panelSectionHtml:(a,b,c,d,render)=>render()});
 assert.match(html,/Bademantel/);assert.match(html,/Handtücher/);assert.match(html,/923\.35/);
});
