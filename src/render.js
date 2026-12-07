import * as THREE from 'three';
import { createWorld } from './world.js';
import { createVehicle } from './vehicles.js';
import { SCAN, BARRIER_MAX_HP, SIGN_MAX_HP } from './game.js';
import { START, SIGN, crossingPoint, groundHeightAt } from './course.js';

const clamp = THREE.MathUtils.clamp;
const sunWhite = '#fffaf6';
const dark = '#283730';
const paper = '#f2f0d9';
const lime = '#d5ef64';

function paintedMarkers(scene) {
  const coords = [], paint = [];
  function quad(ax, az, bx, bz, cx, cz, dx, dz, y, tint) {
    const rgb = new THREE.Color(tint);
    for (const [x,z] of [[ax,az],[bx,bz],[cx,cz],[ax,az],[cx,cz],[dx,dz]]) {
      coords.push(x,y,z);
      paint.push(rgb.r,rgb.g,rgb.b);
    }
  }
  function stripe(z,y,width,cols,accent,place=(x,z)=>({x,z})) {
    const cell = width / cols;
    for (let row=0;row<2;row++) for (let col=0;col<cols;col++) {
      const x = -width/2 + col*cell, d = z + row*cell*.8;
      const a=place(x,d),b=place(x+cell,d),c=place(x+cell,d+cell*.8),e=place(x,d+cell*.8);
      quad(a.x,a.z,b.x,b.z,c.x,c.z,e.x,e.z,y,(row+col)%2 ? dark : accent);
    }
  }
  const startWidth=4.45, startCols=14;
  const sin=Math.sin(START.heading), cos=Math.cos(START.heading);
  stripe(-.8*startWidth/startCols,.04,startWidth,startCols,lime,(lateral,along)=>({
    x:START.x+lateral*cos+along*sin,z:START.z-lateral*sin+along*cos,
  }));
  stripe(-18.26,.11,9,22,paper);
  for (const z of [1.6, 2.35, -11.6, -10.85]) {
    const y = groundHeightAt(0,z)+.044;
    quad(-.67,z+.15,0,z-.28,0,z-.03,-.67,z+.4,y,paper);
    quad(0,z-.28,.67,z+.15,.67,z+.4,0,z-.03,y,paper);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(coords,3));
  g.setAttribute('color',new THREE.Float32BufferAttribute(paint,3));
  scene.add(new THREE.Mesh(g,new THREE.MeshBasicMaterial({vertexColors:true,side:THREE.DoubleSide})));

  const flag = document.createElement('canvas');
  flag.width=128; flag.height=80;
  const ctx=flag.getContext('2d');
  ctx.fillStyle=dark;ctx.fillRect(0,0,128,80);
  ctx.fillStyle=paper;
  for(let j=0;j<4;j++) for(let i=j%2;i<7;i+=2) ctx.fillRect(i*20,j*20,20,20);
  ctx.fillStyle=lime;ctx.fillRect(0,0,128,8);
  const cloth = new THREE.CanvasTexture(flag);
  cloth.colorSpace=THREE.SRGBColorSpace;
  const flagMat = new THREE.MeshStandardMaterial({map:cloth,side:THREE.DoubleSide,roughness:.95});
  const poleMat = new THREE.MeshStandardMaterial({color:dark});
  const footMat = new THREE.MeshStandardMaterial({color:'#e7e2cb'});
  for (const s of [-1,1]) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(.052,.069,2.37,7),poleMat);
    pole.position.set(s*4.58,1.27,-18.08);
    pole.castShadow=true;scene.add(pole);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(.17,.26,.19,8),footMat);
    base.position.set(s*4.58,.17,-18.08);base.castShadow=true;scene.add(base);
    const flagMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.08,.69,4,1),flagMat);
    flagMesh.position.set(s*5.1,2.09,-18.08);
    const pos=flagMesh.geometry.attributes.position;
    for(let i=0;i<pos.count;i++) pos.setZ(i,.1*Math.sin((pos.getX(i)*s+.54)*6));
    flagMesh.geometry.computeVertexNormals();
    flagMesh.castShadow=true;scene.add(flagMesh);
  }
}

function scannerField(scene) {
  // Test the same signed bearings as the game for each fragment. The two surfaces
  // meet at the rear curb so the stripe hugs both the lawn and the lower road.
  const uniforms = {
    origin:{value:new THREE.Vector2(SCAN.x,SCAN.z)}, direction:{value:new THREE.Vector2(1,0)},
    radius:{value:SCAN.radius}, cosine:{value:Math.cos(SCAN.halfAngle)},
    highlight:{value:new THREE.Color('#ffb04d')}, warning:{value:new THREE.Color('#ff8d3d')},
  };
  const mat=new THREE.ShaderMaterial({
    transparent:true,depthWrite:false,uniforms,
    vertexShader:`
      varying vec2 floorXZ;
      void main(){
        vec4 p=modelMatrix*vec4(position,1.0);
        floorXZ=p.xz;
        gl_Position=projectionMatrix*viewMatrix*p;
      }`,
    fragmentShader:`
      varying vec2 floorXZ;
      uniform vec2 origin, direction;
      uniform float radius, cosine;
      uniform vec3 highlight, warning;
      void main(){
        vec2 delta=floorXZ-origin;
        float r=length(delta);
        float side=dot(delta,direction)-r*cosine;
        if(side<0.0 || r>radius) discard;
        float edge=1.0-smoothstep(.008,.053,side);
        float rim=1.0-smoothstep(.04,.15,radius-r);
        float trace=max(edge,rim);
        float inner=1.0-smoothstep(.0,.07,abs(r-radius*.66));
        gl_FragColor=vec4(mix(warning,highlight,trace), .34+.50*trace+.09*inner);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  for(const [lo,hi,y] of [[-14,-9,.038],[-9,4.3,.274]]) {
    const mesh=new THREE.Mesh(new THREE.PlaneGeometry(18.1,hi-lo),mat);
    mesh.rotation.x=-Math.PI/2;mesh.position.set(SCAN.x,y,(hi+lo)*.5);
    mesh.renderOrder=2;scene.add(mesh);
  }
  return angle=>uniforms.direction.value.set(Math.cos(angle),Math.sin(angle));
}

function contactShadow(scene) {
  const c=document.createElement('canvas');c.width=c.height=64;
  const ctx=c.getContext('2d'), gradient=ctx.createRadialGradient(32,32,0,32,32,31);
  gradient.addColorStop(0,'rgba(25,38,30,.83)');gradient.addColorStop(.36,'rgba(25,38,30,.58)');
  gradient.addColorStop(1,'rgba(25,38,30,0)');ctx.fillStyle=gradient;ctx.fillRect(0,0,64,64);
  const texture=new THREE.CanvasTexture(c);texture.colorSpace=THREE.SRGBColorSpace;
  const mat=new THREE.MeshBasicMaterial({map:texture,transparent:true,depthWrite:false});
  const mesh=new THREE.Mesh(new THREE.PlaneGeometry(1.48,2.65),mat);
  mesh.rotation.order='YXZ';
  mesh.rotation.x=-Math.PI/2;mesh.renderOrder=3;scene.add(mesh);
  return mesh;
}

function directionMarker(scene) {
  const shape=new THREE.Shape();
  shape.moveTo(0,.29);shape.lineTo(.32,-.03);shape.lineTo(.32,-.19);
  shape.lineTo(0,.076);shape.lineTo(-.32,-.19);shape.lineTo(-.32,-.03);shape.closePath();
  const geometry=new THREE.ShapeGeometry(shape).rotateX(-Math.PI/2);
  const marker=new THREE.Group();
  const edge=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({color:dark}));
  const face=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({color:lime}));
  face.scale.set(.80,1,.7);face.position.y=.005;
  marker.add(edge,face);scene.add(marker);
  return marker;
}

function drawGarage(renderer) {
  const studio=new THREE.Scene();
  studio.add(new THREE.HemisphereLight('#f8fcf1','#b2b5a0',1.6));
  const light=new THREE.DirectionalLight(sunWhite,2.45);
  light.position.set(3,7,-2);studio.add(light);
  const w=320,h=194;
  const camera=new THREE.OrthographicCamera(-1.16,1.16,1.16*h/w,-1.16*h/w,.1,20);
  renderer.setPixelRatio(1);renderer.setSize(w,h,false);
  renderer.setClearColor(0,0);
  for (const kind of ['bike','scooter']) {
    const dest=document.getElementById(kind+'-art');
    if(!dest) continue;
    const {group}=createVehicle(kind,{rider:false});
    studio.add(group);
    const offset=kind==='bike'?.53:.58;
    camera.position.set(4,1.65,-1.72);
    camera.lookAt(0,offset,0);
    renderer.render(studio,camera);
    const image=new Image();image.alt='';image.width=w;image.height=h;
    image.src=renderer.domElement.toDataURL('image/png');
    dest.replaceChildren(image);
    studio.remove(group);
    group.traverse(o=>o.geometry?.dispose());
  }
}

function makeChips(scene) {
  const count=32;
  const rock=new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1,0),
    new THREE.MeshStandardMaterial({roughness:1}),count);
  rock.frustumCulled=false;rock.count=0;scene.add(rock);
  const items=[], dummy=new THREE.Object3D(), color=new THREE.Color();
  function emit(x,y,z,broken,isSign=false) {
    for(let j=0;j<(broken?13:4);j++) {
      if(items.length>=count)items.shift();
      const a=Math.random()*Math.PI*2, v=.5+Math.random()*2.5;
      items.push({x:x+(Math.random()-.5)*(isSign?SIGN.width*.8:.48),y:y+Math.random()*.23,
        z:z+(Math.random()-.5)*.31,vx:Math.cos(a)*v,vy:1.1+Math.random()*1.7,
        vz:Math.sin(a)*v,life:.72+Math.random()*.38,size:.06+Math.random()*(broken?.13:.07),
        tint:isSign?['#396687','#5984a0','#ced2c2'][j%3]:'#b4b5a4',isSign,a});
    }
  }
  function step(dt) {
    for(let i=items.length-1;i>=0;i--) {
      const p=items[i];
      p.life-=dt;
      if(p.life<=0) {items.splice(i,1);continue;}
      p.x+=p.vx*dt;p.z+=p.vz*dt;p.vy-=8*dt;
      const floor=groundHeightAt(p.x,p.z)+.034;
      p.y=Math.max(floor,p.y+p.vy*dt);p.a+=dt*4;
      if(p.y<=floor+.001){p.vx*=.8;p.vz*=.8;}
    }
    rock.count=items.length;
    for(let i=0;i<items.length;i++){
      const p=items[i];
      dummy.position.set(p.x,p.y,p.z);dummy.rotation.set(p.a,p.a*.5,0);
      dummy.scale.setScalar(p.size*Math.min(1,p.life*5));
      if(p.isSign) {dummy.scale.x*=1.55;dummy.scale.y*=1.12;dummy.scale.z*=.3;}
      dummy.updateMatrix();
      rock.setMatrixAt(i,dummy.matrix);
      rock.setColorAt(i,color.set(p.tint));
    }
    if(items.length) {rock.instanceMatrix.needsUpdate=true;rock.instanceColor.needsUpdate=true;}
  }
  return {emit,step,clear(){items.length=0;rock.count=0;}};
}

function crackMarks(barriers) {
  const material=new THREE.LineBasicMaterial({color:'#52544b'});
  return barriers.map(block=>{
    const points=[[.13,.63,-.09],[.06,.65,.1],[.10,.64,.27],[-.025,.48,.3],
      [.035,.39,.30],[-.12,.22,.30],[-.11,.12,.30]].map(p=>new THREE.Vector3(...p));
    const geometry=new THREE.BufferGeometry().setFromPoints(points);
    const crack=new THREE.Line(geometry,material);
    crack.visible=false;block.add(crack);
    return crack;
  });
}

export function createView({canvas,state,riderTag,finishTag,onReady}) {
  const renderer=new THREE.WebGLRenderer({canvas,antialias:true,alpha:true,powerPreference:'high-performance'});
  renderer.outputColorSpace=THREE.SRGBColorSpace;
  drawGarage(renderer);
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=THREE.PCFShadowMap;
  // Trees and architecture are static. Re-bake only when a stone changes visibility.
  renderer.shadowMap.autoUpdate=false;
  renderer.shadowMap.needsUpdate=true;
  const scene=new THREE.Scene();
  scene.background=new THREE.Color('#cad8bb');
  const camera=new THREE.OrthographicCamera(-20,20,12,-12,.2,180);
  scene.add(new THREE.HemisphereLight('#dcefff','#a7afac',1.85));
  const sunlight=new THREE.DirectionalLight(sunWhite,2.37);
  sunlight.position.set(-24,42,21);
  sunlight.target.position.set(0,0,-6);scene.add(sunlight,sunlight.target);
  sunlight.castShadow=true;
  const shadow=sunlight.shadow;
  shadow.mapSize.set(2048,2048);
  Object.assign(shadow.camera,{left:-38,right:38,top:40,bottom:-40,near:1,far:110});
  shadow.bias=-.00020;shadow.normalBias=.035;
  const world=createWorld(scene);
  paintedMarkers(scene);
  const rotateScan=scannerField(scene), contact=contactShadow(scene), cracks=crackMarks(world.barriers);
  const walkerShadow=contact.clone();
  walkerShadow.scale.set(.72,.45,1);scene.add(walkerShadow);
  const marker=directionMarker(scene);
  const mapLocator=new THREE.Mesh(new THREE.RingGeometry(1.02,1.19,32).rotateX(-Math.PI/2),
    new THREE.MeshBasicMaterial({color:lime,transparent:true,opacity:.85,depthWrite:false}));
  mapLocator.renderOrder=4;scene.add(mapLocator);
  const scratch=new THREE.Line(new THREE.BufferGeometry().setFromPoints(
    [[-.22,1.34],[.04,1.12],[-.025,1.02],[.20,.85],[.14,.81],[.3,.68]]
      .map(([x,y])=>new THREE.Vector3(x,y,.105))),
    new THREE.LineBasicMaterial({color:'#afd1d5'}));
  world.sign.add(scratch);
  const chips=makeChips(scene);
  const vehicles={bike:createVehicle('bike'),scooter:createVehicle('scooter')};
  for(const {group} of Object.values(vehicles)) {
    scene.add(group);
    group.scale.setScalar(1.18);
    group.traverse(o=>{if(o.isMesh)o.castShadow=false;});
  }
  const shake=Array(7).fill(0);
  const look=new THREE.Vector3(), nextLook=new THREE.Vector3(), direction=new THREE.Vector3();
  const nextDirection=new THREE.Vector3(), projection=new THREE.Vector3();
  const overviewLook=new THREE.Vector3(), overviewDirection=new THREE.Vector3();
  let overviewHalf=16;
  // Fit the approach, building and pedestrian crossing as distinct landmarks.
  // Screen-space bounds avoid dropping the starting rider on portrait viewports.
  const anchors=[
    [START.x-2.25,0,START.z+1],[START.x+2.25,1.95,START.z],
    [-5.5,.24,4.8],[SIGN.x,SIGN.height,SIGN.z],[-4.7,2.45,-18],[4.7,2.45,-18],
    [-3.1,7.9,-23],[5.9,7.9,-23],
    ...[0,13].map(along=>{const p=crossingPoint(1.85,along);return [p.x,0,p.z];}),
  ].map(p=>new THREE.Vector3(...p));
  let topDown=false, width=1,height=1,halfHeight=16,first=true;
  let accum=0,dirty=true,signShake=0;

  function resize() {
    const bounds=canvas.getBoundingClientRect();
    width=Math.max(1,Math.round(bounds.width));height=Math.max(1,Math.round(bounds.height));
    renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,1.45,Math.sqrt(1450000/(width*height))));
    renderer.setSize(width,height,false);
    const aspect=width/height, wide=clamp((aspect-.95)/1.1,0,1);
    overviewDirection.set(.29+wide*.76,.91,.99).normalize();
    const horizontal=new THREE.Vector3(overviewDirection.z,0,-overviewDirection.x).normalize();
    const vertical=new THREE.Vector3().crossVectors(overviewDirection,horizontal).normalize();
    const xs=anchors.map(p=>p.dot(horizontal)),ys=anchors.map(p=>p.dot(vertical));
    const left=Math.min(...xs),right=Math.max(...xs),lo=Math.min(...ys),hi=Math.max(...ys);
    overviewLook.copy(horizontal).multiplyScalar((left+right)*.5)
      .addScaledVector(vertical,(lo+hi)*.5)
      .addScaledVector(overviewDirection,2);
    overviewHalf=Math.max((hi-lo)*.5+2.0,(right-left)*.5/aspect+2.1);
    dirty=true;
  }
  function project(tag,x,y,z,visible) {
    if(!tag)return;
    projection.set(x,y,z).project(camera);
    const tx=(projection.x*.5+.5)*width, ty=(-projection.y*.5+.5)*height;
    const fits=tx>35 && tx<width-35 && ty>32 && ty<height-4 && !(tx<102&&ty<67);
    tag.style.visibility=visible&&fits?'visible':'hidden';
    if(visible&&fits)tag.style.transform='translate('+Math.round(tx)+'px,'+Math.round(ty)+'px) translate(-50%,calc(-100% - 5px))';
  }
  function cameraPose(dt) {
    const aspect=width/height;
    const close=state.phase!=='ready'&&!topDown;
    let targetHalf;
    if(topDown) {
      nextLook.set(START.x*.22,0,(START.z-18)/2);nextDirection.set(.008,1,.06);
      targetHalf=Math.max((START.z+18)*.5+4.5,(8.5+Math.abs(START.x)*.22)/aspect);
      if(state.phase!=='ready') {
        // Keep north fixed, panning only when the rider leaves the central area.
        const dx=state.x-nextLook.x,dz=state.z-nextLook.z;
        const safeX=targetHalf*aspect*.64, safeZ=targetHalf*.64;
        nextLook.x+=dx-clamp(dx,-safeX,safeX);
        nextLook.z+=dz-clamp(dz,-safeZ,safeZ);
      }
    } else if(close) {
      const heading=state.heading??START.heading;
      const lead=1.15+Math.min(state.speed,30)*.092;
      nextLook.set(state.x-Math.sin(heading)*lead,1.05,state.z-Math.cos(heading)*lead);
      nextDirection.set(.32,.72,.93);
      targetHalf=Math.max(7.1,7.75/aspect);
    } else {
      nextLook.copy(overviewLook);nextDirection.copy(overviewDirection);
      targetHalf=overviewHalf;
    }
    nextDirection.normalize();
    if(first) {
      look.copy(nextLook);direction.copy(nextDirection);halfHeight=targetHalf;first=false;
    } else {
      const ease=1-Math.exp(-4.5*dt);
      look.lerp(nextLook,ease);direction.lerp(nextDirection,ease).normalize();
      halfHeight=THREE.MathUtils.lerp(halfHeight,targetHalf,ease);
    }
    camera.position.copy(direction).multiplyScalar(71).add(look);camera.lookAt(look);
    camera.top=halfHeight;camera.bottom=-halfHeight;camera.right=halfHeight*aspect;camera.left=-camera.right;
    camera.updateProjectionMatrix();camera.updateMatrixWorld();
  }
  function effect(name,data={}) {
    dirty=true;
    if(name==='strike'||name==='break') {
      shake[data.index]=.22;
      chips.emit(data.index-3,.68,-2.7,name==='break');
    }
    if(name==='sign-strike'||name==='sign-break') {
      signShake=.24;
      chips.emit(SIGN.x,groundHeightAt(SIGN.x,SIGN.z)+SIGN.height*.66,SIGN.z,name==='sign-break',true);
    }
    if(['break','sign-break','start','reset'].includes(name)) renderer.shadowMap.needsUpdate=true;
    if(name==='start'||name==='reset') {chips.clear();shake.fill(0);signShake=0;}
  }
  function render(dt=0,time=0,steer=0) {
    accum+=Math.min(dt,.25);
    if(!dirty&&!first&&accum<(state.phase==='playing'?1/60:1/25))return;
    const step=accum;
    accum=0;dirty=false;
    cameraPose(step);
    const move=state.phase==='playing'?step:0;
    const v=vehicles[state.vehicle];
    vehicles.bike.group.visible=state.vehicle==='bike';vehicles.scooter.group.visible=state.vehicle==='scooter';
    v.group.position.set(state.x,state.y+.026,state.z);
    v.group.rotation.y=state.heading??START.heading;
    v.update(state.speed,move,time,steer,state.pushing);
    const heading=v.group.rotation.y;
    marker.visible=state.phase==='playing';
    if(marker.visible) {
      const x=state.x-Math.sin(heading)*1.66,z=state.z-Math.cos(heading)*1.66;
      marker.position.set(x,groundHeightAt(x,z)+.064,z);marker.rotation.y=heading;
      marker.scale.setScalar(topDown?1.5:1);
    }
    mapLocator.visible=topDown&&marker.visible;
    if(mapLocator.visible)mapLocator.position.set(state.x,groundHeightAt(state.x,state.z)+.061,state.z);
    const lift=state.flightHeight||0;
    contact.position.set(state.x+lift*.18,groundHeightAt(state.x,state.z)+.052,state.z-lift*.12);
    contact.rotation.y=v.group.rotation.y;
    walkerShadow.visible=Boolean(state.pushing);
    if(walkerShadow.visible) {
      const x=state.x+Math.cos(v.group.rotation.y)*.71;
      const z=state.z-Math.sin(v.group.rotation.y)*.71;
      walkerShadow.position.set(x,groundHeightAt(x,z)+.053,z);
      walkerShadow.rotation.y=v.group.rotation.y;
    }
    contact.material.opacity=.81-lift*.15;
    contact.scale.setScalar(1+lift*.13);
    rotateScan(state.scanAngle);
    world.scanner.rotation.y=Math.PI/2-state.scanAngle;
    for(let i=0;i<7;i++) {
      const block=world.barriers[i],hp=state.barrierHP[i];
      block.visible=hp>0;cracks[i].visible=hp<BARRIER_MAX_HP&&hp>0;
      cracks[i].geometry.setDrawRange(0,Math.min(7,2+(BARRIER_MAX_HP-hp)*2));
      shake[i]=Math.max(0,shake[i]-move);
      block.rotation.z=shake[i]*.36*Math.cos(shake[i]*76);
    }
    world.sign.visible=state.signHP>0;
    scratch.visible=state.signHP<SIGN_MAX_HP;
    scratch.geometry.setDrawRange(0,state.signHP===SIGN_MAX_HP-1?3:6);
    signShake=Math.max(0,signShake-move);
    world.sign.rotation.z=.055*(SIGN_MAX_HP-state.signHP)+signShake*.65*Math.sin(signShake*65);
    chips.step(move);
    renderer.render(scene,camera);
    project(riderTag,state.x,state.y+2.15,state.z,state.phase==='ready');
    project(finishTag,0,.68,-18,state.phase==='ready'||state.phase==='playing');
  }
  resize();render();onReady?.();
  const observer=new ResizeObserver(resize);observer.observe(canvas);
  return {
    render,resize,effect,
    toggleView(){topDown=!topDown;dirty=true;return topDown;},
  };
}
