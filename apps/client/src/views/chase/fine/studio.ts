/** The bike shop at the fine level: the fine rider under studio lights, with something for paint and metal to reflect. */
import * as THREE from 'three';
import type { RiderLook } from '@wattska/core';
import { FineCyclist } from './cyclist.ts';
import { Finish } from './finish.ts';
import { surroundings } from './kit.ts';

export class Studio {
  private readonly finish = new Finish();
  private readonly around = surroundings(
    { skyTop: '#ffffff', skyMid: '#c9d0d8', horizon: '#6f7883', hemiGround: '#3a4048', sunColour: '#fff3da', disc: 1 },
    new THREE.Vector3(2, 4, 3).normalize(),
  );

  /** The caller's to dispose of. */
  rider(look: RiderLook): FineCyclist {
    const c = new FineCyclist(look);
    c.reflect(this.around);
    return c;
  }

  draw(r: THREE.WebGLRenderer, scene: THREE.Scene, cam: THREE.PerspectiveCamera): void {
    this.finish.begin(r);
    r.render(scene, cam);
    this.finish.end(r, cam);
  }

  dispose(): void {
    this.finish.dispose();
    this.around.dispose();
  }
}
