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
let catalog;
const dollars=c=>'$'+(c/100).toFixed(c%100?2:0);
function mount(root,f={}){
  const {rates,tracks}=catalog;
  root.innerHTML='<div class="people"></div>'+
    '<button type="button" class="secondary add">+ Add spouse or attendee</button>'+
    '<section class="card lodging"><h2>Choose your lodging</h2>'+
    '<p class="muted">March 17–20 · Three nights. Choose a room for each attendee. A king room sleeps two and costs '+dollars(rates.king)+' total ('+dollars(rates.king/2)+' each).</p>'+
    '<div class="rooms"></div><div class="children" hidden>'+
    selectField('children','Children staying at the house without tickets',[0,1,2,3,4],f.children)+
    '<p class="muted">Include children in the headcount only. No names needed.</p></div>'+
    '</section><section class="card extras"><label>Roommate preferences, travel plans or questions (optional)<textarea name="notes" maxlength="800" rows="2">'+esc(f.notes)+'</textarea></label></section>';
  let serial=0;
  const cards=()=>all('.person',root);
  const state=new Map();
  const find=id=>cards().find(c=>c.dataset.personId===id);
  const display=(c,i=cards().indexOf(c))=>$('[name=name]',c).value.trim()||(i?'Attendee '+(i+1):'You');
  function unpair(id){
    const data=state.get(id);
    if(!data)return;
    if(data.mate){
      const other=state.get(data.mate);
      if(other){other.lodging='';other.mate='';}
      data.mate='';
    }
    data.lodging='';
  }
  function pair(a,b){
    unpair(a);unpair(b);
    Object.assign(state.get(a),{lodging:'King room',mate:b});
    Object.assign(state.get(b),{lodging:'King room',mate:a});
  }
  function refresh(focusId){
    const people=cards();
    people.forEach((el,i)=>{$('h2',el).textContent=i?'Attendee '+(i+1):'Your registration';});
    const rooms=$('.rooms',root);
    rooms.replaceChildren();
    people.forEach((c,i)=>{
      const id=c.dataset.personId,data=state.get(id);
      const label=document.createElement('label');label.className='room-row';
      const title=document.createElement('span');title.textContent=display(c,i);label.append(title);
      const room=document.createElement('select');room.name='lodging';room.dataset.personId=id;room.required=true;
      const option=(value,title)=>room.add(new Option(title,value));
      option('','Choose lodging');
      option('Shared room','Shared room · '+dollars(rates.shared));
      for(const mate of people){
        const mid=mate.dataset.personId;
        if(mid!==id&&(!state.get(mid).mate||state.get(mid).mate===id)){
          option('king:'+mid,'King room with '+display(mate));
        }
      }
      if(people.length<12)option('king:add','King room · add attendee');
      option('Own lodging','Own lodging · $0');
      room.value=data.mate?'king:'+data.mate:data.lodging;
      const hint=document.createElement('small');
      hint.textContent=data.mate?'Shares a king bed with '+display(find(data.mate))+'. '+dollars(rates.king/2)+' each · '+dollars(rates.king)+' total.':
        data.lodging==='Shared room'?'A separate bed in a shared room.':
        data.lodging==='Own lodging'?'You’ll arrange your own lodging.':'';
      room.onchange=()=>{
        const value=room.value;
        if(value==='king:add'){
          const added=append();
          pair(id,added.dataset.personId);refresh();
          $('[name=name]',added).focus();
        }else{
          if(value.startsWith('king:'))pair(id,value.slice(5));
          else{unpair(id);data.lodging=value;}
          refresh(id);
        }
      };
      label.append(room,hint);rooms.append(label);
      if(focusId===id)room.focus({preventScroll:true});
    });
    $('.children',root).hidden=people.length<2||!people.some(c=>['Shared room','King room'].includes(state.get(c.dataset.personId).lodging));
    $('.add',root).hidden=people.length>=12;
  }
  function append(p={},first=false){
    const el=document.createElement('section');
    el.className='person card';
    const id=String(++serial);el.dataset.personId=id;
    state.set(id,{lodging:p.lodging==='Room with spouse'?'King room':p.lodging||'',mate:''});
    el.innerHTML='<div class="row"><h2></h2>'+(first?'':'<button class="secondary remove" type="button">Remove</button>')+'</div>'+
      '<div class="grid">'+field('name','Full name',p.name)+field('attendeeEmail',first?'Your email':'Attendee email',p.email,'email',200)+
      (first?field('phone','Mobile number',f.phone,'tel',35)+field('church','Church or ministry',f.church):'')+
      selectField('ride','Need an airport ride?',['Unsure','Yes','No'],p.ride)+'</div>'+
      '<details class="workshops"><summary>Optional pre-conference · +'+dollars(rates.pre)+'</summary>'+
      '<p>Thursday, March 18 · 9–11:30 a.m. Choose one session. OBE will request it with your ticket, subject to availability.</p>'+
      '<a href="https://exponential.org/global-2027/" target="_blank" rel="noopener noreferrer">Official conference guide ↗</a><div class="tracks"></div></details>'+
      '<div class="choice"></div>';
    if(first){
      const phone=$('[name=phone]',el);
      phone.autocomplete='tel';phone.placeholder='(419) 555-0123';
    }
    $('[name=name]',el).addEventListener('input',()=>refresh());
    const list=$('.tracks',el);
    const radio='choice'+crypto.randomUUID();
    const options=[['none','No pre-conference','No additional cost'],...tracks];
    for(const [id,title,desc] of options){
      const label=document.createElement('label');label.className='tick';
      label.innerHTML='<input type="radio" name="'+radio+'" value="'+esc(id)+'"><span>'+esc(title)+'<small>'+esc(desc)+'</small></span>';
      const input=$('input',label);
      input.checked=(p.pre||'none')===id;
      input.onchange=()=>{
        $('.choice',el).textContent=id==='none'?'':title+' · +'+dollars(rates.pre);
        if(input.matches(':focus-visible'))return;
        $('.workshops',el).open=false;
        $('summary',el).focus({preventScroll:true});$('summary',el).scrollIntoView({block:'nearest'});
      };
      if(input.checked&&id!=='none')$('.choice',el).textContent=title+' · +'+dollars(rates.pre);
      list.append(label);
    }
    if(!first)$('.remove',el).onclick=()=>{unpair(id);state.delete(id);el.remove();refresh();$('.add',root).focus();};
    $('.people',root).append(el);return el;
  }
  const initial=f.people||[{}];
  const existing=initial.map((p,i)=>append(p,!i));
  // Old registrations stored king-room guests in pairs without a roommate field.
  for(let i=0;i<existing.length;i++){
    const id=existing[i].dataset.personId,data=state.get(id);
    if(data.lodging!=='King room'||data.mate)continue;
    const j=initial[i].roommate?initial.findIndex(p=>p.email===initial[i].roommate):
      existing.findIndex((c,k)=>k!==i&&state.get(c.dataset.personId).lodging==='King room'&&!state.get(c.dataset.personId).mate);
    if(j>=0&&j!==i&&state.get(existing[j].dataset.personId).lodging==='King room'&&!state.get(existing[j].dataset.personId).mate)pair(id,existing[j].dataset.personId);
    else data.lodging='';
  }
  refresh();
  $('.add',root).onclick=()=>{const c=append();refresh();$('input',c).focus();};
  const get=(name,scope=root)=>$('[name="'+name+'"]',scope).value.trim();
  return {issues(){
    const issues=[],people=cards();
    const issue=(control,summary,message)=>issues.push({control,summary,message});
    const emails=people.map(c=>get('attendeeEmail',c).toLowerCase());
    people.forEach((c,i)=>{
      const who=i?'Attendee '+(i+1):'Your registration';
      const name=$('[name=name]',c),mail=$('[name=attendeeEmail]',c);
      if(!name.value.trim())issue(name,who+' — full name','Enter the full name.');
      if(!mail.value.trim())issue(mail,who+' — email','Enter an email address.');
      else if(!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(mail.value.trim()))issue(mail,who+' — email','Enter a valid email address.');
      else if(emails.filter(e=>e===emails[i]).length>1)issue(mail,who+' — email','Use a different email for each attendee.');
      if(!i){
        const phone=$('[name=phone]',c),church=$('[name=church]',c),v=phone.value.trim(),digits=v.replace(/\D/g,'');
        if(!v)issue(phone,'Mobile number','Enter your mobile number.');
        else if(!/^\+?[().\d\s-]+$/.test(v)||!(v.startsWith('+')?digits.length>=7&&digits.length<=15:digits.length===10||/^1\d{10}$/.test(digits)))
          issue(phone,'Mobile number','Enter a 10-digit number, or an international number beginning with +.');
        if(!church.value.trim())issue(church,'Church or ministry','Enter your church or ministry.');
      }
      const room=$('.rooms select[data-person-id="'+c.dataset.personId+'"]',root);
      if(!room.value)issue(room,display(c,i)+' — lodging','Choose a lodging option.');
    });
    return issues;
  },read(){
    return {church:get('church'),phone:get('phone'),notes:get('notes'),
      children:$('.children',root).hidden?0:Number(get('children')),
      people:cards().map(c=>{
        const data=state.get(c.dataset.personId);
        return {name:get('name',c),email:get('attendeeEmail',c),lodging:data.lodging,
          ...(data.mate?{roommate:get('attendeeEmail',find(data.mate))}:{}),
          ride:get('ride',c),pre:$('input:checked',c)?.value||'none'};
      })};
  }};
}
function lodgingLabel(p,people){
  const mate=p.roommate&&people.find(x=>x.email.toLowerCase()===p.roommate.toLowerCase());
  return p.lodging+(mate?' with '+mate.name:'');
}
function describe(f){
  return '<strong>'+esc(f.church)+'</strong> · '+esc(f.phone)+f.people.map(p=>{
    const pre=p.track||p.pre;
    return '<div class="line"><strong>'+esc(p.name)+'</strong> · '+esc(p.email)+'<br>'+esc(lodgingLabel(p,f.people))+' · Airport ride — '+esc(p.ride)+(pre&&pre!=='none'?'<br>Pre-conference — '+esc(pre):'')+'</div>';
  }).join('')+(f.children?'<p>Children in house — '+esc(f.children)+'</p>':'')+(f.notes?'<p>'+esc(f.notes)+'</p>':'');
}
