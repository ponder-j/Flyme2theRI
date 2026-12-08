import * as THREE from 'three';
import { parts } from './vehicles.js';

const paint = '#e8ab27', highlight = '#ffd34e', steel = '#7e8c90';
const frame = '#344043', rubber = '#283136', seat = '#344956';

function makeDrum(parent, z, radius, halfWidth) {
  const axle = new THREE.Group();
  axle.position.set(0, radius, z);
  parent.add(axle);
  const p = parts();
  p.pipe([-halfWidth, 0, 0], [halfWidth, 0, 0], radius, steel, radius, 36);
  for (const side of [-1, 1]) {
    const x = side * halfWidth;
    p.pipe([x, 0, 0], [x + side * .025, 0, 0], radius * .78, frame, radius * .78, 28);
    p.pipe([x + side * .026, 0, 0], [x + side * .055, 0, 0], radius * .49, paint, radius * .49, 24);
    for (let i = 0; i < 6; i++) {
      const a = i * Math.PI / 3;
      p.oval([x + side * .058, Math.cos(a) * radius * .32, Math.sin(a) * radius * .32], [.015, .023, .023], steel);
    }
  }
  p.finish(axle);
  return axle;
}

export function createRoller({ rider = true } = {}) {
  const group = new THREE.Group();
  const front = makeDrum(group, -.81, .45, .78);
  const rear = makeDrum(group, .78, .42, .70);
  const p = parts();
  p.box([0, .62, .15], [1.23, .34, 1.64], frame);
  p.box([0, .82, .10], [1.38, .15, 1.72], paint);
  p.sidePanel([[-1.24,.87],[-1.16,1.07],[-.44,1.14],[-.19,.89],[-.19,.77],[-1.24,.77]],1.13,paint,.035);
  p.box([0, 1.085, -.77], [.75, .035, .35], rubber);
  for (let i = 0; i < 5; i++) p.box([0, 1.108, -.91 + .062*i], [.67, .014, .015], steel);
  for (const side of [-1, 1]) {
    const x = side * .80;
    p.pipe([x,.47,-.81],[x,.80,-.25],.065,frame);
    p.pipe([side*.72,.45,.78],[side*.72,.82,.42],.068,frame);
    p.box([side*.62,.94,-1.18],[.16,.12,.08],'#fff0c1');
    p.box([side*.66,.79,.99],[.12,.10,.06],'#be4937');
    p.box([side*.69,.54,.08],[.17,.055,.38],steel);
    p.pipe([side*.57,.90,.78],[side*.57,2.19,.78],.047,frame);
  }
  p.box([0,2.21,.52],[1.42,.095,.94],highlight);
  p.box([0,2.15,.52],[1.32,.05,.86],frame);
  p.box([0,.99,.48],[.53,.12,.47],seat);
  p.box([0,1.18,.68],[.52,.38,.085],seat,-.12);
  p.pipe([0,.83,-.04],[0,1.34,-.19],.05,frame);
  const wheel = new THREE.Mesh(new THREE.TorusGeometry(.184,.022,7,28),
    new THREE.MeshStandardMaterial({color:rubber,roughness:.85}));
  wheel.rotation.x = Math.PI / 2 - .45;
  wheel.position.set(0,1.35,-.19);
  group.add(wheel);
  for (const side of [-1,1]) p.pipe([0,1.34,-.19],[side*.17,1.35,-.19],.014,frame);
  p.box([0,1.21,-.36],[.60,.15,.20],frame);
  p.box([0,1.292,-.36],[.22,.012,.092],'#9bc3ac');
  p.pipe([.34,.89,.24],[.34,1.22,.16],.025,steel);
  p.oval([.34,1.24,.15],[.048,.055,.048],'#b85335');
  if (rider) {
    for (const side of [-1,1]) {
      p.pipe([side*.19,1.49,.25],[side*.23,1.32,.11],.062,'#e9673e');
      p.pipe([side*.23,1.32,.11],[side*.15,1.35,-.16],.045,'#df7950');
      p.oval([side*.15,1.35,-.16],[.046,.038,.053],'#394447');
    }
  }
  p.finish(group);
  const operator = new THREE.Group();
  group.add(operator);
  if (rider) {
    const human = parts();
    human.oval([0,1.34,.39],[.215,.30,.14],'#e9673e');
    human.box([0,1.38,.25],[.37,.045,.025],'#eee6bb');
    human.oval([0,1.79,.34],[.14,.166,.13],'#cc8963');
    human.oval([0,1.90,.35],[.17,.11,.17],highlight);
    human.oval([0,1.87,.33],[.183,.031,.20],highlight);
    for (const side of [-1,1]) {
      human.pipe([side*.11,1.09,.42],[side*.15,1.04,.13],.077,seat);
      human.pipe([side*.15,1.04,.13],[side*.15,.87,.08],.055,seat);
      human.oval([side*.15,.86,.03],[.063,.045,.098],rubber);
    }
    human.finish(operator);
  }
  return {
    group,
    eyePosition(out) { return group.localToWorld(out.set(0,1.82,.32)); },
    showExterior(visible) { operator.visible = visible; },
    update(speed = 0, dt = 0) {
      const distance = speed * dt / 3.6 / group.scale.y;
      front.rotation.x -= distance / .45;
      rear.rotation.x -= distance / .42;
    },
  };
}
