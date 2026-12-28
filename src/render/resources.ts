import * as THREE from 'three';

/** Dynamic entities own geometry but borrow the fixed material palette. */
export function disposeEntityGeometry(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  root.traverse(node => { if (node instanceof THREE.Mesh) geometries.add(node.geometry); });
  for (const geometry of geometries) geometry.dispose();
}

/** Player rigs own all of their resources, including the underglow texture. */
export function disposeOwnedRig(root: THREE.Object3D): void {
  disposeEntityGeometry(root);
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  root.traverse(node => {
    if (!(node instanceof THREE.Mesh)) return;
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) materials.add(material);
  });
  for (const material of materials) {
    for (const value of Object.values(material)) if (value instanceof THREE.Texture) textures.add(value);
    material.dispose();
  }
  for (const texture of textures) texture.dispose();
}
