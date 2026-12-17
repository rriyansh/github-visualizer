export function dockTarget(stops, x) {
  if(!stops.length)return null;
  const first=stops[0],last=stops.at(-1);
  if(x<=first.center)return {...first};
  if(x>=last.center)return {...last};
  for(let i=1;i<stops.length;i++){
    const a=stops[i-1],b=stops[i];
    if(x>b.center)continue;
    const t=(x-a.center)/(b.center-a.center);
    const width=a.width+(b.width-a.width)*t;
    return {mode:t<.5?a.mode:b.mode,left:x-width/2,width,center:x};
  }
  return {...last};
}

export function createViewDock(root, select){
  const controls=[...root.querySelectorAll('button[data-mode]')];
  const track=root.ownerDocument.createElement('div');
  track.className='mode-dock';
  const marker=root.ownerDocument.createElement('span');
  marker.className='mode-indicator';marker.setAttribute('aria-hidden','true');
  track.append(marker,...controls);root.replaceChildren(track);
  let mode=controls[0]?.dataset.mode, press, raf, cancelClick=false, wheel=0, lastWheel=0;
  const stops=()=>controls.map(button=>({mode:button.dataset.mode, left:button.offsetLeft,width:button.offsetWidth,center:button.offsetLeft+button.offsetWidth/2}));
  const paint=target=>{
    if(!target?.width)return;
    marker.style.setProperty('--dock-left',target.left+'px');
    marker.style.setProperty('--dock-width',target.width+'px');
  };
  const set=value=>{
    mode=value;for(const button of controls)button.setAttribute('aria-pressed',String(button.dataset.mode===mode));
    paint(stops().find(item=>item.mode===mode));
  };
  const choose=value=>{if(value&&value!==mode)select(value);else set(mode);};
  track.addEventListener('click',event=>{
    if(cancelClick){event.stopPropagation();event.preventDefault();return;}
    choose(event.target.closest('button[data-mode]')?.dataset.mode);
  });
  track.addEventListener('keydown',event=>{
    const from=controls.indexOf(event.target);
    if(from<0)return;
    const to=event.key==='ArrowLeft'?Math.max(0,from-1):event.key==='ArrowRight'?Math.min(controls.length-1,from+1):event.key==='Home'?0:event.key==='End'?controls.length-1:-1;
    if(to<0)return;
    event.preventDefault();controls[to].focus();choose(controls[to].dataset.mode);
  });
  track.addEventListener('pointerdown',event=>{
    if(!event.isPrimary||event.button!==0||!event.target.closest('button[data-mode]'))return;
    press={id:event.pointerId,x:event.clientX,y:event.clientY,drag:false,lastX:event.clientX};
  });
  track.addEventListener('pointermove',event=>{
    if(press?.id!==event.pointerId)return;
    const dx=Math.abs(event.clientX-press.x),dy=Math.abs(event.clientY-press.y);
    if(!press.drag&&dx<7)return;
    if(!press.drag&&dy>dx){press=undefined;return;}
    if(!press.drag){
      press.drag=true;track.classList.add('is-dragging');track.setPointerCapture(event.pointerId);
    }
    press.lastX=event.clientX;
    if(raf)return;
    raf=requestAnimationFrame(()=>{
      raf=0;
      if(press?.drag)paint(dockTarget(stops(),press.lastX-track.getBoundingClientRect().left));
    });
  });
  const finish=(event,commit)=>{
    if(press?.id!==event.pointerId)return;
    if(press.drag){
      const choice=dockTarget(stops(),event.clientX-track.getBoundingClientRect().left);
      cancelClick=true;setTimeout(()=>{cancelClick=false;},0);
      track.classList.remove('is-dragging');
      if(commit){choose(choice?.mode);controls.find(button=>button.dataset.mode===mode)?.focus({preventScroll:true});}
      else set(mode);
    }
    press=undefined;
  };
  track.addEventListener('pointerup',event=>finish(event,true));
  track.addEventListener('pointercancel',event=>finish(event,false));
  track.addEventListener('lostpointercapture',event=>finish(event,false));
  track.addEventListener('wheel',event=>{
    if(Math.abs(event.deltaX)<=Math.abs(event.deltaY)||event.ctrlKey)return;
    event.preventDefault();
    const now=performance.now();
    if(now-lastWheel>180)wheel=0;
    lastWheel=now;wheel+=event.deltaX*(event.deltaMode===1?16:1);
    if(Math.abs(wheel)<50)return;
    const index=controls.findIndex(button=>button.dataset.mode===mode);
    const target=controls[Math.max(0,Math.min(controls.length-1,index+Math.sign(wheel)))];
    wheel=0;choose(target.dataset.mode);
  },{passive:false});
  new ResizeObserver(()=>{if(!press?.drag)paint(stops().find(item=>item.mode===mode));}).observe(track);
  set(mode);
  return {set};
}
