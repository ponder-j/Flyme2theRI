import * as THREE from 'three';
import { groundHeightAt, outerCurbDistance, ROAD_HALF_WIDTH } from './course.js';

const HALF_DRUM_WIDTH = .92;
const HALF_DRUM_DEPTH = .53;
const FRONT_OFFSET = .96;
const MASK_SIZE = 512;
const MAP_HALF = 48;
const PIXEL = 2 * MAP_HALF / MASK_SIZE;
const COMPRESSION = .065;
const LOW_LAWN_DROP = .035;

export function drumFootprint(x, z, heading) {
  const sin = Math.sin(heading), cos = Math.cos(heading);
  return { x:x - sin * FRONT_OFFSET, z:z - cos * FRONT_OFFSET, sin, cos };
}

// Separating axes of the oriented drum and an axis-aligned object's ground footprint.
export function drumHits(drum, x, z, halfWidth, halfDepth) {
  const dx = x - drum.x, dz = z - drum.z;
  const s = Math.abs(drum.sin), c = Math.abs(drum.cos);
  return Math.abs(dx) <= halfWidth + c * HALF_DRUM_WIDTH + s * HALF_DRUM_DEPTH &&
    Math.abs(dz) <= halfDepth + s * HALF_DRUM_WIDTH + c * HALF_DRUM_DEPTH &&
    Math.abs(dx * drum.cos - dz * drum.sin) <= HALF_DRUM_WIDTH + c * halfWidth + s * halfDepth &&
    Math.abs(dx * drum.sin + dz * drum.cos) <= HALF_DRUM_DEPTH + s * halfWidth + c * halfDepth;
}

function naturalGround(x,z) {
  if (z < -21.3) return -.07;
  if (z < -15.4) return .09;
  if (z < -9) return 0;
  const inside = -outerCurbDistance(x,z) - 2 * ROAD_HALF_WIDTH;
  if (inside > 0) return inside <= 1.9 ? .12 : -.07;
  return groundHeightAt(x,z);
}

function pixelAt(v) { return Math.max(0, Math.min(MASK_SIZE - 1, Math.floor((v+MAP_HALF)/PIXEL))); }
function markAttribute(attr, first, count) {
  attr.addUpdateRange(first * attr.itemSize, count * attr.itemSize);
  attr.needsUpdate = true;
}

// A shrub's outer leaves and the tips of a grass tuft project well beyond their
// roots. Use the convex outline of the planted mesh, including its generated yaw.
function plantOutline(plant) {
  const pts=[];
  for(const {mesh,first,count} of plant.spans) {
    const p=mesh.geometry.attributes.position;
    for(let i=first;i<first+count;i++) pts.push([p.getX(i),p.getZ(i)]);
  }
  pts.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
  const distinct=pts.filter((p,i)=>!i||p[0]!==pts[i-1][0]||p[1]!==pts[i-1][1]);
  if(!distinct.length)return [];
  let minZ=Infinity,maxZ=-Infinity;
  for(const [,z] of distinct){minZ=Math.min(minZ,z);maxZ=Math.max(maxZ,z);}
  plant.x=(distinct[0][0]+distinct.at(-1)[0])/2;
  plant.z=(minZ+maxZ)/2;
  plant.halfWidth=(distinct.at(-1)[0]-distinct[0][0])/2;
  plant.halfDepth=(maxZ-minZ)/2;
  function chain(points) {
    const result=[];
    for(const p of points) {
      while(result.length>1) {
        const a=result.at(-2),b=result.at(-1);
        if((b[0]-a[0])*(p[1]-a[1])>(b[1]-a[1])*(p[0]-a[0]))break;
        result.pop();
      }
      result.push(p);
    }
    result.pop();
    return result;
  }
  return chain(distinct).concat(chain(distinct.reverse()));
}

function hitsPlant(drum,hull) {
  let left=Infinity,right=-Infinity,back=Infinity,front=-Infinity;
  for(let i=0;i<hull.length;i++) {
    const [x,z]=hull[i],next=hull[(i+1)%hull.length];
    const dx=x-drum.x,dz=z-drum.z;
    const across=dx*drum.cos-dz*drum.sin,along=dx*drum.sin+dz*drum.cos;
    left=Math.min(left,across);right=Math.max(right,across);
    back=Math.min(back,along);front=Math.max(front,along);
    const nx=z-next[1],nz=next[0]-x;
    const extent=HALF_DRUM_WIDTH*Math.abs(nx*drum.cos-nz*drum.sin)+
      HALF_DRUM_DEPTH*Math.abs(nx*drum.sin+nz*drum.cos);
    if(dx*nx+dz*nz>extent)return false;
  }
  return left<=HALF_DRUM_WIDTH&&right>=-HALF_DRUM_WIDTH&&back<=HALF_DRUM_DEPTH&&front>=-HALF_DRUM_DEPTH;
}

// The two draws share one vertex buffer. The upper surface keeps unrolled fragments,
// while its compressed copy supplies the newly lowered surface inside the track.
// Fragment masking also works on an entire lawn originally made of just two triangles.
function trackMaterial(material, texture, lowered) {
  material.onBeforeCompile = shader => {
    shader.uniforms.trackMap = { value:texture };
    shader.vertexShader = 'attribute float crushDrop; varying vec2 vTrackUV; varying float vDrop;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\n vTrackUV = position.xz / '+(MAP_HALF*2).toFixed(1)+' + 0.5; vDrop = crushDrop;' +
      (lowered ? '\n transformed.y -= max(0.0,crushDrop);' : ''));
    shader.fragmentShader = 'uniform sampler2D trackMap; varying vec2 vTrackUV; varying float vDrop;\n' + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace('#include <clipping_planes_fragment>',
      '#include <clipping_planes_fragment>\n vec4 track = texture2D(trackMap,vTrackUV); bool rolled = vDrop >= 0.0 && track.r > 0.5;\n' +
      (lowered ? 'if (!rolled) discard;' : 'if (rolled) discard;'));
    if (lowered) {
      // Packed G/B stores the axis across the drum. Fine, gently broken alignments
      // make the pressed grass read at rider height as well as in the overview.
      const pressedGrass = `
        vec2 across = track.gb*2.0-1.0;
        across *= inversesqrt(max(dot(across,across),0.001));
        vec2 field = (vTrackUV-0.5)*${(MAP_HALF*2).toFixed(1)};
        float lateral = dot(field,across), along = dot(field,vec2(-across.y,across.x));
        float fiber = lateral*5.4 + 0.14*sin(along*4.2+lateral);
        float ribs = cos(fiber*6.28318)/(1.0+fwidth(fiber)*9.0);
        float lightness = dot(diffuseColor.rgb,vec3(0.2126,0.7152,0.0722));
        diffuseColor.rgb = mix(diffuseColor.rgb, lightness*vec3(1.08,0.82,0.42),0.68)*(0.79+0.095*ribs);
      `;
      shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>',
        '#include <color_fragment>\n'+(material.userData.lawn ? pressedGrass : 'diffuseColor.rgb *= 0.84;'));
    }
  };
  material.customProgramCacheKey = () => 'campus-roller-floor-' + Number(lowered) + Number(Boolean(material.userData.lawn));
  material.needsUpdate = true;
  return material;
}

export function createCrushing(root) {
  const props = [];
  const surfaces = [];
  const pressedProps = new Set();
  let pixels,fullUpload=true;
  let active = false, texture, scanner, scannerCrushed = false;
  let lastX, lastZ, lastHeading;

  function prop(x,z,halfWidth,halfDepth,base,extraBox=null) {
    const record = {x,z,halfWidth,halfDepth,base,extraBox,spans:[],top:base};
    props.push(record);
    return record;
  }
  function plant(x,z,base) {
    const record=prop(x,z,0,0,base);
    record.plant=true;
    return record;
  }
  function register(mesh, pieces=[]) {
    // Unmarked ranges belong to the ground, curbs, paint and small ground decoration.
    const attr = mesh.geometry.getAttribute('position');
    let first = 0;
    for (const {owner,count} of pieces) {
      if (owner) {
        const previous = owner.spans.at(-1);
        if (previous?.mesh===mesh && previous.first+previous.count===first) previous.count+=count;
        else owner.spans.push({mesh,first,count});
        for(let i=first;i<first+count;i++) owner.top=Math.max(owner.top,attr.getY(i));
      }
      first+=count;
    }
    surfaces.push({mesh,pieces});
  }
  function initialize() {
    pixels=new Uint8Array(MASK_SIZE * MASK_SIZE * 4);
    texture = new THREE.DataTexture(pixels,MASK_SIZE,MASK_SIZE,THREE.RGBAFormat);
    texture.minFilter=texture.magFilter=THREE.LinearFilter;
    texture.onUpdate=()=>{fullUpload=false;};
    texture.needsUpdate=true;
    for(const obj of props) if(obj.plant)obj.hull=plantOutline(obj);
    for (const entry of surfaces) {
      const {mesh,pieces}=entry;
      const geometry=mesh.geometry, pos=geometry.getAttribute('position');
      const values=new Float32Array(pos.count);
      for(let i=0;i<pos.count;i++) {
        const y=pos.getY(i);
        values[i]=mesh.material.userData.lawn && y<0 ? LOW_LAWN_DROP : Math.max(0,y)*(1-COMPRESSION);
      }
      let first=0;
      for(const {owner,count} of pieces) {
        if(owner) values.fill(-1,first,first+count);
        first+=count;
      }
      geometry.setAttribute('crushDrop',new THREE.BufferAttribute(values,1).setUsage(THREE.DynamicDrawUsage));
      entry.original=mesh.material;
      entry.upper=trackMaterial(mesh.material.clone(),texture,false);
      entry.lower=new THREE.Mesh(geometry,trackMaterial(mesh.material.clone(),texture,true));
      entry.lower.receiveShadow=mesh.receiveShadow;
      entry.lower.renderOrder=mesh.renderOrder;
      root.add(entry.lower);
      entry.depth=trackMaterial(new THREE.MeshDepthMaterial({depthPacking:THREE.RGBADepthPacking}),texture,false);
    }
  }
  function activate() {
    if(!texture) initialize();
    for(const {mesh,upper,lower,depth} of surfaces) {
      mesh.material=upper;mesh.customDepthMaterial=depth;lower.visible=true;
    }
    active=true;
  }
  function squash(record,drum) {
    const height=Math.max(.001,record.top-record.base);
    const scale=record.plant ? Math.min(.045,.035/height) : Math.min(.105,.12/height);
    const lay=record.plant ? Math.min(.65,.19/height) : 0;
    const leanX=-drum.sin*lay,leanZ=-drum.cos*lay;
    for(const span of record.spans) {
      const {mesh,first,count}=span;
      const pos=mesh.geometry.getAttribute('position'),normal=mesh.geometry.getAttribute('normal');
      const drops=mesh.geometry.getAttribute('crushDrop');
      span.oldY=new Float32Array(count);
      if(record.plant)span.oldXZ=new Float32Array(count*2);
      span.oldNormals=normal.array.slice(3*first,3*(first+count));
      for(let j=0;j<count;j++) {
        const i=first+j,y=pos.getY(i);
        span.oldY[j]=y;
        if(record.plant) {
          const x=pos.getX(i),z=pos.getZ(i);
          span.oldXZ[j*2]=x;span.oldXZ[j*2+1]=z;
          pos.setX(i,x+leanX*(y-record.base));pos.setZ(i,z+leanZ*(y-record.base));
        }
        pos.setY(i,record.base+(record.plant ? .004 : .022)+(y-record.base)*scale);
        const nx=normal.getX(i),nz=normal.getZ(i);
        const ny=(normal.getY(i)-leanX*nx-leanZ*nz)/scale;
        const length=Math.hypot(nx,ny,nz)||1;
        normal.setXYZ(i,nx/length,ny/length,nz/length);
        drops.setX(i,Math.max(0,record.base)*(1-COMPRESSION));
      }
      for(const attr of [pos,normal,drops]) markAttribute(attr,first,count);
    }
    pressedProps.add(record);
  }
  function markTrack(drum) {
    const reach=Math.hypot(HALF_DRUM_WIDTH,HALF_DRUM_DEPTH)+PIXEL;
    const green=Math.round((drum.cos*.5+.5)*255),blue=Math.round((.5-drum.sin*.5)*255);
    const start=pixelAt(drum.x-reach),end=pixelAt(drum.x+reach);
    let dirty=false;
    for(let row=pixelAt(drum.z-reach);row<=pixelAt(drum.z+reach);row++) {
      const dz=(row+.5)*PIXEL-MAP_HALF-drum.z;
      let first=end+1,last=start-1;
      for(let col=start;col<=end;col++) {
        const dx=(col+.5)*PIXEL-MAP_HALF-drum.x;
        const across=dx*drum.cos-dz*drum.sin;
        const along=dx*drum.sin+dz*drum.cos;
        const inside=Math.min(HALF_DRUM_WIDTH-Math.abs(across),HALF_DRUM_DEPTH-Math.abs(along));
        const amount=Math.round(255*Math.max(0,Math.min(1,.5+inside/PIXEL)));
        const index=(row*MASK_SIZE+col)*4;
        if(amount<=pixels[index])continue;
        pixels[index]=amount;pixels[index+1]=green;pixels[index+2]=blue;
        first=Math.min(first,col);last=col;dirty=true;
      }
      if(last>=first&&!fullUpload)texture.addUpdateRange(4*(row*MASK_SIZE+first),4*(last-first+1));
    }
    if(dirty)texture.needsUpdate=true;
  }
  function crushAt(x,z,heading) {
    if(!active)activate();
    if(lastX===x&&lastZ===z&&lastHeading===heading) return {changed:false,scanner:scannerCrushed};
    const drum=drumFootprint(x,z,heading);
    markTrack(drum);
    lastX=x;lastZ=z;lastHeading=heading;
    let changed=false;
    for(const obj of props) {
      if(pressedProps.has(obj))continue;
      if(!drumHits(drum,obj.x,obj.z,obj.halfWidth,obj.halfDepth) &&
        !(obj.extraBox&&drumHits(drum,...obj.extraBox))) continue;
      if(obj.plant&&!hitsPlant(drum,obj.hull))continue;
      squash(obj,drum);changed=true;
      if(obj===scanner?.body) {
        scannerCrushed=true;
        scanner.head.scale.y=.08;
      }
    }
    if(scannerCrushed) scanner.head.position.y=.12+rollerGroundAt(scanner.head.position.x,scanner.head.position.z);
    return {changed,scanner:scannerCrushed};
  }
  function rollerGroundAt(x,z) {
    const base=naturalGround(x,z);
    if(!active)return base;
    // Match the bilinear mask sampled by the surface shader at the edge of a pass.
    const col=Math.max(0,Math.min(MASK_SIZE-1,(x+MAP_HALF)/PIXEL-.5));
    const row=Math.max(0,Math.min(MASK_SIZE-1,(z+MAP_HALF)/PIXEL-.5));
    const i=Math.floor(col),j=Math.floor(row),u=col-i,v=row-j;
    const nextI=Math.min(i+1,MASK_SIZE-1),nextJ=Math.min(j+1,MASK_SIZE-1);
    const a=(1-u)*pixels[(j*MASK_SIZE+i)*4]+u*pixels[(j*MASK_SIZE+nextI)*4];
    const b=(1-u)*pixels[(nextJ*MASK_SIZE+i)*4]+u*pixels[(nextJ*MASK_SIZE+nextI)*4];
    return (1-v)*a+v*b>127.5 ? base-(base<0 ? LOW_LAWN_DROP : base*(1-COMPRESSION)) : base;
  }
  function resetCrushing() {
    if(!active)return;
    for(const obj of pressedProps) for(const span of obj.spans) {
      const {mesh,first,count}=span;
      const pos=mesh.geometry.getAttribute('position'),normal=mesh.geometry.getAttribute('normal');
      const drops=mesh.geometry.getAttribute('crushDrop');
      for(let j=0;j<count;j++) {
        pos.setY(first+j,span.oldY[j]);
        if(span.oldXZ){pos.setX(first+j,span.oldXZ[j*2]);pos.setZ(first+j,span.oldXZ[j*2+1]);}
      }
      normal.array.set(span.oldNormals,first*3);
      drops.array.fill(-1,first,first+count);
      for(const attr of [pos,normal,drops])markAttribute(attr,first,count);
      delete span.oldY;delete span.oldNormals;delete span.oldXZ;
    }
    pressedProps.clear();pixels.fill(0);fullUpload=true;texture.clearUpdateRanges();texture.needsUpdate=true;
    for(const {mesh,original,lower} of surfaces) {
      mesh.material=original;mesh.customDepthMaterial=undefined;lower.visible=false;
    }
    if(scanner){scanner.head.position.y=scanner.y;scanner.head.scale.y=1;}
    scannerCrushed=false;active=false;lastX=lastZ=lastHeading=undefined;
  }
  function setMaterialVisible(material,visible) {
    material.visible=visible;
    if(texture) for(const entry of surfaces) if(entry.original===material) {
      entry.lower.material.visible=visible;
      entry.upper.visible=visible;
    }
  }
  return {prop,plant,register,crushAt,resetCrushing,rollerGroundAt,setMaterialVisible,
    setScanner(body,head){scanner={body,head,y:head.position.y};}};
}
