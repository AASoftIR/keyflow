// Original implementation for vanilla DOM; no upstream shader copied. A small
// optical lens samples a procedural local background with radial refraction.
// No screenshot of user content, no animation loop, no work on the typing path.
export function installNavigationLens(sidebar){
  if(!sidebar)return ()=>{};
  const canvas=document.createElement('canvas');canvas.className='liquid-nav-lens';canvas.setAttribute('aria-hidden','true');canvas.width=120;canvas.height=120;sidebar.prepend(canvas);
  const ctx=canvas.getContext('2d');if(!ctx){canvas.remove();return ()=>{};}
  let last=null,animation=null,raf=0;
  function raster(){
    const w=canvas.width,h=canvas.height,img=ctx.createImageData(w,h);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const u=(x-w/2)/(w/2),v=(y-h/2)/(h/2),r=Math.min(1,Math.hypot(u,v));
      // Refraction displaces the underlying decorative stripe coordinates.
      const bend=1-.30*(1-r*r)+.12*Math.pow(r,5),sx=u*bend,sy=v*bend;
      const stripes=.5+.5*Math.sin(11*sx+4*sy),rim=Math.pow(r,6),light=Math.max(0,-u-v)/2;
      const idx=(y*w+x)*4;img.data[idx]=Math.round(20+17*stripes+34*rim+22*light);img.data[idx+1]=Math.round(34+32*stripes+42*rim+25*light);img.data[idx+2]=Math.round(49+38*stripes+55*rim+30*light);img.data[idx+3]=Math.round(170+75*rim);
    }ctx.putImageData(img,0,0);
  }
  let rasterized=false;
  function update(){
    cancelAnimationFrame(raf);raf=requestAnimationFrame(()=>{const body=document.body,active=sidebar.querySelector('.nav-button.active');
      const enabled=body.dataset.visual==='glass'&&!body.classList.contains('perf-ultra')&&!body.classList.contains('renderer-safe');
      if(!enabled||!active){canvas.hidden=true;last=null;animation?.cancel();return;}
      if(!rasterized){raster();rasterized=true;}canvas.hidden=false;const root=sidebar.getBoundingClientRect(),r=active.getBoundingClientRect();const next={x:r.left-root.left,y:r.top-root.top,w:r.width,h:r.height};
      canvas.style.left=next.x+'px';canvas.style.top=next.y+'px';canvas.style.width=next.w+'px';canvas.style.height=next.h+'px';
      animation?.cancel();if(last&&body.dataset.motion!=='none'&&!window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches&&body.dataset.page!=='practice'&&canvas.animate&&(Math.abs(last.x-next.x)+Math.abs(last.y-next.y)>2)){
        const dx=last.x-next.x,dy=last.y-next.y;animation=canvas.animate([{transform:`translate(${dx}px,${dy}px) scale(.96)`},{transform:'translate(0,0) scale(1.04)',offset:.76},{transform:'translate(0,0) scale(1)'}],{duration:260,easing:'cubic-bezier(.18,.82,.24,1)'});
      }last=next;
    });
  }
  const resize=typeof ResizeObserver!=='undefined'?new ResizeObserver(update):null;resize?.observe(sidebar);
  update();window.addEventListener('resize',update,{passive:true});
  // Called explicitly only on route or appearance changes, never for keystrokes.
  return update;
}
