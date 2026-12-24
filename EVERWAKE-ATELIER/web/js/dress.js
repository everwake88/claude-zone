// Sewing on the body: the fixed routine used by the studio, the tests and the exporters.
import { arrange, bodyFrame } from './arrange.js';
import { buildMesh, transfer } from './mesh.js';
import { Cloth } from './sim.js';

export function fittingPose(body, g) { const A = body.poseAngles('fitting'), low = g && !g.pieces.some(p => ['hps', 'neck'].includes(p.place?.ref)), T = body.poseAngles('tpose'); if (low) for (const k of Object.keys(T)) if (/^(arm|elbow|hand|fore|clav|shoulder)/i.test(k)) A[k] = T[k]; if (g?.pieces.some(p => p.place?.on?.startsWith('pant'))) { A.legL = { ...A.legL, out: 0.13 }; A.legR = { ...A.legR, out: 0.13 }; } return A; }

// returns a stepper: call next() until done. Progress goes 0..1.
export function startDressing(engine, body, g, { h = 1.6, settle = 70, pose: target = 'stand', move = 40, phase } = {}) {
  const pose = fittingPose(body, g), posed = body.pose(pose); body.lastPose = posed.positions;
  const mesh = buildMesh(g, h), pos = arrange(g, mesh, bodyFrame(body, posed)), cloth = new Cloth(engine);
  cloth.bodyPos = posed.positions; cloth.load(g, mesh, pos, body);
  const cone = g.pieces.some(p => p.place?.on === 'cone'); let k = 0, stage = 'sew', fixed = 0; const SEW = 70, HOLD = 60;
  return {
    cloth, mesh, posed, pose, get stage() { return stage; },
    next() {
      if (stage === 'sew') {
        k++; cloth.seamT = Math.min(1, k / SEW);
        cloth.step({ gravity: 0, damping: 9, self: false, grip: 0.1, maxSpeed: 1.2, push: 0.004, compress: 0.15, air: 0.5, substeps: 12, seamPull: 0.8, seamStep: 0.0009, fill: 0 });
        const gap = cloth.seamGap();
        if ((k > SEW && gap < 0.004) || k > SEW + HOLD) { const p = cloth.positions(); cloth.gapAtWeld = gap; cloth.gaps = cloth.worstSeams().slice(0, 4); cloth.load(g, mesh, p, body, { welded: true }); stage = 'relax'; fixed = 0; }
        return { stage, t: 0.5 * Math.min(1, k / (SEW + 14)) };
      }
      fixed++;
      if (stage === 'relax') { cloth.step({ fill: fixed / 24, gravity: 2, damping: 8, self: fixed > 8, grip: 0.4, push: 0.006, maxSpeed: 2 }); if (fixed > 24) { stage = 'drape'; fixed = 0; } return { stage, t: 0.55 }; }
      if (stage === 'drape') { cloth.step({ damping: 4 }); if (fixed >= (cone ? 45 : 25)) { stage = target ? 'pose' : 'settle'; fixed = 0; } return { stage, t: 0.6 }; }
      if (stage === 'pose') { // walk the body from the fitting stance into the wanted pose
        const c = fixed / move, e = c * c * (3 - 2 * c), P = body.pose(body.blendAngles(pose, body.poseAngles(target, phase), e)); this.posed = P; body.lastPose = P.positions;
        cloth.setBody(P.positions); cloth.step({ damping: 3 }); if (fixed >= move) { stage = 'settle'; fixed = 0; } return { stage, t: 0.65 + 0.15 * c };
      }
      const c = fixed / settle; cloth.step({ damping: c < 0.5 ? 2 : 4 });
      if (fixed >= settle) stage = 'done';
      return { stage, t: 0.8 + 0.2 * c };
    },
  };
}

// same garment on a finer mesh: folds the coarse mesh could not show
export function startRefine(engine, body, g, from, { h = 1, settle = 45 } = {}) {
  const mesh = buildMesh(g, h), pos = transfer(from.mesh, from.positions(), mesh, g).pos, cloth = new Cloth(engine); cloth.bodyPos = from.bodyPos; cloth.load(g, mesh, pos, body, { welded: true });
  let k = 0, stage = 'refine';
  return { cloth, mesh, posed: { positions: from.bodyPos }, get stage() { return stage; }, next() { k++; cloth.step({ damping: k < 12 ? 12 : k < settle * 0.6 ? 2.5 : 5 }); if (k >= settle) stage = 'done'; return { stage, t: k / settle }; } };
}
