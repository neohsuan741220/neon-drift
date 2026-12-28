function createUnderglowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 8, 64, 64, 62);
  grad.addColorStop(0, 'rgba(255,255,255,0.95)');
  grad.addColorStop(0.45, 'rgba(255,255,255,0.45)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(canvas);
}

import * as THREE from 'three';
import { CAR_PROFILES } from '../sim/upgrades';
import type { CarId } from '../sim/types';

export interface PlayerCarRig {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  wheels: THREE.Object3D[];
  flames: THREE.Mesh[];
  underglowLight: THREE.PointLight;
  underglowMat: THREE.MeshBasicMaterial;
  trimMat: THREE.MeshStandardMaterial;
  shieldMesh: THREE.Mesh;
  shieldMat: THREE.MeshBasicMaterial;
  update: (
    dt: number,
    speed: number,
    yaw: number,
    roll: number,
    pitch: number,
    nitroActive: boolean,
    drifting: boolean,
    shields: number,
    invulnTimer: number,
    time: number,
    primaryColor: THREE.Color,
    showShield: boolean,
    carY?: number,
    apexDrifting?: boolean
  ) => void;
}

export function createPlayerCarRig(carId: CarId = 'apex'): PlayerCarRig {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const hullMat = new THREE.MeshPhysicalMaterial({
    color: CAR_PROFILES[carId].color,
    metalness: 0.5,
    roughness: 0.3,
    clearcoat: 1,
    clearcoatRoughness: 0.2,
  });

  const accentHullMat = new THREE.MeshStandardMaterial({
    color: CAR_PROFILES[carId].color,
    metalness: 0.78,
    roughness: 0.28,
  });

  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x050814,
    metalness: 0.95,
    roughness: 0.08,
    emissive: 0x0a1c38,
    emissiveIntensity: 0.45,
  });

  const trimMat = new THREE.MeshStandardMaterial({
    color: 0x00f0ff,
    emissive: 0x00f0ff,
    emissiveIntensity: 2.2,
    roughness: 0.1,
    metalness: 0.2,
  });

  const tailLightMat = new THREE.MeshStandardMaterial({
    color: 0xff1e4d,
    emissive: 0xff1e4d,
    emissiveIntensity: 3.2,
    roughness: 0.1,
  });

  const headLightMat = new THREE.MeshStandardMaterial({
    color: 0xd8f8ff,
    emissive: 0x99f6ff,
    emissiveIntensity: 2.6,
    roughness: 0.1,
  });

  // Main lower wedge chassis
  const mainBody = new THREE.Mesh(sculptedHull(1.78, 0.42, 4.15, 0.78), hullMat);
  mainBody.position.set(0, 0.46, 0);
  bodyGroup.add(mainBody);

  // Sloped front hood
  const nose = new THREE.Mesh(sculptedHull(1.56, 0.24, 1.45, 0.55), accentHullMat);
  nose.position.set(0, 0.52, -1.48);
  nose.rotation.x = 0.14;
  bodyGroup.add(nose);

  for (const side of [-1, 1]) {
    for (const z of [-1.3, 1.3]) {
      const fender = new THREE.Mesh(sculptedHull(0.5, 0.3, 1.05, 0.8), hullMat);
      fender.position.set(side * 0.87, 0.65, z);
      bodyGroup.add(fender);
    }
    const intake = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.2, 0.85), glassMat);
    intake.position.set(side * 1.11, 0.5, 0.35);
    intake.rotation.y = side * 0.12;
    bodyGroup.add(intake);
  }
  for (let i = -2; i <= 2; i++) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.23, 0.65), hullMat);
    fin.position.set(i * 0.28, 0.27, 1.95);
    bodyGroup.add(fin);
  }

  // Front splitter lip
  const splitter = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.08, 0.45), hullMat);
  splitter.position.set(0, 0.24, -2.02);
  bodyGroup.add(splitter);

  // Side intake pods (widebody supercar stance)
  for (const side of [-1, 1]) {
    const pod = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.34, 2.35), accentHullMat);
    pod.position.set(side * 0.96, 0.43, 0.18);
    bodyGroup.add(pod);

    // Glowing neon side-skirt strip
    const sideStrip = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 3.25), trimMat);
    sideStrip.position.set(side * 1.11, 0.27, 0.05);
    bodyGroup.add(sideStrip);

    // Hood neon slash
    const hoodStrip = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.04, 1.35), trimMat);
    hoodStrip.position.set(side * 0.56, 0.65, -1.35);
    hoodStrip.rotation.x = 0.14;
    bodyGroup.add(hoodStrip);

    // Front angular headlights
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.08, 0.12), headLightMat);
    hl.position.set(side * 0.58, 0.47, -2.1);
    hl.rotation.y = side * -0.18;
    bodyGroup.add(hl);
  }

  // Sculpted tinted cockpit canopy
  const canopy = new THREE.Mesh(sculptedHull(1.28, 0.42, 1.85, 0.7), glassMat);
  canopy.position.set(0, 0.82, -0.08);
  bodyGroup.add(canopy);

  const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.26, 0.34, 0.72), glassMat);
  windshield.position.set(0, 0.75, -1.06);
  windshield.rotation.x = 0.52;
  bodyGroup.add(windshield);

  const rearDeck = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.3, 1.15), accentHullMat);
  rearDeck.position.set(0, 0.74, 1.25);
  rearDeck.rotation.x = -0.18;
  bodyGroup.add(rearDeck);

  // Rear wing / spoiler
  const wingBlade = new THREE.Mesh(new THREE.BoxGeometry(2.08, 0.07, 0.42), hullMat);
  wingBlade.position.set(0, 1.06, 1.86);
  wingBlade.rotation.x = 0.1;
  bodyGroup.add(wingBlade);
  wingBlade.scale.x = carId === 'razor' ? 1.15 : carId === 'titan' ? 0.85 : 1;
  if (carId === 'titan') {
    const scoop = new THREE.Mesh(sculptedHull(0.7, 0.22, 0.8, 0.85), hullMat);
    scoop.position.set(0, 0.79, -1.3);
    bodyGroup.add(scoop);
  }

  const wingNeon = new THREE.Mesh(new THREE.BoxGeometry(2.06, 0.04, 0.06), trimMat);
  wingNeon.position.set(0, 1.08, 2.08);
  bodyGroup.add(wingNeon);

  for (const side of [-1, 1]) {
    const strut = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.36, 0.24), hullMat);
    strut.position.set(side * 0.62, 0.88, 1.82);
    bodyGroup.add(strut);

    const endplate = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.24, 0.54), trimMat);
    endplate.position.set(side * 1.05, 1.06, 1.86);
    bodyGroup.add(endplate);
  }

  // Wide crimson LED tail-light bar (signature rear silhouette!)
  const tailBar = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.13, 0.1), tailLightMat);
  tailBar.position.set(0, 0.62, 2.09);
  bodyGroup.add(tailBar);

  // Rear diffuser
  const diffuser = new THREE.Mesh(new THREE.BoxGeometry(1.64, 0.22, 0.22), hullMat);
  diffuser.position.set(0, 0.29, 2.06);
  bodyGroup.add(diffuser);

  // Dual rear thruster cones + dynamic Nitro flames
  const thrusterMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    metalness: 0.9,
    roughness: 0.2,
  });
  const flameMat = new THREE.MeshBasicMaterial({
    color: 0x00f6ff,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const innerFlameMat = new THREE.MeshBasicMaterial({
    color: 0xffe066,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  const flames: THREE.Mesh[] = [];
  for (const side of [-0.42, 0.42]) {
    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 0.34, 12), thrusterMat);
    nozzle.rotation.x = Math.PI / 2;
    nozzle.position.set(side, 0.38, 2.16);
    bodyGroup.add(nozzle);

    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.17, 1.25, 10), flameMat);
    flame.rotation.x = Math.PI / 2;
    flame.position.set(side, 0.38, 2.8);
    bodyGroup.add(flame);
    flames.push(flame);

    const core = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.72, 8), innerFlameMat);
    core.rotation.x = Math.PI / 2;
    core.position.set(side, 0.38, 2.62);
    bodyGroup.add(core);
    flames.push(core);
  }

  // 4 Wheels with glowing neon rim rings
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x0c0e14, roughness: 0.85, metalness: 0.1 });
  const rimMat = new THREE.MeshStandardMaterial({
    color: 0x00f0ff,
    emissive: 0x00f0ff,
    emissiveIntensity: 1.8,
  });
  const wheels: THREE.Object3D[] = [];
  const wheelCoords: [number, number, number][] = [
    [-0.98, 0.34, -1.26],
    [0.98, 0.34, -1.26],
    [-1.02, 0.36, 1.28],
    [1.02, 0.36, 1.28],
  ];
  for (const [wx, wy, wz] of wheelCoords) {
    const wheelGroup = new THREE.Group();
    wheelGroup.position.set(wx, wy, wz);
    const tire = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.28, 16), tireMat);
    tire.rotation.z = Math.PI / 2;
    wheelGroup.add(tire);

    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.035, 8, 16), rimMat);
    rim.rotation.y = Math.PI / 2;
    rim.position.x = wx < 0 ? -0.145 : 0.145;
    wheelGroup.add(rim);

    bodyGroup.add(wheelGroup);
    wheels.push(wheelGroup);
  }

  // Soft radial underglow pool + dynamic point light
  const underglowTex = createUnderglowTexture();
  const underglowMat = new THREE.MeshBasicMaterial({
    map: underglowTex,
    color: 0x00f0ff,
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const underglowPlane = new THREE.Mesh(new THREE.PlaneGeometry(3.5, 6.0), underglowMat);
  underglowPlane.rotation.x = -Math.PI / 2;
  underglowPlane.position.set(0, 0.04, 0.05);
  root.add(underglowPlane);

  const underglowLight = new THREE.PointLight(0x00f0ff, 0, 4, 2);
  underglowLight.position.set(0, 0.4, 0.2);
  bodyGroup.add(underglowLight);

  // Translucent Aegis Shield shell
  const shieldMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.18,

    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const shieldMesh = new THREE.Mesh(new THREE.TorusGeometry(1.35, 0.018, 8, 72), shieldMat);
  shieldMesh.rotation.x = Math.PI / 2;
  shieldMesh.scale.set(1, 1.82, 1);
  shieldMesh.position.set(0, 0.17, 0);
  bodyGroup.add(shieldMesh);

  const update: PlayerCarRig['update'] = (
    dt,
    speed,
    yaw,
    roll,
    pitch,
    nitroActive,
    drifting,
    shields,
    invulnTimer,
    time,
    primaryColor,
    showShield,
    carY = 0,
    apexDrifting = false
  ) => {
    bodyGroup.position.y = carY;
    bodyGroup.rotation.y = yaw;
    bodyGroup.rotation.z = roll;
    bodyGroup.rotation.x = pitch;
    const shadowScale = Math.max(0.45, 1 - carY * 0.12);
    underglowPlane.scale.set(shadowScale, shadowScale, 1);
    underglowPlane.rotation.z = -yaw;

    // Spin wheels proportionally to speed
    const wheelSpin = speed * dt * 2.8;
    for (const w of wheels) {
      w.rotation.x -= wheelSpin;
    }

    // Thruster flames
    const flicker = 0.85 + Math.sin(time * 60) * 0.18;
    const baseLen = nitroActive ? 2.45 : drifting ? 0.95 : 0.42;
    const baseRad = nitroActive ? 1.35 : 0.85;
    for (let i = 0; i < flames.length; i++) {
      const f = flames[i];
      const isCore = i % 2 === 1;
      const len = baseLen * flicker * (isCore ? 0.72 : 1.0);
      f.scale.set(baseRad, len, baseRad);
      f.position.z = 2.18 + len * (isCore ? 0.36 : 0.62);
    }

    // Trim & underglow color pulse (softens while airborne)
    const airFade = Math.max(0.25, 1 - carY * 0.18);
    if (nitroActive) {
      trimMat.color.setHex(0xffd24c);
      trimMat.emissive.setHex(0xffaa00);
      trimMat.emissiveIntensity = 1.8;
      underglowMat.color.setHex(0xffaa00);
      underglowMat.opacity = 0.68 * airFade;
      underglowLight.color.setHex(0xffaa00);
      underglowLight.intensity = 0;
    } else if (apexDrifting) {
      trimMat.color.setHex(0xffd24c);
      trimMat.emissive.setHex(0xffd24c);
      trimMat.emissiveIntensity = 2.0;
      underglowMat.color.setHex(0xffd24c);
      underglowMat.opacity = 0.64 * airFade;
      underglowLight.color.setHex(0xffd24c);
      underglowLight.intensity = 0;
    } else {
      trimMat.color.copy(primaryColor);
      trimMat.emissive.copy(primaryColor);
      trimMat.emissiveIntensity = drifting ? 1.5 : 0.8;
      underglowMat.color.copy(primaryColor);
      underglowMat.opacity = (drifting ? 0.56 : 0.4) * airFade;
      underglowLight.color.copy(primaryColor);
      underglowLight.intensity = 0;
    }

    // Invulnerability blink after shield break
    if (invulnTimer > 0) {
      bodyGroup.visible = Math.floor(time * 18) % 2 === 0;
    } else {
      bodyGroup.visible = true;
    }

    // Shield shell visibility (only in active gameplay)
    shieldMesh.visible = showShield && shields > 0;
    if (shieldMesh.visible) {

      shieldMat.opacity = 0.28 + Math.sin(time * 4.5) * 0.08;
      shieldMat.color.setHex(shields >= 2 ? 0x00ff9d : 0x38bdf8);
    }
  };

  return {
    root,
    bodyGroup,
    wheels,
    flames,
    underglowLight,
    underglowMat,
    trimMat,
    shieldMesh,
    shieldMat,
    update,
  };
}

function sculptedHull(width: number, height: number, length: number, taper: number): THREE.BufferGeometry {
  const geometry = new THREE.BoxGeometry(width, height, length);
  const positions = geometry.getAttribute('position');
  for (let i = 0; i < positions.count; i++) {
    const front = positions.getZ(i) < 0;
    const top = positions.getY(i) > 0;
    positions.setX(i, positions.getX(i) * (front ? taper : 1) * (top ? 0.85 : 1));
    if (front && top) positions.setY(i, positions.getY(i) * 0.45);
  }
  geometry.computeVertexNormals();
  return geometry;
}
