// Depth-aware aperture gather. Inverse depth is relative, not metric.
export function optical(source,depth,focus,amount,aperture,shape,samples=64,options={}){
 const w=source.width,h=source.height,c=document.createElement('canvas');c.width=w;c.height=h;
 const gl=c.getContext('webgl2',{preserveDrawingBuffer:true});if(!gl)throw Error('WebGL2 unavailable');
 const vs='#version 300 es\nvoid main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0,1);}';
 const fs=`#version 300 es
 precision highp float;
 uniform sampler2D image,depth;
 uniform vec2 size,depthSize;
 uniform float focus,strength,shape,samples,nearBlur,farBlur,focalLength,highlight,focusWidth;
 uniform sampler2D mask;
 uniform vec4 extraFocus;
 uniform int focusCount;
 out vec4 color;
 float d(vec2 uv){return texture(depth,clamp(uv,0.,1.)).r;}
 vec3 rgb(vec2 uv){return texture(image,clamp(uv,0.,1.)).rgb;}
 float refined(vec2 uv){vec3 base=rgb(uv);float sum=0.,weight=0.;for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 p=uv+vec2(float(x),float(y))/depthSize;vec3 delta=rgb(p)-base;float k=exp(-dot(delta,delta)*35.-float(x*x+y*y)*.5);sum+=d(p)*k;weight+=k;}return sum/weight;}
 float coc(float z){float delta=abs(z-focus);for(int i=0;i<4;i++){if(i>=focusCount)break;delta=min(delta,abs(z-extraFocus[i]));}return max(0.,delta-focusWidth)*strength*(z>focus?nearBlur:farBlur)*focalLength;}
 void main(){vec2 uv=vec2(gl_FragCoord.x,size.y-gl_FragCoord.y)/size;float z=refined(uv);float radius=coc(z)*texture(mask,uv).r;vec3 base=rgb(uv);if(radius<.65){color=vec4(base,1);return;}vec3 sum=vec3(0);float total=0.;for(int i=0;i<128;i++){if(float(i)>=samples)break;float a=float(i)*2.39996323;float r=sqrt((float(i)+.5)/samples);float polygon=cos(3.14159265/6.)/cos(mod(a,1.04719755)-.5235988);vec2 off=vec2(cos(a),sin(a))*r*mix(1.,polygon,step(.5,shape)*(1.-step(1.5,shape)));if(shape>1.5&&shape<2.5)off.x*=.55;if(shape>2.5){off.x*=1.-.65*abs(uv.x-.5)*2.;off.y*=1.-.35*abs(uv.y-.5)*2.;}vec2 p=uv+off*radius/size;float q=d(p);float qr=coc(q)*texture(mask,p).r;float weight=smoothstep(r*radius-2.,r*radius+1.,qr)*exp(-max(0.,q-z-.035)*35.);vec3 v=rgb(p);vec3 linear=pow(v,vec3(2.2));sum+=linear*weight*(1.+highlight*pow(max(max(v.r,v.g),v.b),8.));total+=weight;}color=vec4(pow((sum+pow(base,vec3(2.2)))/(total+1.),vec3(1./2.2)),1);}`;
 function shader(type,src){const s=gl.createShader(type);gl.shaderSource(s,src);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));return s;}
 const p=gl.createProgram();gl.attachShader(p,shader(gl.VERTEX_SHADER,vs));gl.attachShader(p,shader(gl.FRAGMENT_SHADER,fs));gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));gl.useProgram(p);
 function tex(unit,name,upload){gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);upload();gl.uniform1i(gl.getUniformLocation(p,name),unit);}
 tex(0,'image',()=>gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,source));
 tex(1,'depth',()=>gl.texImage2D(gl.TEXTURE_2D,0,gl.R8,options.depthW||448,options.depthH||448,0,gl.RED,gl.UNSIGNED_BYTE,Uint8Array.from(depth,x=>Math.round(x*255))));
 tex(2,'mask',()=>gl.texImage2D(gl.TEXTURE_2D,0,gl.R8,options.maskW||448,options.maskH||448,0,gl.RED,gl.UNSIGNED_BYTE,options.mask||new Uint8Array(448*448).fill(255)));for(const [k,v] of Object.entries({nearBlur:options.near??1,farBlur:options.far??1,focalLength:options.lens??1,highlight:options.highlight??0,focusWidth:options.width??0}))gl.uniform1f(gl.getUniformLocation(p,k),v);const extra=options.extra||[];gl.uniform1i(gl.getUniformLocation(p,'focusCount'),Math.min(4,extra.length));gl.uniform4fv(gl.getUniformLocation(p,'extraFocus'),Float32Array.from([...extra.slice(0,4),0,0,0,0].slice(0,4)));gl.uniform2f(gl.getUniformLocation(p,'depthSize'),options.depthW||448,options.depthH||448);gl.uniform2f(gl.getUniformLocation(p,'size'),w,h);gl.uniform1f(gl.getUniformLocation(p,'focus'),focus);gl.uniform1f(gl.getUniformLocation(p,'strength'),amount*(options.globalSize||Math.max(w,h))*.045*1.8/aperture);gl.uniform1f(gl.getUniformLocation(p,'shape'),shape);gl.uniform1f(gl.getUniformLocation(p,'samples'),samples);gl.viewport(0,0,w,h);gl.drawArrays(gl.TRIANGLES,0,3);return c;
}
