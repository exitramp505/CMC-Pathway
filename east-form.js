'use strict';
const $ = (s, root=document) => root.querySelector(s);
const all = (s, root=document) => Array.from(root.querySelectorAll(s));
const esc = s => String(s??'').replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function api(data,token) {
  const response=await fetch('/.netlify/functions/east-registration',{
    method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},
    body:JSON.stringify(data),cache:'no-store',referrerPolicy:'no-referrer'
  });
  const out=await response.json().catch(()=>({error:'Registration is unavailable. Please contact George.'}));
  if(!response.ok||out.error) throw Error(out.error||'Please try again.');
  return out;
}
function field(name,label,value='',type='text',max=120,optional=false) {
  return '<label>'+label+'<input name="'+name+'" type="'+type+'" value="'+esc(value)+'" maxlength="'+max+'"'+(optional?'':' required')+'></label>';
}
function selectField(name,label,choices,value) {
  return '<label>'+label+'<select name="'+name+'" required>'+choices.map(c=>'<option'+(value===c?' selected':'')+'>'+esc(c)+'</option>').join('')+'</select></label>';
}
function personCard(p={}) {
  const el=document.createElement('div');
  el.className='person';
  el.innerHTML='<div class="row"><h3></h3><button type="button" class="secondary remove">Remove</button></div><div class="grid">'+
    field('name','Attendee name',p.name)+field('attendeeEmail','Individual email',p.email,'email',200)+
    selectField('ticket','Conference admission',['OBE ticket','Own ticket'],p.ticket)+
    selectField('lodging','Lodging request',['Shared room','Room with spouse','Own lodging'],p.lodging)+
    selectField('pre','Optional pre-conference',['Undecided','Interested','No'],p.pre)+
    selectField('ride','Airport ride needed?',['Unsure','Yes','No'],p.ride)+'</div>';
  return el;
}
function mount(root,f={}) {
  root.innerHTML='<section class="card contact"><h2>Who should we contact?</h2><p class="muted">One contact per group. If you’re arranging travel for others, replace your name on the next page with the first attendee’s.</p><div class="grid">'+
    field('contact','Full name',f.contact)+field('email','Email for confirmation',f.email,'email',200)+
    field('phone','Mobile number',f.phone,'tel',35)+field('church','Church or ministry',f.church)+
    selectField('payer','Who will cover any balance?',['Individual or family','Church','Discuss with OBE'],f.payer)+
    selectField('method','Preferred payment',['PayPal invoice','Check','Undecided'],f.method)+
    field('billing','Church billing email',f.billing,'email',200)+
    '</div></section><section class="card attendees"><h2>Who’s coming?</h2><p class="muted">Add each person attending the conference, including yourself if coming. Each ticket needs its own email. Choose “Own ticket” if you already have one.</p><div class="people"></div><button class="secondary add" type="button">+ Add spouse or attendee</button><div class="line">'+
    selectField('children','Children staying at the house without tickets',[0,1,2,3,4],f.children)+
    '</div><label>Roommates, travel plans or questions (optional)<textarea name="notes" maxlength="800" rows="3">'+esc(f.notes)+'</textarea></label><small>Please leave out children’s names, payment details and medical information.</small></section>';
  const get=n=>$('[name="'+n+'"]',root);
  const sync=()=>{
    const church=get('payer').value==='Church';
    get('billing').disabled=!church;
    get('billing').parentElement.hidden=!church;
  };
  get('payer').onchange=sync; sync();
  const count=()=>{
    const cards=all('.person',root);
    cards.forEach((el,i)=>{
      $('h3',el).textContent='Attendee '+(i+1);
      $('.remove',el).hidden=cards.length===1;
    });
    $('.add',root).hidden=cards.length>=12;
  };
  const append=p=>{
    const card=personCard(p);
    $('.remove',card).onclick=()=>{card.remove();count();$('.add',root).focus();};
    $('.people',root).append(card);count();return card;
  };
  (f.people||[{}]).forEach(append);
  $('.add',root).onclick=()=>{$('input',append({})).focus();};
  return {
    fillFirst(){
      if(!get('name').value && !get('attendeeEmail').value){
        get('name').value=get('contact').value;
        get('attendeeEmail').value=get('email').value;
      }
    },
    read(){
      const form={};
      for(const n of ['contact','email','phone','church','payer','method','billing','notes']) form[n]=get(n).value.trim();
      form.children=Number(get('children').value);
      form.people=all('.person',root).map(card=>{
        const p={};
        for(const n of ['name','attendeeEmail','ticket','lodging','pre','ride'])p[n==='attendeeEmail'?'email':n]=$('[name="'+n+'"]',card).value.trim();
        return p;
      });
      return form;
    }
  };
}
function describe(f){
  return '<strong>'+esc(f.contact)+' · '+esc(f.church)+'</strong><br>'+esc(f.email)+' · '+esc(f.phone)+
    '<p>'+esc([f.payer,f.billing,f.method].filter(Boolean).join(' · '))+'</p>'+
    f.people.map(p=>'<div class="line"><strong>'+esc(p.name)+'</strong> · '+esc(p.email)+'<br>'+esc(p.ticket)+' · '+esc(p.lodging)+'<br>Pre-conference — '+esc(p.pre)+' &nbsp; / &nbsp; Airport ride — '+esc(p.ride)+'</div>').join('')+
    (f.children?'<p>Children staying in the house — '+esc(f.children)+'</p>':'')+
    (f.notes?'<p>'+esc(f.notes)+'</p>':'');
}
