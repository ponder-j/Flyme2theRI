import assert from 'node:assert/strict';
import test from 'node:test';
import { BufferGeometry, Float32BufferAttribute, Group, IcosahedronGeometry, Mesh, MeshBasicMaterial } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createCrushing, drumFootprint, drumHits } from '../src/crushing.js';
import { createWorld } from '../src/world.js';

const floor = .24;

// World.batch bakes each plant's geometry into campus coordinates before
// registering its vertex range in a material shared by many plants.
function plantedBatch(plants) {
  const root = new Group();
  const crushing = createCrushing(root);
  const mesh = new Mesh(mergeGeometries(plants.map(p => p.geometry)), new MeshBasicMaterial());
  root.add(mesh);
  const pieces = plants.map(p => ({
    owner: crushing.plant(p.x, p.z, floor), count: p.geometry.attributes.position.count
  }));
  crushing.register(mesh, pieces);
  const positions = mesh.geometry.attributes.position.array;
  function vertices(index) {
    const first = pieces.slice(0, index).reduce((sum, piece) => sum + piece.count, 0);
    return positions.slice(first * 3, (first + pieces[index].count) * 3);
  }
  return { crushing, vertices };
}

function top(vertices) {
  return Math.max(...vertices.filter((_, i) => i % 3 === 1));
}

function grassTuft(x, z) {
  const points = [];
  for (let i = 0; i < 5; i++) {
    const angle = i * Math.PI * 2 / 5;
    const dx = Math.cos(angle), dz = Math.sin(angle);
    points.push(
      x - .035 * dz, floor, z + .035 * dx,
      x + .035 * dz, floor, z - .035 * dx,
      x + .17 * dx, floor + .34 + i * .035, z + .17 * dz
    );
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(points, 3));
  geometry.computeVertexNormals();
  return {x, z, geometry};
}

test('touching the overhanging edge of a rotated shrub crown flattens the whole shrub', () => {
  const x = 8.3, z = -2.1;
  const geometry = new IcosahedronGeometry(1, 1)
    .scale(1.35, .72, .83).rotateY(.34).translate(x + .29, floor + .72, z);
  const { crushing, vertices } = plantedBatch([{x, z, geometry}]);
  const original = vertices(0);
  const attr = geometry.attributes.position;
  let tip = 0;
  for (let i = 1; i < attr.count; i++) if (attr.getX(i) > attr.getX(tip)) tip = i;
  const tipX = attr.getX(tip), tipZ = attr.getZ(tip);
  const rollerX = tipX + .7, rollerZ = tipZ + 1;
  const drum = drumFootprint(rollerX, rollerZ, 0);
  assert.equal(drumHits(drum, x, z, .82, .82), false, 'the drum misses the narrow central planting footprint');
  assert.equal(drumHits(drum, tipX, tipZ, 0, 0), true, 'the drum crosses a visible leaf tip');

  geometry.computeBoundingBox();
  const bounds = geometry.boundingBox;
  const cornerX = bounds.max.x + .85, cornerZ = bounds.max.z + .45 + .96;
  crushing.crushAt(cornerX, cornerZ, 0);
  assert.deepEqual(vertices(0), original, 'an empty corner of the crown bounding box should remain clear');
  crushing.crushAt(rollerX, rollerZ, 0);
  const pressed = vertices(0);
  assert.ok(top(pressed) < floor + .2);
  crushing.crushAt(rollerX + 4, rollerZ, 0);
  assert.deepEqual(vertices(0), pressed);
  crushing.resetCrushing();
  assert.deepEqual(vertices(0), original);
});

test('a rolled grass tuft stays flat while neighboring blades in the same mesh remain upright', () => {
  const { crushing, vertices } = plantedBatch([grassTuft(8, -1), grassTuft(10, -1)]);
  const before = [vertices(0), vertices(1)];
  crushing.crushAt(8, 0, 0);
  const pressed = vertices(0);
  assert.ok(top(pressed) < floor + .12, 'all five blades should be lowered');
  assert.deepEqual(vertices(1), before[1]);
  crushing.crushAt(8, -5, 0);
  crushing.crushAt(8, 0, 0);
  assert.deepEqual(vertices(0), pressed, 'leaving and returning must not restore or compound the deformation');
  assert.deepEqual(vertices(1), before[1]);
  crushing.resetCrushing();
  assert.deepEqual([vertices(0), vertices(1)], before);
});

test('the campus batch keeps reused crown and grass geometry attached to their own plants', t => {
  // Only texture painting needs a canvas. Construct the same merged meshes as the browser.
  const noop = () => {};
  const context = {
    fillRect: noop, fillText: noop, strokeRect: noop, stroke: noop, beginPath: noop,
    moveTo: noop, lineTo: noop, putImageData: noop,
    createRadialGradient: () => ({addColorStop: noop}),
    createImageData: (w, h) => ({data: new Uint8ClampedArray(w * h * 4)})
  };
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {
    configurable: true, value: {createElement: () => ({getContext: () => context})}
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else delete globalThis.document;
  });

  const scene = new Group();
  const world = createWorld(scene);
  let crown, grass;
  scene.traverse(node => {
    if (!node.isMesh || !node.geometry.attributes.color) return;
    const p = node.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      // Pick the outermost elevated leaf of the east-bank shrub beside the trail sign.
      if (x > 6.2 && x < 7.8 && z > -3.8 && z < -2.6 && y > .55 && y < 1.2 && (!crown || x < crown.x)) {
        crown = {p, i, x, y, z};
      }
      // A blade is a tall triangle with both base vertices at the soil surface.
      if (!grass && i % 3 === 2 && x > 12 && x < 25 && z > -7 && z < 2 && y > .35 && y < .51 &&
          Math.abs(p.getY(i - 2) - .239) < .001 && Math.abs(p.getY(i - 1) - .239) < .001) {
        grass = {p, i, x, y, z};
      }
    }
  });
  assert.ok(crown && grass, 'the campus must contain crown and grass vertices in these plantings');
  world.crushAt(crown.x - .90, crown.z + .96, 0);
  assert.ok(crown.p.getY(crown.i) < .33);
  assert.equal(grass.p.getY(grass.i), grass.y);
  world.crushAt(grass.x, grass.z + .96, 0);
  assert.ok(grass.p.getY(grass.i) < .30);
  assert.ok(crown.p.getY(crown.i) < .33);
  world.resetCrushing();
  assert.equal(crown.p.getY(crown.i), crown.y);
  assert.equal(grass.p.getY(grass.i), grass.y);
});
