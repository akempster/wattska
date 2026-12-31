/** The bike shop's preview: the rider on their bike, turning slowly on a stand. */
import * as THREE from 'three';
import type { RiderLook } from '@wattska/core';
import { fovThroughBox } from '../../derny/picture.ts';
import type { Studio } from './fine/studio.ts';
import { makeCyclist, type Cyclist } from './rider.ts';

const FOV = 30;

export interface TurntableOptions {
  /** Drawn as video for another screen, which crops it to fill a box of this shape (width / height). It has a backdrop then, as video can't be see-through. */
  forBox?: number;
  /** Draw the fine rider. */
  studio?: Studio;
  /** Told each time a new look has been drawn. */
  onDrawn?: () => void;
}

export class Turntable {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(FOV, 1, 0.5, 30);
  private stand = new THREE.Group();
  private rider: Cyclist;
  private raf = 0;
  private floor: THREE.Mesh<THREE.CylinderGeometry, THREE.MeshLambertMaterial>;
  private readonly studio: Studio | undefined;
  private backdrop: THREE.Texture | null = null;
  private contact: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> | null = null;
  private box: number | undefined;
  private fresh = true;

  constructor(canvas: HTMLCanvasElement, look: RiderLook, { forBox, studio, onDrawn }: TurntableOptions = {}) {
    this.studio = studio;
    this.box = forBox;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !studio, alpha: forBox == null });
    this.scene.add(new THREE.HemisphereLight('#ffffff', '#6b7280', studio ? 1.3 : 2));
    const key = new THREE.DirectionalLight('#fff3da', studio ? 2.6 : 2.2);
    key.position.set(2, 4, 3);
    this.floor = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.2, 0.08, studio ? 96 : 40).translate(0, -0.04, 0), new THREE.MeshLambertMaterial({ color: studio ? '#5b6572' : '#30363d' }));
    this.scene.add(key, this.stand);
    if (forBox != null) this.scene.background = this.backdrop = backdrop();
    if (studio) {
      this.renderer.toneMapping = THREE.NeutralToneMapping;
      this.renderer.toneMappingExposure = 1.05;
      // From behind, to pick out the edges.
      const rim = new THREE.DirectionalLight('#bcd4ff', 1.6);
      rim.position.set(-3, 2.5, -3);
      this.contact = contactShadow();
      this.scene.add(rim);
      this.stand.add(this.contact);
    }
    this.rider = this.cyclist(look);
    this.stand.add(this.floor, this.rider.group);
    this.camera.position.set(0, 1.5, 4.4);
    this.camera.lookAt(0, 0.78, 0);
    const t0 = performance.now();
    let last = 0;
    const draw = (t: number) => {
      this.raf = requestAnimationFrame(draw);
      if (forBox == null && t - last < 30) return; // the ride is still being drawn behind it
      last = t;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (!w || !h) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        this.renderer.setPixelRatio(dpr);
        this.renderer.setSize(w, h, false);
      }
      this.camera.aspect = w / h;
      const seen = this.box ?? this.camera.aspect;
      this.camera.fov = fovThroughBox(FOV, this.camera.aspect, seen);
      // Step back on a narrow screen, so the wheels stay in view.
      this.camera.position.z = 4.4 * Math.max(1, 1.15 / seen);
      this.camera.updateProjectionMatrix();
      const s = (t - t0) / 1000;
      this.stand.rotation.y = 0.5 + s * 0.5;
      this.rider.pose(-s * 3, false, s * 2);
      if (this.studio) this.studio.draw(this.renderer, this.scene, this.camera);
      else this.renderer.render(this.scene, this.camera);
      if (this.fresh) {
        this.fresh = false;
        onDrawn?.();
      }
    };
    this.raf = requestAnimationFrame(draw);
  }

  private cyclist(look: RiderLook): Cyclist {
    return this.studio?.rider(look) ?? makeCyclist(look);
  }

  setLook(look: RiderLook, forBox?: number): void {
    this.box = forBox;
    this.stand.remove(this.rider.group);
    this.rider.dispose();
    this.rider = this.cyclist(look);
    this.stand.add(this.rider.group);
    this.fresh = true;
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.rider.dispose();
    this.floor.geometry.dispose();
    this.floor.material.dispose();
    this.backdrop?.dispose();
    this.contact?.geometry.dispose();
    this.contact?.material.map?.dispose();
    this.contact?.material.dispose();
    this.renderer.dispose();
    // Give the graphics context back now: a browser only allows a few.
    this.renderer.forceContextLoss();
  }
}

function picture(w: number, h: number, paint: (ctx: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  paint(cv.getContext('2d')!);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** A dark wall, lit in the middle. */
const backdrop = () =>
  picture(256, 256, (ctx) => {
    const g = ctx.createRadialGradient(128, 120, 10, 128, 128, 180);
    g.addColorStop(0, '#46525f');
    g.addColorStop(1, '#12171e');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
  });

/** The soft dark under the wheels: these lights cast no shadows. */
function contactShadow(): THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> {
  const map = picture(256, 64, (ctx) => {
    ctx.filter = 'blur(7px)';
    ctx.fillStyle = 'rgba(0,0,0,0.75)';
    ctx.fillRect(26, 28, 204, 8);
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(2.1, 0.55).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false }));
  m.position.y = 0.004;
  return m;
}
