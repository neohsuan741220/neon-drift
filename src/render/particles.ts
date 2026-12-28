import * as THREE from 'three';

interface Particle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  scale: number;
  rotSpeed: number;
  color: THREE.Color;
}

interface Shockwave {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
  opacity: number;
}

const MAX_PARTICLES = 260;

export class ParticleSystem {
  public readonly group = new THREE.Group();
  private mesh: THREE.InstancedMesh;
  private particles: Particle[] = [];
  private cursor = 0;
  private dummy = new THREE.Object3D();
  private shockwaves: Shockwave[] = [];

  constructor() {
    const geo = new THREE.BoxGeometry(0.18, 0.18, 0.45);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX_PARTICLES);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;

    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.push({
        active: false,
        x: 0,
        y: -100,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 1,
        scale: 0,
        rotSpeed: 0,
        color: new THREE.Color(0x00f0ff),
      });
      this.dummy.position.set(0, -100, 0);
      this.dummy.scale.set(0, 0, 0);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
      this.mesh.setColorAt(i, new THREE.Color(0x00f0ff));
    }
    this.group.add(this.mesh);
  }

  private spawnOne(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    maxLife: number,
    scale: number,
    hexColor: number
  ): void {
    const p = this.particles[this.cursor];
    this.cursor = (this.cursor + 1) % MAX_PARTICLES;
    p.active = true;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.life = maxLife;
    p.maxLife = maxLife;
    p.scale = scale;
    p.rotSpeed = (Math.random() - 0.5) * 14;
    p.color.setHex(hexColor);
  }

  public emitDriftSparks(carX: number, yaw: number, nitroActive: boolean): void {
    const color = nitroActive ? 0xffd24c : 0x00f0ff;
    for (const side of [-0.95, 0.95]) {
      const sx = carX + side * Math.cos(yaw);
      const sz = 1.45 - side * Math.sin(yaw);
      this.spawnOne(
        sx,
        0.16,
        sz,
        (Math.random() - 0.5) * 4.5 - Math.sin(yaw) * 6,
        1.4 + Math.random() * 2.8,
        12 + Math.random() * 14,
        0.24 + Math.random() * 0.16,
        0.75,
        Math.random() < 0.35 ? 0xffaa00 : color
      );
    }
  }

  public emitNitroExhaust(carX: number): void {
    for (const side of [-0.42, 0.42]) {
      this.spawnOne(
        carX + side + (Math.random() - 0.5) * 0.18,
        0.38 + (Math.random() - 0.5) * 0.12,
        2.55,
        (Math.random() - 0.5) * 1.4,
        (Math.random() - 0.5) * 0.8,
        26 + Math.random() * 18,
        0.18 + Math.random() * 0.12,
        1.05,
        Math.random() < 0.5 ? 0x00f6ff : 0xffd24c
      );
    }
  }

  public emitCoinSparkle(x: number, z: number): void {
    for (let i = 0; i < 7; i++) {
      const angle = i / 7 * Math.PI * 2;
      this.spawnOne(x + Math.cos(angle) * 0.4, 0.85, z + Math.sin(angle) * 0.4,
        -Math.cos(angle), 2.5, -Math.sin(angle), 0.22, 0.38, 0xffd24c);
    }
  }

  public emitExplosion(x: number, z: number, hexColor: number, count = 34): void {
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + Math.random() * 0.4;
      const spd = 6 + Math.random() * 18;
      this.spawnOne(
        x + (Math.random() - 0.5) * 1.4,
        0.5 + Math.random() * 0.9,
        z + (Math.random() - 0.5) * 1.4,
        Math.cos(angle) * spd,
        3.5 + Math.random() * 10,
        Math.sin(angle) * spd + 14,
        0.45 + Math.random() * 0.4,
        1.25 + Math.random() * 1.1,
        i % 3 === 0 ? 0xffd24c : hexColor
      );
    }
    this.spawnShockwave(x, z, hexColor);
  }

  public spawnShockwave(x: number, z: number, hexColor: number, opacity = 0.85): void {
    const mat = new THREE.MeshBasicMaterial({
      color: hexColor,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(new THREE.RingGeometry(0.45, 0.78, 24), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, 0.25, z);
    this.group.add(mesh);
    this.shockwaves.push({ mesh, mat, life: 0.45, maxLife: 0.45, opacity });
  }

  public update(dt: number, roadSpeed: number): void {
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        this.dummy.position.set(0, -100, 0);
        this.dummy.scale.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.mesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }

      p.vy -= 18 * dt;
      p.x += p.vx * dt;
      p.y = Math.max(0.06, p.y + p.vy * dt);
      p.z += (p.vz + roadSpeed * 0.25) * dt;

      const t = p.life / p.maxLife;
      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.rotation.set(p.life * p.rotSpeed, p.life * p.rotSpeed * 0.7, 0);
      const s = p.scale * t;
      this.dummy.scale.set(s, s, s * 1.4);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
      this.mesh.setColorAt(i, p.color);
    }

    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;

    // Update shockwaves
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.life -= dt;
      if (sw.life <= 0) {
        this.group.remove(sw.mesh);
        sw.mesh.geometry.dispose();
        sw.mat.dispose();
        this.shockwaves.splice(i, 1);
      } else {
        const progress = 1 - sw.life / sw.maxLife;
        const scale = 1 + progress * 3.8;
        sw.mesh.scale.set(scale, scale, 1);
        sw.mat.opacity = (1 - progress) * sw.opacity;
      }
    }
  }
}
