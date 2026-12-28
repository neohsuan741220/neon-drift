import * as THREE from 'three';
import { roadVerticalFov } from './camera';
import type { CarId, GamePhase } from '../sim/types';
import { disposeOwnedRig, disposeEntityGeometry } from './resources';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ZONE_PALETTES, type SimSnapshot } from '../sim/types';
import { createPlayerCarRig, type PlayerCarRig } from './carMesh';
import { ParticleSystem } from './particles';
import { curveOffsetX, curveTangentYaw } from '../sim/track';
import {
  TRAFFIC_NEON_COLORS,
  createBoostPadMesh,
  createGapMarkerMesh,
  createLaserGateMesh,
  createOrbMesh,
  createRampMesh,
  createTrafficCarMesh,
} from './trafficMesh';
import { createWorldRig, type WorldRig } from './world';

export class NeonSceneRenderer {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private useBloom = false;

  private playerRig: PlayerCarRig;
  private worldRig: WorldRig;
  private particles: ParticleSystem;

  private trafficMeshes = new Map<number, THREE.Group>();
  private orbMeshes = new Map<number, THREE.Group>();
  private padMeshes = new Map<number, THREE.Group>();
  private rampMeshes = new Map<number, THREE.Group>();
  private gateMeshes = new Map<number, THREE.Group>();
  private gapMeshes = new Map<number, THREE.Group>();

  private currentPrimary = new THREE.Color(ZONE_PALETTES[0].primaryHex);
  private currentSecondary = new THREE.Color(ZONE_PALETTES[0].secondaryHex);
  private currentFog = new THREE.Color(ZONE_PALETTES[0].fogHex);
  private targetPrimary = new THREE.Color(ZONE_PALETTES[0].primaryHex);
  private targetSecondary = new THREE.Color(ZONE_PALETTES[0].secondaryHex);
  private targetFog = new THREE.Color(ZONE_PALETTES[0].fogHex);

  private hemiLight: THREE.HemisphereLight;
  private dirLight: THREE.DirectionalLight;
  private camX = 0;
  private camRoll = 0;
  private camFov = 64;
  private sparkAccum = 0;
  private carId: CarId = 'apex';
  private previousTime = -1;
  private previousPhase: GamePhase = 'title';

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.95;

    this.scene = new THREE.Scene();
    this.scene.background = this.currentFog.clone();
    this.scene.fog = new THREE.FogExp2(ZONE_PALETTES[0].fogHex, 0.0068);

    this.camera = new THREE.PerspectiveCamera(64, 16 / 9, 0.1, 360);
    this.camera.position.set(0, 3.6, 8.2);

    // Rich synthwave lighting
    this.hemiLight = new THREE.HemisphereLight(0xbdd7ed, 0x292038, 1.65);
    this.scene.add(this.hemiLight);

    this.dirLight = new THREE.DirectionalLight(0xffd6bd, 2.0);
    this.dirLight.position.set(8, 22, 16);
    this.scene.add(this.dirLight);

    const rimLight = new THREE.DirectionalLight(0x78a9ce, 0.65);
    rimLight.position.set(-14, 10, -20);
    this.scene.add(rimLight);

    this.worldRig = createWorldRig();
    this.scene.add(this.worldRig.group);

    this.playerRig = createPlayerCarRig();
    this.scene.add(this.playerRig.root);

    this.particles = new ParticleSystem();
    this.scene.add(this.particles.group);

    // Post-processing UnrealBloomPass with safe fallback
    try {
      const composer = new EffectComposer(this.renderer);
      const renderPass = new RenderPass(this.scene, this.camera);
      const bloomPass = new UnrealBloomPass(
        new THREE.Vector2(window.innerWidth || 800, window.innerHeight || 450),
        0.42,
        0.3,
        1.05
      );
      composer.addPass(renderPass);
      composer.addPass(bloomPass);
      this.composer = composer;
      this.bloomPass = bloomPass;
      this.useBloom = true;
    } catch {
      this.composer = null;
      this.bloomPass = null;
      this.useBloom = false;
    }
  }

  public resize(width: number, height: number): void {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camFov = roadVerticalFov(this.camera.aspect, 64);
    this.camera.fov = this.camFov;
    this.camera.updateProjectionMatrix();

    if (this.composer && this.bloomPass) {
      this.composer.setPixelRatio(dpr);
      this.composer.setSize(w, h);
      this.bloomPass.setSize(w, h);
    }
  }

  public render(snap: SimSnapshot, dt: number): void {
    if (snap.time < this.previousTime || (snap.phase === 'playing' && (this.previousPhase === 'title' || this.previousPhase === 'gameover'))) {
      for (const map of [this.trafficMeshes, this.orbMeshes, this.padMeshes, this.gateMeshes, this.rampMeshes, this.gapMeshes]) {
        for (const mesh of map.values()) { this.scene.remove(mesh); disposeEntityGeometry(mesh); }
        map.clear();
      }
    }
    this.previousTime = snap.time;
    this.previousPhase = snap.phase;
    if (this.carId !== snap.carId) {
      this.scene.remove(this.playerRig.root);
      disposeOwnedRig(this.playerRig.root);
      this.carId = snap.carId;
      this.playerRig = createPlayerCarRig(snap.carId);
      this.scene.add(this.playerRig.root);
    }
    const palette = ZONE_PALETTES[snap.zoneIndex % ZONE_PALETTES.length];
    this.targetPrimary.setHex(palette.primaryHex);
    this.targetSecondary.setHex(palette.secondaryHex);
    this.targetFog.setHex(palette.fogHex);

    const colorLerp = Math.min(1, dt * 1.4);
    this.currentPrimary.lerp(this.targetPrimary, colorLerp);
    this.currentSecondary.lerp(this.targetSecondary, colorLerp);
    this.currentFog.lerp(this.targetFog, colorLerp);

    if (this.scene.background instanceof THREE.Color) {
      this.scene.background.copy(this.currentFog);
    }
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.copy(this.currentFog);
    }


    // Update world scrolling & skyline
    this.worldRig.update(
      snap.stats.distance,
      snap.time,
      snap.curvature,
      this.currentPrimary,
      this.currentSecondary,
      this.currentFog
    );

    // Update player supercar (root stays on ground for shadow; bodyGroup rises with p.y)
    const p = snap.player;
    const visualY = Math.max(0, p.y - p.landingBounce * 0.14);
    this.playerRig.root.position.set(p.x, 0, 0);
    this.playerRig.update(
      dt,
      p.speed,
      p.yaw,
      p.roll,
      p.pitch,
      p.nitroActive,
      p.drifting,
      p.shields,
      p.invulnTimer,
      snap.time,
      this.currentPrimary,
      snap.phase === 'playing',
      visualY,
      p.apexDrifting
    );

    // Sync dynamic entities (all curved with curveOffsetX)
    this.syncTraffic(snap);
    this.syncOrbs(snap);
    this.syncBoostPads(snap);
    this.syncRamps(snap);
    this.syncLaserGates(snap);

    // Emit continuous drift sparks & nitro exhaust
    this.sparkAccum += dt;
    if (snap.phase === 'playing') {
      if (p.drifting && this.sparkAccum >= 0.025) {
        this.particles.emitDriftSparks(p.x, p.yaw, p.nitroActive || p.apexDrifting);
        this.sparkAccum = 0;
      } else if (p.nitroActive && this.sparkAccum >= 0.02) {
        this.particles.emitNitroExhaust(p.x);
        this.sparkAccum = 0;
      }
    }

    // Trigger burst effects on sim events
    const c = snap.curvature;
    for (const ev of snap.events) {
      if (ev.type === 'smash') {
        const hex = TRAFFIC_NEON_COLORS[ev.colorIndex % TRAFFIC_NEON_COLORS.length];
        this.particles.emitExplosion(ev.x + curveOffsetX(ev.z, c), ev.z, hex, 38);
      } else if (ev.type === 'gateBreach') {
        this.particles.spawnShockwave(ev.x + curveOffsetX(ev.z, c), ev.z, 0xff2a85, 0.75);
      } else if (ev.type === 'shieldBreak') {
        this.particles.emitExplosion(ev.x + curveOffsetX(ev.z, c), ev.z, 0x38bdf8, 28);
        this.particles.spawnShockwave(p.x, 0, 0xff2e4c);
      } else if (ev.type === 'crash') {
        this.particles.emitExplosion(p.x, 0, 0xff2e4c, 46);
      } else if (ev.type === 'nitroStart') {
        this.particles.spawnShockwave(p.x, 1.5, 0x00f0ff, 0.3);
      } else if (ev.type === 'rampLaunch') {
        this.particles.spawnShockwave(p.x, 0, 0x00f0ff, 0.55);
      } else if (ev.type === 'landingBoost') {
        this.particles.emitExplosion(p.x, 0.6, 0x00f0ff, 18);
        this.particles.spawnShockwave(p.x, 0, 0x00ff9d, 0.55);
      } else if (ev.type === 'apexDrift') {
        this.particles.emitCoinSparkle(p.x, 0.4);
      } else if (ev.type === 'orb') {
        this.particles.emitCoinSparkle(ev.x + curveOffsetX(ev.z, c), ev.z);
      }
    }

    this.particles.update(dt, p.speed);
    this.updateCamera(snap, dt);

    if (this.useBloom && this.composer) {
      try {
        this.composer.render();
      } catch {
        this.useBloom = false;
        this.renderer.render(this.scene, this.camera);
      }
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  private updateCamera(snap: SimSnapshot, dt: number): void {
    const p = snap.player;
    const isPortrait = this.camera.aspect < 0.85;

    if (snap.phase === 'title') {
      // Cinematic low-angle showcase orbit around the cruising supercar
      const sway = Math.sin(snap.time * 0.45) * 2.6;
      const targetFov = roadVerticalFov(this.camera.aspect, 62);
      this.camFov += (targetFov - this.camFov) * Math.min(1, dt * 4);
      this.camera.fov = this.camFov;
      this.camera.updateProjectionMatrix();

      this.camera.position.set(p.x * 0.55 + sway, isPortrait ? 3.5 : 2.75, isPortrait ? 9.4 : 7.2);
      this.camera.lookAt(p.x * 0.4, 1.15, -18);
      this.camera.rotation.z = -sway * 0.018;
      return;
    }

    // Dynamic chase cam
    const targetCamX = p.x * (isPortrait ? 0.35 : 0.5);
    this.camX += (targetCamX - this.camX) * Math.min(1, dt * 9.5);

    const targetRoll = -p.roll * 0.48;
    this.camRoll += (targetRoll - this.camRoll) * Math.min(1, dt * 8.5);

    // FOV stretch (64° -> 86° during Nitro, slightly wider on portrait mobile so all 4 lanes stay readable!)
    const baseFov = 64;
    const speedExtra = Math.min(8, Math.max(0, (p.speed - 62) * 0.22));
    const nitroExtra = p.nitroActive ? 16 : p.boostTimer > 0 ? 7 : 0;
    const targetFov = roadVerticalFov(this.camera.aspect, Math.min(88, baseFov + speedExtra + nitroExtra)) + (snap.phase === 'crashing' ? -3 : 0);
    this.camFov += (targetFov - this.camFov) * Math.min(1, dt * 7.5);
    this.camera.fov = this.camFov;
    this.camera.updateProjectionMatrix();

    // Micro camera shake during Nitro & impacts
    const shakeAmt = snap.shakeIntensity * 0.32 + (p.nitroActive ? 0.055 : 0);
    const sx = shakeAmt > 0 ? Math.sin(snap.time * 93) * shakeAmt : 0;
    const sy = shakeAmt > 0 ? Math.cos(snap.time * 117) * shakeAmt * 0.75 : 0;

    const camY = (isPortrait ? 5.2 : 3.35) + p.y * 0.42;
    const camZ = (isPortrait ? 12.8 : 7.75) - (p.nitroActive ? 0.45 : 0) + (p.airborne ? 0.65 : 0);
    let curveLookX = snap.curvature * 2.2;
    let lookX: number;
    if (isPortrait) {
      // Keep curve look-ahead from swinging the narrow portrait view away from
      // the outer lane the player is driving in.
      curveLookX = Math.max(-1.8, Math.min(1.8, curveLookX * 0.6));
      const nearEdge = Math.min(1, Math.max(0, (Math.abs(p.x) - 2.2) / 2.6));
      if (nearEdge > 0 && Math.sign(curveLookX) !== Math.sign(p.x)) {
        curveLookX *= 1 - 0.75 * nearEdge;
      }
      lookX = p.x * 0.3 + curveLookX;
    } else {
      lookX = p.x * 0.3 + curveLookX;
    }

    this.camera.position.set(this.camX + sx, camY + sy, camZ);
    this.camera.lookAt(lookX, 1.05 + p.y * 0.25, -24);
    this.camera.rotation.z += this.camRoll;
  }

  private syncTraffic(snap: SimSnapshot): void {
    const alive = new Set<number>();
    const c = snap.curvature;
    for (const car of snap.traffic) {
      alive.add(car.id);
      let mesh = this.trafficMeshes.get(car.id);
      if (!mesh) {
        mesh = createTrafficCarMesh(car.archetype, car.colorIndex);
        this.scene.add(mesh);
        this.trafficMeshes.set(car.id, mesh);
      }
      mesh.position.set(car.x + curveOffsetX(car.z, c), 0, car.z);
      mesh.rotation.y = curveTangentYaw(car.z, c);
    }
    for (const [id, mesh] of this.trafficMeshes) {
      if (!alive.has(id)) {
        this.scene.remove(mesh);
        disposeEntityGeometry(mesh);
        this.trafficMeshes.delete(id);
      }
    }
  }

  private syncOrbs(snap: SimSnapshot): void {
    const alive = new Set<number>();
    const c = snap.curvature;
    for (const orb of snap.orbs) {
      alive.add(orb.id);
      let mesh = this.orbMeshes.get(orb.id);
      if (!mesh) {
        mesh = createOrbMesh();
        this.scene.add(mesh);
        this.orbMeshes.set(orb.id, mesh);
      }
      mesh.position.set(orb.x + curveOffsetX(orb.z, c), orb.y + Math.sin(orb.phase) * 0.18, orb.z);
      mesh.rotation.y = orb.phase * 1.1;
      const scale = orb.y > 0.6 ? 1.25 : 1.0;
      mesh.scale.setScalar(scale);
    }
    for (const [id, mesh] of this.orbMeshes) {
      if (!alive.has(id)) {
        this.scene.remove(mesh);
        disposeEntityGeometry(mesh);
        this.orbMeshes.delete(id);
      }
    }
  }

  private syncBoostPads(snap: SimSnapshot): void {
    const alive = new Set<number>();
    const c = snap.curvature;
    for (const pad of snap.boostPads) {
      alive.add(pad.id);
      let mesh = this.padMeshes.get(pad.id);
      if (!mesh) {
        mesh = createBoostPadMesh();
        this.scene.add(mesh);
        this.padMeshes.set(pad.id, mesh);
      }
      mesh.position.set(pad.x + curveOffsetX(pad.z, c), 0, pad.z);
      mesh.rotation.y = curveTangentYaw(pad.z, c);
    }
    for (const [id, mesh] of this.padMeshes) {
      if (!alive.has(id)) {
        this.scene.remove(mesh);
        disposeEntityGeometry(mesh);
        this.padMeshes.delete(id);
      }
    }
  }

  private syncRamps(snap: SimSnapshot): void {
    const alive = new Set<number>();
    const c = snap.curvature;
    for (const ramp of snap.ramps) {
      alive.add(ramp.id);
      let mesh = this.rampMeshes.get(ramp.id);
      if (mesh && (mesh.userData.width !== ramp.width || mesh.userData.length !== ramp.length)) {
        // Same id reused with different dimensions: rebuild instead of reusing stale geometry.
        this.scene.remove(mesh);
        disposeEntityGeometry(mesh);
        this.rampMeshes.delete(ramp.id);
        mesh = undefined;
      }
      if (!mesh) {
        mesh = createRampMesh(ramp.width, ramp.length);
        mesh.userData.width = ramp.width;
        mesh.userData.length = ramp.length;
        this.scene.add(mesh);
        this.rampMeshes.set(ramp.id, mesh);
      }
      mesh.position.set(ramp.x + curveOffsetX(ramp.z, c), 0, ramp.z);
      mesh.rotation.y = curveTangentYaw(ramp.z, c);
    }
    for (const [id, mesh] of this.rampMeshes) {
      if (!alive.has(id)) {
        this.scene.remove(mesh);
        disposeEntityGeometry(mesh);
        this.rampMeshes.delete(id);
      }
    }
  }

  private syncLaserGates(snap: SimSnapshot): void {
    const alive = new Set<number>();
    const aliveGaps = new Set<number>();
    const c = snap.curvature;
    for (const gate of snap.laserGates) {
      alive.add(gate.id);
      let mesh = this.gateMeshes.get(gate.id);
      if (!mesh) {
        mesh = createLaserGateMesh(gate.width);
        this.scene.add(mesh);
        this.gateMeshes.set(gate.id, mesh);
      }
      mesh.position.set(gate.x + curveOffsetX(gate.z, c), 0, gate.z);
      mesh.rotation.y = curveTangentYaw(gate.z, c);

      // Render glowing green OPEN GAP frame for gauntlet gates (1 per wave, keyed by gate.id)
      if (gate.isGauntlet && gate.gapX !== undefined) {
        aliveGaps.add(gate.id);
        let gapMesh = this.gapMeshes.get(gate.id);
        if (!gapMesh) {
          gapMesh = createGapMarkerMesh(2.7);
          this.scene.add(gapMesh);
          this.gapMeshes.set(gate.id, gapMesh);
        }
        gapMesh.position.set(gate.gapX + curveOffsetX(gate.z, c), 0, gate.z);
        gapMesh.rotation.y = curveTangentYaw(gate.z, c);
      }
    }
    for (const [id, mesh] of this.gateMeshes) {
      if (!alive.has(id)) {
        this.scene.remove(mesh);
        disposeEntityGeometry(mesh);
        this.gateMeshes.delete(id);
      }
    }
    for (const [key, mesh] of this.gapMeshes) {
      if (!aliveGaps.has(key)) {
        this.scene.remove(mesh);
        disposeEntityGeometry(mesh);
        this.gapMeshes.delete(key);
      }
    }
  }
}
