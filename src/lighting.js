import * as THREE from 'three';

const shanghaiHour = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Shanghai', hour: '2-digit', hourCycle: 'h23', numberingSystem: 'latn',
});

export function shanghaiLightPeriod(instant = Date.now()) {
  const hour = Number(shanghaiHour.format(instant));
  return hour >= 6 && hour < 18 ? 'day' : 'night';
}

function paintedSky(night) {
  const canvas=document.createElement('canvas');
  canvas.width=2048;canvas.height=512;
  const ctx=canvas.getContext('2d'), gradient=ctx.createLinearGradient(0,0,0,272);
  const palette=night?['#09152c','#172c4b','#344962','#485d70']:['#78a9ce','#a8cde0','#d2e3e6','#e2ebe5'];
  [0,.55,.91,1].forEach((stop,i)=>gradient.addColorStop(stop,palette[i]));
  ctx.fillStyle=gradient;ctx.fillRect(0,0,2048,512);
  if(night) {
    // Pin the stars and small moon in the same sky for every rider and replay.
    let seed=1701;
    const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
    for(let i=0;i<520;i++) {
      const x=random()*2048,y=4+random()*223,r=.42+random()*.83;
      ctx.fillStyle='rgba(226,237,244,'+(.23+random()*.57)+')';
      ctx.beginPath();ctx.ellipse(x,y,r,r*.46,0,0,Math.PI*2);ctx.fill();
    }
    const x=1631,y=213,light=ctx.createRadialGradient(x,y,1,x,y,23);
    light.addColorStop(0,'rgba(230,238,245,.63)');light.addColorStop(.31,'rgba(204,221,238,.19)');
    light.addColorStop(1,'rgba(178,210,240,0)');ctx.fillStyle=light;ctx.fillRect(x-23,y-23,46,46);
    ctx.fillStyle='#e4e9dc';ctx.beginPath();ctx.ellipse(x,y,5.9,3.1,0,0,Math.PI*2);ctx.fill();
  }
  ctx.fillStyle=night?'rgba(124,144,161,.14)':'rgba(250,250,240,.48)';
  for(const [x,y,w] of [[120,195,79],[389,153,135],[692,205,76],[1090,172,139],[1436,196,86],[1770,153,102]]) {
    ctx.beginPath();ctx.moveTo(x,y);ctx.bezierCurveTo(x+w*.12,y-4,x+w*.18,y-10,x+w*.28,y-5);
    ctx.bezierCurveTo(x+w*.37,y-13,x+w*.58,y-17,x+w*.67,y-7);
    ctx.bezierCurveTo(x+w*.77,y-8,x+w*.92,y-3,x+w,y);
    ctx.bezierCurveTo(x+w*.71,y+3,x+w*.19,y+3,x,y);ctx.fill();
  }
  const texture=new THREE.CanvasTexture(canvas);
  texture.colorSpace=THREE.SRGBColorSpace;
  return texture;
}

// The colonnade, office panes and streetlamp lenses already have painted faces.
// Reuse their exact positions so even a building flattened by the roller keeps
// its glass attached. No extra geometry is generated for individual windows.
function campusWindows(root) {
  const result=new THREE.Group(), src=new THREE.Color();
  const key=(r,g,b)=>(Math.round(r*255)<<16)|(Math.round(g*255)<<8)|Math.round(b*255);
  const colors=new Map();
  for(const [kind,paints] of Object.entries({
    glass:['#387281','#468590','#275969','#4a8795','#396e7d','#50818b','#477989','#537680','#4a717b','#668381'],
    glassBase:['#245564','#2c5668','#305d6d'],
    lamp:['#f8e5b0'],
  }))for(const tint of paints){src.set(tint);colors.set(key(src.r,src.g,src.b),kind);}
  const materials=['#c29a70','#86a9b1','#658192','#f9dfaa'].map(color=>
    new THREE.MeshBasicMaterial({color,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1}));
  const fixtures=[];
  root.traverse(mesh=>{
    const geometry=mesh.geometry;
    if(!geometry||geometry.index||!geometry.attributes.color||!mesh.material.isMeshStandardMaterial)return;
    const pos=geometry.attributes.position,tint=geometry.attributes.color;
    const buckets=[[],[],[],[]];
    for(let i=0,end=0;i<pos.count;i=end) {
      const paint=key(tint.getX(i),tint.getY(i),tint.getZ(i));
      end=i+3;
      const kind=colors.get(paint);
      if(!kind)continue;
      // Treat one pane as one room, including both triangles on its front face.
      while(end<pos.count&&key(tint.getX(end),tint.getY(end),tint.getZ(end))===paint)end+=3;
      let x=0,y=0,z=0;
      for(let j=i;j<end;j++){x+=pos.getX(j);y+=pos.getY(j);z+=pos.getZ(j);}
      x/=end-i;y/=end-i;z/=end-i;
      let shade;
      if(kind==='lamp'&&y>3) {
        shade=3;
        fixtures.push({x,y,z,pos,index:i});
      } else if(kind!=='lamp'&&y>.45&&(z<-24||(x<-10&&x>-22&&z<2&&z>-8))) {
        if(kind==='glassBase')shade=2;
        else {
          const room=Math.abs(Math.round(x/2.6)+Math.round(z/4)*3+Math.floor((y+.55)/3));
          if(room%7===1)continue;
          shade=room%4===0?1:0;
        }
      } else continue;
      for(let j=i;j<end;j++)buckets[shade].push(j);
    }
    if(!buckets.some(indices=>indices.length))return;
    const overlay=new THREE.BufferGeometry();
    overlay.setAttribute('position',pos);
    let offset=0;
    buckets.forEach((indices,index)=>{
      if(indices.length)overlay.addGroup(offset,indices.length,index);
      offset+=indices.length;
    });
    overlay.setIndex(buckets.flat());
    const panes=new THREE.Mesh(overlay,materials);
    panes.matrixAutoUpdate=false;panes.matrix.copy(mesh.matrix);
    result.add(panes);
  });
  root.add(result);
  return {faces:result,fixtures};
}

function streetLighting(scene,fixtures) {
  // Reuse the two nearest existing street fixtures as actual warm downlights.
  // Limit the active light count even when the whole avenue is in view.
  const lights=Array.from({length:2},()=>{
    const light=new THREE.SpotLight('#ffd49a',0,12,1.05,.84,2);
    scene.add(light,light.target);return light;
  });
  return (x,z,night)=>{
    let first,second,firstDistance=Infinity,secondDistance=Infinity;
    if(night)for(const fixture of fixtures) {
      if(fixture.pos.getY(fixture.index)<2.5)continue;
      const d=(fixture.x-x)**2+(fixture.z-z)**2;
      if(d<firstDistance) {
        second=first;secondDistance=firstDistance;first=fixture;firstDistance=d;
      } else if(d<secondDistance){second=fixture;secondDistance=d;}
    }
    [first,second].forEach((fixture,i)=>{
      const light=lights[i];light.visible=Boolean(fixture);
      if(fixture) {
        light.intensity=85;
        light.position.set(fixture.x,fixture.y-.11,fixture.z);
        light.target.position.set(fixture.x,.1,fixture.z);
      }
    });
  };
}

function vehicleLamps(vehicles) {
  const lamps=[];
  const shell=new THREE.MeshStandardMaterial({color:'#26363c',roughness:.75});
  const lens=new THREE.MeshBasicMaterial({color:'#ffe9b0'});
  for(const [kind,vehicle] of Object.entries(vehicles)) {
    const roller=kind==='roller',bike=kind==='bike';
    // The two-wheelers lean around their chassis; the roller has a rigid cab.
    const chassis=roller?vehicle.group:vehicle.group.children[0];
    const positions=roller?[[-.62,.94,-1.225],[.62,.94,-1.225]]:
      bike?[[0,.996,-.608]]:[[0,1.023,-.574]];
    for(const [x,y,z] of positions) {
      const mount=new THREE.Group();mount.position.set(x,y,z);chassis.add(mount);
      if(bike) {
        const housing=new THREE.Mesh(new THREE.CylinderGeometry(.059,.055,.135,12).rotateX(-Math.PI/2),shell);
        housing.position.z=.054;mount.add(housing);
      }
      const face=roller?new THREE.Mesh(new THREE.BoxGeometry(.139,.096,.014),lens):
        new THREE.Mesh(new THREE.SphereGeometry(1,12,8),lens);
      if(!roller)face.scale.set(bike?.052:.093,bike?.046:.038,.012);
      face.position.z=-.012;mount.add(face);
      const spot=new THREE.SpotLight(roller?'#ffe9bf':'#fff2cd',0,roller?27:23,bike?.51:.54,.56,2);
      spot.position.z=-.036;
      spot.target.position.set(roller?x*.22:0,-1.02,-5.2);
      mount.add(spot,spot.target);
      lamps.push({spot,day:roller?20:bike?12:18,night:roller?155:bike?143:183});
    }
  }
  return night=>{
    lens.color.set(night?'#ffefc0':'#fff3d0');
    for(const lamp of lamps)lamp.spot.intensity=night?lamp.night:lamp.day;
  };
}

export function createCampusLighting({scene,renderer,vehicles,worldRoot,onTimeChange,now=Date.now}) {
  const textures={day:paintedSky(false),night:paintedSky(true)};
  const dome=new THREE.Mesh(new THREE.SphereGeometry(133,32,20),
    new THREE.MeshBasicMaterial({map:textures.day,side:THREE.BackSide,depthWrite:false,fog:false}));
  dome.frustumCulled=false;dome.renderOrder=-100;scene.add(dome);
  const fill=new THREE.HemisphereLight();
  const key=new THREE.DirectionalLight();
  key.castShadow=true;key.target.position.set(0,0,-6);
  key.shadow.mapSize.set(2048,2048);
  Object.assign(key.shadow.camera,{left:-38,right:38,top:40,bottom:-40,near:1,far:110});
  key.shadow.bias=-.00020;key.shadow.normalBias=.035;
  scene.add(fill,key,key.target);
  const haze=new THREE.Fog('#e0eae4',42,116);
  scene.fog=haze;scene.background=new THREE.Color();
  const windows=campusWindows(worldRoot);
  const setStreet=streetLighting(scene,windows.fixtures),setLamps=vehicleLamps(vehicles);
  let lastMinute, period;
  function refreshClock() {
    const timestamp=Number(now()),minute=Math.floor(timestamp/60000);
    if(minute===lastMinute)return;
    lastMinute=minute;
    const next=shanghaiLightPeriod(timestamp);
    if(next===period)return;
    period=next;
    const night=period==='night';
    fill.color.set(night?'#a0c2ec':'#dcefff');
    fill.groundColor.set(night?'#77849c':'#a7afac');
    fill.intensity=night?.57:1.85;
    key.color.set(night?'#afc9ed':'#fffaf6');
    key.intensity=night?.57:2.37;
    key.position.set(night?21:-24,night?29:42,night?-12:21);
    scene.background.set(night?'#34435a':'#cad8bb');
    haze.color.set(night?'#40566c':'#e0eae4');
    dome.material.map=textures[period];windows.faces.visible=night;setLamps(night);
    renderer.shadowMap.needsUpdate=true;
    onTimeChange?.(period);
  }
  refreshClock();
  return function update(position,lens,rider) {
    // The first visible frame after suspension also reads the current wall clock.
    refreshClock();
    const night=period==='night';
    dome.visible=lens>.025;dome.position.copy(position);
    haze.near=THREE.MathUtils.lerp(300,night?29:42,lens);
    haze.far=THREE.MathUtils.lerp(500,night?91:116,lens);
    setStreet(rider.x,rider.z,night);
  };
}
