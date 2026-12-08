import * as THREE from 'three';
import { groundHeightAt, outerCurbDistance, ROAD_HALF_WIDTH } from './course.js';

const HALF_DRUM_WIDTH = .92;
const HALF_DRUM_DEPTH = .53;
const FRONT_OFFSET = .96;
const MASK_SIZE = 512;
const MAP_HALF = 48;
const PIXEL = 2 * MAP_HALF / MASK_SIZE;
const COMPRESSION = .065;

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
      '#include <clipping_planes_fragment>\n bool rolled = vDrop >= 0.0 && texture2D(trackMap,vTrackUV).r > 0.5;\n' +
      (lowered ? 'if (!rolled) discard;' : 'if (rolled) discard;'));
    if (lowered) shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>',
      '#include <color_fragment>\n diffuseColor.rgb *= 0.84;');
  };
  material.customProgramCacheKey = () => 'campus-roller-floor-' + Number(lowered);
  material.needsUpdate = true;
  return material;
}

export function createCrushing(root) {
  const props = [];
  const surfaces = [];
  const pressedProps = new Set();
  const pixels = new Uint8Array(MASK_SIZE * MASK_SIZE);
  let active = false, texture, scanner, scannerCrushed = false;
  let lastX, lastZ, lastHeading;

  function prop(x,z,halfWidth,halfDepth,base,extraBox=null) {
    const record = {x,z,halfWidth,halfDepth,base,extraBox,spans:[],top:base};
    props.push(record);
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
    texture = new THREE.DataTexture(pixels,MASK_SIZE,MASK_SIZE,THREE.RedFormat);
    texture.minFilter=texture.magFilter=THREE.LinearFilter;
    texture.needsUpdate=true;
    for (const entry of surfaces) {
      const {mesh,pieces}=entry;
      const geometry=mesh.geometry, pos=geometry.getAttribute('position');
      const values=new Float32Array(pos.count);
      for(let i=0;i<pos.count;i++) values[i]=Math.max(0,pos.getY(i))*(1-COMPRESSION);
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
  function squash(record) {
    const scale=Math.min(.105,.12/Math.max(.001,record.top-record.base));
    for(const span of record.spans) {
      const {mesh,first,count}=span;
      const pos=mesh.geometry.getAttribute('position'),normal=mesh.geometry.getAttribute('normal');
      const drops=mesh.geometry.getAttribute('crushDrop');
      span.oldY=new Float32Array(count);
      span.oldNormals=normal.array.slice(3*first,3*(first+count));
      for(let j=0;j<count;j++) {
        const i=first+j,y=pos.getY(i);
        span.oldY[j]=y;
        pos.setY(i,record.base+.022+(y-record.base)*scale);
        const nx=normal.getX(i),ny=normal.getY(i)/scale,nz=normal.getZ(i);
        const length=Math.hypot(nx,ny,nz)||1;
        normal.setXYZ(i,nx/length,ny/length,nz/length);
        drops.setX(i,Math.max(0,record.base)*(1-COMPRESSION));
      }
      for(const attr of [pos,normal,drops]) markAttribute(attr,first,count);
    }
    pressedProps.add(record);
  }
  function markTrack(x,z,drum) {
    const reach=2.05;
    let dirty=false;
    for(let row=pixelAt(z-reach);row<=pixelAt(z+reach);row++) {
      const dz=(row+.5)*PIXEL-MAP_HALF-z;
      for(let col=pixelAt(x-reach);col<=pixelAt(x+reach);col++) {
        const dx=(col+.5)*PIXEL-MAP_HALF-x;
        const across=dx*drum.cos-dz*drum.sin;
        const forward=-dx*drum.sin-dz*drum.cos;
        const index=row*MASK_SIZE+col;
        if(!pixels[index] && Math.abs(across)<=HALF_DRUM_WIDTH && forward>=-.60 && forward<=FRONT_OFFSET+HALF_DRUM_DEPTH) {
          pixels[index]=255;dirty=true;
        }
      }
    }
    if(dirty)texture.needsUpdate=true;
  }
  function crushAt(x,z,heading) {
    if(!active)activate();
    if(lastX===x&&lastZ===z&&lastHeading===heading) return {changed:false,scanner:scannerCrushed};
    const drum=drumFootprint(x,z,heading);
    markTrack(x,z,drum);
    lastX=x;lastZ=z;lastHeading=heading;
    let changed=false;
    for(const obj of props) {
      if(pressedProps.has(obj))continue;
      if(!drumHits(drum,obj.x,obj.z,obj.halfWidth,obj.halfDepth) &&
        !(obj.extraBox&&drumHits(drum,...obj.extraBox))) continue;
      squash(obj);changed=true;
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
    return active&&pixels[pixelAt(z)*MASK_SIZE+pixelAt(x)] ? base-Math.max(0,base)*(1-COMPRESSION) : base;
  }
  function resetCrushing() {
    if(!active)return;
    for(const obj of pressedProps) for(const span of obj.spans) {
      const {mesh,first,count}=span;
      const pos=mesh.geometry.getAttribute('position'),normal=mesh.geometry.getAttribute('normal');
      const drops=mesh.geometry.getAttribute('crushDrop');
      for(let j=0;j<count;j++)pos.setY(first+j,span.oldY[j]);
      normal.array.set(span.oldNormals,first*3);
      drops.array.fill(-1,first,first+count);
      for(const attr of [pos,normal,drops])markAttribute(attr,first,count);
      delete span.oldY;delete span.oldNormals;
    }
    pressedProps.clear();pixels.fill(0);texture.needsUpdate=true;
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
  return {prop,register,crushAt,resetCrushing,rollerGroundAt,setMaterialVisible,
    setScanner(body,head){scanner={body,head,y:head.position.y};}};
}
