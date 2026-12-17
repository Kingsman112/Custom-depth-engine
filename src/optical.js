import { clamp } from './math.js'
export const defaults = {
  blur: 40,
  aperture: 1.8,
  lens: 50,
  focus: 0.5,
  extra: [],
  near: 100,
  far: 100,
  width: 2,
  shape: 0,
  blades: 7,
  rotation: 0,
  highlight: 25,
  swirl: 0,
  aberration: 0,
  quality: 64,
  subjectDistance: 2,
}
export const maxRadius = (longSide) => Math.min(192, Math.ceil(longSide * 0.06))
// Thin lens projected circle of confusion on a 36 mm full-frame sensor.
// Relative inverse depth is calibrated to the user's focus distance. One normalized unit spans 1 diopter.
export function radius(z, opt, side) {
  const f = opt.lens
  const plane = [opt.focus, ...opt.extra].reduce((a, b) => (Math.abs(b - z) < Math.abs(a - z) ? b : a))
  const power = (v) => Math.max(0, 1 / opt.subjectDistance + v - opt.focus)
  const delta = Math.max(0, Math.abs(power(z) - power(plane)) - opt.width / 100) / 1000
  return clamp(
    (((((f * f * delta * side) / (72 * opt.aperture * (1 - (f * power(plane)) / 1000))) * opt.blur) /
      100) *
      (z > plane ? opt.near : opt.far)) /
      100,
    0,
    maxRadius(side),
  )
}
const vertex = `#version 300 es
void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0.,1.);}`
const common = `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D photo,estimate,corrections,field,plate;
uniform vec2 size,origin,span;
uniform float side,focus,width,lens,aperture,amount,nearBlur,farBlur,limitPx,subjectDistance;
uniform vec4 planes;
uniform int planeCount;
out vec4 color;
vec2 globalUV(vec2 uv){return origin+uv*span;}
vec3 rgb(vec2 p){return texture(photo,p).rgb;}
float unpackZ(vec2 rg){return dot(rg,vec2(65280.,255.))/65535.;}
float plane(float z){
 float f=focus;
 for(int i=0;i<4;i++){
  if(i>=planeCount)break;
  if(abs(z-planes[i])<abs(z-f))f=planes[i];
 }
 return f;
}
float coc(float z){
 float f=plane(z);
 float offset=1./subjectDistance-focus;
 float planePower=max(0.,f+offset);
 float diopters=max(0.,abs(max(0.,z+offset)-planePower)-width);
 return min(limitPx,diopters*lens*lens*side*amount*(z>f?nearBlur:farBlur)/(72000.*aperture*(1.-lens*planePower/1000.)));
}
`
const prepare =
  common +
  `
void main(){
 vec2 uv=gl_FragCoord.xy/size,guv=globalUV(uv);
 vec3 base=rgb(uv);
 vec2 res=vec2(textureSize(estimate,0));
 vec2 center=floor(guv*res)+.5;
 float sum=0.,weights=0.;
 for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++){
  vec2 ref=(center+vec2(i,j))/res;
  vec2 offset=ref-guv;
  vec3 delta=rgb(uv+offset/span)-base;
  float k=exp(-dot(delta,delta)*28.-dot(offset*res,offset*res)*.9);
  sum+=k*unpackZ(texture(estimate,ref).rg);weights+=k;
 }
 vec4 edit=texture(corrections,uv);
 float z=mix(weights>1e-6?sum/weights:unpackZ(texture(estimate,guv).rg),edit.r,edit.g);
 float protection=edit.b;
 // Refine soft matte boundaries with the high-resolution colour guide.
 if(protection>.005&&protection<.995){
  vec3 fore=vec3(0.),back=vec3(0.);
  float fw=0.,bw=0.;
  for(int i=-2;i<=2;i++)for(int j=-2;j<=2;j++){
   vec2 p=uv+vec2(i,j)*clamp(side/1024.,1.,5.)/size;
   float a=texture(corrections,p).b;
   float f=a*a*a,b=(1.-a)*(1.-a)*(1.-a);
   vec3 pixel=rgb(p);
   fore+=pixel*f;fw+=f;back+=pixel*b;bw+=b;
  }
  fore/=max(.001,fw);back/=max(.001,bw);
  vec3 axis=fore-back;
  float contrast=dot(axis,axis);
  float alpha=clamp(dot(base-back,axis)/max(.0001,contrast),0.,1.);
  float certainty=smoothstep(.001,.04,contrast)*smoothstep(.4,2.,min(fw,bw));
  protection=mix(protection,alpha,certainty*.82);
 }
 float packedZ=round(z*65535.);
 color=vec4(floor(packedZ/256.)/255.,mod(packedZ,256.)/255.,protection,edit.a);
}`
const gather =
  common +
  `
uniform float highlight,swirl,blades,angle,aberration,plateStrength;
uniform int shape,samples,mode;
vec3 linearColor(vec3 c){return pow(max(c,vec3(0.)),vec3(2.2));}
vec2 aperturePoint(float a,float r,vec2 guv){
 vec2 center=guv-.5;
 float n=shape==1?6.:blades,sector=6.283185307/n;
 float polygon=cos(sector*.5)/cos(mod(a-angle,sector)-sector*.5);
 vec2 q=vec2(cos(a),sin(a))*r;
 if(shape==1||shape==4)q*=polygon;
 if(shape==2)q.x*=.55;
 vec2 radial=center/max(.0001,length(center));
 float fieldAngle=min(1.,length(center)*1.75);
 if(shape==3)q-=radial*(.55*fieldAngle*dot(q,radial)+.12*fieldAngle);
 q-=radial*(swirl*fieldAngle*.82*dot(q,radial));
 return q;
}
void main(){
 vec2 uv=vec2(gl_FragCoord.x,size.y-gl_FragCoord.y)/size,guv=globalUV(uv);
 vec4 here=texture(field,uv);
 float z=unpackZ(here.rg);
 vec3 base=rgb(uv);
 if(mode==1){color=vec4(vec3(z),1.);return;}
 if(mode==2){
  float c=texture(estimate,guv).b;
  color=vec4(mix(vec3(.99,.25,.12),vec3(.1,.86,.72),c),1.);return;
 }
 float glass=here.a;
 float coverage=smoothstep(0.,.25,glass);
 // A reconstructed clean plate provides an estimate of transmitted light.
 // Positive residuals can come from specular reflections or a tinted surface.
 if(glass>0.&&plateStrength>0.){
  vec3 residual=linearColor(base)-linearColor(texture(plate,guv).rgb);
  float reflection=smoothstep(.025,.45,max(residual.r,max(residual.g,residual.b)));
  glass=mix(glass,1.,reflection*plateStrength*coverage);
 }
 if(mode==3){color=vec4(mix(base,vec3(.77,.98,.23),max(here.b,glass)*.75),1.);return;}
 if(mode==4){color=vec4(texture(plate,guv).rgb,1.);return;}
 float radius=coc(z);
 radius=mix(radius,max(radius,coc(0.)*.65),coverage);
 if(radius<.55||here.b>.999){color=vec4(base,1.);return;}
 vec3 sum=vec3(0.);float total=0.;
 float local=dot(base,vec3(.2126,.7152,.0722));
 for(int i=0;i<128;i++){
  if(i>=samples)break;
  float a=float(i)*2.39996323;
  float r=sqrt((float(i)+.5)/float(samples));
  vec2 offset=aperturePoint(a,r,guv)*radius/size;
  vec2 p=uv+offset;
  vec4 other=texture(field,p);
  float q=unpackZ(other.rg);
  float nearBlock=smoothstep(.008,.085,q-z);
  float farBlock=smoothstep(.025,.18,z-q)*smoothstep(0.,.1,z-plane(z));
  float blocked=max(other.b,max(nearBlock,farBlock));
  float recon=other.b*plateStrength*(1.-farBlock);
  float valid=(1.-blocked)*smoothstep(r*radius-2.,r*radius+1.,max(coc(q),other.a*radius));
  vec3 v=rgb(p);
  if(aberration>0.){
   vec2 shift=offset*aberration*.027*r*r;
   v.r=rgb(p+shift).r;v.b=rgb(p-shift).b;
  }
  vec3 b=linearColor(v)*valid;
  if(recon>0.)b+=linearColor(texture(plate,globalUV(p)).rgb)*recon;
  float weight=valid+recon;
  float peak=max(max(b.r,b.g),b.b)/max(weight,.0001);
  if(glass>0.&&other.a>0.&&plateStrength>0.){
   b=mix(b,linearColor(texture(plate,globalUV(p)).rgb)*weight,plateStrength*coverage*smoothstep(0.,.25,other.a));
  }
  sum+=b*(1.+highlight*4.*smoothstep(.68,1.,peak)*(1.-smoothstep(.55,.92,local)));
  total+=weight;
 }
 vec3 blurred=pow((sum+linearColor(base)*.3)/(total+.3),vec3(1./2.2));
 vec3 result=mix(blurred,base,max(here.b,glass));
 if(plateStrength>0. && here.b>.01 && here.b<.99 && coverage<1.){
  // A partially covered source pixel already contains background colour. Subtract
  // its estimated contribution before laying the edge over the defocused plate.
  vec3 oldBack=linearColor(texture(plate,guv).rgb);
  vec3 premul=clamp(linearColor(base)-(1.-here.b)*oldBack,vec3(0.),vec3(here.b));
  vec3 clean=pow(premul+(1.-here.b)*linearColor(blurred),vec3(1./2.2));
  result=mix(result,clean,plateStrength*4.*here.b*(1.-here.b)*(1.-coverage));
 }
 color=vec4(result,1.);
}`
export function packPrediction({ depth, confidence }) {
  const packed = new Uint8Array(depth.length * 4)
  for (let i = 0; i < depth.length; i++) {
    const value = Math.round(clamp(depth[i]) * 65535)
    packed[4 * i] = value >> 8
    packed[4 * i + 1] = value & 255
    packed[4 * i + 2] = Math.round(confidence[i] * 255)
    packed[4 * i + 3] = 255
  }
  return packed
}
export class Optics {
  constructor() {
    this.canvas = document.createElement('canvas')
    const gl = (this.gl = this.canvas.getContext('webgl2', {
      alpha: false,
      depth: false,
      antialias: false,
      preserveDrawingBuffer: true,
    }))
    if (!gl) throw Error('WebGL 2 required. Try updating Android System WebView.')
    gl.disable(gl.DITHER)
    this.programs = [prepare, gather].map((fragment) => {
      const p = gl.createProgram()
      for (const [type, code] of [
        [gl.VERTEX_SHADER, vertex],
        [gl.FRAGMENT_SHADER, fragment],
      ]) {
        const s = gl.createShader(type)
        gl.shaderSource(s, code)
        gl.compileShader(s)
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s))
        gl.attachShader(p, s)
        gl.deleteShader(s)
      }
      gl.linkProgram(p)
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p))
      return p
    })
    this.target = gl.createFramebuffer()
    this.textures = ['photo', 'estimate', 'corrections', 'field', 'plate'].map((name, index) => {
      const texture = gl.createTexture()
      gl.activeTexture(gl.TEXTURE0 + index)
      gl.bindTexture(gl.TEXTURE_2D, texture)
      for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
        gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE)
      for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
        gl.texParameteri(gl.TEXTURE_2D, k, gl.LINEAR)
      for (const p of this.programs) {
        gl.useProgram(p)
        gl.uniform1i(gl.getUniformLocation(p, name), index)
      }
      return texture
    })
    this.locations = this.programs.map(
      (p) =>
        new Map(
          Array.from({ length: gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) }, (_, i) => {
            const { name } = gl.getActiveUniform(p, i)
            return [name, gl.getUniformLocation(p, name)]
          }),
        ),
    )
  }
  draw(source, prediction, edits, region, opt, mode = 0) {
    const gl = this.gl,
      w = source.width,
      h = source.height
    if (gl.isContextLost()) throw Error('Graphics interrupted. Reopen the project.')
    const side = (Math.max(region.width, region.height) * w) / region.w
    const upload = (unit, x, y, data) => {
      gl.activeTexture(gl.TEXTURE0 + unit)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, x, y, 0, gl.RGBA, gl.UNSIGNED_BYTE, data)
    }
    const plate = opt.layers.findLast((l) => l.kind === 'fill' && !l.hidden)
    const newPrediction = this.prediction !== prediction
    if (newPrediction) {
      upload(1, 448, 448, prediction)
      this.prediction = prediction
    }
    if (this.plate !== plate || !this.ready) {
      upload(4, plate?.width || 1, plate?.height || 1, plate?.pixels || new Uint8Array(4))
      this.plate = plate
    }
    const dirty = newPrediction || this.source !== source || this.edit !== edits || this.region !== region || !this.ready
    if (dirty) {
      if (this.canvas.width !== w || this.canvas.height !== h || !this.ready) {
        this.canvas.width = w
        this.canvas.height = h
        gl.viewport(0, 0, w, h)
        upload(3, w, h, null)
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.target)
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.textures[3], 0)
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
          throw Error('Tile exceeds graphics capacity')
      }
      if (this.source !== source) upload(0, w, h, source.data)
      upload(2, w, h, edits)
      this.source = source
      this.edit = edits
      this.region = region
    }
    for (let i = dirty ? 0 : 1; i <= 1; i++) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, i ? null : this.target)
      gl.useProgram(this.programs[i])
      const loc = (name) => this.locations[i].get(name) ?? null
      gl.uniform2f(loc('size'), w, h)
      gl.uniform2f(loc('origin'), region.left / region.width, region.top / region.height)
      gl.uniform2f(loc('span'), region.w / region.width, region.h / region.height)
      gl.uniform1f(loc('side'), side)
      if (i) {
        const { focus, lens, aperture, blades, subjectDistance } = opt
        for (const [name, value] of Object.entries({
          focus,
          lens,
          aperture,
          blades,
          subjectDistance,
          amount: opt.blur / 100,
          limitPx: maxRadius(side),
          nearBlur: opt.near / 100,
          farBlur: opt.far / 100,
          width: opt.width / 100,
          angle: (opt.rotation * Math.PI) / 180,
          highlight: opt.highlight / 100,
          swirl: opt.swirl / 100,
          aberration: opt.aberration / 100,
          plateStrength: plate?.opacity ?? 0,
        }))
          gl.uniform1f(loc(name), value)
        gl.uniform4fv(loc('planes'), [...opt.extra, 0, 0, 0, 0].slice(0, 4))
        for (const [name, value] of Object.entries({
          planeCount: opt.extra.length,
          shape: opt.shape,
          samples: opt.quality,
          mode,
        }))
          gl.uniform1i(loc(name), value)
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
    if (gl.getError() !== gl.NO_ERROR) throw Error('GPU render failed. Try a smaller image.')
    this.ready = true
    return this.canvas
  }
  dispose() {
    for (const t of this.textures) this.gl.deleteTexture(t)
    for (const p of this.programs) this.gl.deleteProgram(p)
    this.gl.deleteFramebuffer(this.target)
    this.gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
}
