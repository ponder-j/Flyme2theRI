import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ARC_LENGTH, COURSE_CARS, OUTER_SIDEWALK_WIDTH, ROAD_HALF_WIDTH, SIGN, crossingPoint, curbZAt, outerCurbDistance, roadPose, rightEdgeAt, trailCenterAt } from './course.js';
import { createCrushing } from './crushing.js';

const TAU = Math.PI * 2;
const X = new THREE.Vector3(0, 1, 0);
const boxShape = new THREE.BoxGeometry(1, 1, 1);
const transform = new THREE.Matrix4();
const spin = new THREE.Quaternion();
const origin = new THREE.Vector3();
const size = new THREE.Vector3();
const euler = new THREE.Euler();
const color = new THREE.Color();
const stone = '#e2dac3';
const cream = '#f1e9d3';
const brass = '#b49b60';
const iron = '#485958';

function seeded(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

// All permanent scenery shares a handful of draw calls, including its small details.
function batch(parent, crushing) {
  const buckets = new Map();
  let owner = null;
  let placement = null;
  function placed(matrix,build) {
    const previous=placement;
    placement=matrix;
    try { build(); } finally { placement=previous; }
  }
  function assemble(record,build) {
    const previous=owner;
    owner=record;
    try { build(); } finally { owner=previous; }
    return record;
  }
  function prop(x,z,hw,hd,floor,build,extraBox) {
    return assemble(crushing.prop(x,z,hw,hd,floor,extraBox),build);
  }
  function plant(x,z,floor,build) {
    return assemble(crushing.plant(x,z,floor),build);
  }
  const solid = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
  function add(geometry, x, y, z, sx, sy, sz, tint, rx = 0, ry = 0, rz = 0, material = solid) {
    const g = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    g.clearGroups();
    if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.getAttribute('position').count * 2), 2));
    transform.compose(origin.set(x, y, z), spin.setFromEuler(euler.set(rx, ry, rz)), size.set(sx, sy, sz));
    if(placement) transform.premultiply(placement);
    g.applyMatrix4(transform);
    color.set(tint);
    const count = g.getAttribute('position').count;
    const colors = new Float32Array(count * 3);
    const previous = g.getAttribute('color');
    for (let i = 0; i < count; i++) {
      colors[i * 3] = color.r * (previous ? previous.getX(i) : 1);
      colors[i * 3 + 1] = color.g * (previous ? previous.getY(i) : 1);
      colors[i * 3 + 2] = color.b * (previous ? previous.getZ(i) : 1);
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    if (!buckets.has(material)) buckets.set(material, []);
    // Non-indexed Geometry clones can share userData with the crown/blade template.
    // Keep ownership on this batch entry so it survives all subsequent template uses.
    buckets.get(material).push({geometry:g,owner});
  }
  function box(x, y, z, w, h, d, tint, ry = 0, rz = 0) {
    add(boxShape, x, y, z, w, h, d, tint, 0, ry, rz);
  }
  function cylinder(x, y, z, top, base, h, tint, sides = 12) {
    const g = new THREE.CylinderGeometry(top, base, h, sides);
    add(g, x, y, z, 1, 1, 1, tint);
    g.dispose();
  }
  function bar(a, b, radius, tint, end = radius, sides = 7) {
    const va = new THREE.Vector3(...a);
    const vb = new THREE.Vector3(...b);
    const angle = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(X, vb.clone().sub(va).normalize()));
    const mid = va.clone().lerp(vb, 0.5);
    const g = new THREE.CylinderGeometry(end, radius, va.distanceTo(vb), sides);
    add(g, mid.x, mid.y, mid.z, 1, 1, 1, tint, angle.x, angle.y, angle.z);
    g.dispose();
  }
  function flush() {
    for (const [material, pieces] of buckets) {
      const geometries=pieces.map(piece=>piece.geometry);
      const geometry = mergeGeometries(geometries);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.castShadow = !material.transparent && !material.userData.lawn;
      mesh.receiveShadow = !material.transparent;
      parent.add(mesh);
      crushing?.register(mesh,pieces.map(piece=>({owner:piece.owner,count:piece.geometry.attributes.position.count})));
      for(const g of geometries)g.dispose();
    }
    buckets.clear();
  }
  return { add, box, cylinder, bar, prop, plant, placed, flush, crushing };
}

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')];
}

function mapFor(canvas) {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function pavers(tiled) {
  const [canvas, ctx] = makeCanvas(512, 512);
  const rng = seeded(tiled ? 22 : 23);
  ctx.fillStyle = tiled ? '#bc9c86' : '#a9947c';
  ctx.fillRect(0, 0, 512, 512);
  const h = tiled ? 64 : 32;
  const w = h * 2;
  for (let row = 0; row < 512 / h; row++) {
    const offset = row % 2 ? w / 2 : 0;
    for (let col = -1; col < 512 / w; col++) {
      const x = col * w + offset;
      const y = row * h;
      ctx.fillStyle = tiled ? ['#d5c3ad', '#d8c7b2', '#cfbfa9', '#d9c8b5'][Math.floor(rng() * 4)] :
        ['#c2846e', '#bd806a', '#c78e75', '#c38c73', '#c9957c', '#ba806c'][Math.floor(rng() * 6)];
      ctx.fillRect(x + 1, y + 1, w - 2, h - 2);
      ctx.fillStyle = 'rgba(255,248,221,.14)';
      ctx.fillRect(x + 2, y + 1, w - 4, 1);
    }
  }
  for (let i = 0; i < 8200; i++) {
    ctx.fillStyle = rng() < .5 ? 'rgba(255,245,219,.13)' : 'rgba(76,47,42,.11)';
    ctx.fillRect(rng() * 512, rng() * 512, 1 + rng() * 2, 1.4);
  }
  return mapFor(canvas);
}

function landscapeTexture(grass) {
  const [canvas, ctx] = makeCanvas(256, 256);
  const rng = seeded(grass ? 6719 : 665);
  const base = grass ? [143, 176, 114] : [95, 109, 114];
  const pixels = ctx.createImageData(256, 256);
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
    const i = (y * 256 + x) * 4;
    const texture = grass ? Math.sin(x * TAU / 256 + Math.cos(y * TAU / 256)) * 2.5 + Math.cos((x + y) * TAU / 128) * 1.9 : 0;
    const noise = (rng() - .5) * (grass ? 13 : 24) + texture;
    for (let c = 0; c < 3; c++) pixels.data[i + c] = base[c] + noise;
    pixels.data[i + 3] = 255;
  }
  ctx.putImageData(pixels, 0, 0);
  if (grass) for (let i = 0; i < 640; i++) {
    const x = rng() * 256, y = rng() * 256;
    ctx.strokeStyle = rng() < .5 ? 'rgba(64,107,69,.23)' : 'rgba(205,218,150,.33)';
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 1.5, y - 2.6); ctx.stroke();
  }
  return mapFor(canvas);
}

function groundTile(root, crushing, texture, x, y, z, w, d, tileSize) {
  const t = texture.clone();
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(w / tileSize, d / tileSize);
  t.needsUpdate = true;
  const geometry = new THREE.PlaneGeometry(w,d).rotateX(-Math.PI/2).translate(x,y,z);
  const floor = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ map: t, roughness: .97 }));
  floor.receiveShadow = true;
  root.add(floor);
  crushing.register(floor);
}

function lettering(b, x, y, z, width, height, draw, angle = 0) {
  const [canvas, ctx] = makeCanvas(1024, Math.max(64, Math.round(1024 * height / width)));
  draw(ctx, canvas.width, canvas.height);
  const material = new THREE.MeshBasicMaterial({ map: mapFor(canvas), transparent: true, depthWrite: false, vertexColors: true });
  b.add(new THREE.PlaneGeometry(1, 1), x, y, z, width, height, 1, '#ffffff', 0, angle, 0, material);
}

function arch(width, straight, border = 0) {
  const r = width / 2;
  const path = new THREE.Shape();
  if (border) {
    path.moveTo(r, straight);
    path.absarc(0, straight, r, 0, Math.PI, false);
    path.lineTo(-r + border, straight);
    path.absarc(0, straight, r - border, Math.PI, 0, true);
    path.closePath();
  } else {
    path.moveTo(-r, 0);
    path.lineTo(r, 0);
    path.lineTo(r, straight);
    path.absarc(0, straight, r, 0, Math.PI, false);
    path.closePath();
  }
  return new THREE.ExtrudeGeometry(path, { depth: .06, bevelEnabled: false, curveSegments: 12 });
}

function archedWindow(b, x, y, z, w, h) {
  const r = w / 2;
  const straight = h - r;
  b.add(arch(w, straight), x, y, z, 1, 1, 1, '#245564');
  b.add(arch(w + .26, straight, .16), x, y, z + .10, 1, 1, 1, cream);
  const glazing = ['#387281', '#468590', '#275969'];
  const panel = w / 3;
  for (let i = 0; i < 3; i++) {
    b.box(x + (i - 1) * panel, y + straight * .5, z + .073, panel - .052, straight - .07, .016, glazing[i]);
    b.box(x + (i - 1) * panel - panel * .31, y + straight * .67, z + .087, .063, straight * .52, .013, '#63919a');
  }
  for (const t of [-1, 0, 1]) {
    const dx = t * w / 3;
    const mh = straight + Math.sqrt(r * r - dx * dx);
    b.box(x + dx, y + mh * .5, z + .113, .045, mh, .045, iron);
  }
  for (const cy of [straight * .47, straight, straight + r * .52]) {
    const span = cy > straight ? 2 * Math.sqrt(r * r - (cy - straight) ** 2) : w;
    b.box(x, y + cy, z + .114, span, .052, .04, '#6c817e');
  }
  for (const sign of [-1, 1]) b.box(x + sign * (r + .055), y + straight / 2, z + .105, .16, straight, .15, cream);
  b.box(x, y - .03, z + .12, w + .4, .12, .35, stone);
}

function institute(b) {
  // A curved central portico and four fluted limestone columns echo the reference facade.
  b.box(0, 3.93, -30.5, 35, 7.86, 10, '#d9d2bd');
  b.box(0, .64, -30.4, 35.35, 1.28, 10.25, '#b9b19d');
  b.box(0, 7.73, -30.4, 35.5, .26, 10.5, cream);
  b.box(0, 8.01, -30.4, 35.85, .25, 10.75, '#d9d3c1');
  b.box(0, 8.19, -30.4, 35.45, .14, 10.4, '#a8b2a4');
  for (const sign of [-1, 1]) {
    for (const x0 of [10.1, 12.8, 15.5]) {
      const x = sign * x0;
      for (const y of [2.55, 5.55]) {
        b.box(x, y, -25.45, 1.65, 2.04, .16, '#a9a99b');
        b.box(x, y, -25.30, 1.43, 1.85, .12, '#2c5668');
        b.box(x-.35, y+.42, -25.228, .60, .89, .026, '#4a8795');
        b.box(x+.35, y-.41, -25.228, .60, .91, .026, '#396e7d');
        b.box(x-.55, y+.42, -25.206, .052, .78, .012, '#79a3a4');
        b.box(x, y, -25.22, .065, 1.85, .072, '#c4c5b6');
        b.box(x, y + .30, -25.22, 1.43, .085, .08, '#c4c5b6');
        b.box(x, y - 1.03, -25.31, 1.86, .14, .36, cream);
      }
    }
    for (const y of [1.25, 4.12, 7.1]) b.box(sign * 13.0, y, -25.42, 9, .12, .27, '#e8dfc9');
    for (const z of [-27.2, -30.4, -33.7]) {
      for (const y of [2.55, 5.55]) {
        b.box(sign * 17.55, y, z, .14, 1.96, 1.71, '#305d6d');
        b.box(sign * 17.64, y+.47, z+.43, .022, .86, .74, '#50818b');
        b.box(sign * 17.65, y, z, .10, 1.96, .08, stone);
        b.box(sign * 17.65, y + .22, z, .10, .08, 1.7, stone);
        b.box(sign * 17.6, y - 1.03, z, .31, .15, 1.98, cream);
      }
    }
    b.box(sign * 17.54, 4.1, -30.5, .25, .14, 10, cream);
  }
  b.box(0, 4.28, -28.35, 17.72, 8.56, 5.6, '#e8ddc5');
  for (const x of [-5.3, 0, 5.3]) archedWindow(b, x, 1.16, -25.48, 4.38, 6.48);
  b.box(0, 2.24, -25.26, 2.34, 2.2, .18, '#193e48');
  for (const x of [-.58, .58]) {
    b.box(x, 2.36, -25.12, .98, 1.88, .06, '#477989');
    b.box(x + (x < 0 ? .32 : -.32), 2.1, -25.05, .035, .42, .05, brass);
  }
  b.box(0, .57, -23.9, 18.6, 1.14, 3.35, '#c7bda7');
  for (let i = 0; i < 7; i++) {
    const h = .14 * (i + 1);
    b.box(0, .08 + h / 2, -19.78 - i * .36, 18.6, h, .38, i % 2 ? '#d4cbb6' : '#dbd1bc');
  }
  for (const sign of [-1, 1]) {
    for (let i = 0; i < 5; i++) {
      const y = .11 + i * .195;
      const z = -19.88 - i * .5;
      b.box(sign * 9.05, y + .38, z, .41, .74, .55, '#dcd2bb');
      b.box(sign * 9.05, y + .79, z, .52, .11, .6, cream);
    }
    b.box(sign * 9.05, 1.56, -23.8, .41, .9, 3.1, stone);
    b.box(sign * 9.05, 2.04, -23.8, .53, .13, 3.2, cream);
  }
  for (const x of [-7.82, -2.6, 2.6, 7.82]) {
    const z = -22.38;
    b.box(x, 1.30, z, 1.22, .32, 1.22, '#e4d8bd');
    b.cylinder(x, 1.54, z, .57, .68, .19, cream, 24);
    b.cylinder(x, 1.7, z, .48, .59, .19, '#d8ccb3', 24);
    b.cylinder(x, 4.31, z, .41, .48, 5.2, '#e9dfc7', 24);
    for (let n = 0; n < 16; n++) {
      const a = n * TAU / 16;
      b.bar([x + Math.cos(a) * .467, 1.78, z + Math.sin(a) * .467], [x + Math.cos(a) * .402, 6.83, z + Math.sin(a) * .402], .021, '#dccfb5', .017, 4);
    }
    b.cylinder(x, 6.99, z, .52, .41, .22, '#e2d6bd', 24);
    b.cylinder(x, 7.16, z, .65, .53, .15, cream, 24);
    b.box(x, 7.30, z, 1.24, .16, 1.20, stone);
  }
  const roof = new THREE.Shape();
  roof.moveTo(-9.51, -2.05);
  roof.lineTo(9.51, -2.05);
  roof.lineTo(9.51, 1.1);
  roof.quadraticCurveTo(0, 3.02, -9.51, 1.1);
  roof.closePath();
  const canopy = new THREE.ExtrudeGeometry(roof, { depth: 1, bevelEnabled: false, curveSegments: 16 });
  for (const [y, sx, hz, sy, tint] of [[7.46, 1, 1, .19, '#c6bba5'], [7.64, .985, .99, .47, '#e9dfc9'], [8.10, 1.017, 1.03, .15, cream], [8.25, 1, 1, .14, '#c8c1ad']]) {
    b.add(canopy, 0, y, -23.20, sx, hz, sy, tint, Math.PI / 2, Math.PI, 0);
  }
  // The name is printed on the lintel as part of the miniature architecture.
  b.box(0, 7.78, -21.16, 5.85, .52, .14, '#d8cbae');
  lettering(b, 0, 7.79, -21.078, 5.61, .43, (ctx, w, h) => {
    ctx.fillStyle = '#465353'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = 'bold ' + Math.floor(h * .91) + 'px Georgia,serif';
    ctx.fillText('RESEARCH INSTITUTE', w / 2, h * .55, w);
  });
  for (const x of [-13, 12]) {
    b.box(x, 8.37, -31, 3.3, .26, 2.0, '#929f94');
    for (let i = 0; i < 7; i++) b.box(x - 1.28 + i * .42, 8.53, -31.0, .17, .09, 1.65, '#b4bbaa');
  }
  b.box(0, 8.56, -32, 11.6, .58, 3.8, '#c5c6b3');
  for (const sign of [-1, 1]) {
    b.add(boxShape, 0, 9.05, -32 + sign * .73, 10.8, .13, 1.65, '#7e9d98', sign * .30);
    for (let n = -5; n <= 5; n++) b.add(boxShape, n, 9.13, -32 + sign * .73, .07, .08, 1.65, '#c4c7ae', sign * .30);
  }
}

function crownShape(seed) {
  const rng = seeded(seed);
  const levels = [[-.94,.35],[-.58,.82],[-.02,1.04],[.56,.82],[.95,.38]];
  const faces = [];
  const tints = [];
  const rings = levels.map(([y,r], j) => Array.from({ length: 8 }, (_, i) => {
    const a = TAU * (i + (j % 2) * .44 + (rng() - .5) * .19) / 8;
    const radius = r * (.89 + rng() * .18);
    return [Math.cos(a) * radius, y + (rng() - .5) * .19, Math.sin(a) * radius];
  }));
  function tri(a, b, c) {
    faces.push(...a, ...b, ...c);
    const shade = .93 + rng() * .11;
    for (let i = 0; i < 3; i++) tints.push(shade, shade, shade);
  }
  for (let i = 0; i < 8; i++) {
    const n = (i + 1) % 8;
    tri([0,-1.04,0], rings[0][i], rings[0][n]);
    for (let j = 0; j < rings.length - 1; j++) {
      tri(rings[j][i], rings[j+1][i], rings[j][n]);
      tri(rings[j+1][i], rings[j+1][n], rings[j][n]);
    }
    tri(rings[4][i], [0,1.15,0], rings[4][n]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(faces, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(tints, 3));
  g.computeVertexNormals();
  return g;
}

function softGroundShadows() {
  const [canvas, ctx] = makeCanvas(128,128);
  const gradient = ctx.createRadialGradient(64,64,0,64,64,64);
  gradient.addColorStop(0, 'rgba(29,44,39,.29)');
  gradient.addColorStop(.48, 'rgba(29,44,39,.16)');
  gradient.addColorStop(1, 'rgba(29,44,39,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0,0,128,128);
  return new THREE.MeshBasicMaterial({ map: mapFor(canvas), transparent:true, depthWrite:false, vertexColors:true, polygonOffset:true, polygonOffsetFactor:-1, polygonOffsetUnits:-1 });
}

function garden(b, rng) {
  const crowns = Array.from({length:7}, (_, i) => crownShape(1023 + i * 441));
  const plane = new THREE.PlaneGeometry(1,1);
  const ao = softGroundShadows();
  function shadow(x,y,z,w,d,opacity = '#ffffff') {
    b.add(plane,x,y+.014,z,w,d,1,opacity,-Math.PI/2,0,0,ao);
  }
  const palettes = [
    ['#568454','#6f9c5c','#84a765','#a0b96c'],
    ['#477f5f','#549569','#68a573','#82b37e'],
    ['#8b984a','#a9a951','#c3ad54','#dac167'],
    ['#396e60','#468269','#5e9374','#77a482'],
    ['#a18042','#bd904c','#cf9e54','#e3b66c'],
  ];
  function tree(x,z,h,paletteIndex,ground=.24) {
    const palette = palettes[paletteIndex];
    const lean = (rng() - .5) * .65;
    const leanZ = (rng() - .5) * .67;
    const wood = '#87785d';
    const m = h / 6;
    const y = ground;
    shadow(x,y,z,h*.99,h*.83);
    b.bar([x,y,z], [x+lean,y+h*.55,z+leanZ], m*.195,wood,m*.123,9);
    b.bar([x,y+.015,z], [x+lean*.35,y+h*.19,z+leanZ*.35],m*.198,'#e3ddc8',m*.176,9);
    b.bar([x+lean*.35,y+h*.19,z+leanZ*.35], [x+lean*.4,y+h*.217,z+leanZ*.4],m*.177,'#bc9a4f',m*.174,9);
    const offset = rng()*TAU;
    if(paletteIndex === 3) {
      // Tiered cedar boughs break up the rounder deciduous silhouettes.
      b.bar([x+lean,y+h*.48,z+leanZ],[x+lean*1.2,y+h*.98,z+leanZ*1.2],m*.125,wood,m*.028);
      for(let tier=0;tier<4;tier++){
        const cy=y+h*(.40+tier*.143), spread=h*(.22-tier*.044);
        const count=tier===3?3:5;
        for(let j=0;j<count;j++) {
          const a=offset+j*TAU/count+tier*.73;
          const radius=spread*(.85+rng()*.33);
          const ex=x+lean+Math.cos(a)*spread*.64, ez=z+leanZ+Math.sin(a)*spread*.64;
          b.bar([x+lean,cy+m*.19,z+leanZ],[ex,cy-m*.18,ez],m*.055,wood,m*.022,5);
          b.add(crowns[(rng()*7)|0],ex,cy,ez,radius,h*(.073-tier*.006),radius*.83,palette[Math.min(3,tier)],0,a);
        }
      }
      b.add(crowns[2],x+lean*1.2,y+h*.92,z+leanZ*1.2,h*.085,h*.13,h*.083,palette[3]);
      return;
    }
    const spread=(paletteIndex===4?.31:.25)*(.86+rng()*.29);
    const count = 4 + Math.floor(rng()*3);
    const topOffset=(rng()-.5)*h*.14;
    for (let j=0;j<count;j++) {
      const a = j*TAU/count+offset+(rng()-.5)*.53;
      const distance = (.72+rng()*.47)*spread*h;
      const ex=x+Math.cos(a)*distance, ez=z+Math.sin(a)*distance;
      const by=y+h*(.33+rng()*.18);
      const cy=y+h*(.60+rng()*.20);
      const mid=[x+lean+Math.cos(a-.22)*distance*.43,by+(cy-by)*.39,z+leanZ+Math.sin(a-.22)*distance*.43];
      b.bar([x+lean*.8,by,z+leanZ*.8],mid,m*.138,wood,m*.093,7);
      b.bar(mid,[ex,cy,ez],m*.093,wood,m*.038,6);
      const twig=[mid[0]+Math.cos(a+.63)*distance*.47,cy-m*.23,mid[2]+Math.sin(a+.63)*distance*.47];
      b.bar(mid,twig,m*.061,wood,m*.019,5);
      const radius=h*(.152+rng()*.072);
      b.add(crowns[(rng()*7)|0],ex,cy,ez,radius*(.95+rng()*.20),radius*(.78+rng()*.30),radius*(.80+rng()*.20),palette[j%3],0,a);
      if(j%2===0) b.add(crowns[(rng()*7)|0],twig[0],twig[1]+radius*.18,twig[2],radius*.70,radius*.71,radius*.67,palette[(j+1)%3],0,a+.7);
    }
    b.bar([x+lean,y+h*.48,z+leanZ],[x+lean+topOffset,y+h*.84,z+leanZ],m*.115,wood,m*.038,7);
    b.add(crowns[(rng()*7)|0],x+lean+topOffset,y+h*.84,z+leanZ,h*.195,h*.20,h*.202,palette[3],0,offset);
  }
  return {
    tree(x,z,h,palette,ground=.24) {
      b.prop(x,z,.20*h/6,.20*h/6,ground,()=>tree(x,z,h,palette,ground));
    },
    shrub(x,z,r,ground=.24,tint='#6d8650',planted=true) {
      // Reserve the same seeded variation even for an empty planting slot.
      const crown=crowns[(rng()*7)|0], yaw=rng()*TAU;
      if(planted) b.plant(x,z,ground,()=>
        b.add(crown,x,ground+r*.57,z,r*1.02,r*.66,r,tint,0,yaw));
    },
    shadow
  };
}

function parkedCar(b,x,z,paint,garden,reverse = false) {
  const sign = reverse ? -1 : 1;
  const cx=(v)=> x+sign*v;
  garden.shadow(x,.005,z,4.55,2.2);
  const profile=new THREE.Shape();
  profile.moveTo(-1.85,.38); profile.lineTo(1.93,.38); profile.lineTo(1.97,.7);
  profile.lineTo(1.64,.87); profile.lineTo(.89,.94); profile.lineTo(.25,1.46);
  profile.lineTo(-.91,1.47); profile.lineTo(-1.45,1.08); profile.lineTo(-1.89,.97); profile.closePath();
  const shell=new THREE.ExtrudeGeometry(profile,{depth:1.43,bevelEnabled:true,bevelSegments:1,steps:1,bevelSize:.075,bevelThickness:.075});
  b.add(shell,x,0,z-sign*.715,1,1,1,paint,0,reverse?Math.PI:0);
  // The glass is one wraparound greenhouse with thin painted pillars separating panes.
  const glass=new THREE.Shape();
  glass.moveTo(-1.29,1.0);glass.lineTo(.77,1.0);glass.lineTo(.21,1.39);glass.lineTo(-.88,1.39);glass.closePath();
  const glassG=new THREE.ExtrudeGeometry(glass,{depth:1.55,bevelEnabled:false});
  b.add(glassG,x,.018,z-sign*.810,1,1,1.045,'#345866',0,reverse?Math.PI:0);
  b.box(cx(.592),1.257,z,.744,.035,1.36,'#4c7481',0,-sign*.676);
  b.box(cx(-1.16),1.313,z,.54,.033,1.33,'#456874',0,sign*.63);
  for(const side of [-1,1]) {
    const sz=z+side*.822;
    b.box(cx(-.40),1.21,sz,.085,.41,.04,'#3a4d51');
    b.box(cx(-.57),.89,sz,.22,.045,.03,'#c8ceb9');
    b.box(cx(.45),.89,sz,.17,.045,.03,'#d3d8c9');
    b.box(cx(.72),1.07,z+side*.88,.22,.12,.19,paint);
    for(const wx of [-1.19,1.18]) {
      const wheel=new THREE.CylinderGeometry(.344,.344,.19,14);
      b.add(wheel,cx(wx),.349,z+side*.713,1,1,1,'#343f40',Math.PI/2);
      const rim=new THREE.CylinderGeometry(.184,.184,.04,9);
      b.add(rim,cx(wx),.349,z+side*.825,1,1,1,'#b0b7aa',Math.PI/2);
    }
    b.box(cx(2.023),.698,z+side*.508,.041,.154,.351,'#505a58');
    b.box(cx(2.048),.71,z+side*.515,.015,.094,.274,'#eadfc1');
    b.box(cx(-1.963),.77,z+side*.50,.061,.17,.33,'#9b493e');
    b.box(cx(-1.997),.794,z+side*.52,.015,.068,.21,'#df7a5a');
  }
  b.box(cx(2.027),.56,z,.044,.14,.75,'#445253');
  b.box(cx(2.054),.55,z,.014,.093,.33,'#c6d3ca');
  b.box(cx(-1.964),.54,z,.06,.14,.45,'#d8cead');
}

function scrapedPanel(b,sideBit) {
  const material=new THREE.MeshStandardMaterial({vertexColors:true,side:THREE.DoubleSide,roughness:.84});
  material.name='Scraped car panel '+sideBit;
  material.visible=false;
  // At the side there is exposed primer across the door; at either end the gouge
  // wraps across the bumper and onto the bonnet or hatch, visible from above.
  function tear(points,tint) {
    const positions=[];
    for(let i=1;i<points.length-1;i++) positions.push(...points[0],...points[i],...points[i+1]);
    const g=new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
    g.computeVertexNormals();
    b.add(g,0,0,0,1,1,1,tint,0,0,0,material);
    g.dispose();
  }
  if(sideBit<=2) {
    const sign=sideBit===1?1:-1;
    const strip=(v,d,tint)=>tear(v.map(([x,y])=>[x,y,sign*(.795+d)]),tint);
    strip([[-.90,.73],[-.42,.81],[-.09,.74],[.72,.76],[.44,.65],[-.14,.62],[-.44,.67]],.008,'#4a5759');
    strip([[-.81,.746],[-.39,.786],[-.10,.717],[.48,.72],[.14,.672],[-.22,.675]],.012,'#e2ddc9');
    strip([[-.57,.58],[-.13,.59],[.29,.55],[-.07,.554]],.010,'#d1cfb9');
  } else {
    const front=sideBit===4;
    const face=front?2.044:-1.970;
    const strip=(v,tint)=>tear(v.map(([z,y])=>[face,y,z]),tint);
    strip([[-.67,.64],[-.38,.72],[-.15,.68],[.42,.65],[.24,.54],[-.29,.565]],'#485358');
    const onLid=(points,tint,lift)=>tear(points.map(([x,z])=>[x,
      front ? .944+(.89-x)*.094+.077+lift : 1.085+(x+1.45)*.25+.08+lift,z]),tint);
    const lidX=front?1.16:-1.72;
    onLid([[lidX,-.59],[lidX+.17,-.46],[lidX+.21,-.12],[lidX+.30,.39],[lidX+.15,.13]],'#536068',.006);
    onLid([[lidX+.035,-.54],[lidX+.125,-.45],[lidX+.20,-.10],[lidX+.22,.18]],'#e5e2cf',.01);
  }
  return material;
}

function parkedCourseCar(b,spec,plants) {
  const {x,z,width,depth,color:paint}=spec;
  // The original car is modelled along +X. Rotate its nose towards the incoming rider (+Z).
  const matrix=new THREE.Matrix4().compose(new THREE.Vector3(x,.246,z),
    new THREE.Quaternion().setFromAxisAngle(X,-Math.PI/2),new THREE.Vector3(depth/4.065,.90,width/1.95));
  const panels=[];
  b.prop(x,z,width/2,depth/2,.246,()=>b.placed(matrix,()=>{
    parkedCar(b,0,0,paint,plants);
    for(const bit of [1,2,4,8]) panels.push(scrapedPanel(b,bit));
  }));
  return panels;
}

function cycle(b,x,z,tint,flip) {
  const rubber='#394742', rim='#b7beb1';
  const ring=new THREE.TorusGeometry(.283,.036,5,13);
  const hub=(px,py)=>[x+(flip?-1:1)*px,py,z];
  for (const dx of [-.49,.49]) {
    b.add(ring,...hub(dx,.38),1,1,1,rubber);
    for(let i=0;i<4;i++) {
      const a=i*Math.PI/4;
      b.bar(hub(dx+.255*Math.cos(a),.38+.255*Math.sin(a)),hub(dx-.255*Math.cos(a),.38-.255*Math.sin(a)),.008,rim,.008,3);
    }
  }
  const a=hub(-.49,.38), c=hub(.49,.38), crank=hub(-.04,.34), seat=hub(-.18,.82), front=hub(.34,.8);
  for(const [p,q] of [[a,crank],[crank,seat],[seat,a],[crank,front],[seat,front],[front,c]]) b.bar(p,q,.023,tint,.023,5);
  b.bar(seat,hub(-.21,.92),.028,iron);
  b.box(hub(-.21,0)[0],.94,z,.20,.055,.13,rubber);
  b.bar(front,hub(.32,.99),.021,iron);
  b.box(hub(.32,0)[0],.99,z,.1,.045,.36,iron);
}

function bench(b,x,z) {
  for(const dx of [-.83,.83]){
    b.box(x+dx,.45,z,.12,.55,.62,iron);
    b.box(x+dx,.83,z-.28,.10,.81,.10,iron);
  }
  for(const dz of [-.22,0,.22]) b.box(x,.76,z+dz,2.32,.1,.17,'#ae8159');
  for(const y of [.99,1.19]) b.box(x,y,z-.31,2.32,.145,.085,'#b48a62');
}

function lamp(b,x,z,y=.24) {
  b.prop(x,z,.27,.27,y,()=>buildLamp(b,x,z,y));
}
function buildLamp(b,x,z,y) {
  b.cylinder(x,y+.13,z,.22,.27,.26,'#465954',9);
  b.cylinder(x,y+2.1,z,.069,.11,4.03,iron,9);
  b.bar([x,y+4.08,z],[x+.32,y+4.34,z],.07,iron,.058);
  b.box(x+.55,y+4.33,z,.63,.115,.29,'#56685e');
  b.box(x+.55,y+4.26,z,.53,.035,.245,'#f8e5b0');
}

function campusSigns(b) {
  b.box(-11.2,.65,-16.8,4.8,1.13,.67,'#a6a490');
  b.box(-11.2,1.26,-16.8,4.95,.12,.78,'#e0d6bd');
  b.box(-11.2,.77,-16.42,4.42,.74,.10,'#52675b');
  lettering(b,-11.2,.78,-16.355,4.1,.53,(ctx,w,h)=>{
    ctx.fillStyle='#eee5c8';ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.font='bold '+(h*.77)+'px sans-serif';ctx.fillText('研  究  院      R I',w/2,h*.53,w);
  });
}

function makeTrailSign(root) {
  const group=new THREE.Group();
  group.name='Footpath notice';
  group.position.set(SIGN.x,.24,SIGN.z);
  root.add(group);
  const b=batch(group);
  for(const x of [-.76,.76]) {
    b.cylinder(x,.76,0,.047,.058,1.53,'#aaa999',8);
    b.cylinder(x,1.55,0,.075,.055,.095,'#ede5c5',8);
    b.cylinder(x,.042,0,.1,.12,.084,'#878c83',8);
  }
  b.box(0,.95,0,1.57,.92,.11,'#bfc0ad');
  b.box(0,.95,.063,1.46,.82,.032,'#245b89');
  lettering(b,0,.95,.087,1.40,.76,(ctx,w,h)=>{
    ctx.strokeStyle='#f1e9ce';ctx.lineWidth=6;ctx.strokeRect(15,15,w-30,h-30);
    ctx.fillStyle='#fff2d8';ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.font='bold '+(h*.26)+'px sans-serif';ctx.fillText('温馨提示',w/2,h*.28);
    ctx.font='bold '+(h*.139)+'px sans-serif';ctx.fillText('此路段为人行通道',w/2,h*.55);
    ctx.fillText('自行车、电动车禁止通行',w/2,h*.77);
  });
  b.flush();
  return group;
}

function distantBuildings(b) {
  for(const [x,z,w,d,h] of [[-27,-42,13,10,6.3],[20,-49,21,12,8.4],[41,-26,14,11,5.4],[-46,-21,12,10,7.5]]) {
    b.prop(x,z,w/2,d/2,-.07,()=>distantBuilding(b,x,z,w,d,h));
  }
}
function distantBuilding(b,x,z,w,d,h) {
    b.box(x,h/2,z,w,h,d,'#c4c9b8');
    b.box(x,h+.08,z,w+.46,.25,d+.45,'#d8dbca');
    b.box(x,h+.25,z,w-.24,.14,d-.24,'#99aa9b');
    const count=Math.floor(w/2.15);
    for(let j=0;j<count;j++) for(let y=1.4;y<h-.3;y+=2.38){
      const wx=x+(j-(count-1)/2)*2.16;
      b.box(wx,y,z+d/2+.04,1.17,1.45,.11,'#668381');
      b.box(wx,y-.73,z+d/2+.07,1.35,.10,.22,'#d9dbc8');
    }
}

function roadEdge(s, offset) {
  const p=roadPose(s);
  return {x:p.x+p.nx*offset,z:p.z+p.nz*offset};
}

function samples(from,to,step,fn) {
  const segments=Math.max(1,Math.ceil(Math.abs(to-from)/step));
  return Array.from({length:segments+1},(_,i)=>fn(from+(to-from)*i/segments));
}

function covering(texture) {
  texture.wrapS=texture.wrapT=THREE.RepeatWrapping;
  return new THREE.MeshStandardMaterial({map:texture,vertexColors:true,roughness:.96});
}

function patchOfLand(b,outline,height,tint,material,tileSize=1) {
  // Triangulating the actual footprint lets the asphalt, banks and paving share a precise edge.
  const shape=new THREE.Shape(outline.map(p=>new THREE.Vector2(p.x,-p.z)));
  const geom=new THREE.ShapeGeometry(shape);
  const pos=geom.getAttribute('position'),uv=geom.getAttribute('uv');
  for(let i=0;i<pos.count;i++) uv.setXY(i,pos.getX(i)/tileSize,pos.getY(i)/tileSize);
  b.add(geom,0,height,0,1,1,1,tint,-Math.PI/2,0,0,material);
}

function roadRibbon(b,s0,s1,d0,d1,y,tint,material,tileSize) {
  const left=samples(s0,s1,.85,s=>roadEdge(s,d0));
  const right=samples(s1,s0,.85,s=>roadEdge(s,d1));
  patchOfLand(b,[...left,...right],y,tint,material,tileSize);
}

function avenue(b,plants,rng,textures) {
  const edge=ROAD_HALF_WIDTH;
  const from=-63,to=ARC_LENGTH+80;
  // The north-side bank is a single irregular park parcel between the boulevard and service road.
  const outer=samples(from,to,.70,s=>roadEdge(s,edge));
  const last=outer.at(-1), first=outer[0];
  patchOfLand(b,[...outer,{x:last.x,z:-9},{x:-88,z:-9},{x:-88,z:first.z}],.238,'#ffffff',textures.turf,4.45);
  roadRibbon(b,from,to,-edge,edge,.003,'#ffffff',textures.asphalt,3.4);
  roadRibbon(b,from,to,edge,edge+OUTER_SIDEWALK_WIDTH,.24,'#ffffff',textures.brick,4.16);
  roadRibbon(b,from,to,-edge-1.9,-edge,.12,'#ffffff',textures.tile,4.8);
  for(const n of [-edge+.43,edge-.43]) roadRibbon(b,from,to,n-.045,n+.045,.014,'#e7e5cf');
  const crossing=crossingPoint(0,ROAD_HALF_WIDTH);
  for(let s=from+2;s<to-3;s+=6.9) {
    const mid=roadEdge(s+1.6,0);
    if(Math.hypot(mid.x-crossing.x,mid.z-crossing.z)<5.5) continue;
    roadRibbon(b,s,s+3.35,-.055,.055,.017,'#e3ce80');
  }
  for(let along=.77;along<2*edge-.04;along+=1.18) {
    const end=along+.53;
    patchOfLand(b,[crossingPoint(-1.88,along),crossingPoint(1.88,along),crossingPoint(1.88,end),crossingPoint(-1.88,end)],.023,'#ebebd8');
  }
  const granites=['#c2bdab','#cbc5b0','#b9b8a7','#d2cbb7','#c0beaa'];
  for(const side of [-1,1]) {
    const h=side>0?.243:.123;
    for(let s=from;s<to;s+=1.16) {
      const a=roadEdge(s,side*edge),end=roadEdge(s+1.16,side*edge);
      const dx=end.x-a.x,dz=end.z-a.z;
      const length=Math.hypot(dx,dz);
      const tint=granites[Math.floor(rng()*granites.length)];
      b.box((a.x+end.x)/2,h/2,(a.z+end.z)/2,length-.009,h,.21,tint,-Math.atan2(dz,dx));
    }
    let count=0;
    for(let s=-47+(side<0?2:0);s<ARC_LENGTH+58;s+=6.65) {
      const p=roadEdge(s,side*(edge+2.18));
      if(Math.hypot(p.x-crossing.x,p.z-crossing.z)<10.4 || (p.x>-4.8&&p.x<8.7&&p.z<curbZAt(p.x)+.9)) continue;
      // A gap in the outside tree row keeps the footpath notice visible from the approach.
      if(side>0 && p.x>5 && p.x<13.8 && p.z<8.0) continue;
      const h=5.25+(rng()*.85)+(side>0?.62:0);
      plants.tree(p.x,p.z,h,[1,2,0,1,4,2][count%6],side>0?.24:-.065);
      if(count%3===0) {
        const post=roadEdge(s+2.40,side>0 ? edge+OUTER_SIDEWALK_WIDTH+.45 : -edge-.94);
        lamp(b,post.x,post.z,side>0?.24:.12);
      }
      count++;
    }
  }
}

function annex(b) {
  const x=-15.8,z=-2.8,w=9.8,d=6.6;
  b.box(x,2.19,z,w,3.9,d,'#cbd0b9');
  b.box(x,.45,z,w+.12,.42,d+.12,'#969f91');
  b.box(x,4.18,z,w+.48,.24,d+.48,'#e8e4cc');
  b.box(x,4.34,z,w+.10,.10,d+.10,'#99a79a');
  b.box(x-1.43,4.68,z+.34,3.1,.66,1.15,'#a9b4a6');
  for(let i=0;i<7;i++) b.box(x-2.68+i*.41,5.02,z+.34,.16,.055,.92,'#8e9c91');
  for(const side of [-1,1]) {
    for(let i=0;i<4;i++) {
      const px=x+(i-1.5)*2.31, pz=z+side*(d/2+.055);
      b.box(px,2.41,pz,1.66,1.61,.11,'#9da99f');
      b.box(px,2.43,pz+side*.065,1.47,1.43,.07,'#537680');
      b.box(px,2.42,pz+side*.118,.074,1.44,.045,'#d1d6c6');
      b.box(px,2.67,pz+side*.117,1.44,.073,.045,'#c1cbba');
      b.box(px,1.56,pz+.03,1.8,.12,.32,'#e2dec8');
    }
    for(let j=0;j<2;j++) {
      const pz=z+(j-.5)*2.77,px=x+side*(w/2+.05);
      b.box(px,2.42,pz,.12,1.60,1.73,'#91a199');
      b.box(px+side*.07,2.42,pz,.065,1.41,1.52,'#4a717b');
      b.box(px+side*.11,2.42,pz,.04,1.42,.075,'#cbd2c1');
    }
  }
}

function woodland(b,plants,rng) {
  const green=['#58805b','#668856','#6e905a','#809762','#678f63','#73945d'];
  const pick=()=>green[Math.floor(rng()*green.length)];
  function clearanceAt(x,z) {
    return outerCurbDistance(x,z)-OUTER_SIDEWALK_WIDTH;
  }
  function plantShrub(x,z,radius,planted=true) {
    // Clip the whole crown against both carriageways, including the curved sidewalk.
    const fit=Math.min(radius,(z+8.95)*.94,clearanceAt(x,z)*.92);
    if(fit>.23) plants.shrub(x,z,fit,.24,pick(),planted);
  }
  // The shoulder at the west edge of the bricks is solid thicket all the way to the curb.
  // Keep the tops lower beside the scanner so the moving lamp is visible over the leaves.
  for(let row=0;row<10;row++) {
    const centerX=-4.94-row*1.89;
    const zEnd=Math.min(24,curbZAt(centerX)-1.7);
    for(let z=-7.97+(row%2)*.31;z<zEnd;z+=1.68) {
      const x=centerX+(rng()-.5)*.24;
      if(x<-10.3&&x>-21.3&&z>-6.8&&z<1.0) continue;
      let radius=.99+rng()*.28;
      if(row===0) radius=Math.min(radius,Math.abs(x+3.91)*.97);
      const clumpZ=Math.min(z+(rng()-.5)*.32,zEnd-.29);
      plantShrub(x,clumpZ,radius);
    }
  }
  for(const [x,z,h,k] of [[-8.34,3.7,5.2,1],[-20.7,7.2,6.2,4],[-22.8,-3.0,6.15,1],[-26.0,1.6,5.85,2],[-23.6,14.0,6.47,0]]) plants.tree(x,z,h,k);
  // Scattered bushes merge into a continuous bank on the far (east) side of the trail.
  for(let row=0;row<7;row++) {
    for(let slot=0,z=-8.22+(row%2)*.58;z<4.42;z+=1.64,slot++) {
      const r=.77+rng()*.41;
      const x=rightEdgeAt(z)+.36+r+row*1.83+(rng()*.16);
      const trailOpening=row===0 && (slot===4 || slot===5);
      plantShrub(x,z+(rng()-.5)*.36,r,!trailOpening);
    }
  }
  for(const [x,z,h,k] of [[9.0,-7.0,5.5,3],[10.9,-2.63,3.35,1],[12.7,-5.4,5.83,1],[14.8,-1.9,4.70,2],[16.6,-6.31,6.2,3],[19.4,-2.8,5.6,0],[22,-5.2,6.1,1],[25.7,-2.9,6.04,2],[28.4,-5.2,5.4,3]]) {
    if(clearanceAt(x,z)>h*.28) plants.tree(x,z,h,k);
  }
  const stones=new THREE.IcosahedronGeometry(1,0);
  const palette=['#a8a18a','#c6b798','#d1c0a1','#b3aa91'];
  for(let n=0;n<147;n++) {
    const z=-8.85+rng()*14.56;
    const x=trailCenterAt(z)+(rng()-.5)*1.84;
    const s=.023+rng()*.054;
    if(z+s>curbZAt(x)-.10) continue;
    b.add(stones,x,.253,z,s*1.34,s*.39,s,palette[n%4],0,rng()*TAU);
  }
}

function grounds(root,b,plants,rng) {
  const brick=pavers(false), tile=pavers(true);
  const turf=landscapeTexture(true), asphalt=landscapeTexture(false);
  const textures={turf:covering(turf),asphalt:covering(asphalt),tile:covering(tile),brick:covering(brick)};
  textures.turf.userData.lawn=true;
  const lawn=new THREE.MeshStandardMaterial({vertexColors:true,roughness:.9});
  lawn.userData.lawn=true;
  b.add(boxShape,0,-.42,-13,205,.7,208,'#94b67c',0,0,0,lawn);
  avenue(b,plants,rng,textures);
  b.box(0,-.06,-12.2,179,.12,6.4,'#5f6d72');
  b.box(0,-.004,-18.35,179,.18,5.9,'#cabca1');
  groundTile(root,b.crushing,asphalt,0,.003,-12.2,120,6.4,3.40);
  groundTile(root,b.crushing,tile,0,.092,-18.35,101,5.9,4.8);
  const brickFace=samples(-3.9,3.9,.28,x=>({x,z:curbZAt(x)}));
  patchOfLand(b,[...brickFace,{x:3.9,z:-9},{x:-3.9,z:-9}],.246,'#ffffff',textures.brick,4.16);
  // This dirt strip occupies the same narrow corridor as the playable trail.
  const trailFront=(f)=>{
    let z=6;
    for(let i=0;i<6;i++) z=curbZAt(f(z));
    return z;
  };
  const edgeA=z=>Math.max(3.91,2*trailCenterAt(z)-rightEdgeAt(z)-.20);
  const edgeB=z=>rightEdgeAt(z)+.23;
  const boundary=fn=>samples(-8.985,trailFront(fn),.23,z=>({x:fn(z),z}));
  const trailA=boundary(edgeA), trailB=boundary(edgeB);
  const gravel=landscapeTexture(false);
  const gravelMat=covering(gravel);
  // Warm limestone in the wheel tracks, fringed by moss and leaves.
  patchOfLand(b,[...trailA,...trailB.reverse()],.249,'#d0bd94');
  const insetA=z=>edgeA(z)+.11+.065*Math.sin(z*2.8);
  const insetB=z=>edgeB(z)-.11-.05*Math.sin(z*4.1);
  gravelMat.color.setRGB(4.9,3,1.85);
  patchOfLand(b,[...boundary(insetA),...boundary(insetB).reverse()],.251,'#ffffff',gravelMat,2.5);
  // Segmented granite edges on the narrower institute service road.
  const granites=['#c2bdab','#cbc5b0','#b9b8a7','#d2cbb7','#c0beaa'];
  for(let i=-40;i<=40;i++) {
    const c=granites[Math.floor(rng()*granites.length)];
    b.box(i*1.28,.116,-9.0,1.266,.232,.17,c);
    b.box(i*1.28,.045,-15.4,1.265,.09,.17,c);
  }
  for(const side of [-1,1]) {
    for(let z=-8.93;z<curbZAt(side*3.94)-.58;z+=1.13){
      b.box(side*3.94,.24,z+.55,.083,.055,1.10,'#b7b6a1');
    }
  }
  for(let x=-53;x<=54;x+=6.7) {
    if(Math.abs(x)>3.7) b.box(x,.011,-12.2,2.35,.018,.083,'#d9d2b8');
  }
  for(const side of [-1,1]){
    for(let i=0;i<4;i++) {
      const x=side*(11.4+i*4.9);
      b.box(x,.016,-14.16,.067,.016,1.82,'#c4cbb8');
      b.box(x+side*.43,.016,-13.27,.91,.016,.065,'#c4cbb8');
    }
  }
  for(const [x,z] of [[5.4,-9.35],[-18.8,-9.35]]){
    b.box(x,.017,z,.65,.025,.28,'#485954');
    for(let i=0;i<6;i++) b.box(x-.24+i*.092,.034,z,.022,.012,.22,'#8b9385');
  }
  for(const [x,z] of [[-1.8,3.2],[-19,-11.5]]){
    const y=z>0&&z<6?.246:.019;
    b.cylinder(x,y+.004,z,.34,.34,.008,'#888b79',16);
    b.cylinder(x,y+.012,z,.295,.295,.009,'#999b88',16);
    for(let j=-2;j<=2;j++) b.box(x,y+.023,z+j*.084,.46-Math.abs(j)*.032,.008,.018,'#858b79');
  }
  // The flecks on the paths are single fallen sycamore leaves, with fewer on the riding line.
  const leaf=new THREE.CircleGeometry(1,5);
  const ochres=['#c19347','#d3aa55','#b77743','#b48d49','#d8b973','#a98b51'];
  for(let i=0;i<155;i++){
    const x=(rng()-.5)*42,z=-8.7+rng()*14.45;
    if(z>curbZAt(x)-.22 || (Math.abs(x)<1.7&&rng()<.60)) continue;
    const a=rng()*TAU;
    const s=.028+rng()*.063;
    b.add(leaf,x,.259+rng()*.008,z,s*1.39,s,1,ochres[(rng()*ochres.length)|0],-Math.PI/2,0,a);
  }
  for(let i=0;i<420;i++) {
    const x=(rng()-.5)*68,z=-8.8+rng()*12.95;
    if(Math.abs(x)<4.16||z>curbZAt(x)-1.70||(x>3.9&&x<edgeB(z))) continue;
    const c=['#89a86a','#97b577','#92af71','#9ab877'][(rng()*4)|0];
    b.add(leaf,x,.242,z,.09+rng()*.13,.055+rng()*.08,1,c,-Math.PI/2,0,rng()*TAU,lawn);
  }
  woodland(b,plants,rng);
  b.prop(-15.8,-2.8,4.98,3.38,.238,()=>annex(b));
  for(const [x,z,h,k] of [[-19,-22,7.1,3],[20,-22,6.5,1],[27,-18.8,7.9,1],[-27,-18.8,7.3,2],[-21,-34.5,8.4,2],[21,-36.8,8.8,3],[-29,-30.5,7.9,1],[-33,-29,8.1,3],[31,-36,8.0,2]]) plants.tree(x,z,h,k,0);
  for(let i=0;i<14;i++){
    const x=-49+i*7.1+(rng()-.5)*2.3,z=-49-rng()*3.9;
    plants.tree(x,z,6.2+rng()*3.4,(rng()*4)|0,0);
  }
  for(const [x,z] of [[8.6,-5.71],[9.3,-5.69],[9.9,-5.88],[-9.5,-6.6],[-10.1,-6.25],[-10.6,-6.6]]) {
    for(let n=0;n<8;n++){
      const px=x+(rng()-.5)*.9,pz=z+(rng()-.5)*.55;
      b.plant(px,pz,.24,()=>{
        b.bar([px,.24,pz],[px+.025,.36,pz],.014,'#819764',.008,3);
        b.add(new THREE.IcosahedronGeometry(.046,0),px+.025,.385,pz,1.15,.65,1,'#edca75');
      });
    }
  }
  const blade = new THREE.BufferGeometry();
  blade.setAttribute('position',new THREE.Float32BufferAttribute([-.035,0,0,.033,0,0,.025,.19,.034],3));
  blade.computeVertexNormals();
  for(let i=0;i<118;i++) {
    const side=rng()<.5?-1:1, px=side*(7.4+rng()*21), pz=-7+rng()*10.6;
    if(pz>curbZAt(px)-1.75)continue;
    b.plant(px,pz,.239,()=>{
      for(let n=0;n<5;n++) b.add(blade,px+(rng()-.5)*.17,.239,pz+(rng()-.5)*.15,1,.61+rng()*.7,1,n%2?'#6e945a':'#9cb975',0,rng()*TAU);
    });
  }
  // Foundation plantings frame the institute steps.
  const blossom=new THREE.IcosahedronGeometry(1,0);
  for(const [px,pz,pw,baseY] of [[-12.7,-23.2,5.5,-.04],[12.7,-23.2,5.5,-.04]]) {
    b.box(px,baseY+.043,pz,pw,.086,.83,'#827e60');
    for(const side of [-1,1]) b.box(px,baseY+.063,pz+side*.439,pw+.09,.125,.075,'#adb199');
    for(let i=0;i<Math.ceil(pw*7);i++) {
      const x=px+(rng()-.5)*(pw-.22),z=pz+(rng()-.5)*.70,scale=.65+rng()*.51;
      b.plant(x,z,baseY+.086,()=>{
        b.add(blossom,x,baseY+.17,z,.16*scale,.15*scale,.16*scale,i%3?'#58875f':'#67936c',0,rng()*TAU);
        const tint=['#dba479','#e6bda9','#d99176','#ecd29a','#be91a8'][Math.floor(rng()*5)];
        for(let k=0;k<3;k++) b.add(blossom,x+(rng()-.5)*.23,baseY+.25+rng()*.06,z+(rng()-.5)*.24,.069*scale,.052*scale,.071*scale,tint);
      });
    }
  }
}

function makeBarrier(parent,x) {
  const g=new THREE.Group();
  g.position.set(x,.244,-2.7);
  parent.add(g);
  const b=batch(g);
  const rock=new THREE.Shape();
  rock.moveTo(-.427,.025);rock.lineTo(.425,.025);rock.lineTo(.419,.577);
  rock.lineTo(.375,.623);rock.lineTo(-.399,.616);rock.lineTo(-.438,.565);rock.closePath();
  b.add(new THREE.ExtrudeGeometry(rock,{depth:.515,bevelEnabled:true,bevelSegments:1,steps:1,bevelThickness:.022,bevelSize:.018}),0,0,-.254,1,1,1,'#a3a8a1');
  b.box(0,.626,.002,.78,.015,.478,'#b7bbb0');
  // L-shaped red and white reflector tape wraps the front corners and the top.
  for(const side of [-1,1]){
    b.box(side*.32,.509,.285,.118,.151,.014,'#ece9d9');
    b.box(side*.32,.386,.285,.118,.097,.016,'#c75543');
    b.box(side*.32,.565,.125,.118,.15,.26,'#eae9da');
    b.box(side*.32,.641,.15,.118,.015,.155,'#cd5746');
  }
  const rng=seeded(2162+Math.round((x+4)*879));
  for(let n=0;n<26;n++){
    const px=(rng()-.5)*.78,py=.07+rng()*.49;
    b.box(px,py,.287,.008+rng()*.015,.009,.004,rng()<.5?'#90978f':'#b9bdb1');
  }
  b.flush();
  return g;
}

/**
 * Build the rideable miniature. The scanner head faces local +Z, so its yaw may
 * be set directly to atan2(directionX, directionZ) by the game's sweep logic.
 */
export function createWorld(scene) {
  const root=new THREE.Group();
  root.name='Research institute campus';
  scene.add(root);
  const rng=seeded(7193);
  const crushing=createCrushing(root);
  const b=batch(root,crushing);
  const plants=garden(b,rng);
  grounds(root,b,plants,rng);
  b.prop(0,-30.4,17.7,5.17,.01,()=>institute(b),[0,-23.32,9.3,3.74]);
  distantBuildings(b);
  b.prop(-11.2,-16.8,2.48,.40,.09,()=>campusSigns(b));
  const carPanels=COURSE_CARS.map(car=>parkedCourseCar(b,car,plants));
  const previousScuffs=COURSE_CARS.map(()=>0);
  function setCarScuffs(masks) {
    for(let i=0;i<carPanels.length;i++) {
      const mask=masks[i]??0;
      if(mask===previousScuffs[i])continue;
      carPanels[i].forEach((material,k)=>crushing.setMaterialVisible(material,Boolean(mask & (1<<k))));
      previousScuffs[i]=mask;
    }
  }
  for(const [x,paint,reverse] of [[-14.5,'#617b82',true],[-19.4,'#b3b9a8',false],[13.5,'#b86350',false],[18.4,'#e4d9b8',true]]) {
    b.prop(x,-14.0,2.02,.82,0,()=>parkedCar(b,x,-14.0,paint,plants,reverse));
  }
  for(let i=0;i<5;i++){
    const x=10.4+i*.64;
    const z=-18.05+(i%2)*.5;
    b.prop(x,z,.81,.19,.09,()=>cycle(b,x,z,['#799d88','#be994d','#425f62','#b66f54','#709aa7'][i],!!(i%2)));
  }
  b.prop(11.6,-18.29,1.95,.09,.09,()=>{
    b.box(11.6,.34,-18.29,3.9,.075,.09,iron);
    for(const x of [9.85,13.35]) b.cylinder(x,.24,-18.29,.046,.046,.37,iron,7);
  });
  for(const x of [-14.7,15.6]) b.prop(x,-17.8,1.16,.36,.09,()=>bench(b,x,-17.8));
  for(const [x,z,y] of [[-13.4,-16.2,.09],[10.0,-16.35,.09],[31.8,-16.3,.09],[-30.7,-16.3,.09]]) lamp(b,x,z,y);
  const scannerBody=b.prop(-5,-4.8,.34,.34,.24,()=>{
    b.cylinder(-5,.31,-4.8,.29,.34,.14,'#b5b4a2',10);
    b.cylinder(-5,1.56,-4.8,.076,.108,2.52,'#d5d4c0',10);
    b.cylinder(-5,.74,-4.8,.115,.117,.23,'#b8a15e',10);
    b.cylinder(-5,2.88,-4.8,.20,.15,.22,'#576961',10);
  });
  b.flush();
  const scanner=new THREE.Group();
  scanner.name='Arcade scanner';
  scanner.position.set(-5,3.03,-4.8);
  root.add(scanner);
  const head=batch(scanner);
  head.box(0,0,.20,.44,.33,.72,'#d8d8c2');
  head.box(0,.16,.28,.49,.075,.81,'#eee7c9');
  head.box(0,-.004,.579,.353,.237,.07,'#405859');
  head.add(new THREE.CylinderGeometry(.083,.083,.077,12),0,0,.634,1,1,1,'#80c5b3',Math.PI/2);
  head.box(.157,.06,.622,.036,.034,.02,'#d8c75a');
  head.flush();
  crushing.setScanner(scannerBody,scanner);
  return { barriers: [-3,-2,-1,0,1,2,3].map(x=>makeBarrier(root,x)), scanner, sign:makeTrailSign(root),
    crushAt:crushing.crushAt,resetCrushing:crushing.resetCrushing,rollerGroundAt:crushing.rollerGroundAt,
    registerGroundMark:crushing.register,setCarScuffs };
}
