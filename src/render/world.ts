import * as THREE from 'three';
import { curveOffsetX, curveTangentYaw } from '../sim/track';
import { ROAD_HALF_WIDTH } from '../sim/types';

export interface WorldRig {
  group: THREE.Group;
  update: (
    distance: number,
    time: number,
    curvature: number,
    primaryColor: THREE.Color,
    secondaryColor: THREE.Color,
    fogColor: THREE.Color
  ) => void;
}

interface BendableMesh {
  geometry: THREE.BufferGeometry;
  baseX: Float32Array;
  worldZ: Float32Array;
}

function registerBendable(mesh: THREE.Mesh, isRoadPlane = false): BendableMesh {
  const pos = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
  const baseX = new Float32Array(pos.count);
  const worldZ = new Float32Array(pos.count);
  const meshZ = mesh.position.z;
  for (let i = 0; i < pos.count; i++) {
    baseX[i] = pos.getX(i);
    // Road PlaneGeometry is rotated -PI/2 around X, so local +Y maps to world -Z
    worldZ[i] = isRoadPlane ? meshZ - pos.getY(i) : meshZ + pos.getZ(i);
  }
  return { geometry: mesh.geometry, baseX, worldZ };
}

function applyBend(target: BendableMesh, curvature: number): void {
  const pos = target.geometry.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    pos.setX(i, target.baseX[i] + curveOffsetX(target.worldZ[i], curvature));
  }
  pos.needsUpdate = true;
}

function createRoadTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#090b16';
  ctx.fillRect(0, 0, 512, 512);

  const grad = ctx.createLinearGradient(0, 0, 512, 0);
  grad.addColorStop(0, 'rgba(0, 240, 255, 0.14)');
  grad.addColorStop(0.15, 'rgba(18, 22, 42, 0.35)');
  grad.addColorStop(0.5, 'rgba(28, 34, 62, 0.52)');
  grad.addColorStop(0.85, 'rgba(18, 22, 42, 0.35)');
  grad.addColorStop(1, 'rgba(255, 42, 133, 0.14)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  for (let i = 0; i < 28; i++) {
    const x = (i * 71) % 512;
    ctx.fillStyle = i % 2 ? 'rgba(70, 180, 205, 0.12)' : 'rgba(220, 75, 140, 0.09)';
    ctx.fillRect(x, (i * 97) % 512, 2 + i % 3, 32 + i % 45);
  }

  ctx.fillStyle = 'rgba(0, 240, 255, 0.08)';
  for (let y = 0; y < 512; y += 64) {
    ctx.fillRect(0, y, 512, 2);
  }

  ctx.fillStyle = '#00f0ff';
  ctx.fillRect(10, 0, 8, 512);
  ctx.fillStyle = '#ff2a85';
  ctx.fillRect(494, 0, 8, 512);

  const laneXs = [132, 256, 380];
  for (let i = 0; i < laneXs.length; i++) {
    const x = laneXs[i];
    ctx.fillStyle = i === 1 ? 'rgba(255, 255, 255, 0.72)' : 'rgba(0, 240, 255, 0.65)';
    for (let y = 16; y < 512; y += 128) {
      ctx.fillRect(x - 3, y, 6, 72);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 22);
  tex.anisotropy = 8;
  return tex;
}

function createBuildingTexture(accentHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#0b0d1d';
  ctx.fillRect(0, 0, 128, 256);

  for (let y = 10; y < 246; y += 14) {
    for (let x = 10; x < 118; x += 16) {
      const lit = ((x * 37 + y * 17) % 11) > 3;
      if (lit) {
        const bright = ((x + y) % 7) === 0;
        ctx.fillStyle = bright ? accentHex : 'rgba(130, 225, 255, 0.34)';
        ctx.fillRect(x, y, 10, 7);
      }
    }
  }

  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 0, 128, 6);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function createSunTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.clearRect(0, 0, 512, 512);
  ctx.save();
  ctx.beginPath();
  ctx.arc(256, 256, 240, 0, Math.PI * 2);
  ctx.clip();

  const grad = ctx.createLinearGradient(0, 16, 0, 496);
  grad.addColorStop(0, '#fff380');
  grad.addColorStop(0.42, '#ff8c2b');
  grad.addColorStop(0.78, '#ff2a85');
  grad.addColorStop(1, '#7c1cff');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  ctx.globalCompositeOperation = 'destination-out';
  const cuts = [
    [275, 6],
    [304, 9],
    [336, 13],
    [372, 17],
    [412, 22],
    [456, 28],
  ];
  for (const [y, h] of cuts) {
    ctx.fillRect(0, y, 512, h);
  }
  ctx.restore();

  return new THREE.CanvasTexture(canvas);
}

export function createWorldRig(): WorldRig {
  const group = new THREE.Group();
  const bendables: BendableMesh[] = [];

  // 1. Subdivided 4-lane cyber-asphalt highway (64 Z segments for smooth curves)
  const roadTex = createRoadTexture();
  const roadMat = new THREE.MeshStandardMaterial({
    map: roadTex,
    roughness: 0.62,
    metalness: 0.22,
  });
  const road = new THREE.Mesh(new THREE.PlaneGeometry(ROAD_HALF_WIDTH * 2, 320, 1, 64), roadMat);
  road.rotation.x = -Math.PI / 2;
  road.position.set(0, 0, -120);
  group.add(road);
  bendables.push(registerBendable(road, true));

  // Side cyber-grid ground plane extending to horizon
  const gridGroundMat = new THREE.MeshBasicMaterial({
    color: 0x0b0720,
  });
  const gridGround = new THREE.Mesh(new THREE.PlaneGeometry(520, 360), gridGroundMat);
  gridGround.rotation.x = -Math.PI / 2;
  gridGround.position.set(0, -0.08, -120);
  group.add(gridGround);

  // Segmented glowing side guardrails (64 Z segments to match curved road exactly)
  const leftRailMat = new THREE.MeshStandardMaterial({
    color: 0x00f0ff,
    emissive: 0x00f0ff,
    emissiveIntensity: 0.32,
  });
  const rightRailMat = new THREE.MeshStandardMaterial({
    color: 0xff2a85,
    emissive: 0xff2a85,
    emissiveIntensity: 0.32,
  });
  const railBaseMat = new THREE.MeshStandardMaterial({
    color: 0x16192c,
    metalness: 0.7,
    roughness: 0.35,
  });

  for (const side of [-1, 1]) {
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.52, 320, 1, 1, 64), railBaseMat);
    base.position.set(side * (ROAD_HALF_WIDTH + 0.24), 0.26, -120);
    group.add(base);
    bendables.push(registerBendable(base, false));

    const neon = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, 0.14, 320, 1, 1, 64),
      side < 0 ? leftRailMat : rightRailMat
    );
    neon.position.set(side * (ROAD_HALF_WIDTH + 0.04), 0.56, -120);
    group.add(neon);
    bendables.push(registerBendable(neon, false));
  }

  // 2. Recycled overhead neon light-arches
  const archCount = 11;
  const archSpacing = 28;
  const arches: THREE.Group[] = [];
  const archPillarMat = new THREE.MeshStandardMaterial({
    color: 0x14182b,
    metalness: 0.8,
    roughness: 0.25,
  });
  const archNeonMat = new THREE.MeshStandardMaterial({
    color: 0x00f0ff,
    emissive: 0x00f0ff,
    emissiveIntensity: 0.22,
  });
  const archAccentMat = new THREE.MeshStandardMaterial({
    color: 0xff2a85,
    emissive: 0xff2a85,
    emissiveIntensity: 0.18,
  });

  for (let i = 0; i < archCount; i++) {
    const arch = new THREE.Group();
    const xSpan = ROAD_HALF_WIDTH + 0.85;

    for (const side of [-1, 1]) {
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.45, 7.6, 0.55), archPillarMat);
      pillar.position.set(side * xSpan, 3.8, 0);
      arch.add(pillar);

      const strip = new THREE.Mesh(
        new THREE.BoxGeometry(0.12, 6.8, 0.12),
        i % 2 === 0 ? archNeonMat : archAccentMat
      );
      strip.position.set(side * (xSpan - 0.24), 3.6, 0.24);
      arch.add(strip);
    }

    const crossBeam = new THREE.Mesh(new THREE.BoxGeometry(xSpan * 2 + 0.5, 0.42, 0.55), archPillarMat);
    crossBeam.position.set(0, 7.55, 0);
    arch.add(crossBeam);

    const topNeon = new THREE.Mesh(
      new THREE.BoxGeometry(xSpan * 1.92, 0.14, 0.14),
      i % 2 === 0 ? archNeonMat : archAccentMat
    );
    topNeon.position.set(0, 7.3, 0.24);
    arch.add(topNeon);

    arch.position.z = -i * archSpacing;
    group.add(arch);
    arches.push(arch);
  }

  // 3. Recycled parallax neon city skyline on both sides
  const bldgTextures = [
    createBuildingTexture('#00f0ff'),
    createBuildingTexture('#ff2a85'),
    createBuildingTexture('#ffaa00'),
    createBuildingTexture('#a855f7'),
  ];
  const bldgMats = bldgTextures.map(
    (tex) =>
      new THREE.MeshStandardMaterial({
        map: tex,
        emissiveMap: tex,
        emissive: 0xffffff,
        emissiveIntensity: 0.16,
        roughness: 0.4,
        metalness: 0.5,
      })
  );

  const buildings: { mesh: THREE.Mesh; baseX: number; baseZ: number }[] = [];
  const citySpan = 300;
  for (let i = 0; i < 44; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const row = Math.floor(i / 2);
    const w = 6 + ((row * 7) % 9);
    const d = 7 + ((row * 5) % 8);
    const h = 16 + ((row * 13 + (side > 0 ? 7 : 0)) % 34);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), bldgMats[i % bldgMats.length]);
    const lateralOffset = ROAD_HALF_WIDTH + 6.5 + w * 0.5 + ((row * 11) % 16);
    const baseX = side * lateralOffset;
    const z = -((row / 22) * citySpan) + 20;
    mesh.position.set(baseX, h * 0.5 - 0.1, z);
    group.add(mesh);
    buildings.push({ mesh, baseX, baseZ: z });
  }

  // 4. Dramatic Synthwave Horizon Sun + Orbital Ring
  const sunTex = createSunTexture();
  const sunMat = new THREE.MeshBasicMaterial({
    map: sunTex,
    color: 0x999999,
    transparent: true,
    fog: false,
    depthWrite: false,
  });
  const sunMesh = new THREE.Mesh(new THREE.PlaneGeometry(76, 76), sunMat);
  sunMesh.position.set(0, 29, -245);
  group.add(sunMesh);

  const ringMat = new THREE.MeshBasicMaterial({
    color: 0x00f0ff,
    transparent: true,
    opacity: 0.24,
    fog: false,
    blending: THREE.AdditiveBlending,
  });
  const horizonRing = new THREE.Mesh(new THREE.TorusGeometry(48, 0.45, 8, 64), ringMat);
  horizonRing.position.set(0, 29, -248);
  horizonRing.rotation.x = 1.24;
  horizonRing.rotation.y = 0.25;
  group.add(horizonRing);

  // 5. Starfield sky
  const starCount = 700;
  const starPositions = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i++) {
    const t = i * 1.6180339;
    starPositions[i * 3] = Math.sin(t * 17.3) * 210;
    starPositions[i * 3 + 1] = 18 + Math.abs(Math.cos(t * 9.7)) * 125;
    starPositions[i * 3 + 2] = -60 - ((i * 53) % 210);
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
  const starMat = new THREE.PointsMaterial({
    color: 0xdbeafe,
    size: 1.15,
    transparent: true,
    opacity: 0.85,
    fog: false,
  });
  const stars = new THREE.Points(starGeo, starMat);
  group.add(stars);

  let lastCurvature = NaN;

  const update: WorldRig['update'] = (distance, time, curvature, primaryColor, secondaryColor, fogColor) => {
    roadTex.offset.y = (distance * (22 / 320)) % 1;

    // Bend road & guardrails smoothly when curvature changes
    if (Math.abs(curvature - lastCurvature) > 1e-5 || Number.isNaN(lastCurvature)) {
      for (const b of bendables) {
        applyBend(b, curvature);
      }
      lastCurvature = curvature;
    }

    // Recycle overhead light arches along the curved highway
    const totalArchSpan = archCount * archSpacing;
    for (let i = 0; i < arches.length; i++) {
      let z = ((distance - i * archSpacing) % totalArchSpan);
      if (z > 24) z -= totalArchSpan;
      if (z < -totalArchSpan + 24) z += totalArchSpan;
      arches[i].position.set(curveOffsetX(z, curvature), 0, z);
      arches[i].rotation.y = curveTangentYaw(z, curvature);
    }

    // Recycle parallax skyline along the curve
    const cityDist = distance;
    for (let i = 0; i < buildings.length; i++) {
      const b = buildings[i];
      let z = ((b.baseZ + cityDist * (0.35 + (i % 3) * 0.2)) % citySpan);
      if (z > 30) z -= citySpan;
      if (z < -citySpan + 30) z += citySpan;
      b.mesh.position.set(b.baseX + curveOffsetX(z, curvature), b.mesh.position.y, z);
    }

    // Subtle horizon sun parallax shift into the turn
    sunMesh.position.x = curvature * 46;
    horizonRing.position.x = curvature * 46;
    horizonRing.rotation.z = time * 0.22;

    leftRailMat.color.copy(primaryColor);
    leftRailMat.emissive.copy(primaryColor);
    rightRailMat.color.copy(secondaryColor);
    rightRailMat.emissive.copy(secondaryColor);
    archNeonMat.color.copy(primaryColor);
    archNeonMat.emissive.copy(primaryColor);
    archAccentMat.color.copy(secondaryColor);
    archAccentMat.emissive.copy(secondaryColor);
    ringMat.color.copy(primaryColor);
    gridGroundMat.color.copy(fogColor).multiplyScalar(0.65);
  };

  return { group, update };
}
