'use strict';
(async()=>{
  let entry=location.hash.slice(1);
  if(!entry)try{entry=JSON.parse(sessionStorage.getItem('obe27Checkout'))?.invite||'';}catch{}
  const [invite,automatic='']=entry.split('.');
  const gate=$('#gate'),form=$('#registration'),review=$('#review'),error=$('#error'),edit=$('#edit'),next=$('#next');
  const initial=location.origin+location.pathname;
  const post=(action,args={})=>api({invite,action,...args});
  const storage='obe27Checkout';
  const showError=e=>{
    error.textContent=e.message||String(e);
    if(error.textContent.includes('join the waitlist'))$('#waitlist').hidden=false;
    error.focus();
  };
  let packet,session,buttons,sdk,busy=false;
  try{
    if(!/^[a-f0-9]{48}$/.test(invite))throw Error('Open the full invitation link from Open Bible East.');
    catalog=await post('open',{code:automatic});
  }catch(e){gate.textContent=e.message;return;}
  const {rates,tracks}=catalog;
  gate.hidden=true;$('#app').hidden=false;document.title='Exponential 2027 | Open Bible East';
  $('#rates').innerHTML=[[rates.admission,'Conference ticket'],[rates.shared,'Shared room per adult'],[rates.king,'King room for two']].map(([n,s])=>'<div><b>'+dollars(n)+'</b>'+s+'</div>').join('');
  if(catalog.ticketIncluded)$('#welcome').textContent='Your Open Bible East invitation covers the $159 conference ticket for each attendee. Select lodging and any optional pre-conference sessions below.';
  $('#code').value=automatic;
  if(automatic)$('#invitation summary').textContent='Invitation linked · Review details';
  const editor=mount($('#fields'));
  function storeSession(s){
    session=s;
    try{if(s)sessionStorage.setItem(storage,JSON.stringify({...s,invite}));else sessionStorage.removeItem(storage);}catch{}
  }
  function done(data){
    storeSession(null);error.textContent='';$('#start').hidden=review.hidden=true;
    const end=$('#done');end.hidden=false;
    end.innerHTML='<h2>'+(data.stage==='Waitlisted'?'You’re on the waitlist':'You’re registered with Open Bible East')+'</h2><strong>Reference '+esc(data.ref)+'</strong><p>'+
      (data.stage==='Waitlisted'?'No payment was taken. We’ll contact you if space opens up.':(data.paid?'Payment received · '+dollars(data.paid):'No payment is due.')+' We’ll follow up with your conference ticket details.')+
      '</p><p>'+(data.receipt?'We sent a confirmation to the first attendee.':'Please save your reference. We couldn’t confirm email delivery.')+'</p>';
    end.focus();
  }
  function line(label,cost,credit=false){return '<div class="fee'+(credit?' credit':'')+'"><span>'+esc(label)+'</span><b>'+(credit?'−':'')+dollars(cost)+'</b></div>';}
  function receipt(f,quote){
    $('#summary').innerHTML=f.people.map((p,i)=>{
      const l=quote.lines[i];
      return '<div class="line"><strong>'+esc(p.name)+'</strong><br><small>'+esc(p.email)+' · Airport ride — '+esc(p.ride)+'</small>'+
        line('Conference ticket',l.admission)+line(p.lodging+(p.lodging==='King room'?' · one of two guests':''),l.room)+
        (l.pre?line('Pre-conference · '+tracks.find(t=>t[0]===p.pre)[1],l.pre):'')+
        (l.credit?line('Open Bible East credit',l.credit,true):'')+'</div>';
    }).join('')+(f.children?line('Children staying at the house × '+f.children,0):'');
    $('#total').innerHTML='<span>Total due</span><strong>'+dollars(quote.total)+'</strong>';
  }
  function getSdk(){
    if(!sdk)sdk=new Promise((resolve,reject)=>{
      // Only load the payment provider after removing private fragments from the URL.
      history.replaceState(null,'',initial);
      const s=document.createElement('script');
      s.src='https://www.paypal.com/sdk/js?'+new URLSearchParams({'client-id':catalog.client,currency:'USD',intent:'capture',components:'buttons','disable-funding':'paylater,venmo'});
      s.onload=()=>resolve(window.paypal);
      s.onerror=()=>{sdk=null;reject(Error('PayPal could not load. Check your connection and try again.'));};
      document.head.appendChild(s);
    });
    return sdk;
  }
  async function finish(action){
    if(busy)return;
    busy=edit.disabled=true;error.textContent='';
    for(const id of ['finish','verify','waitlist'])$('#'+id).disabled=true;
    try{
      if(action==='capture'||action==='status'){
        $('#paypal').hidden=true;$('#paynote').textContent='Checking payment…';
        const {id,order,key}=session;
        done(await post(action,{id,order,key}));
      }else done(await post(action,packet));
    }catch(e){
      if(session){
        $('#verify').hidden=false;$('#paynote').textContent='Payment reference '+session.id.slice(0,8).toUpperCase()+'. Please do not pay again.';
      }else edit.disabled=false;
      showError(e);
    }finally{
      for(const id of ['finish','verify','waitlist'])$('#'+id).disabled=false;
      busy=false;
    }
  }
  async function release(){
    if(session&&!session.approved){
      const {id,order,key}=session;
      try{await post('release',{id,order,key});}catch(e){showError(e);return;}
      storeSession(null);
    }
    if(!session)edit.disabled=false;
  }
  async function renderPayment(){
    const note=$('#paynote'),box=$('#paypal');
    box.replaceChildren();box.hidden=false;
    $('#finish').hidden=true;$('#waitlist').hidden=true;
    if(!packet.total){
      note.textContent='Your invitation covers the full amount. Finish below to reserve your place.';
      $('#finish').hidden=false;return;
    }
    if(!catalog.client){note.textContent='Online payment is not open yet. Your total is shown for review. No space has been reserved.';return;}
    note.textContent=catalog.sandbox?'Test checkout only. No real payments.':'Pay securely below. OBE will coordinate your ticket and any workshop requests.';
    const pay=await getSdk();
    buttons=pay.Buttons({
      style:{layout:'vertical',shape:'rect',label:'pay'},
      createOrder:async()=>{
        if(session) return session.order;
        edit.disabled=true;error.textContent='';
        try{
          const created=await post('begin',packet);
          if(!created.order)throw Error('Unable to start checkout.');
          storeSession(created);return created.order;
        }catch(e){edit.disabled=false;showError(e);throw e;}
      },
      onApprove:async data=>{
        if(!session||session.order!==data.orderID)throw Error('Order mismatch');
        storeSession({...session,approved:true});
        await finish('capture');
      },
      onCancel:async()=>{await release();if(!session)note.textContent='Payment cancelled. You can edit your registration or try again.';},
      onError:async()=>{if(!error.textContent)showError(Error('Checkout was interrupted. Check your payment status before retrying.'));await release();}
    });
    await buttons.render(box);
  }
  edit.onclick=async()=>{
    if(busy||session)return;
    if(buttons)try{await buttons.close();}catch{}
    buttons=null;
    $('#start').hidden=false;review.hidden=true;error.textContent='';$('#fields').scrollIntoView();
  };
  form.onsubmit=async e=>{
    e.preventDefault();if(busy)return;
    busy=next.disabled=true;error.textContent='';
    try{
      packet={form:editor.read(),code:$('#code').value.trim()};
      const quote=await post('quote',packet);packet.total=quote.total;
      $('#start').hidden=true;review.hidden=false;receipt(packet.form,quote);
      $('h2',review).focus();review.scrollIntoView();
      await renderPayment();
    }catch(e){if(packet?.code)$('#invitation').open=true;showError(e);}
    finally{busy=next.disabled=false;}
  };
  $('#finish').onclick=()=>finish('begin');
  $('#waitlist').onclick=()=>finish('waitlist');
  $('#verify').onclick=()=>finish('status');
  let previous;
  try{previous=JSON.parse(sessionStorage.getItem(storage));}catch{}
  if(previous?.invite===invite){
    session=previous;
    if(previous.approved){
      $('#start').hidden=true;review.hidden=false;await finish('status');
    }else await release();
  }
})();
