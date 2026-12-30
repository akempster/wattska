/** The bike shop's preview: the rider on their bike, turning slowly on a stand. */
import * as THREE from 'three';
import type { RiderLook } from '@wattska/core';
import { makeCyclist, type Cyclist } from './rider.ts';

export class Turntable {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(30, 1, 0.1, 30);
  private stand = new THREE.Group();
  private rider: Cyclist;
  private raf = 0;
  private floor: THREE.Mesh<THREE.CylinderGeometry, THREE.MeshLambertMaterial>;

  constructor(canvas: HTMLCanvasElement, look: RiderLook) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.scene.add(new THREE.HemisphereLight('#ffffff', '#6b7280', 2));
    const key = new THREE.DirectionalLight('#fff3da', 2.2);
    key.position.set(2, 4, 3);
    this.floor = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.2, 0.08, 40).translate(0, -0.04, 0), new THREE.MeshLambertMaterial({ color: '#30363d' }));
    this.scene.add(key, this.stand);
    this.rider = makeCyclist(look);
    this.stand.add(this.floor, this.rider.group);
    this.camera.position.set(0, 1.5, 4.4);
    this.camera.lookAt(0, 0.78, 0);
    const t0 = performance.now();
    let last = 0;
    const draw = (t: number) => {
      this.raf = requestAnimationFrame(draw);
      if (t - last < 30) return; // the ride is still being drawn behind it
      last = t;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (!w || !h) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        this.renderer.setPixelRatio(dpr);
        this.renderer.setSize(w, h, false);
        this.camera.aspect = w / h;
        // Step back on a narrow screen, so the wheels stay in view.
        this.camera.position.z = 4.4 * Math.max(1, 1.15 / this.camera.aspect);
        this.camera.updateProjectionMatrix();
      }
      const s = (t - t0) / 1000;
      this.stand.rotation.y = 0.5 + s * 0.5;
      this.rider.pose(-s * 3, false, s * 2);
      this.renderer.render(this.scene, this.camera);
    };
    this.raf = requestAnimationFrame(draw);
  }

  setLook(look: RiderLook): void {
    this.stand.remove(this.rider.group);
    this.rider.dispose();
    this.rider = makeCyclist(look);
    this.stand.add(this.rider.group);
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.rider.dispose();
    this.floor.geometry.dispose();
    this.floor.material.dispose();
    this.renderer.dispose();
    // Give the graphics context back now: a browser only allows a few.
    this.renderer.forceContextLoss();
  }
}
