import * as THREE from 'three';
import type { TrafficArchetype } from '../sim/types';

export const TRAFFIC_NEON_COLORS = [
  0xff2a85, // magenta
  0x00f0ff, // cyan
  0xffaa00, // amber
  0xa855f7, // violet
  0x00ff9d, // emerald
] as const;

const sharedBodyMat = new THREE.MeshStandardMaterial({
  color: 0x647389,
  metalness: 0.35,
  roughness: 0.48,
});

const sharedGlassMat = new THREE.MeshStandardMaterial({
  color: 0x070b18,
  metalness: 0.9,
  roughness: 0.12,
});

const sharedTailMat = new THREE.MeshStandardMaterial({
  color: 0xff2244,
  emissive: 0xff2244,
  emissiveIntensity: 4.2,
});

const sharedHeadMat = new THREE.MeshStandardMaterial({
  color: 0xffffff,
  emissive: 0xdbeafe,
  emissiveIntensity: 1.8,
});

const trimMats = TRAFFIC_NEON_COLORS.map(
  (hex) =>
    new THREE.MeshStandardMaterial({
      color: hex,
      emissive: hex,
      emissiveIntensity: 3.2,
      roughness: 0.15,
    })
);

export function createTrafficCarMesh(archetype: TrafficArchetype, colorIndex: number): THREE.Group {
  const g = new THREE.Group();
  const trimMat = trimMats[colorIndex % trimMats.length];

  const isTruck = archetype === 'cybertruck';
  const isInterceptor = archetype === 'interceptor';

  const bodyW = isTruck ? 2.02 : 1.78;
  const bodyH = isTruck ? 0.68 : 0.48;
  const bodyL = isTruck ? 4.55 : isInterceptor ? 4.2 : 3.85;

  const hull = new THREE.Mesh(new THREE.BoxGeometry(bodyW, bodyH, bodyL), sharedBodyMat);
  hull.position.set(0, 0.25 + bodyH * 0.5, 0);
  g.add(hull);

  const cabinH = isTruck ? 0.46 : 0.38;
  const cabinL = isTruck ? 2.4 : 1.75;
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(bodyW * 0.76, cabinH, cabinL), sharedGlassMat);
  cabin.position.set(0, 0.25 + bodyH + cabinH * 0.46, isTruck ? -0.1 : 0.05);
  g.add(cabin);

  // Neon trim strips on sides and roofline
  for (const side of [-1, 1]) {
    const strip = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.07, bodyL * 0.88), trimMat);
    strip.position.set(side * (bodyW * 0.51), 0.42, 0);
    g.add(strip);
  }
  const roofTrim = new THREE.Mesh(new THREE.BoxGeometry(bodyW * 0.74, 0.05, 0.12), trimMat);
  roofTrim.position.set(0, 0.25 + bodyH + cabinH * 0.94, cabinL * 0.42);
  g.add(roofTrim);

  // Rear glowing crimson tail bar (facing the player at +Z)
  const tail = new THREE.Mesh(new THREE.BoxGeometry(bodyW * 0.88, 0.14, 0.08), sharedTailMat);
  tail.position.set(0, 0.25 + bodyH * 0.62, bodyL * 0.5 + 0.02);
  g.add(tail);

  // Front headlights (-Z)
  const head = new THREE.Mesh(new THREE.BoxGeometry(bodyW * 0.78, 0.1, 0.08), sharedHeadMat);
  head.position.set(0, 0.25 + bodyH * 0.52, -bodyL * 0.5 - 0.02);
  g.add(head);

  // Four dark wheels and bright rear corners make the hazard silhouette readable.
  for (const side of [-1, 1]) {
    for (const z of [-bodyL * 0.3, bodyL * 0.3]) {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.22, 10), sharedGlassMat);
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(side * bodyW * 0.46, 0.32, z);
      g.add(wheel);
    }
    const marker = new THREE.Mesh(new THREE.BoxGeometry(0.12, bodyH + cabinH * 0.6, 0.09), trimMat);
    marker.position.set(side * bodyW * 0.46, 0.65, bodyL * 0.5 + 0.04);
    g.add(marker);
  }
  return g;
}

const orbCoreMat = new THREE.MeshStandardMaterial({
  color: 0xffd24c,
  emissive: 0xffaa00,
  emissiveIntensity: 2.6,
  metalness: 0.4,
  roughness: 0.15,
});

const orbRingMat = new THREE.MeshBasicMaterial({
  color: 0xfff08a,
  transparent: true,
  opacity: 0.75,
  blending: THREE.AdditiveBlending,
});

export function createOrbMesh(): THREE.Group {
  const g = new THREE.Group();
  const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.42, 0), orbCoreMat);
  core.position.y = 0.85;
  g.add(core);

  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.045, 8, 20), orbRingMat);
  ring.position.y = 0.85;
  g.add(ring);

  return g;
}

const padBaseMat = new THREE.MeshStandardMaterial({
  color: 0x052e2b,
  emissive: 0x00ff9d,
  emissiveIntensity: 0.62,
  roughness: 0.2,
});

const padChevronMat = new THREE.MeshBasicMaterial({
  color: 0x99ffe0,
  transparent: true,
  opacity: 0.52,
  blending: THREE.AdditiveBlending,
});

export function createBoostPadMesh(): THREE.Group {
  const g = new THREE.Group();
  const plate = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.06, 5.2), padBaseMat);
  plate.position.y = 0.04;
  g.add(plate);

  for (let i = -1; i <= 1; i++) {
    const barL = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.04, 0.22), padChevronMat);
    barL.position.set(-0.38, 0.09, i * 1.35);
    barL.rotation.y = 0.52;
    g.add(barL);

    const barR = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.04, 0.22), padChevronMat);
    barR.position.set(0.38, 0.09, i * 1.35);
    barR.rotation.y = -0.52;
    g.add(barR);
  }
  return g;
}

const pylonMat = new THREE.MeshStandardMaterial({
  color: 0x1e1b2e,
  metalness: 0.8,
  roughness: 0.25,
});

const laserBeamMat = new THREE.MeshStandardMaterial({
  color: 0xff1e56,
  emissive: 0xff1e56,
  emissiveIntensity: 4.2,
  roughness: 0.1,
});

const laserCoreMat = new THREE.MeshBasicMaterial({
  color: 0xffd6e2,
  transparent: true,
  opacity: 0.9,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
});

const hazardStripeMat = new THREE.MeshBasicMaterial({
  color: 0xffb020,
  transparent: true,
  opacity: 0.95,
});

const hazardDarkMat = new THREE.MeshBasicMaterial({ color: 0x14060c });

/**
 * Lethal laser gate. Designed to read instantly against the decorative overhead
 * arches: thick saturated red beams with a hot core, amber hazard-striped
 * pylons, a striped top warning bar and diagonal X-braces kept inside the
 * blocked width so the safe lane never looks obstructed.
 */
export function createLaserGateMesh(width: number): THREE.Group {
  const g = new THREE.Group();
  const half = width * 0.5;

  for (const side of [-1, 1]) {
    const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.46, 2.7, 0.56), pylonMat);
    pylon.position.set(side * half, 1.35, 0);
    g.add(pylon);

    // Hazard stripes wrapped on the pylon face
    for (let i = 0; i < 4; i++) {
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.2, 0.6), i % 2 === 0 ? hazardStripeMat : hazardDarkMat);
      stripe.position.set(side * half, 0.35 + i * 0.55, 0);
      stripe.rotation.z = side * 0.5;
      g.add(stripe);
    }

    const cap = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.24, 0.62), laserBeamMat);
    cap.position.set(side * half, 2.78, 0);
    g.add(cap);

    // Vertical warning beacon above each pylon
    const beacon = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.9, 0.18), hazardStripeMat);
    beacon.position.set(side * half, 3.3, 0);
    g.add(beacon);
  }

  // Top warning bar with alternating hazard blocks
  const bar = new THREE.Mesh(new THREE.BoxGeometry(width + 0.5, 0.26, 0.3), hazardDarkMat);
  bar.position.set(0, 2.62, -0.05);
  g.add(bar);
  const blocks = Math.max(2, Math.floor(width / 0.7));
  for (let i = 0; i < blocks; i++) {
    if (i % 2 === 1) continue;
    const blk = new THREE.Mesh(new THREE.BoxGeometry(width / blocks * 0.9, 0.2, 0.34), hazardStripeMat);
    blk.position.set(-width * 0.5 + (i + 0.5) * (width / blocks), 2.62, -0.05);
    g.add(blk);
  }

  // Thick laser beams + hot core
  for (const y of [0.5, 1.15, 1.8]) {
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, width, 8), laserBeamMat);
    beam.rotation.z = Math.PI / 2;
    beam.position.set(0, y, 0);
    g.add(beam);
    const core = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, width, 6), laserCoreMat);
    core.rotation.z = Math.PI / 2;
    core.position.set(0, y, 0.02);
    g.add(core);
  }

  // Diagonal X-braces between the lower and upper beams
  const inner = Math.max(0.4, width - 0.5);
  const diagLen = Math.hypot(inner, 1.3);
  const diagAngle = Math.atan2(1.3, inner);
  for (const dir of [-1, 1]) {
    const brace = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, diagLen, 6), laserBeamMat);
    brace.rotation.z = Math.PI / 2 - dir * diagAngle;
    brace.position.set(0, 1.15, -0.02);
    g.add(brace);
  }

  return g;
}

const rampBodyMat = new THREE.MeshStandardMaterial({
  color: 0x0b1630,
  metalness: 0.65,
  roughness: 0.25,
});

const rampGlowMat = new THREE.MeshStandardMaterial({
  color: 0x00f0ff,
  emissive: 0x00f0ff,
  emissiveIntensity: 2.8,
  roughness: 0.12,
});

const rampChevronMat = new THREE.MeshBasicMaterial({
  color: 0xffd24c,
  transparent: true,
  opacity: 0.9,
  blending: THREE.AdditiveBlending,
});

export function createRampMesh(width: number, length = 11): THREE.Group {
  const g = new THREE.Group();
  const rampHeight = 1.75;
  const slopeLen = Math.hypot(length, rampHeight);
  const slopeAngle = Math.atan2(rampHeight, length);

  // Angled launch deck rising from +Z (approach) to -Z (lip)
  const deck = new THREE.Mesh(new THREE.BoxGeometry(width, 0.14, slopeLen), rampBodyMat);
  deck.position.set(0, rampHeight * 0.5, 0);
  deck.rotation.x = slopeAngle;
  g.add(deck);

  // Glowing side launch rails
  for (const side of [-1, 1]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.2, slopeLen), rampGlowMat);
    rail.position.set(side * (width * 0.5 - 0.08), rampHeight * 0.5 + 0.08, 0);
    rail.rotation.x = slopeAngle;
    g.add(rail);

    const support = new THREE.Mesh(new THREE.BoxGeometry(0.24, rampHeight, 0.35), pylonMat);
    support.position.set(side * (width * 0.44), rampHeight * 0.5, -length * 0.46);
    g.add(support);
  }

  // Glowing top launch lip
  const lip = new THREE.Mesh(new THREE.BoxGeometry(width + 0.12, 0.16, 0.28), rampGlowMat);
  lip.position.set(0, rampHeight + 0.04, -length * 0.48);
  g.add(lip);

  // Forward glowing launch chevrons along the ramp deck
  for (let i = -1; i <= 1; i++) {
    const t = i * 0.28;
    const cz = t * length;
    const cy = (0.5 - t) * rampHeight + 0.12;
    const bar = new THREE.Mesh(new THREE.BoxGeometry(width * 0.65, 0.05, 0.26), rampChevronMat);
    bar.position.set(0, cy, cz);
    bar.rotation.x = slopeAngle;
    g.add(bar);
  }

  return g;
}

const gapFrameMat = new THREE.MeshStandardMaterial({
  color: 0x00ff9d,
  emissive: 0x00ff9d,
  emissiveIntensity: 3.0,
  roughness: 0.15,
});

const gapFloorMat = new THREE.MeshBasicMaterial({
  color: 0x00ff9d,
  transparent: true,
  opacity: 0.38,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
});

export function createGapMarkerMesh(gapWidth = 2.8): THREE.Group {
  const g = new THREE.Group();
  const half = gapWidth * 0.5;

  for (const side of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.35, 0.14), gapFrameMat);
    post.position.set(side * half, 1.18, 0);
    g.add(post);
  }

  const header = new THREE.Mesh(new THREE.BoxGeometry(gapWidth + 0.16, 0.16, 0.18), gapFrameMat);
  header.position.set(0, 2.38, 0);
  g.add(header);

  const floorGuide = new THREE.Mesh(new THREE.PlaneGeometry(gapWidth * 0.85, 6.2), gapFloorMat);
  floorGuide.rotation.x = -Math.PI / 2;
  floorGuide.position.set(0, 0.06, 0);
  g.add(floorGuide);

  return g;
}
