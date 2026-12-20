'use strict';
(async()=>{
  const storage='obe27Checkout';
  let previous;
  try{previous=JSON.parse(sessionStorage.getItem(storage));}catch{}
  const params=new URLSearchParams(location.search),returned=params.get('paypal');
  let savedInvite='';
  try{savedInvite=sessionStorage.getItem('obe27Invite')||'';}catch{}
  const rawEntry=location.hash.slice(1)||previous?.entry||previous?.invite||savedInvite;
  // Old invitation links may include a code. Never import it into checkout.
  const invite=rawEntry.split('.')[0],entry=invite;
  if(location.hash&&rawEntry!==invite&&/^(?:[a-f0-9]{24}|[a-f0-9]{48})$/.test(invite))history.replaceState(null,'',location.pathname+location.search+'#'+invite);
  const gate=$('#gate'),form=$('#registration'),review=$('#review'),error=$('#error'),formError=$('#form-error'),edit=$('#edit'),next=$('#next'),pay=$('#pay'),validation=$('#validation');
  const initial=location.origin+location.pathname;
  const overview=$('#overview'),formHero=$('#form-hero'),start=$('#start');
  function showTrip(move=false){
    overview.hidden=false;formHero.hidden=start.hidden=review.hidden=true;
    if(move){$('#trip-title').focus({preventScroll:true});window.scrollTo(0,0);}
  }
  function showForm(move=false){
    overview.hidden=true;formHero.hidden=false;start.hidden=false;
    if(move){$('#registration-title').focus({preventScroll:true});window.scrollTo(0,0);}
  }
  for(const button of all('[data-start-registration]'))button.onclick=()=>showForm(true);
  $('#trip-back').onclick=()=>showTrip(true);
  const post=(action,args={})=>api({invite,action,...args});
  const codeForm=$('#codeForm'),codeInput=$('#code'),codeStatus=$('#codeStatus'),applyCode=$('#applyCode'),removeCode=$('#removeCode');
  let packet,session,editor,busy=false,validationActive=false;
  let sdkPromise,methodsPromise,cardSession,activeAttempt,applePromise,appleSession,appleConfig;
  const paymentIds=['pay','finish','waitlist','apple-pay-button'];
  function syncPaymentControls(){
    const disabled=busy||!!session||pendingCode();
    for(const id of paymentIds){
      const button=$('#'+id);button.disabled=disabled;
      if(disabled){button.setAttribute('aria-disabled','true');}
      else button.removeAttribute('aria-disabled');
    }
    for(const id of ['billing-postal','billing-country'])$('#'+id).disabled=busy||!!session;
    $('#card-payment').setAttribute('aria-busy',String(busy||!!session));
  }
  const codeDraft=()=>codeInput.value.trim();
  const pendingCode=()=>!!packet&&codeDraft()!==packet.code;
  function lockCode(locked){
    codeInput.disabled=applyCode.disabled=removeCode.disabled=locked;
  }
  function syncCodeState(message='',invalid=false){
    const pending=pendingCode();
    codeStatus.textContent=message||(pending?'Apply your code or clear it before continuing.':packet?.code?'Code applied.':'');
    codeStatus.classList.toggle('field-error',invalid);
    if(invalid)codeInput.setAttribute('aria-invalid','true');else codeInput.removeAttribute('aria-invalid');
    removeCode.hidden=!codeDraft()&&!packet?.code;
    syncPaymentControls();
  }
  codeInput.addEventListener('input',()=>syncCodeState());
  async function updateCode(){
    if(busy||session||!packet)return;
    const code=codeDraft();
    busy=true;lockCode(true);clearErrors();edit.disabled=true;
    syncCodeState('Checking code…');
    try{
      const quote=await post('quote',{form:packet.form,code});
      packet={form:packet.form,code,total:quote.total,waitlist:quote.waitlist};codeInput.value=code;
      receipt(packet.form,quote);renderPayment();
      syncCodeState(code?'Code applied.':'Code removed.');
    }catch(e){
      syncCodeState(e.message||'Unable to apply this code. Check it and try again.',true);
    }finally{
      busy=false;edit.disabled=false;lockCode(false);
      syncPaymentControls();
    }
  }
  codeForm.onsubmit=e=>{e.preventDefault();updateCode();};
  removeCode.onclick=()=>{if(!busy&&!session){codeInput.value='';updateCode();}};

  function clearErrors(){
    for(const box of [error,formError]){box.hidden=true;box.textContent='';}
  }
  function showError(e){
    const box=review.hidden?formError:error;
    box.textContent=e.message||String(e);box.hidden=false;
    if(box.textContent.includes('join the waitlist'))$('#waitlist').hidden=false;
    box.focus();
  }
  function storeSession(s){
    session=s;
    try{
      if(s)sessionStorage.setItem(storage,JSON.stringify({...s,invite,entry}));
      else sessionStorage.removeItem(storage);
      return true;
    }catch{return false;}
  }
  function done(data){
    storeSession(null);try{sessionStorage.removeItem('obe27Invite');}catch{}clearErrors();$('#start').hidden=review.hidden=true;
    const end=$('#done');end.hidden=false;
    end.innerHTML='<h2>'+(data.stage==='Waitlisted'?'You’re on the waitlist':'You’re registered with Open Bible East')+'</h2><p>'+
      (data.stage==='Waitlisted'?'No payment was taken. We’ll contact you if space opens up.':(data.paid?'Payment received · '+dollars(data.paid):'No payment is due.')+' We’ll follow up with your conference ticket details.')+
      '</p><p>'+(data.receipt?'We sent a confirmation to the first attendee.':'We couldn’t confirm email delivery. Please contact George if you need assistance.')+'</p>';
    end.focus();
  }
  function line(label,cost,credit=false){return '<div class="fee'+(credit?' credit':'')+'"><span>'+esc(label)+'</span><b>'+(credit?'−':'')+dollars(cost)+'</b></div>';}
  function receipt(f,quote){
    $('#summary').innerHTML=f.people.map((p,i)=>{
      const l=quote.lines[i];
      return '<div class="line"><strong>'+esc(p.name)+'</strong><br><small>'+esc(p.email)+' · Airport ride — '+esc(p.ride)+'</small>'+
        line('Conference ticket',l.admission)+line(lodgingLabel(p,f.people),l.room)+
        (l.pre?line('Pre-conference · '+catalog.tracks.find(t=>t[0]===p.pre)[1],l.pre):'')+
        (l.credit?line('Open Bible East credit',l.credit,true):'')+'</div>';
    }).join('')+(f.children?line('Children staying at the house × '+f.children,0):'');
    $('#total').innerHTML='<span>Total due</span><strong>'+dollars(quote.total)+'</strong>';
  }
  function validate(focus=false){
    for(const control of all('[data-registration-invalid]',form)){
      control.removeAttribute('aria-invalid');control.removeAttribute('aria-describedby');delete control.dataset.registrationInvalid;
    }
    for(const message of all('.field-error',form))message.remove();
    const issues=editor.issues();
    validation.replaceChildren();validation.hidden=!issues.length;
    if(!issues.length)return true;
    const title=document.createElement('h3');
    title.textContent='Please check '+issues.length+' '+(issues.length===1?'field':'fields');
    validation.append(title);
    const list=document.createElement('ul');
    issues.forEach(({control,summary,message},i)=>{
      const id='field-error-'+i;
      control.dataset.registrationInvalid='true';control.setAttribute('aria-invalid','true');
      control.setAttribute('aria-describedby',id);
      const detail=document.createElement('small');detail.className='field-error';detail.id=id;detail.textContent=message;
      control.parentElement.append(detail);
      const item=document.createElement('li'),button=document.createElement('button');
      button.type='button';button.textContent=summary+': '+message;
      button.onclick=()=>control.focus();
      item.append(button);list.append(item);
    });
    validation.append(list);
    if(focus){validation.focus({preventScroll:true});validation.scrollIntoView({block:'start',behavior:'smooth'});}
    return false;
  }
  function clearOrRefreshValidation(){
    if(validationActive&&!$('#start').hidden)validate();
  }
  async function finish(action){
    if(busy||(['begin','waitlist'].includes(action)&&pendingCode()))return false;
    busy=edit.disabled=true;lockCode(true);clearErrors();
    syncPaymentControls();$('#verify').disabled=true;
    try{
      if(action==='capture'||action==='status'){
        $('#payment-panel').hidden=true;$('#paynote').textContent='Checking payment…';
        const {id,order,key}=session;
        done(await post(action,{id,order,key}));
      }else done(await post(action,packet));
      return true;
    }catch(e){
      if(session){
        $('#verify').hidden=false;
        const label=$('#total span');if(label)label.textContent='Order total';
        const received=e.message?.startsWith('Payment received.');
        const heading=$('h2',review);
        heading.textContent=received?'Payment received · registration under review':'Payment confirmation pending';
        edit.hidden=codeForm.hidden=true;
        const note=$('#paynote'),contact=document.createElement('a');
        const reference=session.id.slice(0,8).toUpperCase();
        contact.href='mailto:george@openbibleeast.org?subject='+encodeURIComponent('Exponential payment '+reference);
        contact.textContent='Email George';
        note.replaceChildren(received?'We need to confirm your space. ':'We saved your details, but your registration isn’t confirmed yet. ',
          'Please do not pay again. ',contact,' with reference '+reference+'.');
        heading.focus();return false;
      }else edit.disabled=false;
      showError(e);return false;
    }finally{
      $('#verify').disabled=false;
      busy=false;lockCode(!!session);syncPaymentControls();
      if(!session&&packet)syncCodeState();
    }
  }
  async function release(){
    if(session&&!session.approved){
      const {id,order,key}=session;
      await post('release',{id,order,key});storeSession(null);
    }
    if(!session)edit.disabled=false;
  }
  function renderPayment(){
    const note=$('#paynote');
    $('#payment-panel').hidden=true;$('#finish').hidden=true;$('#waitlist').hidden=true;$('#verify').hidden=true;
    if(packet.waitlist){note.textContent='Capacity has been reached. Join the waitlist below. No payment is required.';$('#waitlist').hidden=false;return;}
    if(!packet.total){
      note.textContent='Your invitation covers the full amount. Finish below to reserve your place.';
      $('#finish').hidden=false;return;
    }
    if(!catalog.client){note.textContent='Online checkout is temporarily unavailable. Your place hasn’t been reserved. Please contact George.';return;}
    note.textContent=catalog.sandbox?'Test checkout only. No real payments.':'';
    $('#payment-panel').hidden=false;pay.textContent='Pay '+dollars(packet.total)+' by card';
    preparePaymentMethods();
    syncPaymentControls();
  }
  // Use a dedicated namespace so no element ID or other SDK can shadow PayPal.
  const sdkInterface=()=>window.obePayPal||window.paypal?.v6||window.paypal;
  function getSdk(){
    if(!sdkPromise)sdkPromise=(async()=>{
      // Keep the private invitation out of the page URL before loading the provider.
      try{sessionStorage.setItem('obe27Invite',invite);}catch{}
      history.replaceState(null,'',initial);
      if(typeof sdkInterface()?.createInstance!=='function')await new Promise((resolve,reject)=>{
        const script=document.createElement('script');
        const timer=setTimeout(()=>{script.remove();reject(Error('Payment fields could not load.'));},45000);
        script.src=(catalog.sandbox?'https://www.sandbox.paypal.com':'https://www.paypal.com')+'/web-sdk/v6/core';
        script.async=true;script.dataset.namespace='obePayPal';
        script.onload=()=>{clearTimeout(timer);resolve();};
        script.onerror=()=>{clearTimeout(timer);script.remove();reject(Error('Payment fields could not load.'));};
        document.head.append(script);
      });
      if(typeof sdkInterface()?.createInstance!=='function')throw Error('Payment service is unavailable.');
      return sdkInterface().createInstance({clientId:catalog.client,components:['card-fields'],pageType:'checkout'});
    })().catch(e=>{sdkPromise=null;throw e;});
    return sdkPromise;
  }
  function startAttempt(mode){
    if(busy||session||pendingCode()||!packet?.total)return null;
    busy=edit.disabled=true;lockCode(true);clearErrors();syncPaymentControls();
    $('#paynote').textContent='Preparing secure payment…';
    const a={mode,settled:false};
    activeAttempt=a;
    a.promise=(async()=>{
      try{sessionStorage.setItem(storage,'{}');sessionStorage.removeItem(storage);}
      catch{throw Error('Open your invitation in a browser with session storage enabled.');}
      const created=await post('begin',{...packet,paymentMode:mode,returnOrigin:location.origin});
      if(!created.order||!created.id||!created.key)throw Error('Payment could not be started.');
      if(!storeSession({...created,packet,mode})){
        await release();
        throw Error('This browser cannot save your checkout. Please try Safari or Chrome.');
      }
      return {orderId:created.order};
    })();
    // Apple Pay may await the user's authorization before consuming this promise.
    a.promise.catch(()=>{});
    return a;
  }
  async function cancelAttempt(a,message,problem=false){
    if(!a||a!==activeAttempt||a.settled)return;
    a.settled=true;
    try{await a.promise;}catch(e){if(!message)message=e.message;}
    try{await release();}
    catch(e){
      message='Your payment reference is '+session?.id?.slice(0,8).toUpperCase()+'. Please contact George before trying again.';problem=true;
    }
    activeAttempt=null;busy=false;edit.disabled=!!session;lockCode(!!session);syncPaymentControls();
    $('#paynote').textContent=session?'Payment status needs review.':message||'Payment cancelled. No charge was made.';
    if(problem)showError(Error(message||'Payment was not completed. Please try again.'));
  }
  async function approveAttempt(a,data){
    if(!a||a!==activeAttempt||a.settled)return false;
    try{await a.promise;}catch(e){await cancelAttempt(a,e.message,true);return false;}
    if(a!==activeAttempt||a.settled)return false;
    if(!session||data?.orderId!==session.order){await cancelAttempt(a,'The payment did not match this registration. No charge was made.',true);return false;}
    a.settled=true;activeAttempt=null;
    storeSession({...session,approved:true});busy=false;
    return finish('capture');
  }
  function preparePaymentMethods(){
    if(methodsPromise)return methodsPromise;
    const loading=$('#payment-loading');loading.hidden=false;loading.textContent='Loading secure payment fields…';$('#retry-payment').hidden=true;
    methodsPromise=(async()=>{
      const sdk=await getSdk();
      prepareApplePay();
      const eligible=await sdk.findEligibleMethods({currencyCode:'USD'});
      let available=false;
      if(eligible.isEligible('advanced_cards')){
        try{
          cardSession=sdk.createCardFieldsOneTimePaymentSession();
          for(const [type,placeholder] of [['name','Full name'],['number','Card number'],['expiry','MM/YY'],['cvv','CVV']]){
            const component=cardSession.createCardFieldsComponent({type,placeholder,style:{input:{fontSize:'16px',color:'#293d48',padding:'12px'}}});
            $('#card-'+type).replaceChildren(component);
          }
          $('#card-payment').hidden=false;available=true;
        }catch{cardSession=null;$('#card-payment').hidden=true;}
      }
      if(!available)available=await prepareApplePay();
      if(!available)throw Error('Secure checkout is not available in this browser.');
      $('.payment-divider').hidden=!cardSession;
      loading.hidden=true;syncPaymentControls();
    })().catch(()=>{
      methodsPromise=null;loading.textContent='Secure payment fields could not load. Try again or open the invitation in Safari or Chrome.';$('#retry-payment').hidden=false;
    });
    return methodsPromise;
  }
  // Apple Pay is optional: its eligibility or domain validation must never break cards or PayPal.
  function prepareApplePay(){
    if(applePromise)return applePromise;
    applePromise=(async()=>{
      const Native=window.ApplePaySession;
      if(!Native||!Native.supportsVersion(4)||!Native.canMakePayments())return false;
      const sdk=await sdkInterface().createInstance({clientId:catalog.client,components:['applepay-payments'],pageType:'checkout'});
      const eligible=await sdk.findEligibleMethods({currencyCode:'USD'});
      if(!eligible.isEligible('applepay'))return false;
      const provider=await sdk.createApplePayOneTimePaymentSession();
      const config=await provider.config();
      if(!config?.merchantCapabilities?.length||!config?.supportedNetworks?.length)return false;
      if(!customElements.get('apple-pay-button'))await new Promise((resolve,reject)=>{
        const script=document.createElement('script');
        const timer=setTimeout(()=>{script.remove();reject(Error('Apple Pay unavailable'));},10000);
        script.src='https://applepay.cdn-apple.com/jsapi/v1/apple-pay-sdk.js';script.async=true;
        script.onload=()=>{clearTimeout(timer);resolve();};
        script.onerror=()=>{clearTimeout(timer);script.remove();reject(Error('Apple Pay unavailable'));};
        document.head.append(script);
      });
      appleSession=provider;appleConfig=config;
      $('#apple-payment').hidden=false;syncPaymentControls();
      return true;
    })().catch(()=>false);
    return applePromise;
  }
  $('#apple-pay-button').addEventListener('click',()=>{
    if(!appleSession||busy||session||pendingCode()||!packet?.total)return;
    const Native=window.ApplePaySession;
    let sheet;
    // Construct and open the native sheet inside the direct user gesture.
    try{sheet=new Native(4,{countryCode:'US',currencyCode:'USD',
      merchantCapabilities:appleConfig.merchantCapabilities,supportedNetworks:appleConfig.supportedNetworks,
      requiredBillingContactFields:['name','postalAddress'],requiredShippingContactFields:[],
      total:{label:'Open Bible East',amount:(packet.total/100).toFixed(2),type:'final'}});
    }catch{showError(Error('Apple Pay could not open. Please use a credit or debit card.'));return;}
    const a=startAttempt('applepay');if(!a)return;
    const complete=ok=>{try{sheet.completePayment({status:ok?Native.STATUS_SUCCESS:Native.STATUS_FAILURE});}catch{}};
    sheet.onvalidatemerchant=async event=>{
      try{
        const {merchantSession}=await appleSession.validateMerchant({validationUrl:event.validationURL});
        if(!a.settled)sheet.completeMerchantValidation(merchantSession);
      }catch{
        const cancellation=cancelAttempt(a,'Apple Pay could not verify this website. Please use a credit or debit card.',true);
        try{sheet.abort();}catch{}
        await cancellation;
      }
    };
    sheet.onpaymentauthorized=async event=>{
      if(a.settled||activeAttempt!==a||a.authorizing){complete(false);return;}
      a.authorizing=true;
      try{
        const {orderId}=await a.promise;
        if(a.cancelRequested){await cancelAttempt(a,'Payment cancelled. No charge was made.');complete(false);return;}
        // The encrypted wallet token goes directly to PayPal, not to our registration server.
        await appleSession.confirmOrder({orderId,token:event.payment.token,billingContact:event.payment.billingContact});
        if(a.cancelRequested){await cancelAttempt(a,'Payment cancelled. No charge was made.');complete(false);return;}
        complete(await approveAttempt(a,{orderId}));
      }catch{
        await cancelAttempt(a,'Apple Pay could not complete this payment. Please try again or use a card.',true);
        complete(false);
      }
    };
    sheet.oncancel=()=>{
      if(a.authorizing){a.cancelRequested=true;return;}
      cancelAttempt(a,'Payment cancelled. No charge was made.');
    };
    try{sheet.begin();}catch{cancelAttempt(a,'Apple Pay could not open. Please use a credit or debit card.',true);}
  });
  $('#retry-payment').onclick=()=>preparePaymentMethods();
  pay.onclick=async()=>{
    if(!cardSession||busy||session||pendingCode())return;
    const postal=$('#billing-postal'),country=$('#billing-country'),message=$('#card-validation');
    const valid=postal.value.trim() && (country.value!=='US'||/^\d{5}(-\d{4})?$/.test(postal.value.trim()));
    if(!valid){message.hidden=false;message.textContent='Enter your billing ZIP or postal code.';postal.setAttribute('aria-invalid','true');postal.focus();return;}
    message.hidden=true;postal.removeAttribute('aria-invalid');
    const address={postalCode:postal.value.trim(),...(country.value?{countryCode:country.value}:{})};
    const a=startAttempt('card');
    if(!a)return;
    try{
      const {orderId}=await a.promise;
      const result=await cardSession.submit(orderId,{billingAddress:address});
      if(result.state==='succeeded')await approveAttempt(a,result.data);
      else await cancelAttempt(a,result.state==='canceled'?'Card authentication cancelled. No charge was made.':'Check your card details or try a different card. No charge was made.',result.state!=='canceled');
    }catch(e){await cancelAttempt(a,e.message||'Card payment could not be completed.',true);}
  };
  $('#billing-postal').addEventListener('input',()=>{$('#card-validation').hidden=true;$('#billing-postal').removeAttribute('aria-invalid');});
  edit.onclick=()=>{
    if(busy||session)return;
    $('#start').hidden=false;review.hidden=true;clearErrors();$('#fields').scrollIntoView();
  };
  form.onsubmit=async e=>{
    e.preventDefault();if(busy||session)return;
    clearErrors();validationActive=true;
    if(!validate(true))return;
    busy=next.disabled=true;
    try{
      packet={form:editor.read(),code:''};
      const quote=await post('quote',packet);packet.total=quote.total;packet.waitlist=quote.waitlist;
      $('#start').hidden=true;review.hidden=false;receipt(packet.form,quote);
      $('h2',review).focus();review.scrollIntoView();
      codeForm.hidden=false;renderPayment();
    }catch(e){showError(e);}
    finally{busy=next.disabled=false;if(!review.hidden)syncCodeState();}
  };
  $('#finish').onclick=()=>finish('begin');
  $('#waitlist').onclick=()=>finish('waitlist');
  $('#verify').onclick=()=>finish('status');
  window.addEventListener('pageshow',e=>{if(e.persisted&&session&&!session.approved)location.reload();});
  if(returned&&!previous?.order){
    gate.textContent='We could not find your checkout in this browser. Please use the original invitation or contact George before trying to pay again.';return;
  }
  if(!/^(?:[a-f0-9]{24}|[a-f0-9]{48})$/.test(invite)){gate.textContent='Open the full invitation link from Open Bible East.';return;}
  // Finish an approved return even if the registration window has since closed.
  if(previous?.order&&previous.invite===invite&&(previous.approved||returned==='approved')){
    if(returned==='approved'&&params.get('token')!==previous.order){
      gate.textContent='The PayPal return did not match your registration. Contact George before trying again.';return;
    }
    storeSession({...previous,approved:true});
    history.replaceState(null,'',initial);
    gate.hidden=true;$('#app').hidden=false;overview.hidden=true;formHero.hidden=false;start.hidden=true;review.hidden=false;edit.disabled=true;
    $('h2',review).textContent='Confirming your registration';
    $('#payment-panel').hidden=true;$('#total').innerHTML=previous.packet?.total!=null?'<span>Total due</span><strong>'+dollars(previous.packet.total)+'</strong>':'';
    await finish(previous.approved?'status':'capture');
    return;
  }
  try{
    if(previous?.order&&previous.invite===invite){
      session=previous;
      await release();
      history.replaceState(null,'',initial+'#'+entry);
    }
    catalog=await post('open');
  }catch(e){gate.textContent=e.message;return;}
  const {rates}=catalog;
  gate.hidden=true;$('#app').hidden=false;document.title='Exponential 2027 | Open Bible East';
  for(const element of all('[data-trip-rate]',overview))element.textContent=dollars(rates[element.dataset.tripRate]);
  if(catalog.trip?.houseUrl){
    const link=$('#trip-house-link');
    // The property link is issued only after the invitation is validated.
    link.href=catalog.trip.houseUrl;link.hidden=false;
  }
  if(previous?.order)showForm();else showTrip();
  $('#rates').innerHTML=[[rates.admission,'Conference ticket'],[rates.shared,'Shared room per adult'],[rates.king,'King room for two']].map(([n,s])=>'<div><b>'+dollars(n)+'</b>'+s+'</div>').join('');
  // Restore only a previously entered code in a cancelled checkout, not a URL-supplied code.
  codeInput.value=previous?.invite===invite&&previous?.order?previous?.packet?.code||'':'';
  editor=mount($('#fields'),previous?.packet?.form);
  if(previous?.order)showError(Error('Checkout was cancelled or closed. No charge was made. Review your details and try again when ready.'));
  for(const event of ['input','change','click'])form.addEventListener(event,e=>{
    if(event==='click'&&!e.target.closest('.add,.remove'))return;
    if(event==='input'||event==='change'||event==='click')queueMicrotask(clearOrRefreshValidation);
  });
})();
