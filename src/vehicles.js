import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const color = {
  tire: '#243137', rubber: '#324147', metal: '#a3afaa', spoke: '#aebcb3',
  alloy: '#728a88', dark: '#243f48', lime: '#dcf030', yellow: '#ffdc48',
  teal: '#5cb7ae', deepTeal: '#337c79', cream: '#faf1cf', seat: '#304048',
  skin: '#c78563', hair: '#453938', jacket: '#ea6243', jacketShade: '#bc4835',
  pants: '#354d5a', shoe: '#f6e4be', pack: '#263f50', strap: '#555d54',
};
const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78 });
const up = new THREE.Vector3(0, 1, 0);
const point = (p) => new THREE.Vector3(...p);

// Rigid painted parts share one mesh so the tiny spokes and frame details are inexpensive.
export function parts() {
  const pieces = [];
  function add(geometry, tint) {
    if (geometry.index) {
      const original = geometry;
      geometry = original.toNonIndexed();
      original.dispose();
    }
    geometry.deleteAttribute('uv');
    const paint = new THREE.Color(tint);
    const data = new Float32Array(geometry.attributes.position.count * 3);
    for (let i = 0; i < data.length; i += 3) paint.toArray(data, i);
    geometry.setAttribute('color', new THREE.BufferAttribute(data, 3));
    pieces.push(geometry);
  }
  function box(p, size, tint, rotation = 0) {
    add(new THREE.BoxGeometry(...size).rotateX(rotation).translate(...p), tint);
  }
  function oval(p, radii, tint, rotation = 0) {
    add(new THREE.SphereGeometry(1, 12, 9).scale(...radii).rotateX(rotation).translate(...p), tint);
  }
  function pipe(a, b, r, tint, endRadius = r, sides = 8) {
    const from = point(a), to = point(b);
    const direction = to.clone().sub(from);
    const length = direction.length();
    if (length < 0.00001) return;
    const shape = new THREE.CylinderGeometry(endRadius, r, length, sides);
    shape.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, direction.normalize()));
    add(shape.translate(...from.lerp(to, .5).toArray()), tint);
  }
  function ring(p, radius, tube, tint, segments = 32) {
    add(new THREE.TorusGeometry(radius, tube, 7, segments).rotateY(Math.PI / 2).translate(...p), tint);
  }
  function sidePanel(points, width, tint, bevel = .016) {
    const shape = new THREE.Shape(points.map(([z, y]) => new THREE.Vector2(z, y)));
    const geometry = new THREE.ExtrudeGeometry(shape, {
      depth: width, bevelEnabled: bevel > 0, bevelSegments: 2,
      bevelSize: bevel, bevelThickness: bevel, curveSegments: 5,
    });
    add(geometry.rotateY(-Math.PI / 2).translate(width / 2, 0, 0), tint);
  }
  function finish(parent) {
    const merged = mergeGeometries(pieces);
    for (const geometry of pieces) geometry.dispose();
    const mesh = new THREE.Mesh(merged, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent?.add(mesh);
    return mesh;
  }
  return { box, oval, pipe, ring, sidePanel, finish };
}

function wheel(parent, y, z, electric) {
  const group = new THREE.Group();
  group.position.set(0, y, z);
  parent.add(group);
  const p = parts();
  const tireRadius = electric ? .051 : .029;
  const rimRadius = y - tireRadius * 1.78;
  p.ring([0, 0, 0], y - tireRadius, tireRadius, color.tire, 40);
  p.ring([0, 0, 0], rimRadius, electric ? .023 : .014, color.alloy, 36);
  p.pipe([-.05, 0, 0], [.05, 0, 0], electric ? .066 : .028, color.metal);
  for (let i = 0; i < (electric ? 7 : 16); i++) {
    const angle = Math.PI * 2 * i / (electric ? 7 : 16);
    const offset = i % 2 ? -.026 : .026;
    p.pipe([offset, .027 * Math.cos(angle - .7), .027 * Math.sin(angle - .7)],
      [0, rimRadius * Math.cos(angle), rimRadius * Math.sin(angle)],
      electric ? .018 : .005, electric ? color.alloy : color.spoke);
  }
  if (!electric) p.box([.016, .075, rimRadius * .7], [.014, .025, .06], color.yellow);
  p.finish(group);
  return group;
}

function buildBicycle(root) {
  const p = parts();
  const rear = [0, .355, .61], front = [0, .355, -.61];
  const crank = [0, .365, .025], seatJoint = [0, .862, .193];
  const head = [0, .835, -.443], neck = [0, .72, -.479];
  p.pipe(crank, seatJoint, .04, color.lime);
  p.pipe(crank, neck, .047, color.lime, .039);
  p.pipe(seatJoint, head, .034, color.lime, .029);
  p.pipe(neck, head, .047, color.lime);
  p.pipe([0, .62, -.289], [0, .67, -.36], .043, color.dark);
  p.pipe([0, .803, .177], [0, .948, .218], .023, color.alloy);
  p.oval([0, .955, .19], [.109, .042, .152], color.seat, .045);
  for (const side of [-1, 1]) {
    const axle = [side * .065, rear[1], rear[2]];
    p.pipe(axle, [side * .034, seatJoint[1], seatJoint[2]], .018, color.lime);
    p.pipe(axle, [side * .044, crank[1], crank[2]], .021, color.lime);
    p.pipe([side * .063, front[1], front[2]], [side * .046, .713, -.485], .021, color.dark, .026);
  }
  p.ring([.066, crank[1], crank[2]], .097, .012, color.dark);
  p.ring([.068, rear[1], rear[2]], .051, .01, color.dark);
  p.pipe([.069, .451, .034], [.069, .404, .618], .007, color.alloy);
  p.pipe([.069, .273, .027], [.069, .304, .609], .007, color.alloy);
  p.pipe(head, [0, 1.003, -.447], .022, color.alloy);
  p.pipe([0, .992, -.447], [0, 1.016, -.537], .024, color.dark);
  const handZ = -.5;
  p.pipe([-.176, 1.022, -.535], [.176, 1.022, -.535], .016, color.alloy);
  for (const s of [-1, 1]) {
    p.pipe([s * .166, 1.022, -.535], [s * .268, 1.035, handZ], .021, color.rubber);
    p.pipe([s * .181, 1.016, -.521], [s * .225, .986, -.584], .008, color.alloy);
    p.pipe([s * .18, 1.008, -.532], [s * .094, .882, -.59], .005, color.tire);
    p.pipe([s * .094, .882, -.59], [s * .025, .732, -.486], .005, color.tire);
  }
  p.finish(root);
  const rotating = new THREE.Group();
  rotating.position.set(...crank);
  root.add(rotating);
  const c = parts();
  for (const side of [-1, 1]) {
    c.pipe([side * .075, 0, 0], [side * .079, 0, side * .149], .015, color.alloy);
    c.box([side * .115, 0, side * .149], [.085, .019, .057], color.tire);
  }
  c.finish(rotating);
  return { wheels: [wheel(root, rear[1], rear[2], false), wheel(root, front[1], front[2], false)], crank: rotating };
}

function buildScooter(root) {
  const p = parts();
  const rearZ = .572, frontZ = -.616, wheelY = .274;
  // A dropped footwell and a separate inclined leg shield give this its step-through outline.
  p.sidePanel([[.77,.42],[.71,.62],[.48,.718],[.17,.71],[.072,.6],[-.015,.346],
    [-.344,.346],[-.411,.28],[-.312,.238],[.198,.246],[.357,.373],[.62,.408]], .30, color.teal, .037);
  p.sidePanel([[-.328,.292],[-.22,.329],[-.386,.764],[-.522,.89],[-.608,.831],[-.546,.652]], .29, color.cream, .032);
  p.sidePanel([[-.549,.631],[-.582,.748],[-.587,.846],[-.526,.857],[-.454,.753],[-.441,.661]], .299, color.teal, .019);
  p.box([0,.361,-.148], [.348,.036,.29], color.rubber);
  for (const s of [-1, 1]) {
    p.pipe([s*.081,wheelY,frontZ], [s*.105,.694,-.482], .022, color.alloy, .029);
    p.pipe([s*.1,wheelY,rearZ], [s*.114,.473,.138], .041, color.dark);
    p.pipe([s*.119,.297,.564], [s*.14,.574,.464], .024, color.metal);
    p.box([s*.173,.548,.415], [.012,.021,.235], color.cream, -.095);
  }
  p.oval([0,.758,.318],[.169,.062,.269], color.seat, -.045);
  p.oval([0,.776,.549],[.156,.057,.138], color.seat, -.04);
  p.box([0,.637,.753],[.172,.056,.037], '#e6513e', -.15);
  p.box([0,.543,.765],[.138,.066,.014], color.cream, -.15);
  p.oval([0,.457,frontZ],[.108,.079,.234], color.teal, -.114);
  p.pipe([0,.833,-.487], [0,.995,-.413], .038, color.alloy);
  p.oval([0,1.013,-.46],[.161,.086,.11], color.teal);
  p.oval([0,1.024,-.55],[.103,.044,.024], color.cream);
  p.pipe([-.272,1.016,-.398],[.272,1.016,-.398],.022,color.alloy);
  for (const s of [-1,1]) {
    p.pipe([s*.203,1.016,-.398],[s*.30,1.017,-.37],.026,color.rubber);
    p.pipe([s*.132,1.04,-.426],[s*.232,1.193,-.441],.009,color.dark);
    p.oval([s*.239,1.204,-.447],[.045,.028,.016],color.dark);
    p.oval([s*.239,1.204,-.436],[.035,.021,.009],color.metal);
  }
  p.finish(root);
  return { wheels: [wheel(root,wheelY,rearZ,true),wheel(root,wheelY,frontZ,true)] };
}

function articulatedLeg(root, side, hipY, hipZ, thighLength, calfLength) {
  const thigh = parts(), calf = parts(), shoe = parts();
  thigh.pipe([0,0,0], [0,-thighLength,0], .075, color.pants, .05, 9);
  thigh.oval([0,-thighLength,0], [.049,.051,.05], color.pants);
  calf.pipe([0,0,0], [0,-calfLength,0], .05, color.pants, .03, 9);
  calf.pipe([0,-calfLength+.023,0], [0,-calfLength,0], .034, color.cream);
  shoe.oval([0,-.022,-.027], [.048,.034,.087], color.shoe, -.04);
  shoe.box([0,-.045,-.025], [.077,.016,.134], color.rubber);
  const upper = thigh.finish(root), lower = calf.finish(root), foot = shoe.finish(root);
  const x = side * .108;
  upper.position.set(x, hipY, hipZ);
  return (ankleY, ankleZ) => {
    const dy = ankleY - hipY, dz = ankleZ - hipZ;
    const d = Math.hypot(dy, dz);
    const along = (thighLength ** 2 - calfLength ** 2 + d ** 2) / (2 * d);
    const bend = Math.sqrt(Math.max(0, thighLength ** 2 - along ** 2));
    const kneeY = hipY + (dy * along - dz * bend) / d;
    const kneeZ = hipZ + (dz * along + dy * bend) / d;
    upper.rotation.x = Math.atan2(hipZ - kneeZ, hipY - kneeY);
    lower.position.set(x, kneeY, kneeZ);
    lower.rotation.x = Math.atan2(kneeZ - ankleZ, kneeY - ankleY);
    foot.position.set(x, ankleY, ankleZ);
  };
}

function student(root, electric, walking, exteriorMeshes) {
  const p = parts(), forearms = parts();
  const hipY = walking ? .882 : electric ? .838 : .977;
  const hipZ = walking ? .035 : electric ? .251 : .163;
  const shoulderY = hipY + .416, shoulderZ = walking ? -.025 : electric ? .115 : -.126;
  const angle = walking ? -.12 : electric ? -.19 : -.49;
  const headY = shoulderY + .21, headZ = shoulderZ - .066;
  p.oval([0, hipY+.007, hipZ],[.152,.106,.145],color.pants,angle);
  p.oval([0,hipY+.227,(hipZ+shoulderZ)/2],[.178,.278,.119],color.jacket,angle);
  p.oval([0,shoulderY-.017,shoulderZ],[.19,.111,.116],color.jacket,angle);
  p.pipe([0,shoulderY-.01,shoulderZ],[0,headY-.05,headZ],.058,color.skin);
  const handsY = electric ? 1.034 : 1.055, handsZ = electric ? -.369 : -.505;
  for (const s of [-1,1]) {
    const shoulder = [s*.142,shoulderY-.008,shoulderZ];
    let elbow = [s*.223,shoulderY-.182,shoulderZ-.097];
    let wrist = [s*(electric ? .251 : .241),handsY,handsZ+.025];
    if(walking) {
      // The student walks on the right side and holds the near grip with the left hand.
      elbow = s < 0 ? [-.18,1.15,-.16] : [.189,1.105,.046];
      wrist = s < 0 ? [-.34,1.036,-.348] : [.207,.925,.095];
    }
    p.pipe(shoulder,elbow,.087,color.jacket,.054,10);
    forearms.oval(elbow,[.053,.053,.053],color.jacket);
    forearms.pipe(elbow,wrist,.055,color.jacket,.037,10);
    forearms.oval([wrist[0],wrist[1]-.003,wrist[2]-.025],[.041,.032,.049],color.skin);
    p.pipe([s*.12,shoulderY+.049,shoulderZ+.035],[s*.124,shoulderY-.065,shoulderZ-.102],.017,color.strap);
    p.pipe([s*.124,shoulderY-.065,shoulderZ-.102],[s*.154,hipY+.13,hipZ-.018],.014,color.strap);
  }
  const bagY = hipY + .235, bagZ = (hipZ+shoulderZ)/2 + .164;
  p.oval([0,bagY,bagZ],[.136,.211,.089],color.pack,angle);
  p.oval([0,bagY-.049,bagZ+.066],[.119,.105,.051],'#466174',angle);
  p.box([0,bagY-.014,bagZ+.11],[.097,.016,.009],color.cream,angle);
  p.oval([0,headY,headZ],[.122,.144,.113],color.skin);
  p.oval([0,headY-.002,headZ-.103],[.024,.028,.027],color.skin);
  p.oval([0,headY+.045,headZ+.027],[.126,.116,.109],color.hair);
  p.oval([0,headY+.089,headZ],[.142,.102,.146],color.cream,-.10);
  p.oval([0,headY+.070,headZ-.092],[.118,.022,.084],color.cream,-.11);
  for (const s of [-1,1]) {
    p.oval([s*.049,headY+.017,headZ-.102],[.012,.012,.007],color.hair);
    p.pipe([s*.116,headY+.043,headZ-.036],[s*.105,headY-.084,headZ-.004],.011,color.strap);
    p.oval([s*.056,headY+.181,headZ-.003],[.014,.008,.056],color.alloy,-.1);
  }
  if (electric && !walking) {
    for (const s of [-1,1]) {
      const h = [s*.103,hipY,hipZ], knee = [s*.124,.664,-.072], ankle = [s*.125,.427,-.076];
      p.pipe(h,knee,.078,color.pants,.054,9);
      p.oval(knee,[.054,.056,.054],color.pants);
      p.pipe(knee,ankle,.053,color.pants,.035,9);
      p.oval([s*.125,.414,-.107],[.05,.043,.09],color.shoe);
    }
  }
  exteriorMeshes.push(p.finish(root));
  forearms.finish(root);
  if(electric && !walking)return [];
  const legsGroup=new THREE.Group();
  root.add(legsGroup);
  exteriorMeshes.push(legsGroup);
  return [-1,1].map(side=>{
    const leg=articulatedLeg(legsGroup,side,hipY,hipZ,walking?.436:.355,walking?.44:.355);
    if(walking) return (angle, amplitude) => {
      const phase=angle+(side<0?Math.PI:0);
      // The raised foot travels forwards while the planted one moves backwards.
      const height=.055+Math.max(0,Math.sin(phase))*.121*amplitude;
      const z=hipZ+Math.cos(phase)*.224*amplitude;
      leg(height,z);
    };
    return angle=>leg(.428-Math.sin(angle)*side*.149,.043+Math.cos(angle)*side*.149);
  });
}

// Coordinates are metres. The root is at the tyre contact plane, facing -Z.
export function createVehicle(type, { rider = true } = {}) {
  const electric = type === 'scooter';
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);
  const { wheels, crank } = electric ? buildScooter(body) : buildBicycle(body);
  const seated = new THREE.Group();
  body.add(seated);
  const exteriorMeshes=[];
  const legs = rider ? student(seated, electric, false, exteriorMeshes) : [];
  let walker;
  let walkingLegs=[];
  if(electric && rider) {
    walker = new THREE.Group();
    walker.position.x=.6;
    body.add(walker);
    walkingLegs=student(walker,true,true,exteriorMeshes);
  }
  let crankAngle = .6, stepPhase=0, stride=0;
  function update(speed = 0, dt = 0, time = 0, steer = 0, pushing = false) {
    const v = Math.max(0, speed) / 3.6;
    for (const axle of wheels) axle.rotation.x -= v * dt / (electric ? .274 : .355);
    crankAngle -= v * dt / .84;
    if (crank) crank.rotation.x = crankAngle;
    for (const pose of legs) pose(crankAngle);
    if(walker) {
      walker.visible=pushing;
      seated.visible=!pushing;
      if(pushing) {
        stepPhase+=v*dt*7.0;
        stride=THREE.MathUtils.damp(stride,Math.min(v,1),12,dt);
        for(const pose of walkingLegs)pose(stepPhase,stride);
      }
    }
    body.rotation.z = pushing ? 0 : steer * .105 * Math.min(1,v / 2.5);
  }
  update();
  function eyePosition(out, walkBlend) {
    // Slightly behind the eyes, with a natural view of the actual grips and sleeves.
    if(electric)out.set(.60*walkBlend,1.46+.046*walkBlend,.15-.035*walkBlend);
    else out.set(0,1.54,.052);
    return body.localToWorld(out);
  }
  function showExterior(visible) {
    for(const object of exteriorMeshes)object.visible=visible;
  }
  return { group, update, eyePosition, showExterior };
}
