/* V958: integer-cent model for payment evidence, without duplicating purchases. */
(function(root){
  'use strict';
  const cents=value=>Math.round(Number(value||0)*100);
  const parts=row=>Array.isArray(row?.bank_payment_parts)?row.bank_payment_parts:[];
  const net=item=>cents(item.total_price)-cents(item.discount_amount)+cents(item.deposit_amount)-cents(item.deposit_return_amount);
  function summarize(row){
    const total=cents(row?.total_amount), all=parts(row);
    if(!all.length)return {structured:false,total,booked:row.booking_status==='booked'?total:0,pending:row.booking_status==='pending'?total:0,unseen:row.booking_status==='not_visible'?total:0,unallocated:0};
    let booked=0,pending=0,unallocated=0;
    all.forEach(p=>{
      if(p.status==='booked')booked+=p.amount_cents;else pending+=p.amount_cents;
      unallocated+=p.amount_cents-(p.allocations||[]).reduce((s,a)=>s+a.amount_cents,0);
    });
    return {structured:true,total,booked,pending,unseen:total-booked-pending,unallocated};
  }
  function itemStatus(row,item){
    const m=summarize(row);
    if(!m.structured)return null;
    let booked=0,pending=0;
    parts(row).forEach(p=>(p.allocations||[]).filter(a=>a.item_id===item.id).forEach(a=>{
      if(p.status==='booked')booked+=a.amount_cents;else pending+=a.amount_cents;
    }));
    const remaining=Math.max(0,net(item)-booked-pending);
    const resolved=m.unallocated===0&&(row.finance_items||[]).reduce((sum,i)=>sum+net(i),0)===m.total;
    return {booked,pending,unseen:resolved?remaining:0,unknown:resolved?0:remaining};
  }
  function visiblePieces(row,status){
    const items=new Map((row.finance_items||[]).map(i=>[i.id,i]));
    const out=[];
    parts(row).filter(p=>p.status===status).forEach(p=>{
      let allocated=0;
      (p.allocations||[]).forEach(a=>{
        allocated+=a.amount_cents;
        out.push({item_name:items.get(a.item_id)?.item_name||'Artikelzuordnung prüfen',total_price:a.amount_cents/100,sort_order:out.length});
      });
      if(p.amount_cents>allocated)out.push({item_name:'Teilzahlung · Artikelzuordnung offen',total_price:(p.amount_cents-allocated)/100,sort_order:out.length});
    });
    return out;
  }
  function unseenPieces(row,m){
    if(m.unallocated>0)return [{item_name:'Offener Rest · Artikelzuordnung noch offen',total_price:m.unseen/100,sort_order:0}];
    const out=(row.finance_items||[]).map(i=>({item_name:i.item_name,total_price:itemStatus(row,i).unseen/100,sort_order:i.sort_order||0})).filter(i=>i.total_price>0);
    if(out.reduce((s,i)=>s+cents(i.total_price),0)!==m.unseen)
      return [{item_name:'Offener Rest · Artikelzuordnung noch offen',total_price:m.unseen/100,sort_order:0}];
    return out;
  }
  function partition(rows){
    const pendingTransactions=[],notVisibleTransactions=[];
    for(const row of rows||[]){
      const m=summarize(row);
      if(!m.structured){
        if(row.booking_status==='pending')pendingTransactions.push(row);
        if(row.booking_status==='not_visible')notVisibleTransactions.push(row);
        continue;
      }
      if(m.pending>0)pendingTransactions.push({...row,total_amount:m.pending/100,booking_status:'pending',finance_items:visiblePieces(row,'pending'),partial_projection:true});
      if(m.unseen>0)notVisibleTransactions.push({...row,total_amount:m.unseen/100,booking_status:'not_visible',finance_items:unseenPieces(row,m),partial_projection:true});
    }
    return {pendingTransactions,notVisibleTransactions};
  }
  const api={parts,summarize,itemStatus,partition};
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.__modFinancePaymentPartsV958=api;
})(typeof window==='object'?window:null);
