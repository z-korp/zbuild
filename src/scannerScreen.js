import * as THREE from 'three/webgpu';

// Live display on the scanner's player-facing screen: a canvas texture on a quad laid over the
// back screen (Scanner_Screen marker, local +Z points out of the screen).

const W = 512;
const H = 280;
const CYAN = '#4ff7ff';
const SCREEN_SIZE = [0.078, 0.04]; // m, inside the modelled screen's rounded edge

export class ScannerScreen {
  /** @param {THREE.Object3D} marker the Scanner_Screen empty */
  constructor(marker) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = W;
    this.canvas.height = H;
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;

    const material = new THREE.MeshBasicNodeMaterial({
      map: this.texture,
      toneMapped: false,
      transparent: true, // rounded corners are cut out of the canvas
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -4,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(...SCREEN_SIZE), material);
    this.mesh.position.z = 0.001;
    marker.add(this.mesh);

    this.state = null;
    this.show({ mode: 'idle' });
  }

  /**
   * @param {{ mode: 'idle' | 'scanning' | 'result' | 'none', progress?: number, name?: string, height?: number, distance?: number }} state
   */
  show(state) {
    const key = JSON.stringify(state);
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.state = state;
    this.draw();
  }

  draw() {
    const { ctx, state } = this;
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(0, 0, W, H, 90);
    ctx.clip();
    ctx.fillStyle = '#0c1417';
    ctx.fillRect(0, 0, W, H);

    // Subtle scan lines
    ctx.fillStyle = 'rgba(79, 247, 255, 0.05)';
    for (let y = 0; y < H; y += 6) ctx.fillRect(0, y, W, 2);

    ctx.strokeStyle = CYAN;
    ctx.fillStyle = CYAN;
    ctx.shadowColor = CYAN;
    ctx.shadowBlur = 12;
    ctx.lineWidth = 6;
    this.brackets(state.mode === 'idle' ? 70 : 34);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (state.mode === 'idle') {
      ctx.font = '600 34px ui-monospace, Menlo, monospace';
      ctx.fillText('READY', W / 2, H / 2);
    } else if (state.mode === 'none') {
      ctx.font = '600 30px ui-monospace, Menlo, monospace';
      ctx.fillText('AUCUNE CIBLE', W / 2, H / 2);
    } else if (state.mode === 'scanning') {
      ctx.font = '600 32px ui-monospace, Menlo, monospace';
      ctx.fillText('ANALYSE…', W / 2, H / 2 - 30);
      const bw = W - 160;
      ctx.lineWidth = 3;
      ctx.strokeRect(80, H / 2 + 14, bw, 26);
      ctx.fillRect(84, H / 2 + 18, (bw - 8) * (state.progress ?? 0), 18);
    } else if (state.mode === 'result' && state.attr) {
      ctx.font = '700 34px ui-monospace, Menlo, monospace';
      ctx.fillText(state.name.toUpperCase(), W / 2, H / 2 - 44);
      ctx.font = '600 26px ui-monospace, Menlo, monospace';
      ctx.fillText(state.attr, W / 2, H / 2 + 6);
      ctx.font = '700 40px ui-monospace, Menlo, monospace';
      ctx.fillText(`${state.lo} – ${state.hi}`, W / 2, H / 2 + 52);
    } else if (state.mode === 'result') {
      ctx.font = '700 38px ui-monospace, Menlo, monospace';
      ctx.fillText(state.name.toUpperCase(), W / 2, H / 2 - 40);
      ctx.font = '500 28px ui-monospace, Menlo, monospace';
      ctx.fillText(`H ${state.height.toFixed(1)} m`, W / 2, H / 2 + 14);
      ctx.fillText(`D ${state.distance.toFixed(1)} m`, W / 2, H / 2 + 52);
    }
    ctx.shadowBlur = 0;
    ctx.restore();
    this.texture.needsUpdate = true;
  }

  /** Corner brackets inset by `inset` px. */
  brackets(inset) {
    const { ctx } = this;
    const l = 36;
    const x0 = inset;
    const y0 = inset * 0.55;
    const x1 = W - inset;
    const y1 = H - inset * 0.55;
    ctx.beginPath();
    for (const [x, y, dx, dy] of [
      [x0, y0, 1, 1],
      [x1, y0, -1, 1],
      [x0, y1, 1, -1],
      [x1, y1, -1, -1],
    ]) {
      ctx.moveTo(x + dx * l, y);
      ctx.lineTo(x, y);
      ctx.lineTo(x, y + dy * l);
    }
    ctx.stroke();
  }
}
