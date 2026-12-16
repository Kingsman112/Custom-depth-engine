import {optical} from './optical.js';
import {tileRegions} from './precision.js';
export async function tiled(source,depth,focus,amount,aperture,shape,samples,options={}){
 const w=source.width,h=source.height,globalSize=Math.max(w,h);
 const halo=Math.ceil(amount*globalSize*.045*1.8/aperture*Math.max(options.near??1,options.far??1)*(options.lens??1))+8;
 const out=document.createElement('canvas');out.width=w;out.height=h;const ctx=out.getContext('2d');if(!ctx)throw Error('Output canvas unavailable');
 for(const t of tileRegions(w,h,1024,halo)){
 const src=document.createElement('canvas');src.width=t.width;src.height=t.height;src.getContext('2d').drawImage(source,t.left,t.top,t.width,t.height,0,0,t.width,t.height);
 const dw=Math.max(2,Math.ceil(t.width/w*448)),dh=Math.max(2,Math.ceil(t.height/h*448)),d=new Float32Array(dw*dh),m=new Uint8Array(dw*dh);
 for(let y=0;y<dh;y++)for(let x=0;x<dw;x++){const sx=Math.min(447,Math.floor((t.left+(x+.5)*t.width/dw)/w*448)),sy=Math.min(447,Math.floor((t.top+(y+.5)*t.height/dh)/h*448));d[y*dw+x]=depth[sy*448+sx];m[y*dw+x]=options.mask?.[sy*448+sx]??255;}
 const precise=options.precision?.region(t.left,t.top,t.width,t.height);
 const result=optical(src,d,focus,amount,aperture,shape,samples,{...options,globalSize,depthW:dw,depthH:dh,mask:precise||m,maskW:precise?t.width:dw,maskH:precise?t.height:dh});
 ctx.drawImage(result,t.x-t.left,t.y-t.top,t.w,t.h,t.x,t.y,t.w,t.h);result.getContext('webgl2').getExtension('WEBGL_lose_context')?.loseContext();await new Promise(r=>setTimeout(r,0));
 }return out;
}