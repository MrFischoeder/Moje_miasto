// Przedmioty do podniesienia (shared/src/game/loot.ts): małe bryły (bloki, nie płyty) na ziemi, lekko się obracają.
import * as THREE from 'three';
import { lootColor, type LootItem } from '@miasto/shared/game/loot';

export class LootView {
  readonly group = new THREE.Group();
  private ver = -1; private geo = new THREE.BoxGeometry(.34, .22, .26); private mats = new Map<string, THREE.Material>();
  constructor() { this.group.name = 'przedmioty'; }
  update(items: LootItem[], ver: number, t: number): void {
    if (ver !== this.ver) {
      this.ver = ver; for (const c of [...this.group.children]) this.group.remove(c);
      for (const q of items) {
        let m = this.mats.get(q.n); if (!m) { m = new THREE.MeshLambertMaterial({ color: lootColor(q.n), emissive: new THREE.Color(lootColor(q.n)).multiplyScalar(.25) }); this.mats.set(q.n, m); }
        const o = new THREE.Mesh(this.geo, m); o.position.set(q.x, q.y + .2, q.z); o.userData.id = q.id; this.group.add(o);
      }
    }
    for (const o of this.group.children) { o.rotation.y = t * 1.2 + o.userData.id; o.position.y += (Math.sin(t * 2 + o.userData.id) * .0015); }
  }
}
